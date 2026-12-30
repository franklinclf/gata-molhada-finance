import {
  RefreshQuotaExceededError,
  type AdapterCapabilities,
  type RefreshHandle,
  type RefreshQuota,
  type SourceAdapter,
  type TransactionRead,
} from '../../core/adapter.ts';
import { SourceFormatError, SourceHttpError, type HttpClient, type SnapshotSink } from '../../core/http.ts';
import { institutionKey } from '../../core/names.ts';
import { AUVP_SOURCE } from '../../core/sources.ts';
import type { AccountKind, Freshness, SourceAccount, SourceBill, SourceInvestment, SourceLoan, SourceTransaction } from '../../core/types.ts';
import { asArray, asRecord, optString, UnsupportedAccountError } from '../shape.ts';
import type { ItemSync } from '../../core/item-sync.ts';
import { itemSyncOf } from './item-sync.ts';
import { labelFor, siblingLabel, type ItemHint, type LabelOrigin } from './labels.ts';
import { isReadable, normalizeAccount, normalizeBill, normalizeInvestment, normalizeLoan, normalizeTransactions, taggableRecords, type TaggableRecord } from './normalize.ts';

export const AUVP_BASE_URL = 'https://financas-api.auvp.com.br';

export interface AuvpConfig {
  apiKey: string;
  baseUrl: string;
  /** Item id to institution label, from the saved connections. */
  labels: Record<string, string>;
}

export interface AuvpTag {
  id: number;
  name: string;
  color: string | null;
}

/**
 * What the app needs to write its categories back as tags. Every call is one request, so the caller sets the pace. A 429
 * comes out as a SourceHttpError with status 429.
 */
export interface AuvpTagging {
  /** The active tags. */
  listTags(): Promise<AuvpTag[]>;
  createTag(input: { name: string; color: string }): Promise<AuvpTag>;
  /** Every transaction in the window, internal transfers included, with the stable id the sync gives it. The AUVP ids are only good for the writes that follow this list. */
  listTaggable(from: string, to: string): Promise<TaggableRecord[]>;
  /** Adds tags, keeping the ones already there. Repeating it is safe. */
  assignTags(auvpId: number, tagIds: number[]): Promise<void>;
  /** Removes only the tags named. */
  removeTags(auvpId: number, tagIds: number[]): Promise<void>;
}

export type { TaggableRecord };

export interface AuvpDeps {
  http: HttpClient;
  sink: SnapshotSink;
  now?: () => Date;
  /** Receives the connection problems AUVP reports (reconnect needed, partial import), replacing the last list. Empty clears. */
  report?: (issues: string[]) => void;
  /** Receives every item AUVP lists, with the label used and where it came from, replacing the last list. Used to show unlabeled and vanished connections. */
  reportItems?: (items: AuvpItemSeen[]) => void;
}

/** One item AUVP lists. `origin` is `configured` when the owner named it, otherwise the label is a guess. */
export interface AuvpItemSeen {
  itemId: string;
  label: string | null;
  origin: string;
  /** The institution name AUVP gives the item (connector or investments entry), for the owner to recognise it. Null when AUVP gives none. */
  name?: string | null;
}

const MAX_PAGES = 200;
const PAGE_SIZE = 100;
/** AUVP keeps about this many days of history, so a read cannot vouch for records older than that. */
export const HISTORY_DAYS = 90;
const DAY_MS = 86_400_000;
/** Future installments are listed too. The window ends this far ahead so none is cut off. */
const AHEAD_DAYS = 400;

interface Item {
  itemId: string | null;
  connectorName: string | null;
  lastUpdatedAt: string | null;
  nextSyncAt: string | null;
  consentExpiresAt: string | null;
}

interface Known {
  auvpId: string;
  kind: AccountKind;
  itemId: string | null;
  /** Institution and account name, for notes that must say which account had a problem. */
  label: string;
}

const day = (date: Date): string => date.toISOString().slice(0, 10);

