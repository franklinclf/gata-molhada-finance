import { setInvestmentTerms } from '../../src/api/mutations.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { apiRoute } from '../../src/api/routes.ts';
import { monthRange } from '../../src/api/views.ts';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { saveBrokerTrades } from '../../src/api/broker-trades.ts';
import type { SourceInvestment } from '../../src/core/types.ts';
import { PAYSLIPS_KEY } from '../../src/api/payslips.ts';
import { saveTaxInputs } from '../../src/api/tax-calculator.ts';
import { addTrade, saveOpening } from '../../src/api/tax-trades.ts';
import { createGoal } from '../../src/api/goals.ts';
import { addAsset } from '../../src/api/networth.ts';
import { setBudget } from '../../src/api/budgets.ts';
import { createRule } from '../../src/api/rules.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import type { Store } from '../../src/store/store.ts';
import { addDays, addMonthsToDay } from '../../src/api/cycles.ts';
import { localDay } from '../../src/core/time.ts';
import { saveIncome } from '../../src/api/income.ts';
import { savePlan } from '../../src/api/allocation.ts';
import { addManual } from '../../src/api/manual-investments.ts';
import { addManualProceed } from '../../src/api/manual-proceeds.ts';

/**
 * Invented but realistic data, so the screens can be looked at without the real database or a running server.
 * Deterministic: the same call gives the same data. Nothing here comes from a real account.
 */
const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(list: T[]): T => list[Math.floor(rand() * list.length)]!;

const SHOPS: Array<[string, string, number, number]> = [
  ['EXTRA HIPER-1365', 'Groceries', 4000, 26000],
  ['PAO DE ACUCAR 0452', 'Groceries', 3000, 18000],
  ['Uber UBER *TRIP HELP.U SA', 'Taxi and ride-hailing', 900, 3500],
  ['DL*UberRides', 'Taxi and ride-hailing', 700, 2800],
  ['IFD*PIZZARIA DO ZE', 'Food delivery', 3500, 9000],
  ['RAPPI*Rappi Brasil Int Sa', 'Food delivery', 2200, 7000],
  ['DROGASIL 1203', 'Pharmacy', 1500, 14000],
  ['AMAZON BR SA', 'Shopping', 2500, 19000],
  ['SHOPEE *MillsUtensilio', 'Shopping', 1500, 9000],
  ['RESTAURANTE SABOR CASEIRO', 'Eating out', 4500, 12000],
  ['POSTO SHELL AV BRASIL', 'Compras', 9000, 20000],
  ['SMART FIT ACADEMIA', 'Gyms and fitness centers', 11990, 11990],
];

export interface Fixtures {
  now: string;
  responses: Record<string, unknown>;
  /** A due month (YYYY-MM) of a closed bill, for photographing a past cycle. */
  pastCycle: string | null;
  /** The conversation the analyst screen opens. */
  chatId: number | null;
}

/**
 * `default` is a typical month. `empty` is a new install with nothing connected. `dense` adds more cards and accounts,
 * long names and large values, to find text that overflows and lists that get cut.
 */
export type FixtureVariant = 'default' | 'empty' | 'dense';

