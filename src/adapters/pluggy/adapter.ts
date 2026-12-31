import type { AdapterCapabilities, RefreshHandle, SourceAdapter, TransactionRead } from '../../core/adapter.ts';
import {
  SourceFormatError,
  SourceHttpError,
  type HttpClient,
  type SnapshotSink,
} from '../../core/http.ts';
import type { AccountKind, Freshness, SourceAccount, SourceBill, SourceInvestment, SourceLoan, SourceTransaction } from '../../core/types.ts';
import { asArray, asRecord, optString, reqIsoInstant, reqNumber, UnsupportedAccountError } from '../shape.ts';
import { costFromTrades, normalizeTrade, type Trade } from './trades.ts';
import { normalizeAccount, normalizeBill, normalizeInvestment, normalizeLoan, normalizeTransaction } from './normalize.ts';

export interface PluggyItemConfig {
  /** Name the user gives the connection, for example the bank. MeuPluggy items hide the real name. */
  label: string;
  itemId: string;
}

export interface PluggyConfig {
  clientId: string;
  clientSecret: string;
  items: PluggyItemConfig[];
}

export interface PluggyDeps {
  http: HttpClient;
  sink: SnapshotSink;
  now?: () => Date;
  baseUrl?: string;
}

const MAX_PAGES = 200;

/**
 * The bank network limits reads per month. When the limit is hit, the item ends as PARTIAL_SUCCESS and a
 * product in statusDetail carries a warning with code 423.
 */
function hasQuotaWarning(item: Record<string, unknown>): boolean {
  if (item.status !== 'PARTIAL_SUCCESS' || typeof item.statusDetail !== 'object' || item.statusDetail === null) return false;
  return Object.values(item.statusDetail as Record<string, unknown>).some((product) => {
    const warnings = typeof product === 'object' && product !== null ? (product as Record<string, unknown>).warnings : null;
    return Array.isArray(warnings) && warnings.some((w) => typeof w === 'object' && w !== null && String((w as Record<string, unknown>).code) === '423');
  });
}

/** An ISO instant from a response, or null when it is missing or not a date. */
function instantOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

/** Pluggy answered every refresh request with an error status, so nothing was asked of the banks. */
export class RefreshRefusedError extends Error {
  readonly refused: Array<{ label: string; status: number }>;

  constructor(refused: Array<{ label: string; status: number }>) {
    super(`Pluggy refused the refresh (${refused.map((r) => `${r.label}: HTTP ${r.status}`).join(', ')})`);
    this.name = 'RefreshRefusedError';
    this.refused = refused;
  }
}

export class PluggyAdapter implements SourceAdapter {
  readonly id = 'pluggy';
  readonly capabilities: AdapterCapabilities = {
    refreshOnDemand: true,
    pendingTransactions: true,
    creditLimits: true,
    rawDescription: true,
    installments: true,
  };

  private readonly config: PluggyConfig;
  private readonly http: HttpClient;
  private readonly sink: SnapshotSink;
  private readonly now: () => Date;
  private readonly baseUrl: string;
  private apiKey: string | null = null;
  private readonly kinds = new Map<string, AccountKind>();
  /** Institution and account name by account id, for notes that must say which account had a problem. */
  private readonly labels = new Map<string, string>();
  private warnings: string[] = [];

  constructor(config: PluggyConfig, deps: PluggyDeps) {
    this.config = config;
    this.http = deps.http;
    this.sink = deps.sink;
    this.now = deps.now ?? (() => new Date());
    this.baseUrl = deps.baseUrl ?? 'https://api.pluggy.ai';
  }

  drainWarnings(): string[] {
    const out = this.warnings;
    this.warnings = [];
    return out;
  }