/** An ISO instant from a response, or null when it is missing or not a date. */
function instantOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

/** A list under the response itself or under one of the usual keys. */
function listOf(body: unknown, keys: string[], path: string): unknown[] {
  if (Array.isArray(body)) return body;
  const record = asRecord(body, path);
  for (const key of keys) if (Array.isArray(record[key])) return record[key] as unknown[];
  throw new SourceFormatError(`${path}: expected a list`);
}

/** A tag with a numeric id and a name, or null for anything else. */
function tagOf(raw: unknown): AuvpTag | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && /^\d+$/.test(r.id) ? Number(r.id) : r.id;
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (typeof id !== 'number' || !Number.isInteger(id) || name === '') return null;
  return { id, name, color: typeof r.color === 'string' ? r.color : null };
}

export class AuvpAdapter implements SourceAdapter, AuvpTagging {
  readonly id = AUVP_SOURCE;
  readonly capabilities: AdapterCapabilities = {
    refreshOnDemand: true,
    pendingTransactions: true,
    creditLimits: true,
    rawDescription: false,
    installments: true,
  };

  private readonly config: AuvpConfig;
  private readonly http: HttpClient;
  private readonly sink: SnapshotSink;
  private readonly now: () => Date;
  private readonly report: (issues: string[]) => void;
  private readonly reportItems: (items: AuvpItemSeen[]) => void;
  /** The institution name AUVP gives each item, by item id. Rebuilt on every account read, and filled by the investment and loan reads. */
  private readonly itemNames = new Map<string, string>();
  /** How each item's label was found, by item id. Rebuilt on every account read. */
  private readonly itemOrigins = new Map<string, LabelOrigin>();
  private readonly baseUrl: string;
  /** Readable accounts by the Pluggy account id, which is the id the app stores. Rebuilt on every account read. */
  private readonly accounts = new Map<string, Known>();
  /** Label of each item that has a readable account. */
  private readonly itemLabels = new Map<string, string>();
  /** What identified each item, kept to name an item that has investments and no account (a broker connection) after its sibling. */
  private readonly itemHints = new Map<string, ItemHint>();
  /** Every item that had any account, hidden or not, so an item that shows up later is told apart from one the owner turned off. */
  private readonly itemsSeen = new Set<string>();
  private categories: ReadonlyMap<string, string> = new Map();
  private warnings: string[] = [];
  private syncs: ItemSync[] = [];

  constructor(config: AuvpConfig, deps: AuvpDeps) {
    this.config = config;
    this.http = deps.http;
    this.sink = deps.sink;
    this.now = deps.now ?? (() => new Date());
    this.report = deps.report ?? (() => {});
    this.reportItems = deps.reportItems ?? (() => {});
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
  }

  itemSyncs(): ItemSync[] {
    return this.syncs;
  }

  /** A re-import (`POST /items/resync`) brings records back without moving `last_updated_at`, so the end of each import is what says to read again. */
  importStamp(): string | null {
    const finished = this.syncs.flatMap((s) => (s.finishedAt === null ? [] : [`${s.itemId}@${s.finishedAt}`])).sort();
    return finished.length > 0 ? finished.join(',') : null;
  }

  drainWarnings(): string[] {
    const out = this.warnings;
    this.warnings = [];
    return out;
  }

  async fetchAccounts(): Promise<{ accounts: SourceAccount[]; freshness: Freshness[] }> {
    const items = await this.readItems(true);
    const accounts = await this.loadAccounts(true, items);
    await this.checkHealth();
    return { accounts, freshness: this.freshnessOf(items, this.now().toISOString()) };
  }

  /** Reads only the item list, which is cheap and does not touch the banks. */
  async fetchFreshness(): Promise<Freshness[]> {
    const items = await this.readItems(false);
    // Without accounts, or with an item that was not there at the last account read (a new connection), the accounts are read to label it.
    if (this.accounts.size === 0 || items.some((i) => i.itemId !== null && !this.itemsSeen.has(i.itemId))) await this.loadAccounts(false, items);
    return this.freshnessOf(items, this.now().toISOString());
  }

