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
      ALTER TABLE players ADD COLUMN IF NOT EXISTS account_status VARCHAR(12) NOT NULL DEFAULT 'active';
      ALTER TABLE players ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ;
      ALTER TABLE players ADD COLUMN IF NOT EXISTS status_updated_by_admin_id BIGINT;
      UPDATE players SET account_status='active' WHERE account_status IS NULL;
      CREATE INDEX IF NOT EXISTS players_account_status_created_idx ON players(account_status,created_at DESC);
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


let referralSchemaPromise;
async function ensureReferralSchema() {
  const db = getPool();
  if (!db) throw new Error("DATABASE_URL is not configured");
  if (!referralSchemaPromise) {
    referralSchemaPromise = (async () => {
      await ensurePhase3Schema();
      await db.query(`
        ALTER TABLE players ADD COLUMN IF NOT EXISTS referral_code VARCHAR(12);
        ALTER TABLE players ADD COLUMN IF NOT EXISTS referred_by_player_id BIGINT REFERENCES players(id);
        CREATE UNIQUE INDEX IF NOT EXISTS players_referral_code_uq ON players(referral_code) WHERE referral_code IS NOT NULL;
        CREATE TABLE IF NOT EXISTS player_referrals (
          id BIGSERIAL PRIMARY KEY,
          referrer_player_id BIGINT NOT NULL REFERENCES players(id),
          referred_player_id BIGINT NOT NULL UNIQUE REFERENCES players(id),
          referral_code VARCHAR(12) NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'registered' CHECK (status IN ('registered','qualified','rewarded','rejected')),
          qualified_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CHECK (referrer_player_id <> referred_player_id)
        );
        CREATE INDEX IF NOT EXISTS player_referrals_referrer_created_idx ON player_referrals(referrer_player_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS referral_rewards (
          id BIGSERIAL PRIMARY KEY,
          referral_id BIGINT NOT NULL REFERENCES player_referrals(id),
          referrer_player_id BIGINT NOT NULL REFERENCES players(id),
          referred_player_id BIGINT NOT NULL REFERENCES players(id),
          recipient_player_id BIGINT REFERENCES players(id),
          recipient_role VARCHAR(12),
          deposit_request_id BIGINT NOT NULL,
          deposit_number SMALLINT NOT NULL CHECK (deposit_number IN (1,2)),
          deposit_amount_vc BIGINT NOT NULL CHECK (deposit_amount_vc > 0),
          percentage NUMERIC(7,3) NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
          reward_vc BIGINT NOT NULL CHECK (reward_vc > 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE referral_rewards ADD COLUMN IF NOT EXISTS recipient_player_id BIGINT REFERENCES players(id);
        ALTER TABLE referral_rewards ADD COLUMN IF NOT EXISTS recipient_role VARCHAR(12);
        UPDATE referral_rewards SET recipient_player_id=referrer_player_id, recipient_role='referrer'
          WHERE recipient_player_id IS NULL OR recipient_role IS NULL;
        ALTER TABLE referral_rewards ALTER COLUMN recipient_player_id SET NOT NULL;
        ALTER TABLE referral_rewards ALTER COLUMN recipient_role SET NOT NULL;
        DO $$ DECLARE c RECORD; BEGIN
          FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid='referral_rewards'::regclass AND contype='u'
              AND pg_get_constraintdef(oid)='UNIQUE (deposit_request_id)'
          LOOP EXECUTE format('ALTER TABLE referral_rewards DROP CONSTRAINT %I',c.conname); END LOOP;
        END $$;
        CREATE UNIQUE INDEX IF NOT EXISTS referral_rewards_deposit_recipient_uq
          ON referral_rewards(deposit_request_id, recipient_role);
        CREATE INDEX IF NOT EXISTS referral_rewards_recipient_created_idx ON referral_rewards(recipient_player_id, created_at DESC);
        INSERT INTO app_settings(setting_key,setting_value) VALUES
          ('referral_reward_settings', '{"enabled":false,"refereeFirstPercentage":10,"refereeSecondPercentage":5,"referrerFirstPercentage":5,"referrerSecondPercentage":4,"maxRewardVC":100}'::jsonb)
          ON CONFLICT(setting_key) DO NOTHING;
        UPDATE players p SET referral_code = 'WG' || upper(substr(md5(random()::text || p.id::text), 1, 8)) WHERE referral_code IS NULL;
      `);
    })().catch(err => { referralSchemaPromise = null; throw err; });
  }
  await referralSchemaPromise;
}