  async fetchAccounts(): Promise<{ accounts: SourceAccount[]; freshness: Freshness[]; incomplete?: boolean }> {
    // Rebuilt on every read, so an account Pluggy dropped is not asked for again.
    this.kinds.clear();
    this.labels.clear();
    const accounts: SourceAccount[] = [];
    const freshness: Freshness[] = [];
    const observedAt = this.now().toISOString();

    let incomplete = false;
    for (const item of this.config.items) {
      let state: Record<string, unknown>;
      let list: Record<string, unknown>;
      try {
        state = asRecord(await this.get(`/items/${item.itemId}`), 'pluggy.item');
        list = asRecord(await this.get(`/accounts?itemId=${item.itemId}`), 'pluggy.accounts');
      } catch (error) {
        // Meu Pluggy answers 404 for a connection that was deleted there. The other institutions are still read.
        if (!(error instanceof SourceHttpError) || error.status !== 404) throw error;
        this.warnings.push(`${item.label}: a conexão não existe mais no Meu Pluggy (HTTP 404), então esta instituição não foi lida. Conecte de novo e troque o item em Ajustes > Dados > Conexões.`);
        incomplete = true;
        continue;
      }
      freshness.push(this.freshnessOf(item, state, observedAt));
      for (const raw of asArray(list.results, 'pluggy.accounts.results')) {
        try {
          const account = normalizeAccount(raw, item.label);
          this.kinds.set(account.externalId, account.kind);
          this.labels.set(account.externalId, `${account.institution} / ${account.name}`);
          accounts.push(account);
        } catch (error) {
          if (!(error instanceof UnsupportedAccountError)) throw error;
          this.warnings.push(`${item.label}: skipped an account (${error.message})`);
        }
      }
    }
    return { accounts, freshness, ...(incomplete ? { incomplete } : {}) };
  }

  /**
   * The investment positions of every item. An item that does not offer them, or that answers with an error, is left out of
   * `readItemIds`, so what was saved for it stays as it was, and the report says what happened.
   */
  async fetchInvestments(): Promise<{ investments: SourceInvestment[]; readItemIds: string[]; itemIds: string[] }> {
    const investments: SourceInvestment[] = [];
    const readItemIds: string[] = [];
    for (const item of this.config.items) {
      try {
        const found: SourceInvestment[] = [];
        for (let page = 1; ; page++) {
          const body = asRecord(await this.get(`/investments?itemId=${item.itemId}&pageSize=500&page=${page}`), 'pluggy.investments');
          for (const raw of asArray(body.results, 'pluggy.investments.results')) {
            const position = normalizeInvestment(raw, item.label);
            if (position) found.push(position);
          }
          const totalPages = typeof body.totalPages === 'number' ? body.totalPages : 1;
          if (page >= totalPages) break;
        }
        investments.push(...found);
        readItemIds.push(item.itemId);
        await this.withTradeCosts(found);
        const active = found.filter((p) => p.balance > 0).length;
        if (found.length > 0) this.warnings.push(`${item.label}: ${found.length} posições de investimento, ${active} com saldo`);
      } catch (error) {
        if (!(error instanceof SourceHttpError) && !(error instanceof SourceFormatError)) throw error;
        this.warnings.push(`${item.label}: posições de investimento indisponíveis (${error instanceof SourceHttpError ? `HTTP ${error.status}` : 'formato inesperado'})`);
      }
    }
    return { investments, readItemIds, itemIds: this.config.items.map((i) => i.itemId) };
  }

  /**
   * The credit contracts of every item. An item that answers with an error (a bank without loans may do so) is left out of
   * `readItemIds`, so what was saved for it stays as it was, and the report says what happened.
   */
  async fetchLoans(): Promise<{ loans: SourceLoan[]; readItemIds: string[]; itemIds: string[] }> {
    const loans: SourceLoan[] = [];
    const readItemIds: string[] = [];
    for (const item of this.config.items) {
      try {
        const found: SourceLoan[] = [];
        for (let page = 1; ; page++) {
          const body = asRecord(await this.get(`/loans?itemId=${item.itemId}&pageSize=500&page=${page}`), 'pluggy.loans');
          for (const raw of asArray(body.results, 'pluggy.loans.results')) found.push(normalizeLoan(raw, item.label));
          const totalPages = typeof body.totalPages === 'number' ? body.totalPages : 1;
          if (page >= totalPages) break;
        }
        loans.push(...found);
        readItemIds.push(item.itemId);
      } catch (error) {
        if (!(error instanceof SourceHttpError) && !(error instanceof SourceFormatError)) throw error;
        // Most banks have no loans, so a refusal is not worth a warning.
      }
    }
    return { loans, readItemIds, itemIds: this.config.items.map((i) => i.itemId) };
  }

