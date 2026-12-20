import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { connectionsView } from '../../src/api/connections.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import type { SourceInvestment } from '../../src/core/types.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const T = '2026-12-01T12:00:00Z';

const position = (externalId: string, item: string, institution: string, referenceDate: string): SourceInvestment => ({
  externalId, externalItemId: item, institution, type: 'EQUITY', subtype: 'STOCK', name: externalId, code: externalId, balance: 5000, amountOriginal: null, tradeCost: null,
  quantity: 2, purchaseDate: null, dueDate: null, referenceDate, status: 'ACTIVE', rateType: null, rate: null,
});

test('connections of one institution fall in one group, with what each read and which one repeats the other', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.registerSource({ id: 'auvp', kind: 'test', capabilities: {} }, T);
  store.upsertConnection({ sourceId: 'pluggy', itemId: 'p-1', label: 'BTG', enabled: true }, T);
  store.upsertConnection({ sourceId: 'auvp', itemId: 'a-1', label: 'BTGPactual', enabled: true }, T);
  store.replaceSourceInvestments('pluggy', ['p-1'], [position('AAA3', 'p-1', 'BTG', '2026-11-20'), position('BBB3', 'p-1', 'BTG', '2026-11-20')], T);
  store.replaceSourceInvestments('auvp', ['a-1'], [position('AAA3', 'a-1', 'BTGPactual', '2026-12-01'), position('BBB3', 'a-1', 'BTGPactual', '2026-12-01')], T);
  const { connections } = connectionsView(store);
  assert.equal(new Set(connections.map((c) => c.institutionKey)).size, 1);
  const by = Object.fromEntries(connections.map((c) => [c.sourceId, c]));
  assert.deepEqual([by.pluggy!.reads.positions, by.pluggy!.positions], [2, { shown: 0, repeated: 2 }]);
  assert.deepEqual([by.auvp!.reads.positions, by.auvp!.positions], [2, { shown: 2, repeated: 0 }]);
  assert.equal(by.auvp!.lastReadAt, T);
});
