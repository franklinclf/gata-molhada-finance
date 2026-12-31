import type { SourceAdapter, TransactionRead } from '../core/adapter.ts';
import { saveBrokerTrades } from '../api/broker-trades.ts';
import { SourceHttpError, type SnapshotSink } from '../core/http.ts';
import { institutionKey, normalizeName } from '../core/names.ts';
import { localDay } from '../core/time.ts';
import type { SourceId } from '../core/types.ts';
import { exclusionsOf, PRODUCTS_KEY, productOfAccount, type Product } from '../core/products.ts';
import type { Store } from '../store/store.ts';
import { settleManual } from '../api/manual-investments.ts';

export interface SyncDeps {
  store: Store;
  now?: () => Date;
}

export interface SyncResult {
  sourceId: SourceId;
  accounts: number;
  transactions: number;
  bills: number;
  freshness: number;
  /** Accounts whose transactions could not be read this time. The caller reads again at the next check. */
  failedAccounts: string[];
  warnings: string[];
  errors: string[];
}

/** Registers the source so snapshots and records can reference it. Safe to call repeatedly. */
export function registerAdapter(adapter: SourceAdapter, store: Store, now: Date): void {
  store.registerSource(
    { id: adapter.id, kind: 'aggregator', capabilities: { ...adapter.capabilities } },
    now.toISOString(),
  );
}

/** Builds the sink an adapter uses to store every raw response it receives. */
export function createSnapshotSink(store: Store, sourceId: SourceId, now: () => Date = () => new Date()): SnapshotSink {
  return (snapshot) => {
    store.saveSnapshot({
      sourceId,
      endpoint: snapshot.endpoint,
      fetchedAt: now().toISOString(),
      httpStatus: snapshot.httpStatus,
      body: snapshot.body,
    });
  };
}

/**
 * A reconnected item comes back with new account ids. The old ones are no longer listed, but pruning keeps them when most of a source
 * changes at once (a read that lost most accounts looks like a failed read), and an old and a new copy of one account would both count.
 * An account that this read did not list, while another account of the same source, institution and kind with the same name and
 * last digits was listed, was replaced by it, so it goes with its transactions and bills.
 */
export function supersededAccounts(store: Store, sourceId: SourceId, seenAt: string): number {
  const all = store.listSourceAccounts(sourceId);
  const fresh = all.filter((a) => a.lastSeenAt >= seenAt);
  const stale = all.filter((a) => a.lastSeenAt < seenAt);
  const gone = stale.filter((old) => fresh.some((a) => a.kind === old.kind && institutionKey(a.institution) === institutionKey(old.institution) && normalizeName(a.name) === normalizeName(old.name) && a.last4 === old.last4));
  return gone.length === 0 ? 0 : store.deleteSourceAccounts(sourceId, gone.map((a) => a.externalId));
}

