const router = require("express").Router();
const { getPool, ensurePhase3Schema } = require("../services/database");
const { ensureWalletAccountingSchema } = require("../services/wallet-accounting");
const { ensureWithdrawalSchema } = require("../services/withdrawal-schema");
const { sendAdminMail } = require("../services/mailer");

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
      await ensureWithdrawalSchema(db);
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
    const result=await getPool().query(`INSERT INTO deposit_requests(player_id,amount_vc,utr,screenshot_mime,screenshot_data)
      VALUES($1,$2,$3,$4,$5) RETURNING id,amount_vc,utr,status,created_at`,[req.session.playerId,amount,utr,mime,bytes]);
    const row=result.rows[0];
    res.status(201).json({ok:true,request:{id:String(row.id),amountVC:Number(row.amount_vc),utr:row.utr,status:row.status,createdAt:row.created_at}});
  } catch(err) { console.error("Deposit submission failed:",err.message); res.status(500).json({error:"Could not submit your deposit request. Please try again."}); }
});


// Player bank details are used only to identify the destination for a manually handled request.
router.get("/bank-account", async (req,res)=>{
  try{const r=await getPool().query("SELECT id,account_holder,bank_name,account_number,ifsc_code,account_type,updated_at FROM player_bank_accounts WHERE player_id=$1",[req.session.playerId]);
    const a=r.rows[0];res.json({bankAccount:a?{id:String(a.id),accountHolder:a.account_holder,bankName:a.bank_name,maskedAccountNumber:"•".repeat(Math.max(0,a.account_number.length-4))+a.account_number.slice(-4),ifscCode:a.ifsc_code,accountType:a.account_type,updatedAt:a.updated_at}:null});
  }catch(err){console.error("Bank account load failed:",err.message);res.status(500).json({error:"Could not load bank details."});}
});
router.put("/bank-account", async (req,res)=>{
  const accountHolder=typeof req.body?.accountHolder==='string'?req.body.accountHolder.trim():'';
  const bankName=typeof req.body?.bankName==='string'?req.body.bankName.trim():'';
  const accountNumber=typeof req.body?.accountNumber==='string'?req.body.accountNumber.replace(/\s+/g,''):'';
  const confirm=typeof req.body?.confirmAccountNumber==='string'?req.body.confirmAccountNumber.replace(/\s+/g,''):'';
  const ifscCode=typeof req.body?.ifscCode==='string'?req.body.ifscCode.trim().toUpperCase():'';
  const accountType=req.body?.accountType==='current'?'current':'savings';
  if(accountHolder.length<2||accountHolder.length>120||!/[A-Za-z]/.test(accountHolder))return res.status(400).json({error:"Enter a valid account holder name."});
  if(bankName.length<2||bankName.length>120)return res.status(400).json({error:"Enter a valid bank name."});
  if(!/^[0-9]{6,34}$/.test(accountNumber))return res.status(400).json({error:"Account number must contain 6–34 digits."});
  if(accountNumber!==confirm)return res.status(400).json({error:"Account numbers do not match."});
  if(!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode))return res.status(400).json({error:"Enter a valid 11-character IFSC code."});
  try{
    const pending=await getPool().query("SELECT 1 FROM withdrawal_requests WHERE player_id=$1 AND status='pending' LIMIT 1",[req.session.playerId]);
    if(pending.rowCount)return res.status(409).json({error:"Bank details cannot be changed while a withdrawal request is pending."});
    const r=await getPool().query(`INSERT INTO player_bank_accounts(player_id,account_holder,bank_name,account_number,ifsc_code,account_type) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(player_id) DO UPDATE SET account_holder=EXCLUDED.account_holder,bank_name=EXCLUDED.bank_name,account_number=EXCLUDED.account_number,ifsc_code=EXCLUDED.ifsc_code,account_type=EXCLUDED.account_type,updated_at=NOW() RETURNING id,account_number,ifsc_code,account_holder,bank_name,account_type`,[req.session.playerId,accountHolder,bankName,accountNumber,ifscCode,accountType]);
    const a=r.rows[0];res.json({ok:true,bankAccount:{id:String(a.id),accountHolder:a.account_holder,bankName:a.bank_name,maskedAccountNumber:"•".repeat(Math.max(0,a.account_number.length-4))+a.account_number.slice(-4),ifscCode:a.ifsc_code,accountType:a.account_type}});
  }catch(err){console.error("Bank account save failed:",err.message);res.status(500).json({error:"Could not save bank details."});}
});

