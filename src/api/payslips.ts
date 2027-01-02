import { createHash } from 'node:crypto';
import { dayNumber, nextMonth } from '../core/dates.ts';
import { localDay } from '../core/time.ts';
import { parsePayslip, type ParsedPayslip, type PayslipRow } from '../pdf/payslip.ts';
import { PdfError, readPdf } from '../pdf/reader.ts';
import type { Store } from '../store/store.ts';
import type { EffectiveTransaction } from './scope.ts';
import { isSalaryCredit, payerOf, readTaxMarks, type RubricMark } from './tax-history.ts';

/**
 * The payslips the owner imported, and what they say about a year: taxable pay, tax and contributions withheld, the 13th salary and the
 * deductions taken on the payroll. The PDF itself is never kept. Money in cents.
 */
export type { PayslipKind, PayslipRow } from '../pdf/payslip.ts';

export const PAYSLIPS_KEY = 'tax_payslips';
export const MAX_PAYSLIP_BYTES = 2 * 1024 * 1024;
export const MAX_PAYSLIP_BODY_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 60;
const MAX_PAYSLIPS = 600;
/** How far the salary credit in the bank may be from the payment day of the payslip. */
const CREDIT_DAYS = 5;

export interface Payslip extends ParsedPayslip {
  id: string;
  importedAt: string;
}

export interface PayslipFileResult {
  name: string;
  status: 'imported' | 'repeated' | 'refused';
  /** Why it was refused, in Portuguese. */
  reason?: string;
  month?: string;
  paidOn?: string;
  kind?: Payslip['kind'];
}

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

export function readPayslips(store: Store): Payslip[] {
  try {
    const value = JSON.parse(store.getSetting(PAYSLIPS_KEY) || '[]') as unknown;
    return Array.isArray(value) ? (value as Payslip[]) : [];
  } catch {
    return [];
  }
}

const write = (store: Store, list: Payslip[], now: Date): void => store.setSetting(PAYSLIPS_KEY, JSON.stringify(list), now.toISOString());

/** The content, not the bytes: the same payslip downloaded twice may differ inside the file. */
function idOf(p: ParsedPayslip): string {
  const rows = p.rows.map((r) => `${r.code}:${r.side}:${r.amount}`).sort();
  return createHash('sha256').update(JSON.stringify([p.employer.cnpj, p.paidOn, p.kind, p.earnings, p.discounts, p.net, rows])).digest('hex').slice(0, 20);
}

function readFile(data: string): { ok: true; value: ParsedPayslip } | { ok: false; reason: string } {
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > MAX_PAYSLIP_BYTES) return { ok: false, reason: 'O arquivo passa de 2 MB.' };
  try {
    return parsePayslip(readPdf(bytes, { maxBytes: MAX_PAYSLIP_BYTES, maxPages: 6 }).pages);
  } catch (error) {
    if (!(error instanceof PdfError)) throw error;
    return { ok: false, reason: error.code === 'encrypted' ? 'O PDF tem senha.' : error.code === 'not_pdf' ? 'O arquivo não é um PDF.' : 'Não consegui ler este PDF.' };
  }
}

/** `{ files: [{ name, data }] }`, data in base64. Each file is answered by itself: one refused does not stop the others. */
export function importPayslips(store: Store, input: Record<string, unknown>, now: Date): Result<{ results: PayslipFileResult[] }> {
  const files = input.files;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) return { ok: false, status: 400, error: `Envie de 1 a ${MAX_FILES} arquivos.` };
  if (!files.every((f): f is { name?: unknown; data: string } => typeof (f as { data?: unknown } | null)?.data === 'string')) return { ok: false, status: 400, error: 'body must be { files: [{ name, data }] }' };
  const list = readPayslips(store);
  const known = new Set(list.map((p) => p.id));
  const results = files.map((file): PayslipFileResult => {
    const name = typeof file.name === 'string' ? file.name.slice(0, 200) : '';
    const read = readFile(file.data);
    if (!read.ok) return { name, status: 'refused', reason: read.reason };
    const id = idOf(read.value);
    const about = { month: read.value.month, paidOn: read.value.paidOn, kind: read.value.kind };
    if (known.has(id)) return { name, status: 'repeated', ...about };
    if (list.length >= MAX_PAYSLIPS) return { name, status: 'refused', reason: `No máximo ${MAX_PAYSLIPS} demonstrativos.` };
    known.add(id);
    list.push({ ...read.value, id, importedAt: now.toISOString() });
    return { name, status: 'imported', ...about };
  });
  if (results.some((r) => r.status === 'imported')) write(store, list, now);
  return { ok: true, value: { results } };
}

