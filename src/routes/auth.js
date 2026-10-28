const router = require("express").Router();
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const { getPool, ensurePhase3Schema } = require("../services/database");

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait 15 minutes and try again." }
});

function normalizePhone(value) {
  if (typeof value !== "string") return null;
  let phone = value.trim().replace(/[\s().-]/g, "");
  if (/^\d{10}$/.test(phone)) phone = `+91${phone}`;
  else if (/^91\d{10}$/.test(phone)) phone = `+${phone}`;
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return null;
  return phone;
}

function safePlayer(row) {
  return {
    id: String(row.id),
    phoneNumber: row.phone_number,
    balanceVC: Number(row.balance_vc),
    createdAt: row.created_at
  };
}

function requireDatabase(_req, res, next) {
  if (!process.env.DATABASE_URL || !getPool()) {
    return res.status(503).json({ error: "Player accounts are temporarily unavailable. PostgreSQL must be configured by the administrator." });
  }
  next();
}

router.use(requireDatabase, async (_req, res, next) => {
  try {
    await ensurePhase3Schema();
    next();
  } catch (err) {
    console.error("Auth database is not ready:", err.message);
    res.status(503).json({ error: "Player accounts are not ready yet. Please try again later." });
  }
});

router.get("/me", async (req, res) => {
  if (!req.session.playerId) return res.json({ authenticated: false, player: null });
  try {
    const result = await getPool().query(
      "SELECT id, phone_number, balance_vc, created_at FROM players WHERE id = $1",
      [req.session.playerId]
    );
    if (!result.rowCount) {
      return req.session.destroy(() => res.json({ authenticated: false, player: null }));
    }
    res.json({ authenticated: true, player: safePlayer(result.rows[0]) });
  } catch (err) {
    console.error("Player session lookup failed:", err.message);
    res.status(500).json({ error: "Could not load your account." });
  }
});

router.post("/register", authLimiter, async (req, res) => {
  const phone = normalizePhone(req.body && req.body.phoneNumber);
  const password = req.body && req.body.password;
  if (!phone) return res.status(400).json({ error: "Enter a valid phone number, including country code if outside India." });
  if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Password must be at least 8 characters and no more than 72 bytes." });
  }

  const db = getPool();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const setting = await client.query(
      "SELECT setting_value FROM app_settings WHERE setting_key = 'starting_balance_vc'"
    );
    const rawBalance = setting.rowCount ? Number(setting.rows[0].setting_value) : 10000;
    const startingBalance = Number.isSafeInteger(rawBalance) && rawBalance >= 0 && rawBalance <= 1000000000 ? rawBalance : 10000;
    const passwordHash = await bcrypt.hash(password, 12);
    const created = await client.query(
      `INSERT INTO players(phone_number, password_hash, balance_vc)
       VALUES ($1, $2, $3)
       RETURNING id, phone_number, balance_vc, created_at`,
      [phone, passwordHash, startingBalance]
    );
    // Record the starting virtual balance in the same transaction as account creation.
    await client.query(
      `INSERT INTO coin_transactions(player_id, amount_vc, balance_after_vc, transaction_type, idempotency_key)
       VALUES ($1, $2, $2, 'starting_balance', $3)`,
      [created.rows[0].id, startingBalance, `player:${created.rows[0].id}:opening-balance`]
    );
    await client.query("COMMIT");
    const player = created.rows[0];
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: "Account created, but sign-in could not be started. Please log in." });
      req.session.playerId = String(player.id);
      req.session.save(saveErr => {
        if (saveErr) return res.status(500).json({ error: "Account created, but session could not be saved. Please log in." });
        res.status(201).json({ authenticated: true, player: safePlayer(player) });
      });
    });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch {}
    if (err.code === "23505") return res.status(409).json({ error: "An account with this phone number already exists." });
    console.error("Player registration failed:", err.message);
    res.status(500).json({ error: "Could not create your account. Please try again." });
  } finally {
    client.release();
  }
});

router.post("/login", authLimiter, async (req, res) => {
  const phone = normalizePhone(req.body && req.body.phoneNumber);
  const password = req.body && req.body.password;
  if (!phone || typeof password !== "string" || password.length > 72) {
    return res.status(400).json({ error: "Enter your phone number and password." });
  }
  try {
    const result = await getPool().query(
      "SELECT id, phone_number, password_hash, balance_vc, created_at FROM players WHERE phone_number = $1",
      [phone]
    );
    const player = result.rows[0];
    const valid = player ? await bcrypt.compare(password, player.password_hash) : false;
    if (!valid) return res.status(401).json({ error: "Phone number or password is incorrect." });
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: "Could not start your session. Please try again." });
      req.session.playerId = String(player.id);
      req.session.save(saveErr => {
        if (saveErr) return res.status(500).json({ error: "Could not save your session. Please try again." });
        res.json({ authenticated: true, player: safePlayer(player) });
      });
    });
  } catch (err) {
    console.error("Player login failed:", err.message);
    res.status(500).json({ error: "Could not sign in. Please try again." });
  }
});

router.post("/logout", (req, res) => {
  req.session.destroy(err => {
    if (err) return res.status(500).json({ error: "Could not sign out. Please try again." });
    res.clearCookie("wingo.sid", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax"
    });
    res.json({ ok: true });
  });
});

module.exports = router;
