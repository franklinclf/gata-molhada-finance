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
const MAX_VALUE = 100_000_000_000;

export type DeductionKind = 'saude' | 'educacao' | 'previdencia';
/** 'bolsa' is an exempt grant, 'outro' other taxable income, 'carne-leao' rent or a service paid by an individual. */
export type PayMark = 'salario' | 'bolsa' | 'outro' | 'carne-leao' | 'ignorar';
const PAY_MARKS: readonly PayMark[] = ['salario', 'bolsa', 'outro', 'carne-leao', 'ignorar'];
/** What a payslip rubric the app does not know is. */
export type RubricMark = 'tributavel' | 'exclusivo' | 'saude' | 'pgbl' | 'ir' | 'inss' | 'fora';
const RUBRIC_MARKS: readonly RubricMark[] = ['tributavel', 'exclusivo', 'saude', 'pgbl', 'ir', 'inss', 'fora'];

export interface TaxMarks {
  /** Transaction id to whether the owner deducts it. */
  deductions: Record<string, boolean>;
  /** Payer to what it pays. */
  pay: Record<string, PayMark>;
  /** Transaction id of a tax payment to whether it is carnê-leão or complementary tax. */
  darf: Record<string, boolean>;
  /** Payslip rubric code to what it is. */
  rubric: Record<string, RubricMark>;
  /** Payslips of the same payment (their ids joined) the owner says are all valid. */
  keep: Record<string, boolean>;
  /** DARF (month|code) the owner says was paid. */
  paid: Record<string, boolean>;
  /** Value of a good on 31/12 typed by the owner (year|asset), in cents. */
  value: Record<string, number>;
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
  /** The payer is an individual. */
  person: boolean;
  byMonth: Record<string, number>;
}

export function readTaxMarks(store: Store): TaxMarks {
  try {
    const parsed = JSON.parse(store.getSetting(TAX_MARKS_KEY) || '{}') as Partial<TaxMarks>;
    return { deductions: parsed.deductions ?? {}, pay: parsed.pay ?? {}, darf: parsed.darf ?? {}, rubric: parsed.rubric ?? {}, keep: parsed.keep ?? {}, paid: parsed.paid ?? {}, value: parsed.value ?? {} };
  } catch {
    return { deductions: {}, pay: {}, darf: {}, rubric: {}, keep: {}, paid: {}, value: {} };
  }
}

/**
 * Sets or (with null) clears one mark: `{ type: 'deduction' | 'darf', key: transaction id, value: boolean }`, `{ type: 'pay', key: payer,
 * value: mark }`, `{ type: 'rubric', key: code, value: mark }`, `{ type: 'keep', key: payslip ids, value: boolean }`, `{ type: 'paid',
 * key: month|code, value: boolean }` or `{ type: 'value', key: year|asset, value: cents }`.
 */
