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

/** One asset that is expected to pay again, from its own history. */
export interface ForecastAsset {
  code: string;
  name: string | null;
  /** The next expected payment day. */
  next: string;
  /** Months between payments (1 monthly, 3 quarterly, 6 half-yearly, 12 yearly). */
  every: number;
  /** One payment, in cents: the mean of the last three. */
  each: number;
  /** What it adds up to in the twelve months ahead. */
  total: number;
  /** For a fund whose quota count is known: the quotas held now and what one quota paid, in cents (not rounded). */
  units?: number;
  perUnit?: number;
  /** `market`: from the payouts per unit the market reports; absent, from what landed in the accounts. */
  from?: 'market';
  /** The next one already has its right fixed (the ex day passed) and only waits to be paid. */
  confirmed?: boolean;
  /** The last payments were within a quarter of each other (a fund's monthly income), so the figure is firmer. */
  steady: boolean;
}

export interface ProceedsForecast {
  /** The current month and the eleven after it. The current month counts only what is still to come. */
  months: Array<{ month: string; amount: number; /** The part of `amount` that the owner announced by hand. */ manual: number }>;
  /** The estimates plus what was announced by hand, inside the twelve months. */
  total: number;
  assets: ForecastAsset[];
}

const FORECAST_LOOKBACK_MONTHS = 24;
const STEADY_SPREAD = 0.25;

const monthIndex = (month: string): number => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return y * 12 + (m - 1);
};

/** What the market says an asset paid per unit, and the units held. */
export interface MarketPayer {
  divs: ReadonlyArray<[string, number]>;
  units: number;
  /** Units proven to be held before this ex day: the right to a payout is only confirmed with them. Zero when there is no proof. */
  heldBefore: (ex: string) => number;
  fund: boolean;
}

/** How long after the ex day a payout may still be on its way. */
const PAY_WINDOW_DAYS = 90;
/** Days from the ex day to the money, when no payout of the asset was seen to learn it from. */
const PAY_LAG = { fund: 8, other: 30 };

const plusDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysFrom = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

interface Upcoming {
  day: string;
  amount: number;
  perUnit: number;
  units: number;
  confirmed: boolean;
}

/**
 * The payouts ahead of one asset from the market's figures: those whose ex day passed and did not land yet (confirmed), and then the
 * estimate, which for a fund repeats its last payout every month and for the rest repeats those of the last twelve months a year on.
 */
