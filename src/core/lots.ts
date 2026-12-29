/**
 * Fitting a suggested plan to what can really be bought: whole units of something with a price, and a smallest amount to start in.
 * Money in cents. No imports: the server and the panel both use it.
 */
export interface Lot {
  /** Price of one unit: purchases come in multiples of it. */
  unit?: number | undefined;
  /** Smallest amount the first purchase can be. */
  min?: number | undefined;
}

export interface LotLine extends Lot {
  /** What the plan would put there. */
  want: number;
}

/**
 * Each line is rounded down to what it can take; the money left then buys more where the plan is furthest from met, one step at a time, as
 * long as the step is at least half wanted; what is still left goes to the lines that take any amount. `left` is what nothing could take.
 */
export function fitLots(lines: readonly LotLine[], pool: number): { buys: number[]; left: number } {
  const unit = (l: LotLine) => (l.unit && l.unit > 0 ? l.unit : null);
  const floor = (l: LotLine): number => {
    const u = unit(l);
    const whole = u === null ? l.want : Math.floor(l.want / u + 1e-9) * u;
    return whole >= (l.min ?? 0) ? Math.round(whole) : 0;
  };
  const buys = lines.map(floor);
  let left = pool - buys.reduce((s, v) => s + v, 0);
  /** The least that can be added to a line now. */
  const step = (l: LotLine, bought: number): number => {
    const u = unit(l);
    if (bought > 0) return u ?? 1;
    const min = l.min ?? 0;
    return u === null ? Math.max(1, min) : Math.max(1, Math.ceil(min / u)) * u;
  };
  const byGap = () => lines.map((l, i) => i).sort((a, b) => lines[b]!.want - buys[b]! - (lines[a]!.want - buys[a]!));
  for (;;) {
    const i = byGap().find((k) => {
      const l = lines[k]!;
      const s = step(l, buys[k]!);
      return unit(l) !== null && s <= left && l.want - buys[k]! >= s / 2;
    });
    if (i === undefined) break;
    const add = step(lines[i]!, buys[i]!);
    buys[i] = Math.round(buys[i]! + add);
    left = Math.round(left - add);
  }
  for (const i of byGap()) {
    const l = lines[i]!;
    if (unit(l) !== null || left <= 0 || l.want <= 0 || step(l, buys[i]!) > left) continue;
    buys[i] = buys[i]! + left;
    left = 0;
  }
  return { buys, left: Math.max(0, left) };
}
