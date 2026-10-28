const router = require("express").Router();
const { getDatabaseStatus, getPool } = require("../services/database");

router.get("/", async (_req, res) => {
  const started = Date.now();
  const db = await getDatabaseStatus();
  const databaseLatencyMs = db.connected ? Date.now() - started : null;
  const ok = !db.configured || db.connected;

  // Keep this endpoint safe for public uptime probes: no environment values,
  // SQL errors, credentials, player data, or internal hostnames are returned.
  res.status(ok ? 200 : 503).json({
    ok,
    app: "wingo",
    phase: "system-reliability",
    status: ok ? "operational" : "degraded",
    database: db.configured ? (db.connected ? "connected" : "unavailable") : "not_configured",
    databaseLatencyMs,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
