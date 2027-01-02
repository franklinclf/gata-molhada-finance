import { normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { activeInvestments, investmentsView } from './investments.ts';
import { loansView } from './loans.ts';
import { payrollOf, type Payroll } from './payslips.ts';
import { effectiveRules } from './tax-settings.ts';
import { darfPayments, deductionsOf, paySources, readTaxMarks, type DarfPayment, type Deduction, type PaySource } from './tax-history.ts';
import { collectProceeds, proceedOf, type ProceedKind } from './proceeds.ts';
import { isApplication, isPiggybank, isYield } from './roles.ts';
import { effectiveTransactions, visibleAccounts } from './scope.ts';

/**
 * A draft of the annual declaration of one calendar year from what the app already holds. It is a list of candidates: the figures that
 * count are the ones of the income reports (informes). Money in cents.
 */
export interface IncomeRow {
  group: 'isento' | 'exclusivo' | 'tributavel';
  kind: string;
  /** The code of the income type in the declaration, when known. */
  code: string | null;
  payer: string;
  /** What was received. */
  amount: number;
  /** For JCP, the amount before the tax withheld; null otherwise. */
  gross: number | null;
  note: string | null;
}

export interface AssetRow {
  /** The investment position behind the row, to type its cost; absent for bank balances and crypto. */
  positionId?: string;
  group: string;
  name: string;
  code: string | null;
  institution: string;
  /** What a value typed for 31/12 is kept under; absent when there is nothing to type. */
  key?: string;
  /** On 31/12 of the year: typed by the owner, or the latest reading. Shares and funds are declared at cost, so null without one. */
  value: number | null;
  /** What such a position was worth on that day: shown beside the cost, not declared. */
  market?: number;
  valueTyped: boolean;
  cost: number | null;
  costFrom: 'source' | 'owner' | 'estimate' | null;
  /** On 31/12 of the year before: typed, or the latest reading of that December, when there is one. */
  previous: number | null;
  previousTyped: boolean;
  missing: string | null;
}

export type { DarfPayment, Deduction, DeductionKind, PaySource } from './tax-history.ts';

export interface AnnualDraft {
  year: number;
  /** The year is over, so 31/12 has values. */
  ended: boolean;
  income: IncomeRow[];
  assets: AssetRow[];
  debts: Array<{ name: string; institution: string; balance: number }>;
  /** Candidates the owner must confirm; none is certain to be deductible. */
  deductions: Deduction[];
  /** Who paid into the accounts, net of what was withheld. What the payslips explain is in `payroll` instead. */
  pay: PaySource[];
  payroll: Payroll;
  /** Payments to the Receita that may be carnê-leão already paid. */
  darfPayments: DarfPayment[];
  mustFile: Array<{ label: string; value: number; limit: number; over: boolean }>;
  pending: string[];
}

const INCOME: Record<ProceedKind, { group: IncomeRow['group']; kind: string; code: string | null; note: string | null }> = {
  dividend: { group: 'isento', kind: 'Dividendos', code: '09', note: null },
  fund: { group: 'isento', kind: 'Rendimentos de fundos imobiliários', code: null, note: 'Confirme no informe que o fundo é isento.' },
  jcp: { group: 'exclusivo', kind: 'Juros sobre capital próprio', code: '10', note: null },
  coupon: { group: 'exclusivo', kind: 'Cupons', code: null, note: 'Confira no informe: cupom de título incentivado é isento.' },
  other: { group: 'exclusivo', kind: 'Outros proventos', code: null, note: 'Confira no informe o que foi este pagamento.' },
};

const GROUP_BY_KIND: Record<string, string> = {
  'Ações': 'Participações societárias (grupo 03, código 01)',
  'Tesouro Direto': 'Aplicações financeiras (grupo 04, código 02)',
  CDB: 'Aplicações financeiras (grupo 04, código 02)',
  'Renda fixa': 'Aplicações financeiras (grupo 04, código 02)',
  'Liquidez imediata': 'Aplicações financeiras (grupo 04, código 02)',
  LCI: 'Aplicações isentas (grupo 04, código 03)',
  LCA: 'Aplicações isentas (grupo 04, código 03)',
  CRI: 'Aplicações isentas (grupo 04, código 03)',
  CRA: 'Aplicações isentas (grupo 04, código 03)',
  'Debêntures': 'Aplicações financeiras (grupo 04, confira o código)',
  BDRs: 'Aplicações financeiras (grupo 04, código 04)',
  'Fundos imobiliários': 'Fundos (grupo 07, código 03)',
  ETFs: 'Fundos (grupo 07, confira o código)',
  Fundos: 'Fundos (grupo 07, confira o código)',
  'Previdência': 'Previdência (só VGBL, grupo 99; PGBL não entra em Bens)',
};

/** Declared at what was paid for them, not at what they are worth. */
const AT_COST = new Set(['Ações', 'BDRs', 'Fundos imobiliários', 'ETFs', 'Fundos']);

const brl = (cents: number): string => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function annualDraft(store: Store, year: number, now: Date): AnnualDraft {
  const rules = effectiveRules(store, year);
  const end = `${year}-12-31`;
  const ended = localDay(now.toISOString()) > end;
  // Hidden accounts and positions are still the owner's, so they are declared.
  const accounts = visibleAccounts(store, { includeHidden: true });
  const transactions = effectiveTransactions(store, { includeHidden: true }, accounts);
  const inYear = transactions.filter((t) => !t.excluded && t.status === 'posted' && localDay(t.occurredAt).startsWith(`${year}-`));
  const institutionOf = new Map(accounts.map((a) => [a.id, a.institution]));
  const pending: string[] = [];
  const bank = new Set(accounts.filter((a) => a.kind !== 'credit_card').map((a) => a.id));
  const { payroll, explained } = payrollOf(store, year, localDay(now.toISOString()), transactions, bank);

  // Income: the proventos, and the interest the accounts paid (a yield that is not a provento).
  const income = new Map<string, IncomeRow>();
  const addIncome = (row: Omit<IncomeRow, 'gross'>): void => {
    const key = `${row.group}|${row.kind}|${row.payer}`;
    const found = income.get(key);
    if (found) found.amount += row.amount;
    else income.set(key, { ...row, gross: null });
  };
  const bdrs = new Set(store.listSourceInvestments().flatMap((p) => (p.subtype === 'BDR' && p.code ? [p.code] : [])));
  const bigDividends = new Map<string, number>();
  for (const p of collectProceeds(inYear, accounts)) {
    const payer = p.code ?? p.institution;
    // A BDR is a share abroad: what it pays is not an exempt Brazilian dividend.
    const foreign = p.code !== null && (bdrs.has(p.code) || /3[1-9]$/.test(p.code));
    if (foreign) addIncome({ group: 'tributavel', kind: 'Proventos de BDR (exterior)', code: null, note: 'Rendimento do exterior: confira no informe e na Lei 14.754.', payer, amount: p.amount });
    else addIncome({ ...INCOME[p.kind], payer, amount: p.amount });
    if (p.kind === 'dividend' && !foreign) bigDividends.set(`${payer}|${p.day.slice(0, 7)}`, (bigDividends.get(`${payer}|${p.day.slice(0, 7)}`) ?? 0) + p.amount);
  }
  for (const t of inYear) {
    if (t.amount <= 0 || t.role !== null || proceedOf(t.description) || !isYield(t.description, t.operation)) continue;
    const savings = /poupanca/.test(normalizeName(t.description));
    addIncome({
      group: savings ? 'isento' : 'exclusivo',
      kind: savings ? 'Rendimento de poupança' : 'Rendimentos de aplicações financeiras',
      code: savings ? '12' : '06',
      payer: institutionOf.get(t.accountId) ?? '',
      amount: t.amount,
      note: 'Somado do extrato; use o valor do informe, que pode diferir pelo imposto retido.',
    });
  }
  const pay = paySources(store, inYear.filter((t) => !explained.has(t.id)), accounts);
  for (const p of pay) {
    const net = 'Somado do extrato: é o valor que caiu na conta.';
    if (p.mark === 'bolsa') addIncome({ group: 'isento', kind: 'Bolsa de estudo ou pesquisa', code: null, payer: p.payer, amount: p.total, note: `${net} Confirme no comprovante de quem paga que ela é isenta.` });
    if (p.mark === 'outro') addIncome({ group: 'tributavel', kind: 'Outra renda tributável', code: null, payer: p.payer, amount: p.total, note: net });
    if (p.mark === 'carne-leao') addIncome({ group: 'tributavel', kind: 'Recebido de pessoa física', code: null, payer: p.payer, amount: p.total, note: `${net} O imposto é o do carnê-leão.` });
  }
  for (const e of payroll.employers) {
    const salary = (group: IncomeRow['group'], kind: string, amount: number, note: string | null): void => {
      if (amount > 0) addIncome({ group, kind, code: null, payer: e.name, amount, note });
    };
    salary('tributavel', 'Salários', e.taxable, 'Somado dos demonstrativos.');
    salary('exclusivo', 'Outros rendimentos exclusivos do salário', e.exclusive, 'Somado dos demonstrativos.');
    const t = e.thirteenth;
    salary('exclusivo', '13º salário', t.gross - t.tax - t.socialSecurity - t.pension, `Bruto ${brl(t.gross)}, IR retido ${brl(t.tax)}, INSS ${brl(t.socialSecurity)}${t.pension > 0 ? `, PGBL ${brl(t.pension)}` : ''}. Confira o valor no informe.`);
  }
  const incomeRows = [...income.values()].sort((a, b) => a.group.localeCompare(b.group) || a.kind.localeCompare(b.kind, 'pt-BR') || a.payer.localeCompare(b.payer));
  for (const row of incomeRows) {
    if (row.code !== INCOME.jcp.code) continue;
    row.gross = Math.round(row.amount / (1 - rules.jcpRate));
    row.note = `Valor líquido recebido; o bruto estimado é ${brl(row.gross)}. Confirme no informe.`;
  }

  // Assets: the investment positions, then the bank balances.
  const view = investmentsView(store, now, { includeHidden: true });
  const { aliases } = activeInvestments(store);
  const snapshots = store.listPositionSnapshots();
  const readingsOf = (id: string) => {
    const ids = new Set([id, ...(aliases.get(id) ?? [])]);
    return snapshots.filter((s) => ids.has(`${s.sourceId}:${s.externalId}`));
  };
  /** The latest reading of the December of a year. The list is sorted by day. */
  const december = <S extends { day: string }>(readings: S[], y: number): S | undefined => readings.filter((s) => s.day >= `${y}-12-01` && s.day <= `${y}-12-31`).at(-1);
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const balanceMissing = (asOf: string | null): string | null => (asOf !== null && localDay(asOf) === end ? null : 'saldo em 31/12 pelo informe');

  const typedValues = readTaxMarks(store).value;
  const typedOn = (key: string, y: number): number | undefined => typedValues[`${y}|${key}`];
  const assets: AssetRow[] = [];
  const known = new Set<string>();
  for (const p of [...view.positions, ...view.hiddenPositions]) {
    for (const id of [p.id, ...(aliases.get(p.id) ?? [])]) known.add(id);
    if (p.purchaseDay !== null && p.purchaseDay > end) continue;
    const readings = readingsOf(p.id);
    // While the year is running, the latest value is the current one.
    const last = ended ? december(readings, year) : undefined;
    const exact = last?.day === end && (last.referenceDate ?? end) >= end;
    const held = p.liquid ? accountById.get(p.id.slice('held:'.length)) : undefined;
    const own = typedOn(p.id, year);
    const previousOwn = typedOn(p.id, year - 1);
    const atCost = AT_COST.has(p.kind);
    // The cost the owner typed wins; otherwise the one read in that December, so later purchases stay out; otherwise today's.
    const costOn = (reading: { amountOriginal: number | null } | undefined): number | null => (p.costFrom !== 'owner' && reading?.amountOriginal ? reading.amountOriginal : null);
    const cost = costOn(last) ?? p.cost;
    const before = december(readings, year - 1);
    const missing = [
      !ended || own !== undefined || atCost ? null : held ? balanceMissing(held.balanceAsOf) : exact ? null : 'valor em 31/12 pelo informe',
      cost === null ? 'custo de aquisição' : null,
    ].filter(Boolean).join('; ');
    assets.push({
      positionId: p.id,
      group: GROUP_BY_KIND[p.kind] ?? 'Outros bens (confira o grupo)',
      name: p.name,
      code: p.code,
      institution: p.institution,
      key: p.id,
      value: own ?? (atCost ? cost : last?.balance ?? p.value),
      ...(atCost ? { market: last?.balance ?? p.value } : {}),
      valueTyped: own !== undefined,
      cost,
      costFrom: p.costFrom,
      previous: previousOwn ?? (atCost ? (before ? costOn(before) : null) : before?.balance ?? null),
      previousTyped: previousOwn !== undefined,
      missing: missing || null,
    });
  }
  for (const a of accounts) {
    if (a.kind === 'credit_card') continue;
    // Once the year ended, the balance of 31/12 is today's with the later transactions undone.
    const asOf = a.balanceAsOf === null ? null : localDay(a.balanceAsOf);
    const rebuilt = ended && asOf !== null && asOf > end;
    const later = rebuilt ? transactions.filter((t) => t.accountId === a.id && !t.excluded && t.status === 'posted' && localDay(t.occurredAt) > end && localDay(t.occurredAt) <= asOf) : [];
    // A piggy bank's credit is listed as money in, but it left the balance (see networth.ts).
    const value = a.balance - later.reduce((s, t) => s + (t.role === 'investment' && isPiggybank(t.description) ? (isApplication(t) ? -Math.abs(t.amount) : Math.abs(t.amount)) : t.amount), 0);
    const own = typedOn(a.id, year);
    const previousOwn = typedOn(a.id, year - 1);
    // A typed value keeps the row, so it can be changed back.
    if (own === undefined && previousOwn === undefined && value <= rules.minAccountBalance) continue;
    assets.push({
      group: a.kind === 'savings' ? 'Poupança (grupo 04, código 01)' : 'Depósito em conta corrente (grupo 06, código 01)',
      name: a.name,
      code: null,
      institution: a.institution,
      key: a.id,
      value: own ?? value,
      valueTyped: own !== undefined,
      cost: null,
      costFrom: null,
      previous: previousOwn ?? null,
      previousTyped: previousOwn !== undefined,
      missing: !ended || own !== undefined ? null : rebuilt ? 'saldo em 31/12 pelo informe (o valor é estimado pelo extrato)' : balanceMissing(a.balanceAsOf),
    });
  }

  // Debts: registered loans, bank contracts not registered and overdrafts.
  const loans = loansView(store, now);
  const debts = [
    ...loans.items.filter((l) => l.takenOn <= end).map((l) => ({ name: l.name, institution: l.bank?.institution ?? l.accountName, balance: l.debt })),
    ...loans.detected.filter((d) => d.suggested.takenOn <= end).map((d) => ({ name: d.productName, institution: d.institution, balance: d.outstanding })),
    ...loans.overdrafts.map((o) => ({ name: o.productName, institution: o.institution, balance: o.outstanding })),
  ].filter((d) => d.balance > rules.minDebt);

  const { deductions, left } = deductionsOf(store, inYear);

  const exempt = incomeRows.reduce((s, r) => (r.group === 'tributavel' ? s : s + r.amount), 0);
  // Assets count at what was paid for them; the balance stands in when there is no cost.
  const owned = assets.reduce((s, a) => s + (a.cost ?? a.value ?? a.market ?? 0), 0);
  const check = (label: string, value: number, limit: number) => ({ label, value, limit, over: value > limit });
  const mustFile = [
    check('Rendimentos isentos e de tributação exclusiva', exempt, rules.mustFile.exemptIncome),
    check('Bens e direitos', owned, rules.mustFile.assets),
  ];

  for (const [key, amount] of bigDividends) {
    const [payer, month] = key.split('|') as [string, string];
    if (amount > rules.dividendMonthlyLimit) pending.push(`Dividendos de ${payer} em ${month.split('-').reverse().join('/')} acima de ${brl(rules.dividendMonthlyLimit)}: há retenção na fonte pela Lei 15.270.`);
  }
  if (incomeRows.reduce((s, r) => s + r.amount, 0) > rules.minimumTaxIncome) pending.push(`Renda acima de ${brl(rules.minimumTaxIncome)} no ano: há imposto mínimo pela Lei 15.270, que o app não calcula.`);
  if (!ended) pending.push(`O ano de ${year} ainda não acabou: os valores são parciais.`);
  const institutions = [...new Set([...assets.map((a) => a.institution), ...inYear.filter((t) => t.amount > 0 && (proceedOf(t.description) || isYield(t.description, t.operation))).map((t) => institutionOf.get(t.accountId) ?? '')])]
    // Positions typed without an institution have nobody to send a report.
    .filter((name) => name !== '' && name !== 'Lançamento manual').sort();
  for (const name of institutions) pending.push(`Informe de rendimentos de ${year}: ${name}.`);
  const kindOfPay = (p: PaySource) => p.mark ?? p.guess;
  for (const p of pay) if (kindOfPay(p) === 'salario' || kindOfPay(p) === 'bolsa' || kindOfPay(p) === 'outro') pending.push(`Informe de rendimentos de ${year}: ${p.payer.replace(/\.$/, '')}.`);
  for (const e of payroll.employers) pending.push(`Informe de rendimentos de ${year}: ${e.name.replace(/\.$/, '')}.`);
  const salaries = pay.filter((p) => kindOfPay(p) === 'salario').length;
  if (salaries + payroll.employers.length > 1) pending.push('Há salário de mais de uma fonte: cada uma desconta o imposto sozinha, e o ajuste anual costuma gerar imposto a pagar.');
  if (salaries > 0) pending.push('O extrato mostra o valor líquido: o rendimento bruto, o imposto retido e o INSS vêm dos demonstrativos ou do informe de cada fonte.');
  if (left > 0) pending.push(`${left} despesa(s) de farmácia, academia ou loja ficaram fora das deduções: não são dedutíveis.`);
  const gone = new Set(snapshots.filter((s) => s.day >= `${year - 1}-12-01` && s.day <= end).map((s) => `${s.sourceId}:${s.externalId}`).filter((id) => !known.has(id)));
  if (gone.size > 0) pending.push(`${gone.size} posição(ões) lida(s) antes não está(ão) mais na carteira: confira venda ou resgate.`);
  if (ended && debts.length > 0) pending.push('Os saldos das dívidas são os de hoje: confirme o saldo em 31/12 com o credor.');
  if (deductions.length > 0 || payroll.totals.health > 0) pending.push('Guarde o comprovante, com CPF ou CNPJ de quem recebeu, de cada despesa deduzida.');
  pending.push('Os limites de obrigatoriedade são os de ' + rules.mustFile.referenceOf + ', porque os deste ano podem não ter saído.');

  return { year, ended, income: incomeRows, assets, debts, deductions, pay, payroll, darfPayments: darfPayments(store, transactions, bank, year), mustFile, pending };
}
