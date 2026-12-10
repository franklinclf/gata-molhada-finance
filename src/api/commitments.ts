import { addDays, dayNumber } from '../core/dates.ts';
import { normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import type { Commitment, Store } from '../store/store.ts';
import { effectiveTransactions, visibleAccounts, type EffectiveTransaction, type ViewOptions } from './scope.ts';

export type CommitmentResult<T = Record<string, never>> = { ok: true; value: T } | { ok: false; status: number; error: string };

/** A real transaction counts for a commitment from this many days before its day... */
export const MATCH_DAYS_BEFORE = 3;
/** ...to this many days after it (a boleto paid on the next business day, a debit that posts late). */
export const MATCH_DAYS_AFTER = 10;
/** Without a text to look for, the real amount must be within this share of the expected one. */
export const MATCH_TOLERANCE = 0.1;
/** A commitment whose day passed this long ago without a real transaction is no longer counted as owed. It stays listed. */
export const EXPIRE_AFTER_DAYS = 30;
const MAX_AMOUNT = 100_000_000_000;
const MAX_TEXT = 200;
const MAX_MATCH = 60;
const MAX_AHEAD_YEARS = 3;
const MAX_COMMITMENTS = 500;

export type CommitmentState = 'upcoming' | 'late' | 'fulfilled' | 'expired' | 'cancelled';

export interface CommitmentView {
  id: number;
  day: string;
  amount: number;
  direction: 'in' | 'out';
  description: string;
  category: string | null;
  accountId: string | null;
  accountName: string | null;
  matchText: string | null;
  state: CommitmentState;
  /** The real transaction that took its place. */
  fulfilledBy: { id: string; day: string; amount: number; description: string } | null;
}

export interface CommitmentsView {
  today: string;
  items: CommitmentView[];
  /** The bank accounts a commitment can be tied to. */
  accounts: Array<{ id: string; name: string }>;
}

function bankAccounts(store: Store, opts: ViewOptions) {
  const investment = store.listInvestmentAccountIds();
  return visibleAccounts(store, opts).filter((a) => a.kind !== 'credit_card' && !investment.has(a.id));
}

const accountLabel = (a: { institution: string; name: string }): string => `${a.institution} ${a.name}`;

/**
 * Which real transaction took the place of each commitment. Worked out at every read, so a transaction that arrives, is
 * edited or disappears changes the answer with no link to keep. A transaction fulfills one commitment, the nearest in day
 * and then in amount.
 */
export function stateOf(store: Store, today: string, transactions: EffectiveTransaction[], opts: ViewOptions = {}): CommitmentView[] {
  const accounts = bankAccounts(store, opts);
  const names = new Map(accounts.map((a) => [a.id, accountLabel(a)]));
  const candidates = transactions.filter((t) => names.has(t.accountId) && !t.excluded && t.role === null);
  const all = store.listCommitments();
  // Every commitment with every transaction that could take its place, the closest pairs first, so a transaction goes to the
  // commitment nearest to it and not to the first one in line.
  const pairs: Array<{ c: Commitment; t: EffectiveTransaction; days: number; gap: number }> = [];
  for (const c of all) {
    if (c.cancelled) continue;
    const from = dayNumber(addDays(c.day, -MATCH_DAYS_BEFORE));
    const to = dayNumber(addDays(c.day, MATCH_DAYS_AFTER));
    const wanted = c.matchText ? normalizeName(c.matchText) : null;
    for (const t of candidates) {
      if ((c.accountId !== null && t.accountId !== c.accountId) || (t.amount < 0) !== (c.direction === 'out')) continue;
      const day = dayNumber(localDay(t.occurredAt));
      if (day < from || day > to) continue;
      const gap = Math.abs(Math.abs(t.amount) - c.amount);
      if (wanted === null ? gap > c.amount * MATCH_TOLERANCE : !normalizeName(t.description).includes(wanted)) continue;
      pairs.push({ c, t, days: Math.abs(day - dayNumber(c.day)), gap });
    }
  }
  pairs.sort((a, b) => a.days - b.days || a.gap - b.gap || a.c.day.localeCompare(b.c.day) || a.c.id - b.c.id);
  const taken = new Map<number, EffectiveTransaction>();
  const used = new Set<string>();
  for (const { c, t } of pairs) {
    if (taken.has(c.id) || used.has(t.id)) continue;
    taken.set(c.id, t);
    used.add(t.id);
  }
  const out: CommitmentView[] = [];
  for (const c of all) {
    const base = { id: c.id, day: c.day, amount: c.amount, direction: c.direction, description: c.description, category: c.category, accountId: c.accountId, accountName: c.accountId ? (names.get(c.accountId) ?? null) : null, matchText: c.matchText };
    const found = taken.get(c.id);
    if (c.cancelled) out.push({ ...base, state: 'cancelled', fulfilledBy: null });
    else if (found) out.push({ ...base, state: 'fulfilled', fulfilledBy: { id: found.id, day: localDay(found.occurredAt), amount: Math.abs(found.amount), description: found.description } });
    else out.push({ ...base, state: c.day >= today ? 'upcoming' : dayNumber(today) - dayNumber(c.day) > EXPIRE_AFTER_DAYS ? 'expired' : 'late', fulfilledBy: null });
  }
  return out;
}

export function commitmentsView(store: Store, now: Date, opts: ViewOptions = {}): CommitmentsView {
  const today = localDay(now.toISOString());
  const items = stateOf(store, today, effectiveTransactions(store, opts), opts);
  return { today, items, accounts: bankAccounts(store, opts).map((a) => ({ id: a.id, name: accountLabel(a) })) };
}

export interface CommitmentEvent {
  day: string;
  name: string;
  amount: number;
  direction: 'in' | 'out';
  late: boolean;
  origin: string;
}

/**
 * What the owner expects that no real transaction has taken the place of yet, from today until `until`. One whose day passed
 * and did not show up is still owed today, for up to a month.
 */
export function commitmentEvents(store: Store, today: string, until: string, transactions: EffectiveTransaction[], opts: ViewOptions = {}): CommitmentEvent[] {
  const events: CommitmentEvent[] = [];
  for (const c of stateOf(store, today, transactions, opts)) {
    if (c.state !== 'upcoming' && c.state !== 'late') continue;
    const day = c.day < today ? today : c.day;
    if (day > until) continue;
    events.push({ day, name: c.description, amount: c.amount, direction: c.direction, late: c.day < today, origin: c.day < today ? `compromisso de ${c.day.split('-').reverse().join('/')} que ainda não apareceu na conta` : 'compromisso cadastrado' });
  }
  return events;
}

function parse(store: Store, body: Record<string, unknown>, now: Date, current?: Commitment, checkDay = true): CommitmentResult<Omit<Commitment, 'id' | 'cancelled'>> {
  const merged = { ...(current ?? {}), ...body } as Record<string, unknown>;
  const today = localDay(now.toISOString());
  const day = merged.day;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return { ok: false, status: 400, error: 'day must look like 2026-10-28' };
  if (checkDay && day < addDays(today, -EXPIRE_AFTER_DAYS)) return { ok: false, status: 400, error: `day cannot be more than ${EXPIRE_AFTER_DAYS} days in the past` };
  if (day > addDays(today, MAX_AHEAD_YEARS * 366)) return { ok: false, status: 400, error: `day cannot be more than ${MAX_AHEAD_YEARS} years ahead` };
  const amount = merged.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) return { ok: false, status: 400, error: 'amount must be a positive whole number of cents' };
  const direction = merged.direction === undefined ? 'out' : merged.direction;
  if (direction !== 'in' && direction !== 'out') return { ok: false, status: 400, error: 'direction must be in or out' };
  const description = typeof merged.description === 'string' ? merged.description.trim().replace(/\s+/g, ' ') : '';
  if (description.length < 1 || description.length > MAX_TEXT) return { ok: false, status: 400, error: `description must be text of 1 to ${MAX_TEXT} characters` };
  const category = typeof merged.category === 'string' && merged.category.trim() !== '' ? merged.category.trim().replace(/\s+/g, ' ') : null;
  if (category !== null && category.length > 60) return { ok: false, status: 400, error: 'category must be at most 60 characters' };
  const matchText = typeof merged.matchText === 'string' && merged.matchText.trim() !== '' ? merged.matchText.trim().replace(/\s+/g, ' ') : null;
  if (matchText !== null && (matchText.length > MAX_MATCH || normalizeName(matchText).length < 3)) return { ok: false, status: 400, error: `matchText must have 3 to ${MAX_MATCH} characters` };
  const accountId = merged.accountId === undefined || merged.accountId === null || merged.accountId === '' ? null : merged.accountId;
  if (accountId !== null && (typeof accountId !== 'string' || !bankAccounts(store, { includeHidden: true }).some((a) => a.id === accountId))) return { ok: false, status: 400, error: 'accountId must be one of your bank accounts (not a card)' };
  return { ok: true, value: { day, amount, direction, description, category, accountId, matchText } };
}

