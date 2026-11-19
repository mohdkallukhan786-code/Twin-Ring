const test = require('node:test');
const assert = require('node:assert/strict');
const databasePath = require.resolve('../src/services/database');
require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: { getPool: () => null, ensurePhase3Schema: async () => {} } };
const { MODES, currentPeriod, bettingCloseAt, isWinner, multiplierFor } = require('../src/services/game-engine');

test('supports only the four configured round lengths', () => {
  assert.deepEqual(MODES, [30, 60, 180, 300]);
});

test('round periods are stable within a mode interval and unique across intervals', () => {
  const a = currentPeriod(30, 90_000);
  const b = currentPeriod(30, 119_999);
  const c = currentPeriod(30, 120_000);
  assert.equal(a.periodId, b.periodId);
  assert.notEqual(b.periodId, c.periodId);
  assert.equal(new Date(a.closesAt).getTime() - new Date(a.opensAt).getTime(), 30_000);
});

test('number and size bets resolve against the server result', () => {
  assert.equal(isWinner({ bet_type: 'number', selection: '7' }, 7), true);
  assert.equal(isWinner({ bet_type: 'number', selection: '7' }, 6), false);
  assert.equal(isWinner({ bet_type: 'size', selection: 'Big' }, 5), true);
  assert.equal(isWinner({ bet_type: 'size', selection: 'Small' }, 4), true);
  assert.equal(isWinner({ bet_type: 'size', selection: 'Big' }, 4), false);
});

test('colour bets preserve the configured overlapping violet outcomes', () => {
  assert.equal(isWinner({ bet_type: 'colour', selection: 'Violet' }, 0), true);
  assert.equal(isWinner({ bet_type: 'colour', selection: 'Violet' }, 5), true);
  assert.equal(isWinner({ bet_type: 'colour', selection: 'Red' }, 0), true);
  assert.equal(isWinner({ bet_type: 'colour', selection: 'Green' }, 5), true);
  assert.equal(isWinner({ bet_type: 'colour', selection: 'Violet' }, 4), false);
});

test('payout multipliers match the current game configuration', () => {
  assert.equal(multiplierFor('colour', 'Green'), 2);
  assert.equal(multiplierFor('colour', 'Red'), 2);
  assert.equal(multiplierFor('colour', 'Violet'), 4.5);
  assert.equal(multiplierFor('number', '0'), 9);
  assert.equal(multiplierFor('size', 'Small'), 2);
  assert.equal(multiplierFor('unsupported', 'x'), null);
});

const { splitFifo, proportionalShares } = require('../src/services/wallet-accounting');

test('FIFO funding consumes the oldest source first and rejects shortages', () => {
  const lots = [
    { id: 1, source_type: 'deposit', remaining_vc: 100 },
    { id: 2, source_type: 'bonus', remaining_vc: 80 },
    { id: 3, source_type: 'winnings', remaining_vc: 50 }
  ];
  assert.deepEqual(splitFifo(lots, 150).map(x => [x.sourceId, x.amountVC]), [[1,100],[2,50]]);
  assert.throws(() => splitFifo(lots, 231), /Insufficient/);
});

test('winning payout is attributed proportionally with integer remainder preserved', () => {
  const shares = proportionalShares([
    { sourceId: 1, amountVC: 100 },
    { sourceId: 2, amountVC: 200 }
  ], 600);
  assert.deepEqual(shares.map(x => x.payoutShareVC), [200,400]);
  assert.equal(shares.reduce((n, x) => n + x.payoutShareVC, 0), 600);
});


test('betting cutoff is exactly five seconds before round settlement', () => {
  const close = new Date('2026-11-18T10:00:00.000Z');
  assert.equal(bettingCloseAt(close).toISOString(), '2026-11-18T09:59:55.000Z');
  assert.equal(bettingCloseAt(close).getTime(), close.getTime() - 5000);
});
