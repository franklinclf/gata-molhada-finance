import { institutionKey } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import { mergePositions, positionId, SOURCE_PRIORITY } from '../core/position-merge.ts';
import type { Store, StoredSourceInvestment } from '../store/store.ts';
import { MANUAL_KINDS } from '../core/manual-kinds.ts';

export { MANUAL_KINDS };

/**
 * Contributions the owner types by hand before the sources show them. A purchase takes days to settle (D+1 for Treasury bonds, D+2 for stocks)
 * and Meu Pluggy can take longer to read it, so for that time the portfolio would be short. The entry counts as a position until a source
 * shows the real one, and then it is set aside on its own (settled). Money in cents.
 */
export const MANUAL_SOURCE = 'manual';
export const MANUAL_KEY = 'manual_investments';
const MAX_ENTRIES = 200;
const MAX_MONEY = 100_000_000_000;
/** A pending entry older than this many days is shown as a notice: the purchase may have failed, or the source may read it under another name. */
export const MANUAL_LATE_DAYS = 10;

export interface ManualInvestment {
  id: string;
  name: string;
  /** Ticker, upper case without spaces. Required for stocks, real estate funds, ETFs and BDRs. */
  code: string | null;
  /** A key of MANUAL_KINDS. */
  kind: string;
  /** Null: any institution. */
  institution: string | null;
  quantity: number | null;
  /** What was put in. */
  amount: number;
  /** The day of the purchase. */
  day: string;
  /** Fixed-rate yield or index of a fixed-income purchase (IPCA, CDI, PRE, SELIC), so it lands in the right division. */
  rateType: string | null;
  createdAt: string;
  /** What the sources held of the same thing when the entry was made: the real one has to come on top of it. */
  baseline: { quantity: number; value: number; values: Record<string, number> };
  settledAt: string | null;
  /** The real position that settled it, or `owner` when the owner said so. */
  settledBy: string | null;
  /** A sale typed by hand takes from a position until a source shows the reduction. Absent: a purchase. */
  side?: 'sell';
  /** The position a sale takes from. */
  positionId?: string;
}

export type ManualInvestmentResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

export function readManual(store: Store): ManualInvestment[] {
  const raw = store.getSetting(MANUAL_KEY);
  if (raw === null || raw === '') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ManualInvestment[]) : [];
  } catch {
    return [];
  }
}

function writeManual(store: Store, list: ManualInvestment[], now: Date): void {
  store.setSetting(MANUAL_KEY, JSON.stringify(list), now.toISOString());
}

/** The positions the sources report now (folded as on every screen), with a balance. */
function realPositions(store: Store): StoredSourceInvestment[] {
  return mergePositions(store.listSourceInvestments(), SOURCE_PRIORITY).kept.filter((p) => p.sourceId !== MANUAL_SOURCE && p.balance > 0 && (p.status === null || p.status === 'ACTIVE'));
}

const cleanCode = (code: string | null): string | null => (code === null ? null : code.toUpperCase().replace(/\s+/g, '') || null);
const sameInstitution = (entry: { institution: string | null }, p: { institution: string }): boolean => entry.institution === null || institutionKey(entry.institution) === institutionKey(p.institution);

/** The real positions that could be the entry: the same ticker, or (without one) the same kind; at the same institution when one was given. */
function candidates(entry: Pick<ManualInvestment, 'code' | 'kind' | 'institution'>, real: StoredSourceInvestment[]): StoredSourceInvestment[] {
  return real.filter((p) => sameInstitution(entry, p) && (entry.code !== null ? cleanCode(p.code) === entry.code : p.subtype === entry.kind));
}

