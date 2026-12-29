import { test } from 'node:test';
import assert from 'node:assert/strict';
import { along, payoffRows, spaced, yearTicks } from '../../web/src/timeline.ts';

test('days sit on the axis in proportion to the time between them', () => {
  assert.equal(along('2027-01-01', '2027-01-01', '2029-01-01'), 0);
  assert.equal(along('2029-01-01', '2027-01-01', '2029-01-01'), 1);
  assert.ok(Math.abs(along('2028-01-01', '2027-01-01', '2029-01-01') - 0.5) < 0.01);
  assert.equal(along('2030-01-01', '2027-01-01', '2029-01-01'), 1, 'never off the axis');
  assert.deepEqual(yearTicks('2026-12-29', '2029-03-01').map((t) => t.year), ['2027', '2028', '2029']);
  assert.deepEqual(yearTicks('2027-02-01', '2027-03-01'), []);
});

test('labels that would collide are left out, keeping the leftmost', () => {
  assert.deepEqual([...spaced([50, 0, 30, 100], 40)], [1, 0, 3]);
  assert.deepEqual([...spaced([0, 100], 40)], [0, 1]);
});

test('each purchase shows its unpaid installments by month, the one that ends first on top', () => {
  const slot = (cycle: string, status: string) => ({ cycle, status });
  const rows = payoffRows([
    { id: 'long', remaining: 300, lastCycle: '2027-03', slots: [slot('2027-01', 'open'), slot('2027-02', 'future'), slot('2027-03', 'future')] },
    { id: 'short', remaining: 100, lastCycle: '2027-01', slots: [slot('2026-12', 'paid'), slot('2027-01', 'billed')] },
  ], ['2027-01', '2027-02']);
  assert.deepEqual(rows.map((r) => [r.purchase.id, r.cells.map((c) => c?.status ?? null)]), [['short', ['billed', null]], ['long', ['open', 'future']]]);
});
