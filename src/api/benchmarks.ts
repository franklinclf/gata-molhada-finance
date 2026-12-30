import { addDays } from '../core/dates.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';

/** What a portfolio is compared with. The numbers come from public sources and are only read, never sent anything. */
export interface BenchmarkSeries {
  key: 'cdi' | 'ibov' | 'sp500' | 'usd';
  label: string;
  /** Index with 100 on the first day of the range, so it can sit on the same chart as the portfolio return. */
  points: Array<{ day: string; index: number }>;
}

export interface BenchmarkView {
  /** When the sources were last read; null when never. */
  fetchedAt: string | null;
  series: BenchmarkSeries[];
}

interface Cache {
  fetchedAt: string;
  /** Daily CDI rate in percent, by day. */
  cdi: Array<[string, number]>;
  /** Closing level by day. */
  ibov: Array<[string, number]>;
  sp500: Array<[string, number]>;
  /** The dollar in reais. */
  usd?: Array<[string, number]>;
  /** Monthly IPCA in percent, by the first day of the month. */
  ipca?: Array<[string, number]>;
}

const KEY = 'benchmarks_cache';
const YEARS = 3;
const REFRESH_AFTER_MS = 12 * 3_600_000;
const brDate = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/** The BCB (Banco Central) series 12 is the daily CDI rate, in percent: [{ data: "02/12/2026", valor: "0.054266" }]. */
export function parseCdi(text: string): Array<[string, number]> {
  const rows = JSON.parse(text) as unknown;
  if (!Array.isArray(rows)) return [];
  const out: Array<[string, number]> = [];
  for (const row of rows as Array<{ data?: unknown; valor?: unknown }>) {
    if (typeof row.data !== 'string' || typeof row.valor !== 'string') continue;
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row.data);
    const rate = Number(row.valor);
    if (m && Number.isFinite(rate)) out.push([`${m[3]}-${m[2]}-${m[1]}`, rate]);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

/** The chart endpoint of Yahoo Finance: timestamps in seconds and the closing level of each. */
export function parseYahoo(text: string): Array<[string, number]> {
  const body = JSON.parse(text) as { chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> } };
  const result = body.chart?.result?.[0];
  const stamps = result?.timestamp;
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!stamps || !closes) return [];
  const out: Array<[string, number]> = [];
  stamps.forEach((t, i) => {
    const close = closes[i];
    if (typeof close === 'number' && Number.isFinite(close)) out.push([new Date(t * 1000).toISOString().slice(0, 10), close]);
  });
  return out;
}

/** Reads the three series and keeps them in `settings`. A source that fails leaves its old values; nothing fails the caller. */
export async function refreshBenchmarks(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<boolean> {
  const previous = readCache(store);
  // A cache saved before a series existed (or whose read of it failed) does not wait for its age.
  if (previous && previous.ipca?.length && previous.usd?.length && now.getTime() - Date.parse(previous.fetchedAt) < REFRESH_AFTER_MS) return false;
  const today = localDay(now.toISOString());
  const from = addDays(today, -365 * YEARS);
  const tryGet = async <T,>(url: string, parse: (text: string) => T): Promise<T | null> => {
    try {
      return parse(await get(url));
    } catch {
      return null;
    }
  };
  const [cdi, ibov, sp500, ipca, usd] = await Promise.all([
    tryGet(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=${brDate(from)}&dataFinal=${brDate(today)}`, parseCdi),
    tryGet(`https://query1.finance.yahoo.com/v8/finance/chart/%5EBVSP?range=${YEARS}y&interval=1d`, parseYahoo),
    tryGet(`https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=${YEARS}y&interval=1d`, parseYahoo),
    // Series 433 has the same shape as the CDI one.
    tryGet(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json&dataInicial=${brDate(from)}&dataFinal=${brDate(today)}`, parseCdi),
    tryGet(`https://query1.finance.yahoo.com/v8/finance/chart/BRL%3DX?range=${YEARS}y&interval=1d`, parseYahoo),
  ]);
  if (!cdi && !ibov && !sp500) return false;
  const next: Cache = { fetchedAt: now.toISOString(), cdi: cdi ?? previous?.cdi ?? [], ibov: ibov ?? previous?.ibov ?? [], sp500: sp500 ?? previous?.sp500 ?? [], ipca: ipca ?? previous?.ipca ?? [], usd: usd ?? previous?.usd ?? [] };
  store.setSetting(KEY, JSON.stringify(next), now.toISOString());
  return true;
}

function readCache(store: Store): Cache | null {
  const raw = store.getSetting(KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Cache;
    return Array.isArray(value.cdi) && Array.isArray(value.ibov) && Array.isArray(value.sp500) && typeof value.fetchedAt === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** The series from `from` on, each as an index that starts at 100 on its first day in the range. */
export function benchmarkView(store: Store, from: string): BenchmarkView {
  const cache = readCache(store);
  if (!cache) return { fetchedAt: null, series: [] };
  const series: BenchmarkSeries[] = [];
  const cdi = cache.cdi.filter(([day]) => day >= from);
  if (cdi.length > 0) {
    let factor = 100;
    series.push({ key: 'cdi', label: 'CDI', points: cdi.map(([day, rate]) => ({ day, index: (factor *= 1 + rate / 100) })) });
  }
  for (const [key, label, rows] of [['ibov', 'Ibovespa', cache.ibov], ['sp500', 'S&P 500', cache.sp500], ['usd', 'Dólar', cache.usd ?? []]] as const) {
    const inside = rows.filter(([day]) => day >= from);
    if (inside.length > 0) series.push({ key, label, points: inside.map(([day, close]) => ({ day, index: (close / inside[0]![1]) * 100 })) });
  }
  return { fetchedAt: cache.fetchedAt, series };
}

/** CDI and IPCA of the last twelve months as yearly percentages; null until enough of each has been read. */
export function yearlyIndexes(store: Store): { cdi: number | null; ipca: number | null } {
  const cache = readCache(store);
  const compound = (rows: Array<[string, number]>, count: number): number | null => (rows.length < count ? null : (rows.slice(-count).reduce((f, [, r]) => f * (1 + r / 100), 1) - 1) * 100);
  // 252 business days and 12 months.
  return { cdi: compound(cache?.cdi ?? [], 252), ipca: compound(cache?.ipca ?? [], 12) };
}
