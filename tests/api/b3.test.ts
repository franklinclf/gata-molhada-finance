import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { eventsUrl, parseEvents, refreshEvents } from '../../src/api/b3.ts';
import { isinFits, readEvents, type CashEvent } from '../../src/api/market-cache.ts';
import { announcedPayouts, type MarketPayer, type Proceed } from '../../src/api/proceeds.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

const row = (over: Record<string, string>) => ({ isinCode: 'BRABCDACNOR0', label: 'DIVIDENDO', rate: '0,50000000000', lastDatePrior: '10/11/2026', paymentDate: '30/11/2026', ...over });

test('announced payouts are read from the answer, once each, with no date for the year 9999', () => {
  const text = JSON.stringify([{ cashDividends: [row({}), row({}), row({ label: 'JRS CAP PROPRIO', rate: '1.000,25', paymentDate: '31/12/9999' }), row({ rate: '' })] }]);
  assert.deepEqual(parseEvents(text), [
    { isin: 'BRABCDACNOR0', label: 'DIVIDENDO', rate: 0.5, lastDay: '2026-11-10', payDay: '2026-11-30' },
    { isin: 'BRABCDACNOR0', label: 'JRS CAP PROPRIO', rate: 1000.25, lastDay: '2026-11-10', payDay: null },
  ]);
  // The endpoint sometimes answers a JSON string holding the JSON.
  assert.equal(parseEvents(JSON.stringify(text))?.length, 2);
  assert.equal(parseEvents('{"error":true}'), null);
});

test('each ticker number takes its own paper', () => {
  assert.equal(isinFits('ABCD3', 'BRABCDACNOR0'), true);
  assert.equal(isinFits('ABCD4', 'BRABCDACNOR0'), false);
  assert.equal(isinFits('ABCD11', 'BRABCDCTF000'), true);
  // The subscription receipt of a fund is another paper.
  assert.equal(isinFits('ABCD11', 'BRABCDR18M18'), false);
  assert.equal(isinFits('ABCD34', 'BRABCDBDR004'), true);
});

const event = (over: Partial<CashEvent>): CashEvent => ({ isin: 'BRABCDACNOR0', label: 'DIVIDENDO', rate: 0.5, lastDay: '2026-11-10', payDay: '2026-12-20', ...over });
const payer = (events: CashEvent[], units = 100): MarketPayer => ({ divs: [], heldBefore: () => units, fund: false, events });
const credit = (day: string, amount: number, kind: Proceed['kind'] = 'other'): Proceed => ({ id: `${day}-${amount}`, day, amount, code: 'ABCD3', kind, institution: 'Banco', description: 'x' });

test('a payout is confirmed after its ex day, with the date and the kind B3 gives', () => {
  const both = payer([event({}), event({ label: 'JRS CAP PROPRIO', rate: 1 })]);
  assert.deepEqual(announcedPayouts(both, [], '2026-12-01').map((p) => [p.kind, p.amount, p.day, p.estimated]), [['jcp', 10000, '2026-12-20', false], ['dividend', 5000, '2026-12-20', false]]);
  // On the last day with the right, the asset can still be sold.
  assert.deepEqual(announcedPayouts(both, [], '2026-11-10'), []);
  assert.deepEqual(announcedPayouts(payer([event({})], 0), [], '2026-12-01'), []);
});

test('a credit settles one payout, JCP net of tax included, and a payment long past is not waited for', () => {
  const both = payer([event({}), event({ label: 'JRS CAP PROPRIO', rate: 1 })]);
  assert.deepEqual(announcedPayouts(both, [credit('2026-12-20', 8500)], '2026-12-21').map((p) => p.kind), ['dividend']);
  assert.deepEqual(announcedPayouts(both, [credit('2026-12-20', 5000, 'dividend'), credit('2026-12-20', 8500, 'jcp')], '2026-12-21'), []);
  assert.deepEqual(announcedPayouts(both, [], '2026-12-28'), []);
});

test('without a payment date yet the day is estimated', () => {
  assert.deepEqual(announcedPayouts(payer([event({ payDay: null })]), [], '2026-11-20').map((p) => [p.day, p.estimated]), [['2026-12-11', true]]);
});

test('refreshing asks once per issuer, by its four letters, and keeps what it had when a read fails', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, '2026-12-01T00:00:00Z');
  const pos = (externalId: string, code: string) => ({ externalId, externalItemId: 'item', institution: 'Corretora', type: 'EQUITY', subtype: 'STOCK', name: 'x', code, balance: 1000, amountOriginal: null, quantity: 1, purchaseDate: null, dueDate: null, referenceDate: '2026-12-01', status: 'ACTIVE', rateType: null, rate: null });
  store.replaceSourceInvestments('pluggy', ['item'], [pos('a', 'ABCD3'), pos('b', 'ABCD4')], '2026-12-01T00:00:00Z');
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    return JSON.stringify([{ cashDividends: [row({})] }]);
  };
  assert.equal(await refreshEvents(store, new Date('2026-12-01T00:00:00Z'), get), 1);
  assert.deepEqual(asked, [eventsUrl('ABCD')]);
  assert.equal(await refreshEvents(store, new Date('2026-12-02T00:00:00Z'), async () => { throw new Error('down'); }), 0);
  assert.equal(readEvents(store).ABCD!.cash.length, 1);
});
