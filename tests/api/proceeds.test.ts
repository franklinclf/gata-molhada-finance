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

test('the forecast repeats each held asset at its own rhythm, with the mean of its last three payments', () => {
  const held = new Map([['XPTO11', { name: 'Fundo X' }], ['ABCD3', { name: 'Acao A' }], ['EFGH4', { name: 'Acao E' }], ['IJKL3', { name: 'Acao I' }], ['YZAB3', { name: 'Acao Y' }], ['MNOP3', { name: 'Acao M' }], ['UVWX3', { name: 'Acao U' }]]);
  const proceeds = [
    // A fund paying every month on the 15th.
    ...[['2026-06', 10000], ['2026-07', 10100], ['2026-08', 9900], ['2026-09', 10000], ['2026-10', 10200], ['2026-11', 10000]].map(([m, v]) => paid('XPTO11', `${m}-15`, v as number)),
    // Every three months on the 20th: December's is still to come (today is the 7th).
    ...['2026-03', '2026-06', '2026-09'].map((m) => paid('ABCD3', `${m}-20`, 5000)),
    // Last paid in July: October was due and did not show, so the next one is January.
    ...['2026-01', '2026-04', '2026-07'].map((m) => paid('EFGH4', `${m}-05`, 4000)),
    // Paid on the 5th and today is the 7th: this December's payment is already late, so March is next.
    ...['2026-03', '2026-06', '2026-09'].map((m) => paid('IJKL3', `${m}-05`, 2000)),
    // Amounts far apart: the figure is not firm.
    ...[['2026-04', 1000], ['2026-07', 3000], ['2026-10', 1000]].map(([m, v]) => paid('YZAB3', `${m}-10`, v as number)),
    // Stopped long ago, not held, one payment only, and no ticker: nothing to project.
    paid('MNOP3', '2025-10-10', 3000), paid('MNOP3', '2025-11-10', 3000),
    ...['2026-09', '2026-10', '2026-11'].map((m) => paid('QRST3', `${m}-10`, 3000)),
    paid('UVWX3', '2026-11-10', 3000),
    paid(null, '2026-10-10', 700), paid(null, '2026-11-10', 700),
  ];
  const f = forecastProceeds(proceeds, held, '2026-12-07');
  assert.deepEqual(f.assets.map((a) => [a.code, a.next, a.every, a.each, a.steady]), [
    ['XPTO11', '2026-12-15', 1, 10067, true],
    ['ABCD3', '2026-12-20', 3, 5000, true],
    ['EFGH4', '2027-01-05', 3, 4000, true],
    ['YZAB3', '2027-01-10', 3, 1667, false],
    ['IJKL3', '2027-03-05', 3, 2000, true],
  ]);
  assert.equal(f.months.length, 12);
  assert.deepEqual([f.months[0], f.months.at(-1)], [{ month: '2026-12', amount: 10067 + 5000, manual: 0 }, { month: '2027-11', amount: 10067, manual: 0 }]);
  assert.equal(f.total, f.months.reduce((s, m) => s + m.amount, 0), 'the months add up to the total');
  assert.equal(f.assets.find((a) => a.code === 'XPTO11')!.total, 12 * 10067);
  assert.equal(f.assets.find((a) => a.code === 'ABCD3')!.total, 4 * 5000, 'December, March, June and September');
  // Nothing held, nothing to forecast.
  assert.deepEqual(forecastProceeds(proceeds, new Map(), '2026-12-07').assets, []);
});

test('the proventos view carries the forecast, empty when nothing was paid', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const view = proceedsView(store, NOW);
  assert.equal(view.forecast.months.length, 12);
  assert.equal(view.forecast.months[0]!.month, '2026-12');
  assert.deepEqual([view.forecast.total, view.forecast.assets.length], [0, 0]);
});

test('a real estate fund repeats its last payout every month, or a newer one typed by the owner', () => {
  const held = new Map([['XPTO11', { name: 'Fundo X', fund: true }], ['QRST11', { name: 'Fundo Q', fund: true }], ['ABCD3', { name: 'Acao A', fund: false }]]);
  const one = [paid('XPTO11', '2026-11-15', 900), paid('ABCD3', '2026-11-10', 500)];
  const f = forecastProceeds(one, held, '2026-12-07');
  assert.deepEqual(f.assets.map((a) => [a.code, a.next, a.every, a.each]), [['XPTO11', '2026-12-15', 1, 900]], 'one payout is enough for a fund, not for a share');
  assert.equal(f.total, 12 * 900);
  const typed = forecastProceeds(one, held, '2026-12-07', [{ code: 'XPTO11', day: '2026-12-18', amount: 1200 }, { code: 'QRST11', day: '2026-12-20', amount: 300 }]);
  assert.deepEqual(typed.assets.map((a) => [a.code, a.next, a.each]), [['XPTO11', '2027-01-18', 1200], ['QRST11', '2027-01-20', 300]]);
  assert.equal(typed.total, 12 * 1200 + 12 * 300);
});