export function addManual(store: Store, input: Record<string, unknown>, now: Date): ManualInvestmentResult<ManualInvestment> {
  const bad = (error: string): ManualInvestmentResult<ManualInvestment> => ({ ok: false, status: 400, error });
  if (input.side === 'sell') return addSale(store, input, now);
  const kind = typeof input.kind === 'string' && MANUAL_KINDS[input.kind] ? input.kind : null;
  if (kind === null) return bad(`kind must be one of ${Object.keys(MANUAL_KINDS).join(', ')}`);
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  const code = cleanCode(typeof input.code === 'string' ? input.code : null);
  if (code !== null && !/^[A-Z0-9.]{3,12}$/.test(code)) return bad('code must be 3 to 12 letters or digits');
  if (MANUAL_KINDS[kind]!.coded && code === null) return bad('stocks, real estate funds, ETFs and BDRs need their code');
  if ((name.length === 0 && code === null) || name.length > 80) return bad('name must be text of up to 80 characters (or give the code)');
  const amount = input.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_MONEY) return bad('amount must be whole cents above zero');
  const quantity = input.quantity === null || input.quantity === undefined ? null : input.quantity;
  if (quantity !== null && (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9)) return bad('quantity must be a number above zero');
  if (MANUAL_KINDS[kind]!.coded && quantity === null) return bad('stocks, real estate funds, ETFs and BDRs need the quantity bought');
  const today = localDay(now.toISOString());
  const day = typeof input.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? input.day : today;
  if (day > today) return bad('day cannot be in the future');
  const institution = typeof input.institution === 'string' && input.institution.trim() !== '' ? input.institution.trim().slice(0, 80) : null;
  const rateType = typeof input.rateType === 'string' && /^(IPCA|CDI|PRE|SELIC)$/.test(input.rateType) ? input.rateType : null;
  const list = readManual(store);
  if (list.filter((e) => e.settledAt === null).length >= MAX_ENTRIES) return bad(`at most ${MAX_ENTRIES} pending entries`);
  const entry0 = { code, kind, institution };
  const held = candidates(entry0, realPositions(store));
  const entry: ManualInvestment = {
    id: `m${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: name || code!,
    code, kind, institution, quantity, amount, day, rateType,
    createdAt: now.toISOString(),
    baseline: { quantity: held.reduce((s, p) => s + (p.quantity ?? 0), 0), value: held.reduce((s, p) => s + p.balance, 0), values: Object.fromEntries(held.map((p) => [positionId(p), p.balance])) },
    settledAt: null,
    settledBy: null,
  };
  // Old settled entries are kept for a while so the owner sees what happened; past the limit the oldest go.
  // A settled entry with its code and quantity is part of the average price of the income tax, so it is not dropped with the others.
  const kept = [...list, entry].filter((e, i, all) => e.settledAt === null || (e.code !== null && e.quantity !== null) || all.length - i <= MAX_ENTRIES);
  writeManual(store, kept, now);
  return { ok: true, value: entry };
}

const isSale = (e: ManualInvestment): boolean => e.side === 'sell';
const isPending = (e: ManualInvestment): boolean => e.settledAt === null;

/** The real positions a sale can take from: the ticker at that institution, or (without one) the chosen position. */
function soldFrom(entry: Pick<ManualInvestment, 'code' | 'institution' | 'positionId'>, real: StoredSourceInvestment[]): StoredSourceInvestment[] {
  return real.filter((p) => (entry.code !== null ? cleanCode(p.code) === entry.code && sameInstitution(entry, p) : positionId(p) === entry.positionId));
}

/** How much of a position the sale takes, 0 to 1: by quantity when both are known, else by the money received. */
function shareSold(sale: ManualInvestment, p: StoredSourceInvestment): number {
  if (sale.quantity !== null && p.quantity !== null && p.quantity > 0) return Math.min(1, sale.quantity / p.quantity);
  return p.balance > 0 ? Math.min(1, sale.amount / p.balance) : 0;
}

/**
 * The positions less the pending sales. Balance, quantity and cost shrink together; a position sold whole goes away. `sold` is the share
 * taken from each position that stays, so the owner's own cost figure can shrink by the same.
 */
export function applySales(store: Store, positions: StoredSourceInvestment[]): { positions: StoredSourceInvestment[]; sold: Map<string, number> } {
  const sales = readManual(store).filter((e) => isSale(e) && isPending(e));
  const sold = new Map<string, number>();
  let out = positions;
  for (const sale of sales) {
    const target = out.find((p) => positionId(p) === sale.positionId) ?? soldFrom(sale, out)[0];
    if (!target) continue;
    const share = shareSold(sale, target);
    const keep = 1 - share;
    const id = positionId(target);
    sold.set(id, 1 - (1 - (sold.get(id) ?? 0)) * keep);
    out = keep < 1e-6 ? out.filter((p) => p !== target) : out.map((p) => (p === target ? {
      ...p,
      balance: Math.round(p.balance * keep),
      quantity: p.quantity === null ? null : p.quantity * keep,
      amountOriginal: p.amountOriginal === null ? null : Math.round(p.amountOriginal * keep),
      tradeCost: p.tradeCost === null || p.tradeCost === undefined ? p.tradeCost : Math.round(p.tradeCost * keep),
    } : p));
  }
  return { positions: out, sold };
}

/** A sale of part or all of a position the portfolio shows. `amount` is what was received. */
function addSale(store: Store, input: Record<string, unknown>, now: Date): ManualInvestmentResult<ManualInvestment> {
  const bad = (error: string): ManualInvestmentResult<ManualInvestment> => ({ ok: false, status: 400, error });
  const real = realPositions(store);
  const id = typeof input.positionId === 'string' ? input.positionId : '';
  const position = applySales(store, real).positions.find((p) => positionId(p) === id);
  if (!position) return { ok: false, status: 404, error: 'not_found' };
  const amount = input.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_MONEY) return bad('amount must be whole cents above zero');
  const quantity = input.quantity === null || input.quantity === undefined ? null : input.quantity;
  if (quantity !== null && (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0)) return bad('quantity must be a number above zero');
  if (quantity !== null && position.quantity !== null && quantity > position.quantity + 1e-6) return bad('quantity is more than the position holds');
  const today = localDay(now.toISOString());
  const day = typeof input.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? input.day : today;
  if (day > today) return bad('day cannot be in the future');
  const list = readManual(store);
  if (list.filter(isPending).length >= MAX_ENTRIES) return bad(`at most ${MAX_ENTRIES} pending entries`);
  const base = { code: cleanCode(position.code), institution: position.institution, positionId: id };
  const held = soldFrom(base, real);
  const entry: ManualInvestment = {
    id: `v${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    side: 'sell',
    ...base,
    name: position.name,
    kind: position.subtype ?? position.type,
    quantity,
    amount,
    day,
    rateType: null,
    createdAt: now.toISOString(),
    baseline: { quantity: held.reduce((s, p) => s + (p.quantity ?? 0), 0), value: held.reduce((s, p) => s + p.balance, 0), values: Object.fromEntries(held.map((p) => [positionId(p), p.balance])) },
    settledAt: null,
    settledBy: null,
  };
  writeManual(store, [...list, entry], now);
  return { ok: true, value: entry };
}

