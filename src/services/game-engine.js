const crypto = require('crypto');
const { getPool, ensurePhase3Schema } = require('./database');
const { ensureWalletAccountingSchema, recordWinningPayout } = require('./wallet-accounting');

const MODES = [30, 60, 180, 300];
const MAX_STAKE = 1000000;
const FEE_BPS = 200; // 2% of stake, rounded down to a whole virtual coin.
const PAYOUTS = { colour: { Green: 2, Red: 2, Violet: 4.5 }, number: 9, size: 2 };

async function ensureGameSchema() {
  const db = getPool();
  if (!db) throw new Error('DATABASE_URL is not configured');
  await db.query(`
    CREATE TABLE IF NOT EXISTS game_rounds (
      id BIGSERIAL PRIMARY KEY,
      mode_seconds INTEGER NOT NULL CHECK (mode_seconds IN (30,60,180,300)),
      period_id VARCHAR(60) UNIQUE NOT NULL,
      opens_at TIMESTAMPTZ NOT NULL,
      closes_at TIMESTAMPTZ NOT NULL,
      result_number SMALLINT CHECK (result_number BETWEEN 0 AND 9),
      result_colour VARCHAR(10),
      status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','drawing','settled')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      settled_at TIMESTAMPTZ
    );
    ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE game_rounds ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS idx_game_rounds_mode_open ON game_rounds(mode_seconds, opens_at DESC);
    CREATE TABLE IF NOT EXISTS bets (
      id BIGSERIAL PRIMARY KEY,
      player_id BIGINT NOT NULL REFERENCES players(id),
      round_id BIGINT NOT NULL REFERENCES game_rounds(id),
      bet_type VARCHAR(20) NOT NULL CHECK (bet_type IN ('colour','number','size')),
      selection VARCHAR(20) NOT NULL,
      stake_vc BIGINT NOT NULL CHECK (stake_vc > 0),
      service_fee_vc BIGINT NOT NULL DEFAULT 0 CHECK (service_fee_vc >= 0),
      credited_return_vc BIGINT NOT NULL DEFAULT 0 CHECK (credited_return_vc >= 0),
      idempotency_key VARCHAR(120) NOT NULL UNIQUE,
      status VARCHAR(20) NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','won','lost')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_bets_player_created ON bets(player_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bets_round ON bets(round_id);
    CREATE TABLE IF NOT EXISTS game_operations_state (mode_seconds INTEGER PRIMARY KEY CHECK(mode_seconds IN(30,60,180,300)), paused BOOLEAN NOT NULL DEFAULT FALSE, reason VARCHAR(250), updated_by_admin_id BIGINT REFERENCES administrators(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    INSERT INTO game_operations_state(mode_seconds) SELECT unnest(ARRAY[30,60,180,300]) ON CONFLICT DO NOTHING;
    ALTER TABLE coin_transactions ADD COLUMN IF NOT EXISTS bet_id BIGINT REFERENCES bets(id);
  `);
  await ensureWalletAccountingSchema(db);
}

function resultColour(n) {
  if (n === 0 || n === 2 || n === 4 || n === 6 || n === 8) return 'Red';
  if (n === 5) return 'Green';
  return 'Green';
}
function colourMatches(n, selection) {
  if (selection === 'Violet') return n === 0 || n === 5;
  if (selection === 'Red') return [0,2,4,6,8].includes(n);
  if (selection === 'Green') return [1,3,5,7,9].includes(n);
  return false;
}
function isWinner(bet, n) {
  if (bet.bet_type === 'number') return Number(bet.selection) === n;
  if (bet.bet_type === 'size') return bet.selection === 'Big' ? n >= 5 : n <= 4;
  return colourMatches(n, bet.selection);
}
function multiplierFor(type, selection) {
  if (type === 'colour') return PAYOUTS.colour[selection];
  if (type === 'number') return PAYOUTS.number;
  if (type === 'size') return PAYOUTS.size;
  return null;
}
function bettingCloseAt(roundCloseAt) { return new Date(new Date(roundCloseAt).getTime() - 5000); }

