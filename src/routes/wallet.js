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

module.exports=router;
