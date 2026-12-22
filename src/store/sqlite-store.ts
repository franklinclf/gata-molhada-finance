import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AccountRef, CanonicalAccount, CanonicalTransaction, Finding, LimitGroup, ManualMapping, RecordRef, TransactionLink, TransactionState } from '../core/canonical.ts';
import type { AccountKind, Freshness, SourceAccount, SourceBill, SourceId, SourceInvestment, SourceLoan, SourceTransaction, TransactionStatus } from '../core/types.ts';
import type { Rule } from '../api/rules-engine.ts';
import type { NonBusinessRule } from '../core/business-days.ts';
import { mergePositions, positionId, SOURCE_PRIORITY } from '../core/position-merge.ts';
import type { BillEdit, BillImport, BillImportAccount, IncomeItem, RecurringOverride, BudgetRow, BudgetScope, ChangeStatus, ChatChange, ChatConversation, ChatMessage, Goal, Loan, ManualAsset, ManualTransaction, AccountPruneResult, PruneResult, PurgeReport, TransactionOverride, TransactionName, RecordChoice, ReversalRow, ConnectionRow, ConnectionSource, Commitment } from './store.ts';
import type { Parties, Party } from '../core/parties.ts';
import { institutionKey } from '../core/names.ts';
import { localMonth } from '../core/time.ts';
import { currentVersion, migrate } from './migrations.ts';
import type {
  AiCategory,
  AiMatch,
  AiStatus,
  DeviceRecord,
  NewSnapshot,
  PasskeyRecord,
  SessionInfo,
  SessionStrength,
  Snapshot,
  SourceRegistration,
  Store,
  StoredSourceAccount,
  StoredSourceBill,
  StoredSourceInvestment,
  StoredSourceLoan,
  StoredAllocationReport,
  RefreshLogEntry,
  RefreshStatus,
  StoredFinding,
  StoredSourceTransaction,
} from './store.ts';

interface SnapshotRow {
  id: number;
  source_id: string;
  endpoint: string;
  fetched_at: string;
  http_status: number;
  sha256: string;
  body: string;
}

interface FreshnessRow {
  source_id: string;
  institution: string;
  last_updated_at: string;
  observed_at: string;
  quota_exhausted: number;
  consent_expires_at: string | null;
  next_sync_at: string | null;
}

interface RefreshRow {
  id: number;
  source_id: string;
  requested_at: string;
  finished_at: string | null;
  status: string;
  detail: string;
}

interface SourceAccountRow {
  source_id: string;
  external_id: string;
  external_item_id: string | null;
  institution: string;
  kind: string;
  name: string;
  last4: string | null;
  balance: number;
  credit_limit: number | null;
  available_limit: number | null;
  minimum_payment: number | null;
  due_date: string | null;
  invested_balance: number | null;
  account_number?: string | null;
  first_seen_at: string;
  last_seen_at: string;
}

interface SourceTransactionRow {
  source_id: string;
  external_id: string;
  account_external_id: string;
  occurred_at: string;
  amount: number;
  description: string;
  description_raw: string | null;
  status: string;
  installment_number: number | null;
  installment_total: number | null;
  category: string | null;
  operation: string | null;
  mcc: string | null;
  payer_hash: string | null;
  payer_last4: string | null;
  payer_name: string | null;
  receiver_hash: string | null;
  receiver_last4: string | null;
  receiver_name: string | null;
  payer_kind: string | null;
  receiver_kind: string | null;
  currency: string | null;
  foreign_amount: number | null;
  foreign_converted: number | null;
  bill_id: string | null;
  bill_forecast: string | null;
  first_seen_at: string;
  last_seen_at: string;
}

function partiesOfRow(r: SourceTransactionRow): { parties?: Parties } {
  if (r.operation === null && r.mcc === null && r.payer_hash === null && r.payer_name === null && r.receiver_hash === null && r.receiver_name === null && r.currency === null && r.bill_id === null && r.bill_forecast === null) return {};
  const side = (name: string | null, hash: string | null, last4: string | null, kind: string | null): Party | null => (name === null && hash === null ? null : { name, hash, last4, kind: kind === 'person' || kind === 'company' ? kind : null });
  return { parties: { operation: r.operation, mcc: r.mcc, payer: side(r.payer_name, r.payer_hash, r.payer_last4, r.payer_kind), receiver: side(r.receiver_name, r.receiver_hash, r.receiver_last4, r.receiver_kind), foreign: r.currency !== null && r.foreign_amount !== null ? { currency: r.currency, amount: r.foreign_amount, converted: r.foreign_converted === 1 } : null, billId: r.bill_id, billForecast: r.bill_forecast } };
}

interface SourceBillRow {
  source_id: string;
  external_id: string;
  account_external_id: string;
  due_date: string;
  closing_date: string | null;
  total: number;
  minimum_payment: number | null;
  first_seen_at: string;
  last_seen_at: string;
}

interface CanonicalAccountRow {
  id: string;
  institution: string;
  kind: string;
  name: string;
  last4: string | null;
  balance: number;
  balance_source_id: string | null;
  balance_as_of: string | null;
  credit_limit: number | null;
  available_limit: number | null;
  minimum_payment: number | null;
  due_date: string | null;
  invested_balance: number | null;
  limit_group_id: string | null;
}

interface RefRow {
  source_id: string;
  external_id: string;
  account_id: string;
  role: string;
}

interface LimitGroupRow {
  id: string;
  institution: string;
  credit_limit: number;
}

interface TransactionRow {
  id: string;
  account_id: string;
  occurred_at: string;
  amount: number;
  description: string;
  description_raw: string | null;
  status: string;
  installment_number: number | null;
  installment_total: number | null;
  category: string | null;
  state: string;
  excluded: number;
}

interface FindingRow {
  id: string;
  kind: string;
  severity: string;
  account_id: string | null;
  transaction_id: string | null;
  summary: string;
  details: string;
  opened_at: string;
  last_seen_at: string;
  resolved_at: string | null;
}

interface ChangeRow {
  id: number;
  conversation_id: number;
  message_id: number | null;
  tool: string;
  label: string;
  count: number;
  args_json: string;
  before_json: string | null;
  after_json: string | null;
  status: ChangeStatus;
  destructive: number;
  undoable: number;
  created_at: string;
  resolved_at: string | null;
}

const changeOf = (r: ChangeRow): ChatChange => ({
  id: r.id, conversationId: r.conversation_id, messageId: r.message_id, tool: r.tool, label: r.label, count: r.count,
  args: JSON.parse(r.args_json) as unknown, before: r.before_json === null ? null : (JSON.parse(r.before_json) as unknown), after: r.after_json === null ? null : (JSON.parse(r.after_json) as unknown),
  status: r.status, destructive: r.destructive === 1, undoable: r.undoable === 1, createdAt: r.created_at, resolvedAt: r.resolved_at,
});

interface AllocationReportRow {
  id: string;
  imported_at: string;
  report_month: string | null;
  base_day: string | null;
  profile: string | null;
  wealth: number | null;
  data: string;
  applied_at: string | null;
  applied_sections: string | null;
}

const toAllocationReport = (r: AllocationReportRow): StoredAllocationReport => ({
  id: r.id, importedAt: r.imported_at, month: r.report_month, baseDay: r.base_day, profile: r.profile, wealth: r.wealth, data: r.data, appliedAt: r.applied_at, appliedSections: r.applied_sections === null ? [] : (JSON.parse(r.applied_sections) as string[]),
});

