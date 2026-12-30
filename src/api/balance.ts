import { activeInvestments } from './investments.ts';
import { readLots } from './lots.ts';
import { readQuotes } from './quote-cache.ts';
import type { Store } from '../store/store.ts';
import { adjustedTargets, allocationView, readPlan, type AllocationResult, type AllocationView, type AssetView, type ClassView, type PlanClass } from './allocation.ts';
import { monthlyGoalOf } from './investments.ts';
import { planLevel, type LevelItem, type LevelLine, type LevelOptions, type LevelResult } from '../core/balance-level.ts';

export { apportion, planLevel, type LevelItem, type LevelLine, type LevelOptions, type LevelResult } from '../core/balance-level.ts';

/**
 * Balancing: what to buy (and, when the owner allows it, sell) to bring the portfolio to its targets, level by level
 * (class, then the assets or the values of a division inside it), what a contribution does, and how the weights move month by month.
 * Money in cents.
 */
export interface BalanceParams {
  /** Put in now. */
  amount: number;
  /** Put in every month in the projection. Null: the monthly goal of the investments, when set. */
  monthly: number | null;
  months: number;
  /** Yearly return of the whole portfolio in the projection, in percent. */
  returnPct: number;
  /** A line this many percentage points (or less) from its target counts as on target, and selling stops at this distance. */
  tolerancePp: number;
  /** Look at the targets for another portfolio value. */
  wealth: number | null;
  /** Selling is allowed: what is above its target pays for what is below. */
  sell: boolean;
  /** When selling: down to the edge of the tolerance, or all the way to the target. */
  sellTo: 'edge' | 'target';
}

export const MAX_MONTHS = 240;
const MAX_MONEY = 100_000_000_000;

