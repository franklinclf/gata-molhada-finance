import type { Store } from '../store/store.ts';
import { readPlan } from './allocation.ts';
import { readManual } from './manual-investments.ts';
import { QUOTES_KEY, readQuotes, type Quote } from './quote-cache.ts';
import { eachKey, readChain } from './sources.ts';
import { HISTORY_KEY, PROFILES_KEY, readHistory, readProfiles, type TickerHistory, type TickerProfile } from './market-cache.ts';

export { QUOTES_KEY, readQuotes, type Quote };

/**
 * Last prices of the tickers the owner holds or has on a list, from the public chart endpoint of Yahoo Finance, or from the quotation
 * endpoint of B3 for what Yahoo does not answer. Only the tickers are sent, never quantities or values. A price that cannot be read keeps the one read before; nothing fails the caller.
 */
const REFRESH_AFTER_MS = 3_600_000;
const MAX_TICKERS = 80;
/** A B3 ticker: four letters or digits starting with a letter, then the class number (PETR4, XPTO11, B3SA3). */
const B3_TICKER = /^[A-Z][A-Z0-9]{3}\d{1,2}$/;

interface Chart {
  chart?: {
    result?: Array<{
      meta?: { regularMarketPrice?: unknown; currency?: unknown; regularMarketChangePercent?: unknown; fiftyTwoWeekHigh?: unknown; fiftyTwoWeekLow?: unknown; longName?: unknown; gmtoffset?: unknown };
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
      events?: { dividends?: Record<string, { date?: unknown; amount?: unknown }>; splits?: Record<string, { date?: unknown; numerator?: unknown; denominator?: unknown }> };
    }>;
  };
}
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** The price in a chart answer, in cents, with what comes beside it; null when there is none or it is not in reais. */
export function parseQuote(text: string): Omit<Quote, 'at'> | null {
  const meta = (JSON.parse(text) as Chart).chart?.result?.[0]?.meta;
  if (meta?.currency !== 'BRL' || !positive(meta.regularMarketPrice)) return null;
  const change = meta.regularMarketChangePercent;
  return {
    price: Math.round(meta.regularMarketPrice * 100),
    ...(typeof change === 'number' && Number.isFinite(change) ? { change: change / 100 } : {}),
    ...(positive(meta.fiftyTwoWeekHigh) ? { high52: Math.round(meta.fiftyTwoWeekHigh * 100) } : {}),
    ...(positive(meta.fiftyTwoWeekLow) ? { low52: Math.round(meta.fiftyTwoWeekLow * 100) } : {}),
    ...(typeof meta.longName === 'string' && meta.longName.trim() !== '' ? { name: meta.longName.trim().slice(0, 120) } : {}),
  };
}

/** Closes, payouts and splits of a chart answer; null when it has no closes in reais. */
export function parseHistory(text: string): Omit<TickerHistory, 'at'> | null {
  const result = (JSON.parse(text) as Chart).chart?.result?.[0];
  if (result?.meta?.currency !== 'BRL') return null;
  const offset = typeof result.meta.gmtoffset === 'number' ? result.meta.gmtoffset : -10_800;
  const day = (seconds: number): string => new Date((seconds + offset) * 1000).toISOString().slice(0, 10);
  const close = result.indicators?.quote?.[0]?.close ?? [];
  const closes = (result.timestamp ?? []).flatMap((t, i): Array<[string, number]> => (positive(close[i]) ? [[day(t), Math.round(close[i]! * 100)]] : []));
  if (closes.length === 0) return null;
  const events = <T,>(map: Record<string, T> | undefined, read: (e: T) => [string, number] | null): Array<[string, number]> =>
    Object.values(map ?? {}).map(read).filter((x): x is [string, number] => x !== null).sort((a, b) => a[0].localeCompare(b[0]));
  return {
    closes,
    divs: events(result.events?.dividends, (e) => (positive(e.date) && positive(e.amount) ? [day(e.date), e.amount] : null)),
    splits: events(result.events?.splits, (e) => (positive(e.date) && positive(e.numerator) && positive(e.denominator) ? [day(e.date), e.numerator / e.denominator] : null)),
  };
}

/** The tickers to price: those of the positions, of the entries typed by hand and of the lists of the plan. */
export function tickersOf(store: Store): string[] {
  const codes = [...store.listSourceInvestments().map((p) => p.code), ...readManual(store).filter((e) => e.settledAt === null).map((e) => e.code), ...(readPlan(store).assets ?? []).map((a) => a.code)];
  return [...new Set(codes.map((c) => (c ?? '').trim().toUpperCase()).filter((c) => B3_TICKER.test(c)))].sort().slice(0, MAX_TICKERS);
}

const chartUrl = (ticker: string, query: string): string => `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}.SA?${query}`;

