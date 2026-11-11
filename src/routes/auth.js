const router = require("express").Router();
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { revokeAccountSessions } = require("../services/session-security");
const rateLimit = require("express-rate-limit");
const { getPool, ensureReferralSchema, ensurePasswordRecoverySchema } = require("../services/database");

const recoveryRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "If the number is registered, a recovery request can be submitted. Please try again later." }
});

const recoveryVerifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many recovery attempts. Please wait and try again." } });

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
    await ensureReferralSchema();
    await ensurePasswordRecoverySchema();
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

router.post("/password-recovery/request", recoveryRequestLimiter, async (req, res) => {
  const genericMessage = "If an account matches that mobile number, a password recovery request has been recorded. If you do not receive further instructions, contact support.";
  const phone = normalizePhone(req.body && req.body.phoneNumber);
  if (!phone) return res.json({ ok: true, message: genericMessage });

  try {
    const db = getPool();
    await db.query("UPDATE player_password_recovery_requests SET status='expired',otp_hash=NULL,updated_at=NOW() WHERE status='otp_issued' AND otp_expires_at<=NOW() AND player_id=(SELECT id FROM players WHERE phone_number=$1)",[phone]);
    // The same public response is used for known and unknown numbers.
    const player = await db.query("SELECT id FROM players WHERE phone_number=$1 LIMIT 1", [phone]);
    if (player.rowCount) {
      await db.query(
        `INSERT INTO player_password_recovery_requests(player_id,status)
         VALUES($1,'pending')
         ON CONFLICT (player_id) WHERE status IN ('pending','otp_issued') DO NOTHING`,
        [player.rows[0].id]
      );
      await db.query(`INSERT INTO player_password_recovery_events(player_id,event_type,source_ip_hash) VALUES($1,'request_submitted',$2)`,[player.rows[0].id,crypto.createHash('sha256').update(String(req.ip||'')).digest('hex')]);
    }
    return res.json({ ok: true, message: genericMessage });
  } catch (err) {
    console.error("Password recovery request could not be recorded:", err.message);
    return res.status(503).json({ error: "Password recovery is temporarily unavailable. Please try again later." });
  }
});

function recoverySecret() { return process.env.RECOVERY_OTP_SECRET || process.env.SESSION_SECRET || ""; }
function otpDigest(requestId, otp) { return crypto.createHmac("sha256", recoverySecret()).update(`${requestId}:${otp}`).digest("hex"); }
router.post("/password-recovery/verify", recoveryVerifyLimiter, async (req, res) => {
  const phone = normalizePhone(req.body?.phoneNumber), otp = String(req.body?.otp || "").trim();
  const password = req.body?.newPassword;
  if (!phone || !/^\d{6}$/.test(otp) || typeof password !== "string" || password.length < 8 || Buffer.byteLength(password,"utf8") > 72)
    return res.status(400).json({error:"Enter the six-digit code and a password of at least 8 characters (maximum 72 bytes)."});
  if (recoverySecret().length < 32) return res.status(503).json({error:"Password recovery is not configured. Contact support."});
  const db=getPool(), client=await db.connect();
  try {
    await client.query("BEGIN");
    const q=await client.query(`SELECT r.id,r.player_id,r.status,r.otp_hash,r.otp_expires_at,r.otp_attempts FROM player_password_recovery_requests r JOIN players p ON p.id=r.player_id WHERE p.phone_number=$1 AND r.status='otp_issued' ORDER BY r.otp_issued_at DESC LIMIT 1 FOR UPDATE OF r`,[phone]);
    const r=q.rows[0];
    if(!r || r.status!=='otp_issued' || !r.otp_hash || !r.otp_expires_at || new Date(r.otp_expires_at)<=new Date() || r.otp_attempts>=5){
      if(r && r.status==='otp_issued' && r.otp_expires_at && new Date(r.otp_expires_at)<=new Date()) await client.query("UPDATE player_password_recovery_requests SET status='expired',otp_hash=NULL,updated_at=NOW() WHERE id=$1",[r.id]);
      await client.query("COMMIT"); return res.status(400).json({error:"The code is invalid or expired. Request a new recovery code."});
    }
    const expected=Buffer.from(r.otp_hash,'hex'), actual=Buffer.from(otpDigest(r.id,otp),'hex');
    if(expected.length!==actual.length || !crypto.timingSafeEqual(expected,actual)){
      const attempts=Number(r.otp_attempts)+1;
      await client.query("UPDATE player_password_recovery_requests SET otp_attempts=$2,status=CASE WHEN $2>=5 THEN 'expired' ELSE status END,otp_hash=CASE WHEN $2>=5 THEN NULL ELSE otp_hash END,updated_at=NOW() WHERE id=$1",[r.id,attempts]);
      await client.query("INSERT INTO player_password_recovery_events(request_id,player_id,event_type) VALUES($1,$2,'otp_rejected')",[r.id,r.player_id]);
      await client.query("COMMIT"); return res.status(400).json({error:attempts>=5?"Too many incorrect codes. Submit a new recovery request.":`Incorrect code. ${5-attempts} attempt(s) remaining.`});
    }
    const hash=await bcrypt.hash(password,12);
    await client.query("UPDATE players SET password_hash=$1,updated_at=NOW() WHERE id=$2",[hash,r.player_id]);
    await client.query("UPDATE player_password_recovery_requests SET status='completed',otp_hash=NULL,otp_expires_at=NULL,completed_at=NOW(),updated_at=NOW() WHERE id=$1",[r.id]);
    await client.query("INSERT INTO player_password_recovery_events(request_id,player_id,event_type) VALUES($1,$2,'password_reset')",[r.id,r.player_id]);
    await client.query("COMMIT");
    await revokeAccountSessions('playerId',r.player_id);
    return res.json({ok:true,message:"Password reset successfully. Please sign in again."});
  } catch(e){try{await client.query("ROLLBACK")}catch{} console.error("Password recovery verification failed:",e.message);return res.status(500).json({error:"Could not reset password. Please try again."});}
  finally{client.release();}
});

