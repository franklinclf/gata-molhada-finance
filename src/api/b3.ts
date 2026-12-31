import type { Store } from '../store/store.ts';
import { EVENTS_KEY, readEvents, type CashEvent, type IssuerEvents } from './market-cache.ts';
import { tickersOf } from './quotes.ts';
import { eachKey, readChain } from './sources.ts';

/**
 * Announced payouts, from the endpoint behind the listed companies pages of B3. It is not documented, so anything unexpected is read as
 * nothing and the market history (Yahoo Finance) stays as the fallback. Only the four letters of each ticker are sent.
 */
const REFRESH_AFTER_MS = 12 * 3_600_000;
const BASE = 'https://sistemaswebb3-listados.b3.com.br/listedCompaniesProxy/CompanyCall/GetListedSupplementCompany';

export const eventsUrl = (issuer: string): string => `${BASE}/${Buffer.from(JSON.stringify({ issuingCompany: issuer, language: 'pt-br' })).toString('base64')}`;

/** "23/12/2026" as a day; null for a missing one and for the year 9999 B3 writes when there is no date yet. */
function day(value: unknown): string | null {
  const m = typeof value === 'string' ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value) : null;
  return m && m[3]! < '9999' ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** The cash payouts of an answer; null when it is not the expected shape. */
export function parseEvents(text: string): CashEvent[] | null {
  let body = JSON.parse(text) as unknown;
  if (typeof body === 'string') body = JSON.parse(body) as unknown;
  const rows = (Array.isArray(body) ? (body[0] as { cashDividends?: unknown } | undefined) : undefined)?.cashDividends;
  if (!Array.isArray(rows)) return null;
  const seen = new Map<string, CashEvent>();
  for (const row of rows as Array<Record<string, unknown>>) {
    const lastDay = day(row.lastDatePrior);
    const rate = typeof row.rate === 'string' ? Number(row.rate.replaceAll('.', '').replace(',', '.')) : NaN;
    if (lastDay === null || !(rate > 0) || typeof row.isinCode !== 'string' || typeof row.label !== 'string') continue;
    const event = { isin: row.isinCode, label: row.label.trim(), rate, lastDay, payDay: day(row.paymentDate) };
    seen.set(Object.values(event).join('|'), event);
  }
  return [...seen.values()];
}

/** Reads the issuers that are missing or half a day old, one after the other, and returns how many it got. */
export async function refreshEvents(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<number> {
  const old = readEvents(store);
  const issuers = [...new Set(tickersOf(store).map((t) => t.slice(0, 4)))];
  const due = issuers.filter((i) => !old[i] || now.getTime() - Date.parse(old[i].at) >= REFRESH_AFTER_MS);
  const found = await readChain<{ cash: CashEvent[] }>(store, now, due, [{
    id: 'b3-proventos',
    read: (keys) => eachKey(keys, async (issuer) => {
      const cash = parseEvents(await get(eventsUrl(issuer)));
      if (cash === null) throw new Error('a resposta da B3 mudou');
      return { cash };
    }),
  }], () => true);
  const read: Record<string, IssuerEvents> = Object.fromEntries(Object.entries(found).map(([issuer, f]) => [issuer, { at: now.toISOString(), cash: f.value.cash! }]));
  const got = Object.keys(read).length;
  if (got > 0) store.setSetting(EVENTS_KEY, JSON.stringify(Object.fromEntries(issuers.flatMap((i) => (read[i] ?? old[i] ? [[i, read[i] ?? old[i]]] : [])))), now.toISOString());
  return got;
}
