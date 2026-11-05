const router = require("express").Router();
const { getPool, ensureReferralSchema } = require("../services/database");

router.use(async (_req, res, next) => {
  try { await ensureReferralSchema(); next(); }
  catch (err) { console.error("Referral schema setup failed:", err.message); res.status(503).json({ error: "Referral service is temporarily unavailable." }); }
});

router.use((req, res, next) => {
  if (!req.session.playerId) return res.status(401).json({ error: "Please sign in to view your invitations." });
  next();
});

router.get("/me", async (req, res) => {
  try {
    const db = getPool();
    const own = await db.query("SELECT referral_code FROM players WHERE id=$1", [req.session.playerId]);
    if (!own.rowCount) return res.status(404).json({ error: "Player account not found." });
    const summary = await db.query(`
      SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status IN ('qualified','rewarded'))::int AS qualified,
        COUNT(*) FILTER (WHERE status='rewarded')::int AS rewarded
      FROM player_referrals WHERE referrer_player_id=$1`, [req.session.playerId]);
    const invited = await db.query(`
      SELECT r.id, r.status, r.created_at, p.phone_number
      FROM player_referrals r JOIN players p ON p.id=r.referred_player_id
      WHERE r.referrer_player_id=$1 ORDER BY r.created_at DESC LIMIT 100`, [req.session.playerId]);
    const code = own.rows[0].referral_code;
    res.json({
      referralCode: code,
      referralLink: `${req.protocol}://${req.get("host")}/account.html?ref=${encodeURIComponent(code)}`,
      summary: summary.rows[0],
      referrals: invited.rows.map(row => ({ id: String(row.id), phoneNumber: row.phone_number.replace(/^(\+?\d{2,4})?(\d{3})\d+(\d{2})$/, "$1$2••••$3"), status: row.status, createdAt: row.created_at })),
      rewardNotice: "Referral rewards are not enabled yet. Your invitations are being tracked; rewards will be configured before any coins are credited."
    });
  } catch (err) {
    console.error("Referral dashboard failed:", err.message);
    res.status(500).json({ error: "Could not load your invitation details." });
  }
});

module.exports = router;
