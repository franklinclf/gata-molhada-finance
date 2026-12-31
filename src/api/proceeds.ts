import { readBrokerTrades } from './broker-trades.ts';
import { addMonths } from '../core/dates.ts';
import { normalizeName } from '../core/names.ts';
import { taxYear } from '../core/tax-rules.ts';
import { effectiveRules } from './tax-settings.ts';
import { DATA_START, localDay } from '../core/time.ts';
import type { CanonicalAccount } from '../core/canonical.ts';
import type { Store } from '../store/store.ts';
import { effectiveTransactions, visibleAccounts, type EffectiveTransaction, type ViewOptions } from './scope.ts';
import { activeInvestments } from './investments.ts';
import { isinFits, readEvents, readHistory, type CashEvent } from './market-cache.ts';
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
  /** The day it is paid. `estimated` when the source gives only the ex day, or no payment date yet. */
  day: string;
  estimated: boolean;
  amount: number;
  /** Units held before the ex day, and what one paid, in cents (not rounded). */
  units: number;
  perUnit: number;
  /** What B3 calls it. Without B3, a fund pays its income and a share is told only by what the owner typed, else null. */
  kind: ProceedKind | null;
  /** The entry typed by hand that says the same, shown as one with this, so it can still be changed or removed. */
  typed: TypedPayout | null;
  /** What the market figures give, when the amount shown is the owner's and differs from it. */
  computed: number | null;
}

export type TypedPayout = Pick<ManualProceed, 'id' | 'code' | 'day' | 'amount'> & { kind?: ProceedKind };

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
  /** What B3 announced for this paper. When present it replaces `divs`. */
  events?: ReadonlyArray<CashEvent>;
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

/** How long a payout past its payment day is still waited for, and how far from that day its credit may land. */
const LATE_DAYS = 7;

function kindOf(event: CashEvent): ProceedKind {
  const label = event.label.toUpperCase();
  if (label.includes('CAP PROPRIO')) return 'jcp';
  if (label.startsWith('DIVIDENDO')) return 'dividend';
  return label.startsWith('RENDIMENTO') && /^BR.{4}CTF/.test(event.isin) ? 'fund' : 'other';
}

/** The announced payouts of one asset whose ex day passed with the owner holding it and that did not land in an account yet. */
export function announcedPayouts(payer: MarketPayer, received: readonly Proceed[], today: string, jcpRate: number = taxYear(Number(today.slice(0, 4))).jcpRate): Array<{ day: string; estimated: boolean; amount: number; units: number; perUnit: number; kind: ProceedKind }> {
  const free = [...received];
  const events = [...(payer.events ?? [])].sort((a, b) => (a.payDay ?? a.lastDay).localeCompare(b.payDay ?? b.lastDay) || b.rate - a.rate);
  return events.flatMap((e) => {
    const ex = plusDays(e.lastDay, 1);
    // Until the ex day the asset can still be sold, so nothing is certain.
    if (ex > today) return [];
    const units = payer.heldBefore(ex);
    const kind = kindOf(e);
    // B3 announces the gross amount; interest on equity lands with the income tax already taken.
    const rate = kind === 'jcp' ? e.rate * (1 - jcpRate) : e.rate;
    const amount = Math.round(rate * units * 100);
    if (amount <= 0) return [];
    // Each credit settles one payout: of the same kind when the bank says it, else the closest in amount (JCP lands net of tax).
    const near = free.filter((p) => (e.payDay === null ? p.day > e.lastDay && daysFrom(e.lastDay, p.day) <= PAY_WINDOW_DAYS : Math.abs(daysFrom(e.payDay, p.day)) <= LATE_DAYS));
    const rank = (p: Proceed): number => (p.kind === kind ? 0 : 1);
    const got = near.sort((a, b) => rank(a) - rank(b) || Math.abs(a.amount - amount) - Math.abs(b.amount - amount))[0];
    if (got) {
      free.splice(free.indexOf(got), 1);
      return [];
    }
    const lag = payer.fund ? PAY_LAG.fund : PAY_LAG.other;
    const late = e.payDay === null ? daysFrom(e.lastDay, today) > PAY_WINDOW_DAYS : daysFrom(e.payDay, today) > LATE_DAYS;
    if (late) return [];
    const guess = plusDays(ex, lag);
    return [{ day: e.payDay ?? (guess < today ? today : guess), estimated: e.payDay === null, amount, units, perUnit: rate * 100, kind }];
  });
}

/** Rounding between the broker and the announced figures. */
const CENTS_SLACK = 2;
/** Days between the two dates of one payout: holidays and banks move it a little; a day only guessed can be further off. */
const DATE_SLACK = 10;
const GUESS_SLACK = 45;

type Payout = Omit<ExpectedPayout, 'typed' | 'computed'>;