  private async loadAccounts(record: boolean, items?: Item[]): Promise<SourceAccount[]> {
    const body = asRecord(await this.get('/accounts', record), 'auvp.accounts');
    const raws = asArray(body.accounts, 'auvp.accounts.accounts').map((raw) => asRecord(raw, 'auvp.account'));
    const known = items ?? (await this.readItems(false));
    const connectors = new Map(known.flatMap((i) => (i.itemId !== null && i.connectorName !== null ? [[i.itemId, i.connectorName] as const] : [])));
    const readable = raws.filter(isReadable);

    // Rebuilt on every read, so an account AUVP dropped is not asked for again.
    this.accounts.clear();
    this.itemLabels.clear();
    this.itemOrigins.clear();
    this.itemHints.clear();
    this.itemNames.clear();
    this.itemsSeen.clear();
    for (const raw of raws) {
      const itemId = optString(raw, 'item_id');
      if (itemId !== null) this.itemsSeen.add(itemId);
    }

    // An item with no account at all (everything hidden or nothing yet) is known too, so it does not cost a read at every check.
    for (const item of known) if (item.itemId !== null) this.itemsSeen.add(item.itemId);

    const byItem = new Map<string, Array<Record<string, unknown>>>();
    for (const raw of readable) {
      const itemId = optString(raw, 'item_id') ?? '';
      byItem.set(itemId, [...(byItem.get(itemId) ?? []), raw]);
    }
    const hints = new Map<string, ItemHint>();
    for (const [itemId, list] of byItem) {
      const isBank = (a: Record<string, unknown>) => a.type === 'BANK';
      hints.set(itemId, {
        itemId,
        connectorId: list.map((a) => (a.connector_id === null || a.connector_id === undefined ? null : String(a.connector_id))).find((v) => v !== null) ?? null,
        connectorName: connectors.get(itemId) ?? null,
        bankCodes: list.map((a) => (a.bank_code === null || a.bank_code === undefined ? '' : String(a.bank_code))).filter((c) => /^\d+$/.test(c)),
        // The bank accounts come first: a card is named after its product, which says little about the institution.
        names: [...list.filter(isBank), ...list.filter((a) => !isBank(a))].flatMap((a) => [optString(a, 'name'), optString(a, 'external_name')]).filter((n): n is string => n !== null),
        bankNames: list.filter(isBank).flatMap((a) => [optString(a, 'name'), optString(a, 'external_name')]).filter((n): n is string => n !== null),
        iconId: list.map((a) => /\/(\d+)\.(?:svg|png)(?:$|\?)/.exec(optString(a, 'connector_image_url') ?? '')?.[1] ?? null).find((v) => v !== null) ?? null,
      });
    }
    const resolved = new Map<string, { label: string; origin: LabelOrigin }>();
    for (const [itemId, hint] of hints) resolved.set(itemId, labelFor(hint, this.config.labels));
    // An item nothing identified (a card-only connection) takes the label of the item of the same institution that was identified.
    const identified = [...hints].flatMap(([itemId, hint]) => (resolved.get(itemId)!.origin === 'unknown' ? [] : [{ hint, label: resolved.get(itemId)!.label }]));
    for (const [itemId, hint] of hints) {
      if (resolved.get(itemId)!.origin !== 'unknown') continue;
      const sibling = siblingLabel(hint, identified);
      if (sibling !== null) resolved.set(itemId, { label: sibling, origin: 'sibling' });
    }
    for (const [itemId, hint] of hints) {
      const { label, origin } = resolved.get(itemId)!;
      this.itemLabels.set(itemId, label);
      this.itemOrigins.set(itemId, origin);
      this.itemHints.set(itemId, hint);
      this.noteUnmapped(hint, label, origin);
    }

    const out: SourceAccount[] = [];
    for (const raw of readable) {
      const itemId = optString(raw, 'item_id') ?? '';
      const label = this.itemLabels.get(itemId) ?? 'AUVP';
      try {
        const account = normalizeAccount(raw, label);
        if (this.accounts.has(account.externalId)) continue;
        this.accounts.set(account.externalId, { auvpId: String(raw.id), kind: account.kind, itemId: itemId === '' ? null : itemId, label: `${account.institution} / ${account.name}` });
        out.push(account);
      } catch (error) {
        if (!(error instanceof UnsupportedAccountError)) throw error;
        this.warnings.push(`${label}: skipped an account (${error.message})`);
      }
    }
    for (const [id, name] of connectors) this.itemNames.set(id, name);
    this.publishItems();
    return out;
  }

