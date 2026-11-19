// Source-based virtual coin accounting. All amounts are integer VC.
const REQUIREMENT_MULTIPLIERS = Object.freeze({ deposit: 2, admin: 2, bonus: 4, referral: 4, reward: 4, winnings: 0, legacy: 0 });

function splitFifo(lots, amount) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Invalid allocation amount');
  let remaining = amount;
  const allocations = [];
  for (const lot of lots) {
    const available = Number(lot.remaining_vc);
    if (!Number.isSafeInteger(available) || available < 0) throw new Error('Invalid source balance');
    const take = Math.min(available, remaining);
    if (take) allocations.push({ sourceId: lot.id, amountVC: take, sourceType: lot.source_type });
    remaining -= take;
    if (!remaining) break;
  }
  if (remaining) throw new Error('Insufficient source balance');
  return allocations;
}

function proportionalShares(allocations, total) {
  const sum = allocations.reduce((n, a) => n + a.amountVC, 0);
  if (!Number.isSafeInteger(total) || total < 0 || !sum) throw new Error('Invalid payout allocation');
  let assigned = 0;
  return allocations.map((a, i) => {
    const share = i === allocations.length - 1 ? total - assigned : Math.floor(total * a.amountVC / sum);
    assigned += share;
    return { ...a, payoutShareVC: share };
  });
}

async function ensureWalletAccountingSchema(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS wallet_sources (
      id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES players(id),
      source_type VARCHAR(24) NOT NULL CHECK(source_type IN ('deposit','admin','bonus','referral','reward','winnings','legacy')),
      original_vc BIGINT NOT NULL CHECK(original_vc >= 0), remaining_vc BIGINT NOT NULL CHECK(remaining_vc >= 0),
      wagering_required_vc BIGINT NOT NULL CHECK(wagering_required_vc >= 0),
      wagering_completed_vc BIGINT NOT NULL DEFAULT 0 CHECK(wagering_completed_vc >= 0),
      reference_type VARCHAR(32), reference_id BIGINT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK(remaining_vc <= original_vc)
    );
    CREATE INDEX IF NOT EXISTS wallet_sources_fifo_idx ON wallet_sources(player_id, created_at, id);
    CREATE TABLE IF NOT EXISTS bet_source_allocations (
      id BIGSERIAL PRIMARY KEY, bet_id BIGINT NOT NULL REFERENCES bets(id) ON DELETE CASCADE,
      source_id BIGINT NOT NULL REFERENCES wallet_sources(id), allocation_type VARCHAR(10) NOT NULL CHECK(allocation_type IN ('stake','fee')),
      amount_vc BIGINT NOT NULL CHECK(amount_vc > 0), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(bet_id, source_id, allocation_type)
    );
    CREATE INDEX IF NOT EXISTS bet_source_allocations_bet_idx ON bet_source_allocations(bet_id);
    CREATE TABLE IF NOT EXISTS source_wager_events (
      id BIGSERIAL PRIMARY KEY, bet_id BIGINT NOT NULL REFERENCES bets(id), source_id BIGINT NOT NULL REFERENCES wallet_sources(id),
      payout_share_vc BIGINT NOT NULL CHECK(payout_share_vc >= 0), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(bet_id, source_id)
    );
  `);
  // Existing balances are preserved as immediately usable legacy sources. New registrations start at zero.
  await db.query(`
    INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,wagering_completed_vc,reference_type)
    SELECT p.id,'legacy',p.balance_vc,p.balance_vc,0,0,'migration'
    FROM players p WHERE p.balance_vc > 0 AND NOT EXISTS
      (SELECT 1 FROM wallet_sources s WHERE s.player_id=p.id)
  `);
}

async function allocateBetCost(client, playerId, betId, stakeVC, feeVC) {
  // Reconcile any balance credited by the pre-existing admin workflow as admin-issued coins (2x wagering).
  const bal = await client.query('SELECT balance_vc FROM players WHERE id=$1 FOR UPDATE', [playerId]);
  const sourced = await client.query('SELECT COALESCE(SUM(remaining_vc),0)::bigint AS total FROM wallet_sources WHERE player_id=$1', [playerId]);
  const gap = Number(bal.rows[0].balance_vc) - Number(sourced.rows[0].total);
  if (gap > 0) await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,reference_type) VALUES($1,'admin',$2,$2,$3,'balance_reconciliation')`, [playerId,gap,gap*2]);
  if (gap < 0) throw new Error('Wallet source balance exceeds player balance; manual reconciliation required');
  const lots = await client.query(`SELECT id,source_type,remaining_vc FROM wallet_sources
    WHERE player_id=$1 AND remaining_vc>0 ORDER BY created_at,id FOR UPDATE`, [playerId]);
  const all = splitFifo(lots.rows, stakeVC + feeVC);
  let stakeLeft = stakeVC;
  for (const part of all) {
    const stakePart = Math.min(part.amountVC, stakeLeft);
    const feePart = part.amountVC - stakePart;
    if (stakePart) {
      await client.query('UPDATE wallet_sources SET remaining_vc=remaining_vc-$1 WHERE id=$2', [stakePart, part.sourceId]);
      await client.query(`INSERT INTO bet_source_allocations(bet_id,source_id,allocation_type,amount_vc) VALUES($1,$2,'stake',$3)`, [betId, part.sourceId, stakePart]);
      stakeLeft -= stakePart;
    }
    if (feePart) {
      await client.query('UPDATE wallet_sources SET remaining_vc=remaining_vc-$1 WHERE id=$2', [feePart, part.sourceId]);
      await client.query(`INSERT INTO bet_source_allocations(bet_id,source_id,allocation_type,amount_vc) VALUES($1,$2,'fee',$3)`, [betId, part.sourceId, feePart]);
    }
  }
  return all;
}