function describe(error: unknown): string {
  if (error instanceof SourceHttpError) {
    const path = error.url.split('?')[0] ?? error.url;
    return `HTTP ${error.status} from ${path}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Pulls accounts, transactions and bills from one source and stores them.
 * A failing step is reported and does not stop the steps after it.
 */
export interface SyncOptions {
  /** Remove what the source no longer returns without the guard against a bad read. Used by a hard reset, only after a complete read. */
  fullWindow?: boolean;
}

export function syncSource(adapter: SourceAdapter, deps: SyncDeps, since: Date, options: SyncOptions = {}): Promise<SyncResult> {
  // The observer, the refresh button and the command line share one adapter and one database. Two syncs of the same
  // source at once could write an older answer over a newer one, so they run one after the other.
  const previous = running.get(adapter.id) ?? Promise.resolve();
  const next = previous.then(() => runSync(adapter, deps, since, options), () => runSync(adapter, deps, since, options));
  running.set(adapter.id, next.catch(() => undefined));
  return next;
}

const running = new Map<string, Promise<unknown>>();

async function runSync(adapter: SourceAdapter, deps: SyncDeps, since: Date, options: SyncOptions): Promise<SyncResult> {
  const now = deps.now ?? (() => new Date());
  const { store } = deps;
  registerAdapter(adapter, store, now());

  const result: SyncResult = {
    sourceId: adapter.id,
    accounts: 0,
    transactions: 0,
    bills: 0,
    freshness: 0,
    failedAccounts: [],
    warnings: [],
    errors: [],
  };

  // What the owner left out of each connection (a source can be good at cards and poor at investments): never stored, whatever the source returns.
  const left = exclusionsOf(store.getSetting(PRODUCTS_KEY), adapter.id);
  const isLeftOut = (itemId: string | null, product: Product): boolean => itemId !== null && left.get(itemId)?.has(product) === true;
  const leftOutAccounts = new Set<string>();

  try {
    const fetched = await adapter.fetchAccounts();
    const { freshness, incomplete } = fetched;
    const accounts = fetched.accounts.filter((a) => {
      if (!isLeftOut(a.externalItemId, productOfAccount(a.kind))) return true;
      leftOutAccounts.add(a.externalId);
      return false;
    });
    const seenAt = now().toISOString();
    store.upsertSourceAccounts(adapter.id, accounts, seenAt);
    for (const entry of freshness) store.upsertFreshness(entry);
    result.accounts = accounts.length;
    result.freshness = freshness.length;
    // An account the provider no longer lists (a reconnected item gets new ids) goes away with its records, so it cannot double a balance.
    // A read that missed an institution cannot say what is gone, so nothing is removed from this source this time.
    if (!incomplete) store.retainFreshness(adapter.id, freshness.map((f) => f.institution));
    if (accounts.length > 0 && !incomplete) {
      supersededAccounts(store, adapter.id, seenAt);
      const pruned = store.pruneUnseenSourceAccounts(adapter.id, seenAt, options.fullWindow === true);
      if (pruned.skipped) result.warnings.push('accounts: several saved accounts were not listed this time, so none were removed');
    }
  } catch (error) {
    result.errors.push(`accounts: ${describe(error)}`);
  }

  try {
    const read = await readTransactions(adapter, store, since);
    const seenAt = now().toISOString();
    const transactions = read.transactions.filter((t) => !leftOutAccounts.has(t.accountExternalId));
    read.readAccountIds = read.readAccountIds.filter((id) => !leftOutAccounts.has(id));
    store.upsertSourceTransactions(adapter.id, transactions, seenAt);
    result.transactions = transactions.length;
    // An account that failed keeps what it had, and the note says which one it was, so the owner knows why its numbers are old.
    for (const failure of read.failed) result.failedAccounts.push(failure.label);
    for (const failure of read.failed) result.warnings.push(`${failure.label}: não foi possível ler as transações (${describe(failure.error)}), então esta conta ficou como estava`);
    if (read.failed.length > 0 && read.readAccountIds.length === 0) result.errors.push(`transactions: ${describe(read.failed[0]!.error)}`);
    // The read covers every date from `since` to today, so a record in that range that did not come back is gone at the
    // source (deleted, or re-created under a new id when it posted). The first day stays out as a margin for the time zone.
    // Only accounts read to the end are checked, and an account that came back empty or lost most of its records is kept.
    if (!result.errors.some((e) => e.startsWith('accounts:')) && read.readAccountIds.length > 0) {
      // A source with a short history (AUVP keeps about 90 days) cannot prove that older records are gone.
      const pruneFrom = new Date(Math.max(since.getTime() + 86_400_000, read.coveredFrom ? Date.parse(read.coveredFrom) : 0)).toISOString();
      const pruned = store.pruneUnseenSourceTransactions(adapter.id, read.readAccountIds, pruneFrom, seenAt, seenAt, options.fullWindow === true);
      if (pruned.skipped.length > 0) {
        const names = new Map(store.listSourceAccounts(adapter.id).map((a) => [a.externalId, `${a.institution} / ${a.name}`]));
        for (const skip of pruned.skipped) {
          const label = names.get(skip.accountId) ?? skip.accountId;
          result.warnings.push(
            skip.reason === 'empty'
              ? `${label}: nenhuma transação voltou na leitura, então os ${skip.unseen} registros salvos foram mantidos`
              : `${label}: a maior parte dos registros recentes não voltou na leitura, então nenhum dos ${skip.unseen} foi removido`,
          );
        }
      }
    }
  } catch (error) {
    result.errors.push(`transactions: ${describe(error)}`);
  }

  try {
    const bills = (await adapter.fetchBills()).filter((b) => !leftOutAccounts.has(b.accountExternalId));
    store.upsertSourceBills(adapter.id, bills, now().toISOString());
    result.bills = bills.length;
  } catch (error) {
    result.errors.push(`bills: ${describe(error)}`);
  }

  // Positions come last and never fail the sync: a source without them is the common case.
  if (adapter.fetchInvestments) {
    try {
      const fetched = await adapter.fetchInvestments();
      const wanted = (id: string): boolean => !isLeftOut(id, 'investments');
      const investments = fetched.investments.filter((p) => p.externalItemId === null || wanted(p.externalItemId));
      // The trades of a connection left out of investments are kept too: they are history, and no position is counted twice by them.
      saveBrokerTrades(store, fetched.investments, now());
      store.replaceSourceInvestments(adapter.id, fetched.readItemIds.filter(wanted), investments, now().toISOString());
      if (fetched.itemIds) store.pruneSourceInvestmentsExcept(adapter.id, fetched.itemIds.filter(wanted));
      store.savePositionSnapshot(localDay(now().toISOString()));
      // A contribution typed by hand stops counting once the real position is in.
      settleManual(store, now());
    } catch (error) {
      result.warnings.push(`posições de investimento: ${describe(error)}`);
    }
  }

  // Loan contracts are optional too: a failure here costs the loans view some freshness, never the sync.
  if (adapter.fetchLoans) {
    try {
      const fetched = await adapter.fetchLoans();
      const wanted = (id: string): boolean => !isLeftOut(id, 'loans');
      const loans = fetched.loans.filter((l) => l.externalItemId === null || wanted(l.externalItemId));
      store.replaceSourceLoans(adapter.id, fetched.readItemIds.filter(wanted), loans, now().toISOString());
      if (fetched.itemIds) store.pruneSourceLoansExcept(adapter.id, fetched.itemIds.filter(wanted));
    } catch (error) {
      result.warnings.push(`empréstimos: ${describe(error)}`);
    }
  }

  result.warnings.push(...(adapter.drainWarnings?.() ?? []));
  trimStorage(store, adapter.id, now(), result);
  return result;
}

/** Reads per account when the adapter can; otherwise the one list it returns counts for every account it knows. */
async function readTransactions(adapter: SourceAdapter, store: Store, since: Date): Promise<TransactionRead> {
  if (adapter.fetchTransactionRead) return adapter.fetchTransactionRead(since);
  const transactions = await adapter.fetchTransactions(since);
  return { transactions, readAccountIds: store.listSourceAccounts(adapter.id).map((a) => a.externalId), failed: [] };
}

/** Raw responses kept: the last few complete reads and one per month. A pause this long separates one read from the next. */
const KEEP_RAW_READS = 3;
const READ_GAP_MS = 15 * 60_000;

/** Old raw responses are the bulk of the file, and the records already hold what was derived from them. Never fails the sync. */
function trimStorage(store: Store, sourceId: SourceId, at: Date, result: SyncResult): void {
  try {
    store.pruneSnapshots(sourceId, KEEP_RAW_READS, READ_GAP_MS);
    store.reclaimSpace(at.toISOString());
  } catch (error) {
    result.warnings.push(`limpeza de respostas antigas falhou: ${describe(error)}`);
  }
}
