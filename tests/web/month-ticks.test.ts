import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monthTicks } from '../../web/src/pages/month-ticks.ts';

const run = (from: string, count: number): string[] => Array.from({ length: count }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

test('monthTicks marks where each month starts and names the year on the first and on January', () => {
  const ticks = monthTicks(run('2026-11-10', 100), 8);
  assert.deepEqual(ticks.map((t) => t.label), ['nov/26', 'dez', 'jan/27', 'fev']);
  assert.equal(ticks[0]!.at, 0);
  assert.ok(ticks.every((t, i) => i === 0 || t.at > ticks[i - 1]!.at));
});

test('monthTicks thins the labels to the maximum and leaves out a month that starts at the edge', () => {
  const days = run('2026-01-01', 365);
  assert.ok(monthTicks(days, 4).length <= 4);
  assert.equal(monthTicks(run('2026-01-20', 13), 8).length, 1);
  assert.deepEqual(monthTicks(['2026-01-01'], 4), []);
});
