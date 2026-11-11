const router = require("express").Router();
const { getPool, ensurePhase3Schema } = require("../services/database");

async function ensureCommunicationsSchema() {
  const db = getPool();
  await ensurePhase3Schema();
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
    CREATE INDEX IF NOT EXISTS announcements_status_created_idx ON announcements(status, created_at DESC);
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
  if(a.is_owner!==true&&(!Array.isArray(a.permissions)||!a.permissions.includes("system")))return res.status(403).json({error:"You do not have permission to manage announcements."});
  next();
 }catch(err){console.error("Announcement admin permission check failed:",err.message);res.status(503).json({error:"Could not validate administrator access."});}
}
router.use(requireDb);

router.post('/feedback',requirePlayer,async(req,res)=>{const category=['general','bug','payment','account','game','other'].includes(req.body?.category)?req.body.category:'general';const message=typeof req.body?.message==='string'?req.body.message.trim():'';if(message.length<5||message.length>2000)return res.status(400).json({error:'Feedback must be 5–2,000 characters.'});try{const recent=await getPool().query("SELECT COUNT(*)::int AS n FROM player_feedback WHERE player_id=$1 AND created_at>NOW()-INTERVAL '1 hour'",[req.session.playerId]);if(recent.rows[0].n>=5)return res.status(429).json({error:'You have reached the feedback limit. Please try again later.'});const r=await getPool().query('INSERT INTO player_feedback(player_id,category,message) VALUES($1,$2,$3) RETURNING id,status,created_at',[req.session.playerId,category,message]);res.status(201).json({ok:true,feedback:{id:String(r.rows[0].id),status:r.rows[0].status,createdAt:r.rows[0].created_at},message:'Thank you. Your feedback has been sent to the support team.'});}catch(e){console.error('Player feedback submission failed:',e.message);res.status(500).json({error:'Could not submit feedback.'});}});
router.get('/my-feedback',requirePlayer,async(req,res)=>{try{const r=await getPool().query('SELECT id,category,message,status,created_at,updated_at FROM player_feedback WHERE player_id=$1 ORDER BY created_at DESC LIMIT 50',[req.session.playerId]);res.json({feedback:r.rows.map(x=>({...x,id:String(x.id)}))});}catch(e){res.status(500).json({error:'Could not load your feedback history.'});}});
router.get("/announcements",requirePlayer,async(req,res)=>{
  try {
    const result=await getPool().query(`SELECT a.id,a.title,a.body,a.created_at,
      (r.announcement_id IS NOT NULL) AS is_read
      FROM announcements a LEFT JOIN player_announcement_reads r
      ON r.announcement_id=a.id AND r.player_id=$1
      WHERE a.status='published' ORDER BY a.created_at DESC LIMIT 100`,[req.session.playerId]);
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
router.get("/admin/announcements",requireAdmin,async(_req,res)=>{
  try{const result=await getPool().query(`SELECT a.id,a.title,a.body,a.status,a.created_at,a.archived_at,ad.username AS created_by,
    (SELECT COUNT(*)::int FROM player_announcement_reads r WHERE r.announcement_id=a.id) AS read_count
    FROM announcements a LEFT JOIN administrators ad ON ad.id=a.created_by_admin_id ORDER BY a.created_at DESC LIMIT 100`);
    res.json({announcements:result.rows.map(a=>({...a,id:String(a.id),readCount:Number(a.read_count),createdAt:a.created_at,archivedAt:a.archived_at,createdBy:a.created_by}))});
  }catch(err){console.error("Admin announcements failed:",err.message);res.status(500).json({error:"Could not load announcements."});}
});
router.post("/admin/announcements",requireAdmin,async(req,res)=>{
  const title=typeof(req.body&&req.body.title)==="string"?req.body.title.trim():"";
  const body=typeof(req.body&&req.body.body)==="string"?req.body.body.trim():"";
  if(title.length<3||title.length>120)return res.status(400).json({error:"Title must be 3–120 characters."});
  if(body.length<3||body.length>2000)return res.status(400).json({error:"Message must be 3–2000 characters."});
  try{const result=await getPool().query("INSERT INTO announcements(title,body,created_by_admin_id) VALUES($1,$2,$3) RETURNING id,title,body,status,created_at",[title,body,req.session.adminId]);
    const a=result.rows[0];res.status(201).json({ok:true,announcement:{...a,id:String(a.id),createdAt:a.created_at},message:"Announcement published to player notifications."});
  }catch(err){console.error("Publish announcement failed:",err.message);res.status(500).json({error:"Could not publish announcement."});}
});
router.post("/admin/announcements/:id/archive",requireAdmin,async(req,res)=>{
  const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:"Invalid announcement."});
  try{const result=await getPool().query("UPDATE announcements SET status='archived',archived_at=NOW() WHERE id=$1 AND status='published' RETURNING id",[id]);
    if(!result.rowCount)return res.status(404).json({error:"Published announcement not found."});
    res.json({ok:true,message:"Announcement archived and hidden from player inboxes."});
  }catch(err){console.error("Archive announcement failed:",err.message);res.status(500).json({error:"Could not archive announcement."});}
});
module.exports=router;