async function recordWinningPayout(client, bet, payoutVC) {
  const funded = await client.query(`SELECT a.source_id,a.amount_vc,s.source_type FROM bet_source_allocations a
    JOIN wallet_sources s ON s.id=a.source_id WHERE a.bet_id=$1 AND a.allocation_type='stake' ORDER BY a.source_id`, [bet.id]);
  // Bets accepted before this migration have no source allocation; settle them safely as legacy winnings.
  if (!funded.rowCount) {
    await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,wagering_completed_vc,reference_type,reference_id) VALUES($1,'winnings',$2,$2,0,0,'legacy_bet',$3)`, [bet.player_id,payoutVC,bet.id]);
    return;
  }
  const shares = proportionalShares(funded.rows.map(r=>({sourceId:r.source_id,amountVC:Number(r.amount_vc),sourceType:r.source_type})), payoutVC);
  for (const share of shares) {
    await client.query('UPDATE wallet_sources SET wagering_completed_vc=wagering_completed_vc+$1 WHERE id=$2', [share.payoutShareVC, share.sourceId]);
    await client.query('INSERT INTO source_wager_events(bet_id,source_id,payout_share_vc) VALUES($1,$2,$3)', [bet.id, share.sourceId, share.payoutShareVC]);
  }
  await client.query(`INSERT INTO wallet_sources(player_id,source_type,original_vc,remaining_vc,wagering_required_vc,wagering_completed_vc,reference_type,reference_id)
    VALUES($1,'winnings',$2,$2,0,0,'bet',$3)`, [bet.player_id,payoutVC,bet.id]);
}

async function getWalletEligibility(db, playerId) {
  const r = await db.query(`SELECT COALESCE(SUM(remaining_vc),0)::bigint AS balance_vc,
    COALESCE(SUM(CASE WHEN wagering_completed_vc >= wagering_required_vc THEN remaining_vc ELSE 0 END),0)::bigint AS eligible_vc
    FROM wallet_sources WHERE player_id=$1`, [playerId]);
  return { balanceVC:Number(r.rows[0].balance_vc), eligibleVC:Number(r.rows[0].eligible_vc) };
}

module.exports = { REQUIREMENT_MULTIPLIERS, splitFifo, proportionalShares, ensureWalletAccountingSchema, allocateBetCost, recordWinningPayout, getWalletEligibility };
