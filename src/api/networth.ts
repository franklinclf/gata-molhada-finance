import { addMonths, dayNumber, lastDayOf } from '../core/dates.ts';
import { DATA_START_MONTH, localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { loansView } from './loans.ts';
import { activeInvestments, STALE_POSITION_DAYS } from './investments.ts';
import { isApplication, isPiggybank } from './roles.ts';
import { cleanCategoryName } from './mutations.ts';
import { effectiveTransactions, visibleAccounts, type ViewOptions } from './scope.ts';
import { cards } from './views.ts';

export type AssetResult<T = Record<string, never>> = { ok: true; value: T } | { ok: false; status: number; error: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_VALUE = 100_000_000_000; // R$ 1 billion, in cents
const MAX_ASSETS = 100;

export interface NetWorthItem {
  name: string;
  /** `invested` is money the bank holds for the owner outside the available balance (automatic investments, boxes). */
  kind: 'bank' | 'card' | 'manual' | 'invested';
  /** Positive amount in cents. */
  value: number;
  /** For an investment whose figures are old: the day they are from. */
  staleSince?: string;
  liability: boolean;
  /** Id of the manual asset, for editing. */
  assetId?: number;
}

export { STALE_POSITION_DAYS };

const KIND_LABEL: Record<string, string> = { checking: 'Conta corrente', savings: 'Poupança' };

/** "Bank · Conta corrente": the kind tells two accounts of one bank apart, and the source's raw account name (often the legal name) is left out. The last digits or the name only come in when the kind is not enough. */
function accountLabel(a: { institution: string; kind: string; name: string; last4: string | null }, all: Array<{ institution: string; kind: string }>): string {
  const label = `${a.institution} · ${KIND_LABEL[a.kind] ?? a.name}`;
  if (all.filter((o) => o.institution === a.institution && o.kind === a.kind).length < 2) return label;
  return `${label} ${a.last4 ? `•••• ${a.last4}` : a.name}`;
}

export interface NetWorthPoint {
  /** Last day of the month, or today for the current one. */
  day: string;
  assets: number;
  liabilities: number;
  net: number;
}

export interface NetWorthView {
  generatedAt: string;
  assets: number;
  liabilities: number;
  net: number;
  items: NetWorthItem[];
  /** Month ends, oldest first, rebuilt from today's balances by undoing the later transactions. */
  history: NetWorthPoint[];
  manual: Array<{ id: number; name: string; kind: 'asset' | 'liability'; archived: boolean; values: Array<{ day: string; value: number }> }>;
}


/** Latest value on or before the day, or null when the asset had no value yet. */
export function valueOn(values: ReadonlyArray<{ day: string; value: number }>, day: string): number | null {
  let found: number | null = null;
  for (const v of values) if (v.day <= day) found = v.value;
  return found;
}

export function netWorth(store: Store, now: Date, opts: ViewOptions = {}, months = 12): NetWorthView {
  const today = localDay(now.toISOString());
  const accounts = visibleAccounts(store, opts);
  const bank = accounts.filter((a) => a.kind !== 'credit_card');
  const cardIds = new Set(accounts.filter((a) => a.kind === 'credit_card').map((a) => a.id));
  const bankIds = new Set(bank.map((a) => a.id));
  const debtNow = cards(store, now, opts).totals.reportedByIssuer;
  const manual = store.listAssets();
  const active = manual.filter((a) => !a.archived);
  const shown = new Set(accounts.map((a) => a.id));
  const loans = loansView(store, now).items.filter((l) => shown.has(l.accountId));

  // Positions the sources report, one row per institution. Sold or owner-hidden positions count for nothing.
  const positions = activeInvestments(store).visible;
  const positionItems = [...new Set(positions.map((p) => p.institution))].sort().map((institution): NetWorthItem => {
    const own = positions.filter((p) => p.institution === institution);
    const oldest = own.map((p) => p.referenceDate).filter((d): d is string => d !== null).sort()[0] ?? null;
    const stale = oldest !== null && dayNumber(today) - dayNumber(oldest) > STALE_POSITION_DAYS;
    return { name: `${institution} · Investimentos`, kind: 'invested', value: own.reduce((s, p) => s + p.balance, 0), liability: false, ...(stale && oldest !== null ? { staleSince: oldest } : {}) };
  });
  const held = bank.filter((a) => (a.investedBalance ?? 0) > 0);
  // The cash in an account the owner marked as an investment account waits to be invested, so it sits with the investments.
  const investmentIds = store.listInvestmentAccountIds();
  const items: NetWorthItem[] = [
    ...bank.map((a): NetWorthItem => (investmentIds.has(a.id) ? { name: `${a.institution} · Conta de investimento`, kind: 'invested', value: Math.max(a.balance, 0), liability: false } : { name: accountLabel(a, bank), kind: 'bank', value: Math.max(a.balance, 0), liability: false })),
    ...held.map((a): NetWorthItem => ({ name: `${accountLabel(a, bank)} (guardado)`, kind: 'invested', value: a.investedBalance!, liability: false })),
    ...positionItems,
    ...bank.filter((a) => a.balance < 0).map((a): NetWorthItem => ({ name: `${accountLabel(a, bank)} (saldo negativo)`, kind: 'bank', value: -a.balance, liability: true })),
    ...(debtNow > 0 ? [{ name: 'Dívida no cartão (saldo informado pelo banco)', kind: 'card' as const, value: debtNow, liability: true }] : []),
    // The debt is what the bank says it takes to settle the loan; without a matching contract it is what is left of the registered installments.
    ...loans.filter((l) => l.debt > 0).map((l): NetWorthItem => ({ name: l.bank?.outstanding != null ? `Empréstimo ${l.name} (saldo devedor)` : `Empréstimo ${l.name} (parcelas restantes)`, kind: 'manual', value: l.debt, liability: true })),
    ...active.flatMap((a): NetWorthItem[] => {
      const value = valueOn(a.values, today);
      return value === null ? [] : [{ name: a.name, kind: 'manual', value, liability: a.kind === 'liability', assetId: a.id }];
    }),
  ];
  const assets = items.filter((i) => !i.liability).reduce((s, i) => s + i.value, 0);
  const liabilities = items.filter((i) => i.liability).reduce((s, i) => s + i.value, 0);

  // Going back in time from today's balances: undo every posted transaction after the day.
  // A card's issuer balance already holds the purchases of the open statement, which Meu Pluggy keeps pending, so for cards they are undone too.
  // Only what is dated up to today is in today's balances: a charge dated ahead (a planned installment) was never added, so it is not undone.
  // A piggy bank's credit is listed as money in, but it left the account's balance for the piggy bank: its effect on the balance is a debit.
  const posted = effectiveTransactions(store, opts).filter((t) => !t.excluded && (t.status === 'posted' || cardIds.has(t.accountId)) && localDay(t.occurredAt) <= today).map((t) => ({ day: localDay(t.occurredAt), amount: t.role === 'investment' && isPiggybank(t.description) ? (isApplication(t) ? -Math.abs(t.amount) : Math.abs(t.amount)) : t.amount, accountId: t.accountId, role: t.role }));
  const heldIds = new Set(held.map((a) => a.id));
  const heldNow = held.reduce((s, a) => s + a.investedBalance!, 0);
  const bankNow = bank.reduce((s, a) => s + a.balance, 0);
  const firstDay = posted.reduce((min, t) => (t.day < min ? t.day : min), today);
  const firstMonth = [firstDay.slice(0, 7), DATA_START_MONTH].sort().at(-1)!;
  const currentMonth = today.slice(0, 7);
  const start = [addMonths(currentMonth, -(months - 1)), firstMonth].sort().at(-1)!;
  const history: NetWorthPoint[] = [];
  for (let m = start; m <= currentMonth; m = addMonths(m, 1)) {
    const day = m === currentMonth ? today : lastDayOf(m);
    const after = posted.filter((t) => t.day > day);
    const bankAt = bankNow - after.filter((t) => bankIds.has(t.accountId)).reduce((s, t) => s + t.amount, 0);
    const debtAt = Math.max(0, debtNow + after.filter((t) => cardIds.has(t.accountId)).reduce((s, t) => s + t.amount, 0));
    // Money put into the held part left the balance (a negative amount), so going back it is subtracted from the balance and added back there: the held part before was today's minus what went in since.
    const heldAt = held.length === 0 ? 0 : Math.max(0, heldNow + after.filter((t) => t.role === 'investment' && heldIds.has(t.accountId)).reduce((s, t) => s + t.amount, 0));
    let a = Math.max(bankAt, 0) + heldAt;
    let l = debtAt + Math.max(-bankAt, 0);
    // The loan's cash is in the balance from the day it came in, so its debt is counted from then: the installments not yet due on that day.
    // A position counts from the day it was bought, at today's value: the sources do not give its value month by month.
    for (const p of positions) if ((p.purchaseDate ?? p.referenceDate ?? today) <= day) a += p.balance;
    for (const loan of loans) if (loan.takenOn <= day) l += loan.schedule.filter((i) => i.day > day).reduce((sum, i) => sum + i.amount, 0);
    for (const asset of active) {
      const v = valueOn(asset.values, day);
      if (v === null) continue;
      if (asset.kind === 'asset') a += v;
      else l += v;
    }
    // The last point is today, so it is the headline figure itself and the chart ends where the title says.
    history.push(m === currentMonth ? { day, assets, liabilities, net: assets - liabilities } : { day, assets: a, liabilities: l, net: a - l });
  }
  return { generatedAt: now.toISOString(), assets, liabilities, net: assets - liabilities, items, history, manual };
}

export function addAsset(store: Store, body: Record<string, unknown>, now: Date): AssetResult<{ id: number }> {
  const name = cleanCategoryName(body.name);
  if (name === null) return { ok: false, status: 400, error: 'name must be text of 1 to 60 characters' };
  if (body.kind !== 'asset' && body.kind !== 'liability') return { ok: false, status: 400, error: 'kind must be asset or liability' };
  const existing = store.listAssets();
  if (existing.length >= MAX_ASSETS) return { ok: false, status: 400, error: `at most ${MAX_ASSETS} items` };
  if (existing.some((a) => a.name.toLowerCase() === name.toLowerCase())) return { ok: false, status: 409, error: 'an item with this name already exists' };
  const id = store.addAsset(name, body.kind, now.toISOString());
  if (body.value !== undefined && body.value !== null) {
    const set = setAssetValue(store, id, { day: body.day ?? localDay(now.toISOString()), value: body.value }, now);
    if (!set.ok) {
      store.deleteAsset(id);
      return set;
    }
  }
  return { ok: true, value: { id } };
}

export function updateAsset(store: Store, id: number, body: Record<string, unknown>): AssetResult {
  const asset = store.listAssets().find((a) => a.id === id);
  if (!asset) return { ok: false, status: 404, error: 'not_found' };
  if (body.name !== undefined) {
    const name = cleanCategoryName(body.name);
    if (name === null) return { ok: false, status: 400, error: 'name must be text of 1 to 60 characters' };
    if (store.listAssets().some((a) => a.id !== id && a.name.toLowerCase() === name.toLowerCase())) return { ok: false, status: 409, error: 'an item with this name already exists' };
    store.renameAsset(id, name);
  }
  if (typeof body.archived === 'boolean') store.setAssetArchived(id, body.archived);
  return { ok: true, value: {} };
}

export function deleteAsset(store: Store, id: number): AssetResult {
  if (!store.listAssets().some((a) => a.id === id)) return { ok: false, status: 404, error: 'not_found' };
  store.deleteAsset(id);
  return { ok: true, value: {} };
}

export function setAssetValue(store: Store, id: number, body: Record<string, unknown>, now: Date): AssetResult {
  if (!store.listAssets().some((a) => a.id === id)) return { ok: false, status: 404, error: 'not_found' };
  const day = body.day;
  if (typeof day !== 'string' || !DAY.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return { ok: false, status: 400, error: 'day must look like 2026-10-28' };
  if (day > localDay(now.toISOString())) return { ok: false, status: 400, error: 'a value cannot be dated in the future' };
  const value = body.value;
  if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_VALUE)) return { ok: false, status: 400, error: 'value must be a whole number of cents, or null to remove the day' };
  store.setAssetValue(id, day, value as number | null);
  return { ok: true, value: {} };
}
