const router = require("express").Router();
const { getPool, ensurePhase3Schema } = require("../services/database");
const { ensureWalletAccountingSchema } = require("../services/wallet-accounting");

let depositSchemaReady;
async function ensureDepositSchema() {
  if (!depositSchemaReady) {
    depositSchemaReady = (async () => {
      const db = getPool();
      await ensurePhase3Schema();
      await ensureWalletAccountingSchema(db);
      await db.query(`
        CREATE TABLE IF NOT EXISTS deposit_requests (
          id BIGSERIAL PRIMARY KEY,
          player_id BIGINT NOT NULL REFERENCES players(id),
          amount_vc BIGINT NOT NULL CHECK (amount_vc BETWEEN 100 AND 100000),
          utr VARCHAR(80) NOT NULL,
          screenshot_mime VARCHAR(20),
          screenshot_data BYTEA,
          status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
          admin_note VARCHAR(250),
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CHECK ((screenshot_mime IS NULL AND screenshot_data IS NULL) OR (screenshot_mime IN ('image/jpeg','image/png') AND screenshot_data IS NOT NULL))
        );
        CREATE INDEX IF NOT EXISTS deposit_requests_player_created_idx ON deposit_requests(player_id,created_at DESC);
        CREATE INDEX IF NOT EXISTS deposit_requests_status_created_idx ON deposit_requests(status,created_at DESC);
        CREATE TABLE IF NOT EXISTS withdrawal_requests (
          id BIGSERIAL PRIMARY KEY,
          player_id BIGINT NOT NULL REFERENCES players(id),
          amount_vc BIGINT NOT NULL CHECK(amount_vc BETWEEN 110 AND 50000),
          status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
          admin_note VARCHAR(250),
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS withdrawal_requests_player_created_idx ON withdrawal_requests(player_id,created_at DESC);
        CREATE INDEX IF NOT EXISTS withdrawal_requests_status_created_idx ON withdrawal_requests(status,created_at DESC);
        CREATE TABLE IF NOT EXISTS withdrawal_source_allocations (
          id BIGSERIAL PRIMARY KEY,
          withdrawal_id BIGINT NOT NULL REFERENCES withdrawal_requests(id) ON DELETE CASCADE,
          source_id BIGINT NOT NULL REFERENCES wallet_sources(id),
          amount_vc BIGINT NOT NULL CHECK(amount_vc > 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(withdrawal_id,source_id)
        );

        INSERT INTO app_settings(setting_key,setting_value) VALUES
          ('deposit_instructions', to_jsonb('Please follow the deposit instructions provided by the administrator. Enter the UTR/reference number after completing your payment. Deposits are manually verified; coins are credited only after approval.'::text))
          ON CONFLICT(setting_key) DO NOTHING;
      `);
    })().catch(err => { depositSchemaReady = null; throw err; });
  }
  await depositSchemaReady;
}

router.use(async (req,res,next)=>{
  if (!process.env.DATABASE_URL || !getPool()) return res.status(503).json({error:"Wallet service is unavailable until the database is configured."});
  if (!req.session.playerId) return res.status(401).json({error:"Please log in to continue."});
  try { await ensureDepositSchema(); next(); }
  catch(err) { console.error("Wallet schema error:",err.message); res.status(503).json({error:"Wallet service is not ready. Please try again later."}); }
});

// Player ledger: one row per recorded virtual-coin balance change.
router.get("/transactions", async (req,res)=>{
  const rawLimit=Number(req.query.limit||50);
  const limit=Number.isInteger(rawLimit)?Math.max(1,Math.min(rawLimit,100)):50;
  try{
    const result=await getPool().query(`SELECT id,request_id,amount_vc,balance_after_vc,transaction_type,created_at
      FROM coin_transactions WHERE player_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2`,[req.session.playerId,limit]);
    res.set("Cache-Control","no-store").json({transactions:result.rows.map(row=>({
      id:String(row.id),requestId:row.request_id===null?null:String(row.request_id),
      amountVC:Number(row.amount_vc),balanceAfterVC:Number(row.balance_after_vc),
      type:row.transaction_type,createdAt:row.created_at
    }))});
  }catch(err){console.error("Player transaction history failed:",err.message);res.status(500).json({error:"Could not load transaction history."});}
});

router.get("/deposit-info", async (_req,res)=>{
  try {
    const result=await getPool().query("SELECT setting_value FROM app_settings WHERE setting_key='deposit_instructions'");
    const value=result.rows[0]?.setting_value;
    res.json({instructions:typeof value==='string'?value:(value?.toString?.() || "Please follow the deposit instructions provided by the administrator. Deposits are manually verified.")});
  } catch(err) { console.error("Deposit instructions load failed:",err.message); res.status(500).json({error:"Could not load deposit instructions."}); }
});

