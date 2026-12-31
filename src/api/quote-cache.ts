import { localDay } from '../core/time.ts';
import type { Store, StoredSourceInvestment } from '../store/store.ts';
import { readTreasury, treasuryValue } from './treasury-cache.ts';

/** The last prices read from the market, and how they value the positions. Kept apart from the reading so the views can use it. */
export const QUOTES_KEY = 'quotes_cache';

export interface Quote {
  /** Price of one unit in cents. */
  price: number;
  at: string;
  /** Change since the previous close, as a fraction. */
  change?: number;
  /** Highest and lowest price of the last 52 weeks, in cents. */
  high52?: number;
  low52?: number;
  /** The long name of the asset. */
  name?: string;
}

/** What is traded on the exchange by the unit. */
const TRADED = new Set(['STOCK', 'REAL_ESTATE_FUND', 'BDR', 'ETF']);

export function readQuotes(store: Store): Record<string, Quote> {
  try {
    const value = JSON.parse(store.getSetting(QUOTES_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Quote>) : {};
  } catch {
    return {};
  }
}

/**
 * The positions traded by the unit valued at quantity times the last quote. The source's value stays when there is no quote, when the
 * source's reading is from a later day than the quote (the quotes stopped coming), or when the position has no quantity. A Treasury title
 * is valued the same way by its official price.
 */
export function applyQuotes(store: Store, positions: StoredSourceInvestment[]): { positions: StoredSourceInvestment[]; quoted: Map<string, string>; official: Map<string, { day: string; change: number | null }> } {
  const quotes = readQuotes(store);
  const quoted = new Map<string, string>();
  /** The official price of the Treasury positions valued by it: its day and the change since the business day before. */
  const official = new Map<string, { day: string; change: number | null }>();
  const titles = readTreasury(store)?.titles ?? [];
  const out = positions.map((p) => {
    const title = treasuryValue(p, titles);
    if (title) {
      official.set(`${p.sourceId}:${p.externalId}`, title);
      return { ...p, balance: title.balance };
    }
    const quote = quotes[(p.code ?? '').trim().toUpperCase()];
    if (!quote || !p.quantity || p.quantity <= 0 || !(TRADED.has(p.subtype ?? '') || p.type === 'ETF')) return p;
    if (p.referenceDate !== null && localDay(quote.at) < p.referenceDate) return p;
    quoted.set(`${p.sourceId}:${p.externalId}`, quote.at);
    return { ...p, balance: Math.round(quote.price * p.quantity) };
  });
  return { positions: out, quoted, official };
}
