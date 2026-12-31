import type { SourceInvestment } from '../core/types.ts';
import type { Store } from '../store/store.ts';

/**
 * The purchases and sales the broker reports, kept as they are read: they fill the taxes and prove what was held before an ex day.
 * They stay after the position is gone. Money in cents.
 */
export const BROKER_TRADES_KEY = 'broker_trades';
export const BROKER_IGNORED_KEY = 'broker_trades_ignored';
const MAX = 20_000;

export interface BrokerTrade {
  id: string;
  day: string;
  code: string;
  side: 'buy' | 'sell';
  quantity: number;
  amount: number;
  /** The position's finer kind (STOCK, REAL_ESTATE_FUND, ETF, BDR), when the broker says. */
  subtype: string | null;
}

function readList(store: Store, key: string): unknown[] {
  try {
    const parsed = JSON.parse(store.getSetting(key) || '[]') as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const readAll = (store: Store): BrokerTrade[] => readList(store, BROKER_TRADES_KEY) as BrokerTrade[];
const ignored = (store: Store): Set<string> => new Set(readList(store, BROKER_IGNORED_KEY) as string[]);

/** The broker trades the owner did not set aside. */
export function readBrokerTrades(store: Store): BrokerTrade[] {
  const out = ignored(store);
  return readAll(store).filter((t) => !out.has(t.id));
}

export function ignoreBrokerTrade(store: Store, id: string, now: Date): boolean {
  if (!readBrokerTrades(store).some((t) => t.id === id)) return false;
  store.setSetting(BROKER_IGNORED_KEY, JSON.stringify([...ignored(store), id]), now.toISOString());
  return true;
}

/**
 * Saves what a read brought. For each asset the new list replaces what was kept from its first day on, so a connection made again
 * (with new ids) does not list the same order twice, and older trades the broker stopped listing stay.
 */
export function saveBrokerTrades(store: Store, positions: readonly SourceInvestment[], now: Date): void {
  const fresh = new Map<string, BrokerTrade[]>();
  for (const p of positions) {
    const code = p.code?.trim().toUpperCase().replace(/^([A-Z][A-Z0-9]{3}\d{1,2})F$/, '$1');
    if (!code || !p.trades?.length) continue;
    const list = p.trades.map((t): BrokerTrade => ({ id: t.id, day: t.day, code, side: t.side === 'BUY' ? 'buy' : 'sell', quantity: t.quantity, amount: t.amount, subtype: p.subtype }));
    fresh.set(code, [...(fresh.get(code) ?? []), ...list]);
  }
  if (fresh.size === 0) return;
  const since = new Map([...fresh].map(([code, list]) => [code, list.map((t) => t.day).sort()[0]!]));
  const kept = readAll(store).filter((t) => !since.has(t.code) || t.day < since.get(t.code)!);
  const next = [...kept, ...[...fresh.values()].flat()].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  const json = JSON.stringify(next.slice(-MAX));
  if (json !== store.getSetting(BROKER_TRADES_KEY)) store.setSetting(BROKER_TRADES_KEY, json, now.toISOString());
}