router.get("/payment-methods", async (_req,res)=>{
  try{const r=await getPool().query('SELECT id,label,image_mime FROM payment_methods WHERE is_active=TRUE ORDER BY created_at DESC LIMIT 10');res.set('Cache-Control','no-store').json({methods:r.rows.map(x=>({...x,id:String(x.id),imageUrl:'/api/wallet/payment-methods/'+String(x.id)+'/image'}))});}
  catch(err){console.error('Active payment methods failed:',err.message);res.status(500).json({error:'Could not load payment methods.'});}
});
router.get("/payment-methods/:id/image", async (req,res)=>{
  if(!/^\d+$/.test(req.params.id))return res.status(400).end();
  try{const r=await getPool().query('SELECT image_mime,image_data FROM payment_methods WHERE id=$1 AND is_active=TRUE',[req.params.id]);if(!r.rowCount)return res.status(404).end();res.set({'Content-Type':r.rows[0].image_mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).send(r.rows[0].image_data);}
  catch(err){res.status(500).end();}
});

router.get("/history", async (req,res)=>{
  try {
    const result=await getPool().query(`SELECT id,amount_vc,utr,status,admin_note,created_at,reviewed_at,
      (screenshot_data IS NOT NULL) AS has_screenshot FROM deposit_requests WHERE player_id=$1 ORDER BY created_at DESC LIMIT 30`,[req.session.playerId]);
    res.json({requests:result.rows.map(r=>({...r,id:String(r.id),amountVC:Number(r.amount_vc),hasScreenshot:r.has_screenshot}))});
  } catch(err) { console.error("Deposit history failed:",err.message); res.status(500).json({error:"Could not load deposit history."}); }
});

router.post("/deposits", async (req,res)=>{
  const amount=Number(req.body?.amountVC);
  const utr=typeof req.body?.utr==='string'?req.body.utr.trim():'';
  const screenshot=typeof req.body?.screenshot==='string'?req.body.screenshot:'';
  if(!Number.isSafeInteger(amount)||amount<100||amount>100000) return res.status(400).json({error:"Deposit amount must be between 100 and 100,000 VC."});
  if(utr.length<6||utr.length>80||!/^[a-zA-Z0-9\-\/ ]+$/.test(utr)) return res.status(400).json({error:"Enter a valid UTR/reference number (6–80 letters or numbers)."});
  let mime=null,bytes=null;
  if(screenshot){
    const match=screenshot.match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
    if(!match) return res.status(400).json({error:"Screenshot must be a JPG or PNG image."});
    mime=match[1]; bytes=Buffer.from(match[2],'base64');
    if(bytes.length>2*1024*1024) return res.status(400).json({error:"Screenshot must be 2 MB or smaller."});
    const jpeg=bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
    const png=bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if((mime==='image/jpeg'&&!jpeg)||(mime==='image/png'&&!png)) return res.status(400).json({error:"The uploaded file does not match its JPG/PNG image type."});
  }
  try {
    const duplicate=await getPool().query('SELECT id FROM deposit_requests WHERE lower(trim(utr))=lower(trim($1)) LIMIT 1',[utr]);
    if(duplicate.rowCount)return res.status(409).json({error:'This UTR/reference number has already been submitted. Check your deposit history.'});
    const result=await getPool().query(`INSERT INTO deposit_requests(player_id,amount_vc,utr,screenshot_mime,screenshot_data)
      VALUES($1,$2,$3,$4,$5) RETURNING id,amount_vc,utr,status,created_at`,[req.session.playerId,amount,utr,mime,bytes]);
    const row=result.rows[0];
    res.status(201).json({ok:true,request:{id:String(row.id),amountVC:Number(row.amount_vc),utr:row.utr,status:row.status,createdAt:row.created_at}});
  } catch(err) { console.error("Deposit submission failed:",err.message); res.status(500).json({error:"Could not submit your deposit request. Please try again."}); }
});


// Withdrawal is an internal virtual-coin request only. No cash, bank details,
// payment processing, or external transfer is involved.
router.get("/withdrawal-summary", async (req,res)=>{
  try {
    const db=getPool();
    const r=await db.query(`SELECT source_type,
      COALESCE(SUM(remaining_vc),0)::bigint AS balance_vc,
      COALESCE(SUM(CASE WHEN wagering_completed_vc >= wagering_required_vc THEN remaining_vc ELSE 0 END),0)::bigint AS eligible_vc,
      COALESCE(SUM(CASE WHEN wagering_completed_vc < wagering_required_vc THEN remaining_vc ELSE 0 END),0)::bigint AS pending_vc,
      COALESCE(SUM(GREATEST(wagering_required_vc-wagering_completed_vc,0)),0)::bigint AS wagering_remaining_vc
      FROM wallet_sources WHERE player_id=$1 GROUP BY source_type`,[req.session.playerId]);
    const summary={balanceVC:0,eligibleVC:0,pendingVC:0,wageringRemainingVC:0,bySource:{}};
    for(const row of r.rows){
      const item={balanceVC:Number(row.balance_vc),eligibleVC:Number(row.eligible_vc),pendingVC:Number(row.pending_vc),wageringRemainingVC:Number(row.wagering_remaining_vc)};
      summary.bySource[row.source_type]=item;
      summary.balanceVC+=item.balanceVC;summary.eligibleVC+=item.eligibleVC;
      summary.pendingVC+=item.pendingVC;summary.wageringRemainingVC+=item.wageringRemainingVC;
    }
    summary.withdrawableVC=summary.eligibleVC;
    summary.playingBalanceVC=summary.bySource.deposit?.pendingVC||0;
    summary.lockedBonusVC=(summary.bySource.admin?.pendingVC||0)+(summary.bySource.bonus?.pendingVC||0)+(summary.bySource.reward?.pendingVC||0)+(summary.bySource.referral?.pendingVC||0);
    res.json({summary});
  } catch(err){console.error("Withdrawal summary failed:",err.message);res.status(500).json({error:"Could not calculate withdrawal eligibility."});}
});

router.get("/withdrawals", async (req,res)=>{
  try{
    const r=await getPool().query(`SELECT id,amount_vc,status,admin_note,created_at,reviewed_at
      FROM withdrawal_requests WHERE player_id=$1 ORDER BY created_at DESC LIMIT 50`,[req.session.playerId]);
    res.json({requests:r.rows.map(x=>({id:String(x.id),amountVC:Number(x.amount_vc),status:x.status,adminNote:x.admin_note,createdAt:x.created_at,reviewedAt:x.reviewed_at}))});
  }catch(err){console.error("Withdrawal history failed:",err.message);res.status(500).json({error:"Could not load withdrawal history."});}
});

router.post("/withdrawals", async (req,res)=>{
  const amount=Number(req.body?.amountVC);
  if(!Number.isSafeInteger(amount)||amount<110||amount>50000)
    return res.status(400).json({error:"Withdrawal amount must be between 110 and 50,000 VC."});
  const db=getPool();const client=await db.connect();
  try{
    await client.query("BEGIN");
    const player=await client.query("SELECT balance_vc FROM players WHERE id=$1 FOR UPDATE",[req.session.playerId]);
    if(!player.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Player account was not found."});}
    const eligible=await client.query(`SELECT id,remaining_vc FROM wallet_sources
      WHERE player_id=$1 AND remaining_vc>0 AND wagering_completed_vc>=wagering_required_vc
      ORDER BY created_at,id FOR UPDATE`,[req.session.playerId]);
    const available=eligible.rows.reduce((n,x)=>n+Number(x.remaining_vc),0);
    if(amount>available){await client.query("ROLLBACK");return res.status(400).json({error:`Only ${available.toLocaleString("en-IN")} VC is currently eligible.`});}
    const balance=Number(player.rows[0].balance_vc);
    if(amount>balance){await client.query("ROLLBACK");return res.status(400).json({error:"Insufficient wallet balance."});}
    const created=await client.query(`INSERT INTO withdrawal_requests(player_id,amount_vc)
      VALUES($1,$2) RETURNING id,amount_vc,status,created_at`,[req.session.playerId,amount]);
    const request=created.rows[0];let left=amount;
    for(const lot of eligible.rows){
      if(!left)break;
      const take=Math.min(left,Number(lot.remaining_vc));
      if(!take)continue;
      await client.query("UPDATE wallet_sources SET remaining_vc=remaining_vc-$1 WHERE id=$2",[take,lot.id]);
      await client.query("INSERT INTO withdrawal_source_allocations(withdrawal_id,source_id,amount_vc) VALUES($1,$2,$3)",[request.id,lot.id,take]);
      left-=take;
    }
    await client.query("UPDATE players SET balance_vc=balance_vc-$1,updated_at=NOW() WHERE id=$2",[amount,req.session.playerId]);
    await client.query(`INSERT INTO coin_transactions(player_id,amount_vc,balance_after_vc,transaction_type,idempotency_key)
      VALUES($1,$2,$3,'virtual_withdrawal_request',$4)`,[req.session.playerId,-amount,balance-amount,`withdrawal-request:${request.id}`]);
    await client.query("COMMIT");
    res.status(201).json({ok:true,request:{id:String(request.id),amountVC:Number(request.amount_vc),status:request.status,createdAt:request.created_at},balanceVC:balance-amount});
  }catch(err){await client.query("ROLLBACK").catch(()=>{});console.error("Withdrawal request failed:",err.message);res.status(500).json({error:"Could not submit withdrawal request. Please try again."});}
  finally{client.release();}
});

module.exports=router;