export function removePayslip(store: Store, id: string, now: Date): Result<null> {
  const list = readPayslips(store);
  if (!list.some((p) => p.id === id)) return { ok: false, status: 404, error: 'not_found' };
  write(store, list.filter((p) => p.id !== id), now);
  return { ok: true, value: null };
}

/** What a rubric is for the tax. A rubric on the other side of its column (a refund, a discounted advance) counts against it. */
type RubricClass = RubricMark | 'decimo' | 'decimo-ir' | 'decimo-inss' | 'decimo-pgbl';

const CODES: Array<[RubricClass, string[]]> = [
  ['tributavel', ['0010', '0101', '3049', '3057']],
  // The 13th is taxed by itself: none of it enters the annual base.
  ['decimo', ['0508', '0512', '0514', '0517', '0525']],
  ['decimo-ir', ['5250']],
  ['decimo-inss', ['9960']],
  ['decimo-pgbl', ['3530']],
  ['ir', ['5500']],
  ['inss', ['5560']],
  ['pgbl', ['3505', '3506', '5594', '5596']],
  ['saude', ['3536', '3551', '5811']],
  // Advances net out against the month; gift prizes are handed over as vouchers; union fee and meal voucher are not deductible.
  ['fora', ['2820', '2821', '3050', '3058', '5610', '5860']],
];
const CLASS_OF = new Map(CODES.flatMap(([kind, codes]) => codes.map((code): [string, RubricClass] => [code, kind])));
/** What the owner's mark means on a 13th payslip: nothing of it enters the annual base. */
const IN_THIRTEENTH: Partial<Record<RubricClass, RubricClass>> = { tributavel: 'decimo', exclusivo: 'decimo', ir: 'decimo-ir', inss: 'decimo-inss', pgbl: 'decimo-pgbl' };
const EARNING_CLASSES: ReadonlySet<RubricClass> = new Set<RubricClass>(['tributavel', 'exclusivo', 'decimo']);

export interface PayTotals {
  taxable: number;
  withheld: number;
  socialSecurity: number;
  /** PGBL taken on the monthly payroll. */
  pension: number;
  /** Health and dental plan taken on the payroll. */
  health: number;
  /** Other income taxed at source only, such as a share of profits the owner classified. */
  exclusive: number;
  thirteenth: { gross: number; tax: number; socialSecurity: number; pension: number };
}

function totalsOf(payslips: readonly Payslip[], marks: Record<string, RubricMark>): PayTotals {
  const t: PayTotals = { taxable: 0, withheld: 0, socialSecurity: 0, pension: 0, health: 0, exclusive: 0, thirteenth: { gross: 0, tax: 0, socialSecurity: 0, pension: 0 } };
  for (const p of payslips) {
    for (const r of p.rows) {
      const mark = marks[r.code];
      const kind = CLASS_OF.get(r.code) ?? (mark && p.kind === 'decimo' ? (IN_THIRTEENTH[mark] ?? mark) : mark);
      if (!kind || kind === 'fora') continue;
      const value = (r.side === 'earning') === EARNING_CLASSES.has(kind) ? r.amount : -r.amount;
      if (kind === 'tributavel') t.taxable += value;
      else if (kind === 'exclusivo') t.exclusive += value;
      else if (kind === 'ir') t.withheld += value;
      else if (kind === 'inss') t.socialSecurity += value;
      else if (kind === 'pgbl') t.pension += value;
      else if (kind === 'saude') t.health += value;
      else if (kind === 'decimo') t.thirteenth.gross += value;
      else if (kind === 'decimo-ir') t.thirteenth.tax += value;
      else if (kind === 'decimo-inss') t.thirteenth.socialSecurity += value;
      else t.thirteenth.pension += value;
    }
  }
  return t;
}

export interface PayrollWarning {
  id: string;
  cnpj: string;
  employer: string;
  /** The month that lacks a payslip; null for a 13th installment. */
  month: string | null;
  text: string;
}

const brMonth = (month: string): string => month.split('-').reverse().join('/');

