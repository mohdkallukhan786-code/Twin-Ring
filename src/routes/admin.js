const router = require("express").Router();
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const { getPool, ensurePhase3Schema, ensureReferralSchema, ensurePasswordRecoverySchema, ensureDailyRewardSchema } = require("../services/database");
const { ensureWalletAccountingSchema } = require("../services/wallet-accounting");
const { ensureWalletAdjustmentSchema, createAdjustment, reverseAdjustment } = require("../services/wallet-adjustments");
const { ensureWithdrawalSchema } = require("../services/withdrawal-schema");
const { sendAdminMail } = require("../services/mailer");
const { ensureAgentSchema } = require("../services/agent-management");
const { getAgentReport } = require("../services/agent-reports");
const { notifyAgent } = require("../services/agent-notifications");
const { revokeAccountSessions } = require("../services/session-security");
const { getSystemSettings, saveSystemSettings } = require("../services/system-settings");
const adminLimiter=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:"draft-7",legacyHeaders:false,message:{error:"Too many admin attempts. Wait 15 minutes and try again."}});
function safeEqual(a,b){ if(typeof a!=="string"||typeof b!=="string") return false; const aa=Buffer.from(a),bb=Buffer.from(b); return aa.length===bb.length && crypto.timingSafeEqual(aa,bb); }
let adminDepositSchemaPromise;
async function ensureAdminDepositSchema(){
 if(!adminDepositSchemaPromise){adminDepositSchemaPromise=(async()=>{
  const db=getPool(); await ensurePhase3Schema(); await ensureWalletAccountingSchema(db); await ensureReferralSchema(); await ensurePasswordRecoverySchema(); await ensureDailyRewardSchema();
  await db.query(`
   ALTER TABLE administrators ADD COLUMN IF NOT EXISTS is_owner BOOLEAN NOT NULL DEFAULT FALSE;
   ALTER TABLE administrators ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
   ALTER TABLE administrators ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '[]'::jsonb;
   UPDATE administrators SET is_owner=TRUE WHERE id=(SELECT id FROM administrators ORDER BY id ASC LIMIT 1)
     AND NOT EXISTS (SELECT 1 FROM administrators WHERE is_owner=TRUE);
  `);
  await db.query(`CREATE TABLE IF NOT EXISTS deposit_requests (
   id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
   amount_vc BIGINT NOT NULL CHECK(amount_vc BETWEEN 100 AND 100000), utr VARCHAR(80) NOT NULL,
   screenshot_mime VARCHAR(20), screenshot_data BYTEA,
   status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
   admin_id BIGINT REFERENCES administrators(id), admin_note VARCHAR(250), reviewed_at TIMESTAMPTZ,
   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   CHECK((screenshot_mime IS NULL AND screenshot_data IS NULL) OR (screenshot_mime IN ('image/jpeg','image/png') AND screenshot_data IS NOT NULL))
  );
  ALTER TABLE deposit_requests ADD COLUMN IF NOT EXISTS admin_id BIGINT REFERENCES administrators(id);
  CREATE INDEX IF NOT EXISTS deposit_requests_status_created_idx ON deposit_requests(status,created_at DESC);
  CREATE INDEX IF NOT EXISTS deposit_requests_player_created_idx ON deposit_requests(player_id,created_at DESC);
  -- Keep the wallet available if older data already contains duplicate active UTRs.
  DO $$ BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM deposit_requests
      WHERE status IN ('pending','approved')
      GROUP BY lower(btrim(utr)) HAVING COUNT(*) > 1
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS deposit_requests_utr_active_uq
        ON deposit_requests (lower(btrim(utr))) WHERE status IN ('pending','approved');
    ELSE
      RAISE WARNING 'Duplicate active deposit UTRs exist; database unique index was not created. Resolve duplicates and restart the service.';
    END IF;
  END $$;
  INSERT INTO app_settings(setting_key,setting_value) VALUES('deposit_instructions',to_jsonb('Please follow the deposit instructions provided by the administrator. Deposits are manually verified.'::text)) ON CONFLICT(setting_key) DO NOTHING;`);
  await ensureWithdrawalSchema(db);
  await ensurePlayerCentreSchema();
  await ensureWalletAdjustmentSchema(db);
 })().catch(err=>{adminDepositSchemaPromise=null;throw err;});}
 await adminDepositSchemaPromise;
}
let playerCentreSchemaPromise;
async function ensurePlayerCentreSchema(){
 if(!playerCentreSchemaPromise){playerCentreSchemaPromise=(async()=>{const db=getPool();await db.query(`
 CREATE TABLE IF NOT EXISTS player_admin_notes(
  id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
  admin_id BIGINT REFERENCES administrators(id), admin_username VARCHAR(80) NOT NULL,
  note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 2000), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE INDEX IF NOT EXISTS player_admin_notes_player_created_idx ON player_admin_notes(player_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS player_feedback(
  id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
  category VARCHAR(24) NOT NULL DEFAULT 'general' CHECK(category IN('general','bug','payment','account','game','other')),
  message VARCHAR(2000) NOT NULL CHECK(length(message) BETWEEN 5 AND 2000),
  status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK(status IN('open','reviewing','resolved','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE INDEX IF NOT EXISTS player_feedback_status_created_idx ON player_feedback(status,created_at DESC);
 CREATE INDEX IF NOT EXISTS player_feedback_player_created_idx ON player_feedback(player_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS player_feedback_notes(
  id BIGSERIAL PRIMARY KEY, feedback_id BIGINT NOT NULL REFERENCES player_feedback(id),
  admin_id BIGINT REFERENCES administrators(id), admin_username VARCHAR(80) NOT NULL,
  note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 2000), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE INDEX IF NOT EXISTS player_feedback_notes_feedback_idx ON player_feedback_notes(feedback_id,created_at DESC);
 `);})().catch(e=>{playerCentreSchemaPromise=null;throw e;});}await playerCentreSchemaPromise;
}
function requireDb(req,res,next){ if(!process.env.DATABASE_URL||!getPool()) return res.status(503).json({error:"Database is unavailable."}); ensureAdminDepositSchema().then(next).catch(err=>{console.error("Admin schema error:",err.message);res.status(503).json({error:"Admin service is not ready."});}); }
async function requireAdmin(req,res,next){
 if(!req.session.adminId)return res.status(401).json({error:"Admin login required."});
 try{
  const r=await getPool().query("SELECT id,username,is_owner,is_active,permissions FROM administrators WHERE id=$1",[req.session.adminId]);
  const admin=r.rows[0];
  if(!admin||!admin.is_active){return req.session.destroy(()=>res.status(401).json({error:"This administrator account is inactive. Contact the owner."}));}
  req.adminRecord=admin;
  req.session.adminUsername=admin.username;
  req.session.adminIsOwner=admin.is_owner===true;
  req.session.adminPermissions=Array.isArray(admin.permissions)?admin.permissions:[];
  next();
 }catch(err){console.error("Admin session validation failed:",err.message);res.status(503).json({error:"Could not validate administrator access."});}
}
const STAFF_PERMISSIONS=["overview","game","finance","players","communications","reports","system","audit"];
function requirePermission(req,res,next){
 if(req.adminRecord?.is_owner===true)return next();
 const p=req.path;
 let needed=null;
 if(p==="/overview")needed="overview";
 else if(p==="/game-status"||p.startsWith("/game-ops"))needed="game";
 else if(/^\/players\/\d+\/adjustments(?:\/|$)/.test(p)) {
  if(req.adminRecord?.is_owner===true||req.adminRecord?.permissions?.includes("finance"))return next();
  return res.status(403).json({error:"Finance permission is required for wallet adjustments."});
 }
 else if(p==="/players"||p.startsWith("/players/")||p.startsWith("/feedback"))needed="players";
 else if(p==="/transactions")needed="reports";
 else if(p==="/adjustments")needed="finance";
 else if(p==="/system"||p.startsWith("/system-settings"))needed="system";
 else if(p==="/audit-log")needed="audit";
 else if(p==="/password-recovery"||p.startsWith("/password-recovery/"))return requireOwner(req,res,next);
 else if(p.startsWith("/staff"))needed="staff";
 else if(["/deposit-instructions","/referral-settings","/referral-rewards","/daily-reward-campaigns","/daily-reward-campaigns/preview","/referral-tree","/payment-methods","/finance-reconciliation"].includes(p)||p.startsWith("/daily-reward-campaigns")||p.startsWith("/payment-methods/")||p.startsWith("/bank-change-requests")||p.startsWith("/requests")||p.startsWith("/deposits")||p.startsWith("/withdrawals"))needed="finance";
 if(!needed||!Array.isArray(req.adminRecord?.permissions)||!req.adminRecord.permissions.includes(needed))
  return res.status(403).json({error:"You do not have permission to access this section."});
 next();
}
function requireOwner(req,res,next){if(req.adminRecord?.is_owner===true)return next();return res.status(403).json({error:"Only the main administrator can manage employee accounts."});}
function validPermissions(value){return Array.isArray(value)&&value.every(x=>STAFF_PERMISSIONS.includes(x))?[...new Set(value)]:null;}
async function auditStaffAction(req,action,targetId,details={}){
 await getPool().query("INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,$3,$4::jsonb)",[req.adminRecord.id,req.adminRecord.username,action,JSON.stringify({targetAdminId:targetId,...details})]);
}
router.use(requireDb);
router.get("/status",async(_req,res)=>{try{const r=await getPool().query("SELECT COUNT(*)::int AS count FROM administrators");res.json({setupRequired:r.rows[0].count===0});}catch{res.status(500).json({error:"Could not check administrator setup."});}});
router.post("/setup",adminLimiter,async(req,res)=>{
 const setupKey=req.body&&req.body.setupKey, username=typeof(req.body&&req.body.username)==="string"?req.body.username.trim().toLowerCase():"", password=req.body&&req.body.password;
 if(!process.env.ADMIN_SETUP_KEY) return res.status(503).json({error:"Set ADMIN_SETUP_KEY in Render Environment before creating the first administrator."});
 if(!safeEqual(setupKey,process.env.ADMIN_SETUP_KEY)) return res.status(403).json({error:"Setup key is incorrect."});
 if(!/^[a-z0-9_]{4,40}$/.test(username))return res.status(400).json({error:"Username must be 4–40 characters using letters, numbers, or underscores."});
 if(typeof password!=="string"||password.length<12||Buffer.byteLength(password,"utf8")>72)return res.status(400).json({error:"Admin password must be at least 12 characters (maximum 72 bytes)."});
 const client=await getPool().connect();
 try{await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(741926031)");const count=await client.query("SELECT COUNT(*)::int AS count FROM administrators");if(count.rows[0].count!==0){await client.query("ROLLBACK");return res.status(409).json({error:"The first administrator already exists. Setup is permanently closed."});}
 const hash=await bcrypt.hash(password,12);const created=await client.query("INSERT INTO administrators(username,password_hash,is_owner,is_active,permissions) VALUES($1,$2,TRUE,TRUE,'[]'::jsonb) RETURNING id,username",[username,hash]);await client.query("COMMIT");res.status(201).json({ok:true,message:"Administrator created. Please log in."});
 }catch(err){try{await client.query("ROLLBACK")}catch{} if(err.code==="23505")return res.status(409).json({error:"That username is already in use."});console.error("Admin setup failed:",err.message);res.status(500).json({error:"Could not create administrator."});}finally{client.release();}
});
router.post("/login",adminLimiter,async(req,res)=>{
 const username=typeof(req.body&&req.body.username)==="string"?req.body.username.trim().toLowerCase():"",password=req.body&&req.body.password;
 try{const r=await getPool().query("SELECT id,username,password_hash,is_owner,is_active,permissions FROM administrators WHERE username=$1",[username]);const admin=r.rows[0];const valid=admin&&admin.is_active===true&&typeof password==="string"?await bcrypt.compare(password,admin.password_hash):false;if(!valid)return res.status(401).json({error:"Username or password is incorrect."});
 req.session.regenerate(err=>{if(err)return res.status(500).json({error:"Could not start admin session."});req.session.adminId=String(admin.id);req.session.adminUsername=admin.username;req.session.adminIsOwner=admin.is_owner===true;req.session.adminPermissions=Array.isArray(admin.permissions)?admin.permissions:[];req.session.save(async saveErr=>{if(saveErr)return res.status(500).json({error:"Could not save admin session."});try{await getPool().query("UPDATE administrators SET last_login_at=NOW() WHERE id=$1",[admin.id]);}catch{}res.json({ok:true,username:admin.username});});});
 }catch(err){console.error("Admin login failed:",err.message);res.status(500).json({error:"Could not sign in."});}
});
router.get("/me",async(req,res)=>{
 if(!req.session.adminId)return res.json({authenticated:false,username:null,isOwner:false,permissions:[]});
 try{const r=await getPool().query("SELECT username,is_owner,is_active,permissions FROM administrators WHERE id=$1",[req.session.adminId]);const a=r.rows[0];if(!a||!a.is_active)return req.session.destroy(()=>res.json({authenticated:false,username:null,isOwner:false,permissions:[]}));
 req.session.adminUsername=a.username;req.session.adminIsOwner=a.is_owner===true;req.session.adminPermissions=Array.isArray(a.permissions)?a.permissions:[];
 res.json({authenticated:true,username:a.username,isOwner:a.is_owner===true,permissions:req.session.adminPermissions});
 }catch(err){console.error("Admin profile lookup failed:",err.message);res.status(500).json({error:"Could not load administrator profile."});}
});
router.post("/logout",requireAdmin,(req,res)=>req.session.destroy(err=>{if(err)return res.status(500).json({error:"Could not log out."});res.clearCookie("wingo.sid",{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax"});res.json({ok:true});}));
router.use(requireAdmin,requirePermission);

// Phase 9: owner-readable access matrix and immutable access-change history.
const ACCESS_MATRIX = [
 { section:'overview', label:'Dashboard', staff:true, agent:'own dashboard permission', owner:true },
 { section:'game', label:'Game operations', staff:true, agent:false, owner:true },
 { section:'players', label:'Player Centre', staff:true, agent:'assigned players only when enabled', owner:true },
 { section:'finance', label:'Finance and wallet adjustments', staff:true, agent:false, owner:true },
 { section:'communications', label:'Communications', staff:true, agent:false, owner:true },
 { section:'reports', label:'Reports and analytics', staff:true, agent:'own reports only when enabled', owner:true },
 { section:'system', label:'System settings', staff:true, agent:false, owner:true },
 { section:'audit', label:'Audit history', staff:true, agent:false, owner:true },
 { section:'staff', label:'Employee account management', staff:false, agent:false, owner:true },
 { section:'agents', label:'Agent account management and assignments', staff:false, agent:false, owner:true },
 { section:'owner-security', label:'Password recovery and owner security', staff:false, agent:false, owner:true }
];
router.get('/access-matrix',requireOwner,(_req,res)=>res.json({roles:['owner','staff','agent'],permissions:STAFF_PERMISSIONS,matrix:ACCESS_MATRIX,policy:'Deny by default. Owner-only controls are never delegated to staff or agents.'}));
router.get('/access-history',requireOwner,async(req,res)=>{
 const limit=Math.min(100,Math.max(1,Number.parseInt(req.query.limit,10)||50));
 const actor=typeof req.query.actor==='string'?req.query.actor.trim().slice(0,40):'';
 const action=typeof req.query.action==='string'?req.query.action.trim().slice(0,40):'';
 const from=typeof req.query.from==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(req.query.from)?req.query.from:null;
 const to=typeof req.query.to==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(req.query.to)?req.query.to:null;
 if(from&&to&&from>to)return res.status(400).json({error:'Invalid date range.'});
 try{
  const r=await getPool().query(`SELECT id,admin_id,admin_username,action,request_id,player_id,details,created_at
   FROM admin_audit_log
   WHERE ($1='' OR admin_username ILIKE '%'||$1||'%')
     AND ($2='' OR action ILIKE '%'||$2||'%')
     AND ($3::date IS NULL OR created_at >= $3::date)
     AND ($4::date IS NULL OR created_at < ($4::date + INTERVAL '1 day'))
   ORDER BY created_at DESC,id DESC LIMIT $5`,[actor,action,from,to,limit]);
  res.json({entries:r.rows.map(x=>({...x,id:String(x.id),admin_id:x.admin_id==null?null:String(x.admin_id),request_id:x.request_id==null?null:String(x.request_id),player_id:x.player_id==null?null:String(x.player_id)})),limit});
 }catch(e){console.error('Access history load failed:',e.message);res.status(500).json({error:'Could not load access history.'});}
});

// Password recovery is owner-only until a dedicated security permission is designed.
router.get('/password-recovery',requireOwner,async(_req,res)=>{
 try{await getPool().query("UPDATE player_password_recovery_requests SET status='expired',otp_hash=NULL,updated_at=NOW() WHERE status='otp_issued' AND otp_expires_at<=NOW()");const r=await getPool().query(`SELECT r.id,r.player_id,r.status,r.requested_at,r.otp_issued_at,r.otp_expires_at,r.otp_attempts,p.phone_number FROM player_password_recovery_requests r JOIN players p ON p.id=r.player_id WHERE r.status IN ('pending','otp_issued') ORDER BY r.requested_at ASC LIMIT 100`);
 res.json({requests:r.rows.map(x=>({id:String(x.id),playerId:String(x.player_id),phoneNumber:x.phone_number,status:x.status,requestedAt:x.requested_at,otpIssuedAt:x.otp_issued_at,otpExpiresAt:x.otp_expires_at,attempts:Number(x.otp_attempts)}))});}
 catch(e){console.error('Recovery queue failed:',e.message);res.status(500).json({error:'Could not load recovery requests.'});}
});
router.post('/password-recovery/:id/issue-otp',requireOwner,async(req,res)=>{
 const id=String(req.params.id);if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid recovery request.'});
 const auth=require('./auth'); if(auth.recoverySecret().length<32)return res.status(503).json({error:'Set RECOVERY_OTP_SECRET (at least 32 characters) or a strong SESSION_SECRET before issuing recovery codes.'});
 const client=await getPool().connect();
 try{await client.query('BEGIN');const q=await client.query(`SELECT r.id,r.player_id,r.status,p.phone_number FROM player_password_recovery_requests r JOIN players p ON p.id=r.player_id WHERE r.id=$1 FOR UPDATE OF r`,[id]);const r=q.rows[0];if(!r||r.status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'This request is no longer pending.'});}
 const otp=String(crypto.randomInt(0,1000000)).padStart(6,'0');const digest=crypto.createHmac('sha256',auth.recoverySecret()).update(`${id}:${otp}`).digest('hex');
 await client.query(`UPDATE player_password_recovery_requests SET status='otp_issued',otp_hash=$2,otp_expires_at=NOW()+INTERVAL '10 minutes',otp_attempts=0,otp_issued_at=NOW(),otp_issued_by_admin_id=$3,updated_at=NOW() WHERE id=$1`,[id,digest,req.adminRecord.id]);
 await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,request_id,player_id,details) VALUES($1,$2,'recovery_otp_issued',$3,$4,$5::jsonb)`,[req.adminRecord.id,req.adminRecord.username,id,r.player_id,JSON.stringify({delivery:'manual_to_registered_number',phoneMasked:String(r.phone_number).replace(/.(?=.{4})/g,'*'),expiresMinutes:10})]);
 await client.query('COMMIT');res.set('Cache-Control','no-store');res.json({ok:true,otp,phoneNumber:r.phone_number,expiresInMinutes:10,message:'Copy this code now and manually send it only to the registered number. It will not be shown again.'});
 }catch(e){try{await client.query('ROLLBACK')}catch{}console.error('OTP issuance failed:',e.message);res.status(500).json({error:'Could not issue recovery code.'});}finally{client.release();}
});


// Owner-only employee management. Employees are separate administrator identities
// with explicit section permissions; they never inherit owner access.
router.get("/staff",requireOwner,async(_req,res)=>{
 try{const r=await getPool().query("SELECT id,username,is_active,permissions,created_at,last_login_at FROM administrators WHERE is_owner=FALSE ORDER BY created_at DESC");
  res.json({employees:r.rows.map(x=>({id:String(x.id),username:x.username,isActive:x.is_active===true,permissions:Array.isArray(x.permissions)?x.permissions:[],createdAt:x.created_at,lastLoginAt:x.last_login_at}))});
 }catch(err){console.error("Staff list failed:",err.message);res.status(500).json({error:"Could not load employee accounts."});}
});
router.post("/staff",requireOwner,async(req,res)=>{
 const username=typeof req.body?.username==="string"?req.body.username.trim().toLowerCase():"";
 const password=req.body?.password;const permissions=validPermissions(req.body?.permissions);
 if(!/^[a-z0-9_]{4,40}$/.test(username))return res.status(400).json({error:"Username must be 4–40 characters using letters, numbers, or underscores."});
 if(typeof password!=="string"||password.length<12||Buffer.byteLength(password,"utf8")>72)return res.status(400).json({error:"Employee password must be at least 12 characters (maximum 72 bytes)."});
 if(!permissions||permissions.length===0)return res.status(400).json({error:"Select at least one permission."});
 try{const hash=await bcrypt.hash(password,12);const r=await getPool().query("INSERT INTO administrators(username,password_hash,is_owner,is_active,permissions) VALUES($1,$2,FALSE,TRUE,$3::jsonb) RETURNING id,username,is_active,permissions,created_at,last_login_at",[username,hash,JSON.stringify(permissions)]);const a=r.rows[0];await auditStaffAction(req,"employee_created",a.id,{username:a.username,permissions});res.status(201).json({ok:true,employee:{id:String(a.id),username:a.username,isActive:a.is_active,permissions:a.permissions,createdAt:a.created_at,lastLoginAt:a.last_login_at}});
 }catch(err){if(err.code==="23505")return res.status(409).json({error:"That username is already in use."});console.error("Employee creation failed:",err.message);res.status(500).json({error:"Could not create employee account."});}
});
router.put("/staff/:id",requireOwner,async(req,res)=>{
 const id=req.params.id;const permissions=validPermissions(req.body?.permissions);const isActive=req.body?.isActive;
 if(!/^\d+$/.test(id)||!permissions||permissions.length===0||typeof isActive!=="boolean")return res.status(400).json({error:"Choose at least one permission and a valid account status."});
 try{const r=await getPool().query("UPDATE administrators SET permissions=$1::jsonb,is_active=$2 WHERE id=$3 AND is_owner=FALSE RETURNING id,username,is_active,permissions,created_at,last_login_at",[JSON.stringify(permissions),isActive,id]);if(!r.rowCount)return res.status(404).json({error:"Employee account not found."});const a=r.rows[0];if(!isActive)await revokeAccountSessions("adminId",a.id);await auditStaffAction(req,isActive?"employee_updated":"employee_deactivated",a.id,{username:a.username,permissions,isActive});res.json({ok:true,employee:{id:String(a.id),username:a.username,isActive:a.is_active,permissions:a.permissions,createdAt:a.created_at,lastLoginAt:a.last_login_at}});
 }catch(err){console.error("Employee update failed:",err.message);res.status(500).json({error:"Could not update employee account."});}
});
router.post("/staff/:id/reset-password",requireOwner,async(req,res)=>{
 const id=req.params.id,password=req.body?.password;
 if(!/^\d+$/.test(id)||typeof password!=="string"||password.length<12||Buffer.byteLength(password,"utf8")>72)return res.status(400).json({error:"Enter a new password of at least 12 characters (maximum 72 bytes)."});
 try{const hash=await bcrypt.hash(password,12);const r=await getPool().query("UPDATE administrators SET password_hash=$1 WHERE id=$2 AND is_owner=FALSE RETURNING id,username",[hash,id]);if(!r.rowCount)return res.status(404).json({error:"Employee account not found."});await revokeAccountSessions("adminId",id);await auditStaffAction(req,"employee_password_reset",id,{username:r.rows[0].username});res.json({ok:true,message:"Employee password updated."});}
 catch(err){console.error("Employee password reset failed:",err.message);res.status(500).json({error:"Could not reset employee password."});}
});
router.get("/overview",async(_req,res)=>{
 try{
  const db=getPool();
  const [players,balance,genericPending,genericApproved,depositPending,depositApproved,withdrawalTable,dbCheck]=await Promise.all([
   db.query("SELECT COUNT(*)::int AS count FROM players"),
   db.query("SELECT COALESCE(SUM(balance_vc),0)::text AS total FROM players"),
   db.query("SELECT COUNT(*)::int AS count FROM coin_requests WHERE status='pending'"),
   db.query("SELECT COUNT(*)::int AS count FROM coin_requests WHERE status='approved'"),
   db.query("SELECT COUNT(*)::int AS count FROM deposit_requests WHERE status='pending'"),
   db.query("SELECT COUNT(*)::int AS count FROM deposit_requests WHERE status='approved'"),
   db.query("SELECT to_regclass('public.withdrawal_requests') AS table_name"),
   db.query("SELECT 1")
  ]);
  let withdrawalPending=0,withdrawalApproved=0,withdrawalLatest=[];
  // Phase 4/5 create this table. Detect it safely so the overview continues
  // working before those phases are deployed.
  if(withdrawalTable.rows[0].table_name){
   const [counts,latest]=await Promise.all([
    db.query("SELECT COUNT(*) FILTER (WHERE status='pending')::int AS pending, COUNT(*) FILTER (WHERE status='approved')::int AS approved FROM withdrawal_requests"),
    db.query("SELECT w.id,w.amount_vc,w.created_at,p.phone_number FROM withdrawal_requests w JOIN players p ON p.id=w.player_id WHERE w.status='pending' ORDER BY w.created_at ASC LIMIT 6")
   ]);
   withdrawalPending=counts.rows[0].pending;withdrawalApproved=counts.rows[0].approved;
   withdrawalLatest=latest.rows.map(r=>({id:String(r.id),type:'withdrawal',amountVC:Number(r.amount_vc),createdAt:r.created_at,phoneNumber:r.phone_number}));
  }
  const [depositLatest,genericLatest]=await Promise.all([
   db.query("SELECT d.id,d.amount_vc,d.created_at,p.phone_number FROM deposit_requests d JOIN players p ON p.id=d.player_id WHERE d.status='pending' ORDER BY d.created_at ASC LIMIT 6"),
   db.query("SELECT cr.id,cr.amount_vc,cr.created_at,p.phone_number FROM coin_requests cr JOIN players p ON p.id=cr.player_id WHERE cr.status='pending' ORDER BY cr.created_at ASC LIMIT 6")
  ]);
  const latestPending=[
   ...depositLatest.rows.map(r=>({id:String(r.id),type:'deposit',amountVC:Number(r.amount_vc),createdAt:r.created_at,phoneNumber:r.phone_number})),
   ...withdrawalLatest,
   ...genericLatest.rows.map(r=>({id:String(r.id),type:'legacy',amountVC:Number(r.amount_vc),createdAt:r.created_at,phoneNumber:r.phone_number}))
  ].sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt)).slice(0,10);
  const pendingRequests=genericPending.rows[0].count+depositPending.rows[0].count+withdrawalPending;
  const approvedRequests=genericApproved.rows[0].count+depositApproved.rows[0].count+withdrawalApproved;
  res.json({totalPlayers:players.rows[0].count,totalBalanceVC:Number(balance.rows[0].total),pendingRequests,approvedRequests,pendingDeposits:depositPending.rows[0].count,pendingWithdrawals:withdrawalPending,database:dbCheck.rowCount?'connected':'unavailable',latestPending});
 }catch(err){console.error("Admin overview failed:",err.message);res.status(500).json({error:"Could not load dashboard overview."});}
});
// Phase 11: independent agent accounts and assigned-player tracking.
router.get('/agents',requireOwner,async(_req,res)=>{try{await ensureAgentSchema();const r=await getPool().query(`SELECT a.id,a.agent_code,a.username,a.is_active,a.can_view_dashboard,a.can_view_players,a.can_view_reports,a.can_view_commissions,a.max_assigned_players,a.max_daily_assignments,a.created_at,a.last_login_at,COUNT(x.player_id)::int AS assigned_players FROM agent_accounts a LEFT JOIN agent_player_assignments x ON x.agent_id=a.id GROUP BY a.id ORDER BY a.created_at DESC`);res.json({agents:r.rows.map(a=>({...a,id:String(a.id),assigned_players:Number(a.assigned_players),max_assigned_players:a.max_assigned_players==null?null:Number(a.max_assigned_players),max_daily_assignments:a.max_daily_assignments==null?null:Number(a.max_daily_assignments)}))});}catch(e){console.error('Agent list failed:',e.message);res.status(500).json({error:'Could not load agents.'});}});
router.get('/agents/:id/settings',requireOwner,async(req,res)=>{const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid agent.'});try{await ensureAgentSchema();const r=await getPool().query(`SELECT id,agent_code,username,is_active,can_view_dashboard,can_view_players,can_view_reports,can_view_commissions,max_assigned_players,max_daily_assignments FROM agent_accounts WHERE id=$1`,[id]);if(!r.rowCount)return res.status(404).json({error:'Agent not found.'});const a=r.rows[0];res.json({agent:{id:String(a.id),agentCode:a.agent_code,username:a.username,isActive:a.is_active,permissions:{dashboard:a.can_view_dashboard,players:a.can_view_players,reports:a.can_view_reports,commissions:a.can_view_commissions},maxAssignedPlayers:a.max_assigned_players==null?null:Number(a.max_assigned_players),maxDailyAssignments:a.max_daily_assignments==null?null:Number(a.max_daily_assignments)}});}catch(e){console.error('Agent settings load failed:',e.message);res.status(500).json({error:'Could not load agent settings.'});}});
router.put('/agents/:id/settings',requireOwner,async(req,res)=>{const id=req.params.id,p=req.body?.permissions||{},cap=req.body?.maxAssignedPlayers,dailyCap=req.body?.maxDailyAssignments;if(!/^\d+$/.test(id)||!['dashboard','players','reports','commissions'].every(k=>typeof p[k]==='boolean')||!(cap===null||cap===undefined||(Number.isInteger(Number(cap))&&Number(cap)>=0&&Number(cap)<=100000))||!(dailyCap===null||dailyCap===undefined||(Number.isInteger(Number(dailyCap))&&Number(dailyCap)>=0&&Number(dailyCap)<=100000)))return res.status(400).json({error:'Invalid permissions or assigned-player limit.'});if(!p.dashboard&&(p.players||p.reports||p.commissions))return res.status(400).json({error:'Enable dashboard access before enabling other agent features.'});try{await ensureAgentSchema();const r=await getPool().query(`UPDATE agent_accounts SET can_view_dashboard=$1,can_view_players=$2,can_view_reports=$3,can_view_commissions=$4,max_assigned_players=$5,max_daily_assignments=$6 WHERE id=$7 RETURNING id,agent_code,username`,[p.dashboard,p.players,p.reports,p.commissions,cap==null?null:Number(cap),dailyCap==null?null:Number(dailyCap),id]);if(!r.rowCount)return res.status(404).json({error:'Agent not found.'});await notifyAgent(id,'Agent access settings updated','The administrator updated your portal permissions or assignment limits. Some features may now be enabled or disabled.','account',req.adminRecord.id);await auditStaffAction(req,'agent_settings_updated',id,{permissions:p,maxAssignedPlayers:cap==null?null:Number(cap),maxDailyAssignments:dailyCap==null?null:Number(dailyCap)});res.json({ok:true,message:'Agent permissions and limits updated.'});}catch(e){console.error('Agent settings update failed:',e.message);res.status(500).json({error:'Could not update agent settings.'});}});
router.get('/agents/:id/activity',requireOwner,async(req,res)=>{const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid agent.'});try{await ensureAgentSchema();const r=await getPool().query(`SELECT l.id,l.action,l.details,l.ip_address,l.created_at,a.agent_code,a.username FROM agent_activity_log l LEFT JOIN agent_accounts a ON a.id=l.agent_id WHERE l.agent_id=$1 ORDER BY l.created_at DESC LIMIT 100`,[id]);res.json({entries:r.rows.map(x=>({...x,id:String(x.id)}))});}catch(e){console.error('Agent activity load failed:',e.message);res.status(500).json({error:'Could not load agent activity.'});}});
router.post('/agents',requireOwner,async(req,res)=>{const username=typeof req.body?.username==='string'?req.body.username.trim().toLowerCase():'';const password=req.body?.password;if(!/^[a-z0-9_]{4,40}$/.test(username)||typeof password!=='string'||password.length<12||Buffer.byteLength(password,'utf8')>72)return res.status(400).json({error:'Use a 4–40 character username and password of at least 12 characters.'});try{await ensureAgentSchema();const hash=await bcrypt.hash(password,12);let code;for(let i=0;i<5;i++){code='AGT-'+crypto.randomBytes(4).toString('hex').toUpperCase();try{const r=await getPool().query('INSERT INTO agent_accounts(agent_code,username,password_hash) VALUES($1,$2,$3) RETURNING id,agent_code,username,is_active,created_at',[code,username,hash]);await notifyAgent(r.rows[0].id,'Welcome to the agent portal','Your agent account has been created. Sign in at /agent using the credentials provided by the administrator.','account',req.adminRecord.id);await auditStaffAction(req,'agent_created',r.rows[0].id,{agentCode:code,username});return res.status(201).json({ok:true,agent:{...r.rows[0],id:String(r.rows[0].id)}});}catch(e){if(e.code==='23505'&&String(e.constraint||'').includes('username'))return res.status(409).json({error:'That username is already in use.'});if(e.code!=='23505')throw e;}}res.status(500).json({error:'Could not generate an agent ID.'});}catch(e){console.error('Agent create failed:',e.message);res.status(500).json({error:'Could not create agent.'});}});
router.put('/agents/:id',requireOwner,async(req,res)=>{const id=req.params.id;if(!/^\d+$/.test(id)||typeof req.body?.isActive!=='boolean')return res.status(400).json({error:'Invalid agent or status.'});try{await ensureAgentSchema();const r=await getPool().query('UPDATE agent_accounts SET is_active=$1 WHERE id=$2 RETURNING id,agent_code,username,is_active',[req.body.isActive,id]);if(!r.rowCount)return res.status(404).json({error:'Agent not found.'});if(!req.body.isActive)await revokeAccountSessions('agentId',id);await auditStaffAction(req,req.body.isActive?'agent_activated':'agent_deactivated',id,{agentCode:r.rows[0].agent_code});res.json({ok:true});}catch(e){console.error('Agent update failed:',e.message);res.status(500).json({error:'Could not update agent.'});}});
router.post('/agents/:id/reset-password',requireOwner,async(req,res)=>{const id=req.params.id,password=req.body?.password;if(!/^\d+$/.test(id)||typeof password!=='string'||password.length<12||Buffer.byteLength(password,'utf8')>72)return res.status(400).json({error:'Password must be at least 12 characters.'});try{await ensureAgentSchema();const hash=await bcrypt.hash(password,12);const r=await getPool().query('UPDATE agent_accounts SET password_hash=$1 WHERE id=$2 RETURNING username,agent_code',[hash,id]);if(!r.rowCount)return res.status(404).json({error:'Agent not found.'});await revokeAccountSessions('agentId',id);await notifyAgent(id,'Password reset','Your agent account password was reset by the administrator. If you did not expect this, contact the administrator.','security',req.adminRecord.id);await auditStaffAction(req,'agent_password_reset',id,{agentCode:r.rows[0].agent_code});res.json({ok:true,message:'Agent password updated.'});}catch(e){res.status(500).json({error:'Could not reset password.'});}});
router.get('/agents/:id/reports',requireOwner,async(req,res)=>{const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid agent.'});try{await ensureAgentSchema();const a=await getPool().query('SELECT id,agent_code,username FROM agent_accounts WHERE id=$1',[id]);if(!a.rowCount)return res.status(404).json({error:'Agent not found.'});const report=await getAgentReport(id,req.query.from,req.query.to);res.json({agent:a.rows[0],...report});}catch(e){const status=/date/i.test(e.message)?400:500;console.error('Agent report failed:',e.message);res.status(status).json({error:e.message||'Could not load agent report.'});}});
router.get('/agents/:id/players',requireOwner,async(req,res)=>{const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid agent.'});try{await ensureAgentSchema();const r=await getPool().query('SELECT p.id,p.phone_number,p.balance_vc,a.assigned_at FROM agent_player_assignments a JOIN players p ON p.id=a.player_id WHERE a.agent_id=$1 ORDER BY a.assigned_at DESC',[id]);res.json({players:r.rows.map(p=>({...p,playerId:String(p.id),balanceVC:Number(p.balance_vc)}))});}catch(e){res.status(500).json({error:'Could not load assigned players.'});}});
router.post('/agents/:id/assign',requireOwner,async(req,res)=>{const id=req.params.id,playerId=String(req.body?.playerId||'');if(!/^\d+$/.test(id)||!/^\d+$/.test(playerId))return res.status(400).json({error:'Select a valid agent and player.'});const c=await getPool().connect();try{await ensureAgentSchema();await c.query('BEGIN');const a=await c.query('SELECT id FROM agent_accounts WHERE id=$1 AND is_active=TRUE FOR UPDATE',[id]);const p=await c.query('SELECT id FROM players WHERE id=$1',[playerId]);if(!a.rowCount||!p.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Active agent or player not found.'});}const old=await c.query('SELECT agent_id FROM agent_player_assignments WHERE player_id=$1 FOR UPDATE',[playerId]);if(!old.rowCount||String(old.rows[0].agent_id)!==String(id)){const cap=await c.query('SELECT max_assigned_players,max_daily_assignments FROM agent_accounts WHERE id=$1',[id]);if(cap.rows[0].max_assigned_players!==null){const count=await c.query('SELECT COUNT(*)::int AS total FROM agent_player_assignments WHERE agent_id=$1',[id]);if(count.rows[0].total>=cap.rows[0].max_assigned_players){await c.query('ROLLBACK');return res.status(409).json({error:'This agent has reached the assigned-player limit set by the administrator.'});}}const daily=await c.query('SELECT max_daily_assignments FROM agent_accounts WHERE id=$1',[id]);if(daily.rows[0].max_daily_assignments!==null){const count=await c.query(`SELECT COUNT(*)::int AS total FROM agent_player_assignments WHERE agent_id=$1 AND assigned_at>=CURRENT_DATE AND assigned_at<CURRENT_DATE+INTERVAL '1 day'`,[id]);if(count.rows[0].total>=daily.rows[0].max_daily_assignments){await c.query('ROLLBACK');return res.status(409).json({error:'This agent has reached the daily assignment limit set by the administrator.'});}}}await c.query(`INSERT INTO agent_player_assignments(agent_id,player_id,assigned_by_admin_id) VALUES($1,$2,$3) ON CONFLICT(player_id) DO UPDATE SET agent_id=EXCLUDED.agent_id,assigned_by_admin_id=EXCLUDED.assigned_by_admin_id,assigned_at=NOW()`,[id,playerId,req.adminRecord.id]);await c.query('COMMIT');await notifyAgent(id,old.rowCount?'Player reassigned':'New player assigned',old.rowCount?'A player has been reassigned to your agent account.':'A new player has been assigned to your agent account.','assignment',req.adminRecord.id);if(old.rowCount&&String(old.rows[0].agent_id)!==String(id))await notifyAgent(old.rows[0].agent_id,'Player reassigned','A player has been reassigned away from your agent account.','assignment',req.adminRecord.id);await auditStaffAction(req,'agent_player_assigned',id,{playerId,previousAgentId:old.rowCount?String(old.rows[0].agent_id):null});res.json({ok:true,message:old.rowCount?'Player reassigned successfully.':'Player assigned successfully.'});}catch(e){try{await c.query('ROLLBACK')}catch{}console.error('Agent assignment failed:',e.message);res.status(500).json({error:'Could not assign player.'});}finally{c.release();}});
router.delete('/agents/:id/players/:playerId',requireOwner,async(req,res)=>{const {id,playerId}=req.params;if(!/^\d+$/.test(id)||!/^\d+$/.test(playerId))return res.status(400).json({error:'Invalid assignment.'});try{await ensureAgentSchema();const r=await getPool().query('DELETE FROM agent_player_assignments WHERE agent_id=$1 AND player_id=$2 RETURNING player_id',[id,playerId]);if(!r.rowCount)return res.status(404).json({error:'Assignment not found.'});await notifyAgent(id,'Player unassigned','A player has been removed from your assigned-player list.','assignment',req.adminRecord.id);await auditStaffAction(req,'agent_player_unassigned',id,{playerId});res.json({ok:true});}catch(e){res.status(500).json({error:'Could not remove assignment.'});}});
router.get("/players",async(req,res)=>{
 const search=typeof req.query.search==="string"?req.query.search.trim().slice(0,40):"";
 const status=['active','blocked','all'].includes(req.query.status)?req.query.status:'all';
 try{
  const result=await getPool().query(`SELECT id,phone_number,balance_vc,created_at,account_status FROM players WHERE ($1='' OR phone_number ILIKE $2 OR id::text=$1) AND ($3='all' OR account_status=$3) ORDER BY created_at DESC LIMIT 200`,[search,`%${search}%`,status]);
  res.json({players:result.rows.map(p=>({id:String(p.id),phoneNumber:p.phone_number,balanceVC:Number(p.balance_vc),createdAt:p.created_at,status:p.account_status}))});
 }catch(err){console.error("Admin player list failed:",err.message);res.status(500).json({error:"Could not load player accounts."});}
});
router.patch('/players/:id/status', async (req,res)=>{
 const id=String(req.params.id||'');
 const status=req.body?.status;
 if(!/^\d+$/.test(id)||!['active','blocked'].includes(status))return res.status(400).json({error:'Choose a valid player and account status.'});
 const client=await getPool().connect();
 try{
  await client.query('BEGIN');
  const current=await client.query('SELECT id,account_status FROM players WHERE id=$1 FOR UPDATE',[id]);
  if(!current.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Player not found.'});}
  if(current.rows[0].account_status===status){await client.query('COMMIT');return res.json({ok:true,status,changed:false,message:`Player is already ${status}.`});}
  await client.query('UPDATE players SET account_status=$1,status_updated_at=NOW(),status_updated_by_admin_id=$2,updated_at=NOW() WHERE id=$3',[status,req.adminRecord.id,id]);
  await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,details) VALUES($1,$2,$3,$4,$5::jsonb)`,[req.adminRecord.id,req.adminRecord.username,status==='blocked'?'player_blocked':'player_unblocked',id,JSON.stringify({previousStatus:current.rows[0].account_status,newStatus:status})]);
  await client.query('COMMIT');
  if(status==='blocked')await revokeAccountSessions('playerId',id);
  res.json({ok:true,status,changed:true,message:status==='blocked'?'Player blocked and active sessions revoked.':'Player account reactivated.'});
 }catch(err){try{await client.query('ROLLBACK')}catch{}console.error('Player status update failed:',err.message);res.status(500).json({error:'Could not update player status.'});}
 finally{client.release();}
});

// Financial adjustments are isolated from profile editing and use a dedicated transactional service.
router.get('/adjustments', async (req,res)=>{
 const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,40):'';
 try{
  const r=await getPool().query(`SELECT a.id,a.player_id,p.phone_number,a.adjustment_type,a.amount_vc,a.source_type,a.wagering_multiplier,a.reason,a.reference,a.reversal_of,a.reversed_at,a.created_at,ad.username AS admin_username
   FROM wallet_admin_adjustments a JOIN players p ON p.id=a.player_id LEFT JOIN administrators ad ON ad.id=a.admin_id
   WHERE ($1='' OR p.phone_number ILIKE $2 OR p.id::text=$1 OR a.id::text=$1)
   ORDER BY a.created_at DESC LIMIT 200`,[search,`%${search}%`]);
  res.json({adjustments:r.rows.map(x=>({...x,id:String(x.id),playerId:String(x.player_id),amountVC:Number(x.amount_vc),wageringMultiplier:x.wagering_multiplier==null?null:Number(x.wagering_multiplier)}))});
 }catch(e){console.error('Finance adjustment history failed:',e.message);res.status(500).json({error:'Could not load wallet adjustment records.'});}
});
router.get('/players/:id/adjustments', async (req,res)=>{
 const id=String(req.params.id||'');
 if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid player ID.'});
 try{
  const r=await getPool().query(`SELECT a.id,a.adjustment_type,a.amount_vc,a.source_type,a.wagering_multiplier,a.reason,a.reference,a.reversal_of,a.reversed_at,a.created_at,ad.username AS admin_username
   FROM wallet_admin_adjustments a LEFT JOIN administrators ad ON ad.id=a.admin_id
   WHERE a.player_id=$1 ORDER BY a.created_at DESC LIMIT 100`,[id]);
  res.json({adjustments:r.rows.map(x=>({...x,id:String(x.id),amountVC:Number(x.amount_vc),wageringMultiplier:x.wagering_multiplier==null?null:Number(x.wagering_multiplier),reversalOf:x.reversal_of==null?null:String(x.reversal_of)}))});
 }catch(e){console.error('Wallet adjustment history failed:',e.message);res.status(500).json({error:'Could not load adjustment history.'});}
});
router.post('/players/:id/adjustments', async (req,res)=>{
 const id=String(req.params.id||'');
 if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid player ID.'});
 const client=await getPool().connect();
 try{
  await client.query('BEGIN');
  const result=await createAdjustment(client,{...req.body,playerId:id,adminId:req.adminRecord.id});
  await client.query('COMMIT');
  res.status(result.duplicate?200:201).json({ok:true,...result,message:result.duplicate?'This request was already processed.':'Wallet adjustment recorded successfully.'});
 }catch(e){await client.query('ROLLBACK').catch(()=>{});const status=/required|valid|whole number|Invalid|Choose|Amount|reason|reference|multiplier/i.test(e.message)?400:/not found/i.test(e.message)?404:/already used|Insufficient|spent|reversed|cannot be restored/i.test(e.message)?409:500;console.error('Wallet adjustment failed:',e.message);res.status(status).json({error:status===500?'Could not complete the wallet adjustment. No changes were committed.':e.message});}
 finally{client.release();}
});
router.post('/players/:id/adjustments/:adjustmentId/reverse', async (req,res)=>{
 const id=String(req.params.id||''), adjustmentId=String(req.params.adjustmentId||'');
 if(!/^\d+$/.test(id)||!/^\d+$/.test(adjustmentId))return res.status(400).json({error:'Invalid player or adjustment ID.'});
 const client=await getPool().connect();
 try{
  await client.query('BEGIN');
  const belongs=await client.query('SELECT id FROM wallet_admin_adjustments WHERE id=$1 AND player_id=$2',[adjustmentId,id]);
  if(!belongs.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Adjustment not found for this player.'});}
  const result=await reverseAdjustment(client,{...req.body,adjustmentId,adminId:req.adminRecord.id});
  await client.query('COMMIT');
  res.status(result.duplicate?200:201).json({ok:true,...result,message:result.duplicate?'This reversal was already processed.':'Adjustment reversed and recorded in the ledger.'});
 }catch(e){await client.query('ROLLBACK').catch(()=>{});const status=/required|valid|Invalid/i.test(e.message)?400:/not found/i.test(e.message)?404:/already|spent|Insufficient|cannot be restored/i.test(e.message)?409:500;console.error('Wallet adjustment reversal failed:',e.message);res.status(status).json({error:status===500?'Could not reverse the adjustment. No changes were committed.':e.message});}
 finally{client.release();}
});

router.get("/players/:id",async(req,res)=>{
 const id=String(req.params.id||'');
 if(!/^\d+$/.test(id))return res.status(400).json({error:"Invalid player ID."});
 try{
  const db=getPool();
  await ensureAgentSchema();
  const player=await db.query(`SELECT p.id,p.phone_number,p.balance_vc,p.created_at,p.updated_at,p.account_status,p.referral_code,p.referred_by_player_id,ref.phone_number AS referred_by_phone
    FROM players p LEFT JOIN players ref ON ref.id=p.referred_by_player_id WHERE p.id=$1`,[id]);
  if(!player.rowCount)return res.status(404).json({error:"Player not found."});
  const [betStats,recentBets,transactions,deposits,withdrawals,referrals,agent]=await Promise.all([
   db.query(`SELECT COUNT(*)::int AS total_bets,COUNT(*) FILTER(WHERE status='won')::int AS wins,COUNT(*) FILTER(WHERE status='lost')::int AS losses,COUNT(*) FILTER(WHERE status='accepted')::int AS pending_bets,COALESCE(SUM(stake_vc),0)::text AS total_stake_vc,COALESCE(SUM(stake_vc) FILTER(WHERE status IN('won','lost')),0)::text AS settled_stake_vc,COALESCE(SUM(credited_return_vc),0)::text AS total_return_vc FROM bets WHERE player_id=$1`,[id]),
   db.query(`SELECT b.id,b.bet_type,b.selection,b.stake_vc,b.credited_return_vc,b.status,b.created_at,r.period_id,r.mode_seconds FROM bets b JOIN game_rounds r ON r.id=b.round_id WHERE b.player_id=$1 ORDER BY b.created_at DESC LIMIT 20`,[id]),
   db.query(`SELECT id,amount_vc,balance_after_vc,transaction_type,created_at FROM coin_transactions WHERE player_id=$1 ORDER BY created_at DESC LIMIT 20`,[id]),
   db.query(`SELECT id,amount_vc,status,utr,admin_note,created_at,reviewed_at FROM deposit_requests WHERE player_id=$1 ORDER BY created_at DESC LIMIT 20`,[id]),
   db.query(`SELECT id,amount_vc,status,admin_note,created_at,reviewed_at,bank_name,bank_account_holder,bank_account_number,bank_ifsc_code FROM withdrawal_requests WHERE player_id=$1 ORDER BY created_at DESC LIMIT 20`,[id]),
   db.query(`SELECT COUNT(*)::int AS referred_players,COUNT(*) FILTER(WHERE status IN('qualified','rewarded'))::int AS qualified_referrals FROM player_referrals WHERE referrer_player_id=$1`,[id]),
   db.query(`SELECT a.id,a.agent_code,a.username,ap.assigned_at FROM agent_player_assignments ap JOIN agent_accounts a ON a.id=ap.agent_id WHERE ap.player_id=$1 LIMIT 1`,[id])
  ]);
  const p=player.rows[0],stats=betStats.rows[0];
  res.json({player:{id:String(p.id),phoneNumber:p.phone_number,balanceVC:Number(p.balance_vc),createdAt:p.created_at,updatedAt:p.updated_at,status:p.account_status,referralCode:p.referral_code||null,referredByPlayerId:p.referred_by_player_id?String(p.referred_by_player_id):null,referredByPhone:p.referred_by_phone||null},
   betting:{totalBets:Number(stats.total_bets),wins:Number(stats.wins),losses:Number(stats.losses),pendingBets:Number(stats.pending_bets),totalStakeVC:Number(stats.total_stake_vc),settledStakeVC:Number(stats.settled_stake_vc),totalReturnVC:Number(stats.total_return_vc)},
   recentBets:recentBets.rows.map(x=>({...x,id:String(x.id),stakeVC:Number(x.stake_vc),returnVC:Number(x.credited_return_vc),modeSeconds:Number(x.mode_seconds)})),
   transactions:transactions.rows.map(x=>({...x,id:String(x.id),amountVC:Number(x.amount_vc),balanceAfterVC:Number(x.balance_after_vc)})),
   deposits:deposits.rows.map(x=>({...x,id:String(x.id),amountVC:Number(x.amount_vc)})),
   withdrawals:withdrawals.rows.map(x=>({...x,id:String(x.id),amountVC:Number(x.amount_vc),bankAccountNumber:x.bank_account_number?('••••'+String(x.bank_account_number).slice(-4)):null})),
   referrals:{referredPlayers:Number(referrals.rows[0]?.referred_players||0),qualifiedReferrals:Number(referrals.rows[0]?.qualified_referrals||0)},
   agent:agent.rows[0]?{id:String(agent.rows[0].id),code:agent.rows[0].agent_code,username:agent.rows[0].username,assignedAt:agent.rows[0].assigned_at}:null
  });
 }catch(err){console.error("Admin player profile failed:",err.message);res.status(500).json({error:"Could not load the player profile and activity."});}
});
// Player Centre: controlled profile editing. Only phone number is editable here.
router.patch('/players/:id/profile',async(req,res)=>{const id=String(req.params.id||'');let phone=typeof req.body?.phoneNumber==='string'?req.body.phoneNumber.trim().replace(/[\s().-]/g,''):'';if(/^\d{10}$/.test(phone))phone='+91'+phone;else if(/^91\d{10}$/.test(phone))phone='+'+phone;if(!/^\+[1-9]\d{7,14}$/.test(phone))return res.status(400).json({error:'Enter a valid international phone number.'});if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid player ID.'});const c=await getPool().connect();try{await c.query('BEGIN');const old=await c.query('SELECT phone_number FROM players WHERE id=$1 FOR UPDATE',[id]);if(!old.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Player not found.'});}await c.query('UPDATE players SET phone_number=$1,updated_at=NOW() WHERE id=$2',[phone,id]);await c.query("INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,details) VALUES($1,$2,'player_profile_updated',$3,$4::jsonb)",[req.adminRecord.id,req.adminRecord.username,id,JSON.stringify({changedField:'phone_number',previousValue:old.rows[0].phone_number,newValue:phone})]);await c.query('COMMIT');res.json({ok:true,message:'Player phone number updated.'});}catch(e){try{await c.query('ROLLBACK')}catch{}if(e.code==='23505')return res.status(409).json({error:'That phone number is already registered.'});console.error('Admin player edit failed:',e.message);res.status(500).json({error:'Could not update player profile.'});}finally{c.release();}});
router.get('/players/:id/notes',async(req,res)=>{if(!/^\d+$/.test(String(req.params.id)))return res.status(400).json({error:'Invalid player ID.'});try{const r=await getPool().query('SELECT id,admin_username,note,created_at FROM player_admin_notes WHERE player_id=$1 ORDER BY created_at DESC LIMIT 100',[req.params.id]);res.json({notes:r.rows.map(x=>({...x,id:String(x.id)}))});}catch(e){res.status(500).json({error:'Could not load admin notes.'});}});
router.post('/players/:id/notes',async(req,res)=>{const note=typeof req.body?.note==='string'?req.body.note.trim():'';if(!/^\d+$/.test(String(req.params.id))||note.length<1||note.length>2000)return res.status(400).json({error:'Enter a note of 1–2,000 characters.'});try{const p=await getPool().query('SELECT 1 FROM players WHERE id=$1',[req.params.id]);if(!p.rowCount)return res.status(404).json({error:'Player not found.'});const r=await getPool().query('INSERT INTO player_admin_notes(player_id,admin_id,admin_username,note) VALUES($1,$2,$3,$4) RETURNING id,admin_username,note,created_at',[req.params.id,req.adminRecord.id,req.adminRecord.username,note]);await getPool().query("INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,details) VALUES($1,$2,'player_admin_note_added',$3,$4::jsonb)",[req.adminRecord.id,req.adminRecord.username,req.params.id,JSON.stringify({noteId:String(r.rows[0].id)})]);res.status(201).json({ok:true,note:{...r.rows[0],id:String(r.rows[0].id)}});}catch(e){console.error('Player note failed:',e.message);res.status(500).json({error:'Could not save admin note.'});}});
router.get('/players/:id/activity',async(req,res)=>{if(!/^\d+$/.test(String(req.params.id)))return res.status(400).json({error:'Invalid player ID.'});try{const r=await getPool().query(`SELECT * FROM (
 SELECT 'bet'::text AS type, id::text AS ref, status::text AS detail, stake_vc::numeric AS amount_vc, created_at FROM bets WHERE player_id=$1
 UNION ALL SELECT 'wallet'::text,id::text,transaction_type,amount_vc::numeric,created_at FROM coin_transactions WHERE player_id=$1
 UNION ALL SELECT 'deposit'::text,id::text,status,amount_vc::numeric,created_at FROM deposit_requests WHERE player_id=$1
 UNION ALL SELECT 'withdrawal'::text,id::text,status,amount_vc::numeric,created_at FROM withdrawal_requests WHERE player_id=$1
 UNION ALL SELECT 'referral'::text,id::text,status::text,NULL::numeric,created_at FROM player_referrals WHERE referrer_player_id=$1 OR referred_player_id=$1
 UNION ALL SELECT 'account'::text,id::text,action::text,NULL::numeric,created_at FROM admin_audit_log WHERE player_id=$1
 ) events ORDER BY created_at DESC LIMIT 150`,[req.params.id]);res.json({activity:r.rows.map(x=>({...x,amountVC:x.amount_vc===null?null:Number(x.amount_vc)}))});}catch(e){console.error('Player activity failed:',e.message);res.status(500).json({error:'Could not load player activity.'});}});
