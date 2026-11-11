'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateAdjustment } = require('./wallet-adjustments');

test('wallet adjustment validation accepts a well-formed whole-VC request', () => {
  const result = validateAdjustment({ amountVC: 125, reason: 'Approved support correction', reference: 'SUP-2026-001', idempotencyKey: 'wallet:player1:request01' });
  assert.equal(result.amount, 125);
  assert.equal(result.reason, 'Approved support correction');
  assert.equal(result.reference, 'SUP-2026-001');
});

test('wallet adjustment validation rejects fractional, zero and unsafe amounts', () => {
  for (const amountVC of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '12.5']) {
    assert.throws(() => validateAdjustment({ amountVC, reason: 'Valid reason here', reference: 'REF-1', idempotencyKey: 'wallet:player1:request01' }));
  }
});

test('wallet adjustment validation requires reason, reference and idempotency key', () => {
  assert.throws(() => validateAdjustment({ amountVC: 10, reason: 'no', reference: '', idempotencyKey: 'bad' }));
  assert.throws(() => validateAdjustment({ amountVC: 10, reason: 'A sufficiently long reason', reference: 'REF-1', idempotencyKey: 'bad' }));
});
