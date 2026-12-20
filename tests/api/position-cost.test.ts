import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { investmentsView } from '../../src/api/investments.ts';
import { estimateCosts } from '../../src/api/position-cost.ts';
import { activeInvestments } from '../../src/api/investments.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import type { SourceInvestment } from '../../src/core/types.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const T = '2026-12-01T12:00:00Z';

const stock = (sourceId: string, code: string, quantity: number, price: number, referenceDate: string, over: Partial<SourceInvestment> = {}): SourceInvestment => ({
  externalId: `${sourceId}-${code}`, externalItemId: `${sourceId}-item`, institution: 'BTG', type: 'EQUITY', subtype: 'STOCK', name: code, code, balance: Math.round(quantity * price), amountOriginal: null, tradeCost: null,
  quantity, purchaseDate: null, dueDate: null, referenceDate, status: 'ACTIVE', rateType: null, rate: null, ...over,
});

/** A position read each day as the app would save it: the source's rows replaced, then the day's snapshot. */
function day(store: ReturnType<typeof openSqliteStore>, date: string, rows: SourceInvestment[]) {
  store.replaceSourceInvestments('auvp', ['auvp-item'], rows, `${date}T12:00:00Z`);
  store.savePositionSnapshot(date);
}

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.registerSource({ id: 'auvp', kind: 'test', capabilities: {} }, T);
  return store;
}

test('a position that appeared after the app began watching is costed at the price of the day it showed up, and later purchases and sales move it', () => {
  const store = seeded();
  day(store, '2026-12-01', [stock('auvp', 'OLDA3', 10, 10000, '2026-11-30')]);
  day(store, '2026-12-02', [stock('auvp', 'OLDA3', 10, 10000, '2026-12-01'), stock('auvp', 'NEWB3', 5, 2000, '2026-12-01')]);
  // NEWB3: 5 more at 22,00 on the 3rd, then 4 sold at 25,00 on the 4th.
  day(store, '2026-12-03', [stock('auvp', 'OLDA3', 10, 10000, '2026-12-02'), stock('auvp', 'NEWB3', 10, 2200, '2026-12-02')]);
  day(store, '2026-12-04', [stock('auvp', 'OLDA3', 10, 10000, '2026-12-03'), stock('auvp', 'NEWB3', 6, 2500, '2026-12-03')]);
  const estimates = estimateCosts(store, activeInvestments(store).visible);
  // 5 x 20,00 + 5 x 22,00 = 210,00 for 10 shares (21,00 each); selling 4 takes 84,00 off, leaving 126,00.
  assert.deepEqual([...estimates].map(([id, e]) => [id, e.cost, e.basis]), [['auvp:auvp-NEWB3', 12600, 'first-seen']]);
  // OLDA3 was already there on the first day: nobody knows what it cost, so no estimate.
  assert.equal(estimates.has('auvp:auvp-OLDA3'), false);
});

test('an exact cost from a source is the start, and what was bought since is added to it', () => {
  const store = seeded();
  // Meu Pluggy knows the broker's average price for 10 shares (cost 1.000,00); its feed then stays where it was.
  store.replaceSourceInvestments('pluggy', ['pluggy-item'], [stock('pluggy', 'PETR4', 10, 10000, '2026-12-01', { tradeCost: 100000 })], `2026-12-01T12:00:00Z`);
  day(store, '2026-12-01', [stock('auvp', 'PETR4', 10, 10000, '2026-12-01')]);
  day(store, '2026-12-02', [stock('auvp', 'PETR4', 10, 10000, '2026-12-01')]);
  assert.equal(estimateCosts(store, activeInvestments(store).visible).size, 0, 'nothing bought since: the exact figure is already used as it is');
  day(store, '2026-12-03', [stock('auvp', 'PETR4', 14, 11000, '2026-12-02')]);
  const view = investmentsView(store, new Date('2026-12-03T20:00:00Z'));
  const row = view.positions.find((p) => p.code === 'PETR4')!;
  assert.deepEqual([row.cost, row.costFrom], [100000 + 4 * 11000, 'estimate']);
});

test('the settlements in the bank account bring the closing prices to what was really spent', async () => {
  const store = seeded();
  store.replaceCanonicalAccounts([{ id: 'btg', institution: 'BTG', kind: 'checking', name: 'Conta', last4: null, balance: 0, balanceSourceId: 'auvp', balanceAsOf: T, creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [] }], [], T);
  const settlement = { id: 's1', accountId: 'btg', occurredAt: '2026-12-04T09:00:00Z', amount: -33000, description: 'LIQ BOLSA - VISTA BRUTO - PREGÃO: 03/12/2026 - EXEC.: 85', descriptionRaw: null, status: 'posted' as const, installment: null, category: null, state: 'confirmed' as const, sourceIds: ['auvp'], excluded: false };
  store.replaceCanonicalTransactions([settlement], [{ sourceId: 'auvp', externalId: 'e1', transactionId: 's1', matchPass: 0 }], T);
  day(store, '2026-12-01', [stock('auvp', 'OLDA3', 10, 10000, '2026-11-30')]);
  day(store, '2026-12-02', [stock('auvp', 'OLDA3', 10, 10000, '2026-12-01'), stock('auvp', 'NEWB3', 5, 2000, '2026-12-01')]);
  // 10 more of NEWB3 bought on the 3rd: at the closing price 22,00 that is 220,00, but the broker settled 330,00 for the session.
  day(store, '2026-12-03', [stock('auvp', 'OLDA3', 10, 10000, '2026-11-30'), stock('auvp', 'NEWB3', 15, 2200, '2026-12-03')]);
  // The session of the 3rd falls after the reference of the 2nd snapshot and up to that of the 3rd: 330,00 against 220,00 is outside the band, so prices stay.
  const plain = estimateCosts(store, activeInvestments(store).visible).get('auvp:auvp-NEWB3')!;
  assert.equal(plain.cost, 5 * 2000 + 10 * 2200);
  // With a settlement that is close (about 20% over), the purchase is scaled to it.
  store.replaceCanonicalTransactions([{ ...settlement, amount: -26400 }], [{ sourceId: 'auvp', externalId: 'e1', transactionId: 's1', matchPass: 0 }], T);
  const scaled = estimateCosts(store, activeInvestments(store).visible).get('auvp:auvp-NEWB3')!;
  assert.equal(scaled.cost, 5 * 2000 + 26400);
});