router.get('/feedback',async(req,res)=>{const status=['open','reviewing','resolved','closed','all'].includes(req.query.status)?req.query.status:'open';try{const r=await getPool().query(`SELECT f.id,f.player_id,p.phone_number,f.category,f.message,f.status,f.created_at,f.updated_at,(SELECT COUNT(*)::int FROM player_feedback_notes n WHERE n.feedback_id=f.id) AS note_count FROM player_feedback f JOIN players p ON p.id=f.player_id WHERE ($1='all' OR f.status=$1) ORDER BY f.created_at DESC LIMIT 200`,[status]);res.json({feedback:r.rows.map(x=>({...x,id:String(x.id),playerId:String(x.player_id),noteCount:Number(x.note_count)}))});}catch(e){res.status(500).json({error:'Could not load feedback queue.'});}});
router.patch('/feedback/:id/status',async(req,res)=>{const status=req.body?.status;if(!/^\d+$/.test(String(req.params.id))||!['open','reviewing','resolved','closed'].includes(status))return res.status(400).json({error:'Choose a valid feedback status.'});try{const r=await getPool().query('UPDATE player_feedback SET status=$1,updated_at=NOW() WHERE id=$2 RETURNING id,status,player_id',[status,req.params.id]);if(!r.rowCount)return res.status(404).json({error:'Feedback item not found.'});await getPool().query("INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,details) VALUES($1,$2,'player_feedback_status_changed',$3,$4::jsonb)",[req.adminRecord.id,req.adminRecord.username,r.rows[0].player_id,JSON.stringify({feedbackId:String(r.rows[0].id),status})]);res.json({ok:true,status});}catch(e){res.status(500).json({error:'Could not update feedback status.'});}});
router.post('/feedback/:id/notes',async(req,res)=>{const note=typeof req.body?.note==='string'?req.body.note.trim():'';if(!/^\d+$/.test(String(req.params.id))||note.length<1||note.length>2000)return res.status(400).json({error:'Enter an internal note of 1–2,000 characters.'});try{const exists=await getPool().query('SELECT player_id FROM player_feedback WHERE id=$1',[req.params.id]);if(!exists.rowCount)return res.status(404).json({error:'Feedback item not found.'});const r=await getPool().query('INSERT INTO player_feedback_notes(feedback_id,admin_id,admin_username,note) VALUES($1,$2,$3,$4) RETURNING id,admin_username,note,created_at',[req.params.id,req.adminRecord.id,req.adminRecord.username,note]);res.status(201).json({ok:true,note:{...r.rows[0],id:String(r.rows[0].id)}});}catch(e){res.status(500).json({error:'Could not save internal note.'});}});
router.get('/feedback/:id/notes',async(req,res)=>{if(!/^\d+$/.test(String(req.params.id)))return res.status(400).json({error:'Invalid feedback ID.'});try{const r=await getPool().query('SELECT id,admin_username,note,created_at FROM player_feedback_notes WHERE feedback_id=$1 ORDER BY created_at DESC LIMIT 100',[req.params.id]);res.json({notes:r.rows.map(x=>({...x,id:String(x.id)}))});}catch(e){res.status(500).json({error:'Could not load internal notes.'});}});
// Finance Centre parity: QR payment methods, bank-change review and read-only reconciliation.
router.get('/payment-methods', async (_req,res)=>{
 try{const r=await getPool().query('SELECT id,label,image_mime,is_active,created_at,updated_at FROM payment_methods ORDER BY created_at DESC LIMIT 50');res.json({methods:r.rows.map(x=>({...x,id:String(x.id)}))});}
 catch(e){console.error('Payment methods load failed:',e.message);res.status(500).json({error:'Could not load payment methods.'});}
});
router.get('/payment-methods/:id/image', async (req,res)=>{
 if(!/^\d+$/.test(req.params.id))return res.status(400).end();
 try{const r=await getPool().query('SELECT image_mime,image_data FROM payment_methods WHERE id=$1',[req.params.id]);if(!r.rowCount)return res.status(404).end();res.set({'Content-Type':r.rows[0].image_mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).send(r.rows[0].image_data);}
 catch(e){res.status(500).end();}
});
router.post('/payment-methods', async (req,res)=>{
 const label=typeof req.body?.label==='string'?req.body.label.trim().slice(0,80):'';
 const data=typeof req.body?.image==='string'?req.body.image:'';
 const m=data.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
 if(!label||!m)return res.status(400).json({error:'Provide a label and a JPG, PNG or WebP QR image.'});
 const bytes=Buffer.from(m[2],'base64');
 if(!bytes.length||bytes.length>1024*1024)return res.status(400).json({error:'QR image must be 1 MB or smaller.'});
 const valid=m[1]==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:m[1]==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.length>12&&bytes.toString('ascii',8,12)==='WEBP';
 if(!valid)return res.status(400).json({error:'Image contents do not match the declared image type.'});
 try{const r=await getPool().query('INSERT INTO payment_methods(label,image_mime,image_data,created_by_admin_id) VALUES($1,$2,$3,$4) RETURNING id,label,is_active,created_at',[label,m[1],bytes,req.adminRecord.id]);await getPool().query("INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,'payment_method_created',$3::jsonb)",[req.adminRecord.id,req.adminRecord.username,JSON.stringify({paymentMethodId:String(r.rows[0].id),label})]);res.status(201).json({ok:true,method:{...r.rows[0],id:String(r.rows[0].id)}});}
 catch(e){console.error('Payment method create failed:',e.message);res.status(500).json({error:'Could not save the QR image.'});}
});
router.patch('/payment-methods/:id/active', async (req,res)=>{
 if(!/^\d+$/.test(req.params.id)||typeof req.body?.active!=='boolean')return res.status(400).json({error:'Choose a valid payment method and active state.'});
 const client=await getPool().connect();try{await client.query('BEGIN');const r=await client.query('UPDATE payment_methods SET is_active=$1,updated_at=NOW() WHERE id=$2 RETURNING id,label,is_active',[req.body.active,req.params.id]);if(!r.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Payment method not found.'});}await client.query('INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,$3,$4::jsonb)',[req.adminRecord.id,req.adminRecord.username,req.body.active?'payment_method_activated':'payment_method_deactivated',JSON.stringify({paymentMethodId:String(r.rows[0].id),label:r.rows[0].label})]);await client.query('COMMIT');res.json({ok:true,method:{...r.rows[0],id:String(r.rows[0].id)}});}catch(e){await client.query('ROLLBACK').catch(()=>{});res.status(500).json({error:'Could not update payment method.'});}finally{client.release();}
});
router.get('/bank-change-requests', async (req,res)=>{
 const status=['pending','approved','rejected','all'].includes(req.query.status)?req.query.status:'pending';
 try{const r=await getPool().query(`SELECT b.id,b.player_id,p.phone_number,b.old_holder,b.old_bank_name,b.old_account_masked,b.old_ifsc,b.new_holder,b.new_bank_name,RIGHT(b.new_account_number_encrypted,4) AS account_last4,b.new_ifsc,b.status,b.verification_state,b.admin_note,b.created_at,b.reviewed_at FROM bank_change_requests b JOIN players p ON p.id=b.player_id WHERE ($1='all' OR b.status=$1) ORDER BY b.created_at DESC LIMIT 200`,[status]);res.json({requests:r.rows.map(x=>({...x,id:String(x.id),playerId:String(x.player_id)}))});}
 catch(e){console.error('Bank change queue failed:',e.message);res.status(500).json({error:'Could not load bank change requests.'});}
});
router.post('/bank-change-requests/:id/review', async (req,res)=>{
 const decision=req.body?.decision,note=typeof req.body?.note==='string'?req.body.note.trim().slice(0,250):'';
 if(!/^\d+$/.test(req.params.id)||!['approve','reject'].includes(decision)||decision==='reject'&&!note)return res.status(400).json({error:'Choose approve or reject; a rejection reason is required.'});
 const client=await getPool().connect();try{await client.query('BEGIN');const r=await client.query('SELECT * FROM bank_change_requests WHERE id=$1 FOR UPDATE',[req.params.id]);if(!r.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Bank change request not found.'});}const row=r.rows[0];if(row.status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'Request already reviewed.'});}if(decision==='approve'&&row.verification_state!=='verified'){await client.query('ROLLBACK');return res.status(409).json({error:'Bank details must be verified before approval.'});}await client.query('UPDATE bank_change_requests SET status=$1,admin_note=$2,reviewed_by_admin_id=$3,reviewed_at=NOW() WHERE id=$4',[decision==='approve'?'approved':'rejected',note||null,req.adminRecord.id,row.id]);await client.query('INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,details) VALUES($1,$2,$3,$4,$5::jsonb)',[req.adminRecord.id,req.adminRecord.username,`bank_change_${decision}`,row.player_id,JSON.stringify({requestId:String(row.id),verificationState:row.verification_state,note:note||null})]);await client.query('COMMIT');res.json({ok:true,status:decision==='approve'?'approved':'rejected'});}catch(e){await client.query('ROLLBACK').catch(()=>{});console.error('Bank change review failed:',e.message);res.status(500).json({error:'Could not review bank change request.'});}finally{client.release();}
});
router.get('/finance-reconciliation', async (_req,res)=>{
 try{const db=getPool();const [wallet,ledger,deposits,withdrawals,allocations]=await Promise.all([
  db.query('SELECT COALESCE(SUM(balance_vc),0)::numeric AS total FROM players'),
  db.query("SELECT COALESCE(SUM(amount_vc),0)::numeric AS net FROM coin_transactions"),
  db.query("SELECT COALESCE(SUM(amount_vc) FILTER(WHERE status='approved'),0)::numeric AS approved,COUNT(*) FILTER(WHERE status='pending')::int AS pending FROM deposit_requests"),
  db.query("SELECT COALESCE(SUM(amount_vc) FILTER(WHERE status='approved'),0)::numeric AS approved,COALESCE(SUM(amount_vc) FILTER(WHERE status='pending'),0)::numeric AS pending FROM withdrawal_requests"),
  db.query('SELECT COALESCE(SUM(remaining_vc),0)::numeric AS sourced FROM wallet_sources')
 ]);const balance=Number(wallet.rows[0].total),sourced=Number(allocations.rows[0].sourced);res.json({walletBalanceVC:balance,ledgerNetVC:Number(ledger.rows[0].net),sourceRemainingVC:sourced,sourceDifferenceVC:balance-sourced,approvedDepositsVC:Number(deposits.rows[0].approved),pendingDeposits:Number(deposits.rows[0].pending),approvedWithdrawalsVC:Number(withdrawals.rows[0].approved),pendingWithdrawalsVC:Number(withdrawals.rows[0].pending),status:balance===sourced?'balanced':'attention_required',note:'Read-only snapshot. Differences are not auto-corrected.'});}
 catch(e){console.error('Finance reconciliation failed:',e.message);res.status(500).json({error:'Could not reconcile finance totals.'});}
});

router.get("/transactions",async(_req,res)=>{
 try{
  const result=await getPool().query(`SELECT ct.id,ct.amount_vc,ct.balance_after_vc,ct.transaction_type,ct.created_at,p.phone_number FROM coin_transactions ct JOIN players p ON p.id=ct.player_id ORDER BY ct.created_at DESC LIMIT 200`);
  res.json({transactions:result.rows.map(t=>({id:String(t.id),amountVC:Number(t.amount_vc),balanceAfterVC:Number(t.balance_after_vc),typeLabel:t.transaction_type==='admin_virtual_credit'?'Admin-approved virtual credit':t.transaction_type,createdAt:t.created_at,phoneNumber:t.phone_number}))});
 }catch(err){console.error("Admin transactions failed:",err.message);res.status(500).json({error:"Could not load the virtual-coin ledger."});}
});
router.get("/game-status",async(_req,res)=>{
 try { const r=await getPool().query(`SELECT mode_seconds,period_id,opens_at,closes_at,status,result_number,result_colour FROM game_rounds WHERE period_id IN (SELECT period_id FROM game_rounds WHERE opens_at<=NOW() AND closes_at>NOW()) ORDER BY mode_seconds`); const bets=await getPool().query(`SELECT r.mode_seconds,COUNT(b.id)::int AS bet_count,COALESCE(SUM(b.stake_vc),0)::text AS stake_vc FROM game_rounds r LEFT JOIN bets b ON b.round_id=r.id AND b.status='accepted' WHERE r.opens_at<=NOW() AND r.closes_at>NOW() GROUP BY r.mode_seconds`); res.json({rounds:r.rows.map(x=>({...x,id:x.period_id,modeSeconds:Number(x.mode_seconds)})),exposure:bets.rows.map(x=>({modeSeconds:Number(x.mode_seconds),betCount:x.bet_count,stakeVC:Number(x.stake_vc)}))}); } catch(err) { console.error("Admin game status failed:",err.message); res.status(500).json({error:"Could not load live game status."}); }
});
router.get("/system-settings",requireOwner,async(_req,res)=>{try{res.json({settings:await getSystemSettings(true)});}catch(err){console.error("System settings load failed:",err.message);res.status(500).json({error:"Could not load system settings."});}});
router.put("/system-settings",requireOwner,async(req,res)=>{
 const b=req.body||{}, periods=b.gamePeriods||{}, announcement=b.announcement||{};
 const minBetVC=Number(b.minBetVC),maxBetVC=Number(b.maxBetVC);
 if(typeof b.maintenanceMode!=="boolean"||typeof b.maintenanceMessage!=="string"||b.maintenanceMessage.trim().length<3||b.maintenanceMessage.length>500||![30,60,180,300].every(m=>typeof periods[m]==="boolean")||!Number.isSafeInteger(minBetVC)||!Number.isSafeInteger(maxBetVC)||minBetVC<1||maxBetVC<minBetVC||maxBetVC>1000000||!["enabled"].every(()=>typeof announcement.enabled==="boolean")||typeof announcement.title!=="string"||announcement.title.length>120||typeof announcement.message!=="string"||announcement.message.length>1000|| (announcement.enabled&&(!announcement.title.trim()||!announcement.message.trim()))) return res.status(400).json({error:"Check maintenance message, game periods, bet limits and announcement details."});
 if(!Object.values(periods).some(Boolean))return res.status(400).json({error:"At least one game period must remain enabled."});
 try{const settings=await saveSystemSettings({maintenanceMode:b.maintenanceMode,maintenanceMessage:b.maintenanceMessage,gamePeriods:periods,minBetVC,maxBetVC,announcement});await getPool().query("INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,'system_settings_updated',$3::jsonb)",[req.adminRecord.id,req.adminRecord.username,JSON.stringify({maintenanceMode:settings.maintenanceMode,gamePeriods:settings.gamePeriods,minBetVC,maxBetVC,announcementEnabled:settings.announcement.enabled})]);res.json({ok:true,settings,message:"System settings saved."});}
 catch(err){console.error("System settings update failed:",err.message);res.status(500).json({error:"Could not save system settings."});}
});
router.get("/system",async(_req,res)=>{
 let database="unavailable";
 try{await getPool().query("SELECT 1");database="connected";}catch{}
 const seconds=Math.max(0,Math.floor(process.uptime()));
 const uptime=`${Math.floor(seconds/3600)}h ${Math.floor((seconds%3600)/60)}m`;
 res.json({database,uptime,environment:process.env.NODE_ENV||"development",realMoneyPayments:"disabled",gameEngine:"connected"});
});
router.get("/audit-log",async(req,res)=>{try{const action=typeof req.query.action==="string"?req.query.action:"all";const valid=["all","request_approved","request_rejected","employee_created","employee_updated","employee_deactivated","employee_password_reset","agent_commission_created","agent_commission_approved","agent_commission_rejected","agent_commission_paid"].includes(action)?action:"all";const r=await getPool().query("SELECT id,admin_username,action,request_id,player_id,COALESCE(amount_vc,(details->>'amountVC')::bigint) AS amount_vc,details,created_at FROM admin_audit_log WHERE ($1='all' OR action=$1) ORDER BY created_at DESC LIMIT 100",[valid]);res.json({entries:r.rows.map(x=>({...x,id:String(x.id),requestId:x.request_id==null?null:String(x.request_id),playerId:x.player_id==null?null:String(x.player_id),amountVC:x.amount_vc==null?null:Number(x.amount_vc)}))});}catch(err){console.error("Admin audit log failed:",err.message);res.status(500).json({error:"Could not load the admin activity log."});}});
router.get("/requests",async(req,res)=>{try{const status=["pending","approved","rejected","all"].includes(req.query.status)?req.query.status:"pending";const search=typeof req.query.search==="string"?req.query.search.trim().slice(0,40):"";const r=await getPool().query(`SELECT cr.id,cr.player_id,p.phone_number,cr.amount_vc,cr.status,cr.player_note,cr.admin_note,cr.created_at,cr.reviewed_at FROM coin_requests cr JOIN players p ON p.id=cr.player_id WHERE ($1='all' OR cr.status=$1) AND ($2='' OR p.phone_number ILIKE $3 OR cr.id::text=$2) ORDER BY CASE WHEN cr.status='pending' THEN 0 ELSE 1 END,cr.created_at DESC LIMIT 200`,[status,search,`%${search}%`]);res.json({requests:r.rows.map(x=>({...x,id:String(x.id),playerId:String(x.player_id),amountVC:Number(x.amount_vc)}))});}catch(err){console.error("Admin requests failed:",err.message);res.status(500).json({error:"Could not load requests."});}});
router.post("/requests/:id/review",async(req,res)=>{
 const id=req.params.id,decision=req.body&&req.body.decision,note=typeof(req.body&&req.body.note)==="string"?req.body.note.trim().slice(0,250):null;
 if(!/^\d+$/.test(id)||!["approve","reject"].includes(decision))return res.status(400).json({error:"Invalid request or decision."});
 const client=await getPool().connect();try{await client.query("BEGIN");const found=await client.query("SELECT * FROM coin_requests WHERE id=$1 FOR UPDATE",[id]);if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Request not found."});}const row=found.rows[0];if(row.status!=="pending"){await client.query("ROLLBACK");return res.status(409).json({error:"This request has already been reviewed."});}
 if(decision==="approve") {const updated=await client.query("UPDATE players SET balance_vc=balance_vc+$1,updated_at=NOW() WHERE id=$2 RETURNING balance_vc",[row.amount_vc,row.player_id]);if(!updated.rowCount)throw new Error("Player account missing");await client.query("INSERT INTO coin_transactions(player_id,request_id,amount_vc,balance_after_vc,transaction_type,created_by_admin_id,idempotency_key) VALUES($1,$2,$3,$4,'admin_virtual_credit',$5,$6)",[row.player_id,row.id,row.amount_vc,updated.rows[0].balance_vc,req.session.adminId,`coin-request:${row.id}:approval`]);}
 const status=decision==="approve"?"approved":"rejected";await client.query("UPDATE coin_requests SET status=$1,admin_id=$2,admin_note=$3,reviewed_at=NOW() WHERE id=$4",[status,req.session.adminId,note,row.id]);await client.query("INSERT INTO admin_audit_log(admin_id,admin_username,action,request_id,player_id,amount_vc,details) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)",[req.session.adminId,req.session.adminUsername||"Administrator",decision==="approve"?"request_approved":"request_rejected",row.id,row.player_id,row.amount_vc,JSON.stringify({note:note||null})]);await client.query("COMMIT");res.json({ok:true,status,message:decision==="approve"?"Request approved and virtual coins credited.":"Request rejected."});
 }catch(err){try{await client.query("ROLLBACK")}catch{}console.error("Review request failed:",err.message);res.status(500).json({error:"Could not review request. No change was confirmed."});}finally{client.release();}
});

// Separate deposit administration (Phase 3). Deposit approval is independent
// from the legacy generic coin-request workflow.
let depositInstructionsCache = '';
router.get('/deposit-instructions', async (_req,res)=>{
 try {
  const r=await getPool().query("SELECT setting_value FROM app_settings WHERE setting_key='deposit_instructions'");
  const v=r.rows[0]?.setting_value;
  res.json({instructions:typeof v==='string'?v:(v?.toString?.()||'')});
 } catch(err){console.error('Admin deposit instructions read failed:',err.message);res.status(500).json({error:'Could not load deposit instructions.'});}
});
router.put('/deposit-instructions', async (req,res)=>{
 const value=typeof req.body?.instructions==='string'?req.body.instructions.trim():'';
 if(!value||value.length>2000)return res.status(400).json({error:'Instructions must contain 1–2,000 characters.'});
 try{
  await getPool().query(`INSERT INTO app_settings(setting_key,setting_value) VALUES('deposit_instructions',to_jsonb($1::text)) ON CONFLICT(setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,updated_at=NOW()`,[value]);
  await getPool().query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,'deposit_instructions_updated',$3::jsonb)`,[req.session.adminId,req.session.adminUsername||'Administrator',JSON.stringify({length:value.length})]);
  res.json({ok:true,instructions:value});
 }catch(err){console.error('Admin deposit instructions update failed:',err.message);res.status(500).json({error:'Could not save deposit instructions.'});}
});

// Decrypt bank details only on an authenticated Finance admin request. Never include
// full account numbers in the general withdrawal-list response.
let adminBankSchemaPromise;
async function ensureAdminBankSchema(){
 if(!adminBankSchemaPromise){adminBankSchemaPromise=(async()=>{await getPool().query(`
    CREATE TABLE IF NOT EXISTS player_bank_accounts (
      player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      account_holder VARCHAR(120),
      bank_name VARCHAR(120),
      account_number_ciphertext BYTEA,
      encryption_iv BYTEA,
      encryption_tag BYTEA,
      account_last4 CHAR(4),
      ifsc_code CHAR(11),
      account_type VARCHAR(10),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Upgrade installations that still have the legacy plaintext account_number
    -- column. Keep the column/data for compatibility, but it must not block
    -- inserts that now store the account number as authenticated ciphertext.
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_holder VARCHAR(120);
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS bank_name VARCHAR(120);
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_number_ciphertext BYTEA;
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS encryption_iv BYTEA;
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS encryption_tag BYTEA;
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_last4 CHAR(4);
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS ifsc_code CHAR(11);
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_type VARCHAR(10);
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

    DO $bank_schema_migration$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'player_bank_accounts'
          AND column_name = 'account_number'
      ) THEN
        ALTER TABLE player_bank_accounts ALTER COLUMN account_number DROP NOT NULL;
      END IF;
    END
    $bank_schema_migration$;
`);})().catch(e=>{adminBankSchemaPromise=null;throw e;});}
 await adminBankSchemaPromise;
}
function adminBankKey(){const key=process.env.BANK_DETAILS_ENCRYPTION_KEY||'';if(!/^[a-f0-9]{64}$/i.test(key))throw new Error('Bank details encryption is not configured.');return Buffer.from(key,'hex');}
function decryptPlayerBankAccount(row){const decipher=crypto.createDecipheriv('aes-256-gcm',adminBankKey(),row.encryption_iv);decipher.setAuthTag(row.encryption_tag);return Buffer.concat([decipher.update(row.account_number_ciphertext),decipher.final()]).toString('utf8');}

// Withdrawal request listing for Finance. Requests are shown independently from deposits and legacy requests.
router.get('/withdrawals', async (req,res)=>{
 const status=['pending','approved','rejected','all'].includes(req.query.status)?req.query.status:'pending';
 const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,40):'';
 try{await ensureAdminBankSchema();const r=await getPool().query(`SELECT w.id,w.player_id,p.phone_number,w.amount_vc,w.status,w.admin_note,w.created_at,w.reviewed_at,COALESCE(CASE WHEN w.bank_account_number IS NULL THEN NULL ELSE '••••'||RIGHT(w.bank_account_number,4) END,'••••'||ba.account_last4) AS bank_account_number,w.payout_status,w.payout_reference FROM withdrawal_requests w JOIN players p ON p.id=w.player_id LEFT JOIN player_bank_accounts ba ON ba.player_id=w.player_id WHERE ($1='all' OR w.status=$1) AND ($2='' OR p.phone_number ILIKE $3 OR w.id::text=$2) ORDER BY CASE WHEN w.status='pending' THEN 0 ELSE 1 END,w.created_at DESC LIMIT 200`,[status,search,`%${search}%`]);res.json({withdrawals:r.rows.map(x=>({...x,id:String(x.id),playerId:String(x.player_id),amountVC:Number(x.amount_vc)}))});}
 catch(err){console.error('Admin withdrawals load failed:',err.message);res.status(500).json({error:'Could not load withdrawal requests.'});}
});

router.get('/withdrawals/:id/bank-details', async (req,res)=>{
 const id=String(req.params.id||'');if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid withdrawal request.'});
 res.set('Cache-Control','no-store, private');res.set('Pragma','no-cache');
 try{
  await ensureAdminBankSchema();
  const request=await getPool().query('SELECT id,player_id FROM withdrawal_requests WHERE id=$1',[id]);
  if(!request.rowCount)return res.status(404).json({error:'Withdrawal request not found.'});
  const playerId=request.rows[0].player_id;
  const saved=await getPool().query(`SELECT account_holder,bank_name,account_number_ciphertext,encryption_iv,encryption_tag,ifsc_code,account_type,updated_at FROM player_bank_accounts WHERE player_id=$1`,[playerId]);
  let details,source='saved_player_bank_account';
  if(saved.rowCount){const row=saved.rows[0];details={accountHolder:row.account_holder,bankName:row.bank_name,accountNumber:decryptPlayerBankAccount(row),ifscCode:row.ifsc_code,accountType:row.account_type,updatedAt:row.updated_at};}
  else{
   const legacy=await getPool().query(`SELECT bank_account_holder,bank_name,bank_account_number,bank_ifsc_code,bank_account_type FROM withdrawal_requests WHERE id=$1`,[id]);
   const row=legacy.rows[0];if(!row||!row.bank_account_number)return res.status(404).json({error:'No bank details are saved for this player or withdrawal.'});
   details={accountHolder:row.bank_account_holder,bankName:row.bank_name,accountNumber:String(row.bank_account_number),ifscCode:row.bank_ifsc_code,accountType:row.bank_account_type};source='legacy_withdrawal_snapshot';
  }
  await getPool().query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,request_id,player_id,details) VALUES($1,$2,'withdrawal_bank_details_viewed',$3,$4,$5::jsonb)`,[req.adminRecord.id,req.adminRecord.username,id,playerId,JSON.stringify({source,accountLast4:String(details.accountNumber).slice(-4)})]);
  res.json({ok:true,withdrawalId:id,playerId:String(playerId),bankDetails:details});
 }catch(err){console.error('Admin bank detail access failed:',err.message);res.status(503).json({error:err.message.includes('encryption')?'Bank details are unavailable. Check the encryption key configuration.':'Could not securely retrieve bank details.'});}
});

router.patch('/withdrawals/:id/payout', async (req,res)=>{
 const status=req.body?.status,reference=typeof req.body?.reference==='string'?req.body.reference.trim().slice(0,100):'';
 if(!/^\d+$/.test(req.params.id)||!['paid','failed','not_recorded'].includes(status)||status==='paid'&&!reference)return res.status(400).json({error:'Choose a valid manual payout status; a payout reference is required when marked paid.'});
 try{const r=await getPool().query("UPDATE withdrawal_requests SET payout_status=$1,payout_reference=$2 WHERE id=$3 AND status='approved' RETURNING id,payout_status,payout_reference",[status,status==='not_recorded'?null:reference,req.params.id]);if(!r.rowCount)return res.status(409).json({error:'Only approved withdrawal requests can have a payout status recorded.'});await getPool().query('INSERT INTO admin_audit_log(admin_id,admin_username,action,request_id,details) VALUES($1,$2,$3,$4,$5::jsonb)',[req.adminRecord.id,req.adminRecord.username,'withdrawal_payout_status_updated',r.rows[0].id,JSON.stringify({status,reference:reference||null})]);res.json({ok:true,payoutStatus:r.rows[0].payout_status,payoutReference:r.rows[0].payout_reference});}
 catch(e){console.error('Manual payout status update failed:',e.message);res.status(500).json({error:'Could not update payout status.'});}
});

const DEFAULT_REFERRAL_REWARD_SETTINGS={
 enabled:false,
 refereeFirstPercentage:10,
 refereeSecondPercentage:5,
 referrerFirstPercentage:5,
 referrerSecondPercentage:4,
 maxRewardVC:100
};

router.post('/withdrawals/:id/review', async (req,res)=>{
 await ensureAdminDepositSchema();
 const id=req.params.id,decision=req.body?.decision;
 const note=typeof req.body?.note==='string'?req.body.note.trim().slice(0,250):'';
 if(!/^\d+$/.test(id)||!['approve','reject'].includes(decision))return res.status(400).json({error:'Invalid withdrawal request or decision.'});
 if(decision==='reject'&&!note)return res.status(400).json({error:'A rejection reason is required.'});
 const client=await getPool().connect();
 try{
  await client.query('BEGIN');
  const found=await client.query('SELECT * FROM withdrawal_requests WHERE id=$1 FOR UPDATE',[id]);
  if(!found.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Withdrawal request not found.'});}
  const row=found.rows[0];
  if(row.status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'This withdrawal has already been reviewed.'});}
  const player=await client.query('SELECT id,balance_vc FROM players WHERE id=$1 FOR UPDATE',[row.player_id]);
  if(!player.rowCount)throw new Error('Player account missing');
  let balanceAfter=Number(player.rows[0].balance_vc);
  if(decision==='reject'){
   const allocations=await client.query('SELECT source_id,amount_vc FROM withdrawal_source_allocations WHERE withdrawal_id=$1 ORDER BY id FOR UPDATE',[row.id]);
   const allocated=allocations.rows.reduce((sum,a)=>sum+Number(a.amount_vc),0);
   if(allocated!==Number(row.amount_vc))throw new Error('Withdrawal source allocations do not match the request; refund stopped for safety.');
   for(const a of allocations.rows){
    const restored=await client.query('UPDATE wallet_sources SET remaining_vc=remaining_vc+$1 WHERE id=$2 AND player_id=$3 RETURNING id',[a.amount_vc,a.source_id,row.player_id]);
    if(!restored.rowCount)throw new Error('Original wallet source missing; refund stopped for safety.');
   }
   const updated=await client.query('UPDATE players SET balance_vc=balance_vc+$1,updated_at=NOW() WHERE id=$2 RETURNING balance_vc',[row.amount_vc,row.player_id]);
   balanceAfter=Number(updated.rows[0].balance_vc);
   await client.query(`INSERT INTO coin_transactions(player_id,amount_vc,balance_after_vc,transaction_type,created_by_admin_id,idempotency_key) VALUES($1,$2,$3,'virtual_withdrawal_refund',$4,$5)`,[row.player_id,row.amount_vc,balanceAfter,req.session.adminId,`withdrawal-refund:${row.id}`]);
  }
  const status=decision==='approve'?'approved':'rejected';
  await client.query('UPDATE withdrawal_requests SET status=$1,admin_note=$2,reviewed_at=NOW() WHERE id=$3',[status,note||null,row.id]);
  await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,request_id,player_id,amount_vc,details) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,[req.session.adminId,req.session.adminUsername||'Administrator',`withdrawal_${status}`,row.id,row.player_id,row.amount_vc,JSON.stringify({note:note||null,refundedVC:decision==='reject'?Number(row.amount_vc):0})]);
  await client.query('COMMIT');
  sendAdminMail({heading:`Withdrawal ${status}`,subject:`[Twin-Ring] Withdrawal #${row.id} ${status}`,details:{'Request ID':String(row.id),'Player ID':String(row.player_id),'Amount':`${row.amount_vc} VC`,'Status':status,'Bank account holder':row.bank_account_holder||'Not captured','Bank':row.bank_name||'Not captured','Account number':row.bank_account_number?`••••${row.bank_account_number.slice(-4)}`:'Not captured','IFSC':row.bank_ifsc_code||'Not captured','Admin note':note||'None','Refunded VC':decision==='reject'?String(row.amount_vc):'0'}}).catch(e=>console.error('Withdrawal review email failed:',e.message));
  res.json({ok:true,status,balanceVC:balanceAfter,message:decision==='approve'?'Withdrawal approved.':'Withdrawal rejected and the full amount was refunded to the original wallet sources.'});
 }catch(err){await client.query('ROLLBACK').catch(()=>{});console.error('Withdrawal review failed:',err.message);res.status(500).json({error:'Could not review withdrawal. No changes were committed.'});}
 finally{client.release();}
});