/**
 * Which pending sales the sources now show: the quantity (or, without one, the value) of what was sold fell by what was sold plus what the
 * earlier pending sales of the same thing took, in a reading dated on or after the sale, or the position is gone.
 */
function findSold(entries: ManualInvestment[], real: StoredSourceInvestment[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of entries.filter((x) => isSale(x) && isPending(x))) {
    const near = soldFrom(e, real);
    const fresh = near.filter((p) => (p.referenceDate ?? p.lastSeenAt.slice(0, 10)) >= e.day);
    if (near.length > 0 && fresh.length === 0) continue;
    const same = (f: ManualInvestment) => (e.code !== null ? f.code === e.code && sameInstitution(e, { institution: f.institution ?? '' }) : f.positionId === e.positionId);
    const before = entries.filter((f) => f.id !== e.id && isSale(f) && same(f) && f.createdAt < e.createdAt && (f.settledAt === null || f.settledAt > e.createdAt));
    let done: boolean;
    if (e.quantity !== null && e.baseline.quantity > 0) {
      const need = e.quantity + before.reduce((s, f) => s + (f.quantity ?? 0), 0);
      done = e.baseline.quantity - near.reduce((s, p) => s + (p.quantity ?? 0), 0) >= need - 1e-6;
    } else {
      const need = e.amount + before.reduce((s, f) => s + f.amount, 0);
      done = near.length === 0 || e.baseline.value - near.reduce((s, p) => s + p.balance, 0) >= 0.9 * need;
    }
    if (done) out.set(e.id, fresh[0] ? positionId(fresh[0]) : (e.positionId ?? 'gone'));
  }
  return out;
}

export function removeManual(store: Store, id: string, now: Date): ManualInvestmentResult<null> {
  const list = readManual(store);
  if (!list.some((e) => e.id === id)) return { ok: false, status: 404, error: 'not_found' };
  writeManual(store, list.filter((e) => e.id !== id), now);
  return { ok: true, value: null };
}

/** The owner says the real position is in: the entry stops counting. */
export function settleByOwner(store: Store, id: string, now: Date): ManualInvestmentResult<null> {
  const list = readManual(store);
  const entry = list.find((e) => e.id === id);
  if (!entry) return { ok: false, status: 404, error: 'not_found' };
  if (entry.settledAt !== null) return { ok: true, value: null };
  writeManual(store, list.map((e) => (e.id === id ? { ...e, settledAt: now.toISOString(), settledBy: 'owner' } : e)), now);
  return { ok: true, value: null };
}