let passwordRecoverySchemaPromise;
async function ensurePasswordRecoverySchema() {
  const db = getPool();
  if (!db) throw new Error("DATABASE_URL is not configured");
  if (!passwordRecoverySchemaPromise) {
    passwordRecoverySchemaPromise = (async () => {
      await ensureAuthSchema();
      await db.query(`
        CREATE TABLE IF NOT EXISTS player_password_recovery_requests (
          id BIGSERIAL PRIMARY KEY,
          player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          status VARCHAR(16) NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending','otp_issued','completed','expired','rejected')),
          otp_hash CHAR(64), otp_expires_at TIMESTAMPTZ, otp_attempts SMALLINT NOT NULL DEFAULT 0,
          otp_issued_at TIMESTAMPTZ, otp_issued_by_admin_id BIGINT REFERENCES administrators(id),
          completed_at TIMESTAMPTZ, requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS player_password_recovery_one_open_uq
          ON player_password_recovery_requests(player_id) WHERE status IN ('pending','otp_issued');
        ALTER TABLE player_password_recovery_requests ADD COLUMN IF NOT EXISTS otp_hash CHAR(64);
        ALTER TABLE player_password_recovery_requests ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMPTZ;
        ALTER TABLE player_password_recovery_requests ADD COLUMN IF NOT EXISTS otp_attempts SMALLINT NOT NULL DEFAULT 0;
        ALTER TABLE player_password_recovery_requests ADD COLUMN IF NOT EXISTS otp_issued_at TIMESTAMPTZ;
        ALTER TABLE player_password_recovery_requests ADD COLUMN IF NOT EXISTS otp_issued_by_admin_id BIGINT REFERENCES administrators(id);
        ALTER TABLE player_password_recovery_requests ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS player_password_recovery_queue_idx
          ON player_password_recovery_requests(status, requested_at DESC);
        CREATE TABLE IF NOT EXISTS player_password_recovery_events (id BIGSERIAL PRIMARY KEY, request_id BIGINT REFERENCES player_password_recovery_requests(id) ON DELETE SET NULL, player_id BIGINT REFERENCES players(id) ON DELETE SET NULL, event_type VARCHAR(32) NOT NULL, source_ip_hash CHAR(64), details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE INDEX IF NOT EXISTS player_password_recovery_events_created_idx ON player_password_recovery_events(created_at DESC);
      `);
    })().catch(err => { passwordRecoverySchemaPromise = null; throw err; });
  }
  await passwordRecoverySchemaPromise;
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


let dailyRewardSchemaPromise;
async function ensureDailyRewardSchema() {
  const db=getPool(); if(!db) throw new Error("DATABASE_URL is not configured");
  if(!dailyRewardSchemaPromise){ dailyRewardSchemaPromise=db.query(`
    CREATE TABLE IF NOT EXISTS daily_reward_campaigns (
      id BIGSERIAL PRIMARY KEY, title VARCHAR(100) NOT NULL, description VARCHAR(500) NOT NULL DEFAULT '',
      amount_vc BIGINT NOT NULL CHECK(amount_vc BETWEEN 1 AND 1000000),
      wagering_multiplier SMALLINT NOT NULL DEFAULT 4 CHECK(wagering_multiplier BETWEEN 0 AND 100),
      timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata', enabled BOOLEAN NOT NULL DEFAULT FALSE,
      starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, created_by_admin_id BIGINT REFERENCES administrators(id),
      updated_by_admin_id BIGINT REFERENCES administrators(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS daily_reward_campaigns_active_idx ON daily_reward_campaigns(enabled,starts_at,ends_at);
    CREATE TABLE IF NOT EXISTS daily_reward_claims (
      id BIGSERIAL PRIMARY KEY, campaign_id BIGINT NOT NULL REFERENCES daily_reward_campaigns(id),
      player_id BIGINT NOT NULL REFERENCES players(id), claim_date DATE NOT NULL, amount_vc BIGINT NOT NULL CHECK(amount_vc>0),
      wallet_source_id BIGINT REFERENCES wallet_sources(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(campaign_id,player_id,claim_date)
    );
    CREATE INDEX IF NOT EXISTS daily_reward_claims_player_date_idx ON daily_reward_claims(player_id,claim_date DESC);
  `).catch(e=>{dailyRewardSchemaPromise=null;throw e;}); }
  await dailyRewardSchemaPromise;
}

module.exports = { getPool, getDatabaseStatus, ensureAuthSchema, ensurePhase3Schema, ensureReferralSchema, ensurePasswordRecoverySchema, ensureDailyRewardSchema };
