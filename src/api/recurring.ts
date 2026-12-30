import { isBusinessDay, previousBusinessDay } from '../core/business-days.ts';
import { merchantOf } from '../core/merchant.ts';
import { addMonths, dayNumber, nextMonth } from '../core/dates.ts';
import { normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import { categoryMeanings, meaningOf } from './category-meaning.ts';
import type { RecurringOverride, Store } from '../store/store.ts';
import { cleanCategoryName } from './mutations.ts';
import { loanRecurring } from './loans.ts';
import { effectiveTransactions, type ViewOptions } from './scope.ts';

export interface RecurringItem {
  /** Stable key: direction and merchant. A payer that pays twice a month gives two items with the same key, one per day of the month. */
  key: string;
  name: string;
  direction: 'in' | 'out';
  /** Typical amount in cents, positive. */
  amount: number;
  /** fixed: the amount is almost always the same. variable: it moves, like a utility bill. */
  kind: 'fixed' | 'variable';
  /** Typical day of the month. */
  dayOfMonth: number;
  occurrences: number;
  lastDay: string;
  /** The day the next one is expected. For a credit it is the business day before when the typical day is a weekend or holiday. */
  nextDay: string;
  /** True when the expected day has passed by more than a few days and nothing came. */
  late: boolean;
  category: string | null;
  /** Where it mostly happens: a card charge is inside the card bill and not a separate payment from the bank. */
  account: 'bank' | 'card';
  /** What the owner called it, or charges of a subscription category: a subscription, another recurring charge, or neither said. */
  label: 'subscription' | 'recurring' | null;
  /** True when the owner corrected the name, amount or day of this expense (`PUT /api/recurring/override`). */
  edited: boolean;
  /** True when the owner marked it, so it is listed even before the app has enough charges to detect it. */
  manual: boolean;
  /** The charges come about once a month. False for a marked item whose history says otherwise: its day and next date are not a promise, and it is not projected or counted as a monthly weight. */
  regular: boolean;
  /** Rent paid in parts: what is still due this month when part of it was already paid. The next day is then in this month. Null otherwise. */
  rest: number | null;
  /** A marked item that stopped: nothing came for more than two intervals. It stays listed so the owner sees it and can remove the mark, but is not expected any more. */
  stale: boolean;
  /** Months between charges: 1 for a monthly bill, 12 for a yearly one (an insurance, a tax). */
  periodMonths: 1 | 2 | 3 | 6 | 12;
  /** Two charges so far that look monthly (same amount, same day). Listed for the owner to confirm, and not projected or counted until then. */
  possible: boolean;
  /** The amount changed and stayed: the last two charges are the new price, the ones before them were `from`. Null when the price held. */
  change: { from: number; to: number; on: string } | null;
  /** Every past charge fell on a business day, so a payment day on a weekend or holiday is expected on the next business day. */
  businessDaysOnly: boolean;
  /** An income the owner registered that stands for this credit. The calendar and the outlook use that one, not the detected amount. */
  registered: { amount: number; dayOfMonth: number } | null;
  /** The names of other items the owner merged into this one. */
  merged: string[];
  /** The last expected day, for an item that ends (the last installment of a registered loan). Nothing is projected after it. */
  endsOn?: string;
  /** The payment the owner pointed at by hand for the last expected day (it came under another name or amount). Null when none. */
  linked: LinkedPayment | null;
  /** A loan's installments still to come, each with its own amount (the last one can differ by a cent). Projections use these instead of `amount` repeated. */
  remaining?: Array<{ day: string; amount: number }>;
}

export interface LinkedPayment {
  transactionId: string;
  /** The day of the transaction. */
  day: string;
  name: string;
  /** Positive amount in cents. */
  amount: number;
  /** The expected day this transaction paid. */
  due: string;
}

/** An item the projections can count on: one that comes about every month and has not stopped. */
export const isExpected = (r: RecurringItem): boolean => r.regular && !r.stale;

const DAY = 86_400_000;
const dayString = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);
const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

