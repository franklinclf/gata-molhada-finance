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

interface Reading {
  day: string;
  code: string | null;
  balance: number;
  quantity: number | null;
}

/** How old a close may be to still value a day (weekends and holidays). */
const CLOSE_REACH_DAYS = 7;

/**
 * The saved daily readings valued at the market close of each day, so the past lines up with the values shown now and a stale reading does
 * not flatten them. Quantities from before a split are counted in today's units, to match the adjusted closes. A day with no close near it
 * (or a position with no quantity) keeps what the source said.
 */
export function repriceReadings<T extends Reading>(rows: readonly T[], histories: Record<string, TickerHistory>): T[] {
  return rows.map((r) => {
    const history = histories[(r.code ?? '').trim().toUpperCase()];
    if (!history || r.quantity === null || r.quantity <= 0) return r;
    let close: [string, number] | undefined;
    for (const c of history.closes) {
      if (c[0] > r.day) break;
      close = c;
    }
    if (!close || Date.parse(r.day) - Date.parse(close[0]) > CLOSE_REACH_DAYS * 86_400_000) return r;
    const quantity = r.quantity * splitFactor(history, r.day);
    return { ...r, quantity, balance: Math.round(close[1] * quantity) };
  });
}

/** What kind of business each ticker is, as the market describes it (in English). */
export const PROFILES_KEY = 'market_profiles';

export interface TickerProfile {
  at: string;
  sector: string | null;
  industry: string | null;
}

export function readProfiles(store: Store): Record<string, TickerProfile> {
  try {
    const value = JSON.parse(store.getSetting(PROFILES_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, TickerProfile>) : {};
  } catch {
    return {};
  }
}

const SECTORS: Record<string, string> = {
  'Basic Materials': 'Materiais básicos', 'Communication Services': 'Comunicações', 'Consumer Cyclical': 'Consumo cíclico', 'Consumer Defensive': 'Consumo não cíclico',
  Energy: 'Petróleo, gás e energia', 'Financial Services': 'Financeiro', Healthcare: 'Saúde', Industrials: 'Bens industriais', 'Real Estate': 'Imobiliário',
  Technology: 'Tecnologia', Utilities: 'Utilidade pública',
};
const FUND_SEGMENTS: Array<[RegExp, string]> = [
  [/industrial/i, 'Logística'], [/office/i, 'Lajes corporativas'], [/retail/i, 'Shoppings e varejo'], [/mortgage/i, 'Papel (recebíveis)'], [/residential/i, 'Residencial'],
  [/healthcare/i, 'Saúde'], [/hotel/i, 'Hotéis'], [/diversified/i, 'Híbrido'],
];

/**
 * The value a ticker takes in a division of the plan, when the division is a sector or a segment and the market knows it. A real estate
 * fund has a segment (from its kind of property) and no sector worth naming; anything else has a sector.
 */
export function marketValueFor(dimension: string, profile: TickerProfile | undefined): string | null {
  if (!profile) return null;
  const name = dimension.trim().toLowerCase();
  const fund = /^REIT/i.test(profile.industry ?? '');
  if (name === 'segmento' && fund) return FUND_SEGMENTS.find(([pattern]) => pattern.test(profile.industry!))?.[1] ?? null;
  if (name === 'setor' && !fund) return SECTORS[profile.sector ?? ''] ?? null;
  return null;
}

/** The payouts each issuer announced, as last read from B3. Keyed by the four letters of the ticker. */
export const EVENTS_KEY = 'b3_events';

export interface CashEvent {
  /** Which paper of the issuer pays: common, preferred, unit, fund quota or BDR each have their own. */
  isin: string;
  /** What B3 calls it: DIVIDENDO, JRS CAP PROPRIO, RENDIMENTO... */
  label: string;
  /** Gross, in reais, per unit. */
  rate: number;
  /** The last day on which a buyer still gets it ("data com"). */
  lastDay: string;
  /** Null while the issuer has not set it. */
  payDay: string | null;
}

export interface IssuerEvents {
  at: string;
  cash: CashEvent[];
}

export function readEvents(store: Store): Record<string, IssuerEvents> {
  try {
    const value = JSON.parse(store.getSetting(EVENTS_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, IssuerEvents>) : {};
  } catch {
    return {};
  }
}

/** The ISIN letters of the paper each ticker number stands for. */
const PAPER: Record<string, RegExp> = { '3': /ACNOR/, '4': /ACNPR/, '5': /ACNPA/, '6': /ACNPB/, '7': /ACNPC/, '8': /ACNPD/, '11': /^BR.{4}(CTF|CDA)/ };

/** Whether an ISIN is the paper of this ticker. A fund also lists its subscription receipts, which have other ISINs. */
export function isinFits(ticker: string, isin: string): boolean {
  const number = /(\d{1,2})$/.exec(ticker)?.[1] ?? '';
  return (/^3[1-9]$/.test(number) ? /BDR/ : PAPER[number])?.test(isin) ?? false;
}
