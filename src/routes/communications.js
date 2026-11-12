const router = require("express").Router();
const { getPool, ensurePhase3Schema } = require("../services/database");
const { ensureAgentSchema } = require('../services/agent-management');

async function ensureCommunicationsSchema() {
  const db = getPool();
  await ensurePhase3Schema();
  await ensureAgentSchema();
  await db.query(`
    CREATE TABLE IF NOT EXISTS player_feedback (id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id), category VARCHAR(24) NOT NULL DEFAULT 'general' CHECK(category IN('general','bug','payment','account','game','other')), message VARCHAR(2000) NOT NULL CHECK(length(message) BETWEEN 5 AND 2000), status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK(status IN('open','reviewing','resolved','closed')), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE INDEX IF NOT EXISTS player_feedback_status_created_idx ON player_feedback(status,created_at DESC);
    CREATE TABLE IF NOT EXISTS announcements (
      id BIGSERIAL PRIMARY KEY,
      title VARCHAR(120) NOT NULL,
      body VARCHAR(2000) NOT NULL,
      status VARCHAR(12) NOT NULL DEFAULT 'published' CHECK (status IN ('published','archived')),
      created_by_admin_id BIGINT REFERENCES administrators(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      archived_at TIMESTAMPTZ
    );
    ALTER TABLE announcements ADD COLUMN IF NOT EXISTS audience_type VARCHAR(24) NOT NULL DEFAULT 'all';
    ALTER TABLE announcements ADD COLUMN IF NOT EXISTS target_player_id BIGINT REFERENCES players(id) ON DELETE SET NULL;
    ALTER TABLE announcements ADD COLUMN IF NOT EXISTS target_agent_id BIGINT;
    ALTER TABLE announcements ADD COLUMN IF NOT EXISTS archived_by_admin_id BIGINT REFERENCES administrators(id);
    ALTER TABLE administrators ADD COLUMN IF NOT EXISTS is_owner BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE administrators ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE administrators ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '[]'::jsonb;
    CREATE INDEX IF NOT EXISTS announcements_status_created_idx ON announcements(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS announcements_target_player_idx ON announcements(target_player_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS admin_notification_preferences(admin_id BIGINT PRIMARY KEY REFERENCES administrators(id) ON DELETE CASCADE, feedback_alerts BOOLEAN NOT NULL DEFAULT TRUE, communication_alerts BOOLEAN NOT NULL DEFAULT TRUE, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS admin_inbox_notifications(id BIGSERIAL PRIMARY KEY, admin_id BIGINT NOT NULL REFERENCES administrators(id) ON DELETE CASCADE, category VARCHAR(30) NOT NULL, title VARCHAR(160) NOT NULL, body VARCHAR(1000) NOT NULL, related_id BIGINT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), read_at TIMESTAMPTZ);
    CREATE INDEX IF NOT EXISTS admin_inbox_unread_idx ON admin_inbox_notifications(admin_id,created_at DESC) WHERE read_at IS NULL;
    CREATE TABLE IF NOT EXISTS player_announcement_reads (
      player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      announcement_id BIGINT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(player_id, announcement_id)
    );
  `);
}
function requireDb(_req,res,next){
  if(!process.env.DATABASE_URL||!getPool()) return res.status(503).json({error:"Database is unavailable."});
  ensureCommunicationsSchema().then(next).catch(err=>{console.error("Communications schema error:",err.message);res.status(503).json({error:"Announcements are not ready yet."});});
}
function requirePlayer(req,res,next){if(!req.session.playerId)return res.status(401).json({error:"Please sign in to view notifications."});next();}
async function requireAdmin(req,res,next){
 if(!req.session.adminId)return res.status(401).json({error:"Admin login required."});
 try{const r=await getPool().query("SELECT is_owner,is_active,permissions FROM administrators WHERE id=$1",[req.session.adminId]);const a=r.rows[0];
  if(!a||!a.is_active)return res.status(401).json({error:"This administrator account is inactive."});
  if(a.is_owner!==true&&(!Array.isArray(a.permissions)||!(a.permissions.includes("system")||a.permissions.includes("communications"))))return res.status(403).json({error:"You do not have permission to manage announcements."});
  next();
 }catch(err){console.error("Announcement admin permission check failed:",err.message);res.status(503).json({error:"Could not validate administrator access."});}
}
router.use(requireDb);