const MIN_OCCURRENCES = 3;
const INTERVAL = { low: 24, high: 38 };
/** The rhythms recognised, with the gap in days that fits each. A yearly or half-yearly charge needs only two occurrences. */
const PERIODS = [
  { months: 1, low: 24, high: 38, min: 3 },
  { months: 2, low: 54, high: 68, min: 3 },
  { months: 3, low: 82, high: 100, min: 3 },
  { months: 6, low: 165, high: 200, min: 2 },
  { months: 12, low: 340, high: 390, min: 2 },
] as const;
type Period = (typeof PERIODS)[number];
const MONTH_DAYS = 30.44;
/** Two charges look monthly when they differ in amount by no more than this share and in day of the month by at most `POSSIBLE_DAY_SPREAD`. */
const POSSIBLE_AMOUNT_BAND = 0.02;
const POSSIBLE_DAY_SPREAD = 3;
/** A possible item is listed only while its last charge is this recent. */
const POSSIBLE_RECENT_DAYS = 45;
/** The new price must differ from the old one by more than this to be called a change. */
const PRICE_CHANGE_MIN = 0.03;

function cadenceOf(gaps: number[]): Period | null {
  if (gaps.length === 0) return null;
  const middle = median(gaps);
  for (const p of PERIODS) {
    if (middle >= p.low && middle <= p.high && gaps.filter((g) => g >= p.low && g <= p.high).length / gaps.length >= 0.7) return p;
  }
  return null;
}
/** A late item is one the expected day passed by this many days. */
const LATE_AFTER_DAYS = 5;
/** Days of the month this close are the same day that moved (a weekend, a holiday). */
const SAME_DAY_SPREAD = 5;
/** A payer whose credits come less than this many days apart (median) pays more than once a month. */
const SPLIT_BELOW_DAYS = 20;
/** Categories paid every month by nature: two payments in two months in a row are enough. */
const RENT_CATEGORIES = new Set(['Aluguel']);
/** Categories that are a subscription without the owner saying so. */
const SUBSCRIPTION_CATEGORIES = new Set(['Assinaturas e streaming', 'Academia']);

/** An expected day this close after a day paid by hand is the same payment. */
const SETTLED_WITHIN_DAYS = 15;
/** How far two days of the month are, going around the turn of the month. */
const monthDayGap = (a: number, b: number): number => Math.min(Math.abs(a - b), 31 - Math.abs(a - b));
/** Transactions older than this are not offered as the payment of a late item. */
const CANDIDATE_DAYS = 45;
const MAX_CANDIDATES = 100;
/** Setting that holds the payments the owner linked by hand (JSON list of `RecurringLink`). */
export const RECURRING_LINKS_KEY = 'recurring_links';

interface RecurringLink {
  key: string;
  dayOfMonth: number;
  due: string;
  transactionId: string;
}