function currentPeriod(modeSeconds, nowMs = Date.now()) {
  const span = modeSeconds * 1000;
  const startMs = Math.floor(nowMs / span) * span;
  const endMs = startMs + span;
  return {
    modeSeconds,
    periodId: `WG${modeSeconds}-${Math.floor(startMs / 1000)}`,
    opensAt: new Date(startMs),
    closesAt: new Date(endMs)
  };
}

async function ensureCurrentRounds() {
  const db = getPool();
  const now = Date.now();
  for (const mode of MODES) {
    const p = currentPeriod(mode, now);
    await db.query(
      `INSERT INTO game_rounds(mode_seconds, period_id, opens_at, closes_at, status)
       VALUES($1,$2,$3,$4,'open') ON CONFLICT(period_id) DO NOTHING`,
      [mode, p.periodId, p.opensAt, p.closesAt]
    );
  }
}

async function settleRound(roundId) {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query('SELECT * FROM game_rounds WHERE id=$1 FOR UPDATE', [roundId]);
    if (!locked.rowCount || locked.rows[0].status === 'settled' || new Date(locked.rows[0].closes_at).getTime() > Date.now()) {
      await client.query('ROLLBACK');
      return;
    }
    const round = locked.rows[0];
    const n = crypto.randomInt(0, 10);
    const colour = n === 0 || n === 2 || n === 4 || n === 6 || n === 8 ? 'Red' : 'Green';
    await client.query("UPDATE game_rounds SET status='drawing' WHERE id=$1", [roundId]);
    const bets = await client.query("SELECT * FROM bets WHERE round_id=$1 AND status='accepted' ORDER BY id FOR UPDATE", [roundId]);
    for (const bet of bets.rows) {
      if (isWinner(bet, n)) {
        const mult = multiplierFor(bet.bet_type, bet.selection);
        const payout = Math.floor(Number(bet.stake_vc) * mult);
        const player = await client.query('UPDATE players SET balance_vc=balance_vc+$1, updated_at=NOW() WHERE id=$2 RETURNING balance_vc', [payout, bet.player_id]);
        if (!player.rowCount) throw new Error(`Player ${bet.player_id} missing during settlement`);
        await client.query("UPDATE bets SET status='won', credited_return_vc=$1 WHERE id=$2", [payout, bet.id]);
        await recordWinningPayout(client, bet, payout);
        await client.query(`INSERT INTO coin_transactions(player_id, amount_vc, balance_after_vc, transaction_type, bet_id, idempotency_key)
          VALUES($1,$2,$3,'bet_payout',$4,$5)`, [bet.player_id, payout, player.rows[0].balance_vc, bet.id, `bet:${bet.id}:payout`]);
      } else {
        await client.query("UPDATE bets SET status='lost', credited_return_vc=0 WHERE id=$1", [bet.id]);
      }
    }
    await client.query("UPDATE game_rounds SET result_number=$1,result_colour=$2,status='settled',settled_at=NOW() WHERE id=$3", [n, colour, roundId]);
    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    console.error('Round settlement failed:', err.message);
  } finally { client.release(); }
}

async function tick() {
  try {
    await ensurePhase3Schema();
    await ensureGameSchema();
    await ensureCurrentRounds();
    const due = await getPool().query("SELECT id FROM game_rounds WHERE status IN ('open','drawing') AND closes_at <= NOW() ORDER BY closes_at ASC LIMIT 50");
    for (const row of due.rows) await settleRound(row.id);
  } catch (err) { console.error('Game engine tick failed:', err.message); }
}
function startGameEngine() {
  let running = false;
  const run = async () => { if (running) return; running = true; try { await tick(); } finally { running = false; } };
  run();
  const timer = setInterval(run, 1000);
  if (timer.unref) timer.unref();
}
module.exports = { MODES, MAX_STAKE, FEE_BPS, PAYOUTS, ensureGameSchema, startGameEngine, currentPeriod, bettingCloseAt, isWinner, multiplierFor };