router.get('/referral-settings', async (_req,res)=>{
 try {
  const r=await getPool().query("SELECT setting_value FROM app_settings WHERE setting_key='referral_reward_settings'");
  const v=r.rows[0]?.setting_value||{};
  const settings={...DEFAULT_REFERRAL_REWARD_SETTINGS,...v};
  // Older versions stored one shared percentage. New independent defaults apply unless
  // the corresponding recipient/deposit-specific setting has already been saved.
  for(const key of ['refereeFirstPercentage','refereeSecondPercentage','referrerFirstPercentage','referrerSecondPercentage']) settings[key]=Number(settings[key]);
  settings.maxRewardVC=Number(settings.maxRewardVC);
  settings.enabled=settings.enabled===true;
  res.json({settings});
 } catch(err){console.error('Referral settings load failed:',err.message);res.status(500).json({error:'Could not load referral settings.'});}
});
router.put('/referral-settings', async (req,res)=>{
 const enabled=req.body?.enabled===true;
 const value={enabled,
  refereeFirstPercentage:Number(req.body?.refereeFirstPercentage),
  refereeSecondPercentage:Number(req.body?.refereeSecondPercentage),
  referrerFirstPercentage:Number(req.body?.referrerFirstPercentage),
  referrerSecondPercentage:Number(req.body?.referrerSecondPercentage),
  maxRewardVC:Number(req.body?.maxRewardVC)};
 const percentages=[value.refereeFirstPercentage,value.refereeSecondPercentage,value.referrerFirstPercentage,value.referrerSecondPercentage];
 if(percentages.some(p=>!Number.isFinite(p)||p<0.01||p>100)||!Number.isInteger(value.maxRewardVC)||value.maxRewardVC<1||value.maxRewardVC>1000000)
  return res.status(400).json({error:'Enter all four percentages from 0.01 to 100 and a whole-number maximum reward from 1 to 1,000,000 VC.'});
 try { await getPool().query("INSERT INTO app_settings(setting_key,setting_value) VALUES('referral_reward_settings',$1::jsonb) ON CONFLICT(setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,updated_at=NOW()",[JSON.stringify(value)]); await getPool().query("INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,'referral_settings_updated',$3::jsonb)",[req.session.adminId,req.session.adminUsername||'Administrator',JSON.stringify(value)]); res.json({ok:true,settings:value,message:'Referral reward settings saved.'}); }
 catch(err){console.error('Referral settings save failed:',err.message);res.status(500).json({error:'Could not save referral settings.'});}
});
router.get('/referral-rewards', async (_req,res)=>{
 try { const r=await getPool().query(`SELECT rr.id,rr.deposit_number,rr.deposit_amount_vc,rr.percentage,rr.reward_vc,rr.recipient_role,rr.created_at,pr.referral_code,p1.phone_number AS referrer_phone,p2.phone_number AS referred_phone FROM referral_rewards rr JOIN player_referrals pr ON pr.id=rr.referral_id JOIN players p1 ON p1.id=rr.referrer_player_id JOIN players p2 ON p2.id=rr.referred_player_id ORDER BY rr.created_at DESC LIMIT 200`); res.json({rewards:r.rows.map(x=>({...x,id:String(x.id),depositAmountVC:Number(x.deposit_amount_vc),percentage:Number(x.percentage),rewardVC:Number(x.reward_vc),depositNumber:Number(x.deposit_number)}))}); }
 catch(err){console.error('Referral rewards report failed:',err.message);res.status(500).json({error:'Could not load referral rewards.'});}
});

