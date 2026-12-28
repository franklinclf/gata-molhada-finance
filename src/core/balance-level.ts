/**
 * The balancing engine for one level of the allocation (the classes, or the lines inside a class). Pure, with no imports,
 * so the panel runs the same code when the owner moves the amounts by hand. Money in cents.
 */

/** One line of a level: the children of a class, or the classes of the portfolio. */
export interface LevelItem {
  id: string;
  /** What it holds now. */
  value: number;
  /** Its target share of the parent, 0 to 1. Zero: it is not to receive money. */
  share: number;
  /** Not recommended: never bought, sold whole when selling is allowed. */
  avoid?: boolean;
  /** Never sold even when its target is zero (a class that is below its minimum value). */
  keep?: boolean;
  /** What the owner holds with no target of its own: it takes the share the targets leave over and is never sold for being above it. */
  rest?: boolean;
}

export interface LevelOptions {
  sell: boolean;
  /** Distance from the target, in percentage points of the parent, that selling tolerates. */
  bandPp: number;
  sellTo: 'edge' | 'target';
}

export interface LevelLine {
  id: string;
  /** Sold to leave the level. */
  sell: number;
  /** Bought to fill what is below the target. */
  phase1: number;
  /** Bought beyond that: the money left once everything is on target, spread by the targets. */
  phase2: number;
  /** What is held after, in cents. */
  after: number;
  /** The share of the parent the target gives it, after setting aside what cannot move. */
  targetShare: number;
  frozen: 'avoid' | 'zero' | 'kept' | null;
}

export interface LevelResult {
  lines: Map<string, LevelLine>;
  /** What it takes to buy for nothing to be above its target (before any selling). */
  buyOnly: number;
  /** The amount asked for was less than the level asked to give back, or nobody could take it. */
  unplaced: number;
}

/** Whole cents that add up to `total`: floors, then the leftover cents go to the largest fractions (ties: the larger share, then the order). */
export function apportion(raw: number[], total: number, tie: number[]): number[] {
  const out = raw.map((v) => Math.max(0, Math.floor(v + 1e-9)));
  let rest = total - out.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v + 1e-9), tie[i] ?? 0, i] as const).sort((a, b) => b[0] - a[0] || b[1] - a[1] || a[2] - b[2]);
  for (let round = 0; rest > 0 && round < 3; round++) {
    for (const [, , i] of order) {
      if (rest <= 0) break;
      if (raw[i]! > 0 || (tie[i] ?? 0) > 0) {
        out[i]! += 1;
        rest -= 1;
      }
    }
  }
  // Too many cents (rounding up elsewhere): take them back from the largest.
  while (rest < 0) {
    let at = -1;
    out.forEach((v, i) => {
      if (v > 0 && (at < 0 || out[i]! > out[at]!)) at = i;
    });
    if (at < 0) break;
    out[at]! -= 1;
    rest += 1;
  }
  return out;
}

/**
 * Fills what each line lacks to reach its target, the largest gap first: every line that gets money ends with the same gap, in money,
 * so the largest distance from the targets (in percentage points of the parent) is as small as the budget allows. Raw (fractional) amounts.
 */
export function fillDeficits(values: number[], targets: number[], budget: number): number[] {
  const gaps = values.map((v, i) => Math.max(0, (targets[i] ?? 0) - v));
  const total = gaps.reduce((s, g) => s + g, 0);
  if (budget <= 0 || total <= 0) return gaps.map(() => 0);
  if (budget >= total) return gaps;
  const sorted = gaps.filter((g) => g > 0).sort((a, b) => b - a);
  let sum = 0;
  let level = 0;
  for (let k = 0; k < sorted.length; k++) {
    sum += sorted[k]!;
    level = (sum - budget) / (k + 1);
    const next = sorted[k + 1];
    if (next === undefined || level >= next) break;
  }
  return gaps.map((g) => Math.max(0, g - level));
}

/** The mirror of `fillDeficits`: takes `need` from the lines furthest above their targets first, never more than a line holds. Raw amounts. */
export function drainExcess(values: number[], targets: number[], need: number): number[] {
  const held = values.reduce((s, v) => s + v, 0);
  if (need <= 0 || held <= 0) return values.map(() => 0);
  if (need >= held) return values.slice();
  const take = (level: number): number[] => values.map((v, i) => Math.min(v, Math.max(0, v - (targets[i] ?? 0) - level)));
  const total = (level: number): number => take(level).reduce((s, v) => s + v, 0);
  let lo = -Math.max(0, ...targets) - 1;
  let hi = Math.max(0, ...values.map((v, i) => v - (targets[i] ?? 0)));
  for (let i = 0; i < 200 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    if (total(mid) > need) lo = mid;
    else hi = mid;
  }
  return take(hi);
}

/**
 * One level. `net` is what the parent hands down: positive, money to place; negative, money the level must give back (only when selling is allowed).
 *
 * 1. Selling (when allowed): what is not recommended or has a target of zero goes whole; what is above its target by more than the band goes down to the edge
 *    of the band (or to the target). What is sold joins the money to place.
 * 2. Lines that cannot receive money (target zero, not recommended, below a minimum value) keep their value. The targets of the others are scaled
 *    to what is left of the level, so their weight is not starved by what cannot move.
 * 3. The money fills the largest gaps to the targets first, so they shrink together (phase 1: balance). Once everything is on target, the rest is spread by the targets (phase 2: surplus).
 */
