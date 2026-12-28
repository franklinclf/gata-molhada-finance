import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BalanceNode, BalanceView } from '../../src/api/balance.ts';
import { editPlan, maxFor } from '../../web/src/pages/balance-edit.ts';

const node = (id: string, current: number, targetPct: number, buy: number, extra: Partial<BalanceNode> = {}): BalanceNode => ({
  id, name: id, kind: 'class', current, currentPct: 0, targetPct, targetValue: 0, phase1: buy, phase2: 0, buy, sell: 0, delta: buy,
  after: current + buy, afterPct: 0, frozen: null, children: [], views: [], ...extra,
});

// Invented portfolio: 1000 held, 1000 put in. Targets 50/30/20 of 2000: 1000, 600, 400.
function view(): BalanceView {
  const a = node('a', 600, 50, 400, {
    children: [node('a1', 300, 50, 200, { kind: 'asset' }), node('a2', 300, 50, 200, { kind: 'asset' })],
  });
  const classes = [a, node('b', 300, 30, 300), node('c', 100, 20, 300), node('z', 0, 0, 0, { frozen: 'zero' })];
  for (const c of classes) c.afterPct = (c.after / 2000) * 100;
  return {
    params: { amount: 1000, monthly: null, months: 0, returnPct: 0, tolerancePp: 2, wealth: null, sell: false, sellTo: 'edge' },
    afterWealth: 2000, totals: { buy: 1000, sell: 0, phase1: 1000, phase2: 0, turnoverPct: 0, distanceBefore: 0, distanceAfter: 0 }, classes,
  } as unknown as BalanceView;
}

test('with nothing set by hand the plan is the one the server sent', () => {
  const v = view();
  const plan = editPlan(v, {});
  assert.equal(plan.edited, false);
  assert.equal(plan.classes, v.classes);
  assert.equal(plan.buy, 1000);
  assert.equal(plan.pool, 1000);
});

test('a class set by hand keeps its amount, the free ones share the rest by their gaps, and the lines inside follow', () => {
  const plan = editPlan(view(), { a: 100 });
  const by = Object.fromEntries(plan.classes.map((c) => [c.id, c]));
  assert.equal(by['a']!.buy, 100);
  // b lacks 300 and c 300 at 2000: the 900 left closes both and the 300 over is split by their targets (30/20).
  assert.equal(by['b']!.buy, 480);
  assert.equal(by['c']!.buy, 420);
  assert.equal(by['z']!.buy, 0, 'a class without a target takes nothing');
  assert.equal(plan.buy, 1000);
  assert.deepEqual(by['a']!.children.map((x) => x.buy), [50, 50]);
  assert.equal(Math.round(by['a']!.afterPct * 10) / 10, 35);
  assert.ok(plan.worstAfter > 0);
});

test('every class that takes money set by hand: what is left has no place, and each slider stops at what the others leave', () => {
  const v = view();
  const plan = editPlan(v, { a: 200, b: 200, c: 200 });
  assert.equal(plan.unplaced, 400);
  assert.equal(maxFor(v, { a: 200, b: 200, c: 200 }, 'a'), 600);
  assert.equal(maxFor(v, { a: 900, b: 300 }, 'c'), 0);
});