router.get('/referral-tree', async (req,res)=>{
 const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,40):'';
 const status=['registered','qualified','rewarded','rejected','all'].includes(req.query.status)?req.query.status:'all';
 try{const r=await getPool().query(`SELECT pr.id,pr.status,pr.created_at,pr.qualified_at,pr.referral_code,
  a.id AS referrer_id,a.phone_number AS referrer_phone,b.id AS referred_id,b.phone_number AS referred_phone,
  COALESCE((SELECT SUM(reward_vc) FROM referral_rewards rr WHERE rr.referral_id=pr.id),0)::bigint AS reward_vc
  FROM player_referrals pr JOIN players a ON a.id=pr.referrer_player_id JOIN players b ON b.id=pr.referred_player_id
  WHERE ($1='' OR a.phone_number ILIKE '%'||$1||'%' OR b.phone_number ILIKE '%'||$1||'%' OR a.id::text=$1 OR b.id::text=$1)
  AND ($2='all' OR pr.status=$2) ORDER BY pr.created_at DESC LIMIT 500`,[search,status]);
  res.json({referrals:r.rows.map(x=>({...x,id:String(x.id),referrer_id:String(x.referrer_id),referred_id:String(x.referred_id),reward_vc:Number(x.reward_vc)}))});
 }catch(e){console.error('Referral tree failed:',e.message);res.status(500).json({error:'Could not load referral tree.'});}
});
router.get('/daily-reward-campaigns',async(_req,res)=>{try{const r=await getPool().query(`SELECT c.*,a.username AS updated_by, (SELECT COUNT(*) FROM daily_reward_claims cl WHERE cl.campaign_id=c.id)::int AS claims, (SELECT COALESCE(SUM(amount_vc),0) FROM daily_reward_claims cl WHERE cl.campaign_id=c.id)::bigint AS issued_vc FROM daily_reward_campaigns c LEFT JOIN administrators a ON a.id=c.updated_by_admin_id ORDER BY c.created_at DESC`);res.json({campaigns:r.rows.map(x=>({...x,id:String(x.id),amount_vc:Number(x.amount_vc),issued_vc:Number(x.issued_vc)}))});}catch(e){res.status(500).json({error:'Could not load reward campaigns.'});}});
router.post('/daily-reward-campaigns/preview',async(req,res)=>{const amount=Number(req.body?.amountVC);if(!Number.isSafeInteger(amount)||amount<1||amount>1000000)return res.status(400).json({error:'Reward amount must be a whole number from 1 to 1,000,000 VC.'});try{const r=await getPool().query(`SELECT COUNT(*)::int AS eligible_players FROM players WHERE account_status='active'`);res.json({eligiblePlayers:r.rows[0].eligible_players,maximumPotentialLiabilityVC:r.rows[0].eligible_players*amount,estimateOnly:true,note:'Estimate assumes every active player claims once. It does not reserve or issue VC.'});}catch(e){res.status(500).json({error:'Could not estimate campaign.'});}});
router.post('/daily-reward-campaigns',async(req,res)=>{const title=typeof req.body?.title==='string'?req.body.title.trim():'';const description=typeof req.body?.description==='string'?req.body.description.trim():'';const amount=Number(req.body?.amountVC),mult=Number(req.body?.wageringMultiplier??4),timezone=typeof req.body?.timezone==='string'?req.body.timezone:'Asia/Kolkata';const enabled=req.body?.enabled===true;if(!title||title.length>100||description.length>500||!Number.isSafeInteger(amount)||amount<1||amount>1000000||!Number.isInteger(mult)||mult<0||mult>100)return res.status(400).json({error:'Check title, description, whole-number VC amount and wagering multiplier.'});try{new Intl.DateTimeFormat('en',{timeZone:timezone});}catch{return res.status(400).json({error:'Invalid IANA timezone.'});}const client=await getPool().connect();try{await client.query('BEGIN');if(enabled)await client.query('UPDATE daily_reward_campaigns SET enabled=FALSE,updated_at=NOW(),updated_by_admin_id=$1 WHERE enabled=TRUE',[req.session.adminId]);const r=await client.query(`INSERT INTO daily_reward_campaigns(title,description,amount_vc,wagering_multiplier,timezone,enabled,created_by_admin_id,updated_by_admin_id) VALUES($1,$2,$3,$4,$5,$6,$7,$7) RETURNING id`,[title,description,amount,mult,timezone,enabled,req.session.adminId]);await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,'daily_reward_campaign_created',$3::jsonb)`,[req.session.adminId,req.session.adminUsername||'Administrator',JSON.stringify({campaignId:String(r.rows[0].id),title,amountVC:amount,multiplier:mult,timezone,enabled})]);await client.query('COMMIT');res.status(201).json({ok:true,id:String(r.rows[0].id),message:'Daily reward campaign created.'});}catch(e){await client.query('ROLLBACK');console.error('Campaign create failed:',e.message);res.status(500).json({error:'Could not create campaign.'});}finally{client.release();}});
router.patch('/daily-reward-campaigns/:id/toggle',async(req,res)=>{if(!/^\d+$/.test(req.params.id))return res.status(400).json({error:'Invalid campaign.'});const enabled=req.body?.enabled===true;try{const r=await getPool().query(`UPDATE daily_reward_campaigns SET enabled=$1,updated_by_admin_id=$2,updated_at=NOW() WHERE id=$3 RETURNING id`,[enabled,req.session.adminId,req.params.id]);if(!r.rowCount)return res.status(404).json({error:'Campaign not found.'});await getPool().query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,details) VALUES($1,$2,'daily_reward_campaign_toggled',$3::jsonb)`,[req.session.adminId,req.session.adminUsername||'Administrator',JSON.stringify({campaignId:req.params.id,enabled})]);res.json({ok:true,enabled});}catch(e){res.status(500).json({error:'Could not update campaign.'});}});

