import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../../web/src/pages/allocation-summary.ts';
import type { AllocationView } from '../../web/src/api.ts';

const cls = (name: string, pct: number, adjustedPct: number, outside = false) => ({ id: name, name, pct, adjustedPct, outside });

test('the distance is half the sum of the gaps, the worst class keeps its sign, and the tolerance counts classes on target', () => {
  const view = { classes: [cls('A', 70, 50), cls('B', 20, 30), cls('C', 10, 20), cls('Reserva', 0, 0, true)] } as unknown as AllocationView;
  const s = summarize(view);
  assert.equal(s.distance, 20, '(20 + 10 + 10) / 2');
  assert.deepEqual(s.worst, { name: 'A', delta: 20 });
  assert.equal(s.total, 3, 'a class left outside is not counted');
  assert.equal(s.onTarget, 0);
  assert.equal(summarize(view, 10).onTarget, 2);
});

test('with every class on its target there is no worst class, and with no classes there is nothing', () => {
  const exact = { classes: [cls('A', 50, 50), cls('B', 50, 50)] } as unknown as AllocationView;
  assert.deepEqual(summarize(exact), { distance: 0, onTarget: 2, total: 2, worst: null });
  assert.deepEqual(summarize({ classes: [] } as unknown as AllocationView), { distance: 0, onTarget: 0, total: 0, worst: null });
});
