import { addMonths } from '../core/dates.ts';
import { normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import type { CanonicalAccount } from '../core/canonical.ts';
import type { Store } from '../store/store.ts';
import { effectiveTransactions, visibleAccounts, type EffectiveTransaction, type ViewOptions } from './scope.ts';
import { activeInvestments } from './investments.ts';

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
}

const ENTRIES_SHOWN = 100;

export function proceedsView(store: Store, now: Date, options: ViewOptions = {}): ProceedsView {
  const today = localDay(now.toISOString());
  const accounts = visibleAccounts(store, options);
  const proceeds = collectProceeds(effectiveTransactions(store, options, accounts), accounts);
  const { totals, byCode } = totalsOf(proceeds, today);

  const currentMonth = today.slice(0, 7);
  const first = addMonths(currentMonth, -11);
  const months = new Map<string, number>();
  for (let m = first; m <= currentMonth; m = addMonths(m, 1)) months.set(m, 0);
  for (const p of proceeds) {
    const key = p.day.slice(0, 7);
    if (months.has(key)) months.set(key, (months.get(key) ?? 0) + p.amount);
  }

  const held = new Map<string, { name: string; value: number }>();
  for (const p of activeInvestments(store).visible) {
    const code = p.code?.trim().toUpperCase();
    if (!code) continue;
    const row = held.get(code) ?? { name: p.name, value: 0 };
    row.value += p.balance;
    held.set(code, row);
  }
  const assets = [...byCode].map(([code, row]) => {
    const own = held.get(code);
    return { code, name: own?.name ?? null, total: row.total, last12: row.last12, count: row.count, lastDay: row.lastDay, kinds: [...row.kinds], held: own !== undefined, yieldPct: own && own.value > 0 ? (row.last12 / own.value) * 100 : null };
  }).sort((a, b) => b.last12 - a.last12 || b.total - a.total || (a.code ?? '').localeCompare(b.code ?? ''));

  return { generatedAt: now.toISOString(), totals, months: [...months].map(([month, amount]) => ({ month, amount })), assets, entries: proceeds.slice(0, ENTRIES_SHOWN), entryCount: proceeds.length };
}