export function saveTaxMark(store: Store, input: Record<string, unknown>, now: Date): { ok: true; value: null } | { ok: false; status: number; error: string } {
  const bad = { ok: false as const, status: 400, error: 'body must be { type, key, value }' };
  const { type, key, value } = input;
  if (typeof key !== 'string' || key === '' || key.length > 200 || key === '__proto__') return bad;
  const marks = readTaxMarks(store);
  const set = <T>(map: Record<string, T>, valid: boolean): boolean => {
    if (value === null) delete map[key];
    else if (valid) map[key] = value as T;
    else return false;
    return true;
  };
  const done =
    type === 'deduction' ? set(marks.deductions, typeof value === 'boolean')
    : type === 'darf' ? set(marks.darf, typeof value === 'boolean')
    : type === 'pay' ? set(marks.pay, PAY_MARKS.includes(value as PayMark))
    : type === 'rubric' ? set(marks.rubric, RUBRIC_MARKS.includes(value as RubricMark))
    : type === 'keep' ? set(marks.keep, typeof value === 'boolean')
    : type === 'paid' ? set(marks.paid, typeof value === 'boolean')
    : type === 'value' ? /^\d{4}\|./.test(key) && set(marks.value, typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_VALUE)
    : false;
  if (!done) return bad;
  if (Object.values(marks).some((map) => Object.keys(map as object).length > MAX_MARKS)) return { ok: false, status: 400, error: 'too many marks' };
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

/** "Salário EMPRESA" carries the payer in the description. */
export const payerOf = (t: EffectiveTransaction): string => t.counterparty?.name ?? (t.description.replace(/^.*?(sal[aá]rio|ted recebida|pix recebido)\s*/i, '').trim() || t.title);

export const isSalaryCredit = (t: EffectiveTransaction): boolean => WAGE.test(normalizeName(t.description)) || normalizeName(t.operation ?? '') === 'folha pagamento';

/** An individual is listed once they paid at least this much in this many months, as rent or a service does, or after being marked. */
const PERSON_FLOOR = 30_000;
const PERSON_MONTHS = 3;

/** Who paid money into the bank accounts in the year, leaving out the owner, the investments and what is already income elsewhere. */
export function paySources(store: Store, inYear: readonly EffectiveTransaction[], accounts: readonly Pick<CanonicalAccount, 'id' | 'kind'>[]): PaySource[] {
  const bank = new Set(accounts.filter((a) => a.kind !== 'credit_card').map((a) => a.id));
  const marks = readTaxMarks(store).pay;
  const found = new Map<string, { total: number; count: number; byMonth: Record<string, number>; guess: PayMark | null; person: boolean }>();
  for (const t of inYear) {
    if (t.amount <= 0 || !bank.has(t.accountId) || t.role !== null || t.reversal !== null || proceedOf(t.description) || isYield(t.description, t.operation)) continue;
    const text = normalizeName(t.description);
    const guess: PayMark | null = WAGE.test(text) ? 'salario' : GRANT.test(text) ? 'bolsa' : null;
    const person = t.counterparty?.kind === 'person' && !t.counterparty.isOwner;
    if (guess === null && !person && !(t.counterparty?.kind === 'company' && !t.counterparty.isOwner && t.amount >= COMPANY_FLOOR)) continue;
    const payer = payerOf(t);
    const row = found.get(payer) ?? { total: 0, count: 0, byMonth: {}, guess: null, person };
    const month = localDay(t.occurredAt).slice(0, 7);
    row.total += t.amount;
    row.count += 1;
    row.byMonth[month] = (row.byMonth[month] ?? 0) + t.amount;
    row.guess ??= guess;
    found.set(payer, row);
  }
  return [...found]
    .map(([payer, r]) => ({ payer, total: r.total, count: r.count, months: Object.keys(r.byMonth).length, guess: r.guess, mark: marks[payer] ?? null, person: r.person, byMonth: r.byMonth }))
    .filter((p) => !p.person || p.guess !== null || p.mark !== null || Object.values(p.byMonth).filter((amount) => amount >= PERSON_FLOOR).length >= PERSON_MONTHS)
    .sort((a, b) => b.total - a.total);
}

/** A payment to the Receita found in the statement. Only carnê-leão and complementary tax are credited in the annual return. */
export interface DarfPayment {
  id: string;
  day: string;
  name: string;
  amount: number;
  /** The text of the statement says it is carnê-leão. */
  identified: boolean;
  /** Null until the text or the owner says. */
  counts: boolean | null;
  /** The tax itself, when the payment was matched to a DARF and may carry fine and interest. */
  principal?: number;
}

const TAX_PAYMENT = /\bdarf\b|receita fed|\birpf\b|carne ?leao/;
/** A DAS of the Simples Nacional is a company's tax, not the income tax of the owner. */
const SIMPLES = /\bsimples\b|\bdas\b/;
/** 0190 is carnê-leão and 0246 complementary tax. "IRPF" alone may be a quota of last year's return, so it is not enough. */
const CARNE_LEAO = /carne ?leao|\bdarf\b.*\b(0190|0246)\b/;

/** Tax payments that may be the carnê-leão of the year: paid from February of the year to January of the next. */
export function darfPayments(store: Store, transactions: readonly EffectiveTransaction[], bank: ReadonlySet<string>, year: number): DarfPayment[] {
  const marks = readTaxMarks(store).darf;
  return transactions.flatMap((t): DarfPayment[] => {
    if (t.excluded || t.status !== 'posted' || t.amount >= 0 || !bank.has(t.accountId) || t.reversal !== null) return [];
    const day = localDay(t.occurredAt);
    if (day < `${year}-02-01` || day > `${year + 1}-01-31`) return [];
    const text = normalizeName(`${t.title} ${t.description}`);
    const identified = CARNE_LEAO.test(text);
    if (!TAX_PAYMENT.test(text) || (SIMPLES.test(text) && !identified)) return [];
    return [{ id: t.id, day, name: t.title, amount: -t.amount, identified, counts: marks[t.id] ?? (identified ? true : null) }];
  }).sort((a, b) => a.day.localeCompare(b.day));
}
