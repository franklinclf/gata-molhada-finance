import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { proceedOf, proceedsView } from '../../src/api/proceeds.ts';
import { investmentsView } from '../../src/api/investments.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-07T15:00:00Z');
const T = NOW.toISOString();

const account = (id: string, institution: string): CanonicalAccount => ({
  id, institution, kind: 'checking', name: id, last4: null, balance: 100000, balanceSourceId: 'pluggy', balanceAsOf: T, creditLimit: null,
  availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [],
});
const tx = (id: string, day: string, amount: number, description: string): CanonicalTransaction => ({
  id, accountId: 'conta', occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category: null, state: 'confirmed', sourceIds: ['pluggy'], excluded: false,
});

test('the text of a credit says whether it is a provento, of which kind and of which ticker', () => {
  assert.deepEqual(proceedOf('Entrada COR DIVIDENDOS ABCD3'), { kind: 'dividend', code: 'ABCD3' });
  assert.deepEqual(proceedOf('Entrada COR JSCP ABCD3'), { kind: 'jcp', code: 'ABCD3' });
  assert.deepEqual(proceedOf('JUROS SOBRE CAPITAL PROPRIO EFGH4'), { kind: 'jcp', code: 'EFGH4' });
  assert.deepEqual(proceedOf('Entrada COR RENDIMENTO XPTO11'), { kind: 'fund', code: 'XPTO11' });
  assert.deepEqual(proceedOf('PROVENTOS EM DINHEIRO'), { kind: 'other', code: null });
  // The interest on the money in an account has no asset behind it.
  assert.equal(proceedOf('Rendimentos REND PAGO APLIC AUT MAIS'), null);
  assert.equal(proceedOf('ValorRendimentoSaldoRemunerado'), null);
  assert.equal(proceedOf('CRÉDITO REMUNERAÇÃO'), null);
  assert.equal(proceedOf('Compra de ação ABCD3'), null);
});

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account('conta', 'Corretora Teste')], [], T);
  const list = [
    tx('d1', '2026-12-04', 1500, 'Entrada COR DIVIDENDOS ABCD3'),
    tx('d2', '2026-11-10', 700, 'Entrada COR JSCP ABCD3'),
    tx('f1', '2026-11-15', 900, 'Entrada COR RENDIMENTO XPTO11'),
    tx('old', '2025-10-01', 5000, 'Entrada COR DIVIDENDOS GONE3'),
    tx('cash', '2026-12-05', 1, 'Rendimentos REND PAGO APLIC AUT MAIS'),
    tx('buy', '2026-12-06', -30000, 'Compra de ação ABCD3'),
  ];
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  store.replaceSourceInvestments('pluggy', ['item'], [
    { externalId: 'a', externalItemId: 'item', institution: 'Corretora Teste', type: 'EQUITY', subtype: 'STOCK', name: 'Ação ABCD3', code: 'ABCD3', balance: 50000, amountOriginal: 40000, quantity: 10, purchaseDate: null, dueDate: null, referenceDate: '2026-12-07', status: 'ACTIVE', rateType: null, rate: null },
    { externalId: 'b', externalItemId: 'item', institution: 'Corretora Teste', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', name: 'Fundo XPTO11', code: 'XPTO11', balance: 20000, amountOriginal: 20000, quantity: 2, purchaseDate: null, dueDate: null, referenceDate: '2026-12-07', status: 'ACTIVE', rateType: null, rate: null },
  ], T);
  return store;
}

test('the proventos are listed, added up by month and by asset, with the yield over what is held', () => {
  const view = proceedsView(seeded(), NOW);
  assert.deepEqual(view.totals, { all: 1500 + 700 + 900 + 5000, last12: 1500 + 700 + 900, year: 1500 + 700 + 900 });
  assert.equal(view.entryCount, 4, 'the interest of the account is not a provento');
  assert.deepEqual(view.entries.map((e) => [e.day, e.code, e.kind, e.amount]), [
    ['2026-12-04', 'ABCD3', 'dividend', 1500], ['2026-11-15', 'XPTO11', 'fund', 900], ['2026-11-10', 'ABCD3', 'jcp', 700], ['2025-10-01', 'GONE3', 'dividend', 5000],
  ]);
  assert.deepEqual(view.months.filter((m) => m.amount > 0), [{ month: '2026-11', amount: 1600 }, { month: '2026-12', amount: 1500 }]);
  assert.equal(view.months.length, 12);
  const abcd = view.assets.find((a) => a.code === 'ABCD3')!;
  assert.deepEqual([abcd.last12, abcd.count, abcd.held, abcd.yieldPct], [2200, 2, true, (2200 / 50000) * 100]);
  const gone = view.assets.find((a) => a.code === 'GONE3')!;
  assert.deepEqual([gone.last12, gone.total, gone.held, gone.yieldPct], [0, 5000, false, null]);
  assert.deepEqual(view.assets.map((a) => a.code), ['ABCD3', 'XPTO11', 'GONE3'], 'the biggest of the last twelve months first');
});

test('a position carries what it paid, and the portfolio what the positions with a known cost paid', () => {
  const view = investmentsView(seeded(), NOW);
  const abcd = view.positions.find((p) => p.code === 'ABCD3')!;
  assert.deepEqual([abcd.income, abcd.income12m], [2200, 2200]);
  assert.deepEqual(view.withCost.income, 2200 + 900);
  assert.deepEqual(view.income, { all: 8100, last12: 3100, year: 3100 });
  assert.equal(view.months.reduce((s, m) => s + m.yield, 0), 1500 + 700 + 900 + 1, 'the monthly yield still holds every kind, including the interest of the account');
});

test('the proventos have a route', () => {
  const store = seeded();
  const reply = apiRoute('GET', '/api/proceeds', new URLSearchParams(), store, NOW);
  assert.equal(reply?.status, 200);
  assert.equal((reply?.body as { entryCount: number }).entryCount, 4);
  assert.equal(apiRoute('POST', '/api/proceeds', new URLSearchParams(), store, NOW)?.status, 405);
});
