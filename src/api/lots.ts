import type { Lot } from '../core/lots.ts';
import type { Store } from '../store/store.ts';

/** Unit prices and minimum applications the owner typed, by line of the plan (asset, division value or class id). */
export const LOTS_KEY = 'asset_lots';

export function readLots(store: Store): Record<string, Lot> {
  try {
    const value = JSON.parse(store.getSetting(LOTS_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Lot>) : {};
  } catch {
    return {};
  }
}

/** Null or absent figures clear them; a line with neither is forgotten. */
export function saveLot(store: Store, input: Record<string, unknown>, now: Date): { ok: true } | { ok: false; status: number; error: string } {
  const bad = { ok: false as const, status: 400, error: 'body must be { key, unit?, min? } with whole cents above zero or null' };
  const key = input.key;
  if (typeof key !== 'string' || !/^[A-Za-z0-9:_-]{1,120}$/.test(key)) return bad;
  const lot: Lot = {};
  for (const field of ['unit', 'min'] as const) {
    const v = input[field];
    if (v === null || v === undefined) continue;
    if (!Number.isInteger(v) || (v as number) <= 0 || (v as number) > 1e12) return bad;
    lot[field] = v as number;
  }
  const all = readLots(store);
  if (lot.unit === undefined && lot.min === undefined) delete all[key];
  else all[key] = lot;
  store.setSetting(LOTS_KEY, JSON.stringify(all), now.toISOString());
  return { ok: true };
}
