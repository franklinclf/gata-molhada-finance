import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { connectionsView } from '../../src/api/connections.ts';
import * as connections from '../../src/api/connections.ts';
import { AUVP_ITEMS_KEY } from '../../src/core/sources.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { loadAdapterEnv } from '../../src/sync/config.ts';
import { CONNECTIONS_SEEDED_KEY, MAX_CONNECTIONS, liveAdapterEnv, pluggyLabelsOf, seedConnections } from '../../src/sync/connections.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-11-02T12:00:00Z');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

const open = () => openSqliteStore(':memory:', MIGRATIONS);

test('the environment fills the connections once, and the database wins from then on', () => {
  const store = open();
  const env = { PLUGGY_ITEMS: `Banco A:${A},Banco B:${B}`, AUVP_LABELS: `${C}:Banco A` };
  const first = seedConnections(store, env, NOW);
  assert.deepEqual(first, { pluggy: 2, auvp: 1, problems: [] });
  assert.equal(store.listConnections().length, 3);
  store.upsertConnection({ sourceId: 'pluggy', itemId: A, label: 'Renomeado', enabled: false }, NOW.toISOString());
  assert.equal(seedConnections(store, env, NOW), null, 'the second boot does not read the environment again');
  assert.equal(store.listConnections().find((c) => c.itemId === A)?.label, 'Renomeado');
  assert.equal(store.getSetting(CONNECTIONS_SEEDED_KEY), NOW.toISOString());
});

test('a value the environment cannot be read from is reported, and the rest is still imported', () => {
  const store = open();
  const report = seedConnections(store, { PLUGGY_ITEMS: 'broken', AUVP_LABELS: `${C}:Banco A` }, NOW);
  assert.equal(report?.pluggy, 0);
  assert.equal(report?.auvp, 1);
  assert.match(report?.problems[0] ?? '', /PLUGGY_ITEMS/);
});

test('an environment with nothing still marks the copy as made', () => {
  const store = open();
  assert.deepEqual(seedConnections(store, {}, NOW), { pluggy: 0, auvp: 0, problems: [] });
  assert.equal(seedConnections(store, { PLUGGY_ITEMS: `Banco A:${A}` }, NOW), null);
  assert.equal(store.listConnections().length, 0);
});

test('the adapters see a change at once: only items that are on, and every AUVP label', () => {
  const store = open();
  const live = liveAdapterEnv(loadAdapterEnv({ PLUGGY_CLIENT_ID: 'c', PLUGGY_CLIENT_SECRET: 's', AUVP_API_KEY: 'k' }), store);
  assert.deepEqual(live.pluggy?.items, [], 'credentials alone are enough to build the adapter');
  assert.deepEqual(live.auvp?.labels, {});
  const config = live.pluggy!;
  assert.equal(connections.add(store, { sourceId: 'pluggy', itemId: A, label: 'Banco A' }, NOW).ok, true);
  assert.deepEqual(config.items, [{ label: 'Banco A', itemId: A }], 'the same object, read again');
  connections.add(store, { sourceId: 'pluggy', itemId: B, label: 'Banco B' }, NOW);
  connections.change(store, { sourceId: 'pluggy', itemId: B, enabled: false }, NOW);
  assert.deepEqual(config.items.map((i) => i.itemId), [A]);
  assert.deepEqual([...pluggyLabelsOf(store)], [[A, 'Banco A']]);
  connections.add(store, { sourceId: 'auvp', itemId: C, label: 'Banco A' }, NOW);
  assert.deepEqual(live.auvp?.labels, { [C]: 'Banco A' });
  assert.equal(live.pluggy?.clientSecret, 's');
});

