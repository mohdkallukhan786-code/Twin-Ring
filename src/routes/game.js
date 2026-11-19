const router = require('express').Router();
const crypto = require('crypto');
const { getPool, ensurePhase3Schema } = require('../services/database');
const { MODES, MAX_STAKE, FEE_BPS, PAYOUTS, ensureGameSchema, currentPeriod, bettingCloseAt, isWinner, multiplierFor } = require('../services/game-engine');
const { allocateBetCost } = require('../services/wallet-accounting');
const { getSystemSettings } = require('../services/system-settings');

router.use(async (_req, res, next) => {
  try {
    if (!process.env.DATABASE_URL || !getPool()) return res.status(503).json({ error: 'Game is temporarily unavailable.' });
    await ensurePhase3Schema();
    await ensureGameSchema();
    next();
  } catch (err) {
    console.error('Game schema unavailable:', err.message);
    res.status(503).json({ error: 'Game service is not ready yet.' });
  }
});
function requirePlayer(req, res, next) {
  if (!req.session.playerId) return res.status(401).json({ error: 'Please log in before betting.' });
  next();
}
function modeValue(value) { const n = Number(value); return MODES.includes(n) ? n : null; }
function publicRound(row) { const closesAt=new Date(row.closes_at); return { id:String(row.id), periodId:row.period_id, modeSeconds:Number(row.mode_seconds), opensAt:row.opens_at, closesAt:row.closes_at, bettingClosesAt:bettingCloseAt(closesAt), status:row.status, resultNumber:row.result_number === null ? null : Number(row.result_number), resultColour:row.result_colour }; }

router.get('/round', async (req, res) => {
  const mode = modeValue(req.query.mode || 30);
  if (!mode) return res.status(400).json({ error: 'Unsupported game mode.' });
  try {
    const settings = await getSystemSettings();
    if (!settings.gamePeriods[mode]) return res.status(403).json({ error: 'This game period is currently disabled by the administrator.' });
    const p = currentPeriod(mode);
    const r = await getPool().query('SELECT * FROM game_rounds WHERE period_id=$1', [p.periodId]);
    if (!r.rowCount) return res.status(503).json({ error: 'Round is initializing. Please retry shortly.' });
    res.json({ round: publicRound(r.rows[0]), serverTime: new Date().toISOString(), payouts: PAYOUTS, feeBasisPoints: FEE_BPS });
  } catch (err) { console.error('Current round failed:', err.message); res.status(500).json({ error: 'Could not load the current round.' }); }
});

router.get('/history', async (req, res) => {
  const mode = req.query.mode ? modeValue(req.query.mode) : null;
  if (req.query.mode && !mode) return res.status(400).json({ error: 'Unsupported game mode.' });
  try {
    const r = await getPool().query(`SELECT * FROM game_rounds WHERE status='settled' AND ($1::int IS NULL OR mode_seconds=$1) ORDER BY closes_at DESC LIMIT 20`, [mode]);
    res.json({ rounds:r.rows.map(publicRound) });
  } catch (err) { console.error('Round history failed:', err.message); res.status(500).json({ error: 'Could not load game history.' }); }
});

