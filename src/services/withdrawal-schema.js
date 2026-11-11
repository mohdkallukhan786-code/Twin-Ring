let schemaPromise;
async function ensureWithdrawalSchema(db) {
  if (!schemaPromise) {
    schemaPromise = db.query(`
      CREATE TABLE IF NOT EXISTS withdrawal_requests (
        id BIGSERIAL PRIMARY KEY,
        player_id BIGINT NOT NULL REFERENCES players(id),
        amount_vc BIGINT NOT NULL CHECK(amount_vc BETWEEN 110 AND 50000),
        status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
        admin_note VARCHAR(250), reviewed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS player_bank_accounts (
        id BIGSERIAL PRIMARY KEY,
        player_id BIGINT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
        account_holder VARCHAR(120) NOT NULL,
        bank_name VARCHAR(120) NOT NULL,
        account_number VARCHAR(34) NOT NULL,
        ifsc_code VARCHAR(11) NOT NULL,
        account_type VARCHAR(12) NOT NULL DEFAULT 'savings' CHECK(account_type IN ('savings','current')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_account_id BIGINT REFERENCES player_bank_accounts(id) ON DELETE SET NULL;
      ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_account_holder VARCHAR(120);
      ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_name VARCHAR(120);
      ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_account_number VARCHAR(34);
      ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_ifsc_code VARCHAR(11);
      ALTER TABLE withdrawal_requests ADD COLUMN IF NOT EXISTS bank_account_type VARCHAR(12);
    `).catch(err => { schemaPromise = null; throw err; });
  }
  await schemaPromise;
}
module.exports = { ensureWithdrawalSchema };
