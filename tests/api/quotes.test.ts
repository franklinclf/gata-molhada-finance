import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { investmentsView } from '../../src/api/investments.ts';
import { marketValueFor, repriceReadings } from '../../src/api/market-cache.ts';
import { addManual } from '../../src/api/manual-investments.ts';
import { parseHistory, parseProfile, parseQuote, QUOTES_KEY, readQuotes, refreshQuotes, tickersOf } from '../../src/api/quotes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const NOW = new Date('2026-12-29T15:00:00Z');
const answer = (price: number, currency = 'BRL') => JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: price, currency } }] } });

test('a price is read in cents, and only in reais', () => {
  assert.equal(parseQuote(answer(21.4))?.price, 2140);
  assert.equal(parseQuote(answer(10, 'USD')), null);
  assert.equal(parseQuote('{"chart":{"result":null}}'), null);
});

test('only tickers are asked, again after an hour, and a failure keeps the price before', async () => {
  const store = openSqliteStore(':memory:', fileURLToPath(new URL('../../migrations', import.meta.url)));
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, NOW.toISOString());
  const pos = (externalId: string, code: string | null) => ({ externalId, externalItemId: 'item', institution: 'Corretora', type: 'EQUITY', subtype: 'STOCK', name: 'x', code, balance: 1000, amountOriginal: null, quantity: 1, purchaseDate: null, dueDate: null, referenceDate: '2026-12-29', status: 'ACTIVE', rateType: null, rate: null });
  store.replaceSourceInvestments('pluggy', ['item'], [pos('a', 'test3'), pos('b', 'BRSTNCNTB666'), pos('c', null), pos('d', 'XPTO11')], NOW.toISOString());
  assert.deepEqual(tickersOf(store), ['TEST3', 'XPTO11']);
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    if (url.includes('XPTO11')) throw new Error('down');
    return answer(12.34);
  };
  assert.equal(await refreshQuotes(store, NOW, get), 1);
  assert.deepEqual(readQuotes(store)['TEST3'], { price: 1234, at: NOW.toISOString() });
  assert.equal(await refreshQuotes(store, new Date(NOW.getTime() + 60_000), get), 0);
  assert.equal(asked.length, 5, 'the one Yahoo fails is asked to B3, then both again; the fresh one is not');
  assert.equal(await refreshQuotes(store, new Date(NOW.getTime() + 3_700_000), async () => { throw new Error('down'); }), 0);
  assert.equal(readQuotes(store)['TEST3']!.price, 1234);
});

test('a traded position is worth its quantity at the quote, typed entries too, and the source value stands in when the quote is old or missing', () => {
  const store = openSqliteStore(':memory:', fileURLToPath(new URL('../../migrations', import.meta.url)));
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, NOW.toISOString());
  const pos = (externalId: string, code: string, subtype: string, referenceDate: string) => ({ externalId, externalItemId: 'item', institution: 'Corretora', type: 'EQUITY', subtype, name: code, code, balance: 1000, amountOriginal: null, quantity: 10, purchaseDate: null, dueDate: null, referenceDate, status: 'ACTIVE', rateType: null, rate: null });
  store.replaceSourceInvestments('pluggy', ['item'], [pos('a', 'TEST3', 'STOCK', '2026-12-29'), pos('b', 'OLDQ3', 'STOCK', '2026-12-29'), pos('c', 'NONE3', 'STOCK', '2026-12-29')], NOW.toISOString());
  store.setSetting(QUOTES_KEY, JSON.stringify({ TEST3: { price: 250, at: NOW.toISOString() }, OLDQ3: { price: 900, at: '2026-12-20T15:00:00Z' }, HAND3: { price: 500, at: NOW.toISOString() } }), NOW.toISOString());
  assert.ok(addManual(store, { kind: 'STOCK', code: 'HAND3', quantity: 4, amount: 1500, day: '2026-12-29' }, NOW).ok);
  assert.ok(tickersOf(store).includes('HAND3'));
  const rows = investmentsView(store, NOW).positions;
  const by = (code: string) => rows.find((r) => r.code === code)!;
  assert.deepEqual([by('TEST3').value, by('OLDQ3').value, by('NONE3').value], [2500, 1000, 1000]);
  assert.deepEqual([by('HAND3').value, by('HAND3').cost, by('HAND3').result], [2000, 1500, 500]);
  assert.ok(by('TEST3').quotedAt);
  assert.equal(by('OLDQ3').quotedAt, undefined);
});

test('a chart answer gives closes, payouts per unit and splits by local day', () => {
  const t = (day: string) => Date.parse(`${day}T13:00:00Z`) / 1000;
  const h = parseHistory(JSON.stringify({ chart: { result: [{ meta: { currency: 'BRL', gmtoffset: -10800 }, timestamp: [t('2026-12-15'), t('2026-12-16')], indicators: { quote: [{ close: [10, null] }] }, events: { dividends: { a: { date: t('2026-12-16'), amount: 0.81 } }, splits: { b: { date: t('2026-12-01'), numerator: 2, denominator: 1 } } } }] } }))!;
  assert.deepEqual(h, { closes: [['2026-12-15', 1000]], divs: [['2026-12-16', 0.81]], splits: [['2026-12-01', 2]] });
});

test('saved days are valued at the close of each day, in the units of today across a split', () => {
  const histories = { TEST3: { at: NOW.toISOString(), closes: [['2026-12-01', 500], ['2026-12-28', 600]] as Array<[string, number]>, divs: [], splits: [['2026-12-15', 2]] as Array<[string, number]> } };
  const rows = [{ day: '2026-12-02', code: 'test3', balance: 9999, quantity: 10 }, { day: '2026-12-28', code: 'TEST3', balance: 9999, quantity: 20 }, { day: '2026-12-20', code: 'TEST3', balance: 77, quantity: 20 }, { day: '2026-12-02', code: null, balance: 5, quantity: 1 }];
  assert.deepEqual(repriceReadings(rows, histories).map((r) => [r.quantity, r.balance]), [[20, 10000], [20, 12000], [20, 77], [1, 5]]);
});

test('a search answer gives the sector of exactly that ticker, and only sectors and fund segments are suggested', () => {
  const answer = JSON.stringify({ quotes: [{ symbol: 'PETR4F.SA', sector: 'x' }, { symbol: 'TEST3.SA', sector: 'Energy', industry: 'Oil & Gas' }] });
  assert.deepEqual(parseProfile(answer, 'TEST3'), { sector: 'Energy', industry: 'Oil & Gas' });
  assert.equal(parseProfile(answer, 'NONE3'), null);
  const at = NOW.toISOString();
  assert.equal(marketValueFor('Setor', { at, sector: 'Energy', industry: 'Oil & Gas' }), 'Petróleo, gás e energia');
  assert.equal(marketValueFor('Segmento', { at, sector: 'Real Estate', industry: 'REIT—Industrial' }), 'Logística');
  assert.equal(marketValueFor('Setor', { at, sector: 'Real Estate', industry: 'REIT—Industrial' }), null);
  assert.equal(marketValueFor('Emissor', { at, sector: 'Energy', industry: null }), null);
});
