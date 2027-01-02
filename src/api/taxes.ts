import { TAX_SOURCES, TAX_YEARS, type TaxYear } from '../core/tax-rules.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { annualDraft, type AnnualDraft } from './tax-annual.ts';
import { readTaxMarks, type DarfPayment } from './tax-history.ts';
import { annualTax, carneLeao, lateness, readTypedInputs, taxCalendar, type AnnualTax, type CarneLeaoMonth, type Lateness, type TaxDate, type TaxInputs } from './tax-calculator.ts';
import { rentalOf, taxFields, type TaxFields } from './tax-fields.ts';
import { taxQuestions, type TaxQuestion } from './tax-questions.ts';
import { effectiveRules, ruleFields, type RuleField } from './tax-settings.ts';
import { missingTrades, readOpening, readTrades, tradeDoubts, tradeTaxes, type Opening, type Trade } from './tax-trades.ts';

/** A tax to pay by itself, with what it costs today when the day has passed. */
export interface Darf {
  month: string;
  code: string;
  due: string;
  amount: number;
  late: Lateness | null;
  /** Day of the payment found in the statement. */
  paidOn: string | null;
  /** The owner marked it as paid. */
  marked: boolean;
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
  /** Received from individuals by month: what the statement shows and what the owner typed over it. */
  rental: { derived: Record<string, number>; typed: Record<string, number> };
  /** What the calculator took: the typed value of each field, or the derived one. */
  inputs: TaxInputs;
  /** Where each of those values comes from. */
  fields: TaxFields;
  calc: AnnualTax;
  calendar: TaxDate[];
  /** Only what cannot be derived, each answerable. */
  questions: TaxQuestion[];
  /** Notes to read; nothing to answer. */
  pending: string[];
}

/** The year worked on by default: the one being declared until May, the running one after. */
export function defaultTaxYear(now: Date): number {
  const today = localDay(now.toISOString());
  const year = Number(today.slice(0, 4)) - (today.slice(5, 7) <= '05' ? 1 : 0);
  const known = Object.keys(TAX_YEARS).map(Number);
  return Math.min(Math.max(year, Math.min(...known)), Math.max(...known));
}

/**
 * Ties each DARF to the payment of the statement with its amount, made after the month it refers to, with or without the fine of the day.
 * A payment tied to a carnê-leão counts as tax already paid; one tied to a DARF of trades does not, unless the owner said otherwise.
 */
function settle(darfs: Array<Omit<Darf, 'late' | 'paidOn' | 'marked'>>, payments: readonly DarfPayment[], store: Store, rules: TaxYear, today: string) {
  const marks = readTaxMarks(store);
  const free = new Map(payments.map((p) => [p.id, p]));
  const tied = new Map<string, DarfPayment>();
  const list = darfs.map((d): Darf => {
    const carne = d.code === rules.darf.carneLeao;
    const found = [...free.values()].find(
      (p) => p.day.slice(0, 7) > d.month && (carne || !p.identified) && (p.amount === d.amount || (p.day > d.due && p.amount === lateness(d.amount, d.due, p.day, rules).total)),
    );
    if (found) {
      free.delete(found.id);
      tied.set(found.id, { ...found, counts: marks.darf[found.id] ?? carne, principal: d.amount });
    }
    const marked = marks.paid[`${d.month}|${d.code}`] === true;
    return { ...d, paidOn: found?.day ?? null, marked, late: !found && !marked && d.due < today ? lateness(d.amount, d.due, today, rules) : null };
  });
  const darfPayments = payments.map((p) => tied.get(p.id) ?? p);
  // A payment that counts and is tied to nothing may be the one of a DARF marked by hand: then the mark adds nothing.
  const loose = darfPayments.some((p) => p.counts === true && !tied.has(p.id));
  const byHand = loose ? [] : list.filter((d) => d.code === rules.darf.carneLeao && d.marked && d.paidOn === null).map((d) => d.amount);
  return { darfs: list, darfPayments, byHand };
}

export function taxesView(store: Store, year: number, now: Date): TaxesView {
  const rules = effectiveRules(store, year);
  const today = localDay(now.toISOString());
  const trades = readTrades(store);
  const opening = readOpening(store);
  const all = tradeTaxes(trades, opening, rules);
  const months = all.months.filter((m) => m.month.startsWith(`${year}-`));
  const found = annualDraft(store, year, now);
  const typed = readTypedInputs(store, year);
  const rental = { derived: rentalOf(found), typed: typed.monthlyRental ?? {} };
  const carne = carneLeao({ monthlyRental: { ...rental.derived, ...rental.typed } }, rules);
  const due = [
    ...months.flatMap((m) => m.darfs.map((d) => ({ month: m.month, code: d.code, due: m.due, amount: d.amount }))),
    ...carne.filter((c) => c.tax > 0).map((c) => ({ month: c.month, code: c.code, due: c.dueDay, amount: c.tax })),
  ].sort((a, b) => a.due.localeCompare(b.due) || a.code.localeCompare(b.code));
  const { darfs, darfPayments, byHand } = settle(due, found.darfPayments, store, rules, today);
  const draft = { ...found, darfPayments };
  const { fields, inputs } = taxFields(typed, draft, byHand);
  const calc = annualTax(inputs, rules);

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
    group: 'Criptoativos (grupo 08, confira o código)', name: p.code, code: p.code, institution: 'Negociações', value: p.cost, valueTyped: false, cost: p.cost, costFrom: 'owner' as const, previous: null, previousTyped: false, missing: null,
  }));

  // The taxable income check takes the calculator's figure, which the owner may have typed over the payslips'.
  const income = calc.complete.rows[0]!.value;
  const check = (label: string, value: number, limit: number) => ({ label, value, limit, over: value > limit });
  const added = [extra, crypto.reduce((s, c) => s + c.cost, 0)];
  const annual: AnnualDraft = {
    ...draft,
    income: [...draft.income, ...exempt],
    assets: [...draft.assets, ...crypto],
    mustFile: [check('Rendimentos tributáveis', income, rules.mustFile.taxableIncome), ...draft.mustFile.map((m, i) => check(m.label, m.value + added[i]!, m.limit))],
  };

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
    rental,
    inputs,
    fields,
    calc,
    calendar: taxCalendar(year),
    // A trade missing from an earlier year changes the average price too.
    questions: taxQuestions(year, annual, fields, missingTrades(store).filter((t) => t.day <= `${year}-12-31`)),
    pending: [
      ...(rules.inheritedFrom ? [`As tabelas de ${year} não saíram: o cálculo repete ${rules.inheritedFrom}. Ajuste em Regras.`] : []),
      ...tradeDoubts(store),
      ...all.warnings,
      ...draft.pending,
    ],
  };
}
