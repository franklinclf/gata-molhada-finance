import { TAX_SOURCES, TAX_YEARS, type TaxYear } from '../core/tax-rules.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { annualDraft, type AnnualDraft, type DeductionKind } from './tax-annual.ts';
import { annualTax, carneLeao, lateness, readTaxInputs, taxCalendar, type AnnualTax, type CarneLeaoMonth, type Lateness, type TaxDate, type TaxInputs } from './tax-calculator.ts';
import { effectiveRules, ruleFields, type RuleField } from './tax-settings.ts';
import { readOpening, readTrades, tradeDoubts, tradeTaxes, type Opening, type Trade } from './tax-trades.ts';

/** A tax to pay by itself, with what it costs today when the day has passed. */
export interface Darf {
  month: string;
  code: string;
  due: string;
  amount: number;
  late: Lateness | null;
}

/** Everything the Impostos page shows about one calendar year. */
export interface TaxesView {
  year: number;
  years: number[];
  generatedAt: string;
  /** The rules as the owner has them. */
  rules: TaxYear;
  /** The figures that can be changed, of the year and of the securities taxed by issue date. */
  editable: { year: RuleField[]; securities: RuleField[] };
  sources: typeof TAX_SOURCES;
  /** Every trade, of any year, because all of them make up the average price. */
  trades: Trade[];
  opening: Opening;
  /** The months are the ones of the year; positions and losses are as after the last trade. */
  monthly: ReturnType<typeof tradeTaxes>;
  darfs: Darf[];
  carne: CarneLeaoMonth[];
  annual: AnnualDraft;
  inputs: TaxInputs;
  calc: AnnualTax;
  calendar: TaxDate[];
  pending: string[];
}

/** The year worked on by default: the one being declared until May, the running one after. */
export function defaultTaxYear(now: Date): number {
  const today = localDay(now.toISOString());
  const year = Number(today.slice(0, 4)) - (today.slice(5, 7) <= '05' ? 1 : 0);
  const known = Object.keys(TAX_YEARS).map(Number);
  return Math.min(Math.max(year, Math.min(...known)), Math.max(...known));
}

export function taxesView(store: Store, year: number, now: Date): TaxesView {
  const rules = effectiveRules(store, year);
  const today = localDay(now.toISOString());
  const trades = readTrades(store);
  const opening = readOpening(store);
  const all = tradeTaxes(trades, opening, rules);
  const months = all.months.filter((m) => m.month.startsWith(`${year}-`));
  const draft = annualDraft(store, year, now);
  const inputs = readTaxInputs(store, year);
  // A deduction left blank takes what the owner confirmed in the statement.
  const confirmed = (kind: DeductionKind): number => draft.deductions.find((d) => d.kind === kind)?.confirmed ?? 0;
  const calc = annualTax({ ...inputs, health: inputs.health || confirmed('saude'), education: inputs.education.length > 0 ? inputs.education : confirmed('educacao') > 0 ? [confirmed('educacao')] : [], pension: inputs.pension || confirmed('previdencia') }, rules);
  const carne = carneLeao(inputs, rules);

  // Exempt gains of the trades are declared too.
  const gains = [
    { kind: 'Ganho isento com ações', amount: months.reduce((s, m) => s + m.exempt.stock, 0) },
    { kind: 'Ganho isento com cripto', amount: months.reduce((s, m) => s + m.exempt.crypto, 0) },
  ].filter((g) => g.amount > 0);
  const exempt = gains.map((g) => ({ group: 'isento' as const, kind: g.kind, code: null, payer: 'Negociações', amount: g.amount, gross: null, note: null }));
  const extra = gains.reduce((s, g) => s + g.amount, 0);
  // Crypto is not among the positions of the banks, so it comes from the trades up to the end of the year.
  const held = tradeTaxes(trades.filter((t) => t.day <= `${year}-12-31`), opening, rules).positions;
  const crypto = held.filter((p) => p.asset === 'crypto' && p.cost >= rules.minCryptoAsset).map((p) => ({
    group: 'Criptoativos (grupo 08, confira o código)', name: p.code, code: p.code, institution: 'Negociações', value: p.cost, cost: p.cost, costFrom: 'owner' as const, previous: null, missing: null,
  }));

  // The draft has no salaries, so the taxable income check comes from what the owner typed.
  const income = calc.complete.rows[0]!.value;
  const check = (label: string, value: number, limit: number) => ({ label, value, limit, over: value > limit });
  const added = [extra, crypto.reduce((s, c) => s + c.cost, 0)];
  const annual: AnnualDraft = {
    ...draft,
    income: [...draft.income, ...exempt],
    assets: [...draft.assets, ...crypto],
    mustFile: [check('Rendimentos tributáveis', income, rules.mustFile.taxableIncome), ...draft.mustFile.map((m, i) => check(m.label, m.value + added[i]!, m.limit))],
  };

  const darfs = [
    ...months.flatMap((m) => m.darfs.map((d) => ({ month: m.month, code: d.code, due: m.due, amount: d.amount }))),
    ...carne.filter((c) => c.tax > 0).map((c) => ({ month: c.month, code: c.code, due: c.dueDay, amount: c.tax })),
  ]
    .sort((a, b) => a.due.localeCompare(b.due) || a.code.localeCompare(b.code))
    .map((d) => ({ ...d, late: d.due < today ? lateness(d.amount, d.due, today, rules) : null }));

  return {
    year,
    years: Object.keys(TAX_YEARS).map(Number),
    generatedAt: now.toISOString(),
    rules,
    editable: { year: ruleFields(store, String(year)), securities: ruleFields(store, 'securities') },
    sources: TAX_SOURCES,
    trades,
    opening,
    monthly: { ...all, months },
    darfs,
    carne,
    annual,
    inputs,
    calc,
    calendar: taxCalendar(year),
    pending: [
      ...(calc.missing ? ['Informe os rendimentos tributáveis no formulário da declaração.'] : []),
      ...(rules.inheritedFrom ? [`As tabelas de ${year} não saíram: o cálculo repete ${rules.inheritedFrom}. Ajuste em Regras.`] : []),
      ...tradeDoubts(store),
      ...all.warnings,
      ...draft.pending,
    ],
  };
}
