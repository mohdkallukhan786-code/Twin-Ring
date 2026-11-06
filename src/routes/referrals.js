const router = require("express").Router();
const { getPool, ensureReferralSchema } = require("../services/database");
router.use(async (_req,res,next)=>{try{await ensureReferralSchema();next();}catch(err){console.error("Referral schema setup failed:",err.message);res.status(503).json({error:"Referral service is temporarily unavailable."});}});
router.use((req,res,next)=>{if(!req.session.playerId)return res.status(401).json({error:"Please sign in to view your invitations."});next();});
router.get("/me",async(req,res)=>{
 try{
  const db=getPool();
  const own=await db.query("SELECT referral_code FROM players WHERE id=$1",[req.session.playerId]);
  if(!own.rowCount)return res.status(404).json({error:"Player account not found."});
  const summary=await db.query(`SELECT COUNT(*)::int AS total,COUNT(*) FILTER(WHERE EXISTS(SELECT 1 FROM referral_rewards rr WHERE rr.referral_id=pr.id))::int AS rewarded,COUNT(*) FILTER(WHERE EXISTS(SELECT 1 FROM deposit_requests d WHERE d.player_id=pr.referred_player_id AND d.status='approved'))::int AS qualified FROM player_referrals pr WHERE pr.referrer_player_id=$1`,[req.session.playerId]);
  const invited=await db.query(`SELECT r.id,r.status,r.created_at,p.phone_number,COUNT(rr.id)::int AS rewards_count,COALESCE(SUM(rr.reward_vc),0)::bigint AS rewards_vc FROM player_referrals r JOIN players p ON p.id=r.referred_player_id LEFT JOIN referral_rewards rr ON rr.referral_id=r.id WHERE r.referrer_player_id=$1 GROUP BY r.id,p.phone_number ORDER BY r.created_at DESC LIMIT 100`,[req.session.playerId]);
  const rewards=await db.query(`SELECT rr.id,rr.deposit_number,rr.deposit_amount_vc,rr.percentage,rr.reward_vc,rr.created_at,p.phone_number FROM referral_rewards rr JOIN players p ON p.id=rr.referred_player_id WHERE rr.referrer_player_id=$1 ORDER BY rr.created_at DESC LIMIT 100`,[req.session.playerId]);
  const cfg=await db.query("SELECT setting_value FROM app_settings WHERE setting_key='referral_reward_settings'");const settings=cfg.rows[0]?.setting_value||{enabled:false};
  const code=own.rows[0].referral_code;
  res.json({referralCode:code,referralLink:`${req.protocol}://${req.get("host")}/account.html?ref=${encodeURIComponent(code)}`,summary:summary.rows[0],referrals:invited.rows.map(r=>({id:String(r.id),phoneNumber:r.phone_number.replace(/^(\+?\d{2,4})?(\d{3})\d+(\d{2})$/,"$1$2••••$3"),status:r.status,createdAt:r.created_at,rewardsCount:Number(r.rewards_count),rewardsVC:Number(r.rewards_vc)})),rewards:rewards.rows.map(r=>({id:String(r.id),depositNumber:Number(r.deposit_number),depositAmountVC:Number(r.deposit_amount_vc),percentage:Number(r.percentage),rewardVC:Number(r.reward_vc),createdAt:r.created_at,referredPhone:r.phone_number.replace(/^(\+?\d{2,4})?(\d{3})\d+(\d{2})$/,"$1$2••••$3")})),rewardSettings:{enabled:settings.enabled===true,percentage:Number(settings.percentage||0),maxRewardVC:Number(settings.maxRewardVC||0)},rewardNotice:settings.enabled===true?"Referral rewards are enabled. The first and second approved deposits can each earn a percentage reward, subject to the maximum cap.":"Your invitations are tracked. Referral rewards are currently disabled by the administrator."});
 }catch(err){console.error("Referral dashboard failed:",err.message);res.status(500).json({error:"Could not load your invitation details."});}
});
module.exports=router;
