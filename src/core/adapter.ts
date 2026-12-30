import type { ItemSync } from './item-sync.ts';
import type { Freshness, SourceAccount, SourceBill, SourceId, SourceInvestment, SourceLoan, SourceTransaction } from './types.ts';

export interface AdapterCapabilities {
  refreshOnDemand: boolean;
  pendingTransactions: boolean;
  creditLimits: boolean;
  rawDescription: boolean;
  installments: boolean;
}

export interface RefreshHandle {
  requestedAt: string;
}

/** Whether a source accepts an on-demand refresh now, for sources that cap how often one can be asked for. */
export interface RefreshQuota {
  available: boolean;
  lastRequestedAt: string | null;
  /** When the next request is accepted (ISO 8601 UTC), or null when the source does not say. */
  nextAvailableAt: string | null;
}

/** The source refused an on-demand refresh because its quota is used. Nothing was asked of the banks. */
export class RefreshQuotaExceededError extends Error {
  readonly nextAvailableAt: string | null;

  constructor(sourceId: string, nextAvailableAt: string | null) {
    super(`${sourceId} refresh quota used${nextAvailableAt ? `, available again at ${nextAvailableAt}` : ''}`);
    this.name = 'RefreshQuotaExceededError';
    this.nextAvailableAt = nextAvailableAt;
  }
}

/** What a transaction read got, account by account, so one failing account does not hide the others. */
export interface TransactionRead {
  transactions: SourceTransaction[];
  /** Accounts whose read finished. Only these can have records pruned afterwards. */
  readAccountIds: string[];
  /** Accounts whose read failed. Their records are left as they were. */
  failed: Array<{ accountId: string; label: string; error: unknown }>;
  /**
   * Earliest instant the read can speak for, when the source keeps less history than the window asked for (ISO 8601 UTC).
   * Records before it are never pruned: not coming back there proves nothing. Absent means the whole window counts.
   */
  coveredFrom?: string;
}

export interface SourceAdapter {
  readonly id: SourceId;
  readonly capabilities: AdapterCapabilities;
  /** `incomplete` is true when an institution could not be read this time: what the source lists is then not the whole picture, so nothing is pruned from it. */
  fetchAccounts(): Promise<{ accounts: SourceAccount[]; freshness: Freshness[]; incomplete?: boolean }>;
  /** A cheap read of when each institution was last synced, safe to poll often. Does not touch the banks. */
  fetchFreshness?(): Promise<Freshness[]>;
  fetchTransactions(since: Date): Promise<SourceTransaction[]>;
  /** Like fetchTransactions, but a failing account is reported in `failed` instead of ending the whole read. */
  fetchTransactionRead?(since: Date): Promise<TransactionRead>;
  fetchBills(): Promise<SourceBill[]>;
  /**
   * The investment positions the source reports. `readItemIds` are the institutions whose read worked: only their saved
   * positions are replaced, so one failing institution keeps what it had.
   */
  fetchInvestments?(): Promise<{ investments: SourceInvestment[]; readItemIds: string[]; /** Every institution the source is set up to read, whether or not this read worked. */ itemIds?: string[] }>;
  /** The credit contracts the source reports. `readItemIds` work like those of `fetchInvestments`. */
  fetchLoans?(): Promise<{ loans: SourceLoan[]; readItemIds: string[]; itemIds?: string[] }>;
  /** Present only when capabilities.refreshOnDemand is true. */
  requestRefresh?(): Promise<RefreshHandle>;
  /**
   * Present only on sources that let the app ask for a refresh through their API (not Meu Pluggy, where only its own app can).
   * The `POST /api/sources/refresh` route uses the sources that have it.
   */
  refreshQuota?(): Promise<RefreshQuota>;
  /** Returns and clears notes about records the adapter skipped, for the sync report. */
  drainWarnings?(): string[];
  /** The import of each connection at the source, as of the last read of its connection list. */
  itemSyncs?(): ItemSync[];
  /** Changes when the source finishes importing a connection again, even if the bank's own read time did not move. Null when it says nothing. */
  importStamp?(): string | null;
}
