import type { AnnualDraft, DeductionKind } from './tax-annual.ts';
import type { TaxFields } from './tax-fields.ts';
import type { DeductionItem, PayMark, RubricMark } from './tax-history.ts';
import type { MissingTrade } from './tax-trades.ts';

/** What the app cannot derive and has to ask, as short actionable questions. Money in cents, kept out of the texts. */
export type TaxAnswer =
  /** PUT /api/taxes/marks { type: mark, key, value }. `guess` comes preselected. */
  | { type: 'choice'; mark: 'pay' | 'rubric' | 'darf'; key: string; guess?: PayMark; options: Array<{ value: PayMark | RubricMark | boolean; label: string }> }
  /** One PUT /api/taxes/marks { type: 'deduction', key: item.id, value: boolean } per item. */
  | { type: 'deductions'; kind: DeductionKind; items: DeductionItem[] }
  /** One PUT /api/investments/:id { cost } per position. */
  | { type: 'cost'; positions: Array<{ id: string; name: string; institution: string }> }
  /** PUT /api/taxes/inputs { [field]: value }. */
  | { type: 'field'; field: 'taxableIncome' }
  /** POST /api/taxes/payslips. */
  | { type: 'payslips' }
  /** DELETE /api/taxes/payslips/:id for the one that does not hold, or a 'keep' mark when all do. */
  | { type: 'remove-payslip'; ids: string[] }
  /** POST /api/taxes/trades (or the import) for the trading day. */
  | { type: 'trade'; day: string };

export interface TaxQuestion {
  /** Stable while the question stands. */
  id: string;
  text: string;
  answer: TaxAnswer;
  /** The payment the question is about, when it is about one. */
  day?: string;
  amount?: number;
}

const DEDUCTION: Record<DeductionKind, string> = { saude: 'de saúde', educacao: 'de educação', previdencia: 'de PGBL' };
export const PAY_OPTIONS: Array<{ value: PayMark; label: string }> = [
  { value: 'salario', label: 'Salário' },
  { value: 'bolsa', label: 'Bolsa isenta' },
  { value: 'outro', label: 'Outra renda tributável' },
  { value: 'carne-leao', label: 'Carnê-leão (aluguel, serviço)' },
  { value: 'ignorar', label: 'Não é renda' },
];

type RubricOption = { value: RubricMark; label: string };
const ON_THIRTEENTH: Record<'earning' | 'discount', RubricOption[]> = {
  earning: [{ value: 'tributavel', label: 'Faz parte do 13º' }, { value: 'fora', label: 'Não conta' }],
  discount: [{ value: 'ir', label: 'IR do 13º' }, { value: 'inss', label: 'INSS do 13º' }, { value: 'pgbl', label: 'PGBL' }, { value: 'saude', label: 'Plano de saúde' }, { value: 'fora', label: 'Não deduz' }],
};
const ON_MONTH: Record<'earning' | 'discount', RubricOption[]> = {
  earning: [{ value: 'tributavel', label: 'Rendimento tributável' }, { value: 'exclusivo', label: 'Tributado só na fonte' }, { value: 'fora', label: 'Não conta' }],
  discount: [{ value: 'saude', label: 'Plano de saúde' }, { value: 'pgbl', label: 'PGBL' }, { value: 'inss', label: 'INSS' }, { value: 'ir', label: 'IR retido' }, { value: 'fora', label: 'Não deduz' }],
};
/** What a rubric the app does not know may be. */
export const rubricOptions = (side: 'earning' | 'discount', thirteenth: boolean): RubricOption[] => (thirteenth ? ON_THIRTEENTH : ON_MONTH)[side];

const brMonth = (month: string): string => month.split('-').reverse().join('/');
const brDay = (day: string): string => day.split('-').reverse().join('/');
const payerName = (name: string): string => name.replace(/\.$/, '');

