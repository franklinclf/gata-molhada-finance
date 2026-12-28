import type { BalanceNode, BalanceView } from '../../../src/api/balance.ts';
import { placeWithLocks, planLevel, type LevelItem, type LevelOptions } from '../../../src/core/balance-level.ts';

/** The plan after the owner fixed the amount of some classes by hand: the other classes and every line inside them follow. */
export interface EditedPlan {
  classes: BalanceNode[];
  /** Money the classes can take: the contribution plus what is sold. */
  pool: number;
  buy: number;
  /** Half the sum of the distances of the classes from their targets, in percentage points. */
  distanceAfter: number;
  /** The largest distance of a class from its target after, in percentage points. */
  worstAfter: number;
  /** Money no free class can take (every class that takes money is fixed). */
  unplaced: number;
  edited: boolean;
}

const pctOf = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

/** A class takes money when its target is above zero and it is not frozen. */
export const takesMoney = (n: BalanceNode): boolean => n.frozen === null && n.targetPct > 0;

function itemOf(n: BalanceNode): LevelItem {
  return { id: n.id, value: n.current, share: n.targetPct / 100, avoid: n.frozen === 'avoid', keep: n.frozen === 'kept', rest: n.kind === 'rest' };
}

/** The lines inside a class again for a new amount, with the same engine the server uses. */
function replan(lines: BalanceNode[], net: number, parentValue: number, options: LevelOptions): BalanceNode[] {
  if (lines.length === 0) return lines;
  const result = planLevel(lines.map(itemOf), net, options);
  const parentAfter = Math.max(0, parentValue + net);
  return lines.map((n) => {
    const line = result.lines.get(n.id)!;
    const buy = line.phase1 + line.phase2;
    return { ...n, phase1: line.phase1, phase2: line.phase2, buy, sell: line.sell, delta: buy - line.sell, after: line.after, afterPct: pctOf(line.after, parentAfter) };
  });
}

/** `locks`: the amount the owner chose for a class, by class id. With no locks the plan is the server's, untouched. */
export function editPlan(view: BalanceView, locks: Record<string, number>): EditedPlan {
  const pool = view.params.amount + view.totals.sell;
  const ids = Object.keys(locks).filter((id) => view.classes.some((c) => c.id === id && takesMoney(c)));
  const measure = (classes: BalanceNode[], unplaced: number, edited: boolean): EditedPlan => ({
    classes,
    pool,
    buy: classes.reduce((s, c) => s + c.buy, 0),
    distanceAfter: classes.length === 0 ? 0 : classes.reduce((s, c) => s + Math.abs(c.afterPct - c.targetPct), 0) / 2,
    worstAfter: classes.reduce((m, c) => Math.max(m, Math.abs(c.afterPct - c.targetPct)), 0),
    unplaced,
    edited,
  });
  if (ids.length === 0) return measure(view.classes, 0, false);
  const options: LevelOptions = { sell: view.params.sell, bandPp: view.params.tolerancePp, sellTo: view.params.sellTo };
  const placed = placeWithLocks(
    view.classes.map((c) => ({ value: c.current - c.sell, share: takesMoney(c) ? c.targetPct / 100 : 0 })),
    pool,
    view.classes.map((c) => (ids.includes(c.id) ? Math.max(0, Math.round(locks[c.id]!)) : null)),
  );
  const classes = view.classes.map((c, k): BalanceNode => {
    const buy = placed.buys[k]!;
    const net = buy - c.sell;
    const after = c.current + net;
    return {
      ...c,
      phase1: buy,
      phase2: 0,
      buy,
      delta: net,
      after,
      afterPct: pctOf(after, view.afterWealth),
      children: replan(c.children, net, c.current, options),
      views: c.views.map((x) => ({ dimension: x.dimension, lines: replan(x.lines, net, c.current, options) })),
    };
  });
  return measure(classes, placed.unplaced, true);
}

/** The most a class can take by hand: the pool less what the other fixed classes take. */
export function maxFor(view: BalanceView, locks: Record<string, number>, id: string): number {
  const pool = view.params.amount + view.totals.sell;
  const others = Object.entries(locks).reduce((s, [k, v]) => s + (k === id ? 0 : v), 0);
  return Math.max(0, pool - others);
}
