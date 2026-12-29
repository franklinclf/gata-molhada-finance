import type { Store } from '../store/store.ts';
import { readPlan } from './allocation.ts';

/**
 * Last prices of the tickers the owner holds or has on a list, from the public chart endpoint of Yahoo Finance. Only the tickers are sent,
 * never quantities or values. A price that cannot be read keeps the one read before; nothing fails the caller.
 */
export const QUOTES_KEY = 'quotes_cache';
const REFRESH_AFTER_MS = 3_600_000;
const MAX_TICKERS = 80;
/** A B3 ticker: four letters or digits starting with a letter, then the class number (PETR4, XPTO11, B3SA3). */
const B3_TICKER = /^[A-Z][A-Z0-9]{3}\d{1,2}$/;

export interface Quote {
  /** Price of one unit in cents. */
  price: number;
  at: string;
}

export function readQuotes(store: Store): Record<string, Quote> {
  try {
    const value = JSON.parse(store.getSetting(QUOTES_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Quote>) : {};
  } catch {
    return {};
  }
}

/** The price in a chart answer, in cents; null when there is none or it is not in reais. */
export function parseQuote(text: string): number | null {
  const meta = (JSON.parse(text) as { chart?: { result?: Array<{ meta?: { regularMarketPrice?: unknown; currency?: unknown } }> } }).chart?.result?.[0]?.meta;
  const price = meta?.regularMarketPrice;
  return meta?.currency === 'BRL' && typeof price === 'number' && Number.isFinite(price) && price > 0 ? Math.round(price * 100) : null;
}

/** The tickers to price: those of the positions and of the lists of the plan. */
export function tickersOf(store: Store): string[] {
  const codes = [...store.listSourceInvestments().map((p) => p.code), ...(readPlan(store).assets ?? []).map((a) => a.code)];
  return [...new Set(codes.map((c) => (c ?? '').trim().toUpperCase()).filter((c) => B3_TICKER.test(c)))].sort().slice(0, MAX_TICKERS);
}

/** Reads the tickers whose price is missing or older than an hour, one after the other, and returns how many it got. */
export async function refreshQuotes(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<number> {
  const old = readQuotes(store);
  const due = tickersOf(store).filter((t) => !old[t] || now.getTime() - Date.parse(old[t].at) >= REFRESH_AFTER_MS);
  const read: Record<string, Quote> = {};
  for (const ticker of due) {
    try {
      const price = parseQuote(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}.SA?range=1d&interval=1d`));
      if (price !== null) read[ticker] = { price, at: now.toISOString() };
    } catch {
      // This one keeps what it had.
    }
  }
  const got = Object.keys(read).length;
  if (got > 0) store.setSetting(QUOTES_KEY, JSON.stringify({ ...old, ...read }), now.toISOString());
  return got;
}