// Withdrawal requests reserve eligible virtual coins; any payout is handled separately by the administrator.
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
    const r=await getPool().query(`SELECT id,amount_vc,status,admin_note,created_at,reviewed_at,bank_account_holder,bank_name,bank_account_number,bank_ifsc_code,bank_account_type
      FROM withdrawal_requests WHERE player_id=$1 ORDER BY created_at DESC LIMIT 50`,[req.session.playerId]);
    res.json({requests:r.rows.map(x=>({id:String(x.id),amountVC:Number(x.amount_vc),status:x.status,adminNote:x.admin_note,createdAt:x.created_at,reviewedAt:x.reviewed_at,bankAccount:x.bank_account_number?{accountHolder:x.bank_account_holder,bankName:x.bank_name,maskedAccountNumber:"•".repeat(Math.max(0,x.bank_account_number.length-4))+x.bank_account_number.slice(-4),ifscCode:x.bank_ifsc_code}:null}))});
  }catch(err){console.error("Withdrawal history failed:",err.message);res.status(500).json({error:"Could not load withdrawal history."});}
});

router.post("/withdrawals", async (req,res)=>{
  const amount=Number(req.body?.amountVC);
  if(!Number.isSafeInteger(amount)||amount<110||amount>50000)
    return res.status(400).json({error:"Withdrawal amount must be between 110 and 50,000 VC."});
  const db=getPool();const client=await db.connect();
  try{
    await client.query("BEGIN");
    const player=await client.query("SELECT balance_vc,phone_number FROM players WHERE id=$1 FOR UPDATE",[req.session.playerId]);
    if(!player.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Player account was not found."});}
    const eligible=await client.query(`SELECT id,remaining_vc FROM wallet_sources
      WHERE player_id=$1 AND remaining_vc>0 AND wagering_completed_vc>=wagering_required_vc
      ORDER BY created_at,id FOR UPDATE`,[req.session.playerId]);
    const available=eligible.rows.reduce((n,x)=>n+Number(x.remaining_vc),0);
    if(amount>available){await client.query("ROLLBACK");return res.status(400).json({error:`Only ${available.toLocaleString("en-IN")} VC is currently eligible.`});}
    const bank=await client.query("SELECT * FROM player_bank_accounts WHERE player_id=$1 FOR UPDATE",[req.session.playerId]);
    if(!bank.rowCount){await client.query("ROLLBACK");return res.status(400).json({error:"Add your bank account details before submitting a withdrawal request."});}
    const bankDetails=bank.rows[0];
    const balance=Number(player.rows[0].balance_vc);
    if(amount>balance){await client.query("ROLLBACK");return res.status(400).json({error:"Insufficient wallet balance."});}
    const created=await client.query(`INSERT INTO withdrawal_requests(player_id,amount_vc,bank_account_id,bank_account_holder,bank_name,bank_account_number,bank_ifsc_code,bank_account_type)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,amount_vc,status,created_at`,[req.session.playerId,amount,bankDetails.id,bankDetails.account_holder,bankDetails.bank_name,bankDetails.account_number,bankDetails.ifsc_code,bankDetails.account_type]);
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
    sendAdminMail({heading:"New VC withdrawal request",subject:`[Twin-Ring] Withdrawal request #${request.id} · ${amount} VC`,details:{"Request ID":String(request.id),"Player phone":player.rows[0].phone_number||"Unknown","Amount":`${amount} VC`,"Account holder":bankDetails.account_holder,"Bank":bankDetails.bank_name,"Account number":`••••${bankDetails.account_number.slice(-4)}`,"IFSC":bankDetails.ifsc_code,"Status":"Pending admin review"}}).catch(e=>console.error("Withdrawal email notification failed:",e.message));
    res.status(201).json({ok:true,request:{id:String(request.id),amountVC:Number(request.amount_vc),status:request.status,createdAt:request.created_at},balanceVC:balance-amount});
  }catch(err){await client.query("ROLLBACK").catch(()=>{});console.error("Withdrawal request failed:",err.message);res.status(500).json({error:"Could not submit withdrawal request. Please try again."});}
  finally{client.release();}
});

module.exports=router;