/** The price in an answer of the B3 quotation endpoint; null when B3 does not quote the ticker. */
export function parseB3Quote(text: string): Omit<Quote, 'at'> | null {
  const body = JSON.parse(text) as { BizSts?: { cd?: unknown }; Trad?: Array<{ scty?: { SctyQtn?: { curPrc?: unknown; prcFlcn?: unknown } } }> };
  if (body.BizSts?.cd === 'NOK') return null;
  const quote = body.Trad?.[0]?.scty?.SctyQtn;
  if (!positive(quote?.curPrc)) throw new Error('a resposta da B3 mudou');
  return { price: Math.round(quote.curPrc * 100), ...(typeof quote.prcFlcn === 'number' && Number.isFinite(quote.prcFlcn) ? { change: quote.prcFlcn / 100 } : {}) };
}

/** Reads the tickers whose price is missing or older than an hour and returns how many it got. */
export async function refreshQuotes(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<number> {
  const old = readQuotes(store);
  const due = tickersOf(store).filter((t) => !old[t] || now.getTime() - Date.parse(old[t].at) >= REFRESH_AFTER_MS);
  const found = await readChain<Omit<Quote, 'at'>>(store, now, due, [
    { id: 'yahoo', read: (keys) => eachKey(keys, async (t) => parseQuote(await get(chartUrl(t, 'range=1d&interval=1d')))) },
    { id: 'b3-cotacao', read: (keys) => eachKey(keys, async (t) => parseB3Quote(await get(`https://cotacao.b3.com.br/mds/api/v1/instrumentQuotation/${t}`))) },
  ], (_, quote) => quote.price !== undefined);
  // What the fallback does not give (name, 52 weeks) stays from the reading before.
  const read = Object.fromEntries(Object.entries(found).map(([t, f]) => [t, { ...old[t], ...(f.value as Omit<Quote, 'at'>), at: now.toISOString() }]));
  const got = Object.keys(read).length;
  if (got > 0) store.setSetting(QUOTES_KEY, JSON.stringify({ ...old, ...read }), now.toISOString());
  return got;
}

const HISTORY_AFTER_MS = 12 * 3_600_000;

/** Two years of closes, payouts and splits of each ticker, twice a day. One that cannot be read keeps what it had. */
export async function refreshHistory(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<number> {
  const old = readHistory(store);
  const tickers = tickersOf(store);
  const due = tickers.filter((t) => !old[t] || now.getTime() - Date.parse(old[t].at) >= HISTORY_AFTER_MS);
  const found = await readChain<Omit<TickerHistory, 'at'>>(store, now, due, [
    { id: 'yahoo-historico', read: (keys) => eachKey(keys, async (t) => parseHistory(await get(chartUrl(t, 'range=2y&interval=1d&events=div%2Csplit')))) },
  ], () => true);
  const read: Record<string, TickerHistory> = Object.fromEntries(Object.entries(found).map(([t, f]) => [t, { ...(f.value as Omit<TickerHistory, 'at'>), at: now.toISOString() }]));
  const got = Object.keys(read).length;
  // Tickers that are no longer of interest are dropped.
  if (got > 0) store.setSetting(HISTORY_KEY, JSON.stringify(Object.fromEntries(tickers.flatMap((t) => (read[t] ?? old[t] ? [[t, read[t] ?? old[t]]] : [])))), now.toISOString());
  return got;
}

const PROFILE_AFTER_MS = 30 * 86_400_000;

/** The sector and industry in a search answer for exactly this ticker; null when it is not there. */
export function parseProfile(text: string, ticker: string): Omit<TickerProfile, 'at'> | null {
  const found = (JSON.parse(text) as { quotes?: Array<{ symbol?: unknown; sector?: unknown; industry?: unknown }> }).quotes?.find((q) => q.symbol === `${ticker}.SA`);
  const word = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v.slice(0, 80) : null);
  return found ? { sector: word(found.sector), industry: word(found.industry) } : null;
}

/** What each ticker is, asked once a month. */
export async function refreshProfiles(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<number> {
  const old = readProfiles(store);
  const read: Record<string, TickerProfile> = {};
  for (const ticker of tickersOf(store).filter((t) => !old[t] || now.getTime() - Date.parse(old[t].at) >= PROFILE_AFTER_MS)) {
    try {
      const profile = parseProfile(await get(`https://query1.finance.yahoo.com/v1/finance/search?q=${ticker}.SA&quotesCount=3&newsCount=0`), ticker);
      if (profile !== null) read[ticker] = { ...profile, at: now.toISOString() };
    } catch {
      // Asked again next time.
    }
  }
  const got = Object.keys(read).length;
  if (got > 0) store.setSetting(PROFILES_KEY, JSON.stringify({ ...old, ...read }), now.toISOString());
  return got;
}
