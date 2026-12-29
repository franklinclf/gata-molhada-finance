import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel, groupByDay } from '../../web/src/pages/tx-days.ts';

const row = (id: string, at: string, amount: number, state = 'confirmed', estimated?: true) => ({ id, occurredAt: at, amount, state, ...(estimated ? { estimated } : {}) });

test('a day is called Hoje, Ontem, or by its weekday and date, with the year only when it is not this one', () => {
  assert.equal(dayLabel('2026-12-28', '2026-12-28'), 'Hoje');
  assert.equal(dayLabel('2026-12-27', '2026-12-28'), 'Ontem');
  assert.equal(dayLabel('2026-12-24', '2026-12-28'), 'qui, 24/12');
  assert.equal(dayLabel('2025-12-24', '2026-12-28'), 'qua, 24/12/2025');
  assert.equal(dayLabel('2026-12-31', '2027-01-01'), 'Ontem', 'across the year');
});

test('rows are grouped by local day in the order they come, and the net leaves out what does not count', () => {
  const rows = [
    row('a', '2026-12-28T12:00:00Z', -1000),
    row('b', '2026-12-28T02:30:00Z', -500), // 23:30 of the 27th in Brazil
    row('c', '2026-12-27T20:00:00Z', 2500),
    row('d', '2026-12-27T15:00:00Z', -300, 'ignored'),
    row('e', '2026-12-27T14:00:00Z', -200, 'stale_pending'),
    row('f', '2026-12-27T13:00:00Z', -700, 'confirmed', true),
    row('g', '2026-12-20T13:00:00Z', -100),
  ];
  const groups = groupByDay(rows, '2026-12-28');
  assert.deepEqual(groups.map((g) => [g.day, g.label, g.items.map((i) => i.id), g.net]), [
    ['2026-12-28', 'Hoje', ['a'], -1000],
    ['2026-12-27', 'Ontem', ['b', 'c', 'd', 'e', 'f'], -500 + 2500],
    ['2026-12-20', 'dom, 20/12', ['g'], -100],
  ]);
  assert.deepEqual(groupByDay([], '2026-12-28'), []);
});