export function recurringLinks(store: Store): RecurringLink[] {
  try {
    const parsed: unknown = JSON.parse(store.getSetting(RECURRING_LINKS_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return (parsed as Array<Partial<RecurringLink> | null>).filter((l): l is RecurringLink => typeof l?.key === 'string' && typeof l.dayOfMonth === 'number' && typeof l.due === 'string' && typeof l.transactionId === 'string');
  } catch {
    return [];
  }
}

export interface PaymentCandidate {
  id: string;
  day: string;
  name: string;
  /** Positive amount in cents. */
  amount: number;
}

/** The recent transactions that could have paid an item: same direction, not a move between own accounts, not linked yet. Newest first. */
export function paymentCandidates(store: Store, key: string, now: Date, opts: ViewOptions = {}): PaymentCandidate[] {
  const today = localDay(now.toISOString());
  const from = dayString(dayNumber(today) - CANDIDATE_DAYS);
  const used = new Set(recurringLinks(store).map((l) => l.transactionId));
  const incoming = key.startsWith('in|');
  return effectiveTransactions(store, opts)
    .filter((t) => !t.excluded && t.role === null && !t.installment && t.status !== 'pending' && t.amount !== 0 && t.amount > 0 === incoming && !used.has(t.id))
    .map((t) => ({ id: t.id, day: localDay(t.occurredAt), name: merchantOf(t), amount: Math.abs(t.amount) }))
    .filter((c) => c.day >= from && c.day <= today)
    .sort((a, b) => b.day.localeCompare(a.day) || b.amount - a.amount)
    .slice(0, MAX_CANDIDATES);
}

/**
 * The owner says which transaction paid a late item, or takes that back (`linked` false). The item then counts as paid (or
 * received) for the latest expected day that has passed, and the next one is expected a period later.
 */
export function linkRecurring(store: Store, input: Record<string, unknown>, now: Date, opts: ViewOptions = {}): RecurringResult {
  const { key, dayOfMonth, transactionId, linked = true } = input;
  if (typeof key !== 'string' || !/^(in|out)\|.{1,120}$/.test(key)) return { ok: false, status: 400, error: 'key is not a recurring item key' };
  if (typeof transactionId !== 'string' || transactionId === '') return { ok: false, status: 400, error: 'transactionId is required' };
  if (typeof linked !== 'boolean') return { ok: false, status: 400, error: 'linked must be true or false' };
  const links = recurringLinks(store);
  const save = (next: RecurringLink[]): RecurringResult => {
    store.setSetting(RECURRING_LINKS_KEY, JSON.stringify(next), now.toISOString());
    return { ok: true };
  };
  if (!linked) return save(links.filter((l) => !(l.key === key && l.transactionId === transactionId)));
  const item = detectRecurring(store, now, opts)
    .filter((r) => r.key === key && r.late && !r.remaining)
    .sort((a, b) => monthDayGap(a.dayOfMonth, Number(dayOfMonth)) - monthDayGap(b.dayOfMonth, Number(dayOfMonth)))[0];
  if (!item) return { ok: false, status: 409, error: 'this item is not late' };
  if (!paymentCandidates(store, key, now, opts).some((c) => c.id === transactionId)) return { ok: false, status: 400, error: 'this transaction cannot pay this item' };
  const today = localDay(now.toISOString());
  let due = item.nextDay;
  for (let month = addMonths(due.slice(0, 7), item.periodMonths); dayInMonth(month, item.dayOfMonth) <= today; month = addMonths(month, item.periodMonths)) due = dayInMonth(month, item.dayOfMonth);
  return save([...links, { key, dayOfMonth: item.dayOfMonth, due, transactionId }]);
}

/** The same day of the month in a month, clamped to the month length. */
export function dayInMonth(month: string, day: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

interface Occurrence {
  /** What the category stands for when the owner renamed it (category-meaning.ts). */
  meaning: string | null;
  day: number;
  amount: number;
  category: string | null;
  name: string;
  month: string;
  card: boolean;
}

const dayOfMonthOf = (o: Occurrence): number => Number(dayString(o.day).slice(8, 10));

/** Charges of one merchant on the same day are one occurrence (two payments of one bill, a second purchase in the same visit), oldest first. */
function mergeSameDay(list: Occurrence[]): Occurrence[] {
  const out: Occurrence[] = [];
  for (const o of [...list].sort((a, b) => a.day - b.day)) {
    const last = out.at(-1);
    if (last && last.day === o.day) out[out.length - 1] = { ...o, amount: last.amount + o.amount, category: o.category ?? last.category };
    else out.push(o);
  }
  return out;
}

/** Credits of one payer split by the day of the month they come on: a salary paid around the 10th and around the 25th is two monthly items. */
function byDayOfMonth(list: Occurrence[]): Occurrence[][] {
  const clusters: Occurrence[][] = [];
  for (const o of [...list].sort((a, b) => dayOfMonthOf(a) - dayOfMonthOf(b))) {
    const last = clusters.at(-1);
    if (last && dayOfMonthOf(o) - dayOfMonthOf(last.at(-1)!) <= SAME_DAY_SPREAD) last.push(o);
    else clusters.push([o]);
  }
  // The end of a month and the start of the next are close too.
  if (clusters.length > 1 && dayOfMonthOf(clusters[0]![0]!) + 31 - dayOfMonthOf(clusters.at(-1)!.at(-1)!) <= SAME_DAY_SPREAD) clusters[0]!.push(...clusters.pop()!);
  return clusters.map((c) => c.sort((a, b) => a.day - b.day));
}

/**
 * Rent paid in two months in a row with about the same total (one month may be split in two payments): the latest month's total.
 * When the latest month is the current one and only part of it is paid, the rhythm is judged on the last two complete months
 * instead, and `rest` is what is still due this month.
 */
function rentAmount(sorted: Occurrence[], today: string): { amount: number; rest: number | null } | null {
  if (!sorted.some((o) => o.category !== null && RENT_CATEGORIES.has(o.meaning!))) return null;
  const totals = new Map<string, number>();
  for (const o of sorted) totals.set(o.month, (totals.get(o.month) ?? 0) + o.amount);
  const months = [...totals.keys()].sort();
  const judge = (list: string[]): number | null => {
    if (list.length < 2 || nextMonth(list.at(-2)!) !== list.at(-1)) return null;
    const [a, b] = [totals.get(list.at(-2)!)!, totals.get(list.at(-1)!)!];
    return Math.abs(a - b) <= Math.max(a, b) * 0.1 ? b : null;
  };
  const whole = judge(months);
  if (whole !== null) return { amount: whole, rest: null };
  const current = today.slice(0, 7);
  if (months.at(-1) !== current) return null;
  const complete = judge(months.filter((m) => m < current));
  if (complete === null) return null;
  const rest = complete - totals.get(current)!;
  return { amount: complete, rest: rest > 0 ? rest : null };
}

/**
 * Charges and credits that come back about every month with a steady amount, found from the transactions themselves:
 * at least three, in three different months, a gap of about a month between them, an amount that stays within 10%
 * (fixed) or 45% (variable), and a last one recent enough that it was not cancelled. Rent needs only two months in a row.
 * A payer that pays more than once a month is split by the day of the month, also when the owner marked it. Installments have their own plan and are
 * left out, and so are moves the app does not count as spending or income.
 */
export function detectRecurring(store: Store, now: Date, opts: ViewOptions = {}): RecurringItem[] {
  // Loan installments already matched carry a role, so detection skipped them: the registered loan is the only item for its debits.
  return [...detect(store, now, opts, false), ...loanRecurring(store, now, opts)].sort((a, b) => a.nextDay.localeCompare(b.nextDay) || a.name.localeCompare(b.name));
}

/** The items the owner said are not recurring, as the app would list them otherwise, so one can be brought back. */
export function ignoredRecurring(store: Store, now: Date, opts: ViewOptions = {}): RecurringItem[] {
  return detect(store, now, opts, true);
}

function detect(store: Store, now: Date, opts: ViewOptions, onlyIgnored: boolean): RecurringItem[] {
  const today = localDay(now.toISOString());
  const ignored = store.listRecurringIgnored();
  const overrides = store.listRecurringOverrides();
  const cardIds = new Set(store.listCanonicalAccounts().filter((a) => a.kind === 'credit_card').map((a) => a.id));
  const aliases = recurringAliases(store);
  const meanings = categoryMeanings(store);
  /** The names that were merged into an item, by the key they were merged into. */
  const mergedNames = new Map<string, Set<string>>();
  /** The name the item the others were merged into is called by its own charges. */
  const ownNames = new Map<string, string>();
  const groups = new Map<string, Occurrence[]>();
  for (const t of effectiveTransactions(store, opts)) {
    if (t.excluded || t.role !== null || t.installment || t.status === 'pending') continue;
    const name = merchantOf(t);
    if (name.length < 2) continue;
    const own = `${t.amount < 0 ? 'out' : 'in'}|${name.toLowerCase()}`;
    // Two names the owner said are one merchant share a key, the one it was merged into.
    const key = aliases.get(own) ?? own;
    if (key !== own) mergedNames.set(key, (mergedNames.get(key) ?? new Set()).add(name));
    else ownNames.set(key, name);
    const day = localDay(t.occurredAt);
    // A charge dated ahead (scheduled debit, planned entry) has not happened: counting it as the last one would push the next
    // expected date a month ahead, and the calendar would show neither the real charge nor the expected one.
    if (day > today) continue;
    groups.set(key, [...(groups.get(key) ?? []), { day: dayNumber(day), amount: Math.abs(t.amount), category: t.category, meaning: t.category === null ? null : meaningOf(meanings, t.category), name, month: day.slice(0, 7), card: cardIds.has(t.accountId) }]);
  }
  // A merchant the owner marked by amount is split: the charges near each marked amount are an item of their own, and the rest stay with the merchant.
  for (const [base, cents] of recurringScopes(store)) {
    const list = groups.get(base);
    if (!list) continue;
    let rest = list;
    for (const c of cents) {
      groups.set(`${base}#${c}`, rest.filter((o) => nearScope(o.amount, c)));
      rest = rest.filter((o) => !nearScope(o.amount, c));
    }
    groups.set(base, rest);
  }
  const marks = store.listRecurringMarks();
  const links = recurringLinks(store);
  const linkedIds = new Set(links.map((l) => l.transactionId));
  const linkedTx = new Map(effectiveTransactions(store, opts).filter((t) => linkedIds.has(t.id) && !t.excluded).map((t) => [t.id, t]));
  const items: RecurringItem[] = [];
  const gapsOf = (sorted: Occurrence[]) => sorted.slice(1).map((o, i) => o.day - sorted[i]!.day);
  for (const [key, list] of groups) {
    if (list.length === 0) continue;
    const mark = marks.get(key) ?? null;
    if (onlyIgnored ? !(ignored.has(key) && mark === null) : ignored.has(key) && mark === null) continue;
    const merged = mergeSameDay(list);
    const gaps = gapsOf(merged);
    const split = key.startsWith('in|') && gaps.length >= MIN_OCCURRENCES && median(gaps) < SPLIT_BELOW_DAYS ? byDayOfMonth(merged) : [merged];
    // A marked payer is split too, or marking it would turn two monthly credits into one with gaps of two weeks. Only when the split
    // finds two rhythms with more than one credit each, so scattered days are not turned into several items.
    const parts = mark === null || split.filter((c) => c.length >= 2).length >= 2 ? split : [merged];
    // A payment linked by hand belongs to one item: of a payer's two, the one whose day is nearest.
    const paid = new Map<Occurrence[], LinkedPayment>();
    for (const link of links.filter((l) => l.key === key).sort((a, b) => a.due.localeCompare(b.due))) {
      const t = linkedTx.get(link.transactionId);
      if (!t) continue;
      const far = (part: Occurrence[]) => monthDayGap(dayOfMonthOf(part.at(-1)!), link.dayOfMonth);
      const part = [...parts].sort((a, b) => far(a) - far(b))[0]!;
      paid.set(part, { transactionId: t.id, day: localDay(t.occurredAt), name: merchantOf(t), amount: Math.abs(t.amount), due: link.due });
    }
    for (const sorted of parts) {
      const item = itemOf(key, sorted, gapsOf(sorted), mark, today, overrides.get(key) ?? null, paid.get(sorted) ?? null);
      if (item) {
        const base = key.split('#')[0]!;
        const name = item.edited || !mergedNames.has(base) ? item.name : (ownNames.get(base) ?? item.name);
        items.push({ ...item, name, merged: [...(mergedNames.get(base) ?? [])].filter((n) => n !== name).sort() });
      }
    }
  }
  withRegisteredIncome(store, items);
  return items.sort((a, b) => a.nextDay.localeCompare(b.nextDay) || a.name.localeCompare(b.name));
}

function itemOf(key: string, sorted: Occurrence[], gaps: number[], mark: 'subscription' | 'recurring' | null, today: string, override: RecurringOverride | null, paid: LinkedPayment | null): RecurringItem | null {
  const amounts = sorted.map((o) => o.amount);
  const cadence = cadenceOf(gaps);
  // A price that changed and stayed: the last two charges agree with each other and differ from the ones before. The new price is the one to expect.
  let change: RecurringItem['change'] = null;
  let series = amounts;
  if (amounts.length >= 3) {
    const [a, b] = amounts.slice(-2) as [number, number];
    const prior = amounts.slice(0, -2);
    const before = median(prior);
    if (Math.abs(a - b) <= b * 0.02 && Math.abs(b - before) > before * PRICE_CHANGE_MIN && prior.filter((x) => Math.abs(x - before) <= before * 0.1).length / prior.length >= 0.7) {
      change = { from: before, to: b, on: dayString(sorted.at(-2)!.day) };
      series = [a, b];
    }
  }
  let amount = median(series);
  const near = (band: number) => series.filter((a) => Math.abs(a - amount) <= amount * band).length / series.length;
  let interval = cadence ? cadence.months * MONTH_DAYS : gaps.length > 0 ? median(gaps) : 30;
  let kind: 'fixed' | 'variable' | null = near(0.1) >= 0.7 ? 'fixed' : near(0.45) >= 0.8 ? 'variable' : null;
  // A bill that moves (a utility) is expected at about its latest level, not at the average of years ago.
  if (kind === 'variable') amount = Math.round(series.slice(-3).reduce((sum, a) => sum + a, 0) / Math.min(3, series.length));
  let regular = true;
  let possible = false;
  // The part of this month's rent still to pay: the typical day and the next date then come from the complete months.
  let rest: number | null = null;
  if (mark === null) {
    // Detected from the charges alone.
    const enough = cadence !== null && sorted.length >= cadence.min && (cadence.months !== 1 || new Set(sorted.map((o) => o.month)).size >= MIN_OCCURRENCES);
    const rent = key.startsWith('out|') ? rentAmount(sorted, today) : null;
    if (!(enough && kind !== null)) {
      if (rent !== null) {
        [amount, kind, interval, rest] = [rent.amount, 'fixed', 30, rent.rest];
      } else if (looksMonthly(sorted, gaps, today)) {
        // Two charges alike, a month apart: worth showing for the owner to confirm, not worth counting on yet.
        [amount, kind, interval, possible, regular] = [median(amounts), 'fixed', 30, true, false];
      } else return null;
    }
  } else {
    // The owner said it is recurring: it is listed from the first charge, assumed monthly unless the gaps say otherwise.
    regular = gaps.length === 0 || cadence !== null;
    if (cadence === null) interval = 30;
    kind ??= 'variable';
  }
  const periodMonths = (possible ? 1 : (cadence?.months ?? 1)) as RecurringItem['periodMonths'];
  const last = sorted.at(-1)!;
  const lastDay = paid && paid.day > dayString(last.day) ? paid.day : dayString(last.day);
  const stale = dayNumber(today) - dayNumber(lastDay) > interval * 2.2;
  if (stale && mark === null) return null;
  // The typical day comes from the last three; when they are far apart (or across the turn of a month) the last one is the best guess.
  const basis = rest === null ? sorted : sorted.filter((o) => o.month < today.slice(0, 7));
  const anchor = basis.at(-1)!;
  const recent = basis.slice(-3).map(dayOfMonthOf);
  const detectedDay = Math.max(...recent) - Math.min(...recent) > SAME_DAY_SPREAD ? recent.at(-1)! : median(recent);
  // The owner's corrections apply to expenses only; an income is corrected through the registered income.
  const edit = key.startsWith('out|') ? override : null;
  const dayOfMonth = edit?.dayOfMonth ?? detectedDay;
  // The next one is the typical day in the month of the last one, moved a period ahead until it is a real interval after the last one.
  // A credit (a salary, say) on a weekend or holiday comes on the business day before; a payment keeps its day.
  const incoming = key.startsWith('in|');
  const dayOf = (m: string): string => (incoming ? previousBusinessDay(dayInMonth(m, dayOfMonth)) : dayInMonth(m, dayOfMonth));
  let month = dayString(anchor.day).slice(0, 7);
  let next = dayOf(month);
  const minGap = cadence && !possible ? cadence.low : INTERVAL.low;
  while (dayNumber(next) - anchor.day < minGap) {
    month = addMonths(month, periodMonths);
    next = dayOf(month);
  }
  // The expected day the owner says was paid is settled: the next one is a period later.
  if (paid) {
    while (dayNumber(next) - dayNumber(paid.due) < SETTLED_WITHIN_DAYS) {
      month = addMonths(month, periodMonths);
      next = dayOf(month);
      rest = null;
    }
  }
  const category = [...sorted].reverse().find((o) => o.category !== null)?.category ?? null;
  const meaning = [...sorted].reverse().find((o) => o.meaning !== null)?.meaning ?? null;
  const label = mark ?? (meaning !== null && SUBSCRIPTION_CATEGORIES.has(meaning) ? 'subscription' : null);
  return {
    key,
    name: edit?.name ?? last.name,
    direction: key.startsWith('out') ? 'out' : 'in',
    amount: edit?.amount ?? amount,
    kind,
    dayOfMonth,
    occurrences: sorted.length,
    lastDay,
    nextDay: next,
    late: regular && !stale && sorted.length >= 2 && dayNumber(today) - dayNumber(next) > LATE_AFTER_DAYS,
    category,
    account: sorted.filter((o) => o.card).length > sorted.length / 2 ? 'card' : 'bank',
    label,
    edited: edit !== null,
    manual: mark !== null,
    regular,
    rest,
    stale,
    periodMonths,
    possible,
    change,
    businessDaysOnly: key.startsWith('out|') && sorted.length >= 3 && sorted.slice(-6).every((o) => isBusinessDay(dayString(o.day))),
    registered: null,
    merged: [],
    // Shown while it is the latest settled day, so it can be undone.
    linked: paid && dayNumber(today) - dayNumber(paid.due) <= periodMonths * 40 ? paid : null,
  };
}

/** Exactly two charges, a month apart, of the same amount on about the same day of the month, the last one recent. */
function looksMonthly(sorted: Occurrence[], gaps: number[], today: string): boolean {
  if (sorted.length !== 2 || gaps[0]! < INTERVAL.low || gaps[0]! > INTERVAL.high) return false;
  const [a, b] = sorted as [Occurrence, Occurrence];
  const spread = Math.abs(dayOfMonthOf(a) - dayOfMonthOf(b));
  return Math.abs(a.amount - b.amount) <= Math.max(a.amount, b.amount) * POSSIBLE_AMOUNT_BAND && Math.min(spread, 31 - spread) <= POSSIBLE_DAY_SPREAD && dayNumber(today) - b.day <= POSSIBLE_RECENT_DAYS;
}

export type RecurringResult = { ok: true } | { ok: false; status: number; error: string };

export function ignoreRecurring(store: Store, key: unknown, ignored: unknown, now: Date): RecurringResult {
  if (typeof key !== 'string' || !/^(in|out)\|.{1,120}$/.test(key)) return { ok: false, status: 400, error: 'key is not a recurring item key' };
  if (typeof ignored !== 'boolean') return { ok: false, status: 400, error: 'ignored must be true or false' };
  store.setRecurringIgnored(key, ignored, now.toISOString());
  return { ok: true };
}

/** How near an amount has to be to a scoped mark (±10%) to belong to it. */
const SCOPE_BAND = 0.1;

type KeyInput = { amount: number; description: string; counterparty?: { name: string | null } | null; sourceLabels?: string[]; mcc?: string | null; operation?: string | null };

/** The key a charge has among recurring items: direction and merchant. */
export function baseRecurringKey(t: KeyInput): string {
  return `${t.amount < 0 ? 'out' : 'in'}|${merchantOf(t as Parameters<typeof merchantOf>[0]).toLowerCase()}`;
}

/**
 * The key the owner uses to mark only the charges of a merchant that are near this charge's amount ("iFood" has charges of every size, so
 * marking one of them must not mark all). Its amount is in cents after the '#'.
 */
export function scopedRecurringKey(t: KeyInput): string {
  return `${baseRecurringKey(t)}#${Math.abs(t.amount)}`;
}

/** The scoped keys the owner has used, by merchant key: marks, "not recurring" and edits all count. */
export function recurringScopes(store: Store): Map<string, number[]> {
  const keys = [...store.listRecurringMarks().keys(), ...store.listRecurringIgnored(), ...store.listRecurringOverrides().keys()];
  const scopes = new Map<string, number[]>();
  for (const key of keys) {
    const at = key.lastIndexOf('#');
    const cents = Number(key.slice(at + 1));
    if (at < 0 || !Number.isInteger(cents) || cents <= 0) continue;
    const base = key.slice(0, at);
    scopes.set(base, [...new Set([...(scopes.get(base) ?? []), cents])]);
  }
  return scopes;
}

const nearScope = (amount: number, cents: number): boolean => Math.abs(Math.abs(amount) - cents) <= cents * SCOPE_BAND;

/** Setting that holds the names the owner merged (JSON: key of the merged name to the key it was merged into). */
export const RECURRING_ALIASES_KEY = 'recurring_aliases';
const KEY_SHAPE = /^(in|out)\|[^#]{1,120}$/;

/** The merges the owner made: a merchant key to the merchant key it counts as. */
export function recurringAliases(store: Store): Map<string, string> {
  try {
    const parsed: unknown = JSON.parse(store.getSetting(RECURRING_ALIASES_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return new Map();
    return new Map(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string' && KEY_SHAPE.test(e[0]) && KEY_SHAPE.test(e[1])));
  } catch {
    return new Map();
  }
}

/**
 * Says that the charges of one merchant name are the same item as another's (a subscription whose text changes, a merchant with two
 * spellings). `into` null undoes the merge. Merging into an item that was itself merged goes to the end of the chain, and what had been
 * merged into `from` follows it.
 */
export function mergeRecurring(store: Store, from: unknown, into: unknown, now: Date): RecurringResult {
  if (typeof from !== 'string' || !KEY_SHAPE.test(from)) return { ok: false, status: 400, error: 'from must be the key of a recurring item, without a scope' };
  const aliases = recurringAliases(store);
  if (into === null) {
    aliases.delete(from);
  } else {
    if (typeof into !== 'string' || !KEY_SHAPE.test(into)) return { ok: false, status: 400, error: 'into must be the key of a recurring item, without a scope' };
    if (from.slice(0, from.indexOf('|')) !== into.slice(0, into.indexOf('|'))) return { ok: false, status: 400, error: 'an expense cannot be merged with an income' };
    const target = aliases.get(into) ?? into;
    if (target === from) return { ok: false, status: 400, error: 'an item cannot be merged into itself' };
    for (const [key, value] of aliases) if (value === from) aliases.set(key, target);
    aliases.set(from, target);
  }
  store.setSetting(RECURRING_ALIASES_KEY, JSON.stringify(Object.fromEntries(aliases)), now.toISOString());
  return { ok: true };
}

/** Marks the detected credits that the owner registered as an income: the nearest day among the registered ones that carry its name or its amount and day. */
function withRegisteredIncome(store: Store, items: RecurringItem[]): void {
  const registered = store.listIncome();
  if (registered.length === 0) return;
  for (const item of items) {
    if (item.direction !== 'in') continue;
    const name = normalizeName(item.name);
    const matches = registered.filter((r) => {
      const other = normalizeName(r.name);
      return other === name || other.startsWith(name) || name.startsWith(other) || (Math.abs(r.dayOfMonth - item.dayOfMonth) <= 3 && Math.abs(r.amount - item.amount) <= r.amount * 0.1);
    });
    const best = [...matches].sort((a, b) => Math.abs(a.dayOfMonth - item.dayOfMonth) - Math.abs(b.dayOfMonth - item.dayOfMonth))[0];
    if (best) item.registered = { amount: best.amount, dayOfMonth: best.dayOfMonth };
  }
}

/** The key a charge has among recurring items: its merchant, or the scoped key of the owner's mark that its amount falls in. */
export function recurringKeyOf(t: KeyInput, scopes?: Map<string, number[]>, aliases?: Map<string, string>): string {
  const own = baseRecurringKey(t);
  const base = aliases?.get(own) ?? own;
  const cents = scopes?.get(base)?.find((c) => nearScope(t.amount, c));
  return cents === undefined ? base : `${base}#${cents}`;
}

/**
 * The owner says what a merchant's charges are: `subscription`, `recurring` (rent, a utility, a fee), `none` (not
 * recurring: the same as "Não é recorrente"), or null to go back to what the app detects.
 */
export function markRecurring(store: Store, key: unknown, label: unknown, now: Date): RecurringResult {
  if (typeof key !== 'string' || !/^(in|out)\|.{1,120}$/.test(key)) return { ok: false, status: 400, error: 'key is not a recurring item key' };
  if (label !== 'subscription' && label !== 'recurring' && label !== 'none' && label !== null) return { ok: false, status: 400, error: 'label must be subscription, recurring, none or null' };
  const at = now.toISOString();
  store.setRecurringMark(key, label === 'subscription' || label === 'recurring' ? label : null, at);
  store.setRecurringIgnored(key, label === 'none', at);
  return { ok: true };
}

/**
 * Corrects what the list shows for a detected expense: its name, expected amount (cents) and day of the month. A field that is
 * null or missing goes back to what the app detected, and with all three empty the correction is removed. Incomes are not
 * corrected here: they have their own registration (`/api/income`).
 */
export function overrideRecurring(store: Store, input: Record<string, unknown>, now: Date): RecurringResult {
  const { key } = input;
  if (typeof key !== 'string' || !/^out\|.{1,120}$/.test(key)) return { ok: false, status: 400, error: 'key must be the key of a detected expense' };
  const empty = (v: unknown) => v === undefined || v === null || v === '';
  let name: string | null = null;
  if (!empty(input.name)) {
    name = cleanCategoryName(input.name);
    if (name === null) return { ok: false, status: 400, error: 'name must be text of 1 to 60 characters' };
  }
  const amount = empty(input.amount) ? null : input.amount;
  if (amount !== null && (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000)) return { ok: false, status: 400, error: 'amount must be a whole number of cents above zero' };
  const day = empty(input.dayOfMonth) ? null : input.dayOfMonth;
  if (day !== null && (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 31)) return { ok: false, status: 400, error: 'dayOfMonth must be 1 to 31' };
  store.setRecurringOverride(key, name === null && amount === null && day === null ? null : { name, amount: amount as number | null, dayOfMonth: day as number | null }, now.toISOString());
  return { ok: true };
}
