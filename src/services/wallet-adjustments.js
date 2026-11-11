'use strict';

const ALLOWED_CREDIT_SOURCES = new Set(['admin', 'bonus', 'reward']);

function validateAdjustment(input) {
  const amount = Number(input.amountVC);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) throw new Error('Amount must be a whole number from 1 to 1,000,000,000 VC.');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (reason.length < 5 || reason.length > 500) throw new Error('Provide a reason between 5 and 500 characters.');
  if (!reference || reference.length > 120) throw new Error('A reference (1–120 characters) is required.');
  if (!/^[A-Za-z0-9:_-]{12,140}$/.test(idempotencyKey)) throw new Error('A valid idempotency key is required.');
  return { amount, reason, reference, idempotencyKey };
}

async function ensureWalletAdjustmentSchema(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS wallet_admin_adjustments (
      id BIGSERIAL PRIMARY KEY,
      player_id BIGINT NOT NULL REFERENCES players(id),
      admin_id BIGINT REFERENCES administrators(id),
      adjustment_type VARCHAR(16) NOT NULL CHECK (adjustment_type IN ('credit','debit','bonus','reversal')),
      amount_vc BIGINT NOT NULL CHECK (amount_vc > 0),
      source_type VARCHAR(24),
      wagering_multiplier INTEGER,
      reason VARCHAR(500) NOT NULL,
      reference VARCHAR(120) NOT NULL,
      idempotency_key VARCHAR(160) NOT NULL UNIQUE,
      source_id BIGINT REFERENCES wallet_sources(id),
      source_allocations JSONB NOT NULL DEFAULT '[]'::jsonb,
      reversal_of BIGINT UNIQUE REFERENCES wallet_admin_adjustments(id),
      reversed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS wallet_admin_adjustments_player_created_idx
      ON wallet_admin_adjustments(player_id, created_at DESC);
  `);
}

async function recordLedger(client, { playerId, adminId, amount, balanceAfter, type, key }) {
  await client.query(`INSERT INTO coin_transactions
    (player_id,amount_vc,balance_after_vc,transaction_type,created_by_admin_id,idempotency_key)
    VALUES($1,$2,$3,$4,$5,$6)`, [playerId, amount, balanceAfter, type, adminId, key]);
}

async function createAdjustment(client, input) {
  const { amount, reason, reference, idempotencyKey } = validateAdjustment(input);
  const playerId = String(input.playerId);
  const adminId = String(input.adminId);
  if (!/^\d+$/.test(playerId) || !/^\d+$/.test(adminId)) throw new Error('Invalid player or administrator.');
  const type = input.type;
  if (!['credit', 'debit', 'bonus'].includes(type)) throw new Error('Invalid adjustment type.');
  const sourceType = type === 'bonus' ? (input.sourceType || 'bonus') : type === 'credit' ? 'admin' : null;
  if (type !== 'debit' && !ALLOWED_CREDIT_SOURCES.has(sourceType)) throw new Error('Invalid wallet source type.');
  const multiplier = type === 'bonus' ? Number(input.wageringMultiplier) : type === 'credit' ? 2 : null;
  if (type !== 'debit' && (!Number.isInteger(multiplier) || multiplier < 0 || multiplier > 100)) throw new Error('Wagering multiplier must be a whole number from 0 to 100.');

  const existing = await client.query('SELECT id,player_id,adjustment_type,amount_vc FROM wallet_admin_adjustments WHERE idempotency_key=$1', [idempotencyKey]);
  if (existing.rowCount) {
    if (String(existing.rows[0].player_id) !== playerId) throw new Error('Idempotency key was already used for another player.');
    return { duplicate: true, adjustmentId: String(existing.rows[0].id), amountVC: Number(existing.rows[0].amount_vc), type: existing.rows[0].adjustment_type };
  }

  const player = await client.query('SELECT id,balance_vc FROM players WHERE id=$1 FOR UPDATE', [playerId]);
  if (!player.rowCount) throw new Error('Player not found.');
  const balanceBefore = Number(player.rows[0].balance_vc);
  if (!Number.isSafeInteger(balanceBefore) || balanceBefore < 0) throw new Error('Player balance is outside the safe supported range.');
  const sourceTotal = await client.query('SELECT COALESCE(SUM(remaining_vc),0)::bigint AS total FROM wallet_sources WHERE player_id=$1', [playerId]);
  const sourceGap = balanceBefore - Number(sourceTotal.rows[0].total);
  if (sourceGap > 0) {
    if (!Number.isSafeInteger(sourceGap * 2)) throw new Error('Wallet reconciliation amount exceeds the safe supported range.');
    await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,wagering_completed_vc,reference_type) VALUES($1,'admin',$2,$2,$3,0,'balance_reconciliation')`, [playerId, sourceGap, sourceGap * 2]);
  } else if (sourceGap < 0) {
    throw new Error('Wallet source total exceeds the player balance. Reconcile the wallet before making an adjustment.');
  }
  let balanceAfter;
  let sourceId = null;
  let allocations = [];
  let ledgerAmount = amount;

  if (type === 'debit') {
    const eligible = await client.query(`SELECT id,source_type,remaining_vc FROM wallet_sources
      WHERE player_id=$1 AND remaining_vc>0 AND wagering_completed_vc>=wagering_required_vc
      ORDER BY created_at,id FOR UPDATE`, [playerId]);
    let remaining = amount;
    for (const lot of eligible.rows) {
      const available = Number(lot.remaining_vc);
      const take = Math.min(available, remaining);
      if (take > 0) {
        allocations.push({ sourceId: String(lot.id), amountVC: take, sourceType: lot.source_type });
        remaining -= take;
      }
      if (!remaining) break;
    }
    if (remaining) throw new Error('Insufficient eligible VC. Locked, reserved and wagering-incomplete VC cannot be adjusted downward.');
    for (const part of allocations) await client.query('UPDATE wallet_sources SET remaining_vc=remaining_vc-$1 WHERE id=$2 AND player_id=$3', [part.amountVC, part.sourceId, playerId]);
    balanceAfter = balanceBefore - amount;
    ledgerAmount = -amount;
  } else {
    balanceAfter = balanceBefore + amount;
    if (!Number.isSafeInteger(balanceAfter)) throw new Error('The resulting balance exceeds the supported limit.');
    const created = await client.query(`INSERT INTO wallet_sources
      (player_id,source_type,original_vc,remaining_vc,wagering_required_vc,wagering_completed_vc,reference_type)
      VALUES($1,$2,$3,$3,$4,0,'admin_adjustment') RETURNING id`,
      [playerId, sourceType, amount, amount * multiplier]);
    sourceId = String(created.rows[0].id);
  }
  await client.query('UPDATE players SET balance_vc=$1,updated_at=NOW() WHERE id=$2', [balanceAfter, playerId]);
  const inserted = await client.query(`INSERT INTO wallet_admin_adjustments
    (player_id,admin_id,adjustment_type,amount_vc,source_type,wagering_multiplier,reason,reference,idempotency_key,source_id,source_allocations)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING id`,
    [playerId, adminId, type, amount, sourceType, multiplier, reason, reference, idempotencyKey, sourceId, JSON.stringify(allocations)]);
  await recordLedger(client, { playerId, adminId, amount: ledgerAmount, balanceAfter, type: type === 'bonus' ? 'admin_bonus_issued' : type === 'credit' ? 'admin_balance_credit' : 'admin_balance_debit', key: `wallet-adjustment:${idempotencyKey}` });
  await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,amount_vc,details)
    SELECT $1,username,$2,$3,$4,$5::jsonb FROM administrators WHERE id=$1`,
    [adminId, type === 'debit' ? 'player_balance_debited' : type === 'bonus' ? 'player_bonus_issued' : 'player_balance_credited', playerId, amount,
      JSON.stringify({ reason, reference, sourceType, wageringMultiplier: multiplier, balanceBefore, balanceAfter, adjustmentId: String(inserted.rows[0].id) })]);
  return { duplicate: false, adjustmentId: String(inserted.rows[0].id), amountVC: amount, balanceVC: balanceAfter, type };
}

async function reverseAdjustment(client, input) {
  const id = String(input.adjustmentId || ''), key = String(input.idempotencyKey || '').trim();
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (!/^\d+$/.test(id) || !/^[A-Za-z0-9:_-]{12,140}$/.test(key) || reason.length < 5 || reason.length > 500 || !reference || reference.length > 120) throw new Error('A valid adjustment, reversal reason, reference and idempotency key are required.');
  const duplicate = await client.query('SELECT id FROM wallet_admin_adjustments WHERE idempotency_key=$1', [key]);
  if (duplicate.rowCount) return { duplicate: true, adjustmentId: String(duplicate.rows[0].id) };
  const original = await client.query('SELECT * FROM wallet_admin_adjustments WHERE id=$1 FOR UPDATE', [id]);
  if (!original.rowCount) throw new Error('Original adjustment not found.');
  const row = original.rows[0];
  if (row.reversed_at) throw new Error('This adjustment has already been reversed.');
  if (row.adjustment_type === 'reversal') throw new Error('A reversal cannot itself be reversed.');
  const player = await client.query('SELECT balance_vc FROM players WHERE id=$1 FOR UPDATE', [row.player_id]);
  if (!player.rowCount) throw new Error('Player not found.');
  const amount = Number(row.amount_vc), before = Number(player.rows[0].balance_vc);
  let after, ledgerAmount, reversalSource = null;
  if (row.adjustment_type === 'debit') {
    const parts = Array.isArray(row.source_allocations) ? row.source_allocations : JSON.parse(row.source_allocations || '[]');
    for (const part of parts) {
      const restored = await client.query('UPDATE wallet_sources SET remaining_vc=remaining_vc+$1 WHERE id=$2 AND player_id=$3 AND remaining_vc+$1<=original_vc RETURNING id', [part.amountVC, part.sourceId, row.player_id]);
      if (!restored.rowCount) throw new Error('Original wallet source cannot be restored safely; reversal stopped.');
    }
    after = before + amount; ledgerAmount = amount;
  } else {
    const source = await client.query('SELECT id,remaining_vc,original_vc FROM wallet_sources WHERE id=$1 AND player_id=$2 FOR UPDATE', [row.source_id, row.player_id]);
    if (!source.rowCount || Number(source.rows[0].remaining_vc) < amount) throw new Error('The issued VC has been partly or fully spent. A safe full reversal is not possible.');
    await client.query('UPDATE wallet_sources SET remaining_vc=remaining_vc-$1 WHERE id=$2', [amount, row.source_id]);
    after = before - amount; ledgerAmount = -amount; reversalSource = String(row.source_id);
    if (after < 0) throw new Error('Insufficient balance to reverse this adjustment.');
  }
  await client.query('UPDATE players SET balance_vc=$1,updated_at=NOW() WHERE id=$2', [after, row.player_id]);
  await client.query('UPDATE wallet_admin_adjustments SET reversed_at=NOW() WHERE id=$1', [id]);
  const reversal = await client.query(`INSERT INTO wallet_admin_adjustments
    (player_id,admin_id,adjustment_type,amount_vc,source_type,reason,reference,idempotency_key,source_id,reversal_of)
    VALUES($1,$2,'reversal',$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [row.player_id, input.adminId, amount, row.source_type, reason, reference, key, reversalSource, id]);
  await recordLedger(client, { playerId: row.player_id, adminId: input.adminId, amount: ledgerAmount, balanceAfter: after, type: 'admin_adjustment_reversal', key: `wallet-adjustment:${key}` });
  await client.query(`INSERT INTO admin_audit_log(admin_id,admin_username,action,player_id,amount_vc,details)
    SELECT $1,username,'player_adjustment_reversed',$2,$3,$4::jsonb FROM administrators WHERE id=$1`,
    [input.adminId, row.player_id, amount, JSON.stringify({ originalAdjustmentId: id, reversalAdjustmentId: String(reversal.rows[0].id), reason, reference, balanceBefore: before, balanceAfter: after })]);
  return { duplicate: false, adjustmentId: String(reversal.rows[0].id), balanceVC: after, amountVC: amount };
}

module.exports = { validateAdjustment, ensureWalletAdjustmentSchema, createAdjustment, reverseAdjustment };
