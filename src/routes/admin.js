const router = require("express").Router();
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const { getPool, ensurePhase3Schema } = require("../services/database");
const adminLimiter=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:"draft-7",legacyHeaders:false,message:{error:"Too many admin attempts. Wait 15 minutes and try again."}});
function safeEqual(a,b){ if(typeof a!=="string"||typeof b!=="string") return false; const aa=Buffer.from(a),bb=Buffer.from(b); return aa.length===bb.length && crypto.timingSafeEqual(aa,bb); }
function requireDb(req,res,next){ if(!process.env.DATABASE_URL||!getPool()) return res.status(503).json({error:"Database is unavailable."}); ensurePhase3Schema().then(next).catch(err=>{console.error("Admin schema error:",err.message);res.status(503).json({error:"Admin service is not ready."});}); }
function requireAdmin(req,res,next){if(!req.session.adminId)return res.status(401).json({error:"Admin login required."});next();}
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
 const hash=await bcrypt.hash(password,12);const created=await client.query("INSERT INTO administrators(username,password_hash) VALUES($1,$2) RETURNING id,username",[username,hash]);await client.query("COMMIT");res.status(201).json({ok:true,message:"Administrator created. Please log in."});
 }catch(err){try{await client.query("ROLLBACK")}catch{} if(err.code==="23505")return res.status(409).json({error:"That username is already in use."});console.error("Admin setup failed:",err.message);res.status(500).json({error:"Could not create administrator."});}finally{client.release();}
});
router.post("/login",adminLimiter,async(req,res)=>{
 const username=typeof(req.body&&req.body.username)==="string"?req.body.username.trim().toLowerCase():"",password=req.body&&req.body.password;
 try{const r=await getPool().query("SELECT id,username,password_hash FROM administrators WHERE username=$1",[username]);const admin=r.rows[0];const valid=admin&&typeof password==="string"?await bcrypt.compare(password,admin.password_hash):false;if(!valid)return res.status(401).json({error:"Username or password is incorrect."});
 req.session.regenerate(err=>{if(err)return res.status(500).json({error:"Could not start admin session."});req.session.adminId=String(admin.id);req.session.adminUsername=admin.username;req.session.save(async saveErr=>{if(saveErr)return res.status(500).json({error:"Could not save admin session."});try{await getPool().query("UPDATE administrators SET last_login_at=NOW() WHERE id=$1",[admin.id]);}catch{}res.json({ok:true,username:admin.username});});});
 }catch(err){console.error("Admin login failed:",err.message);res.status(500).json({error:"Could not sign in."});}
});
router.get("/me",(req,res)=>res.json({authenticated:Boolean(req.session.adminId),username:req.session.adminUsername||null}));
router.post("/logout",requireAdmin,(req,res)=>req.session.destroy(err=>{if(err)return res.status(500).json({error:"Could not log out."});res.clearCookie("wingo.sid",{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax"});res.json({ok:true});}));
router.use(requireAdmin);
router.get("/requests",async(req,res)=>{try{const status=["pending","approved","rejected","all"].includes(req.query.status)?req.query.status:"pending";const r=await getPool().query(`SELECT cr.id,cr.player_id,p.phone_number,cr.amount_vc,cr.status,cr.player_note,cr.admin_note,cr.created_at,cr.reviewed_at FROM coin_requests cr JOIN players p ON p.id=cr.player_id WHERE ($1='all' OR cr.status=$1) ORDER BY CASE WHEN cr.status='pending' THEN 0 ELSE 1 END,cr.created_at DESC LIMIT 200`,[status]);res.json({requests:r.rows.map(x=>({...x,id:String(x.id),playerId:String(x.player_id),amountVC:Number(x.amount_vc)}))});}catch(err){console.error("Admin requests failed:",err.message);res.status(500).json({error:"Could not load requests."});}});
router.post("/requests/:id/review",async(req,res)=>{
 const id=req.params.id,decision=req.body&&req.body.decision,note=typeof(req.body&&req.body.note)==="string"?req.body.note.trim().slice(0,250):null;
 if(!/^\d+$/.test(id)||!["approve","reject"].includes(decision))return res.status(400).json({error:"Invalid request or decision."});
 const client=await getPool().connect();try{await client.query("BEGIN");const found=await client.query("SELECT * FROM coin_requests WHERE id=$1 FOR UPDATE",[id]);if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Request not found."});}const row=found.rows[0];if(row.status!=="pending"){await client.query("ROLLBACK");return res.status(409).json({error:"This request has already been reviewed."});}
 if(decision==="approve") {const updated=await client.query("UPDATE players SET balance_vc=balance_vc+$1,updated_at=NOW() WHERE id=$2 RETURNING balance_vc",[row.amount_vc,row.player_id]);if(!updated.rowCount)throw new Error("Player account missing");await client.query("INSERT INTO coin_transactions(player_id,request_id,amount_vc,balance_after_vc,transaction_type,created_by_admin_id) VALUES($1,$2,$3,$4,'admin_virtual_credit',$5)",[row.player_id,row.id,row.amount_vc,updated.rows[0].balance_vc,req.session.adminId]);}
 const status=decision==="approve"?"approved":"rejected";await client.query("UPDATE coin_requests SET status=$1,admin_id=$2,admin_note=$3,reviewed_at=NOW() WHERE id=$4",[status,req.session.adminId,note,row.id]);await client.query("COMMIT");res.json({ok:true,status,message:decision==="approve"?"Request approved and virtual coins credited.":"Request rejected."});
 }catch(err){try{await client.query("ROLLBACK")}catch{}console.error("Review request failed:",err.message);res.status(500).json({error:"Could not review request. No change was confirmed."});}finally{client.release();}
});
module.exports=router;