test('a fund payout is for the quotas held when it came in, and the forecast follows the quotas held now', () => {
  const own = { name: 'Fundo X', fund: true, units: 4, unitsOn: () => 4 };
  const same = forecastProceeds([paid('XPTO11', '2026-11-15', 324)], new Map([['XPTO11', own]]), '2026-12-07');
  assert.deepEqual([same.assets[0]!.each, same.assets[0]!.units, same.assets[0]!.perUnit], [324, 4, 81], 'the total paid, not a price per quota');
  const bought = forecastProceeds([paid('XPTO11', '2026-11-15', 324)], new Map([['XPTO11', { ...own, units: 10 }]]), '2026-12-07');
  assert.equal(bought.assets[0]!.each, 810);
  assert.equal(bought.total, 12 * 810);
});

test('with the payouts per unit of the market: what passed its ex day is confirmed, and the rest repeats', () => {
  const divs: Array<[string, number]> = [['2026-10-16', 0.8], ['2026-11-16', 0.8], ['2026-12-16', 0.81]];
  const payer = { divs, units: 4, fund: true, heldBefore: () => 4 };
  // November landed 7 days after its ex day; December's right is fixed and the money is due on the 23rd.
  const waiting = forecastProceeds([paid('XPTO11', '2026-11-23', 320)], new Map([['XPTO11', { name: 'Fundo', fund: true }]]), '2026-12-20', [], new Map([['XPTO11', payer]]));
  const a = waiting.assets[0]!;
  assert.deepEqual([a.next, a.each, a.confirmed, a.units, a.from], ['2026-12-23', 324, true, 4, 'market']);
  assert.equal(waiting.total, 12 * 324, 'December and the eleven months after');
  // Once it lands, it is no longer expected.
  const landed = forecastProceeds([paid('XPTO11', '2026-11-23', 320), paid('XPTO11', '2026-12-23', 324)], new Map([['XPTO11', { name: 'Fundo', fund: true }]]), '2026-12-28', [], new Map([['XPTO11', payer]]));
  assert.deepEqual([landed.assets[0]!.next, landed.assets[0]!.confirmed], ['2027-01-23', undefined]);
  // A share repeats last year's payments a year on; a sold one projects nothing.
  const share = { divs: [['2026-03-10', 1], ['2026-09-10', 0.5]] as Array<[string, number]>, units: 10, fund: false, heldBefore: () => 0 };
  const s = forecastProceeds([], new Map([['ABCD3', { name: 'Acao' }]]), '2026-12-20', [], new Map([['ABCD3', share]]));
  assert.deepEqual([s.assets[0]!.next, s.assets[0]!.each, s.total], ['2027-04-09', 1000, 1500]);
  assert.deepEqual(forecastProceeds([], new Map(), '2026-12-20', [], new Map([['ABCD3', { ...share, units: 0 }]])).assets, []);
});

test('a payout is only confirmed with the units held before its ex day', () => {
  const divs: Array<[string, number]> = [['2026-12-16', 1]];
  const run = (held: number) => forecastProceeds([], new Map([['XPTO11', { name: 'Fundo', fund: true }]]), '2026-12-20', [], new Map([['XPTO11', { divs, units: 10, fund: true, heldBefore: () => held }]])).assets[0]!;
  assert.deepEqual([run(4).confirmed, run(4).units, run(4).each], [true, 4, 400], 'the units of then, not those of today');
  assert.deepEqual([run(0).confirmed, run(0).units, run(0).next > '2027-01'], [undefined, 10, true], 'bought after: only the estimate of the coming months');
});

test('proof of holding is the day the app read the portfolio, not the older date the source puts on the position', () => {
  const read = (day: string) => {
    const store = openSqliteStore(':memory:', MIGRATIONS);
    store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
    store.replaceSourceInvestments('pluggy', ['item'], [{ externalId: 'a', externalItemId: 'item', institution: 'Corretora', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', name: 'Fundo', code: 'XPTO11', balance: 40_000, amountOriginal: null, quantity: 4, purchaseDate: null, dueDate: null, referenceDate: '2026-11-01', status: 'ACTIVE', rateType: null, rate: null }], T);
    store.savePositionSnapshot(day);
    store.setSetting('market_history', JSON.stringify({ XPTO11: { at: NOW.toISOString(), closes: [['2026-12-01', 10000]], divs: [['2026-12-02', 1]], splits: [] } }), T);
    return proceedsView(store, NOW).forecast.assets[0]!;
  };
  assert.equal(read('2026-12-01').confirmed, true, 'read before the ex day');
  assert.equal(read('2026-12-05').confirmed, undefined, 'read after it, whatever date the source gives');
});