  /**
   * Gives the positions that have a quantity and no cost from the source a cost worked out from their purchases and sales. A broker that
   * lists them (BTG does; Itaú reports only transfers, which never add up) makes the result and one that does not leaves it unknown. A failed call
   * leaves that position as it was: the positions are what the sync is for.
   */
  private async withTradeCosts(found: SourceInvestment[]): Promise<void> {
    for (const position of found) {
      // A listed asset keeps its trades, sold or not; another position is only asked about when its cost is missing.
      const listed = position.code !== null && (position.type === 'EQUITY' || position.type === 'ETF');
      const lacksCost = position.balance > 0 && position.status === 'ACTIVE' && position.quantity !== null && (position.amountOriginal ?? 0) <= 0;
      if (!listed && !lacksCost) continue;
      try {
        const trades: Trade[] = [];
        for (let page = 1; ; page++) {
          const body = asRecord(await this.get(`/investments/${position.externalId}/transactions?pageSize=500&page=${page}`), 'pluggy.investment.transactions');
          for (const raw of asArray(body.results, 'pluggy.investment.transactions.results')) {
            const trade = normalizeTrade(raw);
            if (trade) trades.push(trade);
          }
          if (page >= (typeof body.totalPages === 'number' ? body.totalPages : 1)) break;
        }
        if (listed) position.trades = trades;
        if (lacksCost) position.tradeCost = costFromTrades(trades, position.quantity);
      } catch (error) {
        if (!(error instanceof SourceHttpError) && !(error instanceof SourceFormatError)) throw error;
      }
    }
  }

  /** Reads only the items, which is cheap and does not touch the banks. */
  async fetchFreshness(): Promise<Freshness[]> {
    const observedAt = this.now().toISOString();
    const out: Freshness[] = [];
    for (const item of this.config.items) {
      try {
        out.push(this.freshnessOf(item, asRecord(await this.get(`/items/${item.itemId}`, false), 'pluggy.item'), observedAt));
      } catch (error) {
        // A connection deleted at Meu Pluggy must not stop the check of the others.
        if (!(error instanceof SourceHttpError) || error.status !== 404) throw error;
      }
    }
    return out;
  }

  private freshnessOf(item: PluggyItemConfig, body: Record<string, unknown>, observedAt: string): Freshness {
    return {
      sourceId: this.id,
      institution: item.label,
      lastUpdatedAt: reqIsoInstant(body, 'lastUpdatedAt', 'pluggy.item'),
      observedAt,
      ...(hasQuotaWarning(body) ? { quotaExhausted: true } : {}),
      consentExpiresAt: instantOrNull(body.consentExpiresAt),
      nextSyncAt: instantOrNull(body.nextAutoSyncAt),
    };
  }

  /** Strict read: any failing account fails the whole call. The sync uses fetchTransactionRead instead. */
  async fetchTransactions(since: Date): Promise<SourceTransaction[]> {
    const read = await this.fetchTransactionRead(since);
    if (read.failed.length > 0) throw read.failed[0]!.error;
    return read.transactions;
  }

  async fetchTransactionRead(since: Date): Promise<TransactionRead> {
    if (this.kinds.size === 0) await this.fetchAccounts();
    const transactions: SourceTransaction[] = [];
    const readAccountIds: string[] = [];
    const failed: TransactionRead['failed'] = [];

    for (const [accountId, kind] of this.kinds) {
      try {
        transactions.push(...(await this.readAccountTransactions(accountId, kind, since)));
        readAccountIds.push(accountId);
      } catch (error) {
        // Whatever this account returned before the failure is dropped, so a half-read account is never taken for a full one.
        failed.push({ accountId, label: this.labels.get(accountId) ?? accountId, error });
      }
    }
    return { transactions, readAccountIds, failed };
  }