router.post('/feedback',requirePlayer,async(req,res)=>{const category=['general','bug','payment','account','game','other'].includes(req.body?.category)?req.body.category:'general';const message=typeof req.body?.message==='string'?req.body.message.trim():'';if(message.length<5||message.length>2000)return res.status(400).json({error:'Feedback must be 5–2,000 characters.'});try{const recent=await getPool().query("SELECT COUNT(*)::int AS n FROM player_feedback WHERE player_id=$1 AND created_at>NOW()-INTERVAL '1 hour'",[req.session.playerId]);if(recent.rows[0].n>=5)return res.status(429).json({error:'You have reached the feedback limit. Please try again later.'});const r=await getPool().query('INSERT INTO player_feedback(player_id,category,message) VALUES($1,$2,$3) RETURNING id,status,created_at',[req.session.playerId,category,message]);await getPool().query(`INSERT INTO admin_inbox_notifications(admin_id,category,title,body,related_id) SELECT a.id,'feedback','New player feedback',LEFT($1,1000),$2 FROM administrators a LEFT JOIN admin_notification_preferences p ON p.admin_id=a.id WHERE a.is_active=true AND COALESCE(p.feedback_alerts,true)=true`,[message,r.rows[0].id]).catch(()=>{});res.status(201).json({ok:true,feedback:{id:String(r.rows[0].id),status:r.rows[0].status,createdAt:r.rows[0].created_at},message:'Thank you. Your feedback has been sent to the support team.'});}catch(e){console.error('Player feedback submission failed:',e.message);res.status(500).json({error:'Could not submit feedback.'});}});
router.get('/my-feedback',requirePlayer,async(req,res)=>{try{const r=await getPool().query('SELECT id,category,message,status,created_at,updated_at FROM player_feedback WHERE player_id=$1 ORDER BY created_at DESC LIMIT 50',[req.session.playerId]);res.json({feedback:r.rows.map(x=>({...x,id:String(x.id)}))});}catch(e){res.status(500).json({error:'Could not load your feedback history.'});}});
router.get("/announcements",requirePlayer,async(req,res)=>{
  try {
    const result=await getPool().query(`SELECT a.id,a.title,a.body,a.created_at,
      (r.announcement_id IS NOT NULL) AS is_read
      FROM announcements a LEFT JOIN player_announcement_reads r
      ON r.announcement_id=a.id AND r.player_id=$1
      WHERE a.status='published' AND (a.audience_type='all' OR (a.audience_type='player' AND a.target_player_id=$1) OR (a.audience_type='agent_assigned' AND EXISTS(SELECT 1 FROM agent_player_assignments ap WHERE ap.player_id=$1 AND ap.agent_id=a.target_agent_id))) ORDER BY a.created_at DESC LIMIT 100`,[req.session.playerId]);
    res.set("Cache-Control","no-store").json({announcements:result.rows.map(a=>({...a,id:String(a.id),isRead:a.is_read,createdAt:a.created_at}))});
  } catch(err){console.error("Load announcements failed:",err.message);res.status(500).json({error:"Could not load notifications."});}
});
// Status updates for the player's own deposit and withdrawal requests.
// Only reviewed requests are surfaced; pending requests remain visible in wallet history.
router.get("/wallet-activity",requirePlayer,async(req,res)=>{
  try{
    const result=await getPool().query(`
      SELECT 'deposit'::text AS request_type,id,amount_vc,status,admin_note,created_at,reviewed_at
      FROM deposit_requests WHERE player_id=$1 AND status IN ('approved','rejected')
      UNION ALL
      SELECT 'withdrawal'::text AS request_type,id,amount_vc,status,admin_note,created_at,reviewed_at
      FROM withdrawal_requests WHERE player_id=$1 AND status IN ('approved','rejected')
      ORDER BY reviewed_at DESC NULLS LAST,created_at DESC LIMIT 50`,[req.session.playerId]);
    res.set("Cache-Control","no-store").json({updates:result.rows.map(row=>({
      id:String(row.id),type:row.request_type,amountVC:Number(row.amount_vc),status:row.status,
      adminNote:row.admin_note,createdAt:row.created_at,reviewedAt:row.reviewed_at
    }))});
  }catch(err){console.error("Wallet status notifications failed:",err.message);res.status(500).json({error:"Could not load wallet updates."});}
});