router.get('/deposits', async (req,res)=>{
 const status=['pending','approved','rejected','all'].includes(req.query.status)?req.query.status:'pending';
 const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,80):'';
 try{
  const r=await getPool().query(`SELECT d.id,d.player_id,p.phone_number,d.amount_vc,d.utr,d.status,d.admin_note,d.created_at,d.reviewed_at,(d.screenshot_data IS NOT NULL) AS has_screenshot
   FROM deposit_requests d JOIN players p ON p.id=d.player_id
   WHERE ($1='all' OR d.status=$1) AND ($2='' OR p.phone_number ILIKE $3 OR d.id::text=$2 OR d.utr ILIKE $3)
   ORDER BY CASE WHEN d.status='pending' THEN 0 ELSE 1 END,d.created_at DESC LIMIT 200`,[status,search,`%${search}%`]);
  res.json({deposits:r.rows.map(x=>({...x,id:String(x.id),playerId:String(x.player_id),amountVC:Number(x.amount_vc),hasScreenshot:x.has_screenshot}))});
 }catch(err){console.error('Admin deposits load failed:',err.message);res.status(500).json({error:'Could not load deposit requests.'});}
});
router.get('/deposits/:id/screenshot', async (req,res)=>{
 if(!/^\d+$/.test(req.params.id))return res.status(400).json({error:'Invalid deposit request.'});
 try{const r=await getPool().query('SELECT screenshot_mime,screenshot_data FROM deposit_requests WHERE id=$1',[req.params.id]);if(!r.rowCount||!r.rows[0].screenshot_data)return res.status(404).json({error:'Screenshot not found.'});res.set('Content-Type',r.rows[0].screenshot_mime);res.set('Cache-Control','no-store');res.send(r.rows[0].screenshot_data);}
 catch(err){console.error('Deposit screenshot read failed:',err.message);res.status(500).json({error:'Could not load screenshot.'});}
});
router.post('/deposits/:id/review', async (req,res)=>{
 const id=req.params.id,decision=req.body?.decision;
 const note=typeof req.body?.note==='string'?req.body.note.trim().slice(0,250):'';
 if(!/^\d+$/.test(id)||!['approve','reject'].includes(decision))return res.status(400).json({error:'Invalid deposit request or decision.'});
 if(decision==='reject'&&!note)return res.status(400).json({error:'A rejection reason is required.'});
 const client=await getPool().connect();
 try{
  await client.query('BEGIN');
  const found=await client.query('SELECT * FROM deposit_requests WHERE id=$1 FOR UPDATE',[id]);
  if(!found.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Deposit request not found.'});}
  const row=found.rows[0];
  if(row.status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'This deposit has already been reviewed.'});}
  let bonus=0,credited=0,balanceAfter=null;
  if(decision==='approve'){
   const player=await client.query('SELECT id,balance_vc FROM players WHERE id=$1 FOR UPDATE',[row.player_id]);
   if(!player.rowCount)throw new Error('Player account missing');
   const prior=await client.query("SELECT COUNT(*)::int AS count FROM deposit_requests WHERE player_id=$1 AND status='approved'",[row.player_id]);
   const approvedCount=prior.rows[0].count;
   bonus=approvedCount===0?Math.floor(Number(row.amount_vc)*0.10):approvedCount===1?Math.floor(Number(row.amount_vc)*0.05):0;
   credited=Number(row.amount_vc)+bonus;
   const updated=await client.query('UPDATE players SET balance_vc=balance_vc+$1,updated_at=NOW() WHERE id=$2 RETURNING balance_vc',[credited,row.player_id]);
   balanceAfter=Number(updated.rows[0].balance_vc);
   // Source accounting: deposit principal has 2x wagering; promotional bonus has 4x.
   await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,reference_type,reference_id)
    VALUES($1,'deposit',$2,$2,$3,'deposit',$4)`,[row.player_id,row.amount_vc,Number(row.amount_vc)*2,row.id]);
   if(bonus>0)await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,reference_type,reference_id)
    VALUES($1,'bonus',$2,$2,$3,'deposit_bonus',$4)`,[row.player_id,bonus,bonus*4,row.id]);
   await client.query(`INSERT INTO coin_transactions(player_id,amount_vc,balance_after_vc,transaction_type,created_by_admin_id,idempotency_key)
    VALUES($1,$2,$3,'deposit_approved',$4,$5)`,[row.player_id,row.amount_vc,balanceAfter-bonus,req.session.adminId,`deposit:${row.id}:principal`]);
   if(bonus>0)await client.query(`INSERT INTO coin_transactions(player_id,amount_vc,balance_after_vc,transaction_type,created_by_admin_id,idempotency_key)
    VALUES($1,$2,$3,'deposit_bonus',$4,$5)`,[row.player_id,bonus,balanceAfter,req.session.adminId,`deposit:${row.id}:bonus`]);
   // Each of the first two approved deposits rewards BOTH people independently.
   // The same percentage and per-person cap are applied separately to each recipient.
   const referral=await client.query(`SELECT pr.id,pr.referrer_player_id,pr.referred_player_id
    FROM player_referrals pr WHERE pr.referred_player_id=$1 FOR UPDATE`,[row.player_id]);
   if(referral.rowCount){
    const depositNumber=approvedCount+1;
    const setting=await client.query("SELECT setting_value FROM app_settings WHERE setting_key='referral_reward_settings'");
    const cfg={...DEFAULT_REFERRAL_REWARD_SETTINGS,...(setting.rows[0]?.setting_value||{})};
    if(cfg.enabled===true && depositNumber<=2){
     const cap=Number(cfg.maxRewardVC);
     if(Number.isInteger(cap)&&cap>0){
      const recipients=[
       {playerId:referral.rows[0].referrer_player_id,role:'referrer'},
       {playerId:referral.rows[0].referred_player_id,role:'referee'}
      ];
      for(const recipient of recipients){
       const percentageKey=recipient.role==='referee'
        ?(depositNumber===1?'refereeFirstPercentage':'refereeSecondPercentage')
        :(depositNumber===1?'referrerFirstPercentage':'referrerSecondPercentage');
       const pct=Number(cfg[percentageKey]);
       if(!Number.isFinite(pct)||pct<=0||pct>100)continue;
       const calculated=Math.floor(Number(row.amount_vc)*pct/100), reward=Math.min(calculated,cap);
       if(reward<=0)continue;
       const inserted=await client.query(`INSERT INTO referral_rewards(
         referral_id,referrer_player_id,referred_player_id,recipient_player_id,recipient_role,
         deposit_request_id,deposit_number,deposit_amount_vc,percentage,reward_vc)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(deposit_request_id,recipient_role) DO NOTHING RETURNING id`,[
         referral.rows[0].id,referral.rows[0].referrer_player_id,referral.rows[0].referred_player_id,
         recipient.playerId,recipient.role,row.id,depositNumber,row.amount_vc,pct,reward
       ]);
       if(!inserted.rowCount)continue;
       const creditedPlayer=await client.query('UPDATE players SET balance_vc=balance_vc+$1,updated_at=NOW() WHERE id=$2 RETURNING balance_vc',[reward,recipient.playerId]);
       if(!creditedPlayer.rowCount)throw new Error(`Referral ${recipient.role} account missing`);
       await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,reference_type,reference_id)
         VALUES($1,'referral',$2,$2,$3,'referral_reward',$4)`,[recipient.playerId,reward,reward*4,inserted.rows[0].id]);
       await client.query(`INSERT INTO coin_transactions(player_id,amount_vc,balance_after_vc,transaction_type,created_by_admin_id,idempotency_key)
         VALUES($1,$2,$3,'referral_reward',$4,$5)`,[recipient.playerId,reward,creditedPlayer.rows[0].balance_vc,req.session.adminId,`referral-reward:${row.id}:${recipient.role}`]);
       await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,request_id,player_id,amount_vc,details)
         VALUES($1,$2,'referral_reward_credited',$3,$4,$5,$6::jsonb)`,[
         req.session.adminId,req.session.adminUsername||'Administrator',row.id,recipient.playerId,reward,
         JSON.stringify({recipientRole:recipient.role,referrerPlayerId:String(referral.rows[0].referrer_player_id),referredPlayerId:String(row.player_id),depositNumber,depositAmountVC:Number(row.amount_vc),percentage:pct,maxRewardVC:cap})
       ]);
      }
      await client.query("UPDATE player_referrals SET status='rewarded',qualified_at=COALESCE(qualified_at,NOW()) WHERE id=$1",[referral.rows[0].id]);
     }
    }
   }
  }
  const status=decision==='approve'?'approved':'rejected';
  await client.query('UPDATE deposit_requests SET status=$1,admin_id=$2,admin_note=$3,reviewed_at=NOW() WHERE id=$4',[status,req.session.adminId,note||null,row.id]);
  await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,request_id,player_id,amount_vc,details)
   VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,[req.session.adminId,req.session.adminUsername||'Administrator',decision==='approve'?'deposit_approved':'deposit_rejected',row.id,row.player_id,row.amount_vc,JSON.stringify({note:note||null,bonusVC:bonus,creditedVC:credited,utr:row.utr})]);
  await client.query('COMMIT');
  res.json({ok:true,status,bonusVC:bonus,creditedVC:credited,balanceVC:balanceAfter,message:decision==='approve'?`Deposit approved. ${credited} VC credited (${bonus} VC bonus).`:'Deposit rejected.'});
 }catch(err){try{await client.query('ROLLBACK')}catch{}console.error('Deposit review failed:',err.message);res.status(500).json({error:'Could not review deposit. No change was confirmed.'});}
 finally{client.release();}
});

