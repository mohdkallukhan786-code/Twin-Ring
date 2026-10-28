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

router.get("/transactions", async (req,res)=>{
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit,10) || 50));
  try {
    const result = await getPool().query(
      `SELECT id, amount_vc, balance_after_vc, transaction_type, request_id, created_at
       FROM coin_transactions
       WHERE player_id=$1
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [req.session.playerId, limit]
    );
    res.json({transactions: result.rows.map(r=>({
      id:String(r.id),
      amountVC:Number(r.amount_vc),
      balanceAfterVC:Number(r.balance_after_vc),
      type:r.transaction_type,
      requestId:r.request_id === null ? null : String(r.request_id),
      createdAt:r.created_at
    }))});
  } catch(err) {
    console.error("Player transaction history failed:",err.message);
    res.status(500).json({error:"Could not load transaction history."});
  }
});

router.post("/requests", async (req,res)=>{
  const amount=Number(req.body && req.body.amountVC);
  const note=typeof (req.body && req.body.note)==="string" ? req.body.note.trim().slice(0,250) : "";
  if (!Number.isSafeInteger(amount) || amount<1 || amount>1000000) return res.status(400).json({error:"Enter an amount from 1 to 1,000,000 virtual coins."});
  try {
    const result=await getPool().query(`INSERT INTO coin_requests(player_id,amount_vc,player_note) VALUES($1,$2,$3) RETURNING id,amount_vc,status,created_at`,[req.session.playerId,amount,note || null]);
    res.status(201).json({ok:true,request:{id:String(result.rows[0].id),amountVC:Number(result.rows[0].amount_vc),status:result.rows[0].status,createdAt:result.rows[0].created_at}});
  } catch(err) { console.error("Coin request creation failed:",err.message); res.status(500).json({error:"Could not submit your request. Please try again."}); }
});
module.exports=router;