/** What seems to be missing among the imported payslips. The month under way is not expected to have its closing yet. */
export function payslipWarnings(payslips: readonly Payslip[], today: string): PayrollWarning[] {
  const out: PayrollWarning[] = [];
  for (const cnpj of new Set(payslips.map((p) => p.employer.cnpj))) {
    const own = payslips.filter((p) => p.employer.cnpj === cnpj);
    const employer = own.at(-1)!.employer.name;
    const add = (id: string, month: string | null, text: string): void => void out.push({ id: `${id}:${cnpj}`, cnpj, employer, month, text });
    const closings = new Set(own.filter((p) => p.kind === 'mensal').map((p) => p.month));
    const advances = new Set(own.filter((p) => p.kind === 'adiantamento').map((p) => p.month));
    const sorted = [...closings].sort();
    const gaps = new Set<string>();
    for (let m = sorted[0]; m !== undefined && m < sorted.at(-1)!; m = nextMonth(m)) if (!closings.has(m)) gaps.add(m);
    for (const m of advances) if (!closings.has(m) && m < today.slice(0, 7)) gaps.add(m);
    for (const m of [...gaps].sort()) add(`closing:${m}`, m, `Falta o fechamento de ${brMonth(m)} de ${employer}.`);
    for (const p of own) {
      if (p.kind === 'mensal' && p.rows.some((r) => r.code === '2821') && !advances.has(p.month)) add(`advance:${p.month}`, p.month, `Falta o adiantamento de ${brMonth(p.month)} de ${employer}.`);
    }
    const thirteenth = own.filter((p) => p.kind === 'decimo');
    for (const year of new Set(thirteenth.map((p) => p.month.slice(0, 4)))) {
      const codes = new Set(thirteenth.filter((p) => p.month.startsWith(year)).flatMap((p) => p.rows.map((r) => r.code)));
      if (codes.has('0514') && !codes.has('0508')) add(`13-first:${year}`, null, `Falta a 1ª parcela do 13º de ${year} de ${employer}.`);
      if (codes.has('0508') && !codes.has('0512') && (closings.has(`${year}-12`) || today > `${year}-12-31`)) add(`13-second:${year}`, null, `Falta a 2ª parcela do 13º de ${year} de ${employer}.`);
    }
  }
  return out;
}

/** The salary credit of each payslip: the same net amount, in a bank account, around the payment day. */
export function matchSalaryCredits(payslips: readonly Payslip[], transactions: readonly EffectiveTransaction[], bank: ReadonlySet<string>): Map<string, EffectiveTransaction> {
  const credits = new Map<number, EffectiveTransaction[]>();
  for (const t of transactions) {
    if (t.excluded || t.status !== 'posted' || t.amount <= 0 || !bank.has(t.accountId) || t.role !== null || t.reversal !== null || !isSalaryCredit(t)) continue;
    credits.set(t.amount, [...(credits.get(t.amount) ?? []), t]);
  }
  const out = new Map<string, EffectiveTransaction>();
  const used = new Set<string>();
  for (const p of [...payslips].sort((a, b) => a.paidOn.localeCompare(b.paidOn))) {
    const away = (t: EffectiveTransaction): number => Math.abs(dayNumber(localDay(t.occurredAt)) - dayNumber(p.paidOn));
    const found = (credits.get(p.net) ?? []).filter((t) => !used.has(t.id) && away(t) <= CREDIT_DAYS).sort((a, b) => away(a) - away(b))[0];
    if (!found) continue;
    used.add(found.id);
    out.set(p.id, found);
  }
  return out;
}

export interface PayrollEmployer extends PayTotals {
  name: string;
  cnpj: string;
  /** Payslips paid in the year. */
  payslips: number;
  /** Months with a closing. */
  months: string[];
  /** How many of them have their salary credit in the bank. */
  matched: number;
  /** Salary credits of this employer in the year that no payslip explains. */
  unmatched: Array<{ id: string; day: string; amount: number }>;
}

export interface PayrollSlip extends Payslip {
  /** Day of the salary credit that matches the net pay, when found. */
  creditDay: string | null;
}

/** A rubric the app does not know. Until the owner says what it is, it counts nowhere. */
export interface OwnRubric {
  code: string;
  name: string;
  side: PayslipRow['side'];
  /** Only seen on 13th payslips. */
  thirteenth: boolean;
  mark: RubricMark | null;
}

