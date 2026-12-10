import type { Store } from '../store/store.ts';

const KEY = 'held_not_free';

/**
 * Money a bank keeps for the owner outside the available balance (a piggy bank, a box) can be taken back at once, so by default it also counts as
 * money free to spend. The owner can turn that off for an account whose held money has a notice period.
 */
export function heldNotFree(store: Store): Set<string> {
  try {
    const list: unknown = JSON.parse(store.getSetting(KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function setHeldFree(store: Store, accountId: string, free: unknown, now: Date): { ok: true } | { ok: false; status: number; error: string } {
  if (typeof free !== 'boolean') return { ok: false, status: 400, error: 'heldFree must be true or false' };
  const account = store.listCanonicalAccounts().find((a) => a.id === accountId);
  if (!account) return { ok: false, status: 404, error: 'not_found' };
  const off = heldNotFree(store);
  if (free) off.delete(accountId);
  else off.add(accountId);
  store.setSetting(KEY, JSON.stringify([...off]), now.toISOString());
  return { ok: true };
}

/** The accounts that hold money outside their balance, and what each holds. */
export function heldOf<A extends { id: string; kind: string; investedBalance?: number | null }>(accounts: readonly A[], investmentIds: Set<string>): Array<{ account: A; value: number }> {
  return accounts.filter((a) => a.kind !== 'credit_card' && !investmentIds.has(a.id) && (a.investedBalance ?? 0) > 0).map((account) => ({ account, value: account.investedBalance! }));
}

/** What the bank accounts hold outside their balance (`held`) and the part of it the owner counts as free to spend (`free`). Investment accounts are left out: their cash is already apart. */
export function heldTotals<A extends { id: string; kind: string; investedBalance?: number | null }>(store: Store, accounts: readonly A[], investmentIds: Set<string>): { held: number; free: number } {
  const notFree = heldNotFree(store);
  const rows = heldOf(accounts, investmentIds);
  return { held: rows.reduce((s, h) => s + h.value, 0), free: rows.filter(({ account }) => !notFree.has(account.id)).reduce((s, h) => s + h.value, 0) };
}