export function createCommitment(store: Store, body: Record<string, unknown>, now: Date): CommitmentResult<{ id: number }> {
  const parsed = parse(store, body, now);
  if (!parsed.ok) return parsed;
  if (store.listCommitments().length >= MAX_COMMITMENTS) return { ok: false, status: 409, error: `at most ${MAX_COMMITMENTS} commitments` };
  const saved = store.saveCommitment({ ...parsed.value, cancelled: false }, now.toISOString());
  if (saved.category !== null && !store.listCustomCategories().includes(saved.category)) store.addCustomCategory(saved.category, now.toISOString());
  return { ok: true, value: { id: saved.id } };
}

export function updateCommitment(store: Store, id: number, body: Record<string, unknown>, now: Date): CommitmentResult {
  const current = store.listCommitments().find((c) => c.id === id);
  if (!current) return { ok: false, status: 404, error: 'not_found' };
  // A day already past may be kept as it is: only a changed day is held to the window.
  const parsed = parse(store, body, now, current, body.day !== undefined && body.day !== current.day);
  if (!parsed.ok) return parsed;
  const value = parsed.value;
  const cancelled = body.cancelled === undefined ? current.cancelled : body.cancelled === true;
  store.saveCommitment({ id, ...value, cancelled }, now.toISOString());
  if (value.category !== null && !store.listCustomCategories().includes(value.category)) store.addCustomCategory(value.category, now.toISOString());
  return { ok: true, value: {} };
}

export function deleteCommitment(store: Store, id: number): CommitmentResult {
  return store.deleteCommitment(id) ? { ok: true, value: {} } : { ok: false, status: 404, error: 'not_found' };
}