/** The parameters from a query, checked. Everything is optional. */
export function parseBalanceParams(get: (name: string) => string | null): AllocationResult<BalanceParams> {
  const bad = (error: string): AllocationResult<BalanceParams> => ({ ok: false, status: 400, error });
  const cents = (name: string): number | null | 'bad' => {
    const raw = get(name);
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= MAX_MONEY ? n : 'bad';
  };
  const amount = cents('amount');
  const monthly = cents('monthly');
  const wealth = cents('wealth');
  if (amount === 'bad' || monthly === 'bad' || wealth === 'bad') return bad('amount, monthly and wealth must be whole cents');
  const read = (name: string, fallback: number, min: number, max: number): number | null => {
    const raw = get(name);
    if (raw === null || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  const months = read('months', 0, 0, MAX_MONTHS);
  const returnPct = read('return', 0, -50, 100);
  const tolerancePp = read('tolerance', 2, 0, 50);
  if (months === null || !Number.isInteger(months)) return bad(`months must be a whole number from 0 to ${MAX_MONTHS}`);
  if (returnPct === null) return bad('return must be a percentage from -50 to 100');
  if (tolerancePp === null) return bad('tolerance must be from 0 to 50 percentage points');
  const sell = get('sell');
  if (sell !== null && sell !== '' && sell !== '0' && sell !== '1') return bad('sell must be 0 or 1');
  const sellTo = get('sellTo') ?? 'edge';
  if (sellTo !== 'edge' && sellTo !== 'target') return bad('sellTo must be edge or target');
  return { ok: true, value: { amount: amount ?? 0, monthly, months, returnPct, tolerancePp, wealth, sell: sell === '1', sellTo } };
}

// The engine for one level lives in src/core/balance-level.ts, so the panel can run it too.

// ---------------------------------------------------------------------------------------------
// The view.

export type Warning =
  | { code: 'targetsBelow100'; nodeId?: string; value: number }
  | { code: 'targetsAbove100'; nodeId?: string; value: number }
  | { code: 'frozenOverTarget'; nodeId: string }
  | { code: 'inactiveHeld'; nodeId: string }
  | { code: 'noTargetsInClass'; nodeId: string }
  | { code: 'newAssets'; nodeId: string; value: number }
  | { code: 'amountBelowBuyOnly'; value: number }
  | { code: 'blockerZeroTarget'; nodeId: string }
  | { code: 'unplaced'; nodeId?: string; value: number }
  | { code: 'capRedistributed'; nodeId: string };

export interface BalanceNode {
  id: string;
  name: string;
  kind: 'class' | 'value' | 'asset' | 'rest';
  current: number;
  /** Share of the parent now, in percent. */
  currentPct: number;
  /** Share of the parent the target gives it, in percent. */
  targetPct: number;
  targetValue: number;
  /** Bought to balance (phase 1) and bought beyond that (phase 2). */
  phase1: number;
  phase2: number;
  buy: number;
  sell: number;
  /** Positive: buy. Negative: sell. */
  delta: number;
  after: number;
  /** Share of the parent after, in percent. */
  afterPct: number;
  frozen: 'avoid' | 'zero' | 'kept' | null;
  inactive?: boolean;
  capped?: boolean;
  /** Price of one unit (typed, or from the position of a traded asset) and smallest first purchase, in cents. */
  unit?: number;
  min?: number;
  /** An asset on the list the owner does not hold yet. */
  isNew?: boolean;
  /** What this level is split by: the listed assets, or the name of a division. */
  split?: string;
  children: BalanceNode[];
  /** The same money seen by other divisions of the class (sector, indexer...), each on its own. */
  views: Array<{ dimension: string; lines: BalanceNode[] }>;
}

export interface ProjectionPoint {
  month: number;
  wealth: number;
  /** Share of each class in the analysis at the end of the month. */
  pct: Record<string, number>;
  /** Largest distance, in percentage points, of a class from its target. */
  worst: number;
}

export interface Projection {
  monthly: number;
  points: ProjectionPoint[];
  /** The first month every class is on target, or null when it is not reached in the period. */
  reachedAt: number | null;
  /** The month each class with a minimum value starts to count, when it does in the period. */
  activations: Array<{ classId: string; name: string; month: number }>;
  classes: Array<{ id: string; name: string }>;
  /** Total put in over the period, and total sold (only when selling is allowed). */
  contributed: number;
  sold: number;
}

export interface BalanceView {
  generatedAt: string;
  configured: boolean;
  wealth: number;
  params: BalanceParams;
  /** The portfolio after the contribution made now. */
  afterWealth: number;
  classes: BalanceNode[];
  totals: {
    buy: number;
    sell: number;
    phase1: number;
    phase2: number;
    /** What is sold, as a share of the portfolio. */
    turnoverPct: number;
    /** Half the sum of the distances of the classes from their targets, in percentage points: the share that has to change hands. */
    distanceBefore: number;
    distanceAfter: number;
  };
  /** Reaching the targets by buying only. */
  buyOnly: {
    /** What it takes to put in so that no class is above its target. Null when some class can never get there by buying. */
    contribution: number | null;
    /** Classes with a target of zero (or none) that hold something: only selling takes them there. */
    blockers: Array<{ classId: string; name: string; value: number }>;
    /** Months of the monthly amount it takes, when there is one. */
    months: number | null;
  };
  /** The targets, adjusted, at the portfolio value asked for (or at today's). */
  scenario: { wealth: number; classes: Array<{ classId: string; name: string; targetPct: number; adjustedPct: number; inactive: boolean; capped: boolean }> };
  warnings: Warning[];
  projection: Projection | null;
}

const pctOf = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

function node(id: string, name: string, kind: BalanceNode['kind'], item: LevelItem, line: LevelLine, parentValue: number, parentAfter: number, extra: Partial<BalanceNode> = {}): BalanceNode {
  const buy = line.phase1 + line.phase2;
  return {
    id, name, kind, current: item.value, currentPct: pctOf(item.value, parentValue), targetPct: line.targetShare * 100, targetValue: Math.round(line.targetShare * parentAfter),
    phase1: line.phase1, phase2: line.phase2, buy, sell: line.sell, delta: buy - line.sell, after: line.after, afterPct: pctOf(line.after, parentAfter),
    frozen: line.frozen, children: [], views: [], ...extra,
  };
}

interface Leaf {
  item: LevelItem;
  name: string;
  kind: BalanceNode['kind'];
  extra: Partial<BalanceNode>;
}

/** The lines inside a class when it is split by its listed assets: recommended ones with their weight, the ones to avoid, and the rest. */
function assetLeaves(c: ClassView): Leaf[] | null {
  const recommended = c.assets.filter((a): a is AssetView & { weightPct: number } => a.status === 'recommended' && a.weightPct !== null && a.weightPct > 0);
  if (recommended.length === 0) return null;
  const avoid = c.assets.filter((a) => a.status === 'avoid' && a.value > 0);
  const listedValue = [...recommended, ...avoid].reduce((s, a) => s + a.value, 0);
  const weights = recommended.reduce((s, a) => s + a.weightPct, 0);
  const leaves: Leaf[] = [
    ...recommended.map((a): Leaf => ({ item: { id: a.id, value: a.value, share: a.weightPct / 100 }, name: a.code, kind: 'asset', extra: a.held ? {} : { isNew: true } })),
    ...avoid.map((a): Leaf => ({ item: { id: a.id, value: a.value, share: 0, avoid: true }, name: a.code, kind: 'asset', extra: {} })),
  ];
  const restValue = Math.max(0, c.value - listedValue);
  const restShare = Math.max(0, 1 - weights / 100);
  if (restValue > 0 || restShare > 1e-9) leaves.push({ item: { id: `${c.id}:rest`, value: restValue, share: restShare, rest: true }, name: 'Sem meta própria', kind: 'rest', extra: {} });
  return leaves;
}

/** The lines inside a class when it is split by the values of one division that has targets. */
function valueLeaves(c: ClassView, dimensionId: string): Leaf[] {
  const d = c.dimensions.find((x) => x.id === dimensionId)!;
  const targeted = d.values.filter((v) => v.id !== null && v.targetPct !== null);
  const targetSum = targeted.reduce((s, v) => s + (v.targetPct ?? 0), 0);
  const leaves: Leaf[] = targeted.map((v) => ({ item: { id: v.id!, value: v.value, share: (v.targetPct ?? 0) / 100 }, name: v.name, kind: 'value', extra: {} }));
  const restValue = d.values.filter((v) => v.id === null || v.targetPct === null).reduce((s, v) => s + v.value, 0);
  const restShare = Math.max(0, 1 - targetSum / 100);
  if (restValue > 0 || restShare > 1e-9) leaves.push({ item: { id: `${c.id}:${dimensionId}:rest`, value: restValue, share: restShare, rest: true }, name: 'Sem meta própria', kind: 'rest', extra: {} });
  return leaves;
}

function leafNodes(leaves: Leaf[], net: number, parentValue: number, options: LevelOptions): { nodes: BalanceNode[]; result: LevelResult } {
  const result = planLevel(leaves.map((l) => l.item), net, options);
  const parentAfter = Math.max(0, parentValue + net);
  return { nodes: leaves.map((l) => node(l.item.id, l.name, l.kind, l.item, result.lines.get(l.item.id)!, parentValue, parentAfter, l.extra)), result };
}

const TRADED = new Set(['STOCK', 'REAL_ESTATE_FUND', 'BDR', 'ETF']);

/** Puts on each line what is known of how it can be bought: what the owner typed wins over the price of a position of that ticker. */
function withLots(store: Store, classes: BalanceNode[]): BalanceNode[] {
  const price = new Map<string, number>();
  for (const p of activeInvestments(store).visible) {
    if (p.code && p.quantity && p.quantity > 0 && (TRADED.has(p.subtype ?? '') || p.type === 'ETF')) price.set(p.code.trim().toUpperCase(), Math.round(p.balance / p.quantity));
  }
  // The market price is newer than the one the position was last read with.
  for (const [ticker, quote] of Object.entries(readQuotes(store))) price.set(ticker, quote.price);
  const typed = readLots(store);
  const set = (n: BalanceNode): BalanceNode => {
    const unit = typed[n.id]?.unit ?? (n.kind === 'asset' ? price.get(n.name.trim().toUpperCase()) : undefined);
    const min = typed[n.id]?.min;
    return { ...n, ...(unit ? { unit } : {}), ...(min ? { min } : {}), children: n.children.map(set) };
  };
  return classes.map(set);
}

export function balanceView(store: Store, now: Date, params: BalanceParams): BalanceView {
  const view: AllocationView = allocationView(store, now);
  const plan = readPlan(store);
  const live = view.classes.filter((c) => !c.outside);
  const options: LevelOptions = { sell: params.sell, bandPp: params.tolerancePp, sellTo: params.sellTo };
  const afterWealth = view.wealth + params.amount;
  const targets = adjustedTargets(plan.classes, afterWealth);
  const warnings: Warning[] = [];

  const classItems: LevelItem[] = live.map((c) => {
    const t = targets.get(c.id);
    const inactive = t?.inactive ?? false;
    return { id: c.id, value: c.value, share: (t?.pct ?? 0) / 100, keep: inactive };
  });
  const level = planLevel(classItems, params.amount, options);
  const targetSum = classItems.reduce((s, i) => s + i.share, 0) * 100;
  if (live.length > 0 && targetSum < 99.99) warnings.push({ code: 'targetsBelow100', value: targetSum });
  if (targetSum > 100.01) warnings.push({ code: 'targetsAbove100', value: targetSum });

  const classes: BalanceNode[] = live.map((c, k) => {
    const item = classItems[k]!;
    const line = level.lines.get(c.id)!;
    const t = targets.get(c.id);
    const n = node(c.id, c.name, 'class', item, line, view.wealth, afterWealth, { inactive: t?.inactive ?? false, capped: t?.capped ?? false });
    if (t?.capped) warnings.push({ code: 'capRedistributed', nodeId: c.id });
    if (t?.inactive && c.value > 0) warnings.push({ code: 'inactiveHeld', nodeId: c.id });
    if (line.frozen === 'zero' && c.value > 0) warnings.push({ code: 'blockerZeroTarget', nodeId: c.id });
    const net = line.phase1 + line.phase2 - line.sell;
    // Inside the class: the listed assets when it has recommended ones, else the values of the first division that has targets.
    const leaves = assetLeaves(c);
    const driving = c.dimensions.find((d) => d.values.some((v) => v.id !== null && v.targetPct !== null));
    const chosen = leaves ?? (driving ? valueLeaves(c, driving.id) : null);
    if (chosen === null) {
      if (c.value > 0 || net > 0) warnings.push({ code: 'noTargetsInClass', nodeId: c.id });
    } else {
      const inner = leafNodes(chosen, net, c.value, options);
      n.children = inner.nodes;
      n.split = leaves ? 'Ativos' : driving!.name;
      if (inner.result.unplaced > 0) warnings.push({ code: 'unplaced', nodeId: c.id, value: inner.result.unplaced });
      const fresh = inner.nodes.filter((x) => x.isNew && x.buy > 0).length;
      if (fresh > 0) warnings.push({ code: 'newAssets', nodeId: c.id, value: fresh });
    }
    // The other divisions of the class show the same money by their own targets.
    for (const d of c.dimensions) {
      if (d.id === driving?.id && leaves === null) continue;
      if (!d.values.some((v) => v.id !== null && v.targetPct !== null)) continue;
      n.views.push({ dimension: d.name, lines: leafNodes(valueLeaves(c, d.id), net, c.value, options).nodes });
    }
    if (!params.sell && line.sell === 0 && line.after > Math.round(line.targetShare * afterWealth) + Math.round((params.tolerancePp / 100) * afterWealth) && line.targetShare > 0 && c.value > 0) warnings.push({ code: 'frozenOverTarget', nodeId: c.id });
    return n;
  });

  const monthly = params.monthly ?? monthlyGoalOf(store);
  const valueOf = (id: string) => view.classes.find((c) => c.id === id)?.value ?? 0;
  const bo = buyOnly(plan.classes, valueOf, view.wealth, monthly);
  if (!params.sell && bo.contribution !== null && bo.contribution > params.amount && view.wealth > 0) warnings.push({ code: 'amountBelowBuyOnly', value: bo.contribution - params.amount });
  const unplacedTotal = level.unplaced;
  if (unplacedTotal > 0) warnings.push({ code: 'unplaced', value: unplacedTotal });

  const sum = (f: (n: BalanceNode) => number) => classes.reduce((s, n) => s + f(n), 0);
  const distance = (pct: (n: BalanceNode) => number) => (live.length === 0 ? 0 : classes.reduce((s, n) => s + Math.abs(pct(n) - n.targetPct), 0) / 2);
  const scenarioWealth = params.wealth ?? view.wealth;
  const scenarioTargets = adjustedTargets(plan.classes, scenarioWealth);
  const heldByClass = new Map(live.map((c) => [c.id, c.value]));
  return {
    generatedAt: now.toISOString(),
    configured: view.configured,
    wealth: view.wealth,
    params: { ...params, monthly },
    afterWealth,
    classes: withLots(store, classes),
    totals: {
      buy: sum((n) => n.buy), sell: sum((n) => n.sell), phase1: sum((n) => n.phase1), phase2: sum((n) => n.phase2),
      turnoverPct: pctOf(sum((n) => n.sell), view.wealth),
      distanceBefore: distance((n) => pctOf(n.current, afterWealth)),
      distanceAfter: distance((n) => n.afterPct),
    },
    buyOnly: bo,
    scenario: {
      wealth: scenarioWealth,
      classes: plan.classes.filter((c) => !c.outside).map((c) => ({ classId: c.id, name: c.name, targetPct: c.targetPct, adjustedPct: scenarioTargets.get(c.id)?.pct ?? 0, inactive: scenarioTargets.get(c.id)?.inactive ?? false, capped: scenarioTargets.get(c.id)?.capped ?? false })),
    },
    warnings,
    projection: params.months > 0 && view.wealth > 0 ? project(plan.classes, heldByClass, view.wealth, { monthly: monthly ?? 0, months: params.months, returnPct: params.returnPct, tolerancePp: params.tolerancePp, sell: params.sell, sellTo: params.sellTo }) : null,
  };
}

/**
 * Month by month: the portfolio grows by the yearly return, the monthly amount goes through the same level engine as a contribution made now
 * (so the two never disagree), and the targets are worked out again for the new size, so a class with a minimum value starts to count
 * when the portfolio gets there. Every position is taken to earn the same return: it shows how the weights move, not what will be earned.
 */
export function project(classes: PlanClass[], values: Map<string, number>, wealth: number, params: { monthly: number; months: number; returnPct: number; tolerancePp: number; sell?: boolean; sellTo?: 'edge' | 'target' }): Projection {
  const live = classes.filter((c) => !c.outside);
  const held = new Map(live.map((c) => [c.id, values.get(c.id) ?? 0]));
  const growth = Math.pow(1 + params.returnPct / 100, 1 / 12);
  const options: LevelOptions = { sell: params.sell ?? false, bandPp: params.tolerancePp, sellTo: params.sellTo ?? 'edge' };
  const points: ProjectionPoint[] = [];
  const activations: Projection['activations'] = [];
  let reachedAt: number | null = null;
  let wasInactive = new Set(live.filter((c) => adjustedTargets(classes, wealth).get(c.id)?.inactive).map((c) => c.id));
  let total = wealth;
  let sold = 0;
  for (let month = 1; month <= params.months; month++) {
    for (const [id, v] of held) held.set(id, v * growth);
    total = [...held.values()].reduce((s, v) => s + v, 0);
    const targets = adjustedTargets(classes, total + params.monthly);
    for (const c of live) {
      const inactive = targets.get(c.id)?.inactive ?? false;
      if (wasInactive.has(c.id) && !inactive) activations.push({ classId: c.id, name: c.name, month });
    }
    wasInactive = new Set(live.filter((c) => targets.get(c.id)?.inactive).map((c) => c.id));
    if (params.monthly > 0 || options.sell) {
      const items: LevelItem[] = live.map((c) => ({ id: c.id, value: Math.round(held.get(c.id)!), share: (targets.get(c.id)?.pct ?? 0) / 100, keep: targets.get(c.id)?.inactive ?? false }));
      const level = planLevel(items, Math.round(params.monthly), options);
      for (const c of live) {
        const line = level.lines.get(c.id)!;
        held.set(c.id, line.after);
        sold += line.sell;
      }
      total = [...held.values()].reduce((s, v) => s + v, 0);
    }
    const pct: Record<string, number> = {};
    let worst = 0;
    for (const c of live) {
      const share = total > 0 ? (held.get(c.id)! / total) * 100 : 0;
      pct[c.id] = share;
      worst = Math.max(worst, Math.abs(share - (adjustedTargets(classes, total).get(c.id)?.pct ?? 0)));
    }
    points.push({ month, wealth: Math.round(total), pct, worst });
    if (reachedAt === null && worst <= params.tolerancePp) reachedAt = month;
  }
  return { monthly: params.monthly, points, reachedAt, activations, classes: live.map((c) => ({ id: c.id, name: c.name })), contributed: Math.round(params.monthly) * params.months, sold };
}

/** What to put in so that no class is above its target: the portfolio must be at least as big as each class divided by its target share. */
export function buyOnly(classes: PlanClass[], valueOf: (id: string) => number, wealth: number, monthly: number | null): BalanceView['buyOnly'] {
  const live = classes.filter((c) => !c.outside);
  let size = wealth;
  let targets = adjustedTargets(classes, size);
  for (let i = 0; i < 30; i++) {
    let need = wealth;
    for (const c of live) {
      const t = targets.get(c.id)?.pct ?? 0;
      if (t > 0) need = Math.max(need, valueOf(c.id) / (t / 100));
    }
    if (Math.abs(need - size) < 1) break;
    size = need;
    targets = adjustedTargets(classes, size);
  }
  const blockers = live.filter((c) => (targets.get(c.id)?.pct ?? 0) <= 0 && valueOf(c.id) > 0).map((c) => ({ classId: c.id, name: c.name, value: valueOf(c.id) }));
  const contribution = blockers.length > 0 ? null : Math.max(0, Math.ceil(size - wealth));
  return { contribution, blockers, months: contribution !== null && monthly !== null && monthly > 0 ? Math.ceil(contribution / monthly) : null };
}
