const { Pool } = require("pg");
let pool;
let authSchemaPromise;

function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
      max: 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 5000
    });
    pool.on("error", err => console.error("Unexpected PostgreSQL pool error:", err.message));
  }
  return pool;
}

async function ensureAuthSchema() {
  const db = getPool();
  if (!db) throw new Error("DATABASE_URL is not configured");
  if (!authSchemaPromise) {
    authSchemaPromise = db.query(`
      CREATE TABLE IF NOT EXISTS app_settings (
        setting_key VARCHAR(100) PRIMARY KEY,
        setting_value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS players (
        id BIGSERIAL PRIMARY KEY,
        phone_number VARCHAR(20) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        balance_vc BIGINT NOT NULL DEFAULT 0 CHECK (balance_vc >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      INSERT INTO app_settings(setting_key, setting_value)
        VALUES ('starting_balance_vc', to_jsonb(10000))
        ON CONFLICT (setting_key) DO NOTHING;
    `).catch(err => {
      authSchemaPromise = null;
      throw err;
    });
  }
  await authSchemaPromise;
}

async function getDatabaseStatus() {
  const db = getPool();
  if (!db) return { configured: false, connected: false };
  try {
    await db.query("SELECT 1");
    return { configured: true, connected: true };
  } catch {
    return { configured: true, connected: false };
  }
}

module.exports = { getPool, getDatabaseStatus, ensureAuthSchema };
