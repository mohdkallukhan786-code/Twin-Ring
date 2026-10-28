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

let phase3SchemaPromise;
async function ensurePhase3Schema() {
  const db = getPool();
  if (!db) throw new Error("DATABASE_URL is not configured");
  if (!phase3SchemaPromise) {
    phase3SchemaPromise = (async () => {
      await ensureAuthSchema();
      await db.query(`
        CREATE TABLE IF NOT EXISTS administrators (
          id BIGSERIAL PRIMARY KEY,
          username VARCHAR(40) UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_login_at TIMESTAMPTZ
        );
        CREATE TABLE IF NOT EXISTS coin_requests (
          id BIGSERIAL PRIMARY KEY,
          player_id BIGINT NOT NULL REFERENCES players(id),
          amount_vc BIGINT NOT NULL CHECK (amount_vc BETWEEN 1 AND 1000000),
          status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
          player_note VARCHAR(250),
          admin_id BIGINT REFERENCES administrators(id),
          admin_note VARCHAR(250),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          reviewed_at TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS coin_requests_status_created_idx ON coin_requests(status, created_at DESC);
        CREATE INDEX IF NOT EXISTS coin_requests_player_created_idx ON coin_requests(player_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS coin_transactions (
          id BIGSERIAL PRIMARY KEY,
          player_id BIGINT NOT NULL REFERENCES players(id),
          request_id BIGINT REFERENCES coin_requests(id),
          amount_vc BIGINT NOT NULL,
          balance_after_vc BIGINT NOT NULL CHECK (balance_after_vc >= 0),
          transaction_type VARCHAR(40) NOT NULL,
          created_by_admin_id BIGINT REFERENCES administrators(id),
          idempotency_key VARCHAR(160),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS admin_audit_log (
          id BIGSERIAL PRIMARY KEY,
          admin_id BIGINT REFERENCES administrators(id),
          admin_username VARCHAR(40) NOT NULL,
          action VARCHAR(40) NOT NULL,
          request_id BIGINT,
          player_id BIGINT,
          amount_vc BIGINT,
          details JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS admin_audit_log_created_idx ON admin_audit_log(created_at DESC);
        ALTER TABLE coin_transactions ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160);
        CREATE UNIQUE INDEX IF NOT EXISTS coin_transactions_idempotency_key_uq
          ON coin_transactions(idempotency_key) WHERE idempotency_key IS NOT NULL;
      `);
    })().catch(err => { phase3SchemaPromise = null; throw err; });
  }
  await phase3SchemaPromise;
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

module.exports = { getPool, getDatabaseStatus, ensureAuthSchema, ensurePhase3Schema };
