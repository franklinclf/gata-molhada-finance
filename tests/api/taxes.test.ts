import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { apiRoute } from '../../src/api/routes.ts';
import type { TaxesView } from '../../src/api/taxes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-30T15:00:00Z');

test('the taxes routes save trades, inputs and the opening, and the view computes from them', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const call = (method: string, path: string, body?: unknown, query = '') => apiRoute(method, path, new URLSearchParams(query), store, NOW, body === undefined ? '' : JSON.stringify(body))!;
  const view = () => call('GET', '/api/taxes').body as TaxesView;

  assert.equal(view().year, 2026);
  assert.equal(view().calc.missing, true);

  assert.equal(call('PUT', '/api/taxes/opening', { losses: {}, positions: [{ code: 'ABCD3', quantity: 1000, cost: 1_000_000 }] }).status, 200);
  const sale = call('POST', '/api/taxes/trades', { day: '2026-03-05', code: 'ABCD3', asset: 'stock', side: 'sell', quantity: 1000, amount: 3_000_000 });
  assert.equal(sale.status, 200);
  assert.deepEqual(view().monthly.months.map((m) => [m.month, m.darfs]), [['2026-03', [{ code: '6015', amount: 300_000 }]]]);

  assert.equal(call('PUT', '/api/taxes/inputs', { taxableIncome: 12_000_000, monthlyRental: { '2026-02': 600_000 } }).status, 200);
  assert.equal(view().inputs.taxableIncome, 12_000_000);
  assert.equal(view().carne.length, 1);
  assert.equal(view().annual.mustFile[0]!.value, 12_600_000);
  assert.equal(view().annual.mustFile[0]!.over, true);

  assert.equal(call('DELETE', `/api/taxes/trades/${(sale.body as { id: string }).id}`).status, 200);
  assert.equal(call('DELETE', '/api/taxes/trades/nope').status, 404);
  const imported = call('POST', '/api/taxes/import', { text: 'data;codigo;tipo;quantidade;valor\n05/03/2026;EFGH3;compra;10;100,00' });
  assert.equal((imported.body as { added: number }).added, 1);
  assert.equal(view().trades.length, 1);
});

test('the taxes routes refuse bad input, other methods and years without rules', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const call = (method: string, path: string, body = '', query = '') => apiRoute(method, path, new URLSearchParams(query), store, NOW, body)?.status ?? 404;
  assert.equal(call('GET', '/api/taxes', '', 'year=1999'), 400);
  assert.equal(call('POST', '/api/taxes'), 405);
  assert.equal(call('GET', '/api/taxes/trades'), 405);
  assert.equal(call('PUT', '/api/taxes/inputs', '[]'), 400);
  assert.equal(call('POST', '/api/taxes/trades', '{}'), 400);
  assert.equal(call('POST', '/api/taxes/import', '{"text":1}'), 400);
  assert.equal(call('GET', '/api/taxes/nope'), 404);
});

test('a rule changed by route shows in the view and can be brought back', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const call = (method: string, path: string, body?: unknown, query = '') => apiRoute(method, path, new URLSearchParams(query), store, NOW, body === undefined ? '' : JSON.stringify(body))!;
  const rules = () => (call('GET', '/api/taxes').body as TaxesView).rules;
  assert.equal(call('PUT', '/api/taxes/rules', { scope: '2026', path: 'dependent', value: 300_000 }).status, 200);
  assert.equal(rules().dependent, 300_000);
  assert.equal(call('PUT', '/api/taxes/rules', { scope: '2026', path: 'nope', value: 1 }).status, 400);
  assert.equal(call('DELETE', '/api/taxes/rules', undefined, 'scope=2026').status, 200);
  assert.equal(rules().dependent, 227_508);
  assert.equal((call('GET', '/api/taxes', undefined, 'year=2027').body as TaxesView).rules.inheritedFrom, 2026);
});
