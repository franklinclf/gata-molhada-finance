import { institutionKey } from '../core/names.ts';
import { positionId } from '../core/position-merge.ts';
import type { Store, StoredSourceInvestment } from '../store/store.ts';

export interface CostEstimate {
  /** Cents. */
  cost: number;
  /** `anchor`: from a cost the source gave exactly, plus the purchases and sales seen since. `first-seen`: the position appeared after the app began watching, so it was bought at about the price of that day. */
  basis: 'anchor' | 'first-seen';
}

interface Point {
  day: string;
  quantity: number;
  /** Cents per unit. */
  price: number;
  referenceDate: string | null;
}

/** A line of a broker's settlement in the bank account: "LIQ BOLSA - VISTA BRUTO - PREGÃO: 16/12/2026 ...". Debits are purchases, credits sales. */
const SETTLEMENT = /liq bolsa\b.*\bbruto\b.*preg[aã]o:\s*(\d{2})\/(\d{2})\/(\d{4})/i;
/** How far the settlement of a trading day may be from what the quantities say before it is not trusted to calibrate them. */
const CALIBRATION_BAND: [number, number] = [0.75, 1.33];

const keyOf = (institution: string, code: string): string => `${institutionKey(institution)}|${code.trim().toUpperCase()}`;

/**
 * What the shares, FIIs and ETFs held cost, for the positions the source gives no cost for and whose purchases it does not list (Meu
 * Pluggy lists them, AUVP does not). Worked out from what the app saw each day:
 *
 * - It starts from a cost a source gave exactly (the broker's average price at Meu Pluggy) for the quantity then held, or, for a position
 *   that appeared after the app began watching its institution, from the price of the day it first showed up.
 * - When the quantity rises from one day to the next the difference is added at that day's price; when it falls the average price comes off.
 * - The prices are closing prices, not the ones the orders were filled at. The settlements the broker debits in the bank account give the
 *   real amount spent over the same trading days (they carry the day of the trading session, not the ticker), and when it is close to
 *   what the quantities say the purchases are scaled to it, which spreads the real total over the assets bought.
 *
 * It is an estimate: the owner's own figure always wins, and so does anything a source gives.
 */
export function estimateCosts(store: Store, positions: StoredSourceInvestment[]): Map<string, CostEstimate> {
  const out = new Map<string, CostEstimate>();
  const wanted = positions.filter((p) => p.code !== null && p.quantity !== null && p.quantity > 0 && p.balance > 0);
  if (wanted.length === 0) return out;

  // The daily history by security, with one reading per day (the freshest figures when two sources saved the same day).
  const series = new Map<string, Point[]>();
  const institutionDays = new Map<string, Set<string>>();
  for (const s of store.listPositionSnapshots()) {
    const ik = institutionKey(s.institution);
    institutionDays.set(ik, (institutionDays.get(ik) ?? new Set()).add(s.day));
    if (s.code === null || s.quantity === null || s.quantity <= 0 || s.balance <= 0) continue;
    const key = keyOf(s.institution, s.code);
    const list = series.get(key) ?? [];
    const last = list.at(-1);
    const point: Point = { day: s.day, quantity: s.quantity, price: s.balance / s.quantity, referenceDate: s.referenceDate };
    if (last?.day === s.day) {
      if ((point.referenceDate ?? '') > (last.referenceDate ?? '')) list[list.length - 1] = point;
    } else list.push(point);
    series.set(key, list);
  }

  // Costs a source gave exactly, by security: what was paid for the quantity it held then.
  const anchors = new Map<string, { quantity: number; cost: number }>();
  for (const p of store.listSourceInvestments()) {
    const cost = (p.tradeCost ?? 0) > 0 ? p.tradeCost! : (p.amountOriginal ?? 0) > 0 ? p.amountOriginal! : null;
    if (p.code !== null && p.quantity !== null && p.quantity > 0 && cost !== null && p.balance > 0) anchors.set(keyOf(p.institution, p.code), { quantity: p.quantity, cost });
  }

  const factors = calibration(store, series, institutionDays);

  for (const p of wanted) {
    const key = keyOf(p.institution, p.code!);
    const points = series.get(key);
    if (!points || points.length === 0) continue;
    const ik = institutionKey(p.institution);
    const anchor = anchors.get(key);
    let quantity = 0;
    let cost = 0;
    let basis: CostEstimate['basis'] | null = null;
    let changed = false;
    // Where to start: the latest day the quantity was the one the anchor describes, or the first day of a position that was not there when the institution's first day was saved.
    let start = 0;
    if (anchor) {
      const at = points.findLastIndex((pt) => Math.abs(pt.quantity - anchor.quantity) <= 1e-6);
      if (at >= 0) {
        quantity = anchor.quantity;
        cost = anchor.cost;
        basis = 'anchor';
        start = at + 1;
      }
    }
    if (basis === null) {
      const first = points[0]!;
      const institutionFirst = [...(institutionDays.get(ik) ?? [])].sort()[0];
      if (institutionFirst === undefined || first.day <= institutionFirst) continue;
      quantity = first.quantity;
      cost = first.quantity * first.price;
      basis = 'first-seen';
      start = 1;
    }
    for (let i = start; i < points.length; i++) {
      const pt = points[i]!;
      const delta = pt.quantity - quantity;
      if (Math.abs(delta) <= 1e-6) continue;
      changed = true;
      if (delta > 0) cost += delta * pt.price * (factors.get(`${ik}|${pt.day}`) ?? 1);
      else cost -= (cost * -delta) / quantity;
      quantity = pt.quantity;
    }
    if (Math.abs(quantity - p.quantity!) > Math.max(1e-6, p.quantity! * 1e-6)) continue;
    // An anchor with nothing bought or sold since is the source's own figure, already used as it is.
    if (basis === 'anchor' && !changed) continue;
    if (cost > 0) out.set(positionId(p), { cost: Math.round(cost), basis });
  }
  return out;
}

