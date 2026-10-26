-- Initial persistent schema. Apply with your PostgreSQL provider's SQL editor.
CREATE TABLE IF NOT EXISTS players (
 id BIGSERIAL PRIMARY KEY, phone_number VARCHAR(20) UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, balance_vc BIGINT NOT NULL DEFAULT 0 CHECK(balance_vc>=0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS admin_accounts (
 id BIGSERIAL PRIMARY KEY, username VARCHAR(80) UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS app_settings (
 setting_key VARCHAR(100) PRIMARY KEY, setting_value JSONB NOT NULL,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO app_settings(setting_key,setting_value)
VALUES('starting_balance_vc',to_jsonb(10000)) ON CONFLICT(setting_key) DO NOTHING;
CREATE TABLE IF NOT EXISTS virtual_coin_requests (
 id BIGSERIAL PRIMARY KEY, request_code UUID UNIQUE NOT NULL,
 player_id BIGINT NOT NULL REFERENCES players(id),
 amount_vc BIGINT NOT NULL CHECK(amount_vc>0),
 status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')),
 reviewed_by BIGINT REFERENCES admin_accounts(id), review_note TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), reviewed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS ledger_entries (
 id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
 amount_vc BIGINT NOT NULL, entry_type VARCHAR(40) NOT NULL,
 reference_type VARCHAR(40) NOT NULL, reference_id BIGINT,
 idempotency_key VARCHAR(120) UNIQUE NOT NULL,
 balance_after_vc BIGINT NOT NULL CHECK(balance_after_vc>=0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS game_rounds (
 id BIGSERIAL PRIMARY KEY, mode_seconds INTEGER NOT NULL CHECK(mode_seconds IN(30,60,180,300)),
 period_id VARCHAR(40) UNIQUE NOT NULL, opens_at TIMESTAMPTZ NOT NULL,
 closes_at TIMESTAMPTZ NOT NULL, result_number SMALLINT CHECK(result_number BETWEEN 0 AND 9),
 result_colour VARCHAR(10), status VARCHAR(20) NOT NULL DEFAULT 'open'
 CHECK(status IN('open','drawing','settled'))
);
CREATE TABLE IF NOT EXISTS bets (
 id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
 round_id BIGINT NOT NULL REFERENCES game_rounds(id),
 bet_type VARCHAR(20) NOT NULL, selection VARCHAR(20) NOT NULL,
 stake_vc BIGINT NOT NULL CHECK(stake_vc>0), service_fee_vc BIGINT NOT NULL DEFAULT 0 CHECK(service_fee_vc>=0),
 credited_return_vc BIGINT NOT NULL DEFAULT 0 CHECK(credited_return_vc>=0),
 idempotency_key VARCHAR(120) UNIQUE NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'accepted',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rounds_mode_period ON game_rounds(mode_seconds,opens_at DESC);
CREATE INDEX IF NOT EXISTS idx_bets_player_created ON bets(player_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_requests_player_created ON virtual_coin_requests(player_id,created_at DESC);