export function planLevel(items: LevelItem[], net: number, options: LevelOptions): LevelResult {
  const held = items.reduce((s, i) => s + i.value, 0);
  const after = Math.max(0, held + net);
  const canReceive = (i: LevelItem): boolean => i.share > 0 && !i.avoid;
  const shareSum = items.filter(canReceive).reduce((s, i) => s + i.share, 0);
  const scaled = (i: LevelItem): number => (canReceive(i) && shareSum > 0 ? i.share / shareSum : 0);
  // What cannot move stays where it is. When selling is allowed only the lines that are kept stay.
  const stays = (i: LevelItem): boolean => !canReceive(i) && (!options.sell || i.keep === true || i.rest === true);
  const fixed = items.filter(stays).reduce((s, i) => s + i.value, 0);
  const base = Math.max(0, after - fixed);

  const sells = items.map(() => 0);
  if (options.sell) {
    items.forEach((i, k) => {
      if (i.keep || i.rest) return;
      if (!canReceive(i)) {
        sells[k] = i.value;
        return;
      }
      const target = scaled(i) * base;
      const upper = target + (options.bandPp / 100) * after;
      if (i.value > upper) sells[k] = Math.round(i.value - (options.sellTo === 'target' ? target : upper));
    });
  }
  let budget = Math.max(0, net) + sells.reduce((s, v) => s + v, 0);
  const remaining = items.map((i, k) => i.value - sells[k]!);
  const shares = items.map(scaled);
  let unplaced = 0;

  // The level has to give back more than selling for being off target gave: take it from whoever is furthest above.
  if (net < 0) {
    const need = -net - sells.reduce((s, v) => s + v, 0);
    if (need > 0 && options.sell) {
      const movable = remaining.map((v, k) => (shares[k]! > 0 ? v : 0));
      const left = Math.max(0, movable.reduce((s, v) => s + v, 0) - need);
      const extra = drainExcess(movable, shares.map((s) => s * left), need);
      const cents = apportion(extra, Math.min(need, Math.round(extra.reduce((s, v) => s + v, 0))), shares);
      cents.forEach((v, k) => {
        sells[k]! += v;
        remaining[k]! -= v;
      });
      unplaced = need - cents.reduce((s, v) => s + v, 0);
    }
    budget = Math.max(0, sells.reduce((s, v) => s + v, 0) + net);
  }

  const eligibleIndex = items.map((_, k) => k).filter((k) => shares[k]! > 0);
  const eligibleValue = eligibleIndex.reduce((s, k) => s + remaining[k]!, 0);
  const maxRatio = eligibleIndex.reduce((m, k) => Math.max(m, remaining[k]! / shares[k]!), 0);
  const buyOnly = Math.max(0, maxRatio - eligibleValue);

  const phase1 = items.map(() => 0);
  const phase2 = items.map(() => 0);
  if (eligibleIndex.length > 0 && budget > 0) {
    const first = Math.min(budget, Math.ceil(buyOnly - 1e-9));
    const raw1 = fillDeficits(remaining, shares.map((s) => s * (eligibleValue + first)), first);
    const p1 = apportion(raw1, first, shares);
    const second = budget - first;
    const p2 = apportion(shares.map((s) => s * second), second, shares);
    items.forEach((_, k) => {
      phase1[k] = p1[k]!;
      phase2[k] = p2[k]!;
    });
  } else if (budget > 0) {
    unplaced += budget;
  }

  const lines = new Map<string, LevelLine>();
  items.forEach((i, k) => {
    const frozen: LevelLine['frozen'] = i.avoid ? 'avoid' : i.keep && i.share <= 0 ? 'kept' : i.share <= 0 && !i.rest ? 'zero' : null;
    lines.set(i.id, { id: i.id, sell: sells[k]!, phase1: phase1[k]!, phase2: phase2[k]!, after: remaining[k]! + phase1[k]! + phase2[k]!, targetShare: shares[k]!, frozen });
  });
  return { lines, buyOnly, unplaced };
}

/** A line for `placeWithLocks`: what it holds (after any selling) and its target share of the level, zero when it does not take money. */
export interface PlaceItem {
  value: number;
  share: number;
}

/**
 * Places `pool` when the owner fixed the amount of some lines (`locked`, null for a free line). The free lines fill what they lack against
 * the targets of the whole level, the largest gap first, and share what is left by their targets. With nothing fixed it gives what `planLevel` buys.
 */
export function placeWithLocks(items: PlaceItem[], pool: number, locked: Array<number | null>): { buys: number[]; unplaced: number } {
  const shareSum = items.reduce((s, i) => s + (i.share > 0 ? i.share : 0), 0);
  const shares = items.map((i) => (i.share > 0 && shareSum > 0 ? i.share / shareSum : 0));
  const size = items.reduce((s, i, k) => s + (shares[k]! > 0 ? i.value : 0), 0) + pool;
  const free = items.map((_, k) => locked[k] === null && shares[k]! > 0);
  const fixed = locked.reduce<number>((s, v) => s + (v ?? 0), 0);
  const budget = Math.max(0, pool - fixed);
  if (!free.some(Boolean)) return { buys: locked.map((v) => v ?? 0), unplaced: budget };
  const raw = fillDeficits(items.map((i, k) => (free[k] ? i.value : 0)), shares.map((s, k) => (free[k] ? s * size : 0)), budget);
  const leftover = budget - raw.reduce((s, v) => s + v, 0);
  const freeShare = shares.reduce((s, v, k) => s + (free[k] ? v : 0), 0);
  if (leftover > 1e-9) shares.forEach((s, k) => free[k] && (raw[k]! += (s / freeShare) * leftover));
  const cents = apportion(raw, budget, shares.map((s, k) => (free[k] ? s : 0)));
  return { buys: items.map((_, k) => locked[k] ?? (free[k] ? cents[k]! : 0)), unplaced: 0 };
}