router.post("/announcements/:id/read",requirePlayer,async(req,res)=>{
  const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:"Invalid announcement."});
  try {
    const result=await getPool().query("INSERT INTO player_announcement_reads(player_id,announcement_id) SELECT $1,id FROM announcements WHERE id=$2 AND status='published' ON CONFLICT(player_id,announcement_id) DO NOTHING RETURNING announcement_id",[req.session.playerId,id]);
    const exists=await getPool().query("SELECT 1 FROM announcements WHERE id=$1 AND status='published'",[id]);
    if(!exists.rowCount)return res.status(404).json({error:"Announcement not found."});
    res.json({ok:true,read:true,changed:result.rowCount>0});
  }catch(err){console.error("Mark announcement read failed:",err.message);res.status(500).json({error:"Could not update notification."});}
});
router.get("/admin/announcements",requireAdmin,async(req,res)=>{
  const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,100):'';
  const status=['published','archived','all'].includes(req.query.status)?req.query.status:'all';
  const audience=['all','player','agent_assigned','all_audiences'].includes(req.query.audience)?req.query.audience:'all_audiences';
  try{const result=await getPool().query(`SELECT a.id,a.title,a.body,a.status,a.audience_type,a.target_player_id,a.target_agent_id,a.created_at,a.archived_at,ad.username AS created_by,
    CASE WHEN a.audience_type='all' THEN (SELECT COUNT(*)::int FROM players p WHERE p.account_status='active') WHEN a.audience_type='player' THEN (SELECT COUNT(*)::int FROM players p WHERE p.id=a.target_player_id AND p.account_status='active') ELSE (SELECT COUNT(*)::int FROM agent_player_assignments ap JOIN players p ON p.id=ap.player_id WHERE ap.agent_id=a.target_agent_id AND p.account_status='active') END AS eligible_count,
    (SELECT COUNT(*)::int FROM player_announcement_reads r WHERE r.announcement_id=a.id) AS read_count
    FROM announcements a LEFT JOIN administrators ad ON ad.id=a.created_by_admin_id
    WHERE ($1='all' OR a.status=$1) AND ($2='all_audiences' OR a.audience_type=$2) AND ($3='' OR a.title ILIKE '%'||$3||'%' OR a.body ILIKE '%'||$3||'%') ORDER BY a.created_at DESC LIMIT 250`,[status,audience,search]);
    res.set('Cache-Control','no-store').json({announcements:result.rows.map(a=>({...a,id:String(a.id),targetPlayerId:a.target_player_id==null?null:String(a.target_player_id),targetAgentId:a.target_agent_id==null?null:String(a.target_agent_id),eligibleCount:Number(a.eligible_count),readCount:Number(a.read_count),createdAt:a.created_at,archivedAt:a.archived_at,createdBy:a.created_by,deliveryStatus:a.status==='archived'?'archived':(Number(a.eligible_count)>0?'in_app_available':'no_recipients')}))});
  }catch(err){console.error('Admin announcements failed:',err.message);res.status(500).json({error:'Could not load announcements.'});}
});
router.post('/admin/announcements/preview',requireAdmin,async(req,res)=>{
  const audience=req.body?.audienceType||'all';const target=req.body?.targetId;
  if(!['all','player','agent_assigned'].includes(audience))return res.status(400).json({error:'Choose a supported audience.'});
  try{let q;if(audience==='all')q=await getPool().query("SELECT COUNT(*)::int AS n FROM players WHERE account_status='active'");else if(audience==='player'&&/^\d+$/.test(String(target||'')))q=await getPool().query("SELECT COUNT(*)::int AS n FROM players WHERE id=$1 AND account_status='active'",[target]);else if(audience==='agent_assigned'&&/^\d+$/.test(String(target||''))){await ensureAgentSchema();q=await getPool().query("SELECT COUNT(*)::int AS n FROM agent_player_assignments ap JOIN players p ON p.id=ap.player_id WHERE ap.agent_id=$1 AND p.account_status='active'",[target]);}else return res.status(400).json({error:'Select a valid target.'});res.json({audienceType:audience,estimatedRecipients:Number(q.rows[0].n),delivery:'In-app notification',scheduledPublishing:false});}catch(e){res.status(500).json({error:'Could not preview audience.'});}
});
router.post('/admin/announcements',requireAdmin,async(req,res)=>{
  const title=typeof req.body?.title==='string'?req.body.title.trim():'';const body=typeof req.body?.body==='string'?req.body.body.trim():'';const audience=req.body?.audienceType||'all';const target=req.body?.targetId??null;
  if(title.length<3||title.length>120)return res.status(400).json({error:'Title must be 3–120 characters.'});if(body.length<3||body.length>2000)return res.status(400).json({error:'Message must be 3–2,000 characters.'});if(!['all','player','agent_assigned'].includes(audience))return res.status(400).json({error:'Choose a supported audience.'});
  try{let playerId=null,agentId=null;if(audience==='player'){if(!/^\d+$/.test(String(target||'')))return res.status(400).json({error:'Enter a valid player ID.'});const p=await getPool().query("SELECT id FROM players WHERE id=$1 AND account_status='active'",[target]);if(!p.rowCount)return res.status(404).json({error:'Active player not found.'});playerId=p.rows[0].id;}if(audience==='agent_assigned'){if(!/^\d+$/.test(String(target||'')))return res.status(400).json({error:'Select an agent.'});await ensureAgentSchema();const a=await getPool().query('SELECT id FROM agent_accounts WHERE id=$1 AND is_active=true',[target]);if(!a.rowCount)return res.status(404).json({error:'Active agent not found.'});agentId=a.rows[0].id;}
    const db=getPool(),c=await db.connect();let a;try{await c.query('BEGIN');const r=await c.query("INSERT INTO announcements(title,body,created_by_admin_id,audience_type,target_player_id,target_agent_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,title,body,status,audience_type,created_at",[title,body,req.session.adminId,audience,playerId,agentId]);a=r.rows[0];await c.query("INSERT INTO admin_audit_log(admin_id,admin_username,action,details) SELECT id,username,'player_announcement_published',$2::jsonb FROM administrators WHERE id=$1",[req.session.adminId,JSON.stringify({announcementId:String(a.id),audienceType:audience,targetId:target==null?null:String(target),title})]);await c.query(`INSERT INTO admin_inbox_notifications(admin_id,category,title,body,related_id) SELECT ad.id,'communication','Announcement published',$1,$2 FROM administrators ad LEFT JOIN admin_notification_preferences pref ON pref.admin_id=ad.id WHERE ad.is_active=true AND ad.id<>$3 AND COALESCE(pref.communication_alerts,true)=true`,[title,a.id,req.session.adminId]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
    res.status(201).json({ok:true,announcement:{...a,id:String(a.id),createdAt:a.created_at},message:'In-app announcement published.'});
  }catch(err){console.error('Publish announcement failed:',err.message);res.status(500).json({error:'Could not publish announcement.'});}
});
router.post('/admin/announcements/:id/archive',requireAdmin,async(req,res)=>{const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid announcement.'});
  try{const result=await getPool().query("UPDATE announcements SET status='archived',archived_at=NOW(),archived_by_admin_id=$2 WHERE id=$1 AND status='published' RETURNING id",[id,req.session.adminId]);if(!result.rowCount)return res.status(404).json({error:'Published announcement not found.'});await getPool().query("INSERT INTO admin_audit_log(admin_id,admin_username,action,details) SELECT id,username,'player_announcement_archived',$2::jsonb FROM administrators WHERE id=$1",[req.session.adminId,JSON.stringify({announcementId:String(id)})]);res.json({ok:true,message:'Announcement archived.'});}catch(err){res.status(500).json({error:'Could not archive announcement.'});}
});
router.get('/admin/preferences',requireAdmin,async(req,res)=>{try{await getPool().query('INSERT INTO admin_notification_preferences(admin_id) VALUES($1) ON CONFLICT DO NOTHING',[req.session.adminId]);const r=await getPool().query('SELECT feedback_alerts,communication_alerts FROM admin_notification_preferences WHERE admin_id=$1',[req.session.adminId]);res.json({preferences:r.rows[0]});}catch(e){res.status(500).json({error:'Could not load alert preferences.'});}});
router.patch('/admin/preferences',requireAdmin,async(req,res)=>{const f=req.body?.feedbackAlerts,c=req.body?.communicationAlerts;if(typeof f!=='boolean'||typeof c!=='boolean')return res.status(400).json({error:'Both alert preferences must be boolean values.'});try{await getPool().query('INSERT INTO admin_notification_preferences(admin_id,feedback_alerts,communication_alerts) VALUES($1,$2,$3) ON CONFLICT(admin_id) DO UPDATE SET feedback_alerts=EXCLUDED.feedback_alerts,communication_alerts=EXCLUDED.communication_alerts,updated_at=NOW()',[req.session.adminId,f,c]);res.json({ok:true,preferences:{feedbackAlerts:f,communicationAlerts:c}});}catch(e){res.status(500).json({error:'Could not save preferences.'});}});
router.get('/admin/inbox',requireAdmin,async(req,res)=>{try{const r=await getPool().query('SELECT id,category,title,body,related_id,created_at,read_at FROM admin_inbox_notifications WHERE admin_id=$1 ORDER BY created_at DESC LIMIT 100',[req.session.adminId]);res.json({notifications:r.rows.map(x=>({...x,id:String(x.id),relatedId:x.related_id==null?null:String(x.related_id)}))});}catch(e){res.status(500).json({error:'Could not load admin inbox.'});}});
router.post('/admin/inbox/:id/read',requireAdmin,async(req,res)=>{if(!/^\d+$/.test(req.params.id))return res.status(400).json({error:'Invalid notification.'});try{const r=await getPool().query('UPDATE admin_inbox_notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND admin_id=$2 RETURNING id',[req.params.id,req.session.adminId]);if(!r.rowCount)return res.status(404).json({error:'Notification not found.'});res.json({ok:true});}catch(e){res.status(500).json({error:'Could not update notification.'});}});
router.get('/admin/provider-health',requireAdmin,async(_req,res)=>{const configured=Boolean(process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS);res.json({email:{configured,available:false,mode:'not_connected',message:configured?'SMTP variables are present, but no delivery transport is connected in this build.':'No email provider configured.'},inApp:{available:true,mode:'database_backed'}});});
router.get('/admin/templates',requireAdmin,(_req,res)=>res.json({templates:[{id:'deposit_update',title:'Deposit request update',body:'Your deposit request status has been updated. Please check your wallet history for details.'},{id:'withdrawal_update',title:'Withdrawal request update',body:'Your withdrawal request status has been updated. Please check your wallet history for details.'},{id:'security_notice',title:'Account security notice',body:'A security-related change was made to your account. If this was not you, contact support.'}]}));
module.exports=router;
