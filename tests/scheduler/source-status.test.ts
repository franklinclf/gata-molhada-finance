import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemSyncOf } from '../../src/adapters/auvp/item-sync.ts';
import type { ItemSync } from '../../src/core/item-sync.ts';
import { explainError, SourceStatus } from '../../src/scheduler/source-status.ts';
import { connectionState, refreshLine } from '../../web/src/source-status.ts';

const ITEM = '0a0a0a0a-0000-4000-8000-00000000000a';
const START = Date.parse('2026-10-26T15:00:00.000Z');

function setup() {
  let now = START;
  let items: ItemSync[] = [];
  const status = new SourceStatus(['auvp'], () => items, () => new Date(now));
  return { status, at: (ms: number) => (now = START + ms), set: (next: ItemSync[]) => (items = next), auvp: () => status.view()[0]!, now: () => new Date(now) };
}
const item = (extra: Record<string, unknown>) => itemSyncOf({ item_id: ITEM, pluggy_status: 'UPDATED', sync_stage: 'DONE', sync_started_at: '2026-10-26T15:00:01Z', sync_finished_at: '2026-10-26T15:00:05Z', ...extra }, new Date(START))!;
const synced = (errors: string[] = [], failedAccounts: string[] = []) => ({ type: 'synced' as const, sourceId: 'auvp' as const, result: { sourceId: 'auvp' as const, accounts: 1, transactions: 0, bills: 0, freshness: 1, failedAccounts, warnings: [], errors } });

test('a connection shows loading, then success or the reason it failed', () => {
  const { status, auvp, now } = setup();
  status.asked('auvp');
  assert.equal(connectionState(auvp(), ITEM, 'Banco Exemplo', now())?.label, 'Sincronizando…');
  status.started('auvp');
  status.record(synced());
  assert.equal(connectionState(auvp(), ITEM, 'Banco Exemplo', now())?.tone, 'good');
  status.record(synced(['accounts: HTTP 500 from https://auvp.test/accounts']));
  assert.equal(connectionState(auvp(), ITEM, 'Banco Exemplo', now())?.message, 'o serviço respondeu com erro (HTTP 500)');
  status.record(synced([], ['Banco Exemplo / Conta Exemplo']));
  assert.equal(connectionState(auvp(), ITEM, 'Banco Exemplo', now())?.message, 'não foi possível ler Conta Exemplo');
});

test('a read that never ends is reported as failed', () => {
  const { status, auvp, at } = setup();
  status.started('auvp');
  at(6 * 60_000);
  assert.equal(auvp().running, false);
  assert.match(auvp().error!, /5 minutos/);
  assert.equal(explainError('The operation was aborted due to timeout'), 'o serviço não respondeu a tempo');
});

test('a refresh goes from importing to reading to done, or times out', () => {
  const { status, auvp, at, set, now } = setup();
  set([item({ sync_started_at: '2026-10-20T00:00:00Z' })]);
  status.refreshAsked('auvp');
  assert.equal(auvp().refresh?.phase, 'importing');
  set([item({})]);
  assert.equal(auvp().refresh?.phase, 'reading');
  status.record(synced());
  assert.equal(auvp().refresh?.phase, 'done');
  set([item({ sync_stage: 'IMPORTING' })]);
  status.refreshAsked('auvp');
  at(11 * 60_000);
  assert.equal(auvp().refresh?.phase, 'timeout');
  assert.match(refreshLine(auvp(), now())!, /^Falhou/);
});

test('the import of a connection says why it did not bring everything', () => {
  assert.equal(item({}).state, 'ok');
  assert.equal(item({ pluggy_status: 'LOGIN_ERROR' }).state, 'failed');
  const limited = item({ status_detail: { investments: { warnings: [{ message: 'Open Finance monthly rate limit reached' }] }, loans: { warnings: [{ message: 'no permission' }] } } });
  assert.equal(limited.state, 'partial');
  assert.match(limited.message!, /investimentos/);
  assert.doesNotMatch(limited.message!, /empréstimos/);
  assert.match(item({ sync_stage: 'IMPORTING', sync_started_at: '2026-10-26T14:00:00Z' }).message!, /15 minutos/);
});