/**
 * Puts what the owner typed together with the confirmed payouts of the same asset and kind, so the money counts once. The surest rules go
 * first, over all of them, so a loose one does not take what belongs to another:
 * 1. the same amount within a few cents, paid in the same month or a few days apart;
 * 2. JCP typed by its gross amount;
 * 3. several payouts of one day that add up to what was typed;
 * 4. the same day with another amount, where the owner saw what the broker shows.
 * The amount shown is the owner's, except for a gross JCP, where what lands is the net one.
 */
export function mergeTyped(payouts: readonly Payout[], manual: readonly TypedPayout[], jcpRate: number): { confirmed: ExpectedPayout[]; free: TypedPayout[] } {
  const free = new Set(manual);
  const open = new Set(payouts);
  const out: ExpectedPayout[] = [];
  const sameKind = (c: Payout, e: TypedPayout): boolean => c.kind === null || e.kind === undefined || e.kind === c.kind || e.kind === 'other' || c.kind === 'other';
  const near = (c: Payout, e: TypedPayout): boolean =>
    e.code === c.code && (e.day.slice(0, 7) === c.day.slice(0, 7) || Math.abs(daysFrom(c.day, e.day)) <= (c.estimated ? GUESS_SLACK : DATE_SLACK));
  const close = (a: number, b: number): boolean => Math.abs(a - b) <= CENTS_SLACK;
  const take = (parts: Payout[], typed: TypedPayout, amount: number): void => {
    const [first] = parts as [Payout];
    const computed = parts.reduce((s, p) => s + p.amount, 0);
    for (const p of parts) open.delete(p);
    free.delete(typed);
    out.push({ ...first, kind: first.kind ?? typed.kind ?? null, perUnit: parts.reduce((s, p) => s + p.perUnit, 0), amount, typed, computed: computed === amount ? null : computed });
  };
  const pair = (fits: (c: Payout, e: TypedPayout) => boolean, amountOf: (c: Payout, e: TypedPayout) => number): void => {
    for (const c of [...open]) {
      const [best] = [...free].filter((e) => near(c, e) && fits(c, e)).sort((a, b) => Math.abs(a.amount - c.amount) - Math.abs(b.amount - c.amount) || Math.abs(daysFrom(c.day, a.day)) - Math.abs(daysFrom(c.day, b.day)));
      if (best) take([c], best, amountOf(c, best));
    }
  };
  pair((c, e) => sameKind(c, e) && close(c.amount, e.amount), (_, e) => e.amount);
  // The same figure under another kind is the kind picked wrong when typing: the other rules, where the figures differ, still ask for it.
  pair((c, e) => close(c.amount, e.amount), (_, e) => e.amount);
  pair((c, e) => sameKind(c, e) && c.kind === 'jcp' && close(c.amount / (1 - jcpRate), e.amount), (c) => c.amount);
  for (const e of [...free]) {
    const groups = new Map<string, Payout[]>();
    for (const c of open) if (near(c, e) && sameKind(c, e)) groups.set(`${c.day}|${c.kind}`, [...(groups.get(`${c.day}|${c.kind}`) ?? []), c]);
    const parts = [...groups.values()].find((g) => g.length > 1 && close(g.reduce((s, c) => s + c.amount, 0), e.amount));
    if (parts) take(parts, e, e.amount);
  }
  pair((c, e) => sameKind(c, e) && c.day === e.day, (_, e) => e.amount);
  return { confirmed: [...out, ...[...open].map((c) => ({ ...c, typed: null, computed: null }))], free: [...free] };
}

