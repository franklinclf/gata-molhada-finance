import { previousBusinessDay } from '../core/business-days.ts';
import { addMonths, dayNumber, lastDayOf } from '../core/dates.ts';
import { progressive, reductionOf, type TaxYear } from '../core/tax-rules.ts';
import type { Store } from '../store/store.ts';

/**
 * The income tax of a year from what the owner types: the annual return (complete and simplified), the carnê-leão, the charges of a late
 * payment and the dates that fall due. Money in cents. Estimates only: the return is made in the Receita's program.
 */
export const TAX_INPUTS_KEY = 'tax_inputs';
const MAX_MONEY = 100_000_000_000;
const MAX_DEPENDENTS = 20;
export interface TaxInputs {
  /** Taxable income from companies; what individuals paid goes in `monthlyRental`. */
  taxableIncome: number;
  withheld: number;
  socialSecurity: number;
  /** A count, not money. */
  dependents: number;
  health: number;
  /** One total per person. */
  education: number[];
  /** PGBL. */
  pension: number;
  alimony: number;
  /** Carnê-leão and other income tax already paid. */
  paid: number;
  /** Income from individuals by month (YYYY-MM). */
  monthlyRental: Record<string, number>;
}

export type TaxInputsResult = { ok: true; value: TaxInputs } | { ok: false; status: number; error: string };

const MONEY_FIELDS = [
  ['taxableIncome', 'Rendimentos tributáveis'],
  ['withheld', 'Imposto retido na fonte'],
  ['socialSecurity', 'Previdência oficial'],
  ['health', 'Despesas médicas'],
  ['pension', 'PGBL'],
  ['alimony', 'Pensão alimentícia'],
  ['paid', 'Imposto já pago'],
] as const;

const emptyInputs = (): TaxInputs => ({ taxableIncome: 0, withheld: 0, socialSecurity: 0, dependents: 0, health: 0, education: [], pension: 0, alimony: 0, paid: 0, monthlyRental: {} });

const isMoney = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_MONEY;

/** Records written since a typed zero and a blank differ carry this; older ones stored every blank as zero. */
const TYPED_VERSION = 2;

type Stored = Partial<TaxInputs> & { v?: number };

function readAll(store: Store): Record<string, Stored> {
  const raw = store.getSetting(TAX_INPUTS_KEY);
  if (raw === null || raw === '') return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, Stored>) : {};
  } catch {
    return {};
  }
}

/** Only what the owner typed for the year: a field absent here is derived from the data. */
export function readTypedInputs(store: Store, year: number): Partial<TaxInputs> {
  const { v, ...stored } = readAll(store)[String(year)] ?? {};
  if (v === TYPED_VERSION) return stored;
  return Object.fromEntries(Object.entries(stored).filter(([, value]) => (typeof value === 'number' ? value !== 0 : Object.keys(value ?? {}).length > 0))) as Partial<TaxInputs>;
}

export function readTaxInputs(store: Store, year: number): TaxInputs {
  return { ...emptyInputs(), ...readTypedInputs(store, year) };
}

/** Changes the typed values of the year: a field left out stays as it was, and null goes back to the derived value. */
export function saveTaxInputs(store: Store, year: number, input: Record<string, unknown>, now: Date): TaxInputsResult {
  const bad = (error: string): TaxInputsResult => ({ ok: false, status: 400, error });
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return bad('Ano inválido');
  const value: Partial<TaxInputs> = { ...readTypedInputs(store, year) };
  for (const [field, label] of MONEY_FIELDS) {
    const v = input[field];
    if (v === null) delete value[field];
    else if (v !== undefined) {
      if (!isMoney(v)) return bad(`${label}: informe um valor em centavos, zero ou mais`);
      value[field] = v;
    }
  }
  const dependents = input.dependents;
  if (dependents === null) delete value.dependents;
  else if (dependents !== undefined) {
    if (typeof dependents !== 'number' || !Number.isInteger(dependents) || dependents < 0 || dependents > MAX_DEPENDENTS) return bad(`Dependentes: informe de 0 a ${MAX_DEPENDENTS}`);
    value.dependents = dependents;
  }
  const education = input.education;
  if (education === null) delete value.education;
  else if (education !== undefined) {
    if (!Array.isArray(education) || education.length > MAX_DEPENDENTS + 1 || !education.every(isMoney)) return bad('Educação: informe um valor em centavos por pessoa');
    value.education = education;
  }
  const rental = input.monthlyRental;
  if (rental === null) delete value.monthlyRental;
  else if (rental !== undefined) {
    if (typeof rental !== 'object' || Array.isArray(rental)) return bad('Rendimentos de pessoas físicas: informe um valor por mês');
    const months: Record<string, number> = {};
    for (const [month, amount] of Object.entries(rental)) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !month.startsWith(`${year}-`) || !isMoney(amount)) return bad(`Rendimentos de pessoas físicas: mês ou valor inválido para ${year}`);
      months[month] = amount;
    }
    value.monthlyRental = months;
  }
  store.setSetting(TAX_INPUTS_KEY, JSON.stringify({ ...readAll(store), [String(year)]: { ...value, v: TYPED_VERSION } }), now.toISOString());
  return { ok: true, value: { ...emptyInputs(), ...value } };
}

export interface Model {
  deductions: number;
  base: number;
  /** By the annual table. */
  tax: number;
  /** Lei 15.270, over the taxable income. */
  reduction: number;
  due: number;
  /** Due minus what was withheld and paid; negative is a refund. */
  balance: number;
  rows: Array<{ label: string; value: number }>;
}