// Phase 13: manual agent commission records. These are records only; no wallet is credited.
router.get('/agent-commissions',requireOwner,async(_req,res)=>{try{await ensureAgentSchema();const r=await getPool().query(`SELECT c.id,c.agent_id,c.amount_vc,c.period_from,c.period_to,c.note,c.status,c.created_at,c.reviewed_at,c.paid_at,a.agent_code,a.username,ca.username AS created_by,ra.username AS reviewed_by,pa.username AS paid_by FROM agent_commissions c JOIN agent_accounts a ON a.id=c.agent_id LEFT JOIN administrators ca ON ca.id=c.created_by_admin_id LEFT JOIN administrators ra ON ra.id=c.reviewed_by_admin_id LEFT JOIN administrators pa ON pa.id=c.paid_by_admin_id ORDER BY c.created_at DESC LIMIT 300`);res.json({commissions:r.rows.map(x=>({...x,id:String(x.id),agent_id:String(x.agent_id),amount_vc:Number(x.amount_vc)}))});}catch(e){console.error('Commission list failed:',e.message);res.status(500).json({error:'Could not load commission records.'});}});
router.post('/agent-commissions',requireOwner,async(req,res)=>{const agentId=String(req.body?.agentId||''),amount=Number(req.body?.amountVC),from=req.body?.periodFrom||null,to=req.body?.periodTo||null,note=typeof req.body?.note==='string'?req.body.note.trim():'';if(!/^\d+$/.test(agentId)||!Number.isSafeInteger(amount)||amount<1||amount>1000000000||note.length>250)return res.status(400).json({error:'Choose an agent and enter a valid commission amount (1–1,000,000,000 VC).'});const validDate=v=>v===null||(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z')));if(!validDate(from)||!validDate(to)||(from&&to&&from>to))return res.status(400).json({error:'Enter a valid date range.'});try{await ensureAgentSchema();const a=await getPool().query('SELECT id FROM agent_accounts WHERE id=$1',[agentId]);if(!a.rowCount)return res.status(404).json({error:'Agent not found.'});const r=await getPool().query(`INSERT INTO agent_commissions(agent_id,amount_vc,period_from,period_to,note,created_by_admin_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,agent_id,amount_vc,period_from,period_to,note,status,created_at`,[agentId,amount,from,to,note||null,req.adminRecord.id]);await notifyAgent(agentId,'New commission record',`A manual commission record of ${amount.toLocaleString('en-IN')} VC was created. It is pending review.`,'commission',req.adminRecord.id);await auditStaffAction(req,'agent_commission_created',r.rows[0].id,{agentId,amountVC:amount,periodFrom:from,periodTo:to,note:note||null});res.status(201).json({ok:true,commission:{...r.rows[0],id:String(r.rows[0].id),agent_id:String(r.rows[0].agent_id),amount_vc:Number(r.rows[0].amount_vc)}});}catch(e){console.error('Commission create failed:',e.message);res.status(500).json({error:'Could not create commission record.'});}});
router.post('/agent-commissions/:id/review',requireOwner,async(req,res)=>{const id=req.params.id,decision=req.body?.decision;if(!/^\d+$/.test(id)||!['approve','reject'].includes(decision))return res.status(400).json({error:'Invalid commission decision.'});try{await ensureAgentSchema();const status=decision==='approve'?'approved':'rejected';const r=await getPool().query(`UPDATE agent_commissions SET status=$1,reviewed_by_admin_id=$2,reviewed_at=NOW() WHERE id=$3 AND status='pending' RETURNING id,agent_id,amount_vc,status`,[status,req.adminRecord.id,id]);if(!r.rowCount)return res.status(409).json({error:'Only pending commissions can be approved or rejected.'});await notifyAgent(r.rows[0].agent_id,'Commission '+status,`Your manual commission record (${Number(r.rows[0].amount_vc).toLocaleString('en-IN')} VC) was ${status}.`,'commission',req.adminRecord.id);await auditStaffAction(req,'agent_commission_'+status,id,{agentId:String(r.rows[0].agent_id),amountVC:Number(r.rows[0].amount_vc)});res.json({ok:true,status});}catch(e){console.error('Commission review failed:',e.message);res.status(500).json({error:'Could not update commission status.'});}});
router.post('/agent-commissions/:id/mark-paid',requireOwner,async(req,res)=>{const id=req.params.id;if(!/^\d+$/.test(id))return res.status(400).json({error:'Invalid commission record.'});try{await ensureAgentSchema();const r=await getPool().query(`UPDATE agent_commissions SET status='paid',paid_by_admin_id=$1,paid_at=NOW() WHERE id=$2 AND status='approved' RETURNING id,agent_id,amount_vc`,[req.adminRecord.id,id]);if(!r.rowCount)return res.status(409).json({error:'Only approved commissions can be marked paid.'});await notifyAgent(r.rows[0].agent_id,'Commission marked paid',`Your manual commission record (${Number(r.rows[0].amount_vc).toLocaleString('en-IN')} VC) was marked paid for record-keeping. No wallet was credited.`,'commission',req.adminRecord.id);await auditStaffAction(req,'agent_commission_paid',id,{agentId:String(r.rows[0].agent_id),amountVC:Number(r.rows[0].amount_vc),note:'Payment status recorded manually; no wallet balance changed.'});res.json({ok:true,status:'paid',message:'Marked paid for record-keeping. No wallet balance was changed.'});}catch(e){console.error('Commission payment record failed:',e.message);res.status(500).json({error:'Could not mark commission paid.'});}});

module.exports=router;