/** What is still to come: the confirmed payouts and what the owner typed, each counted once. A late one typed counts in the current month. */
export function forecastProceeds(proceeds: readonly Proceed[], names: ReadonlyMap<string, { name: string }>, today: string, manual: readonly TypedPayout[] = [], market: ReadonlyMap<string, MarketPayer> = new Map(), jcpRate: number = taxYear(Number(today.slice(0, 4))).jcpRate): ProceedsForecast {
  const currentMonth = today.slice(0, 7);
  const monthOf = (day: string): string => (day.slice(0, 7) < currentMonth ? currentMonth : day.slice(0, 7));
  const expected: Payout[] = [];
  for (const [code, payer] of market) {
    const received = proceeds.filter((p) => p.code === code);
    const payouts = payer.events
      ? announcedPayouts(payer, received, today, jcpRate)
      : confirmedPayouts(payer, received, today).map((c) => ({ ...c, estimated: true, kind: null }));
    for (const c of payouts) expected.push({ code, name: names.get(code)?.name ?? null, ...c, kind: c.kind ?? (payer.fund ? 'fund' : null) });
  }
  const { confirmed, free } = mergeTyped(expected, manual, jcpRate);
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

/** A credit the bank only calls "provento" takes the kind of the announced payout paid around that day, when they agree on one. */
function withAnnouncedKinds(proceeds: Proceed[], events: Record<string, { cash: CashEvent[] }>): Proceed[] {
  return proceeds.map((p) => {
    if (p.kind !== 'other' || p.code === null) return p;
    const near = (events[p.code.slice(0, 4)]?.cash ?? []).filter((e) => e.payDay !== null && isinFits(p.code!, e.isin) && Math.abs(daysFrom(e.payDay, p.day)) <= LATE_DAYS);
    const kinds = new Set(near.map(kindOf));
    return kinds.size === 1 ? { ...p, kind: [...kinds][0]! } : p;
  });
}

/**
 * The proventos the banks listed before the app's history starts. The rest of the app begins on that day; the proventos take these too,
 * for the totals and to learn how long each asset takes to pay. The same credit from two sources counts once.
 */
export function earlierProceeds(store: Store, options: ViewOptions = {}): Proceed[] {
  const accounts = new Map(visibleAccounts(store, options).flatMap((a) => a.refs.map((r) => [`${r.sourceId}|${r.externalId}`, a] as const)));
  const found = new Map<string, Proceed[]>();
  for (const sourceId of new Set(store.listCanonicalAccounts().flatMap((a) => a.refs.map((r) => r.sourceId)))) {
    const mine = new Map<string, Proceed[]>();
    for (const t of store.listSourceTransactions(sourceId)) {
      const account = accounts.get(`${sourceId}|${t.accountExternalId}`);
      const day = localDay(t.occurredAt);
      const what = account && t.status === 'posted' && t.amount > 0 && day < DATA_START ? proceedOf(t.description) : null;
      if (!account || !what) continue;
      const key = `${account.id}|${day}|${t.amount}|${what.code}|${what.kind}`;
      mine.set(key, [...(mine.get(key) ?? []), { id: `${sourceId}:${t.externalId}`, day, amount: t.amount, code: what.code, kind: what.kind, institution: account.institution, description: t.description }]);
    }
    for (const [key, list] of mine) if (list.length > (found.get(key)?.length ?? 0)) found.set(key, list);
  }
  return [...found.values()].flat();
}

export function proceedsView(store: Store, now: Date, options: ViewOptions = {}): ProceedsView {
  const today = localDay(now.toISOString());
  const events = readEvents(store);
  const proceeds = withAnnouncedKinds([...realProceeds(store, options), ...earlierProceeds(store, options)].sort((a, b) => b.day.localeCompare(a.day) || a.id.localeCompare(b.id)), events);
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
  // Proof of holding before an ex day: the last reading of the portfolio dated before it, plus purchases typed by hand before it, and
  // what the broker traded since that reading.
  // Without any reading that old, only a position the source says was bought before counts.
  // The day the app read it, not the date the source puts on the position: that one can be older than purchases the reading already holds.
  const typed = readManual(store).filter((e) => e.settledAt === null && e.side !== 'sell');
  const broker = readBrokerTrades(store);
  const positions = activeInvestments(store).visible.filter((p) => p.sourceId !== MANUAL_SOURCE);
  const heldBefore = (code: string) => (ex: string): number => {
    const bought = typed.filter((e) => e.code === code && e.day < ex).reduce((s, e) => s + (e.quantity ?? 0), 0);
    const earlier = snapshots.filter((s) => s.day < ex);
    const last = earlier.map((s) => s.day).sort().at(-1);
    const read = last === undefined
      ? positions.filter((p) => p.code?.trim().toUpperCase() === code && p.purchaseDate !== null && p.purchaseDate < ex).reduce((s, p) => s + (p.quantity ?? 0), 0)
      : earlier.filter((s) => s.day === last && s.code?.trim().toUpperCase() === code).reduce((s, x) => s + (x.quantity ?? 0), 0);
    const traded = broker.filter((t) => t.code === code && t.day < ex && (last === undefined || t.day > last)).reduce((s, t) => s + (t.side === 'buy' ? t.quantity : -t.quantity), 0);
    // A purchase typed and the broker's record of it are the same one.
    return Math.max(0, read + (traded > 0 ? Math.max(bought, traded) : bought + traded));
  };
  for (const [code, row] of held) {
    const history = histories[code];
    const fresh = (at: string): boolean => now.getTime() - Date.parse(at) < 10 * 86_400_000;
    const issuer = events[code.slice(0, 4)];
    const announced = issuer && fresh(issuer.at) ? issuer.cash.filter((e) => isinFits(code, e.isin)) : [];
    const divs = history && fresh(history.at) ? history.divs : [];
    if (announced.length > 0 || divs.length > 0) market.set(code, { divs, heldBefore: heldBefore(code), fund: row.fund, ...(announced.length > 0 ? { events: announced } : {}) });
  }
  const forecast = forecastProceeds(proceeds, held, today, pending, market, effectiveRules(store, Number(today.slice(0, 4))).jcpRate);
  return { generatedAt: now.toISOString(), totals, months: [...months].map(([month, amount]) => ({ month, amount })), assets, entries: proceeds.slice(0, ENTRIES_SHOWN), entryCount: proceeds.length, forecast, manual: pending.filter((e) => !forecast.confirmed.some((c) => c.typed?.id === e.id)).map((e) => ({ ...e, late: e.day < today })), held: [...held].map(([code, row]) => ({ code, name: row.name })).sort((a, b) => a.code.localeCompare(b.code)) };
}