export function buildFixtures(now = new Date(), variant: FixtureVariant = 'default'): Fixtures {
  if (variant === 'empty') return emptyFixtures(now);
  seed = 7;
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const at = now.toISOString();
  const today = localDay(at);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, at);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, at);

  const base = (over: Partial<CanonicalAccount>): CanonicalAccount => ({
    id: 'x', institution: 'Banco Alfa', kind: 'checking', name: 'Conta', last4: null, balance: 0, balanceSourceId: 'pluggy', balanceAsOf: new Date(now.getTime() - 40 * 60_000).toISOString(),
    creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [], ...over,
  });
  const dense = variant === 'dense';
  const accounts: CanonicalAccount[] = [
    base({ id: 'chk1', institution: 'Banco Alfa', name: 'Conta corrente', balance: 421035 }),
    base({ id: 'sav1', institution: 'Banco Beta', kind: 'savings', name: 'Poupança', balance: 250000, balanceAsOf: new Date(now.getTime() - 26 * 3_600_000).toISOString() }),
    base({ id: 'chk2', institution: 'Banco Beta', name: 'Conta corrente', balance: 189000 }),
    base({ id: 'wallet', institution: 'Carteira Pay', name: 'Conta digital', balance: 33210 }),
    base({ id: 'cardA', institution: 'Banco Alfa', kind: 'credit_card', name: 'Gold', last4: '1111', balance: 336581, creditLimit: 1840000, availableLimit: 1503419, limitGroupId: 'lgA', refs: [{ sourceId: 'pluggy', externalId: 'ext-cardA', role: 'member' }] }),
    base({ id: 'cardA2', institution: 'Banco Alfa', kind: 'credit_card', name: 'Platinum', last4: '2222', balance: 336581, creditLimit: 1840000, availableLimit: 1503419, limitGroupId: 'lgA', refs: [{ sourceId: 'pluggy', externalId: 'ext-cardA2', role: 'member' }] }),
    base({ id: 'cardB', institution: 'Banco Beta', kind: 'credit_card', name: 'Click', last4: '0101', balance: 28090, creditLimit: 518500, availableLimit: 490410, refs: [{ sourceId: 'pluggy', externalId: 'ext-cardB', role: 'member' }] }),
    base({ id: 'cardC', institution: 'Carteira Pay', kind: 'credit_card', name: 'Roxo', last4: '0202', balance: 120535, creditLimit: 840000, availableLimit: 719465, refs: [{ sourceId: 'pluggy', externalId: 'ext-cardC', role: 'member' }] }),
    ...(dense
      ? [
          base({ id: 'chk3', institution: 'Cooperativa de Crédito Regional do Vale do Rio Grande', name: 'Conta corrente conjunta com nome bem comprido', balance: 123456789 }),
          base({ id: 'inv1', institution: 'Corretora Gama Investimentos', kind: 'savings', name: 'Renda fixa com liquidez diária', balance: 98765432 }),
          base({ id: 'cardD', institution: 'Cooperativa de Crédito Regional do Vale do Rio Grande', kind: 'credit_card', name: 'Black Infinite Pontos Mais', last4: '9001', balance: 4567890, creditLimit: 9000000, availableLimit: 4432110, dueDate: null, refs: [{ sourceId: 'pluggy', externalId: 'ext-cardD', role: 'member' }] }),
          base({ id: 'cardE', institution: 'Banco Delta', kind: 'credit_card', name: 'Virtual', last4: '3003', balance: 0, creditLimit: 150000, availableLimit: 150000, refs: [{ sourceId: 'pluggy', externalId: 'ext-cardE', role: 'member' }] }),
        ]
      : []),
  ];
  store.replaceCanonicalAccounts(accounts, [{ id: 'lgA', institution: 'Banco Alfa', creditLimit: 1840000, memberIds: ['cardA', 'cardA2'] }], at);

  const list: CanonicalTransaction[] = [];
  let n = 0;
  const cardIds = new Set(accounts.filter((a) => a.kind === 'credit_card').map((a) => a.id));
  const add = (accountId: string, day: string, amount: number, description: string, category: string | null, extra: Partial<CanonicalTransaction> = {}) => {
    // A bank account has nothing dated after today; only a card can hold a future installment.
    if (!cardIds.has(accountId) && day > today) return;
    list.push({ id: `t${++n}`, accountId, occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: description, status: 'posted', installment: null, category, state: 'confirmed', sourceIds: ['pluggy', 'pluggy'], excluded: false, ...extra });
  };

  const cards = dense ? ['cardA', 'cardA2', 'cardB', 'cardC', 'cardD'] : ['cardA', 'cardA2', 'cardB', 'cardC'];
  for (let back = 0; back < 180; back++) {
    const day = addDays(today, -back);
    if (rand() < 0.8) {
      const [text, label, min, max] = pick(SHOPS);
      add(pick(cards), day, -Math.round(min + rand() * (max - min)), text, label);
    }
    if (rand() < 0.25) add('chk1', day, -Math.round(1500 + rand() * 9000), pick(['PIX ENVIADO JOAO PEREIRA', 'Transferência enviada|Maria Souza']), 'Transfers');
    if (dense && rand() < 0.6) add('cardD', day, -Math.round(20000 + rand() * 400000), pick(['MERCADOLIVRE*VENDEDOR COM UM NOME MUITO GRANDE LTDA', 'PAG*RESTAURANTE E CHOPERIA DO CENTRO HISTORICO', 'COMPANHIA AEREA INTERNACIONAL PASSAGENS']), pick(['Shopping', 'Eating out', 'Travel']));
  }
  for (let m = 0; m < 6; m++) {
    const first = addMonthsToDay(`${today.slice(0, 7)}-05`, -m);
    add('chk1', first, 650000, 'SALARIO EMPRESA XYZ S.A.', 'Salary');
    add('chk1', addDays(first, 4), -150000, 'ALUGUEL APT 302 PIX', 'Aluguel do mês');
    add('chk1', addDays(first, 6), -21050, 'ENEL DISTRIBUICAO', 'Housing');
    add('chk1', addDays(first, 8), -50000, 'Transferência mesma titularidade', 'Same person transfer');
    add('chk2', addDays(first, 8), 50000, 'Transferência mesma titularidade', 'Same person transfer');
    add('chk1', addDays(first, 10), -28570, 'Aplicação APL APLIC AUT MAIS', 'Automatic investment');
    add('chk1', addDays(first, 12), 3100 + m * 40, 'Entrada COR RENDIMENTO XPTO11', 'Proceeds interests and dividends');
    if (m % 3 === 0) add('chk1', addDays(first, 13), 4800, 'Entrada COR DIVIDENDOS ABCD3', 'Proceeds interests and dividends');
    if (m % 3 === 1) add('chk1', addDays(first, 13), 1700, 'Entrada COR JSCP ABCD3', 'Proceeds interests and dividends');
    for (const card of cards) {
      add(card, addDays(first, 3), -3990, 'NETFLIX.COM', 'Video streaming');
      add(card === 'cardA2' ? 'cardA' : card, addDays(first, 2), -2390, 'EBN*SPOTIFY CU', 'Music streaming');
    }
  }
  for (let k = 0; k < 4; k++) add('cardA', addDays(today, -35 * k - 3), -28305, 'EXTRAFARMA C*pagu', 'Pharmacy', { installment: { number: 3 - k >= 1 ? 3 - k : 1, total: 3 } });
  for (let k = 0; k < 3; k++) add('cardC', addDays(today, -31 * k - 5), -16982, 'Shopping do Nu', 'Shopping', { installment: { number: 9 - k, total: 10 } });
  add('chk1', addDays(today, -12), -35000, 'CLINICA EXEMPLO', 'Healthcare');
  add('chk1', addDays(today, -9), 12000, 'REEMBOLSO PLANO EXEMPLO', 'Healthcare');
  add('cardC', addDays(today, -3), -99900, 'Jim.Com* Instituto Au 5/6', 'Healthcare', { installment: { number: 5, total: 6 } });
  add('chk1', addDays(today, -2), -9000, 'PIX ENVIADO', 'Transfers', { sourceIds: ['pluggy'], state: 'single_source' });
  add('chk1', addDays(today, -1), -9000, 'Transferência enviada pelo Pix', 'Transfers', { sourceIds: ['pluggy'], state: 'single_source' });
  // For Impostos: a school fee to confirm, a payer the statement does not name and a payment to the Receita that may be carnê-leão.
  add('chk1', addDays(today, -26), -82000, 'ESCOLA EXEMPLO MENSALIDADE', 'Education');
  add('chk1', addDays(today, -21), 43700, 'PIX RECEBIDO CLIENTE EXEMPLO', 'Transfers');
  add('chk1', addDays(today, -44), -18000, 'PAGAMENTO RECEITA FEDERAL', 'Taxes');
  add('cardB', addDays(today, -14), -7200, 'LOJA SEM ROTULO', null, { status: 'pending', sourceIds: ['pluggy'], state: 'stale_pending', excluded: true });
  // A sale with its taxes and the net parked by the bank, the two sides of a transfer, and an exchange fee: the list folds them.
  const paper = 'CDB BANCO EXEMPLO S.A. - Venc: 2028-01-01 EXEMPLO01';
  add('chk2', addDays(today, -1), 50200, `VENDA - ${paper}`, 'Same person transfer');
  add('chk2', addDays(today, -1), -80, `IOF - ${paper}`, 'Same person transfer');
  add('chk2', addDays(today, -1), -20, `IRRF - ${paper}`, 'Same person transfer');
  add('chk2', addDays(today, -1), -50100, 'CONTA REMUNERADA - APLICAÇÃO AUTOMÁTICA', 'Investments');
  add('chk2', addDays(today, -1), -3, 'LIQ BOLSA - VISTA TX EMOL B3', 'Services');
  add('chk1', addDays(today, -1), -120000, 'Transferência mesma titularidade', 'Same person transfer');
  add('chk2', addDays(today, -1), 120000, 'Transferência mesma titularidade', 'Same person transfer');
  // Bills: six per card, closing on the 8th and due on the 15th. Each bill already due was paid in full on the due day,
  // as a credit on the card and a debit on the checking account, the way Meu Pluggy reports both legs.
  const bills: Array<{ externalId: string; accountExternalId: string; dueDate: string; closingDate: string; total: number; minimumPayment: null }> = [];
  for (const [i, card] of cards.entries()) {
    for (let m = 6; m >= 0; m--) {
      const due = addMonthsToDay(`${today.slice(0, 7)}-15`, -m + (today.slice(8) > '15' ? 1 : 0));
      const total = Math.round(60000 + rand() * 140000);
      // A bank publishes a bill only after it closes.
      if (addDays(due, -7) <= today) bills.push({ externalId: `bill-${i}-${m}`, accountExternalId: `ext-${card}`, dueDate: due, closingDate: addDays(due, -7), total, minimumPayment: null });
    }
  }
  for (const bill of bills) {
    if (bill.dueDate > today) continue;
    const card = bill.accountExternalId.replace('ext-', '');
    add(card, bill.dueDate, bill.total, 'Pagamento recebido', 'Credit card payment');
    add('chk1', bill.dueDate, -bill.total, 'PAGAMENTO FATURA CARTAO', 'Credit card payment');
  }
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, at);
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), at);

  store.upsertSourceBills('pluggy', bills, at);

  for (const [institution, minutes] of [['Banco Alfa', 40], ['Banco Beta', 1500], ['Carteira Pay', 95]] as const) {
    store.upsertFreshness({ sourceId: 'pluggy', institution, lastUpdatedAt: new Date(now.getTime() - (minutes + 25) * 60_000).toISOString(), observedAt: at });
  }
  store.syncFindings(
    [{ id: 'fd1', kind: 'possible_match', severity: 'info', accountId: 'chk1', transactionId: list[list.length - 3]!.id, summary: 'Banco Alfa / Conta corrente: R$ 90,00 "PIX ENVIADO" in pierre on 2026-10-26 may be the same as "Transferência enviada pelo Pix" in pluggy on 2026-10-27', details: { otherTransactionId: list[list.length - 2]!.id, sources: ['pluggy', 'pluggy'] } }],
    at,
  );
  store.addCustomCategory('Viagem 2027', at);
  const thisMonth = now.toISOString().slice(0, 7);
  setBudget(store, { scope: 'category', name: 'Supermercado', month: thisMonth, amount: 120000, recurring: true }, now);
  setBudget(store, { scope: 'category', name: 'Compras online', month: thisMonth, amount: 30000, recurring: true }, now);
  setBudget(store, { scope: 'group', name: 'Lazer', month: thisMonth, amount: 40000, recurring: true }, now);
  const position = (externalId: string, name: string, type: string, subtype: string, balance: number, amountOriginal: number | null, over: Record<string, string | number | null> = {}) => ({
    externalId, externalItemId: 'item-demo', institution: 'Corretora Exemplo', type, subtype, name, code: null, balance, amountOriginal, quantity: 1,
    purchaseDate: addDays(today, -120), dueDate: null, referenceDate: today, status: 'ACTIVE', rateType: null, rate: null, ...over,
  });
  // Three months of weekly readings with the portfolio growing, so the Carteira chart has a history to draw.
  const book = (factor: number) => [
    position('p1', 'Tesouro Selic 2029', 'FIXED_INCOME', 'TREASURY', Math.round(1052000 * factor), 1000000, { dueDate: addDays(today, 800) }),
    position('p2', 'Tesouro IPCA+ 2035', 'FIXED_INCOME', 'TREASURY', Math.round(908000 * factor), 960000, { dueDate: addDays(today, 3000) }),
    position('p3', 'CDB Banco Exemplo 2027', 'FIXED_INCOME', 'CDB', Math.round(500000 * factor), 480000, { dueDate: addDays(today, 330) }),
    position('p4', 'FII Exemplo XPTO11', 'EQUITY', 'REAL_ESTATE_FUND', Math.round(387000 * factor), null, { code: 'XPTO11', quantity: 50 }),
    position('p5', 'Ação Exemplo ABCD3', 'EQUITY', 'STOCK', Math.round(214000 * factor), null, { code: 'ABCD3', quantity: 100 }),
  ];
  for (let back = 98; back >= 7; back -= 7) {
    store.replaceSourceInvestments('pluggy', ['item-demo'], book(0.8 + 0.19 * ((98 - back) / 98)).map((x) => ({ ...x, referenceDate: addDays(today, -back) })), at);
    store.savePositionSnapshot(addDays(today, -back));
  }
  // A reading from the day before, so the positions table has a change in price to show.
  store.replaceSourceInvestments('pluggy', ['item-demo'], [
    position('p4', 'FII Exemplo XPTO11', 'EQUITY', 'REAL_ESTATE_FUND', 390500, null, { code: 'XPTO11', quantity: 50, referenceDate: addDays(today, -1) }),
    position('p5', 'Ação Exemplo ABCD3', 'EQUITY', 'STOCK', 210500, null, { code: 'ABCD3', quantity: 100, referenceDate: addDays(today, -1) }),
    ...book(0.995).slice(0, 3).map((x) => ({ ...x, referenceDate: addDays(today, -1) })),
  ], at);
  store.savePositionSnapshot(addDays(today, -1));
  store.replaceSourceInvestments('pluggy', ['item-demo'], [
    position('p1', 'Tesouro Selic 2029', 'FIXED_INCOME', 'TREASURY', 1052000, 1000000, { dueDate: addDays(today, 800) }),
    position('p2', 'Tesouro IPCA+ 2035', 'FIXED_INCOME', 'TREASURY', 908000, 960000, { dueDate: addDays(today, 3000) }),
    position('p3', 'CDB Banco Exemplo 2027', 'FIXED_INCOME', 'CDB', 500000, 480000, { dueDate: addDays(today, 330) }),
    position('p4', 'FII Exemplo XPTO11', 'EQUITY', 'REAL_ESTATE_FUND', 387000, null, { code: 'XPTO11', quantity: 50 }),
    position('p5', 'Ação Exemplo ABCD3', 'EQUITY', 'STOCK', 214000, null, { code: 'ABCD3', quantity: 100 }),
    position('p6', 'Tesouro Prefixado 2027', 'FIXED_INCOME', 'TREASURY', 130000, 125000, { institution: 'Banco Exemplo', referenceDate: addDays(today, -90), dueDate: addDays(today, 250) }),
  ], at);
  // One title with a known final value and one with its rate, so Vencimentos shows both kinds of estimate.
  // A year of a steady CDI, which the estimates of indexed titles repeat.
  store.setSetting('fundamentals', JSON.stringify({ XPTO11: { at, pvp: 0.92, dy: 0.098, vacancy: 0.041, from: { pvp: 'fundamentus', dy: 'fundamentus' } }, ABCD3: { at, pvp: 1.35, dy: 0.052, pl: 7.8, from: { pvp: 'fundamentus' } } }), at);
  store.setSetting('market_sources', JSON.stringify({ yahoo: { okAt: at, fails: 0 }, fundamentus: { okAt: at, fails: 0 }, 'b3-proventos': { failAt: at, error: 'HTTP 503', fails: 3 } }), at);
  store.setSetting('benchmarks_cache', JSON.stringify({ fetchedAt: at, cdi: Array.from({ length: 260 }, (_, i) => [addDays(today, i - 260), 0.04]), ibov: [], sp500: [] }), at);
  setInvestmentTerms(store, 'pluggy:p3', { finalValue: 561000 }, now);
  setInvestmentTerms(store, 'pluggy:p1', { kind: 'selic', rate: 0.1 }, now);
  // An invented division of the portfolio: classes with targets, and sectors and indexers inside them.
  savePlan(store, {
    classes: [
      { id: 'reserva1', name: 'Reserva de emergência', targetPct: 0, outside: true },
      { id: 'rendafx1', name: 'Renda Fixa', targetPct: 40, autoKind: 'Renda fixa', dimensions: [
        { id: 'indexa01', name: 'Indexador', auto: 'indexer', values: [{ id: 'ipca0001', name: 'IPCA+', targetPct: 40, aliases: [] }, { id: 'cdi00001', name: 'CDI (pós-fixado)', targetPct: 30, aliases: ['CDI', 'Selic'] }, { id: 'pref0001', name: 'Prefixado', targetPct: 30, aliases: [] }] },
      ] },
      { id: 'acoes001', name: 'Ações Brasil', targetPct: 25, autoKind: 'Ações', dimensions: [{ id: 'setor001', name: 'Setor', values: [{ id: 'bancos01', name: 'Bancos', targetPct: 50, aliases: [] }, { id: 'energia1', name: 'Energia', targetPct: 50, aliases: [] }] }] },
      { id: 'intern01', name: 'Internacional', targetPct: 25, minWealth: 10_000_000, autoKind: 'BDRs' },
      { id: 'fiis0001', name: 'Fundos Imobiliários', targetPct: 5, autoKind: 'Fundos imobiliários', dimensions: [{ id: 'segmen01', name: 'Segmento', values: [{ id: 'logist01', name: 'Logística', targetPct: 50, aliases: [] }, { id: 'shopp001', name: 'Shoppings', targetPct: 50, aliases: [] }] }] },
      { id: 'cripto01', name: 'Criptoativos', targetPct: 5, capPct: 5 },
    ],
    positions: { 'pluggy:p3': { classId: 'reserva1' } },
    assets: [
      { id: 'ativo001', classId: 'acoes001', code: 'ABCD3', status: 'recommended', weightPct: 60, values: { setor001: 'bancos01' } },
      { id: 'ativo002', classId: 'acoes001', code: 'EFGH3', status: 'recommended', weightPct: 40, values: { setor001: 'energia1' } },
      { id: 'ativo003', classId: 'fiis0001', code: 'XPTO11', status: 'avoid' },
    ],
  }, now);
  addAsset(store, { name: 'Tesouro Direto', kind: 'asset', value: 1850000, day: addDays(today, -40) }, now);
  // An invented contribution typed by hand, still waiting for the broker to show it.
  addManual(store, { kind: 'STOCK', code: 'EFGH3', quantity: 20, amount: 80000, day: today }, now);
  // Two proventos announced by hand: one next week, one whose day has passed.
  addManualProceed(store, { kind: 'fund', code: 'XPTO11', amount: 3300, day: addDays(today, 6) }, now);
  addManualProceed(store, { kind: 'jcp', code: 'ABCD3', amount: 1800, day: addDays(today, -3) }, now);
  addAsset(store, { name: 'Financiamento do carro', kind: 'liability', value: 2400000, day: addDays(today, -40) }, now);
  saveOpening(store, { losses: { swing: 40000 }, positions: [{ code: 'ABCD3', quantity: 2000, cost: 2400000 }] }, now);
  addTrade(store, { day: addDays(today, -70), code: 'ABCD3', asset: 'stock', side: 'sell', quantity: 1200, amount: 2640000 }, now);
  addTrade(store, { day: addDays(today, -40), code: 'XPTO11', asset: 'fii', side: 'buy', quantity: 50, amount: 500000 }, now);
  addTrade(store, { day: addDays(today, -8), code: 'XPTO11', asset: 'fii', side: 'sell', quantity: 20, amount: 230000 }, now);
  saveBrokerTrades(store, [{ code: 'EFGH3', subtype: 'STOCK', trades: [{ id: 'broker1', day: addDays(today, -15), side: 'BUY', quantity: 10, amount: 41000 }] } as SourceInvestment], now);
  saveTaxInputs(store, 2026, { education: [400000], monthlyRental: { '2026-10': 650000, '2026-11': 650000 } }, now);
  savePayslips(store, today, at);
  createGoal(store, { name: 'Reserva de emergência', target: 3000000, track: 'manual', saved: 1200000, targetDay: addDays(today, 240) }, now);
  createGoal(store, { name: 'Viagem de fim de ano', target: 800000, track: 'manual', saved: 150000, targetDay: addDays(today, 60) }, now);
  const chat = store.createChatConversation('O que mudou nos meus gastos?', at);
  store.addChatMessage({ conversationId: chat, role: 'user', content: 'O que mudou nos meus gastos em relação ao mês passado?', steps: null, model: null, costUsd: null, createdAt: at });
  store.addChatMessage({ conversationId: chat, role: 'assistant', content: 'Os gastos de outubro estão 12% acima de setembro. A maior alta foi em Restaurantes e bares (R$ 480 a mais), seguida de Supermercado (R$ 210 a mais). Moradia e assinaturas ficaram iguais.', steps: [{ tool: 'trend', args: { months: 3 }, summary: 'categorias: 14' }, { tool: 'spending', args: { by: 'category' }, summary: 'grupos: 12' }], model: 'anthropic/claude-sonnet-5.5', costUsd: 0.004, createdAt: at });
  createRule(store, { name: 'Uber', conditions: { match: 'all', items: [{ field: 'merchant', operator: 'equals', value: 'Uber' }] }, actions: { category: 'Transporte por aplicativo' } }, now);
  createRule(store, { name: 'Compras grandes no cartão', conditions: { match: 'all', items: [{ field: 'direction', operator: 'equals', value: 'out' }, { match: 'any', leaves: [{ field: 'description', operator: 'contains', value: 'amazon' }, { field: 'description', operator: 'contains', value: 'shopee' }] }, { field: 'amount', operator: 'lt', value: -10000 }] }, actions: { category: 'Compras online' } }, now);
  store.setCategoryRule('padaria bom pao', 'Supermercado', at);
  // Invented commitments: a bill that is coming, one that is late and an expected receipt.
  const checking = store.listCanonicalAccounts().find((a) => a.kind === 'checking')?.id ?? null;
  const ahead = (n: number) => addDays(today, n);
  for (const c of [
    { day: ahead(6), amount: 18900, direction: 'out' as const, description: 'Conta de luz', category: 'Moradia', accountId: checking, matchText: 'energia' },
    { day: ahead(12), amount: 12000, direction: 'out' as const, description: 'Boleto da escola', category: null, accountId: null, matchText: null },
    { day: ahead(-2), amount: 9990, direction: 'out' as const, description: 'Internet', category: null, accountId: checking, matchText: null },
    { day: ahead(9), amount: 45000, direction: 'in' as const, description: 'Restituição', category: null, accountId: null, matchText: null },
  ]) store.saveCommitment({ ...c, cancelled: false }, at);
  // Invented connections: two at Pluggy (one paused), two at AUVP (one that AUVP no longer lists) and one AUVP item with no name.
  const conn = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  store.upsertConnection({ sourceId: 'pluggy', itemId: conn(1), label: 'Banco Alfa', enabled: true }, at);
  store.upsertConnection({ sourceId: 'pluggy', itemId: conn(2), label: 'Banco Beta', enabled: false }, at);
  store.upsertConnection({ sourceId: 'pluggy', itemId: 'item-demo', label: 'Corretora Exemplo', enabled: true }, at);
  store.upsertConnection({ sourceId: 'auvp', itemId: conn(1), label: 'Banco Alfa', enabled: true }, at);
  store.upsertConnection({ sourceId: 'auvp', itemId: conn(3), label: 'Banco Antigo', enabled: true }, at);
  store.setSetting('auvp_items', JSON.stringify([{ itemId: conn(1), label: 'Banco Alfa', origin: 'configured', name: 'Banco Alfa S.A.' }, { itemId: conn(4), label: 'Nubank', origin: 'name', name: 'Nubank Investimentos' }]), at);
  for (const [key, category, status, confidence] of [
    ['loja sem rotulo', 'Casa e utilidades', 'suggested', 'medium'],
    ['clube do livro', 'Educação', 'suggested', 'medium'],
    ['ifd pizzaria do ze', 'Delivery de comida', 'applied', 'high'],
    ['amazon br sa', 'Compras online', 'applied', 'high'],
  ] as const) store.saveAiCategory({ matchKey: key, sample: key.toUpperCase(), category, confidence, status, model: 'm', taxonomy: 't', decidedAt: at });

  saveIncome(store, null, { name: 'Salário', amount: 650000, dayOfMonth: 5 }, now);
  if (dense) saveIncome(store, null, { name: 'Aluguel recebido do apartamento da praia', amount: 180000, dayOfMonth: 10 }, now);
  const detailId = list.find((t) => t.installment && t.accountId === 'cardA')!.id;
  const fixtures = screenResponses(store, now, { detailId, cardId: 'cardA' });
  Object.assign(fixtures.responses, auvpTagResponses(now));
  return fixtures;
}

