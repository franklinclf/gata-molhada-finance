/** Where things sit on a time axis from today to the last maturity, and which installment each purchase pays in each month. */
const dayNo = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** 0 at `from`, 1 at `to`. */
export const along = (day: string, from: string, to: string): number => Math.min(1, Math.max(0, (dayNo(day) - dayNo(from)) / Math.max(1, dayNo(to) - dayNo(from))));

/** The first of January of each year after `from`, up to `to`. */
export function yearTicks(from: string, to: string): Array<{ year: string; at: number }> {
  const out: Array<{ year: string; at: number }> = [];
  for (let y = Number(from.slice(0, 4)) + 1; y <= Number(to.slice(0, 4)); y++) out.push({ year: String(y), at: along(`${y}-01-01`, from, to) });
  return out;
}

/** Indexes of the labels that fit: left to right, each at least `gap` away (in the units of `at`) from the last one kept. */
export function spaced(at: number[], gap: number): Set<number> {
  const kept = new Set<number>();
  let last = -Infinity;
  [...at.keys()].sort((a, b) => at[a]! - at[b]!).forEach((i) => {
    if (at[i]! - last >= gap) {
      kept.add(i);
      last = at[i]!;
    }
  });
  return kept;
}

export interface PayoffInput {
  id: string;
  remaining: number;
  lastCycle: string;
  slots: Array<{ cycle: string; status: string }>;
}

/** One row per purchase, the one that ends first on top, with the unpaid installment of each month (null where there is none). */
export function payoffRows<P extends PayoffInput>(purchases: readonly P[], cycles: readonly string[]): Array<{ purchase: P; cells: Array<P['slots'][number] | null> }> {
  return [...purchases]
    .sort((a, b) => a.lastCycle.localeCompare(b.lastCycle) || b.remaining - a.remaining || a.id.localeCompare(b.id))
    .map((purchase) => ({ purchase, cells: cycles.map((cycle) => (purchase.slots as Array<P['slots'][number]>).find((s) => s.cycle === cycle && s.status !== 'paid') ?? null) }));
}
