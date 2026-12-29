import type { BalanceNode } from '../../../src/api/balance.ts';
import { fitLots } from '../../../src/core/lots.ts';
import type { EditedPlan } from './balance-edit.ts';

export type LotPlan = EditedPlan & { /** Money no whole unit or minimum could take. */ left: number };

const pctOf = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

/**
 * The plan in what can really be traded: each line inside a class (or the class itself when it has none) buys and sells whole units.
 * The other divisions of a class are left out, since their figures are of the unrounded plan.
 */
export function inLots(plan: EditedPlan, contribution: number, afterWealth: number): LotPlan {
  const leaves = plan.classes.flatMap((c) => (c.children.length > 0 ? c.children : [c]));
  const sells = new Map(leaves.map((l) => [l.id, l.unit ? Math.floor(l.sell / l.unit + 1e-9) * l.unit : l.sell]));
  const pool = contribution + [...sells.values()].reduce((s, v) => s + v, 0);
  const fitted = fitLots(leaves.map((l) => ({ want: l.buy, unit: l.unit, min: l.min })), pool);
  const bought = new Map(leaves.map((l, i) => [l.id, fitted.buys[i]!]));
  const set = (n: BalanceNode, buy: number, sell: number, parentAfter: number): BalanceNode => {
    const after = n.current + buy - sell;
    return { ...n, buy, sell, delta: buy - sell, after, afterPct: pctOf(after, parentAfter) };
  };
  const classes = plan.classes.map((c) => {
    const own = c.children.length > 0 ? c.children : [c];
    const buy = own.reduce((s, l) => s + bought.get(l.id)!, 0);
    const sell = own.reduce((s, l) => s + sells.get(l.id)!, 0);
    const next = set(c, buy, sell, afterWealth);
    return { ...next, children: c.children.map((l) => set(l, bought.get(l.id)!, sells.get(l.id)!, next.after)), views: [] };
  });
  return {
    ...plan,
    classes,
    buy: classes.reduce((s, c) => s + c.buy, 0),
    distanceAfter: classes.reduce((s, c) => s + Math.abs(c.afterPct - c.targetPct), 0) / 2,
    worstAfter: classes.reduce((m, c) => Math.max(m, Math.abs(c.afterPct - c.targetPct)), 0),
    left: fitted.left,
  };
}