  /** Tells the app every item AUVP lists, with the label and the name AUVP gives it. Items that only have investments or loans are known after those reads. */
  private publishItems(): void {
    this.reportItems([...this.itemsSeen].filter((id) => id !== '').map((id) => ({ itemId: id, label: this.itemLabels.get(id) ?? null, origin: this.itemOrigins.get(id) ?? 'none', name: this.itemNames.get(id) ?? null })));
  }

  private noteUnmapped(hint: ItemHint, label: string, origin: LabelOrigin): void {
    if (origin === 'configured') return;
    const how = origin === 'unknown' ? 'nenhum dado do AUVP identifica o banco' : `o rótulo "${label}" veio de um palpite (${origin === 'bank_code' ? 'código do banco' : origin === 'name' ? 'nome da conta' : origin === 'sibling' ? 'outra conexão do mesmo banco, pelo ícone do conector' : 'nome do conector'})`;
    this.warnings.push(`AUVP: a conexão ${hint.itemId} não tem nome em Fontes > Conexões, e ${how}. Para o cartão e a conta casarem com o Pluggy, dê a ela o mesmo nome da conexão do Pluggy`);
  }

  private async readItems(record: boolean): Promise<Item[]> {
    const body = await this.get('/items', record);
    const list = listOf(body, ['items'], 'auvp.items');
    this.syncs = list.flatMap((raw) => itemSyncOf(asRecord(raw, 'auvp.item'), this.now()) ?? []);
    return list.map((raw) => {
      const r = asRecord(raw, 'auvp.item');
      return {
        itemId: optString(r, 'item_id'),
        connectorName: optString(r, 'connector_name'),
        lastUpdatedAt: instantOrNull(r.last_updated_at),
        nextSyncAt: instantOrNull(r.next_auto_sync_at),
        consentExpiresAt: instantOrNull(r.consent_expires_at),
      };
    });
  }

  /**
   * One entry per institution label. Several items can share a label (a card listed under two connections), so the newest
   * read counts as the last update (any item moving shows a change) and the earliest consent and next read are kept.
   */
  private freshnessOf(items: Item[], observedAt: string): Freshness[] {
    const byLabel = new Map<string, Freshness>();
    for (const item of items) {
      const label = item.itemId === null ? undefined : this.itemLabels.get(item.itemId);
      if (label === undefined || item.lastUpdatedAt === null) continue;
      const key = institutionKey(label);
      const current = byLabel.get(key);
      if (!current) {
        byLabel.set(key, { sourceId: this.id, institution: label, lastUpdatedAt: item.lastUpdatedAt, observedAt, consentExpiresAt: item.consentExpiresAt, nextSyncAt: item.nextSyncAt });
        continue;
      }
      const earliest = (a: string | null | undefined, b: string | null): string | null => (a && b ? (a < b ? a : b) : (a ?? b));
      current.lastUpdatedAt = current.lastUpdatedAt > item.lastUpdatedAt ? current.lastUpdatedAt : item.lastUpdatedAt;
      current.consentExpiresAt = earliest(current.consentExpiresAt, item.consentExpiresAt);
      current.nextSyncAt = earliest(current.nextSyncAt, item.nextSyncAt);
    }
    return [...byLabel.values()];
  }