/**
 * For each institution and snapshot day, the factor that brings the purchases the quantities show to the amount the broker settled in the
 * bank account for the trading days since the previous snapshot. Only when the two are close (a settlement also holds day trades and
 * assets the app does not track, so a big difference says the days do not line up and the closing prices are kept).
 */
function calibration(store: Store, series: Map<string, Point[]>, institutionDays: Map<string, Set<string>>): Map<string, number> {
  const factors = new Map<string, number>();
  const institutionOf = new Map(store.listCanonicalAccounts().map((a) => [a.id, institutionKey(a.institution)]));
  const bought = new Map<string, Array<{ pregao: string; amount: number }>>();
  for (const t of store.listCanonicalTransactions({ includeExcluded: false })) {
    const m = SETTLEMENT.exec(t.description);
    const ik = institutionOf.get(t.accountId);
    if (!m || ik === undefined || t.amount >= 0) continue;
    bought.set(ik, [...(bought.get(ik) ?? []), { pregao: `${m[3]}-${m[2]}-${m[1]}`, amount: -t.amount }]);
  }
  for (const [ik, days] of institutionDays) {
    const settlements = bought.get(ik);
    if (!settlements) continue;
    const ordered = [...days].sort();
    for (let i = 1; i < ordered.length; i++) {
      const [d1, d2] = [ordered[i - 1]!, ordered[i]!];
      const refs = (day: string): string | null => {
        let latest: string | null = null;
        for (const [key, points] of series) {
          if (!key.startsWith(`${ik}|`)) continue;
          const r = points.find((pt) => pt.day === day)?.referenceDate ?? null;
          if (r !== null && (latest === null || r > latest)) latest = r;
        }
        return latest;
      };
      const [r1, r2] = [refs(d1), refs(d2)];
      if (r1 === null || r2 === null || r2 <= r1) continue;
      const real = settlements.filter((s) => s.pregao > r1 && s.pregao <= r2).reduce((sum, s) => sum + s.amount, 0);
      let shown = 0;
      for (const [key, points] of series) {
        if (!key.startsWith(`${ik}|`)) continue;
        const before = points.find((pt) => pt.day === d1)?.quantity ?? 0;
        const after = points.find((pt) => pt.day === d2);
        if (after && after.quantity > before) shown += (after.quantity - before) * after.price;
      }
      if (real <= 0 || shown <= 0) continue;
      const k = real / shown;
      if (k >= CALIBRATION_BAND[0] && k <= CALIBRATION_BAND[1]) factors.set(`${ik}|${d2}`, k);
    }
  }
  return factors;
}