export interface Payroll {
  employers: PayrollEmployer[];
  /** Paid in the year, by payment day. */
  payslips: PayrollSlip[];
  totals: PayTotals;
  warnings: PayrollWarning[];
  /** From the latest payslip of the year. */
  dependents: { count: number; month: string } | null;
  ownRubrics: OwnRubric[];
  /** More than one payslip of the same employer, kind and payment day, which may be a reissue counting twice, not yet confirmed by the owner. */
  conflicts: Array<{ employer: string; month: string; kind: Payslip['kind']; ids: string[] }>;
}

/** What the payslips say about a year, and the credits of the statement they explain (to leave out of the payers). */
export function payrollOf(store: Store, year: number, today: string, transactions: readonly EffectiveTransaction[], bank: ReadonlySet<string>): { payroll: Payroll; explained: Set<string> } {
  const all = readPayslips(store).sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.kind.localeCompare(b.kind));
  const inYear = all.filter((p) => p.paidOn.startsWith(`${year}-`));
  const marks = readTaxMarks(store).rubric;
  const credits = matchSalaryCredits(all, transactions, bank);
  const explained = new Set([...credits.values()].map((t) => t.id));

  // Whoever paid a matched credit is that employer: their other salary credits are not one more source of income.
  const payers = new Map<string, string>();
  for (const p of all) {
    const credit = credits.get(p.id);
    if (credit) payers.set(payerOf(credit), p.employer.cnpj);
  }
  const unmatched = new Map<string, PayrollEmployer['unmatched']>();
  for (const t of transactions) {
    if (explained.has(t.id) || t.excluded || t.status !== 'posted' || t.amount <= 0 || !bank.has(t.accountId) || t.role !== null || t.reversal !== null || !isSalaryCredit(t)) continue;
    const day = localDay(t.occurredAt);
    const cnpj = payers.get(payerOf(t));
    if (!cnpj || !day.startsWith(`${year}-`)) continue;
    explained.add(t.id);
    unmatched.set(cnpj, [...(unmatched.get(cnpj) ?? []), { id: t.id, day, amount: t.amount }]);
  }

  const employers = [...new Set([...inYear.map((p) => p.employer.cnpj), ...unmatched.keys()])].map((cnpj): PayrollEmployer => {
    const own = inYear.filter((p) => p.employer.cnpj === cnpj);
    return {
      name: (own.at(-1) ?? all.findLast((p) => p.employer.cnpj === cnpj))!.employer.name,
      cnpj,
      payslips: own.length,
      months: [...new Set(own.filter((p) => p.kind === 'mensal').map((p) => p.month))].sort(),
      matched: own.filter((p) => credits.has(p.id)).length,
      unmatched: (unmatched.get(cnpj) ?? []).sort((a, b) => a.day.localeCompare(b.day)),
      ...totalsOf(own, marks),
    };
  });

  const own = new Map<string, OwnRubric>();
  for (const p of inYear) {
    for (const r of p.rows) {
      if (CLASS_OF.has(r.code)) continue;
      const thirteenth = p.kind === 'decimo' && (own.get(r.code)?.thirteenth ?? true);
      own.set(r.code, { code: r.code, name: r.name, side: r.side, thirteenth, mark: marks[r.code] ?? null });
    }
  }
  const kept = readTaxMarks(store).keep;
  const same = new Map<string, Payslip[]>();
  for (const p of inYear) {
    const key = `${p.employer.cnpj}|${p.paidOn}|${p.kind}`;
    same.set(key, [...(same.get(key) ?? []), p]);
  }
  const latest = inYear.findLast((p) => p.kind === 'mensal') ?? inYear.at(-1);
  // A gap is judged over every payslip of the employer, then kept for the year it belongs to.
  const warnings = payslipWarnings(all, today).filter((w) => w.id.includes(`:${year}`));

  return {
    explained,
    payroll: {
      employers,
      payslips: inYear.map((p) => {
        const credit = credits.get(p.id);
        return { ...p, creditDay: credit ? localDay(credit.occurredAt) : null };
      }),
      totals: totalsOf(inYear, marks),
      warnings,
      dependents: latest ? { count: latest.dependents, month: latest.month } : null,
      ownRubrics: [...own.values()].sort((a, b) => a.code.localeCompare(b.code)),
      conflicts: [...same.values()]
        .filter((list) => list.length > 1)
        .map((list) => ({ employer: list[0]!.employer.name, month: list[0]!.month, kind: list[0]!.kind, ids: list.map((p) => p.id).sort() }))
        .filter((c) => kept[c.ids.join(':')] !== true),
    },
  };
}