  private async readAccountTransactions(accountId: string, kind: AccountKind, since: Date): Promise<SourceTransaction[]> {
    const from = since.toISOString().slice(0, 10);
    const to = this.now().toISOString().slice(0, 10);
    const out: SourceTransaction[] = [];
    // Two reads, merged by id. The date window sees status changes of recent rows (pending to posted). The ingestion
    // window sees rows Pluggy adds late but backdates, such as card bill payments dated to the bill close or merchants
    // that settle weeks later, which the date window silently misses.
    const seen = new Set<string>();
    for (const query of [`dateFrom=${from}&dateTo=${to}`, `createdAtFrom=${encodeURIComponent(since.toISOString())}`]) {
      let path = `/v2/transactions?accountId=${accountId}&${query}`;
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES) throw new SourceFormatError(`pluggy.transactions: more than ${MAX_PAGES} pages for one account`);
        const body = asRecord(await this.get(path), 'pluggy.transactions');
        for (const raw of asArray(body.results, 'pluggy.transactions.results')) {
          const transaction = normalizeTransaction(raw, kind);
          if (seen.has(transaction.externalId)) continue;
          seen.add(transaction.externalId);
          out.push(transaction);
        }
        const next = optString(body, 'next');
        if (next === null) break;
        path = `/v2/transactions${next}`;
      }
    }
    return out;
  }

  async fetchBills(): Promise<SourceBill[]> {
    if (this.kinds.size === 0) await this.fetchAccounts();
    const out: SourceBill[] = [];

    for (const [accountId, kind] of this.kinds) {
      if (kind !== 'credit_card') continue;
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES) throw new SourceFormatError(`pluggy.bills: more than ${MAX_PAGES} pages for one account`);
        const body = asRecord(await this.get(`/bills?accountId=${accountId}&page=${page}`), 'pluggy.bills');
        for (const raw of asArray(body.results, 'pluggy.bills.results')) {
          out.push(normalizeBill(raw, accountId));
        }
        if (page >= reqNumber(body, 'totalPages', 'pluggy.bills')) break;
      }
    }
    return out;
  }

  /** The key exchange is never sent to the sink, so credentials stay out of the snapshots. */
  private async authenticate(): Promise<string> {
    const response = await this.http.request('POST', `${this.baseUrl}/auth`, {
      body: { clientId: this.config.clientId, clientSecret: this.config.clientSecret },
    });
    if (response.status < 200 || response.status >= 300) throw new SourceHttpError(response.status, `${this.baseUrl}/auth`);
    const body = asRecord(response.body, 'pluggy.auth');
    const key = optString(body, 'apiKey');
    if (key === null) throw new SourceFormatError('pluggy.auth.apiKey: expected a non-empty string');
    this.apiKey = key;
    return key;
  }

  /** Asks Pluggy to sync every item with its bank. Sent once per item and never retried, because each sync uses bank read quota. */
  async requestRefresh(): Promise<RefreshHandle> {
    let accepted = 0;
    const refused: Array<{ label: string; status: number }> = [];
    for (const item of this.config.items) {
      const response = await this.call('PATCH', `/items/${item.itemId}`, {}, false);
      if (response.status >= 200 && response.status < 300) accepted++;
      // Meu Pluggy items are not meant to be updated through the API: Pluggy updates them once a day, and the owner can update one in the Meu Pluggy app.
      else refused.push({ label: item.label, status: response.status });
    }
    if (accepted === 0) throw new RefreshRefusedError(refused);
    return { requestedAt: this.now().toISOString() };
  }

  private async get(path: string, record = true): Promise<unknown> {
    const url = `${this.baseUrl}${path}`;
    const response = await this.call('GET', path, undefined, record);
    if (response.status < 200 || response.status >= 300) throw new SourceHttpError(response.status, url);
    return response.body;
  }

  /** One authenticated call. A rejected cached key is renewed once. The caller decides what a non-2xx status means. */
  private async call(method: string, path: string, body: unknown, record: boolean): Promise<{ status: number; body: unknown }> {
    const url = `${this.baseUrl}${path}`;
    let usedCachedKey = this.apiKey !== null;
    let key = this.apiKey ?? (await this.authenticate());
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await this.http.request(method, url, { headers: { 'X-API-KEY': key }, ...(body !== undefined ? { body } : {}) });
      if ((response.status === 401 || response.status === 403) && usedCachedKey) {
        usedCachedKey = false;
        key = await this.authenticate();
        continue;
      }
      if (record) this.sink({ endpoint: path, httpStatus: response.status, body: response.body });
      return response;
    }
    return { status: 403, body: null };
  }
}
