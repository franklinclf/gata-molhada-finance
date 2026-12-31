import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeTyped, type ExpectedPayout, type TypedPayout } from '../../src/api/proceeds.ts';

const payout = (code: string, amount: number, day = '2026-03-20', kind: ExpectedPayout['kind'] = 'dividend') => ({ code, name: null, day, estimated: false, amount, units: 10, perUnit: amount / 10, kind });
const typed = (id: string, code: string, amount: number, day = '2026-03-20', kind: TypedPayout['kind'] = 'dividend'): TypedPayout => ({ id, code, amount, day, kind });
const merge = (payouts: ReturnType<typeof payout>[], manual: TypedPayout[]) => {
  const { confirmed, free } = mergeTyped(payouts, manual, 0.175);
  return { confirmed: confirmed.map((c) => [c.code, c.amount, c.typed?.id ?? null, c.computed]), free: free.map((e) => e.id) };
};

test('a few cents of rounding and a few days apart are the same money, with the owner\'s figure', () => {
  assert.deepEqual(merge([payout('ABCD3', 362)], [typed('a', 'ABCD3', 361, '2026-03-27')]), { confirmed: [['ABCD3', 361, 'a', 362]], free: [] });
  assert.deepEqual(merge([payout('ABCD3', 362)], [typed('a', 'ABCD3', 359, '2026-03-21')]).free, ['a']);
  // Another month, further than a few days: two payments.
  assert.deepEqual(merge([payout('ABCD3', 362, '2026-04-20')], [typed('a', 'ABCD3', 362, '2026-03-20')]).free, ['a']);
  // The same figure typed under another kind is still the same money.
  assert.deepEqual(merge([payout('ABCD3', 362)], [typed('a', 'ABCD3', 362, '2026-03-20', 'jcp')]), { confirmed: [['ABCD3', 362, 'a', null]], free: [] });
  // With another figure too, it is another payment.
  assert.deepEqual(merge([payout('ABCD3', 362)], [typed('a', 'ABCD3', 500, '2026-03-20', 'jcp')]).free, ['a']);
});

test('gross JCP, parts of one day and another amount on the same day', () => {
  assert.deepEqual(merge([payout('ABCD3', 825, '2026-03-20', 'jcp')], [typed('a', 'ABCD3', 1000, '2026-03-20', 'jcp')]), { confirmed: [['ABCD3', 825, 'a', null]], free: [] });
  assert.deepEqual(merge([payout('ABCD3', 100), payout('ABCD3', 150)], [typed('a', 'ABCD3', 251)]), { confirmed: [['ABCD3', 251, 'a', 250]], free: [] });
  assert.deepEqual(merge([payout('ABCD3', 140)], [typed('a', 'ABCD3', 410)]), { confirmed: [['ABCD3', 410, 'a', 140]], free: [] });
});

test('the surest pair is taken first', () => {
  const out = merge([payout('ABCD3', 100), payout('ABCD3', 500)], [typed('a', 'ABCD3', 500), typed('b', 'ABCD3', 101)]);
  assert.deepEqual(out.confirmed.sort((x, y) => Number(x[1]) - Number(y[1])), [['ABCD3', 101, 'b', 100], ['ABCD3', 500, 'a', null]]);
});
