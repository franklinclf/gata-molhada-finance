import { randomBytes } from 'node:crypto';
import { dayNumber } from '../core/dates.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import type { Proceed, ProceedKind } from './proceeds.ts';

/**
 * Proventos the owner announces by hand: the app has no payout calendar (Open Finance and AUVP report only what was paid), so the owner
 * says what is coming (type, asset, expected day, amount) and it counts in the forecast until the real one lands in an account the app
 * reads. Then the entry goes away on its own. Money in cents.
 */
export const MANUAL_PROCEEDS_KEY = 'manual_proceeds';
const MAX_ENTRIES = 200;
const MAX_MONEY = 100_000_000_000;
/** An expected day can be this many days back (the payout is late) or ahead. */
const PAST_DAYS = 45;
const FUTURE_DAYS = 730;
/** A real payout can land this many days before the expected day, or this many days after, and still be the one that was announced. */
export const MATCH_BEFORE_DAYS = 10;
export const MATCH_AFTER_DAYS = 45;

export const MANUAL_PROCEED_KINDS: Record<ProceedKind, string> = { dividend: 'Dividendo', jcp: 'JCP', fund: 'Rendimento de fundo', coupon: 'Cupom', other: 'Outro' };

export interface ManualProceed {
  id: string;
  kind: ProceedKind;
  /** The asset's ticker, upper case. */
  code: string;
  amount: number;
  /** The day it is expected to be paid. */
  day: string;
  createdAt: string;
}

export type ManualProceedResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

export function readManualProceeds(store: Store): ManualProceed[] {
  const raw = store.getSetting(MANUAL_PROCEEDS_KEY);
  if (raw === null || raw === '') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ManualProceed[]) : [];
  } catch {
    return [];
  }
}

function writeManualProceeds(store: Store, list: ManualProceed[], now: Date): void {
  store.setSetting(MANUAL_PROCEEDS_KEY, JSON.stringify(list), now.toISOString());
}

const isRealDay = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;

type Fields = Pick<ManualProceed, 'kind' | 'code' | 'amount' | 'day'>;

/** What the owner typed, checked. A day outside the window is accepted only when it is the one the entry already had. */
function parseFields(input: Record<string, unknown>, now: Date, keptDay?: string): ManualProceedResult<Fields> {
  const bad = (error: string): ManualProceedResult<Fields> => ({ ok: false, status: 400, error });
  const kind = typeof input.kind === 'string' && Object.hasOwn(MANUAL_PROCEED_KINDS, input.kind) ? (input.kind as ProceedKind) : null;
  if (kind === null) return bad(`kind must be one of ${Object.keys(MANUAL_PROCEED_KINDS).join(', ')}`);
  const code = typeof input.code === 'string' ? input.code.toUpperCase().replace(/\s+/g, '') : '';
  if (!/^[A-Z0-9.]{3,12}$/.test(code)) return bad('code must be the asset ticker: 3 to 12 letters or digits');
  const amount = input.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_MONEY) return bad('amount must be whole cents above zero');
  const day = input.day;
  if (typeof day !== 'string' || !isRealDay(day)) return bad('day must be YYYY-MM-DD');
  const today = localDay(now.toISOString());
  if (day !== keptDay && (dayNumber(day) < dayNumber(today) - PAST_DAYS || dayNumber(day) > dayNumber(today) + FUTURE_DAYS)) return bad(`day must be from ${PAST_DAYS} days ago to ${FUTURE_DAYS} days ahead`);
  return { ok: true, value: { kind, code, amount, day } };
}

export function addManualProceed(store: Store, input: Record<string, unknown>, now: Date): ManualProceedResult<ManualProceed> {
  const fields = parseFields(input, now);
  if (!fields.ok) return fields;
  const list = readManualProceeds(store);
  if (list.length >= MAX_ENTRIES) return { ok: false, status: 400, error: `at most ${MAX_ENTRIES} entries` };
  const entry: ManualProceed = { id: `p${now.getTime().toString(36)}${randomBytes(3).toString('hex')}`, ...fields.value, createdAt: now.toISOString() };
  writeManualProceeds(store, [...list, entry], now);
  return { ok: true, value: entry };
}

/** Changes an entry; it keeps its id and the day it was made, which is what tells an older payout apart from the one announced. */
export function updateManualProceed(store: Store, id: string, input: Record<string, unknown>, now: Date): ManualProceedResult<ManualProceed> {
  const list = readManualProceeds(store);
  const old = list.find((e) => e.id === id);
  if (!old) return { ok: false, status: 404, error: 'not_found' };
  const fields = parseFields(input, now, old.day);
  if (!fields.ok) return fields;
  const entry: ManualProceed = { ...old, ...fields.value };
  writeManualProceeds(store, list.map((e) => (e.id === id ? entry : e)), now);
  return { ok: true, value: entry };
}

export function removeManualProceed(store: Store, id: string, now: Date): ManualProceedResult<null> {
  const list = readManualProceeds(store);
  if (!list.some((e) => e.id === id)) return { ok: false, status: 404, error: 'not_found' };
  writeManualProceeds(store, list.filter((e) => e.id !== id), now);
  return { ok: true, value: null };
}

/** A payout the bank wrote without a clear type ("proventos") can be any of them. */
const sameKind = (a: ProceedKind, b: ProceedKind): boolean => a === b || a === 'other' || b === 'other';

/**
 * Which entries a real payout now covers: the same ticker and type, paid from `MATCH_BEFORE_DAYS` before the expected day (and never before
 * the entry was made, so an older payout of the same asset does not count) up to `MATCH_AFTER_DAYS` after it. A payout settles one entry
 * only, the earliest first. The amount is not compared: it was an estimate. Returns entry id to payout id.
 */
export function matchSettled(entries: readonly ManualProceed[], proceeds: readonly Proceed[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const real = proceeds.filter((p) => p.code !== null).sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  const pending = [...entries].sort((a, b) => a.day.localeCompare(b.day) || a.createdAt.localeCompare(b.createdAt));
  for (const entry of pending) {
    const from = Math.max(dayNumber(entry.day) - MATCH_BEFORE_DAYS, dayNumber(localDay(entry.createdAt)));
    const to = dayNumber(entry.day) + MATCH_AFTER_DAYS;
    const found = real.find((p) => !used.has(p.id) && p.code === entry.code && sameKind(p.kind, entry.kind) && dayNumber(p.day) >= from && dayNumber(p.day) <= to);
    if (!found) continue;
    used.add(found.id);
    out.set(entry.id, found.id);
  }
  return out;
}

/** Drops the entries a real payout covers. Returns how many went. */
export function settleManualProceeds(store: Store, proceeds: readonly Proceed[], now: Date): number {
  const list = readManualProceeds(store);
  if (list.length === 0) return 0;
  const settled = matchSettled(list, proceeds);
  if (settled.size === 0) return 0;
  writeManualProceeds(store, list.filter((e) => !settled.has(e.id)), now);
  return settled.size;
}
