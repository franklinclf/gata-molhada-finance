import { addMonths } from '../core/dates.ts';
import { normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import type { CanonicalAccount } from '../core/canonical.ts';
import type { Store } from '../store/store.ts';
import { effectiveTransactions, visibleAccounts, type EffectiveTransaction, type ViewOptions } from './scope.ts';
import { activeInvestments } from './investments.ts';
import { readHistory } from './market-cache.ts';
import { MANUAL_SOURCE, readManual } from './manual-investments.ts';
import { matchSettled, readManualProceeds, type ManualProceed } from './manual-proceeds.ts';

/** What an asset paid: a dividend, interest on equity (JCP), the income of a real estate fund, a bond coupon, or another payout. */
export type ProceedKind = 'dividend' | 'jcp' | 'fund' | 'coupon' | 'other';

export interface Proceed {
  id: string;
  day: string;
  /** In cents, positive. */
  amount: number;
  /** The ticker of the asset that paid, when the text names one. */
  code: string | null;
  kind: ProceedKind;
  institution: string;
  /** What the bank wrote. */
  description: string;
}

const TICKER = /\b([A-Z]{4}\d{1,2})\b/;
const CASH_YIELD = /aplic aut|saldo remunerado|conta remunerada|credito remuneracao|rend pago/;

/**
 * Whether a credit is a provento (a payout of an asset the owner holds) and which one. The interest a bank pays on money sitting in an
 * account ("rendimento saldo remunerado", the piggy bank) is not: it has no asset behind it and stays a plain yield.
 */
export function proceedOf(description: string): { kind: ProceedKind; code: string | null } | null {
  const text = normalizeName(description);
  const code = TICKER.exec(description.toUpperCase())?.[1] ?? null;
  if (/\b(jscp|jcp|juros sobre capital)\b/.test(text)) return { kind: 'jcp', code };
  if (/\bdividendos?\b/.test(text)) return { kind: 'dividend', code };
  if (/\bcupom\b/.test(text) && !CASH_YIELD.test(text)) return { kind: 'coupon', code };
  if (/\bproventos?\b/.test(text)) return { kind: 'other', code };
  // "Rendimento" alone is the interest of an account; with the ticker of a fund it is that fund's monthly income.
  if (/\brendimentos?\b/.test(text) && code !== null && !CASH_YIELD.test(text)) return { kind: 'fund', code };
  return null;
}

/** The proventos among some transactions: posted credits that the owner did not set aside. */
export function collectProceeds(transactions: readonly EffectiveTransaction[], accounts: readonly Pick<CanonicalAccount, 'id' | 'institution'>[]): Proceed[] {
  const institution = new Map(accounts.map((a) => [a.id, a.institution]));
  const out: Proceed[] = [];
  for (const t of transactions) {
    if (t.excluded || t.status !== 'posted' || t.amount <= 0) continue;
    const found = proceedOf(t.description);
    if (!found) continue;
    out.push({ id: t.id, day: localDay(t.occurredAt), amount: t.amount, code: found.code, kind: found.kind, institution: institution.get(t.accountId) ?? '', description: t.description });
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || a.id.localeCompare(b.id));
}

export interface ProceedsTotals {
  all: number;
  last12: number;
  year: number;
}

/** Totals over all the proventos, and per ticker. A provento with no ticker counts in the totals only. */
export function totalsOf(proceeds: readonly Proceed[], today: string): { totals: ProceedsTotals; byCode: Map<string, { total: number; last12: number; count: number; lastDay: string; kinds: Set<ProceedKind> }> } {
  const since = `${addMonths(today.slice(0, 7), -11)}-01`;
  const year = today.slice(0, 4);
  const totals: ProceedsTotals = { all: 0, last12: 0, year: 0 };
  const byCode = new Map<string, { total: number; last12: number; count: number; lastDay: string; kinds: Set<ProceedKind> }>();
  for (const p of proceeds) {
    totals.all += p.amount;
    if (p.day >= since) totals.last12 += p.amount;
    if (p.day.startsWith(year)) totals.year += p.amount;
    if (p.code === null) continue;
    const row = byCode.get(p.code) ?? { total: 0, last12: 0, count: 0, lastDay: p.day, kinds: new Set<ProceedKind>() };
    row.total += p.amount;
    if (p.day >= since) row.last12 += p.amount;
    row.count += 1;
    if (p.day > row.lastDay) row.lastDay = p.day;
    row.kinds.add(p.kind);
    byCode.set(p.code, row);
  }
  return { totals, byCode };
}

/** A payout that is certain: the owner held the asset before its ex day and the money did not land yet. */
export interface ExpectedPayout {
  code: string;
  name: string | null;
  /** The day it is expected to be paid (the market gives the ex day only). */
  day: string;
  amount: number;
  /** Units held before the ex day, and what one paid, in cents (not rounded). */
  units: number;
  perUnit: number;
  /** A fund pays its income; for a share the market does not tell dividend from JCP, so only what the owner typed says it, else null. */
  kind: ProceedKind | null;
  /** The entry typed by hand that says the same (same asset, month and amount), shown as one with this. */
  manualId: string | null;
}

export interface ProceedsForecast {
  /** The months that have something to come, oldest first. `manual` is the part of `amount` typed by the owner. */
  months: Array<{ month: string; amount: number; manual: number }>;
  total: number;
  confirmed: ExpectedPayout[];
}

/** What the market says an asset paid per unit. */
export interface MarketPayer {
  divs: ReadonlyArray<[string, number]>;
  /** Units proven to be held before this ex day. Zero when there is no proof. */
  heldBefore: (ex: string) => number;
  fund: boolean;
}

/** How long after the ex day a payout may still be on its way. */
const PAY_WINDOW_DAYS = 90;
/** Days from the ex day to the money, when no payout of the asset was seen to learn it from. */
const PAY_LAG = { fund: 8, other: 30 };

const plusDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysFrom = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The payouts of one asset whose ex day passed with the owner holding it and that did not land in an account yet. */
export function confirmedPayouts(payer: MarketPayer, received: readonly Proceed[], today: string): Array<{ day: string; amount: number; units: number; perUnit: number }> {
  const divs = [...payer.divs].filter(([day]) => day <= today).sort((a, b) => a[0].localeCompare(b[0]));
  // Match each payout with the ex day before it, once, to learn the lag and to know what already arrived.
  const paidEx = new Set<string>();
  const lags: number[] = [];
  for (const p of [...received].sort((a, b) => a.day.localeCompare(b.day))) {
    const ex = [...divs].reverse().find(([day]) => !paidEx.has(day) && day <= p.day && daysFrom(day, p.day) <= PAY_WINDOW_DAYS);
    if (ex) {
      paidEx.add(ex[0]);
      lags.push(daysFrom(ex[0], p.day));
    }
  }
  const lag = lags.sort((a, b) => a - b)[Math.floor((lags.length - 1) / 2)] ?? (payer.fund ? PAY_LAG.fund : PAY_LAG.other);
  return divs.flatMap(([ex, perUnit]) => {
    // A payout long overdue is not waited for.
    if (paidEx.has(ex) || daysFrom(ex, today) > (payer.fund ? lag + 20 : PAY_WINDOW_DAYS)) return [];
    // Bought after the ex day, or no proof of holding before it: nothing is promised.
    const units = payer.heldBefore(ex);
    const amount = Math.round(perUnit * units * 100);
    const expected = plusDays(ex, lag);
    return amount > 0 ? [{ day: expected < today ? today : expected, amount, units, perUnit: perUnit * 100 }] : [];
  });
}

/**
 * What is still to come: the confirmed payouts and what the owner typed. One typed for the same asset, month and amount as a confirmed
 * one is the same money, counted once; one with another amount stays beside it. A late one typed counts in the current month.
 */
export function forecastProceeds(proceeds: readonly Proceed[], names: ReadonlyMap<string, { name: string }>, today: string, manual: ReadonlyArray<Pick<ManualProceed, 'id' | 'code' | 'day' | 'amount'> & { kind?: ProceedKind }> = [], market: ReadonlyMap<string, MarketPayer> = new Map()): ProceedsForecast {
  const currentMonth = today.slice(0, 7);
  const monthOf = (day: string): string => (day.slice(0, 7) < currentMonth ? currentMonth : day.slice(0, 7));
  const free = [...manual];
  const confirmed: ExpectedPayout[] = [];
  for (const [code, payer] of market) {
    for (const c of confirmedPayouts(payer, proceeds.filter((p) => p.code === code), today)) {
      const at = free.findIndex((e) => e.code === code && e.amount === c.amount && monthOf(e.day) === monthOf(c.day));
      const typed = at < 0 ? null : free.splice(at, 1)[0]!;
      confirmed.push({ code, name: names.get(code)?.name ?? null, ...c, kind: payer.fund ? 'fund' : typed?.kind ?? null, manualId: typed?.id ?? null });
    }
  }
  confirmed.sort((a, b) => a.day.localeCompare(b.day) || a.code.localeCompare(b.code));
  const months = new Map<string, { amount: number; manual: number }>();
  const add = (month: string, amount: number, typed: number): void => {
    const row = months.get(month) ?? { amount: 0, manual: 0 };
    months.set(month, { amount: row.amount + amount, manual: row.manual + typed });
  };
  for (const c of confirmed) add(monthOf(c.day), c.amount, 0);
  for (const e of free) add(monthOf(e.day), e.amount, e.amount);
  const list = [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v }));
  return { months: list, total: list.reduce((s, m) => s + m.amount, 0), confirmed };
}

