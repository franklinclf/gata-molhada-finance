import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dataHealth } from '../../src/api/views.ts';
import { observedSources } from '../../src/scheduler/defaults.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { activeSourceIds, buildAdapters } from '../../src/sync/adapters.ts';
import { loadAdapterEnv } from '../../src/sync/config.ts';
import { syncSource } from '../../src/sync/sync.ts';
import { FakeHttp, ok, type FakeRoute } from '../support/fake-http.ts';
import { accountsBody, auvpBank, auvpBill, auvpCard, auvpItem, auvpTx, categoriesBody, ITEM_A, txPage } from '../fixtures/auvp.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-10-26T15:00:00.000Z');
const base = loadAdapterEnv({ AUVP_API_KEY: 'test-key-not-real' });
const env = { auvp: { ...base.auvp!, labels: { [ITEM_A]: 'Itaú' } } };

function routes(ids: number[], health: unknown = []): FakeRoute[] {
  const [first, second] = ids;
  return [
    { method: 'GET', match: '/accounts/connection-health', respond: () => ok(health) },
    { method: 'GET', match: '/accounts', respond: () => ok(accountsBody([auvpCard, auvpBank])) },
    { method: 'GET', match: '/items', respond: () => ok([auvpItem(ITEM_A)]) },
    { method: 'GET', match: '/categories', respond: () => ok(categoriesBody) },
    { method: 'GET', match: /accountIds=502$/, respond: () => ok(txPage([auvpTx(first!, { description: 'Mercado Exemplo', amount: -50 }), auvpTx(second!, { amount: -12.5, description: 'Cafe Exemplo', date: '2026-10-22T14:00:00.000Z' })])) },
    { method: 'GET', match: /includeInternalTransfers=true$/, respond: () => ok(txPage([])) },
    { method: 'GET', match: /accountIds=501$/, respond: () => ok(txPage([])) },
    { method: 'GET', match: /\/bills\/account\/501$/, respond: () => ok([auvpBill]) },
  ];
}

test('without AUVP_API_KEY there is no AUVP adapter, and with it the source is built, registered, active and observed', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const http = new FakeHttp([]);
  assert.deepEqual(buildAdapters({}, { store, http, now: () => NOW }).map((a) => a.id), []);

  const adapters = buildAdapters(env, { store, http, now: () => NOW });
  assert.deepEqual(adapters.map((a) => a.id), ['auvp']);
  assert.deepEqual(store.listSourceIds(), ['auvp']);
  assert.ok(activeSourceIds(adapters).includes('auvp'));
  assert.deepEqual(observedSources(adapters).map((s) => [s.adapter.id, s.intervalMs]), [['auvp', 300_000]]);
});

test('a sync stores accounts, transactions and bills, and a second read with new AUVP ids changes nothing', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const first = new FakeHttp(routes([100, 101]));
  const [adapter] = buildAdapters(env, { store, http: first, now: () => NOW });
  const since = new Date('2026-10-01T00:00:00.000Z');
  const result = await syncSource(adapter!, { store, now: () => NOW }, since);
  assert.deepEqual(result.errors, []);
  assert.equal(result.accounts, 2);
  assert.equal(result.transactions, 2);
  assert.equal(result.bills, 1);
  const saved = store.listSourceTransactions('auvp').map((t) => t.externalId).sort();
  assert.equal(saved.length, 2);

  // AUVP re-imported: same charges, other ids.
  const [again] = buildAdapters(env, { store, http: new FakeHttp(routes([9100, 9101])), now: () => NOW });
  await syncSource(again!, { store, now: () => new Date(NOW.getTime() + 60_000) }, since);
  assert.deepEqual(store.listSourceTransactions('auvp').map((t) => t.externalId).sort(), saved);
  assert.ok(store.listSnapshots('auvp', '/transactions').length > 0, 'the raw answers are kept');
  assert.equal(JSON.stringify(store.listSnapshots('auvp', '/')).includes('test-key-not-real'), false);
});

test('a short AUVP history does not remove older saved records', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const [adapter] = buildAdapters(env, { store, http: new FakeHttp(routes([1, 2])), now: () => NOW });
  await syncSource(adapter!, { store, now: () => NOW }, new Date('2026-10-01T00:00:00.000Z'));
  const older = store.listSourceTransactions('auvp')[0]!;
  store.upsertSourceTransactions('auvp', [{ ...older, externalId: 'auvp_old_record', occurredAt: '2026-05-10T15:00:00.000Z' }, { ...older, externalId: 'auvp_old_record_2', occurredAt: '2026-05-11T15:00:00.000Z', amount: -777 }], '2026-06-01T00:00:00.000Z');
  // A full-window read (the reset) reaches back before the 90 days AUVP keeps: the old rows are not returned, and must stay.
  await syncSource(adapter!, { store, now: () => new Date(NOW.getTime() + 60_000) }, new Date('2026-01-01T00:00:00.000Z'), { fullWindow: true });
  const ids = store.listSourceTransactions('auvp').map((t) => t.externalId);
  assert.ok(ids.includes('auvp_old_record') && ids.includes('auvp_old_record_2'));
});

test('connection problems AUVP reports reach the sync report and the status page, and clear when they are gone', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const sick = [{ item_id: ITEM_A, needsReconnect: true, sync: { stage: 'PARTIAL', issues: [{ code: 'TRANSACTIONS_IMPORT_FAILED', title: 't', detail: 'd' }] } }];
  const [adapter] = buildAdapters(env, { store, http: new FakeHttp(routes([1, 2], sick)), now: () => NOW });
  const result = await syncSource(adapter!, { store, now: () => NOW }, new Date('2026-10-01T00:00:00.000Z'));
  assert.equal(result.warnings.filter((w) => /reconectar|importou só/.test(w)).length, 2);
  const messages = dataHealth(store, NOW).filter((i) => i.id.startsWith('connection-auvp')).map((i) => i.message);
  assert.equal(messages.length, 2);
  assert.match(messages[0]!, /^Itaú: /);

  const [healed] = buildAdapters(env, { store, http: new FakeHttp(routes([1, 2], [])), now: () => NOW });
  await syncSource(healed!, { store, now: () => NOW }, new Date('2026-10-01T00:00:00.000Z'));
  assert.deepEqual(dataHealth(store, NOW).filter((i) => i.id.startsWith('connection-auvp')), []);
});
