import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { forecastProceeds, proceedOf, proceedsView, type Proceed } from '../../src/api/proceeds.ts';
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

const paid = (code: string | null, day: string, amount: number): Proceed => ({ id: `${code}-${day}`, day, amount, code, kind: 'dividend', institution: '', description: '' });

test('only a payout whose ex day passed with the asset held is confirmed, and it goes away once it lands', () => {
  const names = new Map([['XPTO11', { name: 'Fundo' }]]);
  const divs: Array<[string, number]> = [['2026-11-16', 0.8], ['2026-12-16', 0.81]];
  const market = (held: number) => new Map([['XPTO11', { divs, fund: true, heldBefore: (ex: string) => (ex > '2026-12-01' ? held : 0) }]]);
  // November landed 7 days after its ex day; December's right is fixed and the money is due on the 23rd.
  const waiting = forecastProceeds([paid('XPTO11', '2026-11-23', 320)], names, '2026-12-20', [], market(4));
  assert.deepEqual(waiting.confirmed.map((c) => [c.day, c.amount, c.units, c.perUnit, c.typed]), [['2026-12-23', 324, 4, 81, null]]);
  assert.deepEqual([waiting.months, waiting.total], [[{ month: '2026-12', amount: 324, manual: 0 }], 324], 'nothing is estimated for the months after');
  assert.deepEqual(forecastProceeds([paid('XPTO11', '2026-11-23', 320), paid('XPTO11', '2026-12-23', 324)], names, '2026-12-28', [], market(4)).confirmed, []);
  assert.deepEqual(forecastProceeds([], names, '2026-12-20', [], market(0)).confirmed, [], 'bought after the ex day');
});

test('a typed payout equal to a confirmed one counts once; a different one stays beside it, and a late one counts now', () => {
  const market = new Map([['XPTO11', { divs: [['2026-12-16', 0.81]] as Array<[string, number]>, fund: true, heldBefore: () => 4 }]]);
  const typed = (id: string, day: string, amount: number) => ({ id, code: 'XPTO11', day, amount });
  const same = forecastProceeds([], new Map(), '2026-12-20', [typed('m1', '2026-12-24', 324)], market);
  assert.deepEqual([same.confirmed[0]!.typed?.id, same.total, same.months[0]!.manual], ['m1', 324, 0]);
  const other = forecastProceeds([], new Map(), '2026-12-20', [typed('m2', '2026-12-28', 300), typed('m3', '2026-11-05', 100), typed('m4', '2027-01-20', 50)], market);
  assert.equal(other.confirmed[0]!.typed, null);
  assert.deepEqual(other.months, [{ month: '2026-12', amount: 724, manual: 400 }, { month: '2027-01', amount: 50, manual: 50 }]);
  // The same day with another amount is one payment, with the owner's figure.
  const sameDay = forecastProceeds([], new Map(), '2026-12-20', [typed('m5', '2026-12-24', 300)], market);
  assert.deepEqual([sameDay.confirmed.map((c) => [c.amount, c.computed]), sameDay.total], [[[300, 324]], 300]);
});

test('the proventos view has nothing to come when nothing was paid or typed', () => {
  const view = proceedsView(openSqliteStore(':memory:', MIGRATIONS), NOW);
  assert.deepEqual([view.forecast.months, view.forecast.total, view.forecast.confirmed], [[], 0, []]);
});

test('proof of holding is the day the app read the portfolio, not the older date the source puts on the position', () => {
  const read = (day: string) => {
    const store = openSqliteStore(':memory:', MIGRATIONS);
    store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
    store.replaceSourceInvestments('pluggy', ['item'], [{ externalId: 'a', externalItemId: 'item', institution: 'Corretora', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', name: 'Fundo', code: 'XPTO11', balance: 40_000, amountOriginal: null, quantity: 4, purchaseDate: null, dueDate: null, referenceDate: '2026-11-01', status: 'ACTIVE', rateType: null, rate: null }], T);
    store.savePositionSnapshot(day);
    store.setSetting('market_history', JSON.stringify({ XPTO11: { at: NOW.toISOString(), closes: [['2026-12-01', 10000]], divs: [['2026-12-02', 1]], splits: [] } }), T);
    return proceedsView(store, NOW).forecast.confirmed;
  };
  assert.equal(read('2026-12-01').length, 1, 'read before the ex day');
  assert.equal(read('2026-12-05').length, 0, 'read after it, whatever date the source gives');
});