export interface ProceedsView {
  generatedAt: string;
  totals: ProceedsTotals;
  /** The last twelve months, oldest first. */
  months: Array<{ month: string; amount: number }>;
  /** Per asset, the biggest in the last twelve months first. `yieldPct` is what it paid in twelve months over what it is worth now, for what is still held. */
  assets: Array<{ code: string | null; name: string | null; total: number; last12: number; count: number; lastDay: string; kinds: ProceedKind[]; held: boolean; yieldPct: number | null }>;
  /** The newest payouts. */
  entries: Proceed[];
  /** How many payouts there are in all (`entries` is cut). */
  entryCount: number;
  /** What is certain to come and what the owner typed. */
  forecast: ProceedsForecast;
  /** What the owner announced by hand and no real payout has covered yet, by expected day. `late`: the day has passed. */
  manual: Array<ManualProceed & { late: boolean }>;
  /** The assets in the portfolio with a ticker, for typing the one a payout refers to. */
  held: Array<{ code: string; name: string }>;
}

const ENTRIES_SHOWN = 100;

/** The payouts that really came in, from the transactions of the accounts in view. */
export function realProceeds(store: Store, options: ViewOptions = {}): Proceed[] {
  const accounts = visibleAccounts(store, options);
  return collectProceeds(effectiveTransactions(store, options, accounts), accounts);
}

