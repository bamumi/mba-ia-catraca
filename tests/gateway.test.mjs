import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidCardNumber, schedulePayment } from '../src/gateway.mjs';

const instant = 1_800_000_000_000;
const card = (suffix) => `400000000000${suffix}`;
const cases = [
  ['0001', 'approved', 2_000, 5_000],
  ['0002', 'declined', 2_000, 5_000],
  ['0003', 'approved', 30_000, 40_000],
  ['0004', 'declined', 30_000, 40_000],
  ['9999', 'declined', 2_000, 5_000],
];

test('G01: invalid cards never reach the clock or delay sampler', () => {
  const invalid = [
    undefined, null, 4000000000000001, {}, [], new String(card('0001')),
    '', '4'.repeat(15), '4'.repeat(17), '٤'.repeat(16), '４'.repeat(16),
    'x' + '4'.repeat(15), '4000 0000 0000 0001', '4000-0000-0000-0001',
    '4'.repeat(15) + '\n', '4'.repeat(15) + '\0', card('0001') + '\n',
  ];
  const doNotCall = () => assert.fail('dependency called for an invalid card');
  for (const value of invalid) {
    assert.equal(isValidCardNumber(value), false);
    assert.throws(() => schedulePayment(value, { now: doNotCall, chooseDelay: doNotCall }), {
      name: 'TypeError', message: 'Invalid simulated card number',
    });
  }
});

for (const [suffix, decision, lower, upper] of cases) {
  test(`G02/G03: ending ${suffix} returns a synchronous plan at both window boundaries`, () => {
    assert.equal(isValidCardNumber(card(suffix)), true);
    for (const boundary of [lower, upper]) {
      let samples = 0;
      let clockReads = 0;
      const plan = schedulePayment(card(suffix), {
        now: () => { clockReads++; return instant; },
        chooseDelay: (min, max) => {
          samples++;
          assert.deepEqual([min, max], [lower, upper]);
          return boundary;
        },
      });
      assert.deepEqual(plan, { decision, dueAt: instant + boundary });
      assert.equal(samples, 1);
      assert.equal(clockReads, 1);
    }
  });
}

test('G02: default clock and random delay stay inside the specified windows', () => {
  for (const [suffix, decision, lower, upper] of cases) {
    const before = Date.now();
    const plan = schedulePayment(card(suffix));
    const after = Date.now();
    assert.equal(plan.decision, decision);
    assert.ok(plan.dueAt >= before + lower && plan.dueAt <= after + upper);
  }
});

test('invalid injected times cannot produce a plan that can never run', () => {
  for (const delay of [1_999, 5_001, 2_000.5, NaN, '2000']) {
    assert.throws(() => schedulePayment(card('0001'), {
      now: () => instant, chooseDelay: () => delay,
    }), RangeError);
  }
  for (const timestamp of [NaN, Infinity, 0.5, '0', Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => schedulePayment(card('0001'), {
      now: () => timestamp, chooseDelay: () => 2_000,
    }), RangeError);
  }
});
