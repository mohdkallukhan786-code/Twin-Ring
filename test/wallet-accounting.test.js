const test = require('node:test');
const assert = require('node:assert/strict');
const { allocateBetCost, REQUIREMENT_MULTIPLIERS } = require('../src/services/wallet-accounting');

test('source wagering multipliers preserve the configured source rules', () => {
  assert.equal(REQUIREMENT_MULTIPLIERS.deposit, 2);
  assert.equal(REQUIREMENT_MULTIPLIERS.admin, 2);
  assert.equal(REQUIREMENT_MULTIPLIERS.bonus, 4);
  assert.equal(REQUIREMENT_MULTIPLIERS.referral, 4);
});

function fakeClient({ balance, sourceTotal, lots }) {
  const calls = [];
  const allocationRows = [];
  return {
    calls,
    allocationRows,
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: normalized, params });
      if (normalized.startsWith('SELECT balance_vc FROM players')) {
        return { rows: [{ balance_vc: String(balance) }] };
      }
      if (normalized.startsWith('SELECT COALESCE(SUM(remaining_vc),0)::bigint AS total')) {
        return { rows: [{ total: String(sourceTotal) }] };
      }
      if (normalized.startsWith('SELECT id,source_type,remaining_vc FROM wallet_sources')) {
        return { rows: lots.map(x => ({ ...x })) };
      }
      if (normalized.startsWith('UPDATE wallet_sources SET remaining_vc=remaining_vc-$1')) {
        const lot = lots.find(x => String(x.id) === String(params[1]));
        lot.remaining_vc = String(Number(lot.remaining_vc) - Number(params[0]));
        return { rowCount: 1, rows: [] };
      }
      if (normalized.startsWith('INSERT INTO bet_source_allocations')) {
        allocationRows.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (normalized.startsWith('INSERT INTO wallet_sources')) {
        lots.push({ id: 'reconciled', source_type: 'admin', remaining_vc: String(params[1]) });
        return { rowCount: 1, rows: [] };
      }
      throw new Error(`Unexpected SQL in test: ${normalized}`);
    }
  };
}

test('bet source allocation succeeds when called before the player balance debit', async () => {
  const client = fakeClient({
    balance: 1000,
    sourceTotal: 1000,
    lots: [{ id: '7', source_type: 'deposit', remaining_vc: '1000' }]
  });

  const allocations = await allocateBetCost(client, '12', '99', 100, 2);

  assert.equal(allocations.reduce((sum, part) => sum + part.amountVC, 0), 102);
  assert.equal(Number(client.calls[0].params[0]), 12);
  assert.deepEqual(
    client.calls.filter(call => call.sql.startsWith('UPDATE wallet_sources')).map(call => call.params[0]),
    [100, 2]
  );
  assert.equal(client.calls[2].sql.startsWith('SELECT id,source_type,remaining_vc FROM wallet_sources'), true);
  assert.deepEqual(client.allocationRows, [['99', '7', 100], ['99', '7', 2]]);
  assert.equal(client.calls.filter(call => call.sql.startsWith('INSERT INTO wallet_sources')).length, 0);
});

test('bet source allocation reconciles a positive admin-credit balance gap', async () => {
  const client = fakeClient({ balance: 500, sourceTotal: 0, lots: [] });
  const allocations = await allocateBetCost(client, '12', '99', 100, 2);
  const reconciliation = client.calls.find(call => call.sql.startsWith('INSERT INTO wallet_sources'));
  assert.ok(reconciliation);
  assert.deepEqual(reconciliation.params, ['12', 500, 1000]);
  assert.equal(allocations.reduce((sum, part) => sum + part.amountVC, 0), 102);
  assert.equal(allocations[0].sourceType, 'admin');
});

test('bet route allocates wallet sources before debiting the player balance', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const route = fs.readFileSync(path.join(__dirname, '../src/routes/game.js'), 'utf8');
  const allocation = route.indexOf('await allocateBetCost(client, req.session.playerId, inserted.rows[0].id, stake, fee)');
  const debit = route.indexOf("const debited = await client.query('UPDATE players SET balance_vc=balance_vc-$1");
  assert.notEqual(allocation, -1, 'source allocation call should exist');
  assert.notEqual(debit, -1, 'player balance debit should exist');
  assert.ok(allocation < debit, 'source allocation must precede the player balance debit');
});
