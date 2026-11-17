"use strict";

const crypto = require("crypto");

// Additive-only bank schema migration. Existing rows and tables are preserved.
let schemaPromise;
async function ensureBankAccountSchema(db) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS player_bank_accounts (
          player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
          account_holder VARCHAR(120),
          bank_name VARCHAR(120),
          account_number_ciphertext BYTEA,
          encryption_iv BYTEA,
          encryption_tag BYTEA,
          account_last4 CHAR(4),
          ifsc_code CHAR(11),
          account_type VARCHAR(10),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_holder VARCHAR(120);
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS bank_name VARCHAR(120);
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_number_ciphertext BYTEA;
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS encryption_iv BYTEA;
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS encryption_tag BYTEA;
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_last4 CHAR(4);
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS ifsc_code CHAR(11);
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS account_type VARCHAR(10);
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
        ALTER TABLE player_bank_accounts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
      `);
    })().catch((err) => { schemaPromise = null; throw err; });
  }
  await schemaPromise;
}

function getBankEncryptionKey() {
  const raw = process.env.BANK_DETAILS_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(raw)) {
    throw new Error("Bank details encryption is not configured. Set BANK_DETAILS_ENCRYPTION_KEY to 32 random bytes encoded as 64 hex characters.");
  }
  return Buffer.from(raw, "hex");
}

function encryptBankAccount(accountNumber) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getBankEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(accountNumber, "utf8"), cipher.final()]);
  return { ciphertext, iv, tag: cipher.getAuthTag() };
}

function decryptBankAccount(row) {
  if (!row.account_number_ciphertext || !row.encryption_iv || !row.encryption_tag) {
    throw new Error("This saved bank record has no encrypted account number yet. Ask the player to save their bank details again.");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", getBankEncryptionKey(), row.encryption_iv);
  decipher.setAuthTag(row.encryption_tag);
  return Buffer.concat([
    decipher.update(row.account_number_ciphertext),
    decipher.final()
  ]).toString("utf8");
}

module.exports = {
  ensureBankAccountSchema,
  encryptBankAccount,
  decryptBankAccount
};
