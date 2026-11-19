require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const path = require("path");
const crypto = require("crypto");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { getPool, ensureAuthSchema, ensurePhase3Schema, ensureReferralSchema } = require("./src/services/database");
const { apiLimiter } = require("./src/middleware/rate-limit");
const { originGuard } = require("./src/middleware/origin-guard");
const healthRoutes = require("./src/routes/health");
const authRoutes = require("./src/routes/auth");
const walletRoutes = require("./src/routes/wallet");
const adminRoutes = require("./src/routes/admin");
const communicationsRoutes = require("./src/routes/communications");
const gameRoutes = require("./src/routes/game");
const referralRoutes = require("./src/routes/referrals");
const agentRoutes = require("./src/routes/agents");
const adminInsightsRoutes = require("./src/routes/admin-insights");
const gameOperationsRoutes = require("./src/routes/game-operations");
const systemRoutes = require("./src/routes/system");
const maintenanceMode = require("./src/middleware/maintenance-mode");
const { startGameEngine } = require("./src/services/game-engine");
const { notFound, errorHandler } = require("./src/middleware/errors");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: { directives: {
    defaultSrc:["'self'"],
    // Allow only the exact reviewed inline script/style blocks shipped in public HTML.
    scriptSrc:["'self'", "'sha256-BVtHaew1LPxr2G4J75TYpocQPVp7cFpra0FNytgtv60='", "'sha256-pbwQBmnMDUGXZNYdj3CfDF0b4qtQujocUfCoIAWxOpA='", "'sha256-vUkaQpbpHO7bKVVR3UB8HpPvv9nlErzJPfAseqDitYY='", "'sha256-cx1zi9rdpRLD7OskzgRlu326auGIceIvpK1pKE24AiY='", "'sha256-0tJNVv1Uuknbsazp8OZsSicWNxzm45liQHWajZ8MSvU='", "'sha256-7HwA1B9A5tjYcQ/NAdZt7ZfdSZOKW1eLATFfeHDN6vI='"] ,
    scriptSrcAttr:["'none'"],
    styleSrc:["'self'", "'sha256-/iYqEEZBY/yEQn5ngh+dsJj0K/it1cnHWL+2ypJSnA4='", "'sha256-5d3dX61ZDlVnC+JgpF51GptfelIhhrEFkHF6wCSr/CM='", "'sha256-ussq8NQRhx6edCr8w6s2jNZnx35kF6L9PGtI+30qNlw='", "'sha256-7cOqF6amcVTh295lDyzcT1vSbNTJCpJyuNWUZX+FmHk='"] ,
    // Existing presentational style attributes are retained temporarily; migrate them to CSS classes separately.
    styleSrcAttr:["'unsafe-inline'"],
    imgSrc:["'self'","data:"], connectSrc:["'self'"], fontSrc:["'self'"],
    objectSrc:["'none'"], baseUri:["'self'"], frameAncestors:["'none'"]
  }}
}));
app.use(express.json({limit:"4mb"}));
app.use("/api", (req,res,next)=>{ res.set("Cache-Control","no-store"); next(); });
app.use("/api", originGuard, apiLimiter);

const pool = getPool();
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(48).toString("hex");
if (!process.env.SESSION_SECRET) {
  console.warn("SESSION_SECRET is not configured. Sessions will reset whenever this process restarts; set a strong secret in Render Environment.");
}
app.use(session({
  name: "wingo.sid",
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  store: pool ? new PgSession({
    pool,
    tableName: "user_sessions",
    createTableIfMissing: true,
    pruneSessionInterval: 15 * 60
  }) : undefined,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

app.use(async (req, res, next) => {
  if (!req.session?.playerId || !req.path.startsWith('/api/')) return next();
  try {
    await ensureAuthSchema();
    const result = await getPool().query('SELECT account_status FROM players WHERE id=$1', [req.session.playerId]);
    if (!result.rowCount || result.rows[0].account_status !== 'active') {
      return req.session.destroy(() => {
        res.clearCookie('wingo.sid', { httpOnly:true, secure:process.env.NODE_ENV==='production', sameSite:'lax' });
        res.status(403).json({ error: 'This player account is blocked or unavailable. Contact support.' });
      });
    }
    next();
  } catch (err) {
    console.error('Player account status check failed:', err.message);
    res.status(503).json({ error: 'Could not verify your account status. Please try again.' });
  }
});

app.use(maintenanceMode);
app.use("/api/system", systemRoutes);
app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/communications", communicationsRoutes);
app.use("/api/game", gameRoutes);
app.use("/api/referrals", referralRoutes);
app.use("/api/agent", agentRoutes);
app.use("/api/admin-insights", adminInsightsRoutes);
app.use("/api/admin/game-ops", gameOperationsRoutes);
app.get("/home.html",(req,res)=>res.redirect(301,"/"));
app.get("/agent",(req,res)=>res.sendFile(path.join(__dirname,"public","agent.html")));
app.get("/play",(req,res)=>res.sendFile(path.join(__dirname,"public","play.html")));
// Explicit wallet routes avoid the /wallet directory shadowing wallet.html.
app.get("/wallet",(req,res)=>res.sendFile(path.join(__dirname,"public","wallet.html")));
app.get("/referrals",(req,res)=>res.sendFile(path.join(__dirname,"public","referrals.html")));
app.get("/wallet/deposit",(req,res)=>res.sendFile(path.join(__dirname,"public","wallet","deposit.html")));
app.get("/wallet/withdrawal",(req,res)=>res.sendFile(path.join(__dirname,"public","wallet","withdrawal.html")));
app.use(express.static(path.join(__dirname,"public"),{extensions:["html"]}));
app.use(notFound);
app.use(errorHandler);

const port = Number(process.env.PORT)||3000;
app.listen(port,"0.0.0.0",async()=>{
  console.log(`WinGo app listening on port ${port}`);
  if (process.env.DATABASE_URL) {
    try {
      await ensureAuthSchema();
      console.log("Authentication database schema ready.");
      await ensurePhase3Schema();
      await ensureReferralSchema();
      console.log("Wallet, admin and referral database schema ready.");
      startGameEngine();
    } catch (err) {
      console.error("Authentication schema initialization failed:", err.message);
    }
  } else {
    console.warn("DATABASE_URL is not configured; registration/login are disabled until PostgreSQL is connected.");
  }
});