export function marketUpcoming(payer: MarketPayer, received: readonly Proceed[], today: string): Upcoming[] {
  const divs = [...payer.divs].filter(([day]) => day <= today).sort((a, b) => a[0].localeCompare(b[0]));
  if (payer.units <= 0 || divs.length === 0) return [];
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
  const out: Upcoming[] = [];
  const end = `${addMonths(today.slice(0, 7), 11)}-31`;
  const add = (ex: string, perUnit: number, units: number, confirmed: boolean, expected: string): void => {
    const amount = Math.round(perUnit * units * 100);
    if (amount > 0 && expected <= end) out.push({ day: expected < today ? today : expected, amount, perUnit: perUnit * 100, units, confirmed });
  };
  for (const [ex, perUnit] of divs) {
    // A payout long overdue, or from before the app saw this asset, is not waited for.
    const late = daysFrom(ex, today);
    if (paidEx.has(ex) || late > (payer.fund ? lag + 20 : PAY_WINDOW_DAYS)) continue;
    // Bought after the ex day, or no proof of holding before it: nothing is promised.
    add(ex, perUnit, payer.heldBefore(ex), true, plusDays(ex, lag));
  }
  if (payer.fund) {
    const [lastEx, perUnit] = divs.at(-1)!;
    for (let k = 1; k <= 13; k++) {
      const month = addMonths(lastEx.slice(0, 7), k);
      const ex = `${month}-${String(Math.min(28, Number(lastEx.slice(8, 10)))).padStart(2, '0')}`;
      add(ex, perUnit, payer.units, false, plusDays(ex, lag));
    }
  } else {
    for (const [ex, perUnit] of divs) {
      if (daysFrom(ex, today) > 365) continue;
      const next = plusDays(ex, 365);
      if (next > today) add(next, perUnit, payer.units, false, plusDays(next, lag));
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * What the assets still held are expected to pay in the next twelve months, from what each paid before. There is no payout calendar
 * in the data the app reads (Open Finance and AUVP report only what was paid), so this is an estimate and says so:
 * an asset needs at least two paying months in the last 24; the gap between them (the middle one) is its rhythm; the amount is the mean of its last
 * three payments; and one that missed more than two rhythms has stopped and is left out. A real estate fund is taken as monthly and repeats
 * its last payout (or a newer one typed by the owner), so one is enough. Quantities are not tracked per payment,
 * so buying or selling units since then is not reflected. A payout the owner announced by hand wins over the estimate of the same asset in the
 * same month (one that is late counts in the current month).
 */
export function forecastProceeds(proceeds: readonly Proceed[], held: ReadonlyMap<string, { name: string; /** A real estate fund: it pays every month. */ fund?: boolean; /** Quotas held now. */ units?: number; /** Quotas held on a day, when a reading of it was kept. */ unitsOn?: (day: string) => number | null }>, today: string, manual: ReadonlyArray<Pick<ManualProceed, 'code' | 'day' | 'amount'>> = [], market: ReadonlyMap<string, MarketPayer> = new Map()): ProceedsForecast {
  const currentMonth = today.slice(0, 7);
  const todayDay = Number(today.slice(8, 10));
  const since = addMonths(currentMonth, -(FORECAST_LOOKBACK_MONTHS - 1));
  const last = addMonths(currentMonth, 11);
  const months = new Map<string, number>();
  const manualMonths = new Map<string, number>();
  for (let m = currentMonth; m <= last; m = addMonths(m, 1)) months.set(m, 0);
  const monthOfManual = (day: string): string => (day.slice(0, 7) < currentMonth ? currentMonth : day.slice(0, 7));
  const announced = new Set(manual.map((e) => `${e.code}|${monthOfManual(e.day)}`));

  const byCode = new Map<string, Map<string, { amount: number; day: number }>>();
  for (const p of proceeds) {
    if (p.code === null || !held.has(p.code) || p.day.slice(0, 7) < since) continue;
    const perMonth = byCode.get(p.code) ?? new Map<string, { amount: number; day: number }>();
    const key = p.day.slice(0, 7);
    const row = perMonth.get(key) ?? { amount: 0, day: 0 };
    row.amount += p.amount;
    row.day = Math.max(row.day, Number(p.day.slice(8, 10)));
    perMonth.set(key, row);
    byCode.set(p.code, perMonth);
  }

  // A real estate fund pays every month about the same, so one payout is enough to repeat it, and so is one the owner typed: the newer of
  // the two is the base. It also covers a fund that has not paid into an account yet.
  for (const e of manual) {
    if (held.get(e.code)?.fund && !byCode.has(e.code)) byCode.set(e.code, new Map());
  }

  const assets: ForecastAsset[] = [];
  // Where the market reports what each unit paid, it wins over the history of the accounts.
  const fromMarket = new Set<string>();
  for (const [code, payer] of market) {
    const upcoming = marketUpcoming(payer, proceeds.filter((p) => p.code === code), today).filter((u) => !announced.has(`${code}|${u.day.slice(0, 7)}`) && months.has(u.day.slice(0, 7)));
    if (upcoming.length === 0) continue;
    fromMarket.add(code);
    for (const u of upcoming) months.set(u.day.slice(0, 7), months.get(u.day.slice(0, 7))! + u.amount);
    const first = upcoming[0]!;
    const recent = payer.divs.slice(-3).map(([, v]) => v);
    const mean = recent.reduce((s, v) => s + v, 0) / recent.length;
    const perYear = payer.divs.filter(([day]) => daysFrom(day, today) <= 365).length;
    const every = payer.fund ? 1 : Math.min(12, Math.max(1, Math.round(12 / Math.max(1, perYear))));
    assets.push({ code, name: held.get(code)?.name ?? null, next: first.day, every, each: first.amount, total: upcoming.reduce((s, u) => s + u.amount, 0), steady: recent.every((v) => Math.abs(v - mean) <= mean * STEADY_SPREAD), units: first.units, perUnit: first.perUnit, from: 'market', ...(first.confirmed ? { confirmed: true } : {}) });
  }
  for (const [code, perMonth] of byCode) {
    if (fromMarket.has(code)) continue;
    const fund = held.get(code)?.fund === true;
    const paid = [...perMonth.keys()].sort();
    const typed = fund ? manual.filter((e) => e.code === code).sort((a, b) => a.day.localeCompare(b.day)).at(-1) : undefined;
    let every = 1;
    let lastMonth = paid.at(-1);
    let each: number;
    let steady = true;
    let payDay: number;
    let units: number | undefined;
    let perUnit: number | undefined;
    if (typed && (lastMonth === undefined || typed.day.slice(0, 7) > lastMonth)) {
      lastMonth = typed.day.slice(0, 7);
      each = typed.amount;
      payDay = Number(typed.day.slice(8, 10));
    } else {
      if (lastMonth === undefined || (!fund && paid.length < 2)) continue;
      payDay = perMonth.get(lastMonth)!.day;
      if (fund) {
        each = perMonth.get(lastMonth)!.amount;
        // The payout is for the quotas held when it was paid: what one quota paid follows the quotas held now.
        const own = held.get(code)!;
        const paidFor = own.unitsOn?.(`${lastMonth}-${String(payDay).padStart(2, '0')}`) ?? own.units;
        if (own.units && paidFor) {
          units = own.units;
          perUnit = each / paidFor;
          each = Math.round(perUnit * units);
        }
      }
      else {
        const gaps = paid.slice(1).map((m, i) => monthIndex(m) - monthIndex(paid[i]!)).sort((a, b) => a - b);
        every = Math.min(12, Math.max(1, gaps[Math.floor((gaps.length - 1) / 2)]!));
        const recent = paid.slice(-3).map((m) => perMonth.get(m)!.amount);
        const mean = recent.reduce((s, v) => s + v, 0) / recent.length;
        each = Math.round(mean);
        steady = recent.every((v) => Math.abs(v - mean) <= mean * STEADY_SPREAD);
      }
    }
    if (monthIndex(currentMonth) - monthIndex(lastMonth) > every * 2 || each <= 0) continue;

    let month = addMonths(lastMonth, every);
    // Due before today and not seen: it is late, not still to come, so the next one is the estimate.
    while (month < currentMonth || (month === currentMonth && payDay < todayDay)) month = addMonths(month, every);
    let next: string | null = null;
    let total = 0;
    for (; month <= last; month = addMonths(month, every)) {
      const [y, m] = month.split('-').map(Number) as [number, number];
      if (announced.has(`${code}|${month}`)) continue;
      const day = `${month}-${String(Math.min(payDay, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`;
      next ??= day;
      total += each;
      months.set(month, (months.get(month) ?? 0) + each);
    }
    if (next !== null) assets.push({ code, name: held.get(code)?.name ?? null, next, every, each, total, steady, ...(units === undefined ? {} : { units, perUnit }) });
  }
  let announcedTotal = 0;
  for (const e of manual) {
    const month = monthOfManual(e.day);
    if (!months.has(month)) continue;
    months.set(month, (months.get(month) ?? 0) + e.amount);
    manualMonths.set(month, (manualMonths.get(month) ?? 0) + e.amount);
    announcedTotal += e.amount;
  }
  assets.sort((a, b) => a.next.localeCompare(b.next) || b.total - a.total || a.code.localeCompare(b.code));
  return { months: [...months].map(([month, amount]) => ({ month, amount, manual: manualMonths.get(month) ?? 0 })), total: assets.reduce((s, a) => s + a.total, 0) + announcedTotal, assets };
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
  /** An estimate of the next twelve months from each asset's own history, with what the owner announced by hand; the app has no payout calendar. */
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

  const held = new Map<string, { name: string; value: number; fund: boolean; units: number; unitsOn?: (day: string) => number | null }>();
  for (const p of activeInvestments(store).visible) {
    const code = p.code?.trim().toUpperCase();
    if (!code) continue;
    const row = held.get(code) ?? { name: p.name, value: 0, fund: p.subtype === 'REAL_ESTATE_FUND', units: 0 };
    row.value += p.balance;
    row.units += p.quantity ?? 0;
    held.set(code, row);
  }
  // The quotas of each fund on the days a reading was kept, so a payout is divided by what was held when it came in.
  const snapshots = store.listPositionSnapshots();
  for (const [code, row] of held) {
    const byDay = new Map<string, number>();
    for (const s of snapshots) if (s.code?.trim().toUpperCase() === code && s.quantity !== null) byDay.set(s.day, (byDay.get(s.day) ?? 0) + s.quantity);
    const days = [...byDay.keys()].sort();
    row.unitsOn = (day) => {
      const at = days.filter((d) => d <= day).at(-1);
      return at === undefined ? null : byDay.get(at)!;
    };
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
  // Proof of holding before an ex day: the last reading of the portfolio dated before it, plus purchases typed by hand before it.
  // Without any reading that old, only a position the source says was bought before counts.
  const readDay = (s: { day: string; referenceDate: string | null }): string => (s.referenceDate !== null && s.referenceDate < s.day ? s.referenceDate : s.day);
  const typed = readManual(store).filter((e) => e.settledAt === null && e.side !== 'sell');
  const positions = activeInvestments(store).visible.filter((p) => p.sourceId !== MANUAL_SOURCE);
  const heldBefore = (code: string) => (ex: string): number => {
    const bought = typed.filter((e) => e.code === code && e.day < ex).reduce((s, e) => s + (e.quantity ?? 0), 0);
    const earlier = snapshots.filter((s) => readDay(s) < ex);
    const last = earlier.map(readDay).sort().at(-1);
    const read = last === undefined
      ? positions.filter((p) => p.code?.trim().toUpperCase() === code && p.purchaseDate !== null && p.purchaseDate < ex).reduce((s, p) => s + (p.quantity ?? 0), 0)
      : earlier.filter((s) => readDay(s) === last && s.code?.trim().toUpperCase() === code).reduce((s, x) => s + (x.quantity ?? 0), 0);
    return read + bought;
  };
  for (const [code, row] of held) {
    const history = histories[code];
    if (history && history.divs.length > 0 && now.getTime() - Date.parse(history.at) < 10 * 86_400_000) market.set(code, { divs: history.divs, units: row.units, heldBefore: heldBefore(code), fund: row.fund });
  }
  return { generatedAt: now.toISOString(), totals, months: [...months].map(([month, amount]) => ({ month, amount })), assets, entries: proceeds.slice(0, ENTRIES_SHOWN), entryCount: proceeds.length, forecast: forecastProceeds(proceeds, held, today, pending, market), manual: pending.map((e) => ({ ...e, late: e.day < today })), held: [...held].map(([code, row]) => ({ code, name: row.name })).sort((a, b) => a.code.localeCompare(b.code)) };
}
