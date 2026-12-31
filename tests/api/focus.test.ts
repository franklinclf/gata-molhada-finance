import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { expectedIndexes, parseFocus, refreshFocus } from '../../src/api/focus.ts';
import { estimateMaturity } from '../../src/api/fixed-income.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-01-01T12:00:00Z');
const answer = (rows: Array<[string, string, number]>) => JSON.stringify({ value: rows.map(([Data, DataReferencia, Mediana]) => ({ Data, DataReferencia, Mediana })) });
const ipca = answer([['2025-12-26', '2026', 4], ['2025-12-26', '2027', 3], ['2025-12-19', '2026', 9]]);
const selic = answer([['2025-12-26', '2026', 12], ['2025-12-26', '2027', 10]]);

test('only the latest survey is read', () => {
  assert.deepEqual(parseFocus(ipca), { 2026: 4, 2027: 3 });
  assert.equal(parseFocus('{"value":[]}'), null);
});

test('the expected indexes of each year, kept while the source is down and dropped when old', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  assert.equal(await refreshFocus(store, NOW, async (url) => (url.includes("'IPCA'") ? ipca : selic)), true);
  assert.equal(await refreshFocus(store, new Date('2026-01-03T12:00:00Z'), async () => { throw new Error('down'); }), false);
  assert.deepEqual(expectedIndexes(store, NOW, 13.9), { ipca: { 2026: 4, 2027: 3 }, cdi: { 2026: 12.9, 2027: 10.9 } });
  assert.equal(expectedIndexes(store, new Date('2026-03-01T12:00:00Z'), 13.9), null);
});

test('a title that follows the IPCA grows by what is expected for each year, or by the last twelve months', () => {
  const title = { subtype: 'TREASURY', name: 'Tesouro IPCA+', value: 100000, cost: null, purchaseDay: null, dueDay: '2028-01-01' };
  const estimate = (ahead: { ipca: Record<string, number>; cdi: Record<string, number> } | null) => estimateMaturity(title, { kind: 'ipca', rate: 0 }, null, { cdi: 10, ipca: 10, ahead }, '2026-01-01')!;
  const expected = estimate({ ipca: { 2026: 4, 2027: 3 }, cdi: {} });
  assert.ok(Math.abs(expected.gross - 107120) < 20);
  assert.match(expected.assumption, /previsão do Focus/);
  assert.ok(Math.abs(estimate(null).gross - 121000) < 30);
});
