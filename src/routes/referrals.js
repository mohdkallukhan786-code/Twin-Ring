const router = require("express").Router();
const { getPool, ensureReferralSchema, ensureDailyRewardSchema } = require("../services/database");
const { ensureWalletAccountingSchema } = require("../services/wallet-accounting");

router.use(async (_req, res, next) => {
  try { await ensureReferralSchema(); await ensureWalletAccountingSchema(getPool()); await ensureDailyRewardSchema(); next(); }
  catch (err) { console.error("Referral schema setup failed:", err.message); res.status(503).json({ error: "Referral service is temporarily unavailable." }); }
});

router.use((req, res, next) => {
  if (!req.session.playerId) return res.status(401).json({ error: "Please sign in to view your invitations." });
  next();
});

function localClaimDate(timeZone){const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const v=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${v.year}-${v.month}-${v.day}`;}
router.get('/daily-reward',async(req,res)=>{try{const c=await getPool().query(`SELECT id,title,description,amount_vc,wagering_multiplier,timezone FROM daily_reward_campaigns WHERE enabled=TRUE AND (starts_at IS NULL OR starts_at<=NOW()) AND (ends_at IS NULL OR ends_at>NOW()) ORDER BY updated_at DESC LIMIT 1`);if(!c.rowCount)return res.json({available:false});const campaign=c.rows[0],day=localClaimDate(campaign.timezone);const claim=await getPool().query('SELECT id,created_at FROM daily_reward_claims WHERE campaign_id=$1 AND player_id=$2 AND claim_date=$3',[campaign.id,req.session.playerId,day]);res.json({available:!claim.rowCount,campaign:{id:String(campaign.id),title:campaign.title,description:campaign.description,amountVC:Number(campaign.amount_vc),claimed:!!claim.rowCount,claimDate:day}});}catch(e){console.error('Daily reward status failed:',e.message);res.status(500).json({error:'Could not load daily reward.'});}});
router.post('/daily-reward/claim',async(req,res)=>{const client=await getPool().connect();try{await client.query('BEGIN');const c=await client.query(`SELECT * FROM daily_reward_campaigns WHERE enabled=TRUE AND (starts_at IS NULL OR starts_at<=NOW()) AND (ends_at IS NULL OR ends_at>NOW()) ORDER BY updated_at DESC LIMIT 1 FOR SHARE`);if(!c.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'No active daily reward campaign.'});}const campaign=c.rows[0],day=localClaimDate(campaign.timezone);const exists=await client.query('SELECT id FROM daily_reward_claims WHERE campaign_id=$1 AND player_id=$2 AND claim_date=$3',[campaign.id,req.session.playerId,day]);if(exists.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'You have already claimed today’s reward.'});}const player=await client.query("SELECT id,balance_vc FROM players WHERE id=$1 AND account_status='active' FOR UPDATE",[req.session.playerId]);if(!player.rowCount){await client.query('ROLLBACK');return res.status(403).json({error:'Active player account required.'});}const balance=Number(player.rows[0].balance_vc),amount=Number(campaign.amount_vc);if(!Number.isSafeInteger(balance+amount)){throw new Error('Wallet amount overflow');}await client.query('UPDATE players SET balance_vc=balance_vc+$1,updated_at=NOW() WHERE id=$2',[amount,req.session.playerId]);const source=await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,wagering_completed_vc,reference_type,reference_id) VALUES($1,'reward',$2,$2,$3,0,'daily_reward_campaign',$4) RETURNING id`,[req.session.playerId,amount,amount*Number(campaign.wagering_multiplier),campaign.id]);const claim=await client.query(`INSERT INTO daily_reward_claims(campaign_id,player_id,claim_date,amount_vc,wallet_source_id) VALUES($1,$2,$3,$4,$5) RETURNING id`,[campaign.id,req.session.playerId,day,amount,source.rows[0].id]);const after=balance+amount;await client.query(`INSERT INTO coin_transactions(player_id,amount_vc,balance_after_vc,transaction_type,idempotency_key) VALUES($1,$2,$3,'daily_reward',$4)`,[req.session.playerId,amount,after,`daily-reward:${campaign.id}:${req.session.playerId}:${day}`]);await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,amount_vc,details) VALUES(NULL,'SYSTEM','daily_reward_claimed',$1,$2,$3::jsonb)`,[req.session.playerId,amount,JSON.stringify({campaignId:String(campaign.id),claimId:String(claim.rows[0].id),claimDate:day})]);await client.query('COMMIT');res.json({ok:true,amountVC:amount,balanceVC:after,message:'Daily reward credited.'});}catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return res.status(409).json({error:'You have already claimed today’s reward.'});console.error('Daily reward claim failed:',e.message);res.status(500).json({error:'Could not claim daily reward.'});}finally{client.release();}});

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
    const rewards = await db.query(`
      SELECT id, recipient_role, deposit_number, deposit_amount_vc, percentage, reward_vc, created_at
      FROM referral_rewards WHERE recipient_player_id=$1
      ORDER BY created_at DESC LIMIT 100`, [req.session.playerId]);
    const rewardTotal = rewards.rows.reduce((sum, row) => sum + Number(row.reward_vc), 0);
    const invited = await db.query(`
      SELECT r.id, r.status, r.created_at, p.phone_number
      FROM player_referrals r JOIN players p ON p.id=r.referred_player_id
      WHERE r.referrer_player_id=$1 ORDER BY r.created_at DESC LIMIT 100`, [req.session.playerId]);
    const code = own.rows[0].referral_code;
    res.json({
      referralCode: code,
      referralLink: `${req.protocol}://${req.get("host")}/account.html?ref=${encodeURIComponent(code)}`,
      summary: summary.rows[0],
      rewardTotalVC: rewardTotal,
      rewards: rewards.rows.map(row => ({ id: String(row.id), recipientRole: row.recipient_role, depositNumber: Number(row.deposit_number), depositAmountVC: Number(row.deposit_amount_vc), percentage: Number(row.percentage), rewardVC: Number(row.reward_vc), createdAt: row.created_at })),
      referrals: invited.rows.map(row => ({ id: String(row.id), phoneNumber: row.phone_number.replace(/^(\+?\d{2,4})?(\d{3})\d+(\d{2})$/, "$1$2••••$3"), status: row.status, createdAt: row.created_at })),
      rewardNotice: "When enabled by the administrator, both the inviter and invited player receive a separate capped percentage reward on each of the first two approved deposits. Each reward has a 4× wagering requirement."
    });
  } catch (err) {
    console.error("Referral dashboard failed:", err.message);
    res.status(500).json({ error: "Could not load your invitation details." });
  }
});

module.exports = router;
