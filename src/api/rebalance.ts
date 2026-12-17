import type { Store } from '../store/store.ts';
import { adjustedTargets, allocationView, readPlan, spread, type AllocationResult, type AllocationView, type ClassView, type PlanClass } from './allocation.ts';
import { monthlyGoalOf } from './investments.ts';

/** What a rebalance, a contribution plan and a projection are asked for. Money in cents. */
export interface RebalanceParams {
  /** Put in now, before rebalancing. */
  amount: number;
  /** Put in every month in the projection. Null: the monthly goal of the investments, when set. */
  monthly: number | null;
  months: number;
  /** Yearly return of the whole portfolio in the projection, in percent. */
  returnPct: number;
  /** A class this many percentage points (or less) from its target counts as on target. */
  tolerancePp: number;
  /** Look at the targets for another portfolio value. */
  wealth: number | null;
}

export const MAX_MONTHS = 240;
const MAX_MONEY = 100_000_000_000;

export interface TradeLine {
  id: string;
  name: string;
  /** Positive: buy. Negative: sell. */
  delta: number;
}

export interface ClassTrade {
  classId: string;
  name: string;
  value: number;
  pct: number;
  adjustedPct: number;
  /** What the class should hold after the contribution. */
  targetValue: number;
  /** Positive: buy. Negative: sell. */
  delta: number;
  onTarget: boolean;
  values: Array<TradeLine & { dimension: string }>;
  assets: TradeLine[];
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
}

export interface RebalanceView {
  generatedAt: string;
  configured: boolean;
  wealth: number;
  params: RebalanceParams;
  /** The portfolio after the contribution made now. */
  afterWealth: number;
  /** Trades to bring every class to its target, selling what is above. */
  trades: ClassTrade[];
  buyTotal: number;
  sellTotal: number;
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
  projection: Projection | null;
}


/** The parameters from a query, checked. Everything is optional. */
export function parseRebalanceParams(get: (name: string) => string | null): AllocationResult<RebalanceParams> {
  const bad = (error: string): AllocationResult<RebalanceParams> => ({ ok: false, status: 400, error });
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
  return { ok: true, value: { amount: amount ?? 0, monthly, months, returnPct, tolerancePp, wealth } };
}

function trade(c: ClassView, adjustedPct: number, targetValue: number): ClassTrade {
  const values = c.dimensions.flatMap((d) =>
    d.values.flatMap((v) => (v.id === null || v.targetPct === null ? [] : [{ id: v.id, name: v.name, dimension: d.name, delta: Math.round((v.targetPct / 100) * targetValue) - v.value }])),
  );
  const assets = c.assets.flatMap((a): TradeLine[] => {
    if (a.status === 'recommended' && a.weightPct !== null) return [{ id: a.id, name: a.code, delta: Math.round((a.weightPct / 100) * targetValue) - a.value }];
    if (a.status === 'avoid' && a.value > 0) return [{ id: a.id, name: a.code, delta: -a.value }];
    return [];
  });
  return {
    classId: c.id, name: c.name, value: c.value, pct: c.pct, adjustedPct, targetValue,
    delta: targetValue - c.value,
    onTarget: false,
    values: values.filter((l) => l.delta !== 0).sort((a, b) => a.delta - b.delta),
    assets: assets.filter((l) => l.delta !== 0).sort((a, b) => a.delta - b.delta),
  };
}

/**
 * Month by month: the portfolio grows by the yearly return, the monthly amount goes to the classes that lack something (the
 * same rule as a contribution), and the targets are worked out again for the new size, so a class with a minimum value starts to count
 * when the portfolio gets there. Every position is taken to earn the same return: it shows how the weights move, not what will be earned.
 */