test('a connection is validated: source, id, label, duplicates and the limit', () => {
  const store = open();
  const bad = (input: Record<string, unknown>) => connections.add(store, input, NOW);
  assert.deepEqual(bad({ sourceId: 'pierre', itemId: A, label: 'X' }), { ok: false, status: 400, error: 'sourceId must be pluggy or auvp' });
  assert.equal(bad({ sourceId: 'pluggy', itemId: 'not-a-uuid', label: 'X' }).ok, false);
  assert.equal(bad({ sourceId: 'pluggy', itemId: A, label: '   ' }).ok, false);
  assert.equal(bad({ sourceId: 'pluggy', itemId: A, label: 'x'.repeat(61) }).ok, false);
  assert.equal(bad({ sourceId: 'pluggy', itemId: A, label: 'Banco\u0007A' }).ok, false);
  assert.equal(bad({ sourceId: 'pluggy', itemId: A.toUpperCase(), label: '  Banco   A ' }).ok, true);
  assert.deepEqual(store.listConnections().map((c) => [c.itemId, c.label]), [[A, 'Banco A']], 'the id is lowercase and the label is tidied');
  assert.equal((bad({ sourceId: 'pluggy', itemId: A, label: 'Outro' }) as { status: number }).status, 409);
  const room = MAX_CONNECTIONS - 1;
  for (let i = 0; i < room; i++) store.upsertConnection({ sourceId: 'auvp', itemId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, label: 'X', enabled: true }, NOW.toISOString());
  assert.equal((bad({ sourceId: 'pluggy', itemId: B, label: 'Banco B' }) as { status: number }).status, 409);
});

test('changing and removing a connection', () => {
  const store = open();
  connections.add(store, { sourceId: 'pluggy', itemId: A, label: 'Banco A' }, NOW);
  assert.equal(connections.change(store, { sourceId: 'pluggy', itemId: A, label: 'Banco Novo' }, NOW).ok, true);
  assert.equal(store.listConnections()[0]?.label, 'Banco Novo');
  assert.equal(store.listConnections()[0]?.enabled, true, 'the switch is kept when only the label is sent');
  assert.equal(connections.change(store, { sourceId: 'pluggy', itemId: A, enabled: 'yes' }, NOW).ok, false);
  assert.equal((connections.change(store, { sourceId: 'pluggy', itemId: B, label: 'X' }, NOW) as { status: number }).status, 404);
  assert.equal(connections.remove(store, { sourceId: 'pluggy', itemId: A }, NOW).ok, true);
  assert.equal(connections.remove(store, { sourceId: 'pluggy', itemId: A }, NOW).ok, false);
  assert.equal(store.listConnections().length, 0);
});

test('the view marks AUVP connections that AUVP no longer lists, and lists the items that have no name', () => {
  const store = open();
  connections.add(store, { sourceId: 'auvp', itemId: A, label: 'Banco A' }, NOW);
  connections.add(store, { sourceId: 'auvp', itemId: B, label: 'Banco B' }, NOW);
  connections.add(store, { sourceId: 'pluggy', itemId: C, label: 'Banco C' }, NOW);
  assert.deepEqual(connectionsView(store).connections.map((c) => c.listed), [null, null, null], 'before any read nothing is known');
  store.setSetting(AUVP_ITEMS_KEY, JSON.stringify([{ itemId: A, label: 'Banco A', origin: 'configured' }, { itemId: C, label: 'Nubank', origin: 'name' }]), NOW.toISOString());
  const view = connectionsView(store);
  assert.deepEqual(view.connections.filter((c) => c.saved).map((c) => [c.itemId, c.listed]), [[A, true], [B, false], [C, null]]);
  assert.deepEqual(view.connections.filter((c) => !c.saved).map((c) => [c.itemId, c.label]), [[C, 'Nubank']], 'the AUVP item C has no AUVP connection (the Pluggy one with the same id is another source)');
});

test('a new Pluggy connection clears the "created" alert of its item', () => {
  const store = open();
  store.setSetting('pluggy_connection_alerts', JSON.stringify({ [A]: { institution: 'Meu Pluggy', event: 'item/created', code: null, message: A, at: NOW.toISOString() } }), NOW.toISOString());
  connections.add(store, { sourceId: 'pluggy', itemId: A, label: 'Banco A' }, NOW);
  assert.equal(JSON.parse(store.getSetting('pluggy_connection_alerts') ?? '{}')[A], undefined);
});
