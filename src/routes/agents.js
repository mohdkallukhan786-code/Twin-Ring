const router=require('express').Router();
const bcrypt=require('bcryptjs');
const rateLimit=require('express-rate-limit');
const {getPool}=require('../services/database');
const {ensureAgentSchema,recordAgentActivity}=require('../services/agent-management');
const {getAgentReport}=require('../services/agent-reports');
const {ensureAgentNotificationsSchema}=require('../services/agent-notifications');
const limiter=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:'draft-7',legacyHeaders:false});
function ip(req){return String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'').split(',')[0].trim().slice(0,80)||null;}
async function requireAgent(req,res,next){
 if(!req.session.agentId)return res.status(401).json({error:'Agent login required.'});
 try{
  await ensureAgentSchema();
  const r=await getPool().query(`SELECT id,username,is_active,can_view_dashboard,can_view_players,can_view_reports,can_view_commissions,max_assigned_players FROM agent_accounts WHERE id=$1`,[req.session.agentId]);
  const a=r.rows[0];
  if(!a||!a.is_active){return req.session.destroy(()=>res.status(401).json({error:'Agent account is inactive.'}));}
  if(!a.can_view_dashboard)return res.status(403).json({error:'Agent portal access is disabled. Contact the administrator.'});
  req.agentRecord=a;req.session.agentUsername=a.username;next();
 }catch(e){console.error('Agent session validation failed:',e.message);res.status(503).json({error:'Agent service is not ready.'});}
}
function requireAgentSession(req,res,next){if(!req.session.agentId)return res.status(401).json({error:'Agent login required.'});next();}
function allow(permission){return(req,res,next)=>{if(req.agentRecord?.[permission]===true)return next();return res.status(403).json({error:'This feature is disabled for your agent account. Contact the administrator.'});};}
router.post('/login',limiter,async(req,res)=>{
 try{
  await ensureAgentSchema();
  const u=typeof req.body?.username==='string'?req.body.username.trim().toLowerCase():'';const p=req.body?.password;
  const r=await getPool().query('SELECT id,username,password_hash,is_active,can_view_dashboard FROM agent_accounts WHERE username=$1',[u]);const a=r.rows[0];
  if(!a||!a.is_active||typeof p!=='string'||!await bcrypt.compare(p,a.password_hash))return res.status(401).json({error:'Username or password is incorrect.'});
  if(!a.can_view_dashboard)return res.status(403).json({error:'Agent portal access is disabled. Contact the administrator.'});
  req.session.regenerate(e=>{
   if(e)return res.status(500).json({error:'Could not start agent session.'});
   req.session.agentId=String(a.id);req.session.agentUsername=a.username;
   req.session.save(async e2=>{
    if(e2)return res.status(500).json({error:'Could not save agent session.'});
    try{await getPool().query('UPDATE agent_accounts SET last_login_at=NOW() WHERE id=$1',[a.id]);}catch{}
    await recordAgentActivity(a.id,'login',{},ip(req));res.json({ok:true,username:a.username});
   });
  });
 }catch(e){console.error('Agent login failed:',e.message);res.status(503).json({error:'Agent service is not ready.'});}
});
router.get('/me',requireAgent,(req,res)=>res.json({authenticated:true,username:req.agentRecord.username,permissions:{dashboard:req.agentRecord.can_view_dashboard,players:req.agentRecord.can_view_players,reports:req.agentRecord.can_view_reports,commissions:req.agentRecord.can_view_commissions}}));
router.get('/notifications',requireAgent,async(req,res)=>{try{await ensureAgentNotificationsSchema();const r=await getPool().query(`SELECT n.id,n.title,n.body,n.category,n.created_at,(rd.notification_id IS NOT NULL) AS is_read FROM agent_notifications n LEFT JOIN agent_notification_reads rd ON rd.notification_id=n.id AND rd.agent_id=$1 WHERE n.agent_id=$1 ORDER BY n.created_at DESC LIMIT 100`,[req.session.agentId]);res.set('Cache-Control','no-store').json({notifications:r.rows.map(n=>({...n,id:String(n.id),isRead:n.is_read,createdAt:n.created_at}))});}catch(e){console.error('Agent notifications failed:',e.message);res.status(500).json({error:'Could not load notifications.'});}});
router.post('/notifications/:id/read',requireAgent,async(req,res)=>{if(!/^\d+$/.test(req.params.id))return res.status(400).json({error:'Invalid notification.'});try{await ensureAgentNotificationsSchema();const r=await getPool().query(`INSERT INTO agent_notification_reads(notification_id,agent_id) SELECT id,$2 FROM agent_notifications WHERE id=$1 AND agent_id=$2 ON CONFLICT DO NOTHING RETURNING notification_id`,[req.params.id,req.session.agentId]);const exists=await getPool().query('SELECT 1 FROM agent_notifications WHERE id=$1 AND agent_id=$2',[req.params.id,req.session.agentId]);if(!exists.rowCount)return res.status(404).json({error:'Notification not found.'});res.json({ok:true,changed:r.rowCount>0});}catch(e){res.status(500).json({error:'Could not mark notification as read.'});}});
router.post('/notifications/read-all',requireAgent,async(req,res)=>{try{await ensureAgentNotificationsSchema();const r=await getPool().query(`INSERT INTO agent_notification_reads(notification_id,agent_id) SELECT n.id,$1 FROM agent_notifications n WHERE n.agent_id=$1 ON CONFLICT DO NOTHING`,[req.session.agentId]);res.json({ok:true,markedRead:r.rowCount});}catch(e){res.status(500).json({error:'Could not mark notifications as read.'});}});
router.get('/dashboard',requireAgent,allow('can_view_dashboard'),async(req,res)=>{
 try{
  const id=req.session.agentId;
  const [count,activity]=await Promise.all([
   getPool().query('SELECT COUNT(*)::int AS assigned_players FROM agent_player_assignments WHERE agent_id=$1',[id]),
   getPool().query(`SELECT COUNT(b.id)::int AS bet_count,COALESCE(SUM(b.stake_vc),0)::text AS stake_vc,COUNT(DISTINCT b.player_id)::int AS active_players FROM agent_player_assignments a JOIN bets b ON b.player_id=a.player_id WHERE a.agent_id=$1 AND b.created_at>=NOW()-INTERVAL '30 days'`,[id])
  ]);
  await recordAgentActivity(id,'dashboard_viewed',{},ip(req));
  res.json({username:req.agentRecord.username,assignedPlayers:count.rows[0].assigned_players,activity:{betCount:activity.rows[0].bet_count,stakeVC:Number(activity.rows[0].stake_vc),activePlayers:activity.rows[0].active_players},permissions:{dashboard:true,players:req.agentRecord.can_view_players,reports:req.agentRecord.can_view_reports,commissions:req.agentRecord.can_view_commissions},maxAssignedPlayers:req.agentRecord.max_assigned_players});
 }catch(e){console.error('Agent dashboard failed:',e.message);res.status(500).json({error:'Could not load agent dashboard.'});}
});
router.get('/players',requireAgent,allow('can_view_players'),async(req,res)=>{
 try{
  const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,80):'';
  const pattern=`%${search.replace(/[\\%_]/g,'\\$&')}%`;
  const r=await getPool().query(`SELECT p.id,p.phone_number,p.balance_vc,p.created_at,a.assigned_at FROM agent_player_assignments a JOIN players p ON p.id=a.player_id WHERE a.agent_id=$1 AND ($2='' OR p.phone_number ILIKE $3 OR p.id::text=$2) ORDER BY a.assigned_at DESC LIMIT 500`,[req.session.agentId,search,pattern]);
  await recordAgentActivity(req.session.agentId,'player_list_viewed',{search:search||null,resultCount:r.rowCount},ip(req));
  res.json({players:r.rows.map(p=>({id:String(p.id),phoneNumber:p.phone_number,balanceVC:Number(p.balance_vc),createdAt:p.created_at,assignedAt:p.assigned_at}))});
 }catch(e){console.error('Agent players failed:',e.message);res.status(500).json({error:'Could not load assigned players.'});}
});
router.get('/reports',requireAgent,allow('can_view_reports'),async(req,res)=>{
 try{const report=await getAgentReport(req.session.agentId,req.query.from,req.query.to);await recordAgentActivity(req.session.agentId,'report_viewed',{from:report.from,to:report.to},ip(req));res.json({username:req.session.agentUsername,...report});}
 catch(e){const status=/date/i.test(e.message)?400:500;console.error('Agent report failed:',e.message);res.status(status).json({error:e.message||'Could not load your report.'});}
});
router.get('/commissions',requireAgent,allow('can_view_commissions'),async(req,res)=>{
 try{const r=await getPool().query(`SELECT id,amount_vc,period_from,period_to,note,status,created_at,reviewed_at,paid_at FROM agent_commissions WHERE agent_id=$1 ORDER BY created_at DESC LIMIT 200`,[req.session.agentId]);await recordAgentActivity(req.session.agentId,'commissions_viewed',{},ip(req));res.json({commissions:r.rows.map(x=>({...x,id:String(x.id),amountVC:Number(x.amount_vc)}))});}
 catch(e){console.error('Agent commission history failed:',e.message);res.status(500).json({error:'Could not load commission history.'});}
});
router.post('/logout',requireAgentSession,(req,res)=>{const id=req.session.agentId;recordAgentActivity(id,'logout',{},ip(req)).finally(()=>req.session.destroy(e=>{if(e)return res.status(500).json({error:'Could not log out.'});res.clearCookie('wingo.sid',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax'});res.json({ok:true});}));});
module.exports=router;
