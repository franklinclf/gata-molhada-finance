import type { Store } from '../store/store.ts';

/**
 * Market data comes from public places that change or go away without notice, so every reading goes through here: the sources are tried
 * in order, each asked only for what is still missing; a source that keeps failing is left alone for a while; and how each one is doing
 * is kept, so the owner can see it. A source throws when its answer is not what it expects, and returns nothing for what it does not have.
 */
export interface Source<T> {
  id: string;
  read(keys: readonly string[]): Promise<Record<string, Partial<T>>>;
}

export interface SourceHealth {
  okAt?: string;
  failAt?: string;
  error?: string;
  /** Failures in a row. */
  fails: number;
}

const HEALTH_KEY = 'market_sources';
const MAX_FAILS = 3;
const PAUSE_MS = 6 * 3_600_000;

export function readHealth(store: Store): Record<string, SourceHealth> {
  try {
    const value = JSON.parse(store.getSetting(HEALTH_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, SourceHealth>) : {};
  } catch {
    return {};
  }
}

function record(store: Store, id: string, now: Date, error: string | null): void {
  const all = readHealth(store);
  const old = all[id] ?? { fails: 0 };
  all[id] = error === null ? { ...old, okAt: now.toISOString(), fails: 0 } : { ...old, failAt: now.toISOString(), error: error.slice(0, 200), fails: old.fails + 1 };
  store.setSetting(HEALTH_KEY, JSON.stringify(all), now.toISOString());
}

export interface Found<T> {
  value: Partial<T>;
  /** Which source gave each field. */
  from: Partial<Record<keyof T, string>>;
}

/** Reads `keys` from the sources in order. A field keeps the first value given; `done` says when a key needs nothing more. */
export async function readChain<T>(store: Store, now: Date, keys: readonly string[], sources: ReadonlyArray<Source<T>>, done: (key: string, value: Partial<T>) => boolean): Promise<Record<string, Found<T>>> {
  const found: Record<string, Found<T>> = {};
  for (const source of sources) {
    const missing = keys.filter((k) => !found[k] || !done(k, found[k].value));
    if (missing.length === 0) break;
    const health = readHealth(store)[source.id];
    if (health && health.fails >= MAX_FAILS && now.getTime() - Date.parse(health.failAt!) < PAUSE_MS) continue;
    try {
      const got = await source.read(missing);
      for (const [key, value] of Object.entries(got)) {
        const entry = (found[key] ??= { value: {}, from: {} });
        for (const [field, v] of Object.entries(value) as Array<[keyof T, T[keyof T]]>) {
          if (v === undefined || v === null || entry.value[field] !== undefined) continue;
          entry.value[field] = v;
          entry.from[field] = source.id;
        }
      }
      record(store, source.id, now, null);
    } catch (e) {
      record(store, source.id, now, e instanceof Error ? e.message : 'falhou');
    }
  }
  return found;
}

/** Asks one key at a time; the source fails only when every one of them failed. */
export async function eachKey<T>(keys: readonly string[], read: (key: string) => Promise<Partial<T> | null>): Promise<Record<string, Partial<T>>> {
  const out: Record<string, Partial<T>> = {};
  let failed: unknown = null;
  let answered = 0;
  for (const key of keys) {
    try {
      const value = await read(key);
      answered++;
      if (value !== null) out[key] = value;
    } catch (e) {
      failed = e;
    }
  }
  if (answered === 0 && failed !== null) throw failed;
  return out;
}
