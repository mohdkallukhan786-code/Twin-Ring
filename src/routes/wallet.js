const router = require("express").Router();
const { getPool, ensurePhase3Schema } = require("../services/database");
router.use(async (req,res,next)=>{
  if (!process.env.DATABASE_URL || !getPool()) return res.status(503).json({error:"Wallet service is unavailable until the database is configured."});
  if (!req.session.playerId) return res.status(401).json({error:"Please log in to continue."});
  try { await ensurePhase3Schema(); next(); }
  catch(err) { console.error("Wallet schema error:",err.message); res.status(503).json({error:"Wallet service is not ready. Please try again later."}); }
});
router.get("/history", async (req,res)=>{
  try {
    const result=await getPool().query(`SELECT id, amount_vc, status, player_note, admin_note, created_at, reviewed_at FROM coin_requests WHERE player_id=$1 ORDER BY created_at DESC LIMIT 30`,[req.session.playerId]);
    res.json({requests:result.rows.map(r=>({...r,id:String(r.id),amountVC:Number(r.amount_vc)}))});
  } catch(err) { console.error("Wallet history failed:",err.message); res.status(500).json({error:"Could not load request history."}); }
});
router.post("/requests", async (req,res)=>{
  const amount=Number(req.body && req.body.amountVC);
  const note=typeof (req.body && req.body.note)==="string" ? req.body.note.trim().slice(0,250) : "";
  if (!Number.isSafeInteger(amount) || amount<1 || amount>1000000) return res.status(400).json({error:"Enter an amount from 1 to 1,000,000 virtual coins."});
  const client=await getPool().connect();
  try {
    await client.query("BEGIN");
    // Serialize submissions per player so rapid taps or concurrent requests cannot create duplicate pending requests.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",[`coin-request:${req.session.playerId}`]);
    const pending=await client.query("SELECT id,amount_vc,status,created_at FROM coin_requests WHERE player_id=$1 AND status='pending' ORDER BY created_at DESC LIMIT 1",[req.session.playerId]);
    if(pending.rowCount){await client.query("ROLLBACK");const row=pending.rows[0];return res.status(409).json({error:"You already have a pending virtual-coin request. Wait for the administrator to review it before submitting another.",pendingRequest:{id:String(row.id),amountVC:Number(row.amount_vc),status:row.status,createdAt:row.created_at}});}
    const result=await client.query(`INSERT INTO coin_requests(player_id,amount_vc,player_note) VALUES($1,$2,$3) RETURNING id,amount_vc,status,created_at`,[req.session.playerId,amount,note || null]);
    await client.query("COMMIT");
    const row=result.rows[0];res.status(201).json({ok:true,request:{id:String(row.id),amountVC:Number(row.amount_vc),status:row.status,createdAt:row.created_at}});
  } catch(err) { try{await client.query("ROLLBACK")}catch{} console.error("Coin request creation failed:",err.message); res.status(500).json({error:"Could not submit your request. Please try again."}); }
  finally { client.release(); }
});
module.exports=router;