export function project(classes: PlanClass[], values: Map<string, number>, wealth: number, params: { monthly: number; months: number; returnPct: number; tolerancePp: number }): Projection {
  const live = classes.filter((c) => !c.outside);
  const held = new Map(live.map((c) => [c.id, values.get(c.id) ?? 0]));
  const growth = Math.pow(1 + params.returnPct / 100, 1 / 12);
  const points: ProjectionPoint[] = [];
  const activations: Projection['activations'] = [];
  let reachedAt: number | null = null;
  let wasInactive = new Set(live.filter((c) => adjustedTargets(classes, wealth).get(c.id)?.inactive).map((c) => c.id));
  let total = wealth;
  for (let month = 1; month <= params.months; month++) {
    for (const [id, v] of held) held.set(id, v * growth);
    total = [...held.values()].reduce((s, v) => s + v, 0);
    const targets = adjustedTargets(classes, total + params.monthly);
    for (const c of live) {
      const inactive = targets.get(c.id)?.inactive ?? false;
      if (wasInactive.has(c.id) && !inactive) activations.push({ classId: c.id, name: c.name, month });
    }
    wasInactive = new Set(live.filter((c) => targets.get(c.id)?.inactive).map((c) => c.id));
    if (params.monthly > 0) {
      const after = total + params.monthly;
      const lacks = live.map((c) => Math.round(((targets.get(c.id)?.pct ?? 0) / 100) * after) - held.get(c.id)!);
      const parts = spread(Math.round(params.monthly), lacks, live.map((c) => targets.get(c.id)?.pct ?? 0));
      live.forEach((c, i) => held.set(c.id, held.get(c.id)! + parts[i]!));
      total += params.monthly;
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
  return { monthly: params.monthly, points, reachedAt, activations, classes: live.map((c) => ({ id: c.id, name: c.name })) };
}

/** What to put in so that no class is above its target: the portfolio must be at least as big as each class divided by its target share. */
function buyOnly(classes: PlanClass[], valueOf: (id: string) => number, wealth: number, monthly: number | null): RebalanceView['buyOnly'] {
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

export function rebalanceView(store: Store, now: Date, params: RebalanceParams): RebalanceView {
  const view: AllocationView = allocationView(store, now);
  const plan = readPlan(store);
  const live = view.classes.filter((c) => !c.outside);
  const valueOf = (id: string) => view.classes.find((c) => c.id === id)?.value ?? 0;
  const afterWealth = view.wealth + params.amount;
  const targets = adjustedTargets(plan.classes, afterWealth);
  const trades = live.map((c) => {
    const t = targets.get(c.id)?.pct ?? 0;
    const targetValue = Math.round((t / 100) * afterWealth);
    const base = trade(c, t, targetValue);
    return { ...base, pct: c.pct, onTarget: afterWealth > 0 && Math.abs((c.value / afterWealth) * 100 - t) <= params.tolerancePp };
  });
  const monthly = params.monthly ?? monthlyGoalOf(store);
  const scenarioWealth = params.wealth ?? view.wealth;
  const scenarioTargets = adjustedTargets(plan.classes, scenarioWealth);
  const heldByClass = new Map(live.map((c) => [c.id, c.value]));
  return {
    generatedAt: now.toISOString(),
    configured: view.configured,
    wealth: view.wealth,
    params: { ...params, monthly },
    afterWealth,
    trades,
    buyTotal: trades.filter((t) => t.delta > 0).reduce((s, t) => s + t.delta, 0),
    sellTotal: -trades.filter((t) => t.delta < 0).reduce((s, t) => s + t.delta, 0),
    buyOnly: buyOnly(plan.classes, valueOf, view.wealth, monthly),
    scenario: {
      wealth: scenarioWealth,
      classes: plan.classes.filter((c) => !c.outside).map((c) => ({ classId: c.id, name: c.name, targetPct: c.targetPct, adjustedPct: scenarioTargets.get(c.id)?.pct ?? 0, inactive: scenarioTargets.get(c.id)?.inactive ?? false, capped: scenarioTargets.get(c.id)?.capped ?? false })),
    },
    projection: params.months > 0 && view.wealth > 0 ? project(plan.classes, heldByClass, view.wealth, { monthly: monthly ?? 0, months: params.months, returnPct: params.returnPct, tolerancePp: params.tolerancePp }) : null,
  };
}