  /**
   * Reads how AUVP sees each connection and turns the ones that need the owner into notes: a reconnect, or an import that
   * stopped halfway (the transactions of that item are then incomplete). Never fails the read, because the data is still usable.
   */
  private async checkHealth(): Promise<void> {
    const issues: string[] = [];
    try {
      const body = await this.get('/accounts/connection-health', true);
      for (const raw of listOf(body, ['items', 'connections', 'data'], 'auvp.health')) {
        const r = asRecord(raw, 'auvp.health.item');
        const itemId = optString(r, 'item_id') ?? optString(r, 'itemId');
        const label = (itemId !== null ? this.itemLabels.get(itemId) : undefined) ?? 'AUVP';
        const sync = typeof r.sync === 'object' && r.sync !== null ? (r.sync as Record<string, unknown>) : {};
        const list = Array.isArray(sync.issues) ? sync.issues : [];
        const codes = list.map((i) => (typeof i === 'object' && i !== null ? String((i as Record<string, unknown>).code ?? '') : ''));
        if (r.needsReconnect === true) issues.push(`${label}: o AUVP pede para reconectar este banco, e até lá os dados dele param de chegar`);
        if (sync.stage === 'PARTIAL' || codes.includes('TRANSACTIONS_IMPORT_FAILED')) {
          issues.push(`${label}: o AUVP importou só uma parte (${codes.length > 0 ? codes.join(', ') : 'leitura parcial'}), então podem faltar transações`);
        }
      }
    } catch (error) {
      this.warnings.push(`AUVP: não foi possível ler a saúde das conexões (${error instanceof SourceHttpError ? `HTTP ${error.status}` : error instanceof Error ? error.message : String(error)})`);
      return;
    }
    this.warnings.push(...issues);
    this.report(issues);
  }

  /** Strict read: any failing account fails the whole call. The sync uses fetchTransactionRead instead. */
  async fetchTransactions(since: Date): Promise<SourceTransaction[]> {
    const read = await this.fetchTransactionRead(since);
    if (read.failed.length > 0) throw read.failed[0]!.error;
    return read.transactions;
  }

  async fetchTransactionRead(since: Date): Promise<TransactionRead> {
    if (this.accounts.size === 0) await this.loadAccounts(true);
    await this.loadCategories();
    const now = this.now();
    const transactions: SourceTransaction[] = [];
    const readAccountIds: string[] = [];
    const failed: TransactionRead['failed'] = [];

    for (const [externalId, account] of this.accounts) {
      try {
        // Whatever this account returned before a failure is dropped, so a half-read account is never taken for a full one.
        transactions.push(...(await this.readAccount(externalId, account, since, now)));
        readAccountIds.push(externalId);
      } catch (error) {
        failed.push({ accountId: externalId, label: account.label, error });
      }
    }
    const coveredFrom = new Date(Math.max(since.getTime(), now.getTime() - HISTORY_DAYS * DAY_MS)).toISOString();
    return { transactions, readAccountIds, failed, coveredFrom };
  }

  private async readAccount(externalId: string, account: Known, since: Date, now: Date): Promise<SourceTransaction[]> {
    const raws = await this.listRaw(account, day(since), day(new Date(now.getTime() + AHEAD_DAYS * DAY_MS)), true);
    return normalizeTransactions(raws, externalId, this.categories, day(new Date(this.now().getTime() - 3 * 3_600_000)));
  }

