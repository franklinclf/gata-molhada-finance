import { normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { activeInvestments, investmentsView } from './investments.ts';
import { loansView } from './loans.ts';
import { effectiveRules } from './tax-settings.ts';
import { collectProceeds, proceedOf, type ProceedKind } from './proceeds.ts';
import { isYield } from './roles.ts';
import { effectiveTransactions, resolveAlias, visibleAccounts, type EffectiveTransaction } from './scope.ts';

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
  group: string;
  name: string;
  code: string | null;
  institution: string;
  /** On 31/12 of the year, or the latest reading. */
  value: number;
  cost: number | null;
  costFrom: 'source' | 'owner' | 'estimate' | null;
  /** On 31/12 of the year before (the latest reading of that December), when there is one. */
  previous: number | null;
  missing: string | null;
}

export type DeductionKind = 'saude' | 'educacao' | 'previdencia';

export interface AnnualDraft {
  year: number;
  income: IncomeRow[];
  assets: AssetRow[];
  debts: Array<{ name: string; institution: string; balance: number }>;
  /** Candidates the owner must confirm; none is certain to be deductible. */
  deductions: Array<{ kind: DeductionKind; total: number; items: Array<{ day: string; name: string; amount: number }> }>;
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
    const missing = [
      held ? balanceMissing(held.balanceAsOf) : exact ? null : 'valor em 31/12 pelo informe',
      p.cost === null ? 'custo de aquisição' : null,
    ].filter(Boolean).join('; ');
    assets.push({
      group: GROUP_BY_KIND[p.kind] ?? 'Outros bens (confira o grupo)',
      name: p.name,
      code: p.code,
      institution: p.institution,
      value: last?.balance ?? p.value,
      cost: p.cost,
      costFrom: p.costFrom,
      previous: december(readings, year - 1)?.balance ?? null,
      missing: missing || null,
    });
  }
  for (const a of accounts) {
    if (a.kind === 'credit_card' || a.balance <= rules.minAccountBalance) continue;
    assets.push({
      group: a.kind === 'savings' ? 'Poupança (grupo 04, código 01)' : 'Depósito em conta corrente (grupo 06, código 01)',
      name: a.name,
      code: null,
      institution: a.institution,
      value: a.balance,
      cost: null,
      costFrom: null,
      previous: null,
      missing: balanceMissing(a.balanceAsOf),
    });
  }

  // Debts: registered loans, bank contracts not registered and overdrafts.
  const loans = loansView(store, now);
  const debts = [
    ...loans.items.filter((l) => l.takenOn <= end).map((l) => ({ name: l.name, institution: l.bank?.institution ?? l.accountName, balance: l.debt })),
    ...loans.detected.filter((d) => d.suggested.takenOn <= end).map((d) => ({ name: d.productName, institution: d.institution, balance: d.outstanding })),
    ...loans.overdrafts.map((o) => ({ name: o.productName, institution: o.institution, balance: o.outstanding })),
  ].filter((d) => d.balance > rules.minDebt);

  // Deductions: candidates by category (or a subcategory of it), and PGBL by description.
  const categoryAliases = store.listCategoryAliases();
  const parents = store.listCategoryParents();
  const inCategory = (t: EffectiveTransaction, name: string): boolean => {
    const target = resolveAlias(categoryAliases, name);
    return t.category !== null && (t.category === target || parents.get(t.category) === target);
  };
  const isDeduction: Record<DeductionKind, (t: EffectiveTransaction) => boolean> = {
    previdencia: (t) => /\bpgbl\b/.test(normalizeName(t.description)),
    saude: (t) => t.role === null && inCategory(t, 'Saúde'),
    educacao: (t) => t.role === null && inCategory(t, 'Educação'),
  };
  const taken = new Set<string>();
  const deductions: AnnualDraft['deductions'] = [];
  for (const kind of Object.keys(isDeduction) as DeductionKind[]) {
    // A charge that was refunded is not an expense.
    const found = inYear.filter((t) => t.amount < 0 && t.reversal === null && !taken.has(t.id) && isDeduction[kind](t));
    for (const t of found) taken.add(t.id);
    if (found.length === 0) continue;
    const items = found.map((t) => ({ day: localDay(t.occurredAt), name: t.title, amount: -t.amount })).sort((a, b) => a.day.localeCompare(b.day));
    deductions.push({ kind, total: items.reduce((s, i) => s + i.amount, 0), items });
  }

  const exempt = incomeRows.reduce((s, r) => (r.group === 'tributavel' ? s : s + r.amount), 0);
  // Assets count at what was paid for them; the balance stands in when there is no cost.
  const owned = assets.reduce((s, a) => s + (a.cost ?? a.value), 0);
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
  pending.push('Salários e outros rendimentos tributáveis não estão neste rascunho: use os informes das fontes pagadoras.');
  const noCost = assets.filter((a) => a.missing?.includes('custo de aquisição')).length;
  if (noCost > 0) pending.push(`Informe o custo de aquisição de ${noCost} posição(ões); Bens e Direitos usa o custo, não o valor de mercado.`);
  const gone = new Set(snapshots.filter((s) => s.day >= `${year - 1}-12-01` && s.day <= end).map((s) => `${s.sourceId}:${s.externalId}`).filter((id) => !known.has(id)));
  if (gone.size > 0) pending.push(`${gone.size} posição(ões) lida(s) antes não está(ão) mais na carteira: confira venda ou resgate.`);
  if (ended && debts.length > 0) pending.push('Os saldos das dívidas são os de hoje: confirme o saldo em 31/12 com o credor.');
  if (deductions.length > 0) pending.push('Confirme cada despesa dedutível e guarde o comprovante com CPF ou CNPJ de quem recebeu.');
  if (inYear.some((t) => t.amount > 0 && t.role === null && t.reversal === null && inCategory(t, 'Saúde'))) pending.push('Há créditos na categoria Saúde: se forem reembolsos, desconte das despesas médicas.');
  pending.push('Os limites de obrigatoriedade são os de ' + rules.mustFile.referenceOf + ', porque os deste ano podem não ter saído.');

  return { year, income: incomeRows, assets, debts, deductions, mustFile, pending };
}
