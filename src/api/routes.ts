import { saveRule } from './tax-settings.ts';
import { documentsView } from './documents-cache.ts';
import { saveLot } from './lots.ts';
import { confirmChange, declineChange, messagesWithChanges, undoChange, type ChangeResult } from '../ai/analyst-actions.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { cyclesFor } from './cycles.ts';
import { transactionDetail } from './detail.ts';
import { deleteIncome, saveIncome, type IncomeResult } from './income.ts';
import { explore, type ExplorerQuery, type SortKey } from './explorer.ts';
import { acceptAll, acceptSuggestion, aiView, decide, listDecisions, rejectSuggestion, resetDecisions, type DecisionStatus } from './ai.ts';
import { forecast } from './forecast.ts';
import { ESTIMATED_PREFIX, estimatedDetail, installments } from './installments.ts';
import { createGoal, deleteGoal, listGoals, updateGoal, type GoalResult } from './goals.ts';
import { calendar } from './calendar.ts';
import { parseBalanceParams, balanceView } from './balance.ts';
import { addManual, readManual, removeManual, settleByOwner, type ManualInvestmentResult } from './manual-investments.ts';
import { allocationView, applyFill, importAssets, MAX_PLAN_AMOUNT, readPlan, savePlan, starterPlan, type AllocationResult } from './allocation.ts';
import { applyReport, compareReports, deleteReport, editReport, listReports, reportTimeline, reviewSaved } from './allocation-report.ts';
import { commitmentsView, createCommitment, deleteCommitment, updateCommitment, type CommitmentResult } from './commitments.ts';
import { add as addConn, change as changeConn, connectionsView, remove as removeConn, setProducts } from './connections.ts';
import { outlook } from './outlook.ts';
import { detectRecurring, ignoredRecurring, ignoreRecurring, linkRecurring, markRecurring, paymentCandidates, mergeRecurring, overrideRecurring } from './recurring.ts';
import { createLoan, deleteLoan, loansView, type LoanResult } from './loans.ts';
import { createManual, deleteManual, updateManual, type ManualResult } from './manual.ts';
import { compareMonths, isMonth } from './compare.ts';
import { categoryTrend } from './trends.ts';
import { benchmarkView } from './benchmarks.ts';
import { readHealth } from './sources.ts';
import { heldNotFree, setHeldFree } from './held.ts';
import { investmentsView, setMonthlyGoal } from './investments.ts';
import { proceedsView } from './proceeds.ts';
import { TAX_YEARS } from '../core/tax-rules.ts';
import { saveTaxMark } from './tax-history.ts';
import { saveTaxInputs } from './tax-calculator.ts';
import { importPayslips, removePayslip } from './payslips.ts';
import { addTrade, importTrades, removeTrade, saveOpening, type TaxTradeResult } from './tax-trades.ts';
import { defaultTaxYear, taxesView } from './taxes.ts';
import { addManualProceed, removeManualProceed, updateManualProceed, type ManualProceedResult } from './manual-proceeds.ts';
import { addAsset, deleteAsset, netWorth, setAssetValue, updateAsset, type AssetResult } from './networth.ts';
import { budgetsFor, copyBudgets, createBudgets, setBudget, suggestBudgets, type BudgetResult } from './budgets.ts';
import { acceptRuleSuggestion, dismissRuleSuggestion, suggestRules } from './rule-suggestions.ts';
import { createRule, deleteRule, exportRules, importRules, listRules, previewRule, reorderRules, updateRule, type RuleResult } from './rules.ts';
import { isDevice, isPage, loadLayout, parseLayout, saveLayout } from './layout.ts';
import { billCheck, setBillCheckDismissed } from './bill-check.ts';
import { applyBillFile, listBillImports, previewBillFile, undoBillImport, type ImportResult } from './bill-import.ts';
import { decideProposal, listProposals } from '../ai/category-proposals.ts';
import { bulkEdit, addCategory, dismissSuggestion, editBill, duplicateCandidates, joinCandidates, joinTransactions, listCategories, removeCategory, removeGroup, renameCategory, saveGroup, undoRename, separateTransaction, setCategoryParent, setCycleSettled, setTransactionInstallment, setAccountHidden, setAccountInvestment, setIgnored, setInvestmentCost, setInvestmentTerms, setInvestmentHidden, setTransactionCategory, setTransactionName, setReversal, setTransactionCycle, setTransactionStatus, type MutationResult } from './mutations.ts';
import { effectiveTransactions, type ViewOptions } from './scope.ts';
import * as views from './views.ts';