  private async listRaw(account: Known, from: string, to: string, record: boolean): Promise<unknown[]> {
    const raws: unknown[] = [];
    // Without a flag the list leaves out transfers between the owner's own accounts, and with includeInternalTransfers=true it
    // returns only those, so a full read is the two passes together.
    for (const extra of ['', '&includeInternalTransfers=true']) {
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES) throw new SourceFormatError(`auvp.transactions: more than ${MAX_PAGES} pages for one account`);
        const path = `/transactions?from=${from}&to=${to}&page=${page}&limit=${PAGE_SIZE}&sortBy=date&sortOrder=asc&accountIds=${encodeURIComponent(account.auvpId)}${extra}`;
        const body = asRecord(await this.get(path, record), 'auvp.transactions');
        const list = asArray(body.transactions, 'auvp.transactions.transactions');
        raws.push(...list);
        const paging = typeof body.pagination === 'object' && body.pagination !== null ? (body.pagination as Record<string, unknown>) : {};
        const totalPages = Number(paging.totalPages);
        // Without paging data a short page is the last one.
        if (Number.isFinite(totalPages) ? page >= totalPages : list.length < PAGE_SIZE) break;
      }
    }
    return raws;
  }

  async listTags(): Promise<AuvpTag[]> {
    const body = await this.get('/tags', false);
    const tags: AuvpTag[] = [];
    for (const raw of listOf(body, ['tags', 'data'], 'auvp.tags')) {
      const tag = tagOf(raw);
      // An archived tag cannot be put on a transaction.
      if (tag !== null && (typeof (raw as Record<string, unknown>).status !== 'string' || (raw as Record<string, unknown>).status === 'ACTIVE')) tags.push(tag);
    }
    return tags;
  }

  /** The request shape (`{ name, color }`) and the answer are not confirmed against the real API, so anything else fails with a clear message. */
  async createTag(input: { name: string; color: string }): Promise<AuvpTag> {
    const response = await this.call('POST', '/tags', { name: input.name, color: input.color }, false);
    if (response.status < 200 || response.status >= 300) throw new SourceHttpError(response.status, `${this.baseUrl}/tags`);
    const body = response.body;
    const inner = typeof body === 'object' && body !== null && !Array.isArray(body) ? ((body as Record<string, unknown>).tag ?? (body as Record<string, unknown>).data ?? body) : null;
    const tag = tagOf(inner);
    if (tag === null) throw new SourceFormatError('auvp.tags: a resposta de criação da tag não trouxe o id, então não dá para usar a tag nova (o formato dessa resposta não foi confirmado)');
    return tag;
  }

  async listTaggable(from: string, to: string): Promise<TaggableRecord[]> {
    if (this.accounts.size === 0) await this.loadAccounts(false);
    const out: TaggableRecord[] = [];
    // One account after the other, so the list does not burst against the rate limit.
    for (const [externalId, account] of this.accounts) out.push(...taggableRecords(await this.listRaw(account, from, to, false), externalId));
    return out;
  }

  async assignTags(auvpId: number, tagIds: number[]): Promise<void> {
    await this.writeTags('POST', auvpId, tagIds);
  }

  async removeTags(auvpId: number, tagIds: number[]): Promise<void> {
    await this.writeTags('DELETE', auvpId, tagIds);
  }

  private async writeTags(method: 'POST' | 'DELETE', auvpId: number, tagIds: number[]): Promise<void> {
    if (!Number.isInteger(auvpId) || tagIds.length === 0) throw new RangeError('auvp: a transaction id and at least one tag id are needed');
    const response = await this.call(method, `/transactions/${auvpId}/tags`, { tagIds }, false);
    if (response.status < 200 || response.status >= 300) throw new SourceHttpError(response.status, `${this.baseUrl}/transactions/${auvpId}/tags`);
  }

  /** Category names by AUVP id. A failure leaves the transactions without a label (the AI categorizer then decides). */
  private async loadCategories(): Promise<void> {
    try {
      const body = asRecord(await this.get('/categories', false), 'auvp.categories');
      const map = new Map<string, string>();
      for (const raw of asArray(body.categories, 'auvp.categories.categories')) {
        const r = asRecord(raw, 'auvp.category');
        const id = r.category_id ?? r.id;
        const name = optString(r, 'description');
        if ((typeof id === 'string' || typeof id === 'number') && name !== null) map.set(String(id), name);
      }
      this.categories = map;
    } catch (error) {
      this.warnings.push(`AUVP: não foi possível ler as categorias (${error instanceof SourceHttpError ? `HTTP ${error.status}` : error instanceof Error ? error.message : String(error)}), então as transações ficam sem a categoria da fonte`);
    }
  }

  async fetchBills(): Promise<SourceBill[]> {
    if (this.accounts.size === 0) await this.loadAccounts(true);
    const out: SourceBill[] = [];
    for (const [externalId, account] of this.accounts) {
      if (account.kind !== 'credit_card') continue;
      const body = await this.get(`/bills/account/${encodeURIComponent(account.auvpId)}`);
      for (const raw of listOf(body, ['bills', 'items'], 'auvp.bills')) {
        const bill = normalizeBill(raw, externalId);
        if (bill) out.push(bill);
      }
    }
    return out;
  }

  /**
   * The investment positions of every connection (`GET /investments`). A connection that has positions and no account (AUVP can hold a broker
   * connection next to the bank's own) is named after the connection of the same institution, found by the connector icon, so that it and
   * the Meu Pluggy item get one institution name. The same account can come through two connections, here or in Meu Pluggy: the app folds
   * them when it reads the positions (see `mergePositions`), so this method reports everything.
   */
  async fetchInvestments(): Promise<{ investments: SourceInvestment[]; readItemIds: string[]; itemIds: string[] }> {
    if (this.itemsSeen.size === 0) await this.loadAccounts(false);
    const body = asRecord(await this.get('/investments'), 'auvp.investments');
    const labels = new Map<string, string>();
    for (const entry of Array.isArray(body.by_institution) ? body.by_institution : []) {
      const r = asRecord(entry, 'auvp.investments.by_institution');
      const itemId = optString(r, 'item_id');
      if (itemId !== null) {
        labels.set(itemId, this.investmentLabel(r, itemId));
        const name = optString(r, 'institution');
        if (name !== null) this.itemNames.set(itemId, name);
        this.itemsSeen.add(itemId);
      }
    }
    const investments: SourceInvestment[] = [];
    for (const raw of asArray(body.positions, 'auvp.investments.positions')) {
      const r = asRecord(raw, 'auvp.investment');
      const itemId = optString(r, 'item_id');
      const label = (itemId !== null ? labels.get(itemId) ?? this.itemLabels.get(itemId) : undefined) ?? optString(r, 'institution') ?? 'AUVP';
      const position = normalizeInvestment(raw, label);
      if (position) investments.push(position);
    }
    // The call answered for every connection, so one that lists nothing now has nothing: what was saved for it goes.
    const itemIds = [...new Set([...this.itemsSeen, ...labels.keys()].filter((id) => id !== ''))];
    if (investments.length > 0) this.warnings.push(`AUVP: ${investments.length} posições de investimento em ${labels.size} conexões`);
    this.publishItems();
    return { investments, readItemIds: itemIds, itemIds };
  }

  /** The institution label of an item that came with positions or contracts: its account label, else the label of the item of the same connector icon. */
  private investmentLabel(entry: Record<string, unknown>, itemId: string): string {
    return this.labelOfItem(itemId, { name: optString(entry, 'institution'), connectorId: entry.connector_id, imageUrl: optString(entry, 'image_url') });
  }

  private labelOfItem(itemId: string, info: { name: string | null; connectorId?: unknown; imageUrl: string | null }): string {
    const known = this.itemLabels.get(itemId);
    if (known !== undefined) return known;
    const hint: ItemHint = {
      itemId,
      connectorId: info.connectorId === null || info.connectorId === undefined ? null : String(info.connectorId),
      connectorName: info.name,
      bankCodes: [],
      names: info.name === null ? [] : [info.name],
      iconId: /\/(\d+)\.(?:svg|png)(?:$|\?)/.exec(info.imageUrl ?? '')?.[1] ?? null,
    };
    const identified = [...this.itemHints].flatMap(([id, h]) => (this.itemOrigins.get(id) !== 'unknown' && this.itemLabels.has(id) ? [{ hint: h, label: this.itemLabels.get(id)! }] : []));
    const sibling = siblingLabel(hint, identified);
    const resolved: { label: string; origin: LabelOrigin } = sibling !== null ? { label: sibling, origin: 'sibling' } : labelFor(hint, this.config.labels);
    this.noteUnmapped(hint, resolved.label, resolved.origin);
    this.itemLabels.set(itemId, resolved.label);
    this.itemOrigins.set(itemId, resolved.origin);
    return resolved.label;
  }

  /**
   * The credit contracts of every connection (`GET /loans`). The same contract can also come from Meu Pluggy: the app folds them when it
   * reads the contracts (see `mergeContracts`). AUVP does not give the first installment's due day, which links the loan the owner
   * registered, so it is worked back from the next installment and the number paid.
   */
  async fetchLoans(): Promise<{ loans: SourceLoan[]; readItemIds: string[]; itemIds: string[] }> {
    if (this.itemsSeen.size === 0) await this.loadAccounts(false);
    const body = asRecord(await this.get('/loans'), 'auvp.loans');
    const loans: SourceLoan[] = [];
    for (const raw of asArray(body.loans, 'auvp.loans.loans')) {
      const r = asRecord(raw, 'auvp.loan');
      const itemId = optString(r, 'item_id');
      const bank = typeof r.institution === 'object' && r.institution !== null ? (r.institution as Record<string, unknown>) : {};
      const label = itemId === null ? (optString(bank, 'name') ?? 'AUVP') : this.labelOfItem(itemId, { name: optString(bank, 'name'), imageUrl: optString(bank, 'image_url') });
      if (itemId !== null) {
        const name = optString(bank, 'name');
        if (name !== null && !this.itemNames.has(itemId)) this.itemNames.set(itemId, name);
        this.itemsSeen.add(itemId);
      }
      loans.push(normalizeLoan(raw, label));
    }
    const itemIds = [...this.itemsSeen].filter((id) => id !== '');
    this.publishItems();
    return { loans, readItemIds: itemIds, itemIds };
  }

  /** Asks AUVP to resync every connection. Sent once, never retried: AUVP allows one request per 24 hours. */
  async requestRefresh(): Promise<RefreshHandle> {
    const response = await this.call('POST', '/items/resync', {});
    if (response.status === 429) throw new RefreshQuotaExceededError(this.id, instantOrNull((response.body as Record<string, unknown> | null)?.nextAvailableAt));
    if (response.status < 200 || response.status >= 300) throw new SourceHttpError(response.status, `${this.baseUrl}/items/resync`);
    return { requestedAt: this.now().toISOString() };
  }

  async refreshQuota(): Promise<RefreshQuota> {
    const body = asRecord(await this.get('/items/resync', false), 'auvp.resync');
    return { available: body.available === true, lastRequestedAt: instantOrNull(body.lastRequestedAt), nextAvailableAt: instantOrNull(body.nextAvailableAt) };
  }

  private async get(path: string, record = true): Promise<unknown> {
    const response = await this.call('GET', path, undefined, record);
    if (response.status < 200 || response.status >= 300) throw new SourceHttpError(response.status, `${this.baseUrl}${path}`);
    return response.body;
  }

  /** One call with the key in a header. The key is never part of a URL, an error message or a snapshot. */
  private async call(method: string, path: string, body?: unknown, record = true): Promise<{ status: number; body: unknown }> {
    const response = await this.http.request(method, `${this.baseUrl}${path}`, { headers: { 'x-api-key': this.config.apiKey }, ...(body !== undefined ? { body } : {}) });
    if (record) this.sink({ endpoint: path, httpStatus: response.status, body: response.body });
    return response;
  }
}