export interface AnnualTax {
  complete: Model;
  simplified: Model;
  best: 'complete' | 'simplified';
  /** No taxable income typed. */
  missing: boolean;
}

export function annualTax(inputs: TaxInputs, rules: TaxYear): AnnualTax {
  const fromIndividuals = Object.entries(inputs.monthlyRental).reduce((sum, [month, v]) => (month.startsWith(`${rules.year}-`) ? sum + v : sum), 0);
  const income = inputs.taxableIncome + fromIndividuals;

  const model = (deductionRows: Model['rows']): Model => {
    const deductions = deductionRows.reduce((sum, r) => sum + r.value, 0);
    const base = Math.max(0, income - deductions);
    const tax = progressive(base, rules.annual);
    const reduction = reductionOf(tax, income, rules.annualReduction);
    const due = tax - reduction;
    const balance = due - inputs.withheld - inputs.paid;
    const rows = [
      { label: 'Rendimentos tributáveis', value: income },
      ...deductionRows,
      { label: 'Base de cálculo', value: base },
      { label: 'Imposto pela tabela anual', value: tax },
      { label: 'Redução da Lei 15.270', value: reduction },
      { label: 'Imposto devido', value: due },
      { label: 'Imposto retido na fonte', value: inputs.withheld },
      { label: 'Imposto já pago', value: inputs.paid },
      { label: balance < 0 ? 'Saldo a restituir' : 'Saldo a pagar', value: Math.abs(balance) },
    ];
    return { deductions, base, tax, reduction, due, balance, rows };
  };

  const complete = model([
    { label: 'Previdência oficial', value: inputs.socialSecurity },
    { label: 'Dependentes', value: inputs.dependents * rules.dependent },
    { label: 'Despesas médicas', value: inputs.health },
    { label: 'Educação', value: inputs.education.reduce((sum, v) => sum + Math.min(v, rules.educationPerPerson), 0) },
    { label: 'PGBL', value: Math.min(inputs.pension, Math.round(income * rules.pensionShare)) },
    { label: 'Pensão alimentícia', value: inputs.alimony },
  ]);
  const simplified = model([{ label: 'Desconto simplificado', value: Math.min(Math.round(income * rules.simplified.share), rules.simplified.max) }]);
  return { complete, simplified, best: complete.due < simplified.due ? 'complete' : 'simplified', missing: income === 0 };
}

export interface CarneLeaoMonth {
  month: string;
  income: number;
  tax: number;
  dueDay: string;
  code: string;
}

/** The last day banks take a tax payment in a month: they do not open on 31 December. */
function lastPaymentDay(month: string): string {
  const last = lastDayOf(month);
  return previousBusinessDay(last.endsWith('-12-31') ? `${month}-30` : last);
}

/** The monthly tax on income from individuals, after the monthly simplified discount; other monthly deductions are not kept. */
export function carneLeao(inputs: Pick<TaxInputs, 'monthlyRental'>, rules: TaxYear): CarneLeaoMonth[] {
  return Object.entries(inputs.monthlyRental)
    .filter(([month, income]) => month.startsWith(`${rules.year}-`) && income > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, income]) => {
      const tax = progressive(Math.max(0, income - rules.monthlySimplified), rules.monthly);
      return { month, income, tax: tax - reductionOf(tax, income, rules.monthlyReduction), dueDay: lastPaymentDay(addMonths(month, 1)), code: rules.darf.carneLeao };
    });
}

export interface Lateness {
  fine: number;
  /** The 1% of the month of payment. */
  interest1: number;
  total: number;
  note: string;
}

export function lateness(amount: number, dueDay: string, payDay: string, rules: TaxYear): Lateness {
  const days = Math.max(0, dayNumber(payDay) - dayNumber(dueDay));
  const fine = Math.round(amount * Math.min(days * rules.late.finePerDay, rules.late.fineMax));
  // Interest starts in the month after the due one.
  const interest1 = payDay.slice(0, 7) > dueDay.slice(0, 7) ? Math.round(amount * rules.late.paymentMonthInterest) : 0;
  const note = interest1 > 0 ? 'Não inclui a Selic acumulada do mês seguinte ao vencimento até o mês anterior ao pagamento. Confira o valor no Sicalc.' : 'Sem juros quando o pagamento é feito até o fim do mês do vencimento.';
  return { fine, interest1, total: amount + fine + interest1, note };
}

export interface TaxDate {
  day: string;
  label: string;
  detail: string;
}

/** What falls due for the calendar year and for its declaration in the year after, by day. */
export function taxCalendar(year: number): TaxDate[] {
  const next = year + 1;
  const comeCotas = 'Antecipação do imposto sobre fundos, descontada em cotas pelo administrador.';
  return [
    { day: lastPaymentDay(`${year}-02`), label: 'DARF mensal', detail: 'Todo mês, até o último dia útil do mês seguinte: carnê-leão, ganhos em renda variável e ganhos de capital.' },
    { day: lastPaymentDay(`${year}-05`), label: 'Come-cotas de maio', detail: comeCotas },
    { day: lastPaymentDay(`${year}-11`), label: 'Come-cotas de novembro', detail: comeCotas },
    { day: lastPaymentDay(`${next}-02`), label: 'Informes de rendimentos', detail: `Empresas, bancos e corretoras entregam os informes de ${year}.` },
    { day: lastDayOf(`${next}-02`), label: 'Comunicação de saída definitiva', detail: `Só para quem deixou de morar no Brasil em ${year}.` },
    { day: lastPaymentDay(`${next}-05`), label: `Declaração de ${next}`, detail: 'Prazo ainda não publicado pela Receita; a data é apenas uma referência.' },
  ].sort((a, b) => a.day.localeCompare(b.day));
}
