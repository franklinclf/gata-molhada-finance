import type { AllocationView } from '../api.ts';

export interface Summary {
  /** Half the sum of the distances of the classes from their targets, in percentage points: the share of the portfolio that would have to change hands. */
  distance: number;
  /** Classes inside the tolerance, and the classes in the analysis. */
  onTarget: number;
  total: number;
  /** The class furthest from its target, with the signed distance in points (positive: above). Null when nothing is in the analysis or all are exact. */
  worst: { name: string; delta: number } | null;
}

/** How far the analysed classes are from their (adjusted) targets. */
export function summarize(view: AllocationView, tolerancePp = 2): Summary {
  const live = view.classes.filter((c) => !c.outside);
  const deltas = live.map((c) => ({ name: c.name, delta: c.pct - c.adjustedPct }));
  const worst = deltas.reduce<{ name: string; delta: number } | null>((w, d) => (Math.abs(d.delta) > (w ? Math.abs(w.delta) : 0.05) ? d : w), null);
  return {
    distance: live.length === 0 ? 0 : deltas.reduce((s, d) => s + Math.abs(d.delta), 0) / 2,
    onTarget: deltas.filter((d) => Math.abs(d.delta) <= tolerancePp).length,
    total: live.length,
    worst,
  };
}
