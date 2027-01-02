import type { AnnualDraft, DeductionKind } from './tax-annual.ts';
import type { TaxInputs } from './tax-calculator.ts';

/**
 * Each figure of the annual calculator, derived from the payslips and the statement and overridable by the owner. A typed value wins, zero
 * included. Money in cents.
 */
export interface TaxField<T = number> {
  /** What the calculator takes. */
  value: T;
  /** What the data says, to go back to; null when there is nothing to derive it from. */
  derived: T | null;
  /** Where `derived` comes from, or why there is none. */
  origin: string;
  /** The owner typed `value`. */
  overridden: boolean;
}

export type InputField = Exclude<keyof TaxInputs, 'monthlyRental'>;
export type TaxFields = { [K in InputField]: TaxField<TaxInputs[K]> };

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What the individuals marked as carnê-leão paid, by month. */
export function rentalOf(draft: Pick<AnnualDraft, 'pay'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of draft.pay) if (p.mark === 'carne-leao') for (const [month, amount] of Object.entries(p.byMonth)) out[month] = (out[month] ?? 0) + amount;
  return out;
}

/** `byHand` are the carnê-leão DARFs the owner marked as paid and the statement does not show. */
export function taxFields(typed: Partial<TaxInputs>, draft: AnnualDraft, byHand: readonly number[] = []): { fields: TaxFields; inputs: TaxInputs } {
  const { payroll } = draft;
  const slips = payroll.payslips.length;
  const fromSlips = (what: string): string => `${what}: ${count(slips, 'demonstrativo', 'demonstrativos')} de ${draft.year}`;
  const noSlips = 'Sem demonstrativo importado';

  /** What the owner confirmed in the statement, reimbursements taken off. */
  const confirmed = (kind: DeductionKind): { sum: number; count: number } => {
    const items = draft.deductions.find((d) => d.kind === kind)?.items.filter((i) => i.confirmed === true) ?? [];
    return { sum: items.reduce((s, i) => s + i.amount, 0), count: items.length };
  };
  /** `label` names what the payroll takes of this deduction; without one only the statement counts. */
  const withStatement = (payrollPart: number, kind: DeductionKind, label: string | null): { derived: number | null; origin: string } => {
    const statement = confirmed(kind);
    const parts = [
      ...(slips > 0 && label !== null ? [fromSlips(label)] : []),
      ...(statement.count > 0 ? [`${count(statement.count, 'lançamento confirmado', 'lançamentos confirmados')} no extrato`] : []),
    ];
    return parts.length === 0 ? { derived: null, origin: 'Nada confirmado no extrato' } : { derived: Math.max(0, payrollPart + statement.sum), origin: parts.join(' + ') };
  };
  const pay = (value: number, label: string): { derived: number | null; origin: string } => (slips > 0 ? { derived: Math.max(0, value), origin: fromSlips(label) } : { derived: null, origin: noSlips });

  const darfs = draft.darfPayments.filter((d) => d.counts === true);
  const alreadyPaid = [
    ...(darfs.length > 0 ? [`${count(darfs.length, 'DARF de carnê-leão', 'DARFs de carnê-leão')} no extrato`] : []),
    ...(byHand.length > 0 ? [`${count(byHand.length, 'DARF marcado', 'DARFs marcados')} como pago`] : []),
  ].join(' + ');
  // Taxable income that came without a payslip, as the owner marked it.
  const others = draft.pay.filter((p) => p.mark === 'outro');
  const otherIncome = others.reduce((s, p) => s + p.total, 0);
  const taxable = {
    derived: slips > 0 || others.length > 0 ? Math.max(0, payroll.totals.taxable + otherIncome) : null,
    origin: [
      ...(slips > 0 ? [fromSlips('Salários')] : []),
      ...(others.length > 0 ? [`${count(others.length, 'fonte marcada', 'fontes marcadas')} como tributável no extrato, pelo valor líquido`] : []),
    ].join(' + ') || noSlips,
  };
  const education = withStatement(0, 'educacao', null);
  const derived: { [K in InputField]: { derived: TaxInputs[K] | null; origin: string } } = {
    taxableIncome: taxable,
    withheld: pay(payroll.totals.withheld, 'IR retido, sem o do 13º'),
    socialSecurity: pay(payroll.totals.socialSecurity, 'INSS, sem o do 13º'),
    dependents: payroll.dependents ? { derived: payroll.dependents.count, origin: `Demonstrativo de ${payroll.dependents.month.split('-').reverse().join('/')}` } : { derived: null, origin: noSlips },
    health: withStatement(payroll.totals.health, 'saude', 'Plano de saúde e odontológico'),
    // The statement does not say whose schooling it was, so it counts as one person.
    education: { derived: education.derived === null ? null : [education.derived], origin: education.origin },
    pension: withStatement(payroll.totals.pension, 'previdencia', 'PGBL, sem o do 13º'),
    alimony: { derived: null, origin: 'O app não tem de onde tirar: informe se houver' },
    paid: alreadyPaid !== '' ? { derived: darfs.reduce((s, d) => s + (d.principal ?? d.amount), 0) + byHand.reduce((s, v) => s + v, 0), origin: alreadyPaid } : { derived: null, origin: 'Nenhum DARF de carnê-leão no extrato' },
  };

  const names = Object.keys(derived) as InputField[];
  const fields = Object.fromEntries(names.map((name) => {
    const { derived: found, origin } = derived[name];
    const own = typed[name];
    return [name, { value: own ?? found ?? (name === 'education' ? [] : 0), derived: found, origin, overridden: own !== undefined }];
  })) as unknown as TaxFields;
  const inputs = { ...Object.fromEntries(names.map((name) => [name, fields[name].value])), monthlyRental: { ...rentalOf(draft), ...typed.monthlyRental } } as unknown as TaxInputs;
  return { fields, inputs };
}
