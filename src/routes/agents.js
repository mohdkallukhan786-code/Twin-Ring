const router=require('express').Router();
const bcrypt=require('bcryptjs');
const rateLimit=require('express-rate-limit');
const {getPool}=require('../services/database');
const {ensureAgentSchema}=require('../services/agent-management');
const loginLimiter=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:'draft-7',legacyHeaders:false,message:{error:'Too many login attempts. Wait 15 minutes and try again.'}});
router.use(async(_req,res,next)=>{try{if(!process.env.DATABASE_URL)return res.status(503).json({error:'Database is unavailable.'});await ensureAgentSchema();next();}catch(e){console.error('Agent schema error:',e.message);res.status(503).json({error:'Agent service is not ready.'});}});
router.post('/login',loginLimiter,async(req,res)=>{
 const username=typeof req.body?.username==='string'?req.body.username.trim().toLowerCase():'';const password=req.body?.password;
 try{const r=await getPool().query('SELECT id,agent_code,username,password_hash,is_active FROM agent_accounts WHERE username=$1',[username]);const a=r.rows[0];const valid=a&&a.is_active&&typeof password==='string'?await bcrypt.compare(password,a.password_hash):false;if(!valid)return res.status(401).json({error:'Username or password is incorrect.'});
 req.session.regenerate(err=>{if(err)return res.status(500).json({error:'Could not start agent session.'});req.session.agentId=String(a.id);req.session.agentCode=a.agent_code;req.session.agentUsername=a.username;req.session.save(async saveErr=>{if(saveErr)return res.status(500).json({error:'Could not save agent session.'});await getPool().query('UPDATE agent_accounts SET last_login_at=NOW() WHERE id=$1',[a.id]);res.json({ok:true,agentCode:a.agent_code,username:a.username});});});
 }catch(e){console.error('Agent login failed:',e.message);res.status(500).json({error:'Could not sign in.'});}
});
router.get('/me',async(req,res)=>{if(!req.session.agentId)return res.json({authenticated:false});try{const r=await getPool().query('SELECT agent_code,username,is_active FROM agent_accounts WHERE id=$1',[req.session.agentId]);const a=r.rows[0];if(!a||!a.is_active)return req.session.destroy(()=>res.json({authenticated:false}));res.json({authenticated:true,agentCode:a.agent_code,username:a.username});}catch(e){res.status(500).json({error:'Could not load agent profile.'});}});
router.post('/logout',(req,res)=>{if(!req.session.agentId)return res.json({ok:true});req.session.destroy(e=>{if(e)return res.status(500).json({error:'Could not log out.'});res.clearCookie('wingo.sid',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax'});res.json({ok:true});});});
router.get('/dashboard',async(req,res)=>{if(!req.session.agentId)return res.status(401).json({error:'Agent login required.'});try{
 const active=await getPool().query('SELECT is_active FROM agent_accounts WHERE id=$1',[req.session.agentId]);if(!active.rowCount||!active.rows[0].is_active)return req.session.destroy(()=>res.status(401).json({error:'This agent account is inactive. Contact the administrator.'}));
 const [players,summary]=await Promise.all([
  getPool().query(`SELECT p.id,p.phone_number,p.balance_vc,p.created_at,a.assigned_at,
    (SELECT COUNT(*)::int FROM bets b WHERE b.player_id=p.id) AS total_bets,
    (SELECT COALESCE(SUM(b.stake_vc),0)::text FROM bets b WHERE b.player_id=p.id) AS total_stake_vc,
    (SELECT MAX(b.created_at) FROM bets b WHERE b.player_id=p.id) AS last_bet_at
    FROM agent_player_assignments a JOIN players p ON p.id=a.player_id WHERE a.agent_id=$1 ORDER BY a.assigned_at DESC LIMIT 500`,[req.session.agentId]),
  getPool().query('SELECT COUNT(*)::int AS count,COALESCE(SUM(p.balance_vc),0)::text AS balance FROM agent_player_assignments a JOIN players p ON p.id=a.player_id WHERE a.agent_id=$1',[req.session.agentId])
 ]);
 res.json({agentCode:req.session.agentCode,username:req.session.agentUsername,totalPlayers:summary.rows[0].count,totalPlayerBalanceVC:Number(summary.rows[0].balance),players:players.rows.map(p=>({playerId:String(p.id),phoneNumber:p.phone_number,balanceVC:Number(p.balance_vc),joinedAt:p.created_at,assignedAt:p.assigned_at,totalBets:Number(p.total_bets),totalStakeVC:Number(p.total_stake_vc),lastBetAt:p.last_bet_at}))});
 }catch(e){console.error('Agent dashboard failed:',e.message);res.status(500).json({error:'Could not load assigned players.'});}});
module.exports=router;