export function taxQuestions(year: number, draft: AnnualDraft, fields: TaxFields, missing: readonly MissingTrade[] = []): TaxQuestion[] {
  const { payroll } = draft;
  const out: TaxQuestion[] = [];
  const salaries = draft.pay.filter((p) => (p.mark ?? p.guess) === 'salario');

  if (payroll.payslips.length === 0 && payroll.employers.length === 0) {
    if (salaries.length > 0) out.push({ id: `payslips:${year}`, text: `Importe os demonstrativos de pagamento de ${year}: deles saem salários, IR retido, INSS, PGBL, plano de saúde e dependentes.`, answer: { type: 'payslips' } });
    else if (!fields.taxableIncome.overridden && fields.taxableIncome.derived === null) out.push({ id: `income:${year}`, text: `Quanto as empresas pagaram a você em ${year}? Informe o total dos informes ou importe os demonstrativos.`, answer: { type: 'field', field: 'taxableIncome' } });
  } else if (!fields.taxableIncome.overridden) {
    // A payer of salary whose payslips are not in.
    for (const p of salaries) out.push({ id: `payslips:payer:${p.payer}`, text: `Importe os demonstrativos de ${payerName(p.payer)}.`, answer: { type: 'payslips' } });
  }

  for (const w of payroll.warnings) out.push({ id: `payslips:${w.id}`, text: w.text, answer: { type: 'payslips' } });
  for (const e of payroll.employers) {
    for (const month of new Set(e.unmatched.map((c) => c.day.slice(0, 7)))) {
      if (payroll.warnings.some((w) => w.cnpj === e.cnpj && w.month === month)) continue;
      out.push({ id: `payslips:credit:${month}:${e.cnpj}`, text: `Há salário de ${payerName(e.name)} em ${brMonth(month)} sem demonstrativo. Importe o que falta.`, answer: { type: 'payslips' } });
    }
  }
  for (const c of payroll.conflicts) out.push({ id: `payslips:conflict:${c.ids.join(':')}`, text: `Há mais de um demonstrativo do mesmo pagamento de ${brMonth(c.month)}. Apague o que não vale ou mantenha todos.`, answer: { type: 'remove-payslip', ids: c.ids } });
  for (const r of payroll.ownRubrics) {
    if (r.mark !== null) continue;
    out.push({ id: `rubric:${r.code}`, text: `O que é a rubrica ${r.code} ${r.name} do demonstrativo${r.thirteenth ? ' do 13º' : ''}?`, answer: { type: 'choice', mark: 'rubric', key: r.code, options: rubricOptions(r.side, r.thirteenth) } });
  }

  for (const p of draft.pay) {
    // A guessed grant is asked too: whether it is taxed decides where it goes. Individuals are only listed, as most are not income.
    if (p.mark !== null || p.person || (p.guess !== null && p.guess !== 'bolsa')) continue;
    const text = p.guess === 'bolsa' ? `O dinheiro recebido de ${payerName(p.payer)} parece bolsa. Como entra no imposto?` : `O que é o dinheiro recebido de ${payerName(p.payer)}?`;
    out.push({ id: `pay:${p.payer}`, text, answer: { type: 'choice', mark: 'pay', key: p.payer, ...(p.guess ? { guess: p.guess } : {}), options: PAY_OPTIONS } });
  }

  for (const t of missing) {
    out.push({ id: `trade:${t.day}`, text: `No pregão de ${brDay(t.day)} a B3 liquidou mais do que as negociações listadas. Falta lançar a diferença.`, day: t.day, amount: t.amount, answer: { type: 'trade', day: t.day } });
  }

  for (const d of draft.deductions) {
    const items = d.items.filter((i) => i.confirmed === null);
    if (items.length === 0) continue;
    out.push({ id: `deductions:${d.kind}`, text: `Confirme ${items.length === 1 ? 'a despesa' : `as ${items.length} despesas`} ${DEDUCTION[d.kind]} do extrato que ${items.length === 1 ? 'pode' : 'podem'} ser ${items.length === 1 ? 'deduzida' : 'deduzidas'}.`, answer: { type: 'deductions', kind: d.kind, items } });
  }

  for (const d of draft.darfPayments) {
    if (d.counts !== null) continue;
    out.push({ id: `darf:${d.id}`, text: `O pagamento à Receita em ${brDay(d.day)} é carnê-leão ou imposto complementar?`, day: d.day, amount: d.amount, answer: { type: 'choice', mark: 'darf', key: d.id, options: [{ value: true, label: 'Sim' }, { value: false, label: 'Não' }] } });
  }

  const noCost = draft.assets.flatMap((a) => (a.positionId !== undefined && a.cost === null ? [{ id: a.positionId, name: a.name, institution: a.institution }] : []));
  if (noCost.length > 0) out.push({ id: 'cost', text: `Informe quanto custou ${noCost.length === 1 ? 'esta posição' : `cada uma destas ${noCost.length} posições`}: Bens e Direitos usa o custo, não o valor de mercado.`, answer: { type: 'cost', positions: noCost } });

  return out;
}