/**
 * Which pending entries the sources now show, by the rules:
 * - with a ticker: the quantity of that ticker (at that institution, when given), in a reading dated on or after the purchase, grew by the
 *   quantity bought plus what the earlier pending entries of the same ticker bought;
 * - without one: a position of the same kind that was not there when the entry was made (worth 85% to 120% of the amount), or one that was
 *   there and is now worth at least 90% of the amount more. A new position settles one entry only.
 * Returns the ids, with the position that settled each one.
 */
export function findSettled(entries: ManualInvestment[], real: StoredSourceInvestment[]): Map<string, string> {
  const out = new Map<string, string>();
  const pending = entries.filter((e) => isPending(e) && !isSale(e)).sort((a, b) => a.day.localeCompare(b.day) || a.createdAt.localeCompare(b.createdAt));
  const used = new Set(entries.filter((e) => !isSale(e) && e.settledBy !== null).map((e) => e.settledBy!));
  const dated = (p: StoredSourceInvestment, day: string) => (p.referenceDate ?? p.lastSeenAt.slice(0, 10)) >= day;
  for (const e of pending) {
    const near = candidates(e, real);
    if (e.code !== null) {
      const fresh = near.filter((p) => dated(p, e.day));
      if (fresh.length === 0) continue;
      // Entries of the same ticker that were still pending when this one was made are not in its baseline either.
      const before = entries.filter((f) => f.id !== e.id && !isSale(f) && f.code === e.code && sameInstitution(e, { institution: f.institution ?? '' }) && f.createdAt < e.createdAt && (f.settledAt === null || f.settledAt > e.createdAt));
      if (e.quantity !== null) {
        const held = near.reduce((s, p) => s + (p.quantity ?? 0), 0);
        const need = e.quantity + before.reduce((s, f) => s + (f.quantity ?? 0), 0);
        if (held - e.baseline.quantity >= need - 1e-6) out.set(e.id, positionId(fresh[0]!));
      } else {
        const value = near.reduce((s, p) => s + p.balance, 0);
        const need = e.amount + before.reduce((s, f) => s + f.amount, 0);
        if (value - e.baseline.value >= 0.9 * need) out.set(e.id, positionId(fresh[0]!));
      }
      continue;
    }
    const fresh = near.filter((p) => dated(p, e.day));
    const appeared = fresh.find((p) => {
      const id = positionId(p);
      if (id in e.baseline.values || used.has(id)) return false;
      const paid = p.amountOriginal ?? p.balance;
      return [paid, p.balance].some((v) => v >= 0.85 * e.amount && v <= 1.2 * e.amount);
    });
    if (appeared) {
      const id = positionId(appeared);
      used.add(id);
      out.set(e.id, id);
      continue;
    }
    const grew = fresh.find((p) => {
      const was = e.baseline.values[positionId(p)];
      return was !== undefined && p.balance - was >= 0.9 * e.amount;
    });
    if (grew) out.set(e.id, positionId(grew));
  }
  return out;
}

/** Marks the entries the sources now show as settled. Runs after every reading of positions; returns how many settled. */
export function settleManual(store: Store, now: Date): number {
  const list = readManual(store);
  if (!list.some((e) => e.settledAt === null)) return 0;
  const real = realPositions(store);
  const found = new Map([...findSettled(list, real), ...findSold(list, real)]);
  if (found.size === 0) return 0;
  writeManual(store, list.map((e) => (found.has(e.id) ? { ...e, settledAt: now.toISOString(), settledBy: found.get(e.id)! } : e)), now);
  return found.size;
}

/** The pending entries as positions, so every screen counts them like the real ones until they settle. */
export function pendingPositions(store: Store): StoredSourceInvestment[] {
  return readManual(store)
    .filter((e) => isPending(e) && !isSale(e))
    .map((e) => ({
      sourceId: MANUAL_SOURCE,
      externalId: e.id,
      externalItemId: null,
      institution: e.institution ?? 'Lançamento manual',
      type: MANUAL_KINDS[e.kind]?.type ?? 'OTHER',
      subtype: e.kind,
      name: e.name,
      code: e.code,
      balance: e.amount,
      amountOriginal: e.amount,
      quantity: e.quantity,
      purchaseDate: e.day,
      dueDate: null,
      referenceDate: e.day,
      status: 'ACTIVE',
      rateType: e.rateType,
      rate: null,
      firstSeenAt: e.createdAt,
      lastSeenAt: e.createdAt,
    }));
}

