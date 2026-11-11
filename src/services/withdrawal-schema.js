'use strict';

// Additive finance schema repair/migration. Existing withdrawal requests and
// source allocations are preserved; this module never rewrites balances.
async function ensureWithdrawalSchema(db) {
  await db.query(`
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_account_holder VARCHAR(120);
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_name VARCHAR(120);
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_account_number VARCHAR(40);
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_ifsc_code VARCHAR(20);
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_account_type VARCHAR(24);
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS payout_reference VARCHAR(100);
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS payout_status VARCHAR(16) NOT NULL DEFAULT 'not_recorded';
    ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS reviewed_by_admin_id BIGINT REFERENCES administrators(id);
    CREATE INDEX IF NOT EXISTS withdrawal_requests_status_created_idx ON withdrawal_requests(status,created_at DESC);
    CREATE INDEX IF NOT EXISTS withdrawal_source_allocations_withdrawal_idx ON withdrawal_source_allocations(withdrawal_id);

    CREATE TABLE IF NOT EXISTS payment_methods (
      id BIGSERIAL PRIMARY KEY,
      label VARCHAR(80) NOT NULL,
      image_mime VARCHAR(20) NOT NULL CHECK(image_mime IN ('image/jpeg','image/png','image/webp')),
      image_data BYTEA NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT FALSE,
      created_by_admin_id BIGINT REFERENCES administrators(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS payment_methods_active_idx ON payment_methods(is_active,created_at DESC);

    CREATE TABLE IF NOT EXISTS bank_change_requests (
      id BIGSERIAL PRIMARY KEY,
      player_id BIGINT NOT NULL REFERENCES players(id),
      old_holder VARCHAR(120), old_bank_name VARCHAR(120),
      old_account_masked VARCHAR(32), old_ifsc VARCHAR(20),
      new_holder VARCHAR(120) NOT NULL, new_bank_name VARCHAR(120) NOT NULL,
      new_account_number_encrypted TEXT NOT NULL, new_ifsc VARCHAR(20) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      verification_state VARCHAR(20) NOT NULL DEFAULT 'unverified' CHECK(verification_state IN ('unverified','verified')),
      admin_note VARCHAR(250), reviewed_by_admin_id BIGINT REFERENCES administrators(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), reviewed_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS bank_change_requests_status_created_idx ON bank_change_requests(status,created_at DESC);
    CREATE INDEX IF NOT EXISTS bank_change_requests_player_created_idx ON bank_change_requests(player_id,created_at DESC);
  `);
}
module.exports = { ensureWithdrawalSchema };