router.post("/register", authLimiter, async (req, res) => {
  const phone = normalizePhone(req.body && req.body.phoneNumber);
  const password = req.body && req.body.password;
  const referralCode = typeof (req.body && req.body.referralCode) === "string" ? req.body.referralCode.trim().toUpperCase() : "";
  if (!phone) return res.status(400).json({ error: "Enter a valid phone number, including country code if outside India." });
  if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Password must be at least 8 characters and no more than 72 bytes." });
  }

  const db = getPool();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const passwordHash = await bcrypt.hash(password, 12);
    let referrerId = null;
    if (referralCode) {
      const referrer = await client.query("SELECT id FROM players WHERE upper(referral_code)=$1", [referralCode]);
      if (!referrer.rowCount) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "That invitation code is not valid." });
      }
      referrerId = referrer.rows[0].id;
    }
    const created = await client.query(
      `INSERT INTO players(phone_number, password_hash, balance_vc, referred_by_player_id, referral_code)
       VALUES ($1, $2, 0, $3, 'WG' || upper(substr(md5(random()::text || clock_timestamp()::text),1,8)))
       RETURNING id, phone_number, balance_vc, created_at`,
      [phone, passwordHash, referrerId]
    );
    if (referrerId) {
      const codeUsed = await client.query("SELECT referral_code FROM players WHERE id=$1", [referrerId]);
      await client.query(`INSERT INTO player_referrals(referrer_player_id,referred_player_id,referral_code) VALUES($1,$2,$3)`, [referrerId, created.rows[0].id, codeUsed.rows[0].referral_code]);
    }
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
      "SELECT id, phone_number, password_hash, balance_vc, created_at, account_status FROM players WHERE phone_number = $1",
      [phone]
    );
    const player = result.rows[0];
    const valid = player ? await bcrypt.compare(password, player.password_hash) : false;
    if (!valid) return res.status(401).json({ error: "Phone number or password is incorrect." });
    if (player.account_status && player.account_status !== "active") return res.status(403).json({ error: "This account is blocked. Please contact support." });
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


router.patch("/profile", async (req, res) => {
  if (!req.session.playerId) return res.status(401).json({ error: "Please sign in to update your account." });
  const phone = normalizePhone(req.body && req.body.phoneNumber);
  const currentPassword = req.body && req.body.currentPassword;
  if (!phone || typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 72) {
    return res.status(400).json({ error: "Enter a valid phone number and your current password." });
  }
  try {
    const db = getPool();
    const existing = await db.query("SELECT id, password_hash FROM players WHERE id=$1", [req.session.playerId]);
    if (!existing.rowCount) return res.status(401).json({ error: "Your session has expired. Please sign in again." });
    if (!(await bcrypt.compare(currentPassword, existing.rows[0].password_hash))) {
      return res.status(403).json({ error: "Your current password is incorrect." });
    }
    const updated = await db.query(
      "UPDATE players SET phone_number=$1, updated_at=NOW() WHERE id=$2 RETURNING id, phone_number, balance_vc, created_at",
      [phone, req.session.playerId]
    );
    res.json({ player: safePlayer(updated.rows[0]) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "That phone number is already registered to another account." });
    console.error("Player profile update failed:", err.message);
    res.status(500).json({ error: "Could not update your account. Please try again." });
  }
});

router.post("/password", async (req, res) => {
  if (!req.session.playerId) return res.status(401).json({ error: "Please sign in to change your password." });
  const currentPassword = req.body && req.body.currentPassword;
  const newPassword = req.body && req.body.newPassword;
  if (typeof currentPassword !== "string" || typeof newPassword !== "string" ||
      newPassword.length < 8 || Buffer.byteLength(newPassword, "utf8") > 72) {
    return res.status(400).json({ error: "New password must be at least 8 characters and no more than 72 bytes." });
  }
  try {
    const db = getPool();
    const existing = await db.query("SELECT password_hash FROM players WHERE id=$1", [req.session.playerId]);
    if (!existing.rowCount) return res.status(401).json({ error: "Your session has expired. Please sign in again." });
    if (!(await bcrypt.compare(currentPassword, existing.rows[0].password_hash))) {
      return res.status(403).json({ error: "Your current password is incorrect." });
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await db.query("UPDATE players SET password_hash=$1, updated_at=NOW() WHERE id=$2", [passwordHash, req.session.playerId]);
    res.json({ ok: true });
  } catch (err) {
    console.error("Player password update failed:", err.message);
    res.status(500).json({ error: "Could not change your password. Please try again." });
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
module.exports.otpDigest = otpDigest;
module.exports.recoverySecret = recoverySecret;
