import { normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import type { CanonicalAccount } from '../core/canonical.ts';
import type { Store } from '../store/store.ts';
import { proceedOf } from './proceeds.ts';
import { isYield } from './roles.ts';
import { resolveAlias, type EffectiveTransaction } from './scope.ts';

/**
 * What the statement says about the taxable side of a year: who paid the owner and which expenses may be deducted. The statement cannot
 * settle either, so the owner marks each one and the marks are kept. Money in cents.
 */
export const TAX_MARKS_KEY = 'tax_marks';
const MAX_MARKS = 5_000;

export type DeductionKind = 'saude' | 'educacao' | 'previdencia';
export type PayMark = 'salario' | 'bolsa' | 'outro' | 'ignorar';
const PAY_MARKS: readonly PayMark[] = ['salario', 'bolsa', 'outro', 'ignorar'];

export interface TaxMarks {
  /** Transaction id to whether the owner deducts it. */
  deductions: Record<string, boolean>;
  /** Payer to what it pays. */
  pay: Record<string, PayMark>;
}

export interface DeductionItem {
  id: string;
  day: string;
  name: string;
  /** Negative for a reimbursement. */
  amount: number;
  likely: boolean;
  confirmed: boolean | null;
}

export interface Deduction {
  kind: DeductionKind;
  /** Of the items not discarded. */
  total: number;
  /** Of the items confirmed, never below zero: what the calculator takes. */
  confirmed: number;
  items: DeductionItem[];
}

export interface PaySource {
  payer: string;
  /** What landed in the accounts: net of what was withheld. */
  total: number;
  count: number;
  months: number;
  /** What the words of the statement suggest. */
  guess: PayMark | null;
  mark: PayMark | null;
}

export function readTaxMarks(store: Store): TaxMarks {
  try {
    const parsed = JSON.parse(store.getSetting(TAX_MARKS_KEY) || '{}') as Partial<TaxMarks>;
    return { deductions: parsed.deductions ?? {}, pay: parsed.pay ?? {} };
  } catch {
    return { deductions: {}, pay: {} };
  }
}

/** Sets or (with null) clears one mark: `{ type: 'deduction', key: id, value: boolean }` or `{ type: 'pay', key: payer, value: mark }`. */
export function saveTaxMark(store: Store, input: Record<string, unknown>, now: Date): { ok: true; value: null } | { ok: false; status: number; error: string } {
  const bad = { ok: false as const, status: 400, error: 'body must be { type, key, value }' };
  const { type, key, value } = input;
  if (typeof key !== 'string' || key === '' || key.length > 200 || key === '__proto__') return bad;
  const marks = readTaxMarks(store);
  if (type === 'deduction' && (value === null || typeof value === 'boolean')) {
    if (value === null) delete marks.deductions[key];
    else marks.deductions[key] = value;
  } else if (type === 'pay' && (value === null || PAY_MARKS.includes(value as PayMark))) {
    if (value === null) delete marks.pay[key];
    else marks.pay[key] = value as PayMark;
  } else return bad;
  if (Object.keys(marks.deductions).length > MAX_MARKS || Object.keys(marks.pay).length > MAX_MARKS) return { ok: false, status: 400, error: 'too many marks' };
  store.setSetting(TAX_MARKS_KEY, JSON.stringify(marks), now.toISOString());
  return { ok: true, value: null };
}

/** Medicine bought at a pharmacy, books, gyms and shop purchases are not deductible. */
const NOT_DEDUCTIBLE = /drogaria|drogasil|drogao|farmacia|rd ?saude|\braia\b|pague ?menos|panvel|ultrafarma|amazon|mercado ?livre|shopee|alipay|aliexpress|magazine|livraria|papelaria|academia|smart ?fit|wellhub|gympass/;
const LIKELY = {
  saude: /clinica|hospital|laborator|medic|\bdr[a]?\b|odonto|dentist|psico|psiquiat|fisioter|fonoaud|exame|diagnost|unimed|amil|hapvida|plano de saude/,
  educacao: /escola|colegio|faculdade|universidade|creche|pos ?gradua|mensalidade/,
  previdencia: /\bpgbl\b/,
};

/**
 * The expenses of the year that may be deducted, by category (or a subcategory of it) and PGBL by description, with the reimbursements
 * of health as negative items. `left` counts what was dropped for being a pharmacy or a shop.
 */
export function deductionsOf(store: Store, inYear: readonly EffectiveTransaction[]): { deductions: Deduction[]; left: number } {
  const aliases = store.listCategoryAliases();
  const parents = store.listCategoryParents();
  const inCategory = (t: EffectiveTransaction, name: string): boolean => {
    const target = resolveAlias(aliases, name);
    return t.category !== null && (t.category === target || parents.get(t.category) === target);
  };
  const kindOf = (t: EffectiveTransaction): DeductionKind | null => {
    if (LIKELY.previdencia.test(normalizeName(t.description))) return 'previdencia';
    if (t.role !== null) return null;
    return inCategory(t, 'Saúde') ? 'saude' : inCategory(t, 'Educação') ? 'educacao' : null;
  };
  const marks = readTaxMarks(store).deductions;
  const byKind = new Map<DeductionKind, DeductionItem[]>();
  let left = 0;
  for (const t of inYear) {
    const kind = kindOf(t);
    // A charge that was refunded is not an expense; money back in health is a reimbursement.
    if (kind === null || t.reversal !== null || (t.amount >= 0 && kind !== 'saude')) continue;
    const text = normalizeName(`${t.title} ${t.description}`);
    const confirmed = marks[t.id] ?? null;
    if (confirmed === null && kind !== 'previdencia' && NOT_DEDUCTIBLE.test(text)) {
      left += 1;
      continue;
    }
    const item: DeductionItem = { id: t.id, day: localDay(t.occurredAt), name: t.title, amount: -t.amount, likely: LIKELY[kind].test(text), confirmed };
    byKind.set(kind, [...(byKind.get(kind) ?? []), item]);
  }
  const deductions = (['previdencia', 'saude', 'educacao'] as const).flatMap((kind): Deduction[] => {
    const items = byKind.get(kind)?.sort((a, b) => Number(b.likely) - Number(a.likely) || a.day.localeCompare(b.day));
    if (!items) return [];
    const sum = (list: DeductionItem[]): number => list.reduce((s, i) => s + i.amount, 0);
    return [{ kind, total: sum(items.filter((i) => i.confirmed !== false)), confirmed: Math.max(0, sum(items.filter((i) => i.confirmed === true))), items }];
  });
  return { deductions, left };
}

const WAGE = /salario|folha de pag|pro ?labore|decimo terceiro|13o? salario|ferias/;
const GRANT = /\bbolsa\b(?! de valores)|fundacao|fapesp|capes|cnpq/;
/** A credit from a company is listed from this amount on even without a word that says what it is. */
const COMPANY_FLOOR = 100_000;

/** Who paid money into the bank accounts in the year, leaving out the owner, the investments and what is already income elsewhere. */
export function paySources(store: Store, inYear: readonly EffectiveTransaction[], accounts: readonly Pick<CanonicalAccount, 'id' | 'kind'>[]): PaySource[] {
  const bank = new Set(accounts.filter((a) => a.kind !== 'credit_card').map((a) => a.id));
  const marks = readTaxMarks(store).pay;
  const found = new Map<string, { total: number; count: number; months: Set<string>; guess: PayMark | null }>();
  for (const t of inYear) {
    if (t.amount <= 0 || !bank.has(t.accountId) || t.role !== null || t.reversal !== null || proceedOf(t.description) || isYield(t.description, t.operation)) continue;
    const text = normalizeName(t.description);
    const guess: PayMark | null = WAGE.test(text) ? 'salario' : GRANT.test(text) ? 'bolsa' : null;
    if (guess === null && !(t.counterparty?.kind === 'company' && !t.counterparty.isOwner && t.amount >= COMPANY_FLOOR)) continue;
    // "Salário EMPRESA" carries the payer in the description.
    const payer = t.counterparty?.name ?? (t.description.replace(/^.*?(sal[aá]rio|ted recebida|pix recebido)\s*/i, '').trim() || t.title);
    const row = found.get(payer) ?? { total: 0, count: 0, months: new Set<string>(), guess: null };
    row.total += t.amount;
    row.count += 1;
    row.months.add(localDay(t.occurredAt).slice(0, 7));
    row.guess ??= guess;
    found.set(payer, row);
  }
  return [...found].map(([payer, r]) => ({ payer, total: r.total, count: r.count, months: r.months.size, guess: r.guess, mark: marks[payer] ?? null })).sort((a, b) => b.total - a.total);
}
