const test = require('node:test');
const assert = require('node:assert/strict');
const databasePath = require.resolve('../src/services/database');
require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: { getPool: () => null, ensurePhase3Schema: async () => {} } };
const { MODES, currentPeriod, isWinner, multiplierFor } = require('../src/services/game-engine');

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
