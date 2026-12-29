import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseQuote, readQuotes, refreshQuotes, tickersOf } from '../../src/api/quotes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const NOW = new Date('2026-12-29T15:00:00Z');
const answer = (price: number, currency = 'BRL') => JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: price, currency } }] } });

test('a price is read in cents, and only in reais', () => {
  assert.equal(parseQuote(answer(21.4)), 2140);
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
  assert.equal(asked.length, 3, 'the failed one is asked again, the fresh one is not');
  assert.equal(await refreshQuotes(store, new Date(NOW.getTime() + 3_700_000), async () => { throw new Error('down'); }), 0);
  assert.equal(readQuotes(store)['TEST3']!.price, 1234);
});