/**
 * The screens with the owner's real data, from a copy of the database (one restored with `npm run restore:backup`).
 * The file is only read: the app works on a temporary copy that is deleted at the end. Login data is not read, so the
 * security tab shows invented devices. The photos this feeds hold real data and must never be committed.
 */
export function realFixtures(file: string, now = new Date()): Fixtures {
  const dir = mkdtempSync(join(tmpdir(), 'gmf-shots-'));
  const copy = join(dir, 'copy.sqlite');
  try {
    const source = new DatabaseSync(file, { readOnly: true });
    source.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
    source.close();
    const store = openSqliteStore(copy, MIGRATIONS);
    try {
      const get = (path: string, query = '') => apiRoute('GET', path, new URLSearchParams(query), store, now, '')?.body;
      const accounts = (get('/api/accounts') as { items: Array<{ id: string; kind: string; hidden: boolean }> }).items;
      const cardId = accounts.find((a) => a.kind === 'credit_card' && !a.hidden)?.id ?? null;
      const recent = (get('/api/transactions', 'limit=200') as { items: Array<{ id: string; accountId: string; installment: unknown }> }).items;
      const detailId = (recent.find((t) => t.installment && t.accountId === cardId) ?? recent[0])?.id ?? null;
      return screenResponses(store, now, { detailId, cardId });
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What each screen asks the API for, read from `store`, plus the answers that need no data (login, version, reset). */
/** The first day of the month eleven months before `today` (YYYY-MM-DD): where the 12-month charts start. */
function yearStart(today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const index = y * 12 + (m - 1) - 11;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

function screenResponses(store: Store, now: Date, pick: { detailId: string | null; cardId: string | null }): Fixtures {
  const at = now.toISOString();
  const today = localDay(at);
  const call = (path: string, query = '') => apiRoute('GET', path, new URLSearchParams(query), store, now, '')?.body;
  const cardsView = call('/api/cards') as { cycles: string[] };
  const pastCycle = cardsView.cycles[1] ?? null;
  // The Faturas widget and the Cartões page open on the current cycle, a due month: its answer is saved too, or the photo shows the open one.
  const billsView = call('/api/cards/bills') as { bars: Array<{ key: string; current: boolean }> };
  const currentCycle = billsView.bars.find((b) => b.current)?.key ?? null;
  const range = monthRange(now);
  const before = previousMonth(range.from);
  const conversations = call('/api/chat/conversations') as { items: Array<{ id: number }> };
  const chatId = conversations.items[0]?.id ?? null;
  const responses: Record<string, unknown> = {
    '/api/auth/session': { authenticated: true, strength: 'password' },
    '/api/auth/methods': { password: true, passkeys: true },
    '/api/auth/security': { strength: 'password', passkeysAvailable: true, passkeys: [{ id: 'p1', name: 'Mac (Chrome)', createdAt: at, lastUsedAt: at, transports: ['internal'] }], devices: [{ id: 'd1', name: 'Mac (Chrome)', createdAt: at, lastUsedAt: at, expiresAt: addDays(today, 30), current: true }] },
    '/api/layout': call('/api/layout'),
    '/api/layout?device=desktop': call('/api/layout', 'device=desktop'),
    '/api/layout?device=mobile': call('/api/layout', 'device=mobile'),
    '/api/layout?device=desktop&page=dashboard': call('/api/layout', 'device=desktop&page=dashboard'),
    '/api/layout?device=desktop&page=investments': call('/api/layout', 'device=desktop&page=investments'),
    '/api/layout?device=mobile&page=dashboard': call('/api/layout', 'device=mobile&page=dashboard'),
    '/api/layout?device=mobile&page=investments': call('/api/layout', 'device=mobile&page=investments'),
    '/api/balances': call('/api/balances'),
    '/api/cards': cardsView,
    ...(pastCycle ? { [`/api/cards?cycle=${pastCycle}`]: call('/api/cards', `cycle=${pastCycle}`) } : {}),
    ...(currentCycle ? { [`/api/cards?cycle=${currentCycle}`]: call('/api/cards', `cycle=${currentCycle}`) } : {}),
    '/api/income': call('/api/income'),
    '/api/loans': call('/api/loans'),
    '/api/bill-imports': call('/api/bill-imports'),
    '/api/version': { version: 'dev', startedAt: at, canDeploy: true },
    '/api/reset': { available: true, running: false, mode: null, step: null, startedAt: null, finishedAt: null, result: null },
    '/api/rules/suggestions': call('/api/rules/suggestions'),
    '/api/budgets/suggestions': call('/api/budgets/suggestions'),
    '/api/cards/bills': billsView,
    '/api/cards/forecast': call('/api/cards/forecast'),
    '/api/installments': call('/api/installments'),
    '/api/cashflow': call('/api/cashflow', `from=${range.from}&to=${range.to}`),
    [`/api/cashflow?from=${before.from}&to=${before.to}`]: call('/api/cashflow', `from=${before.from}&to=${before.to}`),
    '/api/spending': call('/api/spending', `from=${range.from}&to=${range.to}`),
    // The 12-month bars of Gastos and Fluxo ask from the first day eleven months back; the mock matches them by `from`.
    [`/api/spending?from=${yearStart(today)}`]: call('/api/spending', `from=${yearStart(today)}&to=${today}&by=category`),
    [`/api/cashflow?from=${yearStart(today)}`]: call('/api/cashflow', `from=${yearStart(today)}&to=${today}`),
    '/api/transactions': call('/api/transactions', 'limit=50'),
    '/api/freshness': call('/api/freshness'),
    '/api/connections': call('/api/connections'),
    '/api/commitments': call('/api/commitments'),
    '/api/ai/settings': { keyConfigured: true, effective: { enabled: true, model: 'anthropic/claude-haiku-5.5', fallbackModel: 'openai/gpt-6-luna', matchModel: 'openai/gpt-6-luna', monthlyBudgetUsd: 2 }, saved: {} },
    '/api/bill-check': call('/api/bill-check'),
    '/api/rules': call('/api/rules'),
    '/api/budgets': call('/api/budgets'),
    '/api/networth': call('/api/networth'),
    '/api/investments': call('/api/investments'),
    '/api/proceeds': call('/api/proceeds'),
    '/api/market/status': call('/api/market/status'),
    '/api/investments/documents': { funds: [{ code: 'HGLG11', page: 'https://example.com/fundo', at, docs: [
      { id: 3, on: addDays(today, -3), ref: '11/2026', title: 'Relatório Gerencial', url: 'https://example.com/3' },
      { id: 2, on: addDays(today, -17), ref: '', title: 'Rendimentos e Amortizações', url: 'https://example.com/2' },
      { id: 1, on: addDays(today, -30), ref: '', title: 'Assembleia (AGE): Carta Consulta', url: 'https://example.com/1' },
    ] }, { code: 'MXRF11', page: 'https://example.com/outro', at: null, docs: [] }] },
    '/api/allocation': call('/api/allocation'),
    '/api/allocation/reports': { reports: [
      { id: 'rep2', importedAt: '2026-12-04T12:00:00Z', month: '2026-12', baseDay: '2026-12-03', profile: 'Moderado | Acumulação', wealth: 21000000, appliedAt: null, appliedSections: [], classes: 4, assets: 8 },
      { id: 'rep1', importedAt: '2026-11-04T12:00:00Z', month: '2026-11', baseDay: '2026-11-03', profile: 'Moderado | Acumulação', wealth: 20000000, appliedAt: '2026-11-04T12:05:00Z', appliedSections: ['classes', 'assets'], classes: 4, assets: 7 },
    ] },
    '/api/allocation/reports/timeline': { points: [
      { id: 'rep1', month: '2026-11', baseDay: '2026-11-03', wealth: 20000000, classes: [{ name: 'Renda Fixa', pct: 50, targetPct: 53.3 }, { name: 'Ações Brasil', pct: 30, targetPct: 26.7 }] },
      { id: 'rep2', month: '2026-12', baseDay: '2026-12-03', wealth: 21000000, classes: [{ name: 'Renda Fixa', pct: 52, targetPct: 53.3 }, { name: 'Ações Brasil', pct: 29, targetPct: 26.7 }] },
    ] },
    '/api/allocation/balance': call('/api/allocation/balance', 'amount=4000000&months=36&monthly=200000'),
    '/api/goals': call('/api/goals'),
    '/api/taxes': call('/api/taxes'),
    '/api/chat/status': { available: true },
    '/api/chat/conversations': conversations,
    ...(chatId !== null ? { [`/api/chat/conversations/${chatId}`]: call(`/api/chat/conversations/${chatId}`) } : {}),
    '/api/calendar': call('/api/calendar'),
    '/api/spending/compare': call('/api/spending/compare'),
    '/api/outlook': call('/api/outlook'),
    '/api/spending/trend': call('/api/spending/trend', 'months=6'),
    '/api/findings': call('/api/findings'),
    '/api/categories': call('/api/categories'),
    '/api/accounts': call('/api/accounts'),
    '/api/ai': call('/api/ai'),
    '/api/ai/decisions': call('/api/ai/decisions', 'status=applied'),
    ...(pick.cardId ? { '/api/cycles': call('/api/cycles', `accountId=${pick.cardId}`) } : {}),
    detail: pick.detailId ? call(`/api/transactions/${pick.detailId}`) : null,
    candidates: { items: [] },
  };
  return { now: at, responses, pastCycle, chatId };
}

/**
 * Invented payslips of an invented employer, paid on the 5th like the salary credits of the statement, so most of them find their
 * money. One month is left out, so the screen asks for it, and the 13th carries a rubric the app does not know.
 */
function savePayslips(store: Store, today: string, at: string): void {
  const row = (code: string, name: string, side: 'earning' | 'discount', amount: number) => ({ code, name, side, amount });
  const closing = [row('0010', 'Salário Base', 'earning', 980000), row('5500', 'IR Retido', 'discount', 150000), row('5560', 'INSS', 'discount', 90000), row('5594', 'Prev. Privada Básica - PGBL', 'discount', 60000), row('5811', 'Assist Médica', 'discount', 30000)];
  const thirteenth = [row('0508', '13º Salário', 'earning', 500000), row('5250', 'IR 13º Salário', 'discount', 60000), row('9960', 'INSS 13º Salário', 'discount', 40000), row('5999', 'Desconto Exemplo', 'discount', 2500)];
  const slip = (id: string, kind: 'mensal' | 'decimo', paidOn: string, rows: typeof closing) => {
    const sum = (side: string) => rows.filter((r) => r.side === side).reduce((s, r) => s + r.amount, 0);
    return { id, importedAt: at, employer: { name: 'Empresa Exemplo Ltda', cnpj: '11.222.333/0001-44' }, month: paidOn.slice(0, 7), paidOn, kind, dependents: 1, rows, earnings: sum('earning'), discounts: sum('discount'), net: sum('earning') - sum('discount') };
  };
  const fifth = (back: number) => addMonthsToDay(`${today.slice(0, 7)}-05`, -back);
  const slips = [...[5, 4, 3, 1].map((back) => slip(`demo-${back}`, 'mensal', fifth(back), closing)), slip('demo-13', 'decimo', `${fifth(1).slice(0, 7)}-18`, thirteenth)];
  store.setSetting(PAYSLIPS_KEY, JSON.stringify(slips), at);
}

/** The tags card in Ajustes > Dados: the saved state, and the plan a click on "Ver o que seria aplicado" shows. Invented. */
function auvpTagResponses(now: Date): Record<string, unknown> {
  const at = now.toISOString();
  const today = localDay(at);
  const state = { auto: true, remembered: 143, lastRun: { at, trigger: 'auto', created: [], tagged: 6, retagged: 1, failed: [], failedCount: 0, left: 0, leftReason: null, error: null } };
  const sample = [
    { description: 'Mercado Exemplo', day: addDays(today, -1), amount: -18750, from: null, to: 'Mercado' },
    { description: 'Padaria Exemplo', day: addDays(today, -2), amount: -2390, from: null, to: 'Padaria' },
    { description: 'Cinema Exemplo', day: addDays(today, -4), amount: -5600, from: 'Lazer', to: 'Cinema' },
    { description: 'Farmácia Exemplo', day: addDays(today, -6), amount: -8420, from: null, to: 'Saúde' },
  ];
  const plan = {
    window: { from: addDays(today, -90), to: addDays(today, 400) },
    perTag: [{ name: 'Mercado', count: 31 }, { name: 'Restaurantes', count: 12 }, { name: 'Saúde', count: 5 }, { name: 'Padaria', count: 3 }, { name: 'Cinema', count: 1 }],
    toCreate: ['Padaria'],
    tag: 51,
    retag: 1,
    skipped: { not_in_app: 0, excluded: 2, role: 14, no_category: 4, owner_tag: 9, already: 143 },
    sample,
  };
  return { '/api/auvp/tags?plan=0': { ...state, plan: null }, '/api/auvp/tags': { ...state, plan } };
}

/** The whole month before the one `from` opens: the cash flow widget asks for it to show the comparison block. */
function previousMonth(from: string): { from: string; to: string } {
  const [year, month] = from.split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) - 1;
  const start = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
  return { from: start, to: addDays(from, -1) };
}

/** A new install: logged in, nothing connected yet. Every list is empty. */
function emptyFixtures(now: Date): Fixtures {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const at = now.toISOString();
  const today = localDay(at);
  const range = monthRange(now);
  const before = previousMonth(range.from);
  const call = (path: string, query = '') => apiRoute('GET', path, new URLSearchParams(query), store, now, '')?.body;
  const paths = ['/api/layout', '/api/proceeds', '/api/balances', '/api/cards', '/api/cards/bills', '/api/cards/forecast', '/api/installments', '/api/freshness', '/api/connections', '/api/commitments', '/api/bill-check', '/api/rules', '/api/budgets', '/api/networth', '/api/investments', '/api/allocation', '/api/goals', '/api/chat/conversations', '/api/calendar', '/api/findings', '/api/categories', '/api/accounts', '/api/ai', '/api/income', '/api/loans', '/api/bill-imports', '/api/rules/suggestions', '/api/budgets/suggestions', '/api/market/status', '/api/investments/documents', '/api/taxes'];
  const responses: Record<string, unknown> = Object.fromEntries(paths.map((p) => [p, call(p)]));
  Object.assign(responses, {
    '/api/layout?device=desktop': call('/api/layout', 'device=desktop'),
    '/api/layout?device=mobile': call('/api/layout', 'device=mobile'),
    '/api/layout?device=desktop&page=dashboard': call('/api/layout', 'device=desktop&page=dashboard'),
    '/api/layout?device=desktop&page=investments': call('/api/layout', 'device=desktop&page=investments'),
    '/api/layout?device=mobile&page=dashboard': call('/api/layout', 'device=mobile&page=dashboard'),
    '/api/layout?device=mobile&page=investments': call('/api/layout', 'device=mobile&page=investments'),
    '/api/auth/session': { authenticated: true, strength: 'password' },
    '/api/auth/methods': { password: true, passkeys: false },
    '/api/auth/security': { strength: 'password', passkeysAvailable: false, passkeys: [], devices: [] },
    '/api/cashflow': call('/api/cashflow', `from=${range.from}&to=${range.to}`),
    [`/api/cashflow?from=${before.from}&to=${before.to}`]: call('/api/cashflow', `from=${before.from}&to=${before.to}`),
    '/api/spending': call('/api/spending', `from=${range.from}&to=${range.to}`),
    // The 12-month bars of Gastos and Fluxo ask from the first day eleven months back; the mock matches them by `from`.
    [`/api/spending?from=${yearStart(today)}`]: call('/api/spending', `from=${yearStart(today)}&to=${today}&by=category`),
    [`/api/cashflow?from=${yearStart(today)}`]: call('/api/cashflow', `from=${yearStart(today)}&to=${today}`),
    '/api/spending/trend': call('/api/spending/trend', 'months=6'),
    '/api/transactions': call('/api/transactions', 'limit=50'),
    '/api/ai/decisions': call('/api/ai/decisions', 'status=applied'),
    '/api/chat/status': { available: false },
    '/api/version': { version: 'dev', startedAt: at, canDeploy: false },
    '/api/reset': { available: false },
    detail: null,
    candidates: { items: [] },
  });
  return { now: at, responses, pastCycle: null, chatId: null };
}
