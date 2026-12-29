import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { InvestmentsView } from '../../src/api/investments.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { estimateMaturity, parseTerms, sourceTerms, type EstimateInput } from '../../src/api/fixed-income.ts';

const title = (more: Partial<EstimateInput> = {}): EstimateInput => ({ subtype: 'TREASURY', name: 'Título', value: 110_000, cost: 100_000, purchaseDay: '2026-01-01', dueDay: '2029-01-01', ...more });
const indexes = { cdi: 10, ipca: 4 };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= b * 0.002, `${a} is not near ${b}`);

test('a fixed rate grows from what was paid, an indexed one from today, and tax applies to the gain', () => {
  const pre = estimateMaturity(title(), { kind: 'pre', rate: 10 }, null, indexes, '2027-01-01')!;
  near(pre.gross, 133_100);
  near(pre.net, 133_100 - 33_100 * 0.15);
  assert.equal(pre.from, 'owner');
  const ipca = estimateMaturity(title(), { kind: 'ipca', rate: 6 }, null, indexes, '2027-01-01')!;
  near(ipca.gross, 110_000 * (1.04 * 1.06) ** 2);
  assert.match(ipca.assumption, /IPCA de 4,0%/);
  near(estimateMaturity(title(), { kind: 'cdi', rate: 110 }, null, indexes, '2027-01-01')!.gross, 110_000 * 1.11 ** 2);
});

test('a typed final value wins, exempt titles pay no tax, and nothing is guessed without terms', () => {
  const known = estimateMaturity(title({ subtype: 'LCA' }), { finalValue: 150_000 }, { kind: 'pre', rate: 1 }, indexes, '2027-01-01')!;
  assert.deepEqual([known.gross, known.net, known.from], [150_000, 150_000, 'informed']);
  assert.equal(estimateMaturity(title(), null, null, indexes, '2027-01-01'), null);
  assert.equal(estimateMaturity(title({ dueDay: null }), { finalValue: 1 }, null, indexes, '2027-01-01'), null);
  assert.equal(estimateMaturity(title({ name: 'Prefixado com Juros Semestrais' }), { kind: 'pre', rate: 10 }, null, indexes, '2027-01-01'), null);
  assert.equal(estimateMaturity(title(), { kind: 'ipca', rate: 6 }, null, { cdi: null, ipca: null }, '2027-01-01'), null);
});

test('a source rate is used only when it is the whole contracted rate', () => {
  assert.deepEqual(sourceTerms('CDI', 115), { kind: 'cdi', rate: 115 });
  assert.deepEqual(sourceTerms('IPCA', 7.5), { kind: 'ipca', rate: 7.5 });
  assert.equal(sourceTerms('IPCA', 100), null);
  assert.equal(sourceTerms(null, 10), null);
  assert.deepEqual(parseTerms({ kind: 'pre', rate: 12.5 }), { kind: 'pre', rate: 12.5 });
  assert.deepEqual(parseTerms({ finalValue: 100 }), { finalValue: 100 });
  for (const bad of [null, {}, { kind: 'x', rate: 1 }, { kind: 'pre', rate: -1 }, { finalValue: 1.5 }]) assert.equal(parseTerms(bad), null);
});

test('the terms of a title are saved and removed through the route', () => {
  const store = openSqliteStore(':memory:', fileURLToPath(new URL('../../migrations', import.meta.url)));
  const now = new Date('2026-12-29T15:00:00Z');
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, now.toISOString());
  store.replaceSourceInvestments('pluggy', ['item'], [{ externalId: 't', externalItemId: 'item', institution: 'Corretora', type: 'FIXED_INCOME', subtype: 'TREASURY', name: 'Prefixado 2030', code: null, balance: 110_000, amountOriginal: 100_000, quantity: 1, purchaseDate: '2026-01-01', dueDate: '2030-01-01', referenceDate: '2026-12-29', status: 'ACTIVE', rateType: null, rate: null }], now.toISOString());
  const put = (terms: unknown, id = 'pluggy%3At') => apiRoute('PUT', `/api/investments/${id}`, new URLSearchParams(), store, now, JSON.stringify({ terms }))?.status;
  const row = () => (apiRoute('GET', '/api/investments', new URLSearchParams(), store, now)?.body as InvestmentsView).positions[0]!;
  assert.equal(row().estimate, null);
  assert.equal(put({ kind: 'pre', rate: 10 }), 200);
  assert.equal(row().estimate?.from, 'owner');
  assert.ok(row().estimate!.gross > 140_000);
  assert.equal(put({ kind: 'nope', rate: 10 }), 400);
  assert.equal(put({ kind: 'pre', rate: 10 }, 'pluggy%3Amissing'), 404);
  assert.equal(put(null), 200);
  assert.equal(row().terms, null);
});
