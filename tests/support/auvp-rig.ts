import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { setTransactionCategory } from '../../src/api/mutations.ts';
import { effectiveTransactions } from '../../src/api/scope.ts';
import { runReconciliation } from '../../src/reconcile/run.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { syncSource } from '../../src/sync/sync.ts';
import { auvpTx } from '../fixtures/auvp.ts';
import { FakeAuvpServer, NOW, type FakeTag } from './fake-auvp.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const SINCE = new Date('2026-09-20T00:00:00.000Z');

export const tag = (id: number, name: string, extra: Partial<FakeTag> = {}): FakeTag => ({ id, name, color: '#FFFB00', status: 'ACTIVE', ...extra });

/** A transaction in AUVP with no category of its own, so the test decides what the app calls it. */
export const tx = (id: number, description: string, extra: Record<string, unknown> = {}) => auvpTx(id, { description, categoryId: null, ...extra });

/** A fake AUVP read into a store by the real adapter and sync, with the categories the test picked. */
export async function rig(txs: unknown[], tags: FakeTag[] = [], categories: Record<string, string | null> = {}) {
  const server = new FakeAuvpServer(txs, tags);
  const adapter = server.adapter();
  const store = openSqliteStore(':memory:', MIGRATIONS);
  await syncSource(adapter, { store, now: NOW }, SINCE);
  runReconciliation(store, { now: NOW });
  const rows = () => effectiveTransactions(store, { includeExcluded: true });
  const idOf = (description: string) => rows().find((t) => t.description === description)!.id;
  for (const [description, category] of Object.entries(categories)) if (category !== null) assert.ok(setTransactionCategory(store, idOf(description), category, false, NOW()).ok);
  return { server, adapter, store, rows, idOf };
}