export function proceedsView(store: Store, now: Date, options: ViewOptions = {}): ProceedsView {
  const today = localDay(now.toISOString());
  const proceeds = realProceeds(store, options);
  const { totals, byCode } = totalsOf(proceeds, today);

  const currentMonth = today.slice(0, 7);
  const first = addMonths(currentMonth, -11);
  const months = new Map<string, number>();
  for (let m = first; m <= currentMonth; m = addMonths(m, 1)) months.set(m, 0);
  for (const p of proceeds) {
    const key = p.day.slice(0, 7);
    if (months.has(key)) months.set(key, (months.get(key) ?? 0) + p.amount);
  }

  const held = new Map<string, { name: string; value: number; fund: boolean }>();
  for (const p of activeInvestments(store).visible) {
    const code = p.code?.trim().toUpperCase();
    if (!code) continue;
    const row = held.get(code) ?? { name: p.name, value: 0, fund: p.subtype === 'REAL_ESTATE_FUND' };
    row.value += p.balance;
    held.set(code, row);
  }
  const assets = [...byCode].map(([code, row]) => {
    const own = held.get(code);
    return { code, name: own?.name ?? null, total: row.total, last12: row.last12, count: row.count, lastDay: row.lastDay, kinds: [...row.kinds], held: own !== undefined, yieldPct: own && own.value > 0 ? (row.last12 / own.value) * 100 : null };
  }).sort((a, b) => b.last12 - a.last12 || b.total - a.total || (a.code ?? '').localeCompare(b.code ?? ''));

  // What was announced and no real payout covers yet; a payout that arrived counts at once, even before the entry is cleaned up.
  const announced = readManualProceeds(store);
  const covered = matchSettled(announced, proceeds);
  const pending = announced.filter((e) => !covered.has(e.id)).sort((a, b) => a.day.localeCompare(b.day) || a.createdAt.localeCompare(b.createdAt));
  // Payouts per unit the market reports, when read in the last ten days; an older reading falls back to the history.
  const histories = readHistory(store);
  const market = new Map<string, MarketPayer>();
  const snapshots = store.listPositionSnapshots();
  // Proof of holding before an ex day: the last reading of the portfolio dated before it, plus purchases typed by hand before it.
  // Without any reading that old, only a position the source says was bought before counts.
  // The day the app read it, not the date the source puts on the position: that one can be older than purchases the reading already holds.
  const typed = readManual(store).filter((e) => e.settledAt === null && e.side !== 'sell');
  const positions = activeInvestments(store).visible.filter((p) => p.sourceId !== MANUAL_SOURCE);
  const heldBefore = (code: string) => (ex: string): number => {
    const bought = typed.filter((e) => e.code === code && e.day < ex).reduce((s, e) => s + (e.quantity ?? 0), 0);
    const earlier = snapshots.filter((s) => s.day < ex);
    const last = earlier.map((s) => s.day).sort().at(-1);
    const read = last === undefined
      ? positions.filter((p) => p.code?.trim().toUpperCase() === code && p.purchaseDate !== null && p.purchaseDate < ex).reduce((s, p) => s + (p.quantity ?? 0), 0)
      : earlier.filter((s) => s.day === last && s.code?.trim().toUpperCase() === code).reduce((s, x) => s + (x.quantity ?? 0), 0);
    return read + bought;
  };
  for (const [code, row] of held) {
    const history = histories[code];
    if (history && history.divs.length > 0 && now.getTime() - Date.parse(history.at) < 10 * 86_400_000) market.set(code, { divs: history.divs, heldBefore: heldBefore(code), fund: row.fund });
  }
  const forecast = forecastProceeds(proceeds, held, today, pending, market);
  return { generatedAt: now.toISOString(), totals, months: [...months].map(([month, amount]) => ({ month, amount })), assets, entries: proceeds.slice(0, ENTRIES_SHOWN), entryCount: proceeds.length, forecast, manual: pending.filter((e) => !forecast.confirmed.some((c) => c.manualId === e.id)).map((e) => ({ ...e, late: e.day < today })), held: [...held].map(([code, row]) => ({ code, name: row.name })).sort((a, b) => a.code.localeCompare(b.code)) };
}