export function openSqliteStore(path: string, migrationsDir: string): Store {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  migrate(db, migrationsDir);

  // Re-entrant: a call made inside an open transaction joins it, so callers can group several store calls into one commit.
  let depth = 0;
  function inTransaction(work: () => void): void {
    if (depth > 0) return work();
    db.exec('BEGIN');
    depth++;
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    } finally {
      depth--;
    }
  }

  /** Writes or, with null, removes the name the owner gave one source record. */
  function writeName(sourceId: string, externalId: string, name: string | null, now: string): void {
    if (name === null) db.prepare('DELETE FROM transaction_names WHERE source_id = ? AND external_id = ?').run(sourceId, externalId);
    else db.prepare('INSERT INTO transaction_names (source_id, external_id, name, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(source_id, external_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at').run(sourceId, externalId, name, now);
  }

  return {
    schemaVersion: () => currentVersion(db),

    transaction: inTransaction,

    registerSource(source: SourceRegistration, now: string): void {
      db.prepare(
        `INSERT INTO sources (id, kind, active, capabilities, added_at) VALUES (?, ?, 1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, capabilities = excluded.capabilities, active = 1`,
      ).run(source.id, source.kind, JSON.stringify(source.capabilities), now);
    },

    saveSnapshot(snapshot: NewSnapshot): number {
      const body = JSON.stringify(snapshot.body);
      const sha256 = createHash('sha256').update(body).digest('hex');
      const result = db
        .prepare(
          `INSERT INTO raw_snapshots (source_id, endpoint, fetched_at, http_status, sha256, body)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(snapshot.sourceId, snapshot.endpoint, snapshot.fetchedAt, snapshot.httpStatus, sha256, body);
      return Number(result.lastInsertRowid);
    },

    latestSnapshot(sourceId: SourceId, endpoint: string): Snapshot | null {
      const row = db
        .prepare(
          `SELECT * FROM raw_snapshots WHERE source_id = ? AND endpoint = ?
           ORDER BY fetched_at DESC, id DESC LIMIT 1`,
        )
        .get(sourceId, endpoint) as SnapshotRow | undefined;
      if (!row) return null;
      return {
        id: row.id,
        sourceId: row.source_id,
        endpoint: row.endpoint,
        fetchedAt: row.fetched_at,
        httpStatus: row.http_status,
        sha256: row.sha256,
        body: JSON.parse(row.body),
      };
    },

    upsertFreshness(f: Freshness): { changed: boolean; previous: string | null } {
      const row = db.prepare('SELECT last_updated_at FROM freshness WHERE source_id = ? AND institution = ?').get(f.sourceId, f.institution) as { last_updated_at: string } | undefined;
      const previous = row?.last_updated_at ?? null;
      inTransaction(() => {
        db.prepare(
          `INSERT INTO freshness (source_id, institution, last_updated_at, observed_at, quota_exhausted, consent_expires_at, next_sync_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (source_id, institution) DO UPDATE SET
             last_updated_at = excluded.last_updated_at, observed_at = excluded.observed_at, quota_exhausted = excluded.quota_exhausted,
             consent_expires_at = excluded.consent_expires_at, next_sync_at = excluded.next_sync_at`,
        ).run(f.sourceId, f.institution, f.lastUpdatedAt, f.observedAt, f.quotaExhausted ? 1 : 0, f.consentExpiresAt ?? null, f.nextSyncAt ?? null);
        db.prepare(
          `INSERT OR IGNORE INTO quota_events (source_id, institution_key, last_updated_at, observed_at, month) VALUES (?, ?, ?, ?, ?)`,
        ).run(f.sourceId, institutionKey(f.institution), f.lastUpdatedAt, f.observedAt, localMonth(f.lastUpdatedAt));
      });
      return { changed: previous !== f.lastUpdatedAt, previous };
    },

    quotaUsage(month: string): Array<{ institutionKey: string; events: number }> {
      const rows = db.prepare('SELECT institution_key, COUNT(*) AS events FROM quota_events WHERE month = ? GROUP BY institution_key ORDER BY institution_key').all(month) as unknown as Array<{ institution_key: string; events: number }>;
      return rows.map((r) => ({ institutionKey: r.institution_key, events: r.events }));
    },

    startRefresh(sourceId: SourceId, requestedAt: string): number {
      const result = db.prepare("INSERT INTO refresh_log (source_id, requested_at, status) VALUES (?, ?, 'requested')").run(sourceId, requestedAt);
      return Number(result.lastInsertRowid);
    },

    finishRefresh(id: number, finishedAt: string, status: RefreshStatus, detail: Record<string, unknown>): void {
      db.prepare('UPDATE refresh_log SET finished_at = ?, status = ?, detail = ? WHERE id = ?').run(finishedAt, status, JSON.stringify(detail), id);
    },

    lastRefresh(sourceId: SourceId): RefreshLogEntry | null {
      const r = db.prepare('SELECT * FROM refresh_log WHERE source_id = ? ORDER BY id DESC LIMIT 1').get(sourceId) as RefreshRow | undefined;
      if (!r) return null;
      return {
        id: r.id,
        sourceId: r.source_id,
        requestedAt: r.requested_at,
        finishedAt: r.finished_at,
        status: r.status as RefreshStatus,
        detail: JSON.parse(r.detail) as Record<string, unknown>,
      };
    },

    listSourceIds(): SourceId[] {
      return (db.prepare('SELECT id FROM sources ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id);
    },

    retireSourcesExcept(activeIds: SourceId[]): SourceId[] {
      const rows = db.prepare('SELECT id FROM sources WHERE active = 1').all() as Array<{ id: string }>;
      const retired = rows.map((r) => r.id).filter((id) => !activeIds.includes(id));
      for (const id of retired) db.prepare('UPDATE sources SET active = 0 WHERE id = ?').run(id);
      return retired;
    },

    listFreshness(): Freshness[] {
      const rows = db.prepare('SELECT f.* FROM freshness f JOIN sources s ON s.id = f.source_id WHERE s.active = 1 ORDER BY f.source_id, f.institution').all() as unknown as FreshnessRow[];
      return rows.map((r) => ({
        sourceId: r.source_id,
        institution: r.institution,
        lastUpdatedAt: r.last_updated_at,
        observedAt: r.observed_at,
        ...(r.quota_exhausted === 1 ? { quotaExhausted: true } : {}),
        consentExpiresAt: r.consent_expires_at,
        nextSyncAt: r.next_sync_at,
      }));
    },

    upsertSourceAccounts(sourceId: SourceId, accounts: SourceAccount[], seenAt: string): void {
      const statement = db.prepare(
        `INSERT INTO source_accounts (source_id, external_id, external_item_id, institution, kind, name, last4, balance,
           credit_limit, available_limit, minimum_payment, due_date, invested_balance, account_number, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source_id, external_id) DO UPDATE SET
           external_item_id = excluded.external_item_id, institution = excluded.institution, kind = excluded.kind,
           name = excluded.name, last4 = COALESCE(excluded.last4, last4), balance = excluded.balance,
           credit_limit = COALESCE(excluded.credit_limit, credit_limit),
           available_limit = COALESCE(excluded.available_limit, available_limit),
           minimum_payment = COALESCE(excluded.minimum_payment, minimum_payment),
           due_date = COALESCE(excluded.due_date, due_date), invested_balance = excluded.invested_balance,
           account_number = COALESCE(excluded.account_number, account_number), last_seen_at = excluded.last_seen_at`,
      );
      inTransaction(() => {
        for (const a of accounts) {
          statement.run(sourceId, a.externalId, a.externalItemId, a.institution, a.kind, a.name, a.last4, a.balance,
            a.creditLimit, a.availableLimit, a.minimumPayment, a.dueDate, a.investedBalance ?? null, a.accountNumber ?? null, seenAt, seenAt);
        }
      });
    },

    upsertSourceTransactions(sourceId: SourceId, transactions: SourceTransaction[], seenAt: string): void {
      const statement = db.prepare(
        `INSERT INTO source_transactions (source_id, external_id, account_external_id, occurred_at, amount, description,
           description_raw, status, installment_number, installment_total, category, first_seen_at, last_seen_at,
           operation, mcc, payer_hash, payer_last4, payer_name, receiver_hash, receiver_last4, receiver_name, payer_kind, receiver_kind, currency, foreign_amount, foreign_converted, bill_id, bill_forecast)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source_id, external_id) DO UPDATE SET
           account_external_id = excluded.account_external_id, occurred_at = excluded.occurred_at,
           amount = excluded.amount, description = excluded.description, description_raw = excluded.description_raw,
           status = excluded.status, installment_number = excluded.installment_number,
           installment_total = excluded.installment_total, category = excluded.category,
           last_seen_at = excluded.last_seen_at,
           operation = COALESCE(excluded.operation, operation), mcc = COALESCE(excluded.mcc, mcc),
           payer_hash = COALESCE(excluded.payer_hash, payer_hash), payer_last4 = COALESCE(excluded.payer_last4, payer_last4),
           payer_name = COALESCE(excluded.payer_name, payer_name), receiver_hash = COALESCE(excluded.receiver_hash, receiver_hash),
           receiver_last4 = COALESCE(excluded.receiver_last4, receiver_last4), receiver_name = COALESCE(excluded.receiver_name, receiver_name),
           payer_kind = COALESCE(excluded.payer_kind, payer_kind), receiver_kind = COALESCE(excluded.receiver_kind, receiver_kind),
           currency = excluded.currency, foreign_amount = excluded.foreign_amount, foreign_converted = excluded.foreign_converted,
           bill_id = COALESCE(excluded.bill_id, bill_id), bill_forecast = COALESCE(excluded.bill_forecast, bill_forecast)`,
      );
      inTransaction(() => {
        for (const t of transactions) {
          const p = t.parties;
          statement.run(sourceId, t.externalId, t.accountExternalId, t.occurredAt, t.amount, t.description,
            t.descriptionRaw, t.status, t.installment?.number ?? null, t.installment?.total ?? null, t.category,
            seenAt, seenAt, p?.operation ?? null, p?.mcc ?? null, p?.payer?.hash ?? null, p?.payer?.last4 ?? null,
            p?.payer?.name ?? null, p?.receiver?.hash ?? null, p?.receiver?.last4 ?? null, p?.receiver?.name ?? null, p?.payer?.kind ?? null, p?.receiver?.kind ?? null, p?.foreign?.currency ?? null, p?.foreign?.amount ?? null, p?.foreign ? (p.foreign.converted ? 1 : 0) : null, p?.billId ?? null, p?.billForecast ?? null);
        }
      });
    },

    upsertSourceBills(sourceId: SourceId, bills: SourceBill[], seenAt: string): void {
      const statement = db.prepare(
        `INSERT INTO source_bills (source_id, external_id, account_external_id, due_date, closing_date, total,
           minimum_payment, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source_id, external_id) DO UPDATE SET
           account_external_id = excluded.account_external_id, due_date = excluded.due_date,
           closing_date = excluded.closing_date, total = excluded.total, minimum_payment = excluded.minimum_payment,
           last_seen_at = excluded.last_seen_at`,
      );
      inTransaction(() => {
        for (const b of bills) {
          statement.run(sourceId, b.externalId, b.accountExternalId, b.dueDate, b.closingDate, b.total,
            b.minimumPayment, seenAt, seenAt);
        }
      });
    },

    replaceSourceInvestments(sourceId: SourceId, readItemIds: string[], investments: SourceInvestment[], seenAt: string): void {
      const insert = db.prepare(
        `INSERT INTO source_investments (source_id, external_id, external_item_id, institution, type, subtype, name, code, balance,
           amount_original, quantity, purchase_date, due_date, reference_date, status, rate_type, rate, first_seen_at, last_seen_at, trade_cost)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source_id, external_id) DO UPDATE SET
           external_item_id = excluded.external_item_id, institution = excluded.institution, type = excluded.type, subtype = excluded.subtype,
           name = excluded.name, code = excluded.code, balance = excluded.balance, amount_original = excluded.amount_original,
           quantity = excluded.quantity, purchase_date = excluded.purchase_date, due_date = excluded.due_date,
           reference_date = excluded.reference_date, status = excluded.status, rate_type = excluded.rate_type, rate = excluded.rate,
           trade_cost = CASE WHEN ? THEN source_investments.trade_cost ELSE excluded.trade_cost END, last_seen_at = excluded.last_seen_at`,
      );
      inTransaction(() => {
        for (const i of investments) {
          insert.run(sourceId, i.externalId, i.externalItemId, i.institution, i.type, i.subtype, i.name, i.code, i.balance,
            i.amountOriginal, i.quantity, i.purchaseDate, i.dueDate, i.referenceDate, i.status, i.rateType, i.rate, seenAt, seenAt, i.tradeCost ?? null, i.tradeCost === undefined ? 1 : 0);
        }
        // A position the institution no longer lists is gone, but only for institutions that were read this time.
        for (const itemId of readItemIds) db.prepare('DELETE FROM source_investments WHERE source_id = ? AND external_item_id = ? AND last_seen_at < ?').run(sourceId, itemId, seenAt);
      });
    },

    pruneSourceInvestmentsExcept(sourceId: SourceId, itemIds: string[]): number {
      if (itemIds.length === 0) return 0;
      const marks = itemIds.map(() => '?').join(', ');
      return Number(db.prepare(`DELETE FROM source_investments WHERE source_id = ? AND (external_item_id IS NULL OR external_item_id NOT IN (${marks}))`).run(sourceId, ...itemIds).changes);
    },

    replaceSourceLoans(sourceId: SourceId, readItemIds: string[], loans: SourceLoan[], seenAt: string): void {
      const insert = db.prepare(
        `INSERT INTO source_loans (source_id, external_id, external_item_id, institution, product_name, kind, type, contract_amount,
           total_installments, paid_installments, due_installments, past_due_installments, outstanding, remaining_total, next_installment,
           first_due, due_date, contract_date, cet, amortization, reference_date, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source_id, external_id) DO UPDATE SET
           external_item_id = excluded.external_item_id, institution = excluded.institution, product_name = excluded.product_name,
           kind = excluded.kind, type = excluded.type, contract_amount = excluded.contract_amount, total_installments = excluded.total_installments,
           paid_installments = excluded.paid_installments, due_installments = excluded.due_installments,
           past_due_installments = excluded.past_due_installments, outstanding = excluded.outstanding, remaining_total = excluded.remaining_total,
           next_installment = excluded.next_installment, first_due = excluded.first_due, due_date = excluded.due_date,
           contract_date = excluded.contract_date, cet = excluded.cet, amortization = excluded.amortization,
           reference_date = excluded.reference_date, last_seen_at = excluded.last_seen_at`,
      );
      inTransaction(() => {
        for (const l of loans) {
          insert.run(sourceId, l.externalId, l.externalItemId, l.institution, l.productName, l.kind, l.type, l.contractAmount,
            l.totalInstallments, l.paidInstallments, l.dueInstallments, l.pastDueInstallments, l.outstanding, l.remainingTotal,
            l.nextInstallment, l.firstDue, l.dueDate, l.contractDate, l.cet, l.amortization, l.referenceDate, seenAt, seenAt);
        }
        // A contract the institution no longer lists is settled, but only for institutions that were read this time.
        for (const itemId of readItemIds) db.prepare('DELETE FROM source_loans WHERE source_id = ? AND external_item_id = ? AND last_seen_at < ?').run(sourceId, itemId, seenAt);
      });
    },

    pruneSourceLoansExcept(sourceId: SourceId, itemIds: string[]): number {
      if (itemIds.length === 0) return 0;
      const marks = itemIds.map(() => '?').join(', ');
      return Number(db.prepare(`DELETE FROM source_loans WHERE source_id = ? AND (external_item_id IS NULL OR external_item_id NOT IN (${marks}))`).run(sourceId, ...itemIds).changes);
    },

    listSourceLoans(): StoredSourceLoan[] {
      const rows = db.prepare('SELECT * FROM source_loans ORDER BY institution, product_name, external_id').all() as unknown as Array<Record<string, string | number | null>>;
      return rows.map((r) => ({
        sourceId: r.source_id as SourceId,
        externalId: r.external_id as string,
        externalItemId: r.external_item_id as string | null,
        institution: r.institution as string,
        productName: r.product_name as string,
        kind: r.kind as string,
        type: r.type as string | null,
        contractAmount: r.contract_amount as number | null,
        totalInstallments: r.total_installments as number | null,
        paidInstallments: r.paid_installments as number | null,
        dueInstallments: r.due_installments as number | null,
        pastDueInstallments: r.past_due_installments as number | null,
        outstanding: r.outstanding as number | null,
        remainingTotal: r.remaining_total as number | null,
        nextInstallment: r.next_installment as number | null,
        firstDue: r.first_due as string | null,
        dueDate: r.due_date as string | null,
        contractDate: r.contract_date as string | null,
        cet: r.cet as number | null,
        amortization: r.amortization as string | null,
        referenceDate: r.reference_date as string | null,
        firstSeenAt: r.first_seen_at as string,
        lastSeenAt: r.last_seen_at as string,
      }));
    },

    savePositionSnapshot(day: string): number {
      // What is saved is what the app shows: positions two sources report for one account count once, and hidden ones not at all.
      // The day is written whole and at once: a later sync of the same day replaces the earlier one, so a position that changed
      // source (or went away) during the day does not stay behind next to its replacement, and a copy of the database taken
      // while a sync runs never holds half a day.
      const hidden = new Set((db.prepare('SELECT source_id, external_id FROM investment_prefs WHERE hidden = 1').all() as Array<{ source_id: string; external_id: string }>).map((r) => `${r.source_id}:${r.external_id}`));
      const { kept, aliases } = mergePositions(this.listSourceInvestments(), SOURCE_PRIORITY);
      const insert = db.prepare('INSERT INTO position_snapshots (day, source_id, external_id, institution, balance, amount_original, quantity, code, reference_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      let saved = 0;
      inTransaction(() => {
        db.prepare('DELETE FROM position_snapshots WHERE day = ?').run(day);
        for (const p of kept) {
          if (p.balance <= 0 || (p.status !== null && p.status !== 'ACTIVE') || hidden.has(positionId(p)) || (aliases.get(positionId(p)) ?? []).some((a) => hidden.has(a))) continue;
          insert.run(day, p.sourceId, p.externalId, p.institution, p.balance, p.amountOriginal, p.quantity, p.code, p.referenceDate);
          saved += 1;
        }
      });
      return saved;
    },

    listPositionSnapshots(): Array<{ day: string; sourceId: string; externalId: string; institution: string; code: string | null; referenceDate: string | null; balance: number; quantity: number | null }> {
      const rows = db.prepare('SELECT day, source_id, external_id, institution, code, reference_date, balance, quantity FROM position_snapshots ORDER BY day, source_id, external_id').all() as unknown as Array<{ day: string; source_id: string; external_id: string; institution: string; code: string | null; reference_date: string | null; balance: number; quantity: number | null }>;
      return rows.map((r) => ({ day: r.day, sourceId: r.source_id, externalId: r.external_id, institution: r.institution, code: r.code, referenceDate: r.reference_date, balance: r.balance, quantity: r.quantity }));
    },

    positionHistory(): Array<{ day: string; total: number; institutions: Record<string, number> }> {
      const rows = db.prepare('SELECT day, institution, SUM(balance) AS balance FROM position_snapshots GROUP BY day, institution ORDER BY day').all() as unknown as Array<{ day: string; institution: string; balance: number }>;
      const byDay = new Map<string, { day: string; total: number; institutions: Record<string, number> }>();
      for (const r of rows) {
        const entry = byDay.get(r.day) ?? { day: r.day, total: 0, institutions: {} };
        entry.total += r.balance;
        entry.institutions[r.institution] = r.balance;
        byDay.set(r.day, entry);
      }
      return [...byDay.values()];
    },

    retainFreshness(sourceId: SourceId, institutions: string[]): number {
      if (institutions.length === 0) return 0;
      const marks = institutions.map(() => '?').join(', ');
      return Number(db.prepare(`DELETE FROM freshness WHERE source_id = ? AND institution NOT IN (${marks})`).run(sourceId, ...institutions).changes);
    },

    listSourceInvestments(): StoredSourceInvestment[] {
      const rows = db.prepare('SELECT * FROM source_investments ORDER BY institution, name, external_id').all() as unknown as Array<Record<string, string | number | null>>;
      return rows.map((r) => ({
        sourceId: r.source_id as SourceId,
        externalId: r.external_id as string,
        externalItemId: r.external_item_id as string | null,
        institution: r.institution as string,
        type: r.type as string,
        subtype: r.subtype as string | null,
        name: r.name as string,
        code: r.code as string | null,
        balance: r.balance as number,
        amountOriginal: r.amount_original as number | null,
        tradeCost: r.trade_cost as number | null,
        quantity: r.quantity as number | null,
        purchaseDate: r.purchase_date as string | null,
        dueDate: r.due_date as string | null,
        referenceDate: r.reference_date as string | null,
        status: r.status as string | null,
        rateType: r.rate_type as string | null,
        rate: r.rate as number | null,
        firstSeenAt: r.first_seen_at as string,
        lastSeenAt: r.last_seen_at as string,
      }));
    },

    listSourceAccounts(sourceId: SourceId): StoredSourceAccount[] {
      const rows = db.prepare('SELECT * FROM source_accounts WHERE source_id = ? ORDER BY external_id').all(sourceId) as unknown as SourceAccountRow[];
      return rows.map((r) => ({
        sourceId: r.source_id,
        externalId: r.external_id,
        externalItemId: r.external_item_id,
        institution: r.institution,
        kind: r.kind as AccountKind,
        name: r.name,
        last4: r.last4,
        balance: r.balance,
        creditLimit: r.credit_limit,
        availableLimit: r.available_limit,
        minimumPayment: r.minimum_payment,
        dueDate: r.due_date,
        investedBalance: r.invested_balance,
        accountNumber: r.account_number ?? null,
        firstSeenAt: r.first_seen_at,
        lastSeenAt: r.last_seen_at,
      }));
    },

    listSourceTransactions(sourceId: SourceId): StoredSourceTransaction[] {
      const rows = db.prepare('SELECT * FROM source_transactions WHERE source_id = ? ORDER BY occurred_at, external_id').all(sourceId) as unknown as SourceTransactionRow[];
      return rows.map((r) => ({
        sourceId: r.source_id,
        externalId: r.external_id,
        accountExternalId: r.account_external_id,
        occurredAt: r.occurred_at,
        amount: r.amount,
        description: r.description,
        descriptionRaw: r.description_raw,
        status: r.status as TransactionStatus,
        installment: r.installment_number !== null && r.installment_total !== null
          ? { number: r.installment_number, total: r.installment_total }
          : null,
        category: r.category,
        ...partiesOfRow(r),
        firstSeenAt: r.first_seen_at,
        lastSeenAt: r.last_seen_at,
      }));
    },

    setSourceTransactionAmount(sourceId: SourceId, externalId: string, amount: number): void {
      db.prepare('UPDATE source_transactions SET amount = ? WHERE source_id = ? AND external_id = ?').run(amount, sourceId, externalId);
    },

    setSourceTransactionParties(sourceId: SourceId, externalId: string, parties: Parties): void {
      db.prepare(
        `UPDATE source_transactions SET operation = ?, mcc = ?, payer_hash = ?, payer_last4 = ?, payer_name = ?,
           receiver_hash = ?, receiver_last4 = ?, receiver_name = ?, payer_kind = ?, receiver_kind = ?, currency = ?, foreign_amount = ?, foreign_converted = ?, bill_id = ?, bill_forecast = ? WHERE source_id = ? AND external_id = ?`,
      ).run(parties.operation, parties.mcc, parties.payer?.hash ?? null, parties.payer?.last4 ?? null, parties.payer?.name ?? null,
        parties.receiver?.hash ?? null, parties.receiver?.last4 ?? null, parties.receiver?.name ?? null, parties.payer?.kind ?? null, parties.receiver?.kind ?? null, parties.foreign?.currency ?? null, parties.foreign?.amount ?? null, parties.foreign ? (parties.foreign.converted ? 1 : 0) : null, parties.billId ?? null, parties.billForecast ?? null, sourceId, externalId);
    },

    listSnapshots(sourceId: SourceId, endpointPrefix: string): Snapshot[] {
      const rows = db.prepare('SELECT * FROM raw_snapshots WHERE source_id = ? AND endpoint LIKE ? ORDER BY fetched_at, id').all(sourceId, `${endpointPrefix.replace(/[%_]/g, '')}%`) as unknown as SnapshotRow[];
      return rows.map((row) => ({ id: row.id, sourceId: row.source_id, endpoint: row.endpoint, fetchedAt: row.fetched_at, httpStatus: row.http_status, body: JSON.parse(row.body) as unknown, sha256: row.sha256 }));
    },

    listSourceBills(sourceId: SourceId): StoredSourceBill[] {
      const rows = db.prepare('SELECT * FROM source_bills WHERE source_id = ? ORDER BY due_date, external_id').all(sourceId) as unknown as SourceBillRow[];
      return rows.map((r) => ({
        sourceId: r.source_id,
        externalId: r.external_id,
        accountExternalId: r.account_external_id,
        dueDate: r.due_date,
        closingDate: r.closing_date,
        total: r.total,
        minimumPayment: r.minimum_payment,
        firstSeenAt: r.first_seen_at,
        lastSeenAt: r.last_seen_at,
      }));
    },

    replaceCanonicalAccounts(accounts: CanonicalAccount[], groups: LimitGroup[], builtAt: string): void {
      inTransaction(() => {
        // Which account each source record belonged to before this rebuild. The id of an account is a hash of its kind,
        // institution and name, so renaming a connection gives the same bank account a new id. What the owner attached to
        // the old id (hidden flag, paid bills, typed-in transactions, goals) has to follow the records to the new one.
        const before = new Map<string, string>();
        for (const r of db.prepare("SELECT source_id, external_id, account_id FROM account_source_refs WHERE role = 'member'").all() as Array<{ source_id: string; external_id: string; account_id: string }>) {
          before.set(`${r.source_id}|${r.external_id}`, r.account_id);
        }
        db.exec('DELETE FROM account_source_refs');
        db.exec('DELETE FROM accounts');
        db.exec('DELETE FROM limit_groups');
        const insertGroup = db.prepare('INSERT INTO limit_groups (id, institution, credit_limit) VALUES (?, ?, ?)');
        for (const g of groups) insertGroup.run(g.id, g.institution, g.creditLimit);
        const insertAccount = db.prepare(
          `INSERT INTO accounts (id, institution, kind, name, last4, balance, balance_source_id, balance_as_of,
             credit_limit, available_limit, minimum_payment, due_date, invested_balance, limit_group_id, built_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const insertRef = db.prepare('INSERT INTO account_source_refs (source_id, external_id, account_id, role) VALUES (?, ?, ?, ?)');
        for (const a of accounts) {
          insertAccount.run(a.id, a.institution, a.kind, a.name, a.last4, a.balance, a.balanceSourceId, a.balanceAsOf,
            a.creditLimit, a.availableLimit, a.minimumPayment, a.dueDate, a.investedBalance ?? null, a.limitGroupId, builtAt);
          for (const r of a.refs) insertRef.run(r.sourceId, r.externalId, a.id, r.role);
        }
        const newIds = new Set(accounts.map((a) => a.id));
        const moved = new Map<string, string>();
        for (const a of accounts) {
          for (const r of a.refs) {
            const old = r.role === 'member' ? before.get(`${r.sourceId}|${r.externalId}`) : undefined;
            if (old !== undefined && old !== a.id && !newIds.has(old) && !moved.has(old)) moved.set(old, a.id);
          }
        }
        for (const [old, next] of moved) {
          // INSERT-style moves: when the new id already has its own row the old one is dropped, so the newer choice wins.
          db.prepare('UPDATE OR IGNORE account_prefs SET account_id = ? WHERE account_id = ?').run(next, old);
          db.prepare('DELETE FROM account_prefs WHERE account_id = ?').run(old);
          db.prepare('UPDATE OR IGNORE cycle_overrides SET account_id = ? WHERE account_id = ?').run(next, old);
          db.prepare('DELETE FROM cycle_overrides WHERE account_id = ?').run(old);
          db.prepare('UPDATE manual_transactions SET account_id = ? WHERE account_id = ?').run(next, old);
          db.prepare("UPDATE goals SET track_ref = ? WHERE track = 'account' AND track_ref = ?").run(next, old);
        }
      });
    },

    listCanonicalAccounts(): CanonicalAccount[] {
      const rows = db.prepare('SELECT * FROM accounts ORDER BY institution, kind, name').all() as unknown as CanonicalAccountRow[];
      const refRows = db.prepare("SELECT * FROM account_source_refs ORDER BY account_id, CASE role WHEN 'member' THEN 0 ELSE 1 END, source_id, external_id").all() as unknown as RefRow[];
      const refsByAccount = new Map<string, AccountRef[]>();
      for (const r of refRows) {
        const list = refsByAccount.get(r.account_id) ?? [];
        list.push({ sourceId: r.source_id, externalId: r.external_id, role: r.role as AccountRef['role'] });
        refsByAccount.set(r.account_id, list);
      }
      return rows.map((r) => ({
        id: r.id,
        institution: r.institution,
        kind: r.kind as AccountKind,
        name: r.name,
        last4: r.last4,
        balance: r.balance,
        balanceSourceId: r.balance_source_id,
        balanceAsOf: r.balance_as_of,
        creditLimit: r.credit_limit,
        availableLimit: r.available_limit,
        minimumPayment: r.minimum_payment,
        dueDate: r.due_date,
        investedBalance: r.invested_balance,
        limitGroupId: r.limit_group_id,
        refs: refsByAccount.get(r.id) ?? [],
      }));
    },

    listLimitGroups(): LimitGroup[] {
      const rows = db.prepare('SELECT * FROM limit_groups ORDER BY id').all() as unknown as LimitGroupRow[];
      const members = db.prepare('SELECT id, limit_group_id FROM accounts WHERE limit_group_id IS NOT NULL ORDER BY id').all() as unknown as Array<{ id: string; limit_group_id: string }>;
      return rows.map((g) => ({
        id: g.id,
        institution: g.institution,
        creditLimit: g.credit_limit,
        memberIds: members.filter((m) => m.limit_group_id === g.id).map((m) => m.id),
      }));
    },

    replaceCanonicalTransactions(transactions: CanonicalTransaction[], links: TransactionLink[], builtAt: string): void {
      inTransaction(() => {
        db.exec('DELETE FROM transaction_links');
        db.exec('DELETE FROM transactions');
        const insertTx = db.prepare(
          `INSERT INTO transactions (id, account_id, occurred_at, amount, description, description_raw, status,
             installment_number, installment_total, category, state, excluded, built_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const t of transactions) {
          insertTx.run(t.id, t.accountId, t.occurredAt, t.amount, t.description, t.descriptionRaw, t.status,
            t.installment?.number ?? null, t.installment?.total ?? null, t.category, t.state, t.excluded ? 1 : 0, builtAt);
        }
        const insertLink = db.prepare('INSERT INTO transaction_links (source_id, external_id, transaction_id, match_pass) VALUES (?, ?, ?, ?)');
        for (const l of links) insertLink.run(l.sourceId, l.externalId, l.transactionId, l.matchPass);
      });
    },

    listCanonicalTransactions(options: { accountId?: string; includeExcluded?: boolean } = {}): CanonicalTransaction[] {
      const where: string[] = [];
      const params: string[] = [];
      if (options.accountId !== undefined) {
        where.push('account_id = ?');
        params.push(options.accountId);
      }
      if (!options.includeExcluded) where.push('excluded = 0');
      const sql = `SELECT * FROM transactions${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY occurred_at DESC, id`;
      const rows = db.prepare(sql).all(...params) as unknown as TransactionRow[];
      const linkRows = db.prepare('SELECT source_id, transaction_id FROM transaction_links ORDER BY match_pass, source_id').all() as unknown as Array<{ source_id: string; transaction_id: string }>;
      const sourcesByTx = new Map<string, string[]>();
      for (const l of linkRows) sourcesByTx.set(l.transaction_id, [...(sourcesByTx.get(l.transaction_id) ?? []), l.source_id]);
      return rows.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        occurredAt: r.occurred_at,
        amount: r.amount,
        description: r.description,
        descriptionRaw: r.description_raw,
        status: r.status as TransactionStatus,
        installment: r.installment_number !== null && r.installment_total !== null ? { number: r.installment_number, total: r.installment_total } : null,
        category: r.category,
        state: r.state as TransactionState,
        sourceIds: sourcesByTx.get(r.id) ?? [],
        excluded: r.excluded === 1,
      }));
    },

    syncFindings(findings: Finding[], now: string): void {
      inTransaction(() => {
        const upsert = db.prepare(
          `INSERT INTO reconciliation_findings (id, kind, severity, account_id, transaction_id, summary, details, opened_at, last_seen_at, resolved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
           ON CONFLICT (id) DO UPDATE SET
             severity = excluded.severity, summary = excluded.summary, details = excluded.details,
             last_seen_at = excluded.last_seen_at,
             opened_at = CASE WHEN reconciliation_findings.resolved_at IS NULL THEN reconciliation_findings.opened_at ELSE excluded.opened_at END,
             resolved_at = NULL`,
        );
        for (const f of findings) upsert.run(f.id, f.kind, f.severity, f.accountId, f.transactionId, f.summary, JSON.stringify(f.details), now, now);
        db.prepare('UPDATE reconciliation_findings SET resolved_at = ? WHERE resolved_at IS NULL AND last_seen_at <> ?').run(now, now);
      });
    },

    listFindings(options: { includeResolved?: boolean } = {}): StoredFinding[] {
      const sql = `SELECT * FROM reconciliation_findings${options.includeResolved ? '' : ' WHERE resolved_at IS NULL'} ORDER BY severity DESC, kind, id`;
      const rows = db.prepare(sql).all() as unknown as FindingRow[];
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind as Finding['kind'],
        severity: r.severity as Finding['severity'],
        accountId: r.account_id ?? '',
        transactionId: r.transaction_id ?? '',
        summary: r.summary,
        details: JSON.parse(r.details) as Record<string, unknown>,
        openedAt: r.opened_at,
        lastSeenAt: r.last_seen_at,
        resolvedAt: r.resolved_at,
      }));
    },

    createSession(tokenHash: string, createdAt: string, expiresAt: string, strength: SessionStrength = 'password', deviceId: string | null = null): void {
      db.prepare('INSERT INTO auth_sessions (token_hash, created_at, expires_at, strength, device_id) VALUES (?, ?, ?, ?, ?)').run(tokenHash, createdAt, expiresAt, strength, deviceId);
    },

    getSession(tokenHash: string, now: string): SessionInfo | null {
      const row = db.prepare('SELECT strength, device_id, created_at FROM auth_sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, now) as { strength: string; device_id: string | null; created_at: string } | undefined;
      return row ? { strength: row.strength as SessionStrength, deviceId: row.device_id, createdAt: row.created_at } : null;
    },

    listPasskeys(): PasskeyRecord[] {
      const rows = db.prepare('SELECT * FROM auth_passkeys ORDER BY created_at').all() as Array<{ credential_id: string; name: string; public_key: string; alg: number; sign_count: number; transports: string; created_at: string; last_used_at: string | null }>;
      return rows.map((r) => ({ credentialId: r.credential_id, name: r.name, publicKey: r.public_key, alg: r.alg, signCount: r.sign_count, transports: JSON.parse(r.transports) as string[], createdAt: r.created_at, lastUsedAt: r.last_used_at }));
    },

    addPasskey(p: PasskeyRecord): void {
      db.prepare('INSERT INTO auth_passkeys (credential_id, name, public_key, alg, sign_count, transports, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(p.credentialId, p.name, p.publicKey, p.alg, p.signCount, JSON.stringify(p.transports), p.createdAt, p.lastUsedAt);
    },

    updatePasskeyUse(credentialId: string, signCount: number, usedAt: string): void {
      db.prepare('UPDATE auth_passkeys SET sign_count = ?, last_used_at = ? WHERE credential_id = ?').run(signCount, usedAt, credentialId);
    },

    deletePasskey(credentialId: string): boolean {
      return Number(db.prepare('DELETE FROM auth_passkeys WHERE credential_id = ?').run(credentialId).changes) === 1;
    },

    addDevice(d: DeviceRecord): void {
      db.prepare('INSERT INTO auth_devices (id, token_hash, name, created_at, last_used_at, expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(d.id, d.tokenHash, d.name, d.createdAt, d.lastUsedAt, d.expiresAt, d.absoluteExpiresAt);
    },

    findDevice(tokenHash: string, now: string) {
      const r = db.prepare('SELECT * FROM auth_devices WHERE (token_hash = ? OR prev_token_hash = ?) AND expires_at > ? AND absolute_expires_at > ?').get(tokenHash, tokenHash, now, now) as { id: string; token_hash: string; name: string; created_at: string; last_used_at: string; expires_at: string; absolute_expires_at: string; rotated_at: string | null } | undefined;
      return r
        ? { id: r.id, tokenHash: r.token_hash, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at, absoluteExpiresAt: r.absolute_expires_at, via: r.token_hash === tokenHash ? ('current' as const) : ('previous' as const), rotatedAt: r.rotated_at }
        : null;
    },

    replaceDeviceToken(id: string, tokenHash: string, usedAt: string, expiresAt: string): void {
      db.prepare('UPDATE auth_devices SET prev_token_hash = token_hash, rotated_at = ?, token_hash = ?, last_used_at = ?, expires_at = ? WHERE id = ?').run(usedAt, tokenHash, usedAt, expiresAt, id);
    },

    setSessionDevice(sessionTokenHash: string, deviceId: string): void {
      db.prepare('UPDATE auth_sessions SET device_id = ? WHERE token_hash = ?').run(deviceId, sessionTokenHash);
    },

    listDevices(now: string): DeviceRecord[] {
      const rows = db.prepare('SELECT * FROM auth_devices WHERE expires_at > ? AND absolute_expires_at > ? ORDER BY created_at').all(now, now) as Array<{ id: string; token_hash: string; name: string; created_at: string; last_used_at: string; expires_at: string; absolute_expires_at: string }>;
      return rows.map((r) => ({ id: r.id, tokenHash: r.token_hash, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at, absoluteExpiresAt: r.absolute_expires_at }));
    },

    deleteDevice(id: string): boolean {
      return Number(db.prepare('DELETE FROM auth_devices WHERE id = ?').run(id).changes) === 1;
    },

    deleteSessionsOfDevice(deviceId: string): void {
      db.prepare('DELETE FROM auth_sessions WHERE device_id = ?').run(deviceId);
    },

    hasValidSession(tokenHash: string, now: string): boolean {
      return db.prepare('SELECT 1 FROM auth_sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, now) !== undefined;
    },

    deleteSession(tokenHash: string): void {
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
    },

    purgeExpiredSessions(now: string): void {
      db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
    },

    isRecoveryCodeUsed(codeHash: string): boolean {
      return db.prepare('SELECT 1 FROM auth_used_recovery WHERE code_hash = ?').get(codeHash) !== undefined;
    },

    useRecoveryCode(codeHash: string, usedAt: string): boolean {
      const result = db.prepare('INSERT OR IGNORE INTO auth_used_recovery (code_hash, used_at) VALUES (?, ?)').run(codeHash, usedAt);
      return Number(result.changes) === 1;
    },

    getAuthState(key: string): string | null {
      const row = db.prepare('SELECT value FROM auth_state WHERE key = ?').get(key) as { value: string } | undefined;
      return row ? row.value : null;
    },

    setAuthState(key: string, value: string): void {
      db.prepare('INSERT INTO auth_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
    },

    listHiddenAccountIds(): Set<string> {
      const rows = db.prepare('SELECT account_id FROM account_prefs WHERE hidden = 1').all() as Array<{ account_id: string }>;
      return new Set(rows.map((r) => r.account_id));
    },

    listInvestmentAccountIds(): Set<string> {
      const rows = db.prepare('SELECT account_id FROM account_prefs WHERE investment = 1').all() as Array<{ account_id: string }>;
      return new Set(rows.map((r) => r.account_id));
    },

    setAccountInvestment(accountId: string, investment: boolean, now: string): void {
      db.prepare('INSERT INTO account_prefs (account_id, hidden, investment, updated_at) VALUES (?, 0, ?, ?) ON CONFLICT(account_id) DO UPDATE SET investment = excluded.investment, updated_at = excluded.updated_at').run(accountId, investment ? 1 : 0, now);
    },

    markInvestmentAccountIfUnset(accountId: string, now: string): void {
      db.prepare('INSERT INTO account_prefs (account_id, hidden, investment, updated_at) VALUES (?, 0, 1, ?) ON CONFLICT(account_id) DO NOTHING').run(accountId, now);
    },

    setAccountHidden(accountId: string, hidden: boolean, now: string): void {
      db.prepare('INSERT INTO account_prefs (account_id, hidden, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET hidden = excluded.hidden, updated_at = excluded.updated_at').run(accountId, hidden ? 1 : 0, now);
    },

    listHiddenInvestmentKeys(): Set<string> {
      const rows = db.prepare('SELECT source_id, external_id FROM investment_prefs WHERE hidden = 1').all() as Array<{ source_id: string; external_id: string }>;
      return new Set(rows.map((r) => `${r.source_id}:${r.external_id}`));
    },

    listInvestmentCosts(): Map<string, { cost: number; quantity: number | null }> {
      const rows = db.prepare('SELECT source_id, external_id, manual_cost, manual_quantity FROM investment_prefs WHERE manual_cost IS NOT NULL').all() as Array<{ source_id: string; external_id: string; manual_cost: number; manual_quantity: number | null }>;
      return new Map(rows.map((r) => [`${r.source_id}:${r.external_id}`, { cost: r.manual_cost, quantity: r.manual_quantity }]));
    },

    setInvestmentCost(sourceId: SourceId, externalId: string, cost: number | null, quantity: number | null, now: string): void {
      db.prepare('INSERT INTO investment_prefs (source_id, external_id, hidden, manual_cost, manual_quantity, updated_at) VALUES (?, ?, 0, ?, ?, ?) ON CONFLICT(source_id, external_id) DO UPDATE SET manual_cost = excluded.manual_cost, manual_quantity = excluded.manual_quantity, updated_at = excluded.updated_at').run(sourceId, externalId, cost, cost === null ? null : quantity, now);
    },

    setInvestmentHidden(sourceId: SourceId, externalId: string, hidden: boolean, now: string): void {
      db.prepare('INSERT INTO investment_prefs (source_id, external_id, hidden, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(source_id, external_id) DO UPDATE SET hidden = excluded.hidden, updated_at = excluded.updated_at').run(sourceId, externalId, hidden ? 1 : 0, now);
    },

    listAllTransactionLinks(): Array<{ sourceId: SourceId; externalId: string; transactionId: string }> {
      return (db.prepare('SELECT source_id, external_id, transaction_id FROM transaction_links').all() as Array<{ source_id: string; external_id: string; transaction_id: string }>).map((r) => ({ sourceId: r.source_id, externalId: r.external_id, transactionId: r.transaction_id }));
    },

    listTransactionLinks(transactionId: string): Array<{ sourceId: SourceId; externalId: string; matchPass: number }> {
      const rows = db.prepare('SELECT source_id, external_id, match_pass FROM transaction_links WHERE transaction_id = ? ORDER BY match_pass, source_id').all(transactionId) as Array<{ source_id: string; external_id: string; match_pass: number }>;
      return rows.map((r) => ({ sourceId: r.source_id, externalId: r.external_id, matchPass: r.match_pass }));
    },

    listCategoryOverrides(): Map<string, string> {
      const rows = db
        .prepare('SELECT l.transaction_id AS id, o.category AS category FROM transaction_links l JOIN category_overrides o ON o.source_id = l.source_id AND o.external_id = l.external_id ORDER BY o.updated_at')
        .all() as Array<{ id: string; category: string }>;
      return new Map(rows.map((r) => [r.id, r.category]));
    },

    setCategoryOverride(transactionId: string, category: string | null, now: string): void {
      inTransaction(() => {
        const links = db.prepare('SELECT source_id, external_id FROM transaction_links WHERE transaction_id = ?').all(transactionId) as Array<{ source_id: string; external_id: string }>;
        for (const l of links) {
          if (category === null) db.prepare('DELETE FROM category_overrides WHERE source_id = ? AND external_id = ?').run(l.source_id, l.external_id);
          else db.prepare('INSERT INTO category_overrides (source_id, external_id, category, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(source_id, external_id) DO UPDATE SET category = excluded.category, updated_at = excluded.updated_at').run(l.source_id, l.external_id, category, now);
        }
      });
    },

    listTransactionOverrides(): Map<string, TransactionOverride> {
      const rows = db
        .prepare('SELECT l.transaction_id AS id, o.status AS status, o.cycle_key AS cycle_key FROM transaction_links l JOIN transaction_overrides o ON o.source_id = l.source_id AND o.external_id = l.external_id ORDER BY o.updated_at')
        .all() as Array<{ id: string; status: 'pending' | 'posted' | null; cycle_key: string | null }>;
      return new Map(rows.map((r) => [r.id, { status: r.status, cycleKey: r.cycle_key }]));
    },

    listTransactionNames(): Map<string, TransactionName> {
      const rows = db
        .prepare('SELECT l.transaction_id AS id, o.name AS name, o.updated_at AS updated_at FROM transaction_links l JOIN transaction_names o ON o.source_id = l.source_id AND o.external_id = l.external_id ORDER BY o.updated_at')
        .all() as Array<{ id: string; name: string; updated_at: string }>;
      return new Map(rows.map((r) => [r.id, { name: r.name, updatedAt: r.updated_at }]));
    },

    setTransactionName(transactionId: string, name: string | null, now: string): void {
      inTransaction(() => {
        const links = db.prepare('SELECT source_id, external_id FROM transaction_links WHERE transaction_id = ?').all(transactionId) as Array<{ source_id: string; external_id: string }>;
        for (const l of links) writeName(l.source_id, l.external_id, name, now);
      });
    },

    recordChoice(sourceId: string, externalId: string): RecordChoice {
      const category = db.prepare('SELECT category FROM category_overrides WHERE source_id = ? AND external_id = ?').get(sourceId, externalId) as { category: string } | undefined;
      const ignored = db.prepare('SELECT 1 AS yes FROM ignored_records WHERE source_id = ? AND external_id = ?').get(sourceId, externalId);
      const name = db.prepare('SELECT name FROM transaction_names WHERE source_id = ? AND external_id = ?').get(sourceId, externalId) as { name: string } | undefined;
      return { category: category?.category ?? null, ignored: ignored !== undefined, name: name?.name ?? null };
    },

    setRecordChoice(sourceId: string, externalId: string, patch: Partial<RecordChoice>, now: string): void {
      inTransaction(() => {
        if ('category' in patch) {
          if (patch.category === null || patch.category === undefined) db.prepare('DELETE FROM category_overrides WHERE source_id = ? AND external_id = ?').run(sourceId, externalId);
          else db.prepare('INSERT INTO category_overrides (source_id, external_id, category, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(source_id, external_id) DO UPDATE SET category = excluded.category, updated_at = excluded.updated_at').run(sourceId, externalId, patch.category, now);
        }
        if ('ignored' in patch) {
          if (patch.ignored) db.prepare('INSERT OR IGNORE INTO ignored_records (source_id, external_id, ignored_at) VALUES (?, ?, ?)').run(sourceId, externalId, now);
          else db.prepare('DELETE FROM ignored_records WHERE source_id = ? AND external_id = ?').run(sourceId, externalId);
        }
        if ('name' in patch) writeName(sourceId, externalId, patch.name ?? null, now);
      });
    },

    setTransactionOverride(transactionId: string, patch: Partial<TransactionOverride>, now: string): void {
      inTransaction(() => {
        const links = db.prepare('SELECT source_id, external_id FROM transaction_links WHERE transaction_id = ?').all(transactionId) as Array<{ source_id: string; external_id: string }>;
        for (const l of links) {
          const current = db.prepare('SELECT status, cycle_key FROM transaction_overrides WHERE source_id = ? AND external_id = ?').get(l.source_id, l.external_id) as { status: string | null; cycle_key: string | null } | undefined;
          const status = 'status' in patch ? (patch.status ?? null) : (current?.status ?? null);
          const cycleKey = 'cycleKey' in patch ? (patch.cycleKey ?? null) : (current?.cycle_key ?? null);
          if (status === null && cycleKey === null) db.prepare('DELETE FROM transaction_overrides WHERE source_id = ? AND external_id = ?').run(l.source_id, l.external_id);
          else db.prepare('INSERT INTO transaction_overrides (source_id, external_id, status, cycle_key, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(source_id, external_id) DO UPDATE SET status = excluded.status, cycle_key = excluded.cycle_key, updated_at = excluded.updated_at').run(l.source_id, l.external_id, status, cycleKey, now);
        }
      });
    },

    listIncome(): IncomeItem[] {
      const rows = db.prepare('SELECT id, name, amount, day_of_month, non_business_rule, from_month, until_month FROM income_items ORDER BY day_of_month, id').all() as Array<{ id: number; name: string; amount: number; day_of_month: number; non_business_rule: NonBusinessRule; from_month: string | null; until_month: string | null }>;
      return rows.map((r) => ({ id: r.id, name: r.name, amount: r.amount, dayOfMonth: r.day_of_month, nonBusinessRule: r.non_business_rule, fromMonth: r.from_month, untilMonth: r.until_month }));
    },

    saveIncome(item: Omit<IncomeItem, 'id'> & { id?: number }, now: string): number {
      if (item.id !== undefined) {
        db.prepare('UPDATE income_items SET name = ?, amount = ?, day_of_month = ?, non_business_rule = ?, from_month = ?, until_month = ?, updated_at = ? WHERE id = ?').run(item.name, item.amount, item.dayOfMonth, item.nonBusinessRule, item.fromMonth, item.untilMonth, now, item.id);
        return item.id;
      }
      return Number(db.prepare('INSERT INTO income_items (name, amount, day_of_month, non_business_rule, from_month, until_month, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(item.name, item.amount, item.dayOfMonth, item.nonBusinessRule, item.fromMonth, item.untilMonth, now, now).lastInsertRowid);
    },

    deleteIncome(id: number): boolean {
      return Number(db.prepare('DELETE FROM income_items WHERE id = ?').run(id).changes) > 0;
    },

    listBillEdits(): Map<string, BillEdit> {
      const rows = db.prepare('SELECT account_id, cycle_key, total, closing_date, due_date, status FROM bill_edits').all() as Array<{ account_id: string; cycle_key: string; total: number | null; closing_date: string | null; due_date: string | null; status: 'paid' | 'unpaid' | null }>;
      return new Map(rows.map((r) => [`${r.account_id}|${r.cycle_key}`, { total: r.total, closingDate: r.closing_date, dueDate: r.due_date, status: r.status }]));
    },

    setBillEdit(accountId: string, cycleKey: string, edit: BillEdit | null, now: string): void {
      if (edit === null || (edit.total === null && edit.closingDate === null && edit.dueDate === null && edit.status === null)) db.prepare('DELETE FROM bill_edits WHERE account_id = ? AND cycle_key = ?').run(accountId, cycleKey);
      else db.prepare('INSERT INTO bill_edits (account_id, cycle_key, total, closing_date, due_date, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(account_id, cycle_key) DO UPDATE SET total = excluded.total, closing_date = excluded.closing_date, due_date = excluded.due_date, status = excluded.status, updated_at = excluded.updated_at').run(accountId, cycleKey, edit.total, edit.closingDate, edit.dueDate, edit.status, now);
    },

    listReversalLinks(): Array<{ chargeId: string; refundId: string; linked: boolean }> {
      const rows = db
        .prepare(
          `SELECT DISTINCT lc.transaction_id AS charge_id, lr.transaction_id AS refund_id, r.linked AS linked
             FROM reversal_links r
             JOIN transaction_links lc ON lc.source_id = r.charge_source AND lc.external_id = r.charge_external
             JOIN transaction_links lr ON lr.source_id = r.refund_source AND lr.external_id = r.refund_external
            ORDER BY r.updated_at`,
        )
        .all() as Array<{ charge_id: string; refund_id: string; linked: number }>;
      return rows.map((r) => ({ chargeId: r.charge_id, refundId: r.refund_id, linked: r.linked === 1 }));
    },

    listReversalRows(records: Array<{ sourceId: string; externalId: string }>): ReversalRow[] {
      const rows = db.prepare('SELECT charge_source, charge_external, refund_source, refund_external, linked FROM reversal_links ORDER BY charge_source, charge_external, refund_source, refund_external').all() as Array<{ charge_source: string; charge_external: string; refund_source: string; refund_external: string; linked: number }>;
      const wanted = new Set(records.map((r) => `${r.sourceId}|${r.externalId}`));
      return rows
        .filter((r) => wanted.has(`${r.charge_source}|${r.charge_external}`) || wanted.has(`${r.refund_source}|${r.refund_external}`))
        .map((r) => ({ chargeSource: r.charge_source, chargeExternal: r.charge_external, refundSource: r.refund_source, refundExternal: r.refund_external, linked: r.linked === 1 }));
    },

    setReversalRow(row: Omit<ReversalRow, 'linked'>, linked: boolean | null, now: string): void {
      if (linked === null) db.prepare('DELETE FROM reversal_links WHERE charge_source = ? AND charge_external = ? AND refund_source = ? AND refund_external = ?').run(row.chargeSource, row.chargeExternal, row.refundSource, row.refundExternal);
      else db.prepare('INSERT INTO reversal_links (charge_source, charge_external, refund_source, refund_external, linked, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(charge_source, charge_external, refund_source, refund_external) DO UPDATE SET linked = excluded.linked, updated_at = excluded.updated_at').run(row.chargeSource, row.chargeExternal, row.refundSource, row.refundExternal, linked ? 1 : 0, now);
    },

    setReversalLink(chargeId: string, refundId: string, linked: boolean | null, now: string): boolean {
      const first = (id: string) => db.prepare('SELECT source_id, external_id FROM transaction_links WHERE transaction_id = ? ORDER BY source_id, external_id LIMIT 1').get(id) as { source_id: string; external_id: string } | undefined;
      const charge = first(chargeId);
      const refund = first(refundId);
      if (!charge || !refund) return false;
      inTransaction(() => {
        // One refund returns one purchase: a new choice replaces the older links of either side.
        if (linked === true) {
          db.prepare('DELETE FROM reversal_links WHERE linked = 1 AND ((charge_source = ? AND charge_external = ?) OR (refund_source = ? AND refund_external = ?))').run(charge.source_id, charge.external_id, refund.source_id, refund.external_id);
        }
        if (linked === null) db.prepare('DELETE FROM reversal_links WHERE charge_source = ? AND charge_external = ? AND refund_source = ? AND refund_external = ?').run(charge.source_id, charge.external_id, refund.source_id, refund.external_id);
        else db.prepare('INSERT INTO reversal_links (charge_source, charge_external, refund_source, refund_external, linked, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(charge_source, charge_external, refund_source, refund_external) DO UPDATE SET linked = excluded.linked, updated_at = excluded.updated_at').run(charge.source_id, charge.external_id, refund.source_id, refund.external_id, linked ? 1 : 0, now);
      });
      return true;
    },

    listCategoryRules(): Map<string, string> {
      const rows = db.prepare('SELECT match_key, category FROM category_rules').all() as Array<{ match_key: string; category: string }>;
      return new Map(rows.map((r) => [r.match_key, r.category]));
    },

    setCategoryRule(matchKey: string, category: string | null, now: string): void {
      if (category === null) db.prepare('DELETE FROM category_rules WHERE match_key = ?').run(matchKey);
      else db.prepare('INSERT INTO category_rules (match_key, category, updated_at) VALUES (?, ?, ?) ON CONFLICT(match_key) DO UPDATE SET category = excluded.category, updated_at = excluded.updated_at').run(matchKey, category, now);
    },

    listCategoryAliases(): Map<string, string> {
      return new Map((db.prepare('SELECT from_name, to_name FROM category_aliases').all() as Array<{ from_name: string; to_name: string }>).map((r) => [r.from_name, r.to_name]));
    },

    setCategoryAlias(from: string, to: string | null, now: string): void {
      if (to === null) db.prepare('DELETE FROM category_aliases WHERE from_name = ?').run(from);
      else db.prepare('INSERT INTO category_aliases (from_name, to_name, updated_at) VALUES (?, ?, ?) ON CONFLICT (from_name) DO UPDATE SET to_name = excluded.to_name, updated_at = excluded.updated_at').run(from, to, now);
    },

    renameBudgetCategory(from: string, to: string): void {
      inTransaction(() => {
        db.prepare("UPDATE OR IGNORE budgets SET name = ? WHERE scope = 'category' AND name = ?").run(to, from);
        db.prepare("DELETE FROM budgets WHERE scope = 'category' AND name = ?").run(from);
      });
    },

    listCategoryParents(): Map<string, string> {
      return new Map((db.prepare('SELECT category, parent FROM category_parents').all() as Array<{ category: string; parent: string }>).map((r) => [r.category, r.parent]));
    },

    setCategoryParent(category: string, parent: string | null, now: string): void {
      if (parent === null) db.prepare('DELETE FROM category_parents WHERE category = ?').run(category);
      else db.prepare('INSERT INTO category_parents (category, parent, updated_at) VALUES (?, ?, ?) ON CONFLICT(category) DO UPDATE SET parent = excluded.parent, updated_at = excluded.updated_at').run(category, parent, now);
    },

    listChatConversations(): ChatConversation[] {
      const rows = db.prepare('SELECT id, title, created_at, updated_at FROM chat_conversations ORDER BY updated_at DESC, id DESC').all() as Array<{ id: number; title: string; created_at: string; updated_at: string }>;
      return rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at }));
    },

    createChatConversation(title: string, now: string): number {
      return Number(db.prepare('INSERT INTO chat_conversations (title, created_at, updated_at) VALUES (?, ?, ?)').run(title, now, now).lastInsertRowid);
    },

    deleteChatConversation(id: number): void {
      inTransaction(() => {
        db.prepare('DELETE FROM ai_changes WHERE conversation_id = ?').run(id);
        db.prepare('DELETE FROM chat_messages WHERE conversation_id = ?').run(id);
        db.prepare('DELETE FROM chat_conversations WHERE id = ?').run(id);
      });
    },

    listChatMessages(conversationId: number): ChatMessage[] {
      const rows = db.prepare('SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY id').all(conversationId) as Array<{ id: number; conversation_id: number; role: 'user' | 'assistant'; content: string; steps: string | null; model: string | null; cost_usd: number | null; created_at: string }>;
      return rows.map((r) => ({ id: r.id, conversationId: r.conversation_id, role: r.role, content: r.content, steps: r.steps ? (JSON.parse(r.steps) as ChatMessage['steps']) : null, model: r.model, costUsd: r.cost_usd, createdAt: r.created_at }));
    },

    addChatMessage(m: Omit<ChatMessage, 'id'>): number {
      const info = db.prepare('INSERT INTO chat_messages (conversation_id, role, content, steps, model, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(m.conversationId, m.role, m.content, m.steps ? JSON.stringify(m.steps) : null, m.model, m.costUsd, m.createdAt);
      db.prepare('UPDATE chat_conversations SET updated_at = ? WHERE id = ?').run(m.createdAt, m.conversationId);
      return Number(info.lastInsertRowid);
    },

    addChatChange(c: Omit<ChatChange, 'id'>): number {
      const info = db.prepare('INSERT INTO ai_changes (conversation_id, message_id, tool, label, count, args_json, before_json, after_json, status, destructive, undoable, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        c.conversationId, c.messageId, c.tool, c.label, c.count, JSON.stringify(c.args ?? null), c.before === undefined ? null : JSON.stringify(c.before), c.after === undefined ? null : JSON.stringify(c.after), c.status, c.destructive ? 1 : 0, c.undoable ? 1 : 0, c.createdAt, c.resolvedAt,
      );
      return Number(info.lastInsertRowid);
    },

    listChatChanges(conversationId: number): ChatChange[] {
      return (db.prepare('SELECT * FROM ai_changes WHERE conversation_id = ? ORDER BY id').all(conversationId) as unknown as ChangeRow[]).map(changeOf);
    },

    getChatChange(id: number): ChatChange | null {
      const row = db.prepare('SELECT * FROM ai_changes WHERE id = ?').get(id) as unknown as ChangeRow | undefined;
      return row ? changeOf(row) : null;
    },

    updateChatChange(id: number, patch: { status: ChangeStatus; resolvedAt: string | null; after?: unknown; args?: unknown; label?: string; count?: number; before?: unknown }): void {
      const json = (v: unknown) => JSON.stringify(v ?? null);
      db.prepare('UPDATE ai_changes SET status = ?, resolved_at = ?, after_json = CASE WHEN ? THEN ? ELSE after_json END, before_json = CASE WHEN ? THEN ? ELSE before_json END, args_json = CASE WHEN ? THEN ? ELSE args_json END, label = COALESCE(?, label), count = COALESCE(?, count) WHERE id = ?').run(
        patch.status, patch.resolvedAt, 'after' in patch ? 1 : 0, json(patch.after), 'before' in patch ? 1 : 0, json(patch.before), 'args' in patch ? 1 : 0, json(patch.args), patch.label ?? null, patch.count ?? null, id,
      );
    },

    linkChatChanges(ids: number[], messageId: number): void {
      inTransaction(() => {
        for (const id of ids) db.prepare('UPDATE ai_changes SET message_id = ? WHERE id = ?').run(messageId, id);
      });
    },

    listGoals(): Goal[] {
      const rows = db.prepare('SELECT * FROM goals ORDER BY archived, target_day IS NULL, target_day, id').all() as Array<{ id: number; name: string; target: number; target_day: string | null; track: Goal['track']; track_ref: string | null; saved: number; initial: number; created_day: string; archived: number }>;
      return rows.map((r) => ({ id: r.id, name: r.name, target: r.target, targetDay: r.target_day, track: r.track, trackRef: r.track_ref, saved: r.saved, initial: r.initial, createdDay: r.created_day, archived: r.archived === 1 }));
    },

    saveGoal(goal: Omit<Goal, 'id'> & { id?: number }): Goal {
      if (goal.id === undefined) {
        const info = db.prepare('INSERT INTO goals (name, target, target_day, track, track_ref, saved, initial, created_day, archived) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(goal.name, goal.target, goal.targetDay, goal.track, goal.trackRef, goal.saved, goal.initial, goal.createdDay, goal.archived ? 1 : 0);
        return { ...goal, id: Number(info.lastInsertRowid) };
      }
      db.prepare('UPDATE goals SET name = ?, target = ?, target_day = ?, track = ?, track_ref = ?, saved = ?, initial = ?, archived = ? WHERE id = ?').run(goal.name, goal.target, goal.targetDay, goal.track, goal.trackRef, goal.saved, goal.initial, goal.archived ? 1 : 0, goal.id);
      return { ...goal, id: goal.id };
    },

    deleteGoal(id: number): void {
      db.prepare('DELETE FROM goals WHERE id = ?').run(id);
    },

    listRecurringIgnored(): Set<string> {
      return new Set((db.prepare('SELECT key FROM recurring_ignored').all() as Array<{ key: string }>).map((r) => r.key));
    },

    listRecurringMarks(): Map<string, 'subscription' | 'recurring'> {
      return new Map((db.prepare('SELECT key, label FROM recurring_marks').all() as Array<{ key: string; label: 'subscription' | 'recurring' }>).map((r) => [r.key, r.label]));
    },

    setRecurringMark(key: string, label: 'subscription' | 'recurring' | null, now: string): void {
      if (label === null) db.prepare('DELETE FROM recurring_marks WHERE key = ?').run(key);
      else db.prepare('INSERT INTO recurring_marks (key, label, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET label = excluded.label, updated_at = excluded.updated_at').run(key, label, now);
    },

    setRecurringIgnored(key: string, ignored: boolean, now: string): void {
      if (ignored) db.prepare('INSERT OR IGNORE INTO recurring_ignored (key, created_at) VALUES (?, ?)').run(key, now);
      else db.prepare('DELETE FROM recurring_ignored WHERE key = ?').run(key);
    },

    listRecurringOverrides(): Map<string, RecurringOverride> {
      const rows = db.prepare('SELECT key, name, amount, day_of_month FROM recurring_overrides').all() as Array<{ key: string; name: string | null; amount: number | null; day_of_month: number | null }>;
      return new Map(rows.map((r) => [r.key, { name: r.name, amount: r.amount, dayOfMonth: r.day_of_month }]));
    },

    setRecurringOverride(key: string, override: RecurringOverride | null, now: string): void {
      if (override === null) db.prepare('DELETE FROM recurring_overrides WHERE key = ?').run(key);
      else db.prepare('INSERT INTO recurring_overrides (key, name, amount, day_of_month, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET name = excluded.name, amount = excluded.amount, day_of_month = excluded.day_of_month, updated_at = excluded.updated_at').run(key, override.name, override.amount, override.dayOfMonth, now);
    },

    listCommitments(): Commitment[] {
      const rows = db.prepare('SELECT id, day, amount, direction, description, category, account_id, match_text, cancelled FROM commitments ORDER BY day, id').all() as Array<{ id: number; day: string; amount: number; direction: 'in' | 'out'; description: string; category: string | null; account_id: string | null; match_text: string | null; cancelled: number }>;
      return rows.map((r) => ({ id: r.id, day: r.day, amount: r.amount, direction: r.direction, description: r.description, category: r.category, accountId: r.account_id, matchText: r.match_text, cancelled: r.cancelled === 1 }));
    },

    saveCommitment(c, now): Commitment {
      if (c.id === undefined) {
        const info = db.prepare('INSERT INTO commitments (day, amount, direction, description, category, account_id, match_text, cancelled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(c.day, c.amount, c.direction, c.description, c.category, c.accountId, c.matchText, c.cancelled ? 1 : 0, now, now);
        return { ...c, id: Number(info.lastInsertRowid) };
      }
      db.prepare('UPDATE commitments SET day = ?, amount = ?, direction = ?, description = ?, category = ?, account_id = ?, match_text = ?, cancelled = ?, updated_at = ? WHERE id = ?').run(c.day, c.amount, c.direction, c.description, c.category, c.accountId, c.matchText, c.cancelled ? 1 : 0, now, c.id);
      return { ...c, id: c.id };
    },

    deleteCommitment(id): boolean {
      return Number(db.prepare('DELETE FROM commitments WHERE id = ?').run(id).changes) > 0;
    },

    listManualTransactions(): ManualTransaction[] {
      const rows = db.prepare('SELECT id, account_id, day, amount, description, category, notes FROM manual_transactions ORDER BY day, id').all() as Array<{ id: number; account_id: string; day: string; amount: number; description: string; category: string | null; notes: string | null }>;
      return rows.map((r) => ({ id: r.id, accountId: r.account_id, day: r.day, amount: r.amount, description: r.description, category: r.category, notes: r.notes }));
    },

    saveManualTransaction(t: Omit<ManualTransaction, 'id'> & { id?: number }, now: string): ManualTransaction {
      if (t.id === undefined) {
        const info = db.prepare('INSERT INTO manual_transactions (account_id, day, amount, description, category, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(t.accountId, t.day, t.amount, t.description, t.category, t.notes, now, now);
        return { ...t, id: Number(info.lastInsertRowid) };
      }
      db.prepare('UPDATE manual_transactions SET account_id = ?, day = ?, amount = ?, description = ?, category = ?, notes = ?, updated_at = ? WHERE id = ?').run(t.accountId, t.day, t.amount, t.description, t.category, t.notes, now, t.id);
      return { ...t, id: t.id };
    },

    deleteManualTransaction(id: number): void {
      db.prepare('DELETE FROM manual_transactions WHERE id = ?').run(id);
    },

    listLoans(): Loan[] {
      const rows = db.prepare('SELECT id, name, account_id, principal, total, installments, first_due, taken_on, interest_manual_id FROM loans ORDER BY first_due, id').all() as Array<{ id: number; name: string; account_id: string; principal: number; total: number; installments: number; first_due: string; taken_on: string; interest_manual_id: number | null }>;
      return rows.map((r) => ({ id: r.id, name: r.name, accountId: r.account_id, principal: r.principal, total: r.total, installments: r.installments, firstDue: r.first_due, takenOn: r.taken_on, interestManualId: r.interest_manual_id }));
    },

    saveLoan(loan: Omit<Loan, 'id'> & { id?: number }, now: string): Loan {
      if (loan.id === undefined) {
        const info = db.prepare('INSERT INTO loans (name, account_id, principal, total, installments, first_due, taken_on, interest_manual_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(loan.name, loan.accountId, loan.principal, loan.total, loan.installments, loan.firstDue, loan.takenOn, loan.interestManualId, now);
        return { ...loan, id: Number(info.lastInsertRowid) };
      }
      db.prepare('UPDATE loans SET name = ?, account_id = ?, principal = ?, total = ?, installments = ?, first_due = ?, taken_on = ?, interest_manual_id = ? WHERE id = ?').run(loan.name, loan.accountId, loan.principal, loan.total, loan.installments, loan.firstDue, loan.takenOn, loan.interestManualId, loan.id);
      return { ...loan, id: loan.id };
    },

    deleteLoan(id: number): void {
      db.prepare('DELETE FROM loans WHERE id = ?').run(id);
    },

    listAssets(): ManualAsset[] {
      const assets = db.prepare('SELECT id, name, kind, archived FROM assets ORDER BY name').all() as Array<{ id: number; name: string; kind: 'asset' | 'liability'; archived: number }>;
      const values = db.prepare('SELECT asset_id, day, value FROM asset_values ORDER BY day').all() as Array<{ asset_id: number; day: string; value: number }>;
      return assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind, archived: a.archived === 1, values: values.filter((v) => v.asset_id === a.id).map((v) => ({ day: v.day, value: v.value })) }));
    },

    addAsset(name: string, kind: 'asset' | 'liability', now: string): number {
      return Number(db.prepare('INSERT INTO assets (name, kind, created_at) VALUES (?, ?, ?)').run(name, kind, now).lastInsertRowid);
    },

    renameAsset(id: number, name: string): void {
      db.prepare('UPDATE assets SET name = ? WHERE id = ?').run(name, id);
    },

    setAssetArchived(id: number, archived: boolean): void {
      db.prepare('UPDATE assets SET archived = ? WHERE id = ?').run(archived ? 1 : 0, id);
    },

    deleteAsset(id: number): void {
      inTransaction(() => {
        db.prepare('DELETE FROM asset_values WHERE asset_id = ?').run(id);
        db.prepare('DELETE FROM assets WHERE id = ?').run(id);
      });
    },

    setAssetValue(id: number, day: string, value: number | null): void {
      if (value === null) db.prepare('DELETE FROM asset_values WHERE asset_id = ? AND day = ?').run(id, day);
      else db.prepare('INSERT INTO asset_values (asset_id, day, value) VALUES (?, ?, ?) ON CONFLICT(asset_id, day) DO UPDATE SET value = excluded.value').run(id, day, value);
    },

    listBudgets(): BudgetRow[] {
      const rows = db.prepare('SELECT scope, name, month, amount, recurring, ended FROM budgets ORDER BY scope, name, month').all() as Array<{ scope: BudgetScope; name: string; month: string; amount: number; recurring: number; ended: number }>;
      return rows.map((r) => ({ scope: r.scope, name: r.name, month: r.month, amount: r.amount, recurring: r.recurring === 1, ended: r.ended === 1 }));
    },

    setBudget(scope: BudgetScope, name: string, month: string, amount: number | null, recurring: boolean, now: string, ended = false): void {
      if (amount === null) db.prepare('DELETE FROM budgets WHERE scope = ? AND name = ? AND month = ?').run(scope, name, month);
      else db.prepare('INSERT INTO budgets (scope, name, month, amount, recurring, ended, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(scope, name, month) DO UPDATE SET amount = excluded.amount, recurring = excluded.recurring, ended = excluded.ended, updated_at = excluded.updated_at').run(scope, name, month, amount, recurring ? 1 : 0, ended ? 1 : 0, now);
    },

    listRules(): Rule[] {
      const rows = db.prepare('SELECT * FROM rules ORDER BY priority, id').all() as Array<{ id: number; name: string; priority: number; active: number; conditions: string; actions: string }>;
      return rows.map((r) => ({ id: r.id, name: r.name, priority: r.priority, active: r.active === 1, conditions: JSON.parse(r.conditions) as Rule['conditions'], actions: JSON.parse(r.actions) as Rule['actions'] }));
    },

    saveRule(rule: Omit<Rule, 'id'> & { id?: number }, now: string): Rule {
      const conditions = JSON.stringify(rule.conditions);
      const actions = JSON.stringify(rule.actions);
      if (rule.id === undefined) {
        const info = db.prepare('INSERT INTO rules (name, priority, active, conditions, actions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(rule.name, rule.priority, rule.active ? 1 : 0, conditions, actions, now, now);
        return { ...rule, id: Number(info.lastInsertRowid) };
      }
      db.prepare('UPDATE rules SET name = ?, priority = ?, active = ?, conditions = ?, actions = ?, updated_at = ? WHERE id = ?').run(rule.name, rule.priority, rule.active ? 1 : 0, conditions, actions, now, rule.id);
      return { ...rule, id: rule.id };
    },

    deleteRule(id: number): void {
      db.prepare('DELETE FROM rules WHERE id = ?').run(id);
    },

    reorderRules(ids: number[], now: string): void {
      inTransaction(() => {
        const rest = (db.prepare('SELECT id FROM rules ORDER BY priority, id').all() as Array<{ id: number }>).map((r) => r.id).filter((id) => !ids.includes(id));
        [...ids, ...rest].forEach((id, i) => db.prepare('UPDATE rules SET priority = ?, updated_at = ? WHERE id = ?').run((i + 1) * 10, now, id));
      });
    },

    listCustomCategories(): string[] {
      return (db.prepare('SELECT name FROM custom_categories ORDER BY name').all() as Array<{ name: string }>).map((r) => r.name);
    },

    addCustomCategory(name: string, now: string): void {
      db.prepare('INSERT OR IGNORE INTO custom_categories (name, created_at) VALUES (?, ?)').run(name, now);
    },

    deleteCustomCategory(name: string): void {
      inTransaction(() => {
        db.prepare('DELETE FROM custom_categories WHERE name = ?').run(name);
        db.prepare('DELETE FROM category_parents WHERE category = ?').run(name);
        db.prepare('DELETE FROM category_overrides WHERE category = ?').run(name);
        db.prepare('DELETE FROM category_rules WHERE category = ?').run(name);
      });
    },

    listManualMapping(): ManualMapping {
      const pairs = (db.prepare('SELECT source_a, external_a, source_b, external_b FROM manual_links').all() as Array<{ source_a: string; external_a: string; source_b: string; external_b: string }>).map(
        (r): [RecordRef, RecordRef] => [{ sourceId: r.source_a, externalId: r.external_a }, { sourceId: r.source_b, externalId: r.external_b }],
      );
      const ignored = (db.prepare('SELECT source_id, external_id FROM ignored_records').all() as Array<{ source_id: string; external_id: string }>).map((r) => ({ sourceId: r.source_id, externalId: r.external_id }));
      return { pairs, ignored };
    },

    addManualLink(transactionA: string, transactionB: string, now: string, madeBy: 'user' | 'ai' = 'user'): boolean {
      const a = this.listTransactionLinks(transactionA);
      const b = this.listTransactionLinks(transactionB);
      if (a.length === 0 || b.length === 0 || a.some((x) => b.some((y) => y.sourceId === x.sourceId))) return false;
      inTransaction(() => {
        for (const x of a) {
          for (const y of b) {
            db.prepare('INSERT OR IGNORE INTO manual_links (source_a, external_a, source_b, external_b, created_at, made_by) VALUES (?, ?, ?, ?, ?, ?)').run(x.sourceId, x.externalId, y.sourceId, y.externalId, now, madeBy);
          }
        }
      });
      return true;
    },

    manualLinkMadeBy(transactionId: string): 'user' | 'ai' | null {
      const made = new Set<string>();
      for (const l of this.listTransactionLinks(transactionId)) {
        const rows = db.prepare('SELECT made_by FROM manual_links WHERE (source_a = ? AND external_a = ?) OR (source_b = ? AND external_b = ?)').all(l.sourceId, l.externalId, l.sourceId, l.externalId) as Array<{ made_by: string }>;
        for (const r of rows) made.add(r.made_by);
      }
      return made.has('user') ? 'user' : made.has('ai') ? 'ai' : null;
    },

    transactionOfRecord(sourceId: string, externalId: string): string | null {
      const row = db.prepare('SELECT transaction_id FROM transaction_links WHERE source_id = ? AND external_id = ?').get(sourceId, externalId) as { transaction_id: string } | undefined;
      return row ? row.transaction_id : null;
    },

    listAiMatches(): Map<string, AiMatch> {
      const rows = db.prepare('SELECT * FROM ai_matches').all() as Array<{ finding_id: string; verdict: string; confidence: string; action: string; model: string; sample_a: string; sample_b: string; source_a: string; external_a: string; decided_at: string }>;
      return new Map(rows.map((r) => [r.finding_id, { findingId: r.finding_id, verdict: r.verdict as AiMatch['verdict'], confidence: r.confidence as AiMatch['confidence'], action: r.action as AiMatch['action'], model: r.model, sampleA: r.sample_a, sampleB: r.sample_b, sourceA: r.source_a, externalA: r.external_a, decidedAt: r.decided_at }]));
    },

    saveAiMatch(m: AiMatch): void {
      db.prepare('INSERT INTO ai_matches (finding_id, verdict, confidence, action, model, sample_a, sample_b, source_a, external_a, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(finding_id) DO UPDATE SET verdict = excluded.verdict, confidence = excluded.confidence, action = excluded.action, model = excluded.model, decided_at = excluded.decided_at').run(
        m.findingId, m.verdict, m.confidence, m.action, m.model, m.sampleA, m.sampleB, m.sourceA, m.externalA, m.decidedAt,
      );
    },

    removeManualLinks(transactionId: string): void {
      inTransaction(() => {
        for (const l of this.listTransactionLinks(transactionId)) {
          db.prepare('DELETE FROM manual_links WHERE (source_a = ? AND external_a = ?) OR (source_b = ? AND external_b = ?)').run(l.sourceId, l.externalId, l.sourceId, l.externalId);
        }
      });
    },

    setTransactionIgnored(transactionId: string, ignored: boolean, now: string): void {
      inTransaction(() => {
        for (const l of this.listTransactionLinks(transactionId)) {
          if (ignored) db.prepare('INSERT OR IGNORE INTO ignored_records (source_id, external_id, ignored_at) VALUES (?, ?, ?)').run(l.sourceId, l.externalId, now);
          else db.prepare('DELETE FROM ignored_records WHERE source_id = ? AND external_id = ?').run(l.sourceId, l.externalId);
        }
      });
    },

    dismissFinding(findingId: string, now: string): void {
      db.prepare('INSERT OR IGNORE INTO dismissed_findings (finding_id, dismissed_at) VALUES (?, ?)').run(findingId, now);
    },

    listDismissedFindingIds(): Set<string> {
      return new Set((db.prepare('SELECT finding_id FROM dismissed_findings').all() as Array<{ finding_id: string }>).map((r) => r.finding_id));
    },

    earliestSourceTransactionAt(sourceId: SourceId, externalIds: string[]): string | null {
      let earliest: string | null = null;
      const one = db.prepare('SELECT occurred_at FROM source_transactions WHERE source_id = ? AND external_id = ?');
      for (const id of externalIds) {
        const row = one.get(sourceId, id) as { occurred_at: string } | undefined;
        if (row && (earliest === null || row.occurred_at < earliest)) earliest = row.occurred_at;
      }
      return earliest;
    },
    pruneUnseenSourceTransactions(sourceId: SourceId, accountIds: string[], from: string, to: string, seenAt: string, force = false): AccountPruneResult {
      const skipped: AccountPruneResult['skipped'] = [];
      let removed = 0;
      for (const accountId of accountIds) {
        const count = (extra: string, ...args: string[]) =>
          (db.prepare(`SELECT COUNT(*) AS n FROM source_transactions WHERE source_id = ? AND account_external_id = ? AND occurred_at >= ? AND occurred_at <= ? ${extra}`).get(sourceId, accountId, from, to, ...args) as { n: number }).n;
        const unseen = count('AND last_seen_at < ?', seenAt);
        if (unseen === 0) continue;
        const total = count('');
        // An account that came back with nothing in the window is a failed or lagging read, not proof that every record is gone.
        // Not even a forced removal clears it, because the owner's choices hang on these records.
        if (total === unseen) {
          skipped.push({ accountId, reason: 'empty', unseen });
          continue;
        }
        // More than half of an account's window gone at once is a failed or partial read, not a clean-up.
        if (!force && unseen > 5 && unseen > total / 2) {
          skipped.push({ accountId, reason: 'dropped', unseen });
          continue;
        }
        db.prepare('DELETE FROM source_transactions WHERE source_id = ? AND account_external_id = ? AND occurred_at >= ? AND occurred_at <= ? AND last_seen_at < ?').run(sourceId, accountId, from, to, seenAt);
        removed += unseen;
      }
      return { removed, skipped };
    },

    pruneUnseenSourceAccounts(sourceId: SourceId, seenAt: string, force = false): PruneResult {
      const total = (db.prepare('SELECT COUNT(*) AS n FROM source_accounts WHERE source_id = ?').get(sourceId) as { n: number }).n;
      const gone = db.prepare('SELECT external_id FROM source_accounts WHERE source_id = ? AND last_seen_at < ?').all(sourceId, seenAt) as Array<{ external_id: string }>;
      if (gone.length === 0) return { removed: 0, skipped: false };
      // Losing most accounts in one read means the read was incomplete (or every connection was swapped): leave them for a person to judge.
      // Even a forced removal keeps at least one account: a read that lists none is a failed read.
      if (gone.length === total || (!force && gone.length >= total / 2)) return { removed: 0, skipped: true };
      inTransaction(() => {
        for (const { external_id } of gone) {
          db.prepare('DELETE FROM source_transactions WHERE source_id = ? AND account_external_id = ?').run(sourceId, external_id);
          db.prepare('DELETE FROM source_bills WHERE source_id = ? AND account_external_id = ?').run(sourceId, external_id);
          db.prepare('DELETE FROM source_accounts WHERE source_id = ? AND external_id = ?').run(sourceId, external_id);
        }
      });
      return { removed: gone.length, skipped: false };
    },

    deleteSourceBillRecords(sourceId: SourceId, billId: string): { transactions: number; bills: number } {
      let transactions = 0;
      let bills = 0;
      inTransaction(() => {
        transactions = Number(db.prepare('DELETE FROM source_transactions WHERE source_id = ? AND bill_id = ?').run(sourceId, billId).changes);
        bills = Number(db.prepare('DELETE FROM source_bills WHERE source_id = ? AND external_id = ?').run(sourceId, billId).changes);
      });
      return { transactions, bills };
    },

    deleteSourceAccounts(sourceId, externalIds): number {
      let removed = 0;
      inTransaction(() => {
        for (const id of externalIds) {
          db.prepare('DELETE FROM source_transactions WHERE source_id = ? AND account_external_id = ?').run(sourceId, id);
          db.prepare('DELETE FROM source_bills WHERE source_id = ? AND account_external_id = ?').run(sourceId, id);
          removed += Number(db.prepare('DELETE FROM source_accounts WHERE source_id = ? AND external_id = ?').run(sourceId, id).changes);
        }
      });
      return removed;
    },

    purgeSourceItemProducts(sourceId, itemId, products): number {
      let removed = 0;
      inTransaction(() => {
        const kinds = [...(products.includes('accounts') ? ["'checking'", "'savings'"] : []), ...(products.includes('cards') ? ["'credit_card'"] : [])];
        if (kinds.length > 0) {
          const ids = db.prepare(`SELECT external_id FROM source_accounts WHERE source_id = ? AND external_item_id = ? AND kind IN (${kinds.join(', ')})`).all(sourceId, itemId) as Array<{ external_id: string }>;
          for (const { external_id } of ids) {
            removed += Number(db.prepare('DELETE FROM source_transactions WHERE source_id = ? AND account_external_id = ?').run(sourceId, external_id).changes);
            removed += Number(db.prepare('DELETE FROM source_bills WHERE source_id = ? AND account_external_id = ?').run(sourceId, external_id).changes);
            removed += Number(db.prepare('DELETE FROM source_accounts WHERE source_id = ? AND external_id = ?').run(sourceId, external_id).changes);
          }
        }
        if (products.includes('investments')) removed += Number(db.prepare('DELETE FROM source_investments WHERE source_id = ? AND external_item_id = ?').run(sourceId, itemId).changes);
        if (products.includes('loans')) removed += Number(db.prepare('DELETE FROM source_loans WHERE source_id = ? AND external_item_id = ?').run(sourceId, itemId).changes);
      });
      return removed;
    },

    deleteEmptySourceAccounts(sourceId: SourceId): number {
      return Number(
        db
          .prepare(
            `DELETE FROM source_accounts WHERE source_id = ?
               AND NOT EXISTS (SELECT 1 FROM source_transactions t WHERE t.source_id = source_accounts.source_id AND t.account_external_id = source_accounts.external_id)
               AND NOT EXISTS (SELECT 1 FROM source_bills b WHERE b.source_id = source_accounts.source_id AND b.account_external_id = source_accounts.external_id)`,
          )
          .run(sourceId).changes,
      );
    },

    listBillImportAccounts(): BillImportAccount[] {
      const rows = db.prepare('SELECT * FROM bill_import_accounts ORDER BY pdf_account_external_id').all() as Array<{ pdf_account_external_id: string; target_source_id: string; target_source_account_external_id: string }>;
      return rows.map((r) => ({ pdfAccountExternalId: r.pdf_account_external_id, targetSourceId: r.target_source_id, targetExternalId: r.target_source_account_external_id }));
    },

    setBillImportAccount(pin: BillImportAccount, now: string): void {
      db.prepare(
        `INSERT INTO bill_import_accounts (pdf_account_external_id, target_source_id, target_source_account_external_id, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (pdf_account_external_id) DO UPDATE SET target_source_id = excluded.target_source_id, target_source_account_external_id = excluded.target_source_account_external_id, updated_at = excluded.updated_at`,
      ).run(pin.pdfAccountExternalId, pin.targetSourceId, pin.targetExternalId, now);
    },

    listBillImports(): BillImport[] {
      const rows = db.prepare('SELECT * FROM bill_imports ORDER BY applied_at DESC, id DESC').all() as Array<{ id: number; file_hash: string; bill_id: string; issuer: string; due_date: string; closing_date: string | null; total: number; card_finals: string; line_count: number; method: string; removed_manual: string; status: string; applied_at: string; resolved_at: string | null }>;
      return rows.map((r) => ({
        id: r.id, fileHash: r.file_hash, billId: r.bill_id, issuer: r.issuer, dueDate: r.due_date, closingDate: r.closing_date, total: r.total,
        cardFinals: JSON.parse(r.card_finals) as string[], lineCount: r.line_count, method: r.method === 'vision' ? 'vision' : 'text',
        removedManual: JSON.parse(r.removed_manual) as BillImport['removedManual'], status: r.status as BillImport['status'], appliedAt: r.applied_at, resolvedAt: r.resolved_at,
      }));
    },

    addBillImport(row: Omit<BillImport, 'id' | 'status' | 'resolvedAt'>): number {
      const result = db
        .prepare('INSERT INTO bill_imports (file_hash, bill_id, issuer, due_date, closing_date, total, card_finals, line_count, method, removed_manual, applied_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.fileHash, row.billId, row.issuer, row.dueDate, row.closingDate, row.total, JSON.stringify(row.cardFinals), row.lineCount, row.method, JSON.stringify(row.removedManual), row.appliedAt);
      return Number(result.lastInsertRowid);
    },

    setBillImportStatus(id: number, status: BillImport['status'], at: string): void {
      db.prepare('UPDATE bill_imports SET status = ?, resolved_at = ? WHERE id = ?').run(status, at, id);
    },

    listCycleOverrides(): Map<string, boolean> {
      const rows = db.prepare('SELECT account_id, cycle_key, settled FROM cycle_overrides').all() as Array<{ account_id: string; cycle_key: string; settled: number }>;
      return new Map(rows.map((r) => [`${r.account_id}|${r.cycle_key}`, r.settled === 1]));
    },

    setCycleOverride(accountId: string, cycleKey: string, settled: boolean | null, now: string): void {
      if (settled === null) db.prepare('DELETE FROM cycle_overrides WHERE account_id = ? AND cycle_key = ?').run(accountId, cycleKey);
      else db.prepare('INSERT INTO cycle_overrides (account_id, cycle_key, settled, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, cycle_key) DO UPDATE SET settled = excluded.settled, updated_at = excluded.updated_at').run(accountId, cycleKey, settled ? 1 : 0, now);
    },

    listAiCategories(): Map<string, AiCategory> {
      const rows = db.prepare('SELECT * FROM ai_categories').all() as Array<{ match_key: string; sample: string; category: string; confidence: string; status: string; model: string; taxonomy: string; decided_at: string }>;
      return new Map(rows.map((r) => [r.match_key, { matchKey: r.match_key, sample: r.sample, category: r.category, confidence: r.confidence as AiCategory['confidence'], status: r.status as AiStatus, model: r.model, taxonomy: r.taxonomy, decidedAt: r.decided_at }]));
    },

    saveAiCategory(entry: AiCategory): void {
      db.prepare('INSERT INTO ai_categories (match_key, sample, category, confidence, status, model, taxonomy, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(match_key) DO UPDATE SET sample = excluded.sample, category = excluded.category, confidence = excluded.confidence, status = excluded.status, model = excluded.model, taxonomy = excluded.taxonomy, decided_at = excluded.decided_at').run(
        entry.matchKey, entry.sample, entry.category, entry.confidence, entry.status, entry.model, entry.taxonomy, entry.decidedAt,
      );
    },

    setAiCategoryStatus(matchKey: string, status: AiStatus): void {
      db.prepare('UPDATE ai_categories SET status = ? WHERE match_key = ?').run(status, matchKey);
    },

    deleteAiCategory(matchKey: string): void {
      db.prepare('DELETE FROM ai_categories WHERE match_key = ?').run(matchKey);
    },

    deleteAiCategoriesByStatus(statuses: AiStatus[]): number {
      if (statuses.length === 0) return 0;
      return Number(db.prepare(`DELETE FROM ai_categories WHERE status IN (${statuses.map(() => '?').join(',')})`).run(...statuses).changes);
    },

    saveAllocationReport(report: Omit<StoredAllocationReport, 'appliedAt' | 'appliedSections'>): void {
      db.prepare('INSERT INTO allocation_reports (id, imported_at, report_month, base_day, profile, wealth, data) VALUES (?, ?, ?, ?, ?, ?, ?)').run(report.id, report.importedAt, report.month, report.baseDay, report.profile, report.wealth, report.data);
    },

    listAllocationReports(): StoredAllocationReport[] {
      return (db.prepare('SELECT * FROM allocation_reports ORDER BY imported_at DESC, id').all() as unknown as AllocationReportRow[]).map(toAllocationReport);
    },

    getAllocationReport(id: string): StoredAllocationReport | null {
      const row = db.prepare('SELECT * FROM allocation_reports WHERE id = ?').get(id) as AllocationReportRow | undefined;
      return row ? toAllocationReport(row) : null;
    },

    updateAllocationReportData(id: string, data: string): boolean {
      return Number(db.prepare('UPDATE allocation_reports SET data = ? WHERE id = ?').run(data, id).changes) > 0;
    },

    markAllocationReportApplied(id: string, at: string, sections: string[]): void {
      const row = db.prepare('SELECT applied_sections FROM allocation_reports WHERE id = ?').get(id) as { applied_sections: string | null } | undefined;
      if (!row) return;
      const before = row.applied_sections === null ? [] : (JSON.parse(row.applied_sections) as string[]);
      const all = [...new Set([...before, ...sections])];
      db.prepare('UPDATE allocation_reports SET applied_at = ?, applied_sections = ? WHERE id = ?').run(at, JSON.stringify(all), id);
    },

    deleteAllocationReport(id: string): boolean {
      return Number(db.prepare('DELETE FROM allocation_reports WHERE id = ?').run(id).changes) > 0;
    },

    recordAiUsage(entry: { kind: string; model: string; items: number; costUsd: number; at: string }): void {
      db.prepare('INSERT INTO ai_usage (kind, model, items, cost_usd, at, month) VALUES (?, ?, ?, ?, ?, ?)').run(entry.kind, entry.model, entry.items, entry.costUsd, entry.at, localMonth(entry.at));
    },

    aiSpent(month: string): number {
      const row = db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_usage WHERE month = ?').get(month) as { total: number };
      return row.total;
    },

    listInstallmentOverrides(): Map<string, { number: number; total: number }> {
      const rows = db.prepare('SELECT l.transaction_id AS id, o.number AS number, o.total AS total FROM transaction_links l JOIN installment_overrides o ON o.source_id = l.source_id AND o.external_id = l.external_id ORDER BY o.updated_at').all() as Array<{ id: string; number: number; total: number }>;
      return new Map(rows.map((r) => [r.id, { number: r.number, total: r.total }]));
    },

    setInstallmentOverride(transactionId: string, installment: { number: number; total: number } | null, now: string): void {
      inTransaction(() => {
        const links = db.prepare('SELECT source_id, external_id FROM transaction_links WHERE transaction_id = ?').all(transactionId) as Array<{ source_id: string; external_id: string }>;
        for (const l of links) {
          if (installment === null) db.prepare('DELETE FROM installment_overrides WHERE source_id = ? AND external_id = ?').run(l.source_id, l.external_id);
          else db.prepare('INSERT INTO installment_overrides (source_id, external_id, number, total, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(source_id, external_id) DO UPDATE SET number = excluded.number, total = excluded.total, updated_at = excluded.updated_at').run(l.source_id, l.external_id, installment.number, installment.total, now);
        }
      });
    },

    markTransactionsBilled(ids: string[]): void {
      inTransaction(() => {
        for (const id of ids) db.prepare("UPDATE transactions SET state = 'billed', excluded = 0 WHERE id = ?").run(id);
      });
    },

    changeCount(): number {
      return Number((db.prepare('SELECT total_changes() AS n').get() as { n: number | bigint }).n);
    },

    getSetting(key: string): string | null {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
      return row ? row.value : null;
    },

    setSetting(key: string, value: string, updatedAt: string): void {
      db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, value, updatedAt);
    },

    listConnections(): ConnectionRow[] {
      const rows = db.prepare('SELECT source_id, item_id, label, enabled, created_at FROM connections ORDER BY id').all() as Array<{ source_id: ConnectionSource; item_id: string; label: string; enabled: number; created_at: string }>;
      return rows.map((r) => ({ sourceId: r.source_id, itemId: r.item_id, label: r.label, enabled: r.enabled === 1, createdAt: r.created_at }));
    },

    upsertConnection(row, now): void {
      db.prepare('INSERT INTO connections (source_id, item_id, label, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source_id, item_id) DO UPDATE SET label = excluded.label, enabled = excluded.enabled, updated_at = excluded.updated_at').run(row.sourceId, row.itemId, row.label, row.enabled ? 1 : 0, now, now);
    },

    deleteConnection(sourceId, itemId): boolean {
      return Number(db.prepare('DELETE FROM connections WHERE source_id = ? AND item_id = ?').run(sourceId, itemId).changes) > 0;
    },

    purgeSource(sourceId: SourceId, apply: boolean): PurgeReport {
      const source = db.prepare('SELECT active FROM sources WHERE id = ?').get(sourceId) as { active: number } | undefined;
      if (!source) throw new Error(`unknown source: ${sourceId}`);
      // A source that is still in use would be read again at once, so it has to be retired first (its adapter removed).
      if (source.active === 1) throw new Error(`source ${sourceId} is still active; remove its adapter first`);

      const tables: Array<{ table: string; where: string; args: string[] }> = [
        { table: 'source_transactions', where: 'source_id = ?', args: [sourceId] },
        { table: 'source_accounts', where: 'source_id = ?', args: [sourceId] },
        { table: 'source_bills', where: 'source_id = ?', args: [sourceId] },
        { table: 'source_investments', where: 'source_id = ?', args: [sourceId] },
        { table: 'source_loans', where: 'source_id = ?', args: [sourceId] },
        { table: 'position_snapshots', where: 'source_id = ?', args: [sourceId] },
        { table: 'investment_prefs', where: 'source_id = ?', args: [sourceId] },
        { table: 'raw_snapshots', where: 'source_id = ?', args: [sourceId] },
        { table: 'freshness', where: 'source_id = ?', args: [sourceId] },
        { table: 'quota_events', where: 'source_id = ?', args: [sourceId] },
        { table: 'refresh_log', where: 'source_id = ?', args: [sourceId] },
        { table: 'transaction_links', where: 'source_id = ?', args: [sourceId] },
        { table: 'ignored_records', where: 'source_id = ?', args: [sourceId] },
        { table: 'manual_links', where: 'source_a = ? OR source_b = ?', args: [sourceId, sourceId] },
        { table: 'ai_matches', where: 'source_a = ?', args: [sourceId] },
        { table: 'category_overrides', where: 'source_id = ?', args: [sourceId] },
        { table: 'installment_overrides', where: 'source_id = ?', args: [sourceId] },
        { table: 'transaction_overrides', where: 'source_id = ?', args: [sourceId] },
        { table: 'transaction_names', where: 'source_id = ?', args: [sourceId] },
      ];

      // The record another source holds for the same canonical transaction, if there is one.
      const twinOf = (externalId: string) =>
        db
          .prepare('SELECT b.source_id AS source_id, b.external_id AS external_id FROM transaction_links a JOIN transaction_links b ON b.transaction_id = a.transaction_id AND b.source_id != a.source_id WHERE a.source_id = ? AND a.external_id = ? ORDER BY b.source_id LIMIT 1')
          .get(sourceId, externalId) as { source_id: string; external_id: string } | undefined;
      type Choice = { external_id: string; category?: string; number?: number; total?: number; name?: string; updated_at: string };
      const withTwin = (table: string) => (db.prepare(`SELECT * FROM ${table} WHERE source_id = ?`).all(sourceId) as unknown as Choice[]).flatMap((choice) => {
        const twin = twinOf(choice.external_id);
        return twin ? [{ choice, twin }] : [];
      });
      const categoryChoices = withTwin('category_overrides');
      const installmentChoices = withTwin('installment_overrides');
      const nameChoices = withTwin('transaction_names');

      const removed: Record<string, number> = {};
      for (const { table, where, args } of tables) removed[table] = (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...args) as { n: number }).n;

      if (apply) {
        inTransaction(() => {
          for (const { choice, twin } of categoryChoices) {
            db.prepare('INSERT OR IGNORE INTO category_overrides (source_id, external_id, category, updated_at) VALUES (?, ?, ?, ?)').run(twin.source_id, twin.external_id, choice.category!, choice.updated_at);
          }
          for (const { choice, twin } of installmentChoices) {
            db.prepare('INSERT OR IGNORE INTO installment_overrides (source_id, external_id, number, total, updated_at) VALUES (?, ?, ?, ?, ?)').run(twin.source_id, twin.external_id, choice.number!, choice.total!, choice.updated_at);
          }
          for (const { choice, twin } of nameChoices) {
            db.prepare('INSERT OR IGNORE INTO transaction_names (source_id, external_id, name, updated_at) VALUES (?, ?, ?, ?)').run(twin.source_id, twin.external_id, choice.name!, choice.updated_at);
          }
          for (const { table, where, args } of tables) db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(...args);
        });
      }
      return { sourceId, applied: apply, removed, moved: { categoryOverrides: categoryChoices.length, installmentOverrides: installmentChoices.length, names: nameChoices.length } };
    },

    pruneSnapshots(sourceId: SourceId, keepReads: number, gapMs: number): number {
      const rows = db.prepare('SELECT id, fetched_at, http_status FROM raw_snapshots WHERE source_id = ? ORDER BY fetched_at, id').all(sourceId) as Array<{ id: number; fetched_at: string; http_status: number }>;
      // A read is a run of snapshots with no long pause inside it (one sync stores many responses within a minute or two).
      type Read = { ids: number[]; ok: boolean; month: string };
      const reads: Read[] = [];
      let lastAt = Number.NEGATIVE_INFINITY;
      for (const row of rows) {
        const at = Date.parse(row.fetched_at);
        let read = reads.at(-1);
        if (!read || !(at - lastAt <= gapMs)) {
          read = { ids: [], ok: true, month: '' };
          reads.push(read);
        }
        read.ids.push(row.id);
        read.ok &&= row.http_status >= 200 && row.http_status < 300;
        read.month = row.fetched_at.slice(0, 7);
        lastAt = at;
      }
      // Only complete reads count toward what is kept, so a run of failed syncs cannot push out the last good answers.
      const good = reads.filter((r) => r.ok);
      if (good.length === 0) return 0;
      const recent = good.slice(-Math.max(1, keepReads));
      const keep = new Set<Read>(recent);
      const monthly = new Map<string, Read>();
      for (const r of good) monthly.set(r.month, r);
      for (const r of monthly.values()) keep.add(r);
      // Whatever came after the oldest kept read stays too, failed or not.
      for (let i = reads.indexOf(recent[0]!); i < reads.length; i++) keep.add(reads[i]!);
      let removed = 0;
      inTransaction(() => {
        const del = db.prepare('DELETE FROM raw_snapshots WHERE id = ?');
        for (const r of reads) {
          if (keep.has(r)) continue;
          for (const id of r.ids) removed += Number(del.run(id).changes);
        }
      });
      return removed;
    },

    reclaimSpace(now: string, minFreeShare = 0.3, minGapMs = 86_400_000): boolean {
      const pages = Number((db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count);
      const free = Number((db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count);
      if (pages === 0 || free / pages < minFreeShare) return false;
      const last = this.getSetting('last_vacuum_at');
      if (last !== null && Date.parse(now) - Date.parse(last) < minGapMs) return false;
      db.exec('VACUUM');
      this.setSetting('last_vacuum_at', now, now);
      return true;
    },

    copyTo(path: string): void {
      db.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
    },

    close(): void {
      db.close();
    },
  };
}