router.post('/bets', requirePlayer, async (req, res) => {
  const mode = modeValue(req.body && req.body.modeSeconds);
  const type = req.body && req.body.betType;
  const selection = String(req.body && req.body.selection !== undefined ? req.body.selection : '');
  const stake = Number(req.body && req.body.stakeVC);
  const key = typeof (req.body && req.body.idempotencyKey) === 'string' ? req.body.idempotencyKey : '';
  const settings = await getSystemSettings();
  if (!mode || !settings.gamePeriods[mode] || !['colour','number','size'].includes(type) || !Number.isSafeInteger(stake) || stake < settings.minBetVC || stake > settings.maxBetVC || !/^[A-Za-z0-9_-]{16,120}$/.test(key)) {
    return res.status(400).json({ error: `Invalid bet. Enabled periods: ${settings.gamePeriods[mode] ? 'yes' : 'no'}; allowed stake: ${settings.minBetVC}–${settings.maxBetVC} VC.` });
  }
  const mult = multiplierFor(type, selection);
  const validSelection = mult && (type !== 'number' || /^(?:[0-9])$/.test(selection)) && (type !== 'size' || ['Big','Small'].includes(selection)) && (type !== 'colour' || ['Green','Red','Violet'].includes(selection));
  if (!validSelection) return res.status(400).json({ error: 'That selection is not supported.' });
  const fee = Math.floor(stake * FEE_BPS / 10000);
  const totalCost = stake + fee;
  if (!Number.isSafeInteger(totalCost) || totalCost > MAX_STAKE + Math.ceil(MAX_STAKE * FEE_BPS / 10000)) return res.status(400).json({ error: 'Bet amount is too large.' });
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT id, player_id, round_id, stake_vc, service_fee_vc, status FROM bets WHERE idempotency_key=$1', [key]);
    if (existing.rowCount) {
      if (String(existing.rows[0].player_id) !== String(req.session.playerId)) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This request key has already been used.' }); }
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This bet request was already processed. Refresh your game before trying again.' });
    }
    const operationsState = await client.query('SELECT paused,reason FROM game_operations_state WHERE mode_seconds=$1 FOR SHARE', [mode]);
    if (operationsState.rows[0]?.paused) { await client.query('ROLLBACK'); return res.status(423).json({ error: 'Betting is temporarily paused for this game mode. Existing rounds will settle normally.' }); }
    const p = currentPeriod(mode);
    const roundResult = await client.query('SELECT * FROM game_rounds WHERE period_id=$1 FOR UPDATE', [p.periodId]);
    if (!roundResult.rowCount || roundResult.rows[0].status !== 'open' || bettingCloseAt(roundResult.rows[0].closes_at).getTime() <= Date.now()) {
      await client.query('ROLLBACK'); return res.status(409).json({ error: 'Betting is closed for this round. Please wait for the next round.' });
    }
    const playerResult = await client.query('SELECT balance_vc FROM players WHERE id=$1 FOR UPDATE', [req.session.playerId]);
    if (!playerResult.rowCount) { await client.query('ROLLBACK'); return res.status(401).json({ error: 'Player account not found. Please log in again.' }); }
    const balance = Number(playerResult.rows[0].balance_vc);
    if (balance < totalCost) { await client.query('ROLLBACK'); return res.status(400).json({ error: `Insufficient virtual coins. This bet costs ${totalCost} VC including the ${fee} VC service fee.` }); }
    const inserted = await client.query(`INSERT INTO bets(player_id,round_id,bet_type,selection,stake_vc,service_fee_vc,idempotency_key,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,'accepted') RETURNING id,round_id,stake_vc,service_fee_vc,status,created_at`, [req.session.playerId, roundResult.rows[0].id, type, selection, stake, fee, key]);
    // Allocate the source lots while their sum still matches the player's
    // pre-bet balance. The player balance is debited immediately afterwards,
    // in this same transaction, so both ledgers commit or roll back together.
    await allocateBetCost(client, req.session.playerId, inserted.rows[0].id, stake, fee);
    const debited = await client.query('UPDATE players SET balance_vc=balance_vc-$1,updated_at=NOW() WHERE id=$2 RETURNING balance_vc', [totalCost, req.session.playerId]);
    if (!debited.rowCount) throw new Error('Player account disappeared during bet placement');
    await client.query(`INSERT INTO coin_transactions(player_id,amount_vc,balance_after_vc,transaction_type,bet_id,idempotency_key)
      VALUES($1,$2,$3,'bet_stake',$4,$7),($1,$5,$6,'bet_service_fee',$4,$8)`,
      [req.session.playerId, -stake, balance - stake, inserted.rows[0].id, -fee, Number(debited.rows[0].balance_vc),
       `bet:${inserted.rows[0].id}:stake`, `bet:${inserted.rows[0].id}:fee`]);
    await client.query('COMMIT');
    res.status(201).json({ ok:true, bet:{id:String(inserted.rows[0].id),periodId:roundResult.rows[0].period_id,betType:type,selection,stakeVC:stake,serviceFeeVC:fee,status:'accepted'}, balanceVC:Number(debited.rows[0].balance_vc), totalCostVC:totalCost });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    if (err.code === '23505') return res.status(409).json({ error: 'This bet request was already processed. Refresh your game.' });
    console.error('Bet submission failed:', err.message);
    res.status(500).json({ error: 'Could not place your bet. No change was confirmed.' });
  } finally { client.release(); }
});

router.get('/my-bets', requirePlayer, async (req, res) => {
  try {
    const r = await getPool().query(`SELECT b.id,b.bet_type,b.selection,b.stake_vc,b.service_fee_vc,b.credited_return_vc,b.status,b.created_at,r.period_id,r.result_number,r.mode_seconds
      FROM bets b JOIN game_rounds r ON r.id=b.round_id WHERE b.player_id=$1 ORDER BY b.created_at DESC LIMIT 50`, [req.session.playerId]);
    res.json({ bets:r.rows.map(b=>({id:String(b.id),betType:b.bet_type,selection:b.selection,stakeVC:Number(b.stake_vc),serviceFeeVC:Number(b.service_fee_vc),creditedReturnVC:Number(b.credited_return_vc),status:b.status,createdAt:b.created_at,periodId:b.period_id,resultNumber:b.result_number===null?null:Number(b.result_number),modeSeconds:Number(b.mode_seconds)})) });
  } catch (err) { console.error('Player bet history failed:', err.message); res.status(500).json({ error: 'Could not load your bet history.' }); }
});
module.exports = router;
