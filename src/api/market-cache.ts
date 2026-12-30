import type { Store } from '../store/store.ts';

/** Daily closes, payouts per unit and splits of each ticker, as last read from the market. No fetching here, so the views can use it. */
export const HISTORY_KEY = 'market_history';

export interface TickerHistory {
  at: string;
  /** Closing price in cents by day, adjusted for splits. */
  closes: Array<[string, number]>;
  /** What one unit paid, in reais, by the day the right to it was fixed (the ex day), not the day it was paid. */
  divs: Array<[string, number]>;
  /** How many units one became, by day (2 for a split in two, 0.1 for a grouping of ten). */
  splits: Array<[string, number]>;
}

export function readHistory(store: Store): Record<string, TickerHistory> {
  try {
    const value = JSON.parse(store.getSetting(HISTORY_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, TickerHistory>) : {};
  } catch {
    return {};
  }
}

/** Units held before a split, counted in today's units: the product of the ratios of the splits after `day`. */
export const splitFactor = (history: TickerHistory | undefined, day: string): number => (history?.splits ?? []).reduce((f, [d, ratio]) => (d > day ? f * ratio : f), 1);