export interface ApiResult {
  status: number;
  body: unknown;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CYCLE = /^(open|\d{4}-\d{2})$/;
const STATES = ['confirmed', 'single_source', 'conflict', 'stale_pending', 'billed', 'ignored'] as const;
const SORTS: SortKey[] = ['date_desc', 'date_asc', 'amount_desc', 'amount_asc'];

function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseRange(params: URLSearchParams, now: Date): Parsed<views.DateRange> {
  const fallback = views.monthRange(now);
  const from = params.get('from') ?? fallback.from;
  const to = params.get('to') ?? localDay(now.toISOString());
  if (!isRealDay(from) || !isRealDay(to)) return { ok: false, error: 'from and to must be dates like 2026-10-27' };
  if (from > to) return { ok: false, error: 'from must not be after to' };
  return { ok: true, value: { from, to } };
}

function parseInteger(params: URLSearchParams, name: string, fallback: number | undefined, min: number, max: number): Parsed<number | undefined> {
  const raw = params.get(name);
  if (raw === null || raw === '') return { ok: true, value: fallback };
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return { ok: false, error: `${name} must be an integer from ${min} to ${max}` };
  return { ok: true, value };
}

const list = (params: URLSearchParams, name: string): string[] | undefined => {
  const all = params.getAll(name).flatMap((v) => v.split(',')).map((v) => v.trim()).filter((v) => v !== '');
  return all.length > 0 ? all : undefined;
};

/** Reads the explorer filters. A day filter is applied only when given, unlike the fixed-period views. */
export function parseExplorer(params: URLSearchParams): Parsed<ExplorerQuery> {
  const from = params.get('from') ?? undefined;
  const to = params.get('to') ?? undefined;
  if ((from !== undefined && !isRealDay(from)) || (to !== undefined && !isRealDay(to))) return { ok: false, error: 'from and to must be dates like 2026-10-27' };
  if (from !== undefined && to !== undefined && from > to) return { ok: false, error: 'from must not be after to' };
  const kind = params.get('kind') ?? 'all';
  if (kind !== 'all' && kind !== 'expense' && kind !== 'income') return { ok: false, error: 'kind must be all, expense or income' };
  const status = params.get('status') ?? undefined;
  if (status !== undefined && status !== 'pending' && status !== 'posted') return { ok: false, error: 'status must be pending or posted' };
  const states = list(params, 'state');
  if (states?.some((s) => !(STATES as readonly string[]).includes(s))) return { ok: false, error: `state must be one of ${STATES.join(', ')}` };
  const cycle = params.get('cycle') ?? undefined;
  if (cycle !== undefined && !CYCLE.test(cycle)) return { ok: false, error: 'cycle must be open or a month like 2026-10' };
  const installment = params.get('installment') ?? undefined;
  if (installment !== undefined && installment !== 'only' && installment !== 'none') return { ok: false, error: 'installment must be only or none' };
  const sort = (params.get('sort') ?? 'date_desc') as SortKey;
  if (!SORTS.includes(sort)) return { ok: false, error: `sort must be one of ${SORTS.join(', ')}` };
  const limit = parseInteger(params, 'limit', 50, 1, 500);
  const offset = parseInteger(params, 'offset', 0, 0, 1_000_000);
  const min = parseInteger(params, 'min', undefined, 0, 1_000_000_000);
  const max = parseInteger(params, 'max', undefined, 0, 1_000_000_000);
  for (const parsed of [limit, offset, min, max]) if (!parsed.ok) return parsed;
  // Category names can contain commas, so each one is its own parameter. An empty value means "no category".
  const categories = params.has('category') ? params.getAll('category') : undefined;
  return {
    ok: true,
    value: {
      from,
      to,
      accountIds: list(params, 'accountId'),
      institutions: params.has('institution') ? params.getAll('institution') : undefined,
      categories,
      kind,
      q: params.get('q') ?? undefined,
      merchant: params.get('merchant') ?? undefined,
      // Names can contain commas, so each one is its own parameter.
      origins: params.has('origin') ? params.getAll('origin') : undefined,
      sources: list(params, 'source'),
      installment,
      international: params.get('international') === 'true',
      uncategorized: params.get('uncategorized') === 'true',
      named: params.get('named') === 'true',
      refunded: params.get('refunded') === 'true',
      status,
      states: states as ExplorerQuery['states'],
      min: (min as { value?: number }).value,
      max: (max as { value?: number }).value,
      cycle,
      spendingOnly: params.get('spendingOnly') === 'true',
      netSpending: params.get('netSpending') === 'true',
      hideOwnTransfers: params.get('hideOwnTransfers') === 'true',
      hideInvestments: params.get('hideInvestments') === 'true',
      investmentsOnly: params.get('investmentsOnly') === 'true',
      recurrence: ['any', 'subscription', 'recurring'].includes(params.get('recurrence') ?? '') ? (params.get('recurrence') as 'any' | 'subscription' | 'recurring') : undefined,
      sort,
      limit: (limit as { value: number }).value,
      offset: (offset as { value: number }).value,
      includeExcluded: params.get('includeExcluded') === 'true',
      future: params.get('future') === 'true',
    },
  };
}

const resourceIs = (parts: string[], second: string): boolean => parts[2] === second;

const badRequest = (message: string): ApiResult => ({ status: 400, body: { error: 'bad_request', message } });
const methodNotAllowed = (): ApiResult => ({ status: 405, body: { error: 'method_not_allowed' } });
const fromMutation = (result: MutationResult): ApiResult => (result.ok ? { status: 200, body: { ok: true } } : { status: result.status, body: { error: result.error } });

function parseBody(body: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(body) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A row id from the path: plain digits only, so 1e0 or 0x1 cannot alias row 1. NaN when it is anything else. */
const numericId = (text: string | undefined): number => (text !== undefined && /^\d{1,15}$/.test(text) ? Number(text) : Number.NaN);

export function apiRoute(method: string, pathname: string, params: URLSearchParams, store: Store, now: Date, body = ''): ApiResult | null {
  const opts: ViewOptions = { includeHidden: params.get('includeHidden') === 'true' };
  const parts = pathname.split('/').filter(Boolean); // ['api', 'transactions', ':id', ...]
  const [, resource, id, sub] = parts;

  switch (resource) {
    case 'layout': {
      if (parts.length !== 2) return null;
      // Old clients send no device and keep the desktop layout.
      const deviceParam = params.get('device') ?? 'desktop';
      if (!isDevice(deviceParam)) return badRequest('device must be desktop or mobile');
      const pageParam = params.get('page') ?? 'dashboard';
      if (!isPage(pageParam)) return badRequest('page must be dashboard or investments');
      if (method === 'GET') return { status: 200, body: loadLayout(store, deviceParam, pageParam) };
      if (method !== 'PUT') return methodNotAllowed();
      const raw = parseBody(body);
      const layout = raw ? parseLayout(raw, deviceParam, pageParam) : null;
      if (!layout) return badRequest('layout must be { version: 2, items: [...] } with known widgets that fit the grid of the device');
      saveLayout(store, layout, now, deviceParam, pageParam);
      return { status: 200, body: layout };
    }
    case 'chat': {
      if (resourceIs(parts, 'conversations')) {
        if (parts.length === 3) return method === 'GET' ? { status: 200, body: { items: store.listChatConversations() } } : methodNotAllowed();
        const convoId = numericId(parts[3]);
        if (parts.length !== 4 || !Number.isInteger(convoId)) return null;
        if (!store.listChatConversations().some((c) => c.id === convoId)) return { status: 404, body: { error: 'not_found' } };
        if (method === 'GET') return { status: 200, body: { items: messagesWithChanges(store, now, convoId) } };
        if (method === 'DELETE') {
          store.deleteChatConversation(convoId);
          return { status: 200, body: { ok: true } };
        }
        return methodNotAllowed();
      }
      // Undo, confirm and cancel need no model: they are quick store calls, so they never wait for a question being answered.
      if (resourceIs(parts, 'changes')) {
        const changeId = numericId(parts[3]);
        const action = parts[4];
        if (parts.length !== 5 || !Number.isInteger(changeId) || (action !== 'undo' && action !== 'confirm' && action !== 'decline')) return null;
        if (method !== 'POST') return methodNotAllowed();
        const result: ChangeResult = action === 'undo' ? undoChange(store, now, changeId) : action === 'confirm' ? confirmChange(store, now, changeId) : declineChange(store, now, changeId);
        return result.ok ? { status: 200, body: { change: result.change } } : { status: result.status, body: { error: result.error, message: result.message } };
      }
      return null;
    }
    case 'goals': {
      const asResult = <T,>(r: GoalResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 2) {
        if (method === 'GET') return { status: 200, body: { items: listGoals(store, now) } };
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(createGoal(store, input, now)) : badRequest('body must be { name, target, track }');
      }
      const goalId = numericId(id);
      if (parts.length !== 3 || !Number.isInteger(goalId)) return null;
      if (method === 'DELETE') return asResult(deleteGoal(store, goalId));
      if (method !== 'PUT') return methodNotAllowed();
      const input = parseBody(body);
      return input ? asResult(updateGoal(store, goalId, input, now)) : badRequest('body must be an object');
    }
    case 'commitments': {
      const asResult = <T,>(r: CommitmentResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 2) {
        if (method === 'GET') return { status: 200, body: commitmentsView(store, now, opts) };
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(createCommitment(store, input, now)) : badRequest('body must be { day, amount, direction?, description, category?, accountId?, matchText? }');
      }
      const commitmentId = numericId(id);
      if (parts.length !== 3 || !Number.isInteger(commitmentId)) return null;
      if (method === 'DELETE') return asResult(deleteCommitment(store, commitmentId));
      if (method !== 'PUT') return methodNotAllowed();
      const input = parseBody(body);
      return input ? asResult(updateCommitment(store, commitmentId, input, now)) : badRequest('body must be an object');
    }
    case 'income': {
      const asResult = <T,>(r: IncomeResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 2) {
        if (method === 'GET') return { status: 200, body: { items: store.listIncome() } };
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(saveIncome(store, null, input, now)) : badRequest('body must be { name, amount, dayOfMonth, nonBusinessRule?, fromMonth?, untilMonth? }');
      }
      const incomeId = numericId(id);
      if (parts.length !== 3 || !Number.isInteger(incomeId)) return null;
      if (method === 'DELETE') return asResult(deleteIncome(store, incomeId));
      if (method !== 'PUT') return methodNotAllowed();
      const input = parseBody(body);
      return input ? asResult(saveIncome(store, incomeId, input, now)) : badRequest('body must be an object');
    }
    case 'recurring': {
      if (parts.length === 2) return method === 'GET' ? { status: 200, body: { items: detectRecurring(store, now, opts) } } : methodNotAllowed();
      if (parts.length === 3 && id === 'mark') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('label' in input)) return badRequest('body must be { key, label } with subscription, recurring, none or null');
        return fromMutation(markRecurring(store, input.key, input.label, now));
      }
      if (parts.length === 3 && id === 'ignored') return method === 'GET' ? { status: 200, body: { items: ignoredRecurring(store, now, opts) } } : methodNotAllowed();
      if (parts.length === 3 && id === 'override') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? fromMutation(overrideRecurring(store, input, now)) : badRequest('body must be { key, name?, amount?, dayOfMonth? }');
      }
      if (parts.length === 3 && id === 'merge') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('into' in input)) return badRequest('body must be { from, into } with into the key to merge into, or null to undo');
        return fromMutation(mergeRecurring(store, input.from, input.into, now));
      }
      if (parts.length === 3 && id === 'candidates') return method === 'GET' ? { status: 200, body: { items: paymentCandidates(store, params.get('key') ?? '', now, opts) } } : methodNotAllowed();
      if (parts.length === 3 && id === 'link') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? fromMutation(linkRecurring(store, input, now, opts)) : badRequest('body must be { key, dayOfMonth, transactionId, linked? }');
      }
      if (parts.length === 3 && id === 'ignore') {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { key, ignored }');
        return fromMutation(ignoreRecurring(store, input.key, input.ignored, now));
      }
      return null;
    }
    case 'calendar': {
      if (parts.length !== 2) return null;
      if (method !== 'GET') return methodNotAllowed();
      const month = params.get('month') ?? localDay(now.toISOString()).slice(0, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return badRequest('month must look like 2026-10');
      return { status: 200, body: calendar(store, month, now, opts) };
    }
    case 'outlook':
      if (parts.length !== 2) return null;
      return method === 'GET' ? { status: 200, body: outlook(store, now, opts) } : methodNotAllowed();
    case 'manual-transactions': {
      const asResult = <T,>(r: ManualResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 2) {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(createManual(store, input, now)) : badRequest('body must be { accountId, day, amount, description }');
      }
      if (parts.length !== 3 || id === undefined) return null;
      if (method === 'DELETE') return asResult(deleteManual(store, id, now));
      if (method !== 'PUT') return methodNotAllowed();
      const input = parseBody(body);
      return input ? asResult(updateManual(store, id, input, now)) : badRequest('body must be an object');
    }
    case 'loans': {
      const asResult = <T,>(r: LoanResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 2) {
        if (method === 'GET') return { status: 200, body: loansView(store, now) };
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(createLoan(store, input, now)) : badRequest('body must be { name, accountId, principal, total, installments, firstDue, takenOn }');
      }
      const loanId = numericId(id);
      if (parts.length !== 3 || !Number.isInteger(loanId)) return null;
      return method === 'DELETE' ? asResult(deleteLoan(store, loanId, now)) : methodNotAllowed();
    }
    case 'allocation': {
      const asResult = <T,>(r: AllocationResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 3 && id === 'lots') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        const saved = input ? saveLot(store, input, now) : null;
        if (saved === null) return badRequest('body must be { key, unit?, min? }');
        return saved.ok ? { status: 200, body: { ok: true } } : { status: saved.status, body: { error: saved.error } };
      }
      if (parts.length === 2) {
        if (method === 'GET') {
          const raw = params.get('amount');
          const amount = raw === null || raw === '' ? null : Number(raw);
          if (amount !== null && (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PLAN_AMOUNT)) return badRequest('amount must be whole cents above zero');
          return { status: 200, body: { ...allocationView(store, now, amount), config: readPlan(store) } };
        }
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(savePlan(store, input, now)) : badRequest('body must be { classes, positions }');
      }
      if (parts.length === 3 && id === 'balance') {
        if (method !== 'GET') return methodNotAllowed();
        const parsed = parseBalanceParams((name) => params.get(name));
        return parsed.ok ? { status: 200, body: balanceView(store, now, parsed.value) } : { status: parsed.status, body: { error: parsed.error } };
      }
      if (parts.length === 3 && id === 'apply') {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(applyFill(store, input, now)) : badRequest('body must be { choices }');
      }
      if (parts.length === 3 && id === 'import') {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(importAssets(store, input, now)) : badRequest('body must be { classId, text, dimensionId? }');
      }
      if (id === 'reports' && parts.length >= 3 && parts.length <= 5) {
        const reportId = parts[3];
        if (parts.length === 3) return method === 'GET' ? { status: 200, body: { reports: listReports(store) } } : methodNotAllowed();
        if (parts.length === 4 && reportId === 'timeline') return method === 'GET' ? { status: 200, body: { points: reportTimeline(store) } } : methodNotAllowed();
        if (parts.length === 4 && reportId === 'compare') {
          if (method !== 'GET') return methodNotAllowed();
          return asResult(compareReports(store, params.get('from') ?? '', params.get('to') ?? ''));
        }
        if (parts.length === 4) {
          if (method === 'GET') return asResult(reviewSaved(store, reportId!));
          if (method === 'PUT') {
            const input = parseBody(body);
            return input ? asResult(editReport(store, reportId!, input)) : badRequest('body must be { classes?, assets?, slices? }');
          }
          return method === 'DELETE' ? asResult(deleteReport(store, reportId!)) : methodNotAllowed();
        }
        if (parts[4] !== 'apply') return null;
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(applyReport(store, reportId!, input, now)) : badRequest('body must be { sections, removeAssetIds? }');
      }
      if (parts.length === 3 && id === 'starter') {
        if (method !== 'POST') return methodNotAllowed();
        if (readPlan(store).classes.length > 0) return { status: 409, body: { error: 'there is already a plan' } };
        return asResult(savePlan(store, starterPlan(), now));
      }
      return null;
    }
    case 'proceeds': {
      if (parts.length === 2) return method === 'GET' ? { status: 200, body: proceedsView(store, now, opts) } : methodNotAllowed();
      if (id !== 'manual') return null;
      const asResult = <T,>(r: ManualProceedResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value ?? { ok: true } } : { status: r.status, body: { error: r.error } });
      if (parts.length === 3) {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(addManualProceed(store, input, now)) : badRequest('body must be { kind, code, amount, day }');
      }
      if (parts.length === 4) {
        const entryId = decodeURIComponent(sub ?? '');
        if (method === 'DELETE') return asResult(removeManualProceed(store, entryId, now));
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(updateManualProceed(store, entryId, input, now)) : badRequest('body must be { kind, code, amount, day }');
      }
      return null;
    }
    case 'taxes': {
      const year = Number(params.get('year') ?? defaultTaxYear(now));
      if (!TAX_YEARS[year]) return badRequest('year has no tax rules');
      if (parts.length === 2) return method === 'GET' ? { status: 200, body: taxesView(store, year, now) } : methodNotAllowed();
      const asResult = <T,>(r: TaxTradeResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value ?? { ok: true } } : { status: r.status, body: { error: r.error } });
      if (parts.length === 4 && id === 'trades') return method === 'DELETE' ? asResult(removeTrade(store, decodeURIComponent(sub ?? ''), now)) : methodNotAllowed();
      if (parts.length === 4 && id === 'payslips') return method === 'DELETE' ? asResult(removePayslip(store, decodeURIComponent(sub ?? ''), now)) : methodNotAllowed();
      if (parts.length !== 3) return null;
      if (id === 'payslips') {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(importPayslips(store, input, now)) : badRequest('body must be { files: [{ name, data }] }');
      }
      if (id === 'rules') {
        // { scope, path, value } changes a figure (value null brings it back); DELETE ?scope= brings the whole scope back.
        if (method === 'DELETE') return asResult(saveRule(store, params.get('scope') ?? '', null, null, now));
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input && typeof input.scope === 'string' && typeof input.path === 'string' ? asResult(saveRule(store, input.scope, input.path, input.value ?? null, now)) : badRequest('body must be { scope, path, value }');
      }
      if (id === 'inputs' || id === 'opening') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be an object');
        return asResult<unknown>(id === 'inputs' ? saveTaxInputs(store, year, input, now) : saveOpening(store, input, now));
      }
      if (id === 'marks') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(saveTaxMark(store, input, now)) : badRequest('body must be { type, key, value }');
      }
      if (id === 'trades' || id === 'import') {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (id === 'trades') return input ? asResult(addTrade(store, input, now)) : badRequest('body must be { day, code, asset, side, quantity, amount }');
        return typeof input?.text === 'string' ? { status: 200, body: importTrades(store, input.text, now) } : badRequest('body must be { text }');
      }
      return null;
    }
    case 'investments': {
      if (parts.length === 2) return method === 'GET' ? { status: 200, body: investmentsView(store, now, opts) } : methodNotAllowed();
      if (parts.length === 3 && id === 'benchmarks') {
        if (method !== 'GET') return methodNotAllowed();
        const from = params.get('from') ?? '';
        return /^\d{4}-\d{2}-\d{2}$/.test(from) ? { status: 200, body: benchmarkView(store, from) } : badRequest('from must be YYYY-MM-DD');
      }
      if (parts.length === 3 && id === 'documents') return method === 'GET' ? { status: 200, body: documentsView(store) } : methodNotAllowed();
      if (id === 'manual') {
        const asResult = <T,>(r: ManualInvestmentResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value ?? { ok: true } } : { status: r.status, body: { error: r.error } });
        if (parts.length === 3) {
          if (method === 'GET') return { status: 200, body: { items: readManual(store) } };
          if (method !== 'POST') return methodNotAllowed();
          const input = parseBody(body);
          return input ? asResult(addManual(store, input, now)) : badRequest('body must be { kind, name?, code?, institution?, quantity?, amount, day?, rateType? }');
        }
        const entryId = sub === undefined ? '' : decodeURIComponent(sub);
        if (parts.length === 4) return method === 'DELETE' ? asResult(removeManual(store, entryId, now)) : methodNotAllowed();
        if (parts.length === 5 && parts[4] === 'settle') return method === 'POST' ? asResult(settleByOwner(store, entryId, now)) : methodNotAllowed();
        return null;
      }
      if (parts.length === 3 && id === 'goal') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input && input.goal !== undefined ? fromMutation(setMonthlyGoal(store, input.goal, now)) : badRequest('body must be { goal }');
      }
      if (parts.length === 3 && id !== undefined) {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || (input.hidden === undefined && input.cost === undefined && input.terms === undefined)) return badRequest('body must be { hidden }, { cost } or { terms }');
        if (input.terms !== undefined) return fromMutation(setInvestmentTerms(store, decodeURIComponent(id), input.terms, now));
        if (input.cost !== undefined) return fromMutation(setInvestmentCost(store, decodeURIComponent(id), input.cost, now));
        return fromMutation(setInvestmentHidden(store, decodeURIComponent(id), input.hidden, now));
      }
      return null;
    }
    case 'networth': {
      if (parts.length !== 2) return null;
      return method === 'GET' ? { status: 200, body: netWorth(store, now, opts) } : methodNotAllowed();
    }
    case 'assets': {
      const asResult = <T,>(r: AssetResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 2) {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(addAsset(store, input, now)) : badRequest('body must be { name, kind, value?, day? }');
      }
      const assetId = numericId(id);
      if (!Number.isInteger(assetId)) return null;
      if (parts.length === 3) {
        if (method === 'DELETE') return asResult(deleteAsset(store, assetId));
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(updateAsset(store, assetId, input)) : badRequest('body must be an object');
      }
      if (parts.length === 4 && sub === 'values') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(setAssetValue(store, assetId, input, now)) : badRequest('body must be { day, value }');
      }
      return null;
    }
    case 'budgets': {
      const asResult = <T,>(r: BudgetResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      const month = params.get('month') ?? localDay(now.toISOString()).slice(0, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return badRequest('month must look like 2026-10');
      if (parts.length === 2) {
        if (method === 'GET') return { status: 200, body: budgetsFor(store, month, now) };
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(setBudget(store, input, now)) : badRequest('body must be { scope, name, month, amount, recurring }');
      }
      if (parts.length === 3 && id === 'suggestions') {
        if (method !== 'GET') return methodNotAllowed();
        const months = Number(params.get('months') ?? '3');
        if (![3, 6, 12].includes(months)) return badRequest('months must be 3, 6 or 12');
        return { status: 200, body: { month, months, items: suggestBudgets(store, month, months, now) } };
      }
      if (parts.length === 3 && (id === 'batch' || id === 'copy')) {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be an object');
        return id === 'batch' ? asResult(createBudgets(store, input.month, input.items, now)) : asResult(copyBudgets(store, input, now));
      }
      return null;
    }
    case 'rules': {
      const asResult = <T,>(r: RuleResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error } });
      if (parts.length === 2) {
        if (method === 'GET') return { status: 200, body: { items: listRules(store) } };
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        return input ? asResult(createRule(store, input, now)) : badRequest('body must be a rule');
      }
      if (parts.length === 3 && method === 'GET' && id === 'suggestions') return { status: 200, body: { items: suggestRules(store) } };
      if (parts.length === 4 && id === 'suggestions' && (sub === 'accept' || sub === 'dismiss')) {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { merchant, category? }');
        return sub === 'accept' ? asResult(acceptRuleSuggestion(store, input.merchant, input.category, now)) : asResult(dismissRuleSuggestion(store, input.merchant, now));
      }
      if (parts.length === 3 && method === 'GET' && id === 'export') return { status: 200, body: exportRules(store) };
      if (parts.length === 3 && (id === 'preview' || id === 'reorder' || id === 'import')) {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be an object');
        if (id === 'preview') return asResult(previewRule(store, input));
        if (id === 'import') return asResult(importRules(store, input, now));
        return asResult(reorderRules(store, input.ids, now));
      }
      const ruleId = numericId(id);
      if (parts.length !== 3 || !Number.isInteger(ruleId)) return null;
      if (method === 'DELETE') return asResult(deleteRule(store, ruleId));
      if (method === 'PUT') {
        const input = parseBody(body);
        return input ? asResult(updateRule(store, ruleId, input, now)) : badRequest('body must be a rule');
      }
      return methodNotAllowed();
    }
    case 'balances':
      if (parts.length !== 2) return null;
      return method === 'GET' ? { status: 200, body: views.balances(store, now, opts) } : methodNotAllowed();
    case 'cards': {
      if (parts.length === 3 && id === 'forecast') return method === 'GET' ? { status: 200, body: forecast(store, now, opts) } : methodNotAllowed();
      if (parts.length === 3 && id === 'bills') return method === 'GET' ? { status: 200, body: views.cardBills(store, now, opts) } : methodNotAllowed();
      if (parts.length !== 2) return null;
      if (method !== 'GET') return methodNotAllowed();
      const cycle = params.get('cycle') ?? 'open';
      if (!CYCLE.test(cycle)) return badRequest('cycle must be open or a month like 2026-10');
      return { status: 200, body: views.cards(store, now, opts, cycle) };
    }
    case 'bill-files': {
      // The upload itself (POST /api/bill-files, a PDF body) is handled in app.ts, which has the bytes.
      const asResult = <T,>(r: ImportResult<T>): ApiResult => (r.ok ? { status: 200, body: r.value } : { status: r.status, body: { error: r.error, message: r.message } });
      if (parts.length === 2) return method === 'GET' ? { status: 200, body: { items: listBillImports(store) } } : methodNotAllowed();
      if (parts.length === 3 && (id === 'preview' || id === 'apply')) {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { fileHash, accountId?, targets?, removeManual? }');
        return id === 'preview' ? asResult(previewBillFile(store, input, now)) : asResult(applyBillFile(store, input, now));
      }
      if (parts.length === 3 && id === 'vision') {
        if (method !== 'POST') return methodNotAllowed();
        return { status: 501, body: { error: 'not_implemented', message: 'A leitura de fatura só de imagem pela IA ainda não está disponível. Baixe a fatura mensal em PDF (a que tem texto) e envie esse arquivo.' } };
      }
      const importId = numericId(id);
      if (parts.length !== 3 || !Number.isInteger(importId)) return null;
      if (method !== 'DELETE') return methodNotAllowed();
      return asResult(undoBillImport(store, importId, now));
    }
    case 'bill-check':
      if (parts.length === 3 && id === 'dismiss') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { bills: [{ accountId, cycleKey }], dismissed }');
        return fromMutation(setBillCheckDismissed(store, input.bills, input.dismissed, now));
      }
      if (parts.length !== 2) return null;
      return method === 'GET' ? { status: 200, body: billCheck(store, now) } : methodNotAllowed();
    case 'cycles': {
      if (parts.length === 3 && id === 'edit') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { accountId, cycleKey, total?, closingDate?, dueDate?, status? } or { accountId, cycleKey, reset: true }');
        return fromMutation(editBill(store, input, now));
      }
      if (parts.length !== 2) return null;
      if (method === 'PUT') {
        const input = parseBody(body);
        if (!input) return badRequest('body must be { accountId, cycleKey, settled }');
        return fromMutation(setCycleSettled(store, input.accountId, input.cycleKey, input.settled, now));
      }
      if (method !== 'GET') return methodNotAllowed();
      const accountId = params.get('accountId');
      if (!accountId) return badRequest('accountId is required');
      const account = store.listCanonicalAccounts().find((a) => a.id === accountId && a.kind === 'credit_card');
      if (!account) return { status: 404, body: { error: 'not_found' } };
      const cycles = cyclesFor(store, account, effectiveTransactions(store, { includeHidden: true }), localDay(now.toISOString()));
      return { status: 200, body: { accountId: account.id, cycles: [...cycles].reverse() } };
    }
    case 'installments':
      if (parts.length !== 2) return null;
      return method === 'GET' ? { status: 200, body: installments(store, now, opts) } : methodNotAllowed();
    case 'connections': {
      if (parts.length === 2 && method === 'GET') return { status: 200, body: connectionsView(store) };
      if (method !== 'POST') return parts.length <= 3 ? methodNotAllowed() : null;
      const input = parseBody(body);
      if (!input) return badRequest('body must be a JSON object');
      if (parts.length === 2) return fromMutation(addConn(store, input, now));
      if (parts.length === 3 && id === 'update') return fromMutation(changeConn(store, input, now));
      if (parts.length === 3 && id === 'remove') return fromMutation(removeConn(store, input, now));
      if (parts.length === 3 && id === 'products') return fromMutation(setProducts(store, input, now));
      return null;
    }
    case 'health': {
      if (parts.length !== 3 || (id !== 'hide' && id !== 'show') || method !== 'POST') return null;
      const input = parseBody(body);
      const target = typeof input?.id === 'string' ? input.id : '';
      return views.setHealthHidden(store, target, id === 'hide', now) ? { status: 200, body: { ok: true } } : badRequest('id is required');
    }
    case 'market':
      if (parts.length !== 3 || id !== 'status') return null;
      return method === 'GET' ? { status: 200, body: { sources: Object.entries(readHealth(store)).map(([source, h]) => ({ source, ...h })) } } : methodNotAllowed();
    case 'freshness':
      if (parts.length !== 2) return null;
      return method === 'GET' ? { status: 200, body: views.freshness(store, now) } : methodNotAllowed();
    case 'findings':
      if (parts.length === 4 && id !== undefined && sub === 'dismiss') return method === 'POST' ? fromMutation(dismissSuggestion(store, id, now)) : methodNotAllowed();
      if (parts.length !== 2) return null;
      return method === 'GET' ? { status: 200, body: { items: views.findings(store, params.get('includeResolved') === 'true') } } : methodNotAllowed();
    case 'cashflow':
    case 'spending': {
      if (resource === 'spending' && parts.length === 3 && id === 'trend') {
        if (method !== 'GET') return methodNotAllowed();
        const months = Number(params.get('months') ?? '6');
        if (![3, 6, 12].includes(months)) return badRequest('months must be 3, 6 or 12');
        return { status: 200, body: categoryTrend(store, now, months) };
      }
      if (resource === 'spending' && parts.length === 3 && id === 'compare') {
        if (method !== 'GET') return methodNotAllowed();
        const thisMonth = localDay(now.toISOString()).slice(0, 7);
        const month = params.get('month') ?? thisMonth;
        if (!isMonth(month) || month > thisMonth) return badRequest('month must be YYYY-MM and not in the future');
        return { status: 200, body: compareMonths(store, month, now, opts) };
      }
      if (parts.length !== 2) return null;
      if (method !== 'GET') return methodNotAllowed();
      const range = parseRange(params, now);
      if (!range.ok) return badRequest(range.error);
      if (resource === 'cashflow') return { status: 200, body: views.cashFlow(store, range.value, now, opts) };
      const by = params.get('by') ?? 'category';
      if (by !== 'category' && by !== 'merchant') return badRequest('by must be category or merchant');
      return { status: 200, body: views.spending(store, range.value, by, now, opts) };
    }
    case 'transactions': {
      if (parts.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        const query = parseExplorer(params);
        if (!query.ok) return badRequest(query.error);
        return { status: 200, body: explore(store, query.value, now, opts) };
      }
      if (parts.length === 3 && id === 'bulk') {
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { ids, category | ignored | status | cycleKey }');
        const { ids, applyToSimilar, ...change } = input;
        const result = bulkEdit(store, ids, change, now, { applyToSimilar });
        return result.ok ? { status: 200, body: { ok: true, changed: result.changed, skipped: result.skipped, ...(result.ruled !== undefined ? { ruled: result.ruled } : {}) } } : fromMutation(result);
      }
      if (parts.length === 3 && id !== undefined) {
        if (method !== 'GET') return methodNotAllowed();
        if (id.startsWith(ESTIMATED_PREFIX)) {
          const estimated = estimatedDetail(store, id, now);
          return estimated ? { status: 200, body: estimated } : { status: 404, body: { error: 'not_found' } };
        }
        const detail = transactionDetail(store, id, now);
        return detail ? { status: 200, body: detail } : { status: 404, body: { error: 'not_found' } };
      }
      if (parts.length === 4 && id !== undefined && sub === 'candidates') {
        if (method !== 'GET') return methodNotAllowed();
        const candidates = joinCandidates(store, id);
        return candidates ? { status: 200, body: { items: candidates } } : { status: 404, body: { error: 'not_found' } };
      }
      if (parts.length === 4 && id !== undefined && sub === 'duplicates') {
        if (method !== 'GET') return methodNotAllowed();
        const candidates = duplicateCandidates(store, id);
        return candidates ? { status: 200, body: { items: candidates } } : { status: 404, body: { error: 'not_found' } };
      }
      if (parts.length === 4 && id !== undefined && sub === 'merge') {
        if (method === 'DELETE') return fromMutation(separateTransaction(store, id, now));
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { otherId }');
        return fromMutation(joinTransactions(store, id, input.otherId, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'installment') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { number, total } or both null');
        return fromMutation(setTransactionInstallment(store, id, input.number, input.total, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'status') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('status' in input)) return badRequest('body must be { status } with pending, posted or null');
        return fromMutation(setTransactionStatus(store, id, input.status, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'reversal') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('otherId' in input)) return badRequest('body must be { otherId } with a transaction id or null');
        return fromMutation(setReversal(store, id, input.otherId, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'cycle') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('cycleKey' in input)) return badRequest('body must be { cycleKey } with YYYY-MM or null');
        return fromMutation(setTransactionCycle(store, id, input.cycleKey, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'ignore') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { ignored }');
        return fromMutation(setIgnored(store, id, input.ignored, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'name') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('name' in input)) return badRequest('body must be { name } with text, or null to remove it');
        const result = setTransactionName(store, id, input.name, now);
        return result.ok ? { status: 200, body: { ok: true, changed: result.changed ?? 0 } } : fromMutation(result);
      }
      if (parts.length === 4 && id !== undefined && sub === 'category') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('category' in input)) return badRequest('body must be { category, applyToSimilar? }');
        return fromMutation(setTransactionCategory(store, id, input.category, input.applyToSimilar === true, now));
      }
      return null;
    }
    case 'accounts': {
      if (parts.length === 2) {
        if (method !== 'GET') return methodNotAllowed();
        const hidden = store.listHiddenAccountIds();
        const investment = store.listInvestmentAccountIds();
        const notFree = heldNotFree(store);
        return {
          status: 200,
          body: {
            items: store.listCanonicalAccounts().map((a) => ({
              id: a.id, institution: a.institution, kind: a.kind, name: a.name, last4: a.last4, balance: a.balance, creditLimit: a.creditLimit,
              limitGroupId: a.limitGroupId, asOf: a.balanceAsOf, hidden: hidden.has(a.id), investment: investment.has(a.id), held: a.investedBalance ?? 0, heldFree: !notFree.has(a.id),
            })),
          },
        };
      }
      if (parts.length === 3 && id !== undefined) {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || (input.hidden === undefined && input.investment === undefined && input.heldFree === undefined)) return badRequest('body must be { hidden }, { investment } or { heldFree }');
        if (input.heldFree !== undefined) return fromMutation(setHeldFree(store, id, input.heldFree, now));
        if (input.investment !== undefined) return fromMutation(setAccountInvestment(store, id, input.investment, now));
        return fromMutation(setAccountHidden(store, id, input.hidden, now));
      }
      return null;
    }
    case 'connection-links': {
      if (parts.length !== 2) return null;
      if (method !== 'PUT') return methodNotAllowed();
      const input = parseBody(body);
      if (!input) return badRequest('body must be { institution, url }');
      return fromMutation(views.setMeuPluggyLink(store, input.institution, input.url ?? null, now));
    }
    case 'category-groups': {
      // POST /api/category-groups creates; PUT and DELETE name the group in the path. Any other shape is not a route.
      if (parts.length !== (method === 'POST' ? 2 : 3)) return method === 'POST' || method === 'PUT' || method === 'DELETE' ? null : methodNotAllowed();
      let name: string | null = null;
      if (parts.length === 3 && id !== undefined) {
        try {
          name = decodeURIComponent(id);
        } catch {
          return badRequest('bad group name');
        }
      }
      if (method === 'DELETE' && name !== null) return fromMutation(removeGroup(store, name, now));
      if (method !== 'PUT' && method !== 'POST') return methodNotAllowed();
      const input = parseBody(body);
      if (!input) return badRequest('body must be { name, members }');
      return fromMutation(saveGroup(store, method === 'PUT' ? name : null, input, now));
    }
    case 'categories': {
      if (parts.length === 2) {
        if (method === 'GET') return { status: 200, body: { items: listCategories(store), rules: [...store.listCategoryRules()].map(([match, category]) => ({ match, category })), aliases: [...store.listCategoryAliases()].map(([from, to]) => ({ from, to })), proposals: listProposals(store) } };
        if (method !== 'POST') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { name }');
        return fromMutation(addCategory(store, input.name, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'rename') {
        let name: string;
        try {
          name = decodeURIComponent(id);
        } catch {
          return badRequest('bad category name');
        }
        if (method === 'DELETE') return fromMutation(undoRename(store, name));
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input) return badRequest('body must be { to }');
        return fromMutation(renameCategory(store, name, input.to, now));
      }
      if (parts.length === 4 && id !== undefined && sub === 'parent') {
        if (method !== 'PUT') return methodNotAllowed();
        const input = parseBody(body);
        if (!input || !('parent' in input)) return badRequest('body must be { parent }');
        let name: string;
        try {
          name = decodeURIComponent(id);
        } catch {
          return badRequest('bad category name');
        }
        return fromMutation(setCategoryParent(store, name, input.parent, now));
      }
      if (parts.length === 3 && id !== undefined) {
        if (method !== 'DELETE') return methodNotAllowed();
        let name: string;
        try {
          name = decodeURIComponent(id);
        } catch {
          return badRequest('bad category name');
        }
        return fromMutation(removeCategory(store, name, params.get('to'), now));
      }
      return null;
    }
    case 'ai': {
      if (parts.length === 2) return method === 'GET' ? { status: 200, body: aiView(store, now) } : methodNotAllowed();
      if (parts.length === 3 && id === 'decisions') {
        if (method !== 'GET') return methodNotAllowed();
        const status = params.get('status') ?? undefined;
        if (status !== undefined && !['applied', 'accepted', 'rejected', 'skipped'].includes(status)) return badRequest('status must be applied, accepted, rejected or skipped');
        return { status: 200, body: listDecisions(store, { status: status as DecisionStatus | undefined, q: params.get('q') ?? undefined }) };
      }
      if (parts.length !== 3 || method !== 'POST') return parts.length === 3 ? methodNotAllowed() : null;
      const parsed = parseBody(body);
      if (parsed === null && body.trim() !== '') return badRequest('body must be a JSON object');
      const input = parsed ?? {};
      if (id === 'category-proposal') return fromMutation(decideProposal(store, input.name, input.accept, now));
      if (id === 'accept') return fromMutation(acceptSuggestion(store, input.key, input.category, now));
      if (id === 'reject') return fromMutation(rejectSuggestion(store, input.key));
      if (id === 'decide') return fromMutation(decide(store, input.key, input.action, input.category, now));
      if (id === 'reset') {
        const result = resetDecisions(store, input.statuses, now);
        return result.ok ? { status: 200, body: { reset: result.reset } } : { status: result.status, body: { error: result.error } };
      }
      if (id === 'accept-all') return { status: 200, body: { accepted: acceptAll(store, 'medium', now) } };
      return null;
    }
    case 'category-rules': {
      if (parts.length !== 3 || id === undefined) return null;
      if (method !== 'DELETE') return methodNotAllowed();
      let match: string;
      try {
        match = decodeURIComponent(id);
      } catch {
        return badRequest('bad rule key');
      }
      if (!store.listCategoryRules().has(match)) return { status: 404, body: { error: 'not_found' } };
      store.setCategoryRule(match, null, now.toISOString());
      return { status: 200, body: { ok: true } };
    }
    default:
      return null;
  }
}
