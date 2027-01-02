import type { FixedTerms } from '../../src/api/fixed-income.ts';
import { invalidateData } from './invalidate.ts';
import type { TransactionDetail } from '../../src/api/detail.ts';
import type { Device, Layout, LayoutItem, Page, WidgetId } from '../../src/api/layout.ts';
import type { AiRunReply } from '../../src/ai/job.ts';
import type { AiView, Decision, DecisionStatus, Suggestion } from '../../src/api/ai.ts';
import type { IncomeItem } from '../../src/store/store.ts';
import type { LoansView } from '../../src/api/loans.ts';
import type { AllocationView, Plan } from '../../src/api/allocation.ts';
import type { AiOutcome, ApplyOutcome, ReportComparison, ReportReview, ReportSummary, TimelinePoint } from '../../src/api/allocation-report.ts';
import type { BalanceView } from '../../src/api/balance.ts';
import type { ManualInvestment } from '../../src/api/manual-investments.ts';
import type { Suggestion as FillSuggestion } from '../../src/ai/classify-positions.ts';
import type { ForecastView } from '../../src/api/forecast.ts';
import type { Candidate, CategoryRow } from '../../src/api/mutations.ts';
import type { Cycle } from '../../src/api/cycles.ts';
import type { BillCheckView } from '../../src/api/bill-check.ts';
import type { ExplorerResult } from '../../src/api/explorer.ts';
import type { EstimatedDetail, InstallmentsView, InstallmentPurchase, InstallmentSlot } from '../../src/api/installments.ts';
import type { AnalystReply } from '../../src/ai/analyst.ts';
import type { ChatConversation, ChatMessage } from '../../src/store/store.ts';
import type { ChangeView, ChatMessageView } from '../../src/ai/analyst-actions.ts';
import type { GoalView } from '../../src/api/goals.ts';
import type { CalendarView, CalendarDay } from '../../src/api/calendar.ts';
import type { TaxesView } from '../../src/api/taxes.ts';
import type { TaxInputs } from '../../src/api/tax-calculator.ts';
import type { PayslipFileResult } from '../../src/api/payslips.ts';
import type { Opening, Trade } from '../../src/api/tax-trades.ts';
import type { OutlookView } from '../../src/api/outlook.ts';
import type { PaymentCandidate, RecurringItem } from '../../src/api/recurring.ts';
import type { CompareView } from '../../src/api/compare.ts';
import type { TrendView } from '../../src/api/trends.ts';
import type { NetWorthView } from '../../src/api/networth.ts';
import type { InvestmentsView } from '../../src/api/investments.ts';
import type { ProceedKind, ProceedsView } from '../../src/api/proceeds.ts';
import type { ManualProceed } from '../../src/api/manual-proceeds.ts';
import type { FundDocumentsView } from '../../src/api/documents-cache.ts';
import type { BudgetsView, BudgetLine, SuggestionLine } from '../../src/api/budgets.ts';
import type { RuleSuggestion } from '../../src/api/rule-suggestions.ts';
import type { RuleRow, RulePreview, ImportReport } from '../../src/api/rules.ts';
import type { Rule, RuleConditions } from '../../src/api/rules-engine.ts';
import type { CommitmentsView } from '../../src/api/commitments.ts';
import type { ConnectionsView } from '../../src/api/connections.ts';
import type { AiOptionsView } from '../../src/ai/settings.ts';
import type { BalancesView, BillsView, CardsView, CashFlowView, FreshnessView, SpendingView } from '../../src/api/views.ts';
import type { QuotaState, RefreshReply } from '../../src/scheduler/refresh-sources.ts';
import type { SourceState } from '../../src/scheduler/source-status.ts';
export type { SourceState };
import type { AccountPreview, AccountPreviewLine } from '../../src/api/account-import.ts';
import type { AuvpTagsState, ApplyResult as AuvpApplyResult, TagPlanSummary } from '../../src/api/auvp-tags.ts';
import type { ApplyResult, BillImportView, BillPreview, ImageOnly, PreviewLine } from '../../src/api/bill-import.ts';

export type TaxInputsPatch = { [K in keyof TaxInputs]?: TaxInputs[K] | null };

export type { AuvpApplyResult, AuvpTagsState, TagPlanSummary };
export type { AccountPreview, AccountPreviewLine, ApplyResult, BillImportView, BillPreview, ImageOnly, PreviewLine };

export type { InvestmentsView, PositionRow, InvestmentMonth } from '../../src/api/investments.ts';
export type { ProceedsView, ProceedKind } from '../../src/api/proceeds.ts';
export type { ManualProceed };
export type { AiOutcome, ApplyOutcome, ReportComparison, TimelinePoint, ReportReview, ReportSummary, ReviewAsset, ReviewClass, ReviewValue } from '../../src/api/allocation-report.ts';
export type { AllocationView, Plan, PlanClass, PlanDimension, PlanValue, ClassView, DimensionView, ValueView, PositionAssignment, ContributionPlan, ClassPlan, Orientation, PositionChoice, PlanAsset, AssetView, AttentionItem, AssetStatus } from '../../src/api/allocation.ts';
export type { FillSuggestion };
export type { ManualInvestment } from '../../src/api/manual-investments.ts';
export { MANUAL_KINDS } from '../../src/core/manual-kinds.ts';
export type { BalanceView, BalanceNode, Projection, ProjectionPoint, Warning as BalanceWarning } from '../../src/api/balance.ts';
export type { LoansView, LoanView, BankLoan, DetectedLoan, OverdraftView, LoanInstallment, InstallmentStatus } from '../../src/api/loans.ts';
export type { CommitmentsView, ConnectionsView, AiOptionsView, BillCheckView, RuleSuggestion, AnalystReply, ChatConversation, ChatMessage, ChangeView, ChatMessageView, GoalView, CalendarView, CalendarDay, OutlookView, RecurringItem, TrendView, CompareView, NetWorthView, BudgetLine, BudgetsView, SuggestionLine, ImportReport, Rule, RuleConditions, RulePreview, RuleRow, AiView, Decision, DecisionStatus, ForecastView, Suggestion, InstallmentPurchase, InstallmentSlot, Candidate, BalancesView, BillsView, CardsView, CashFlowView, CategoryRow, Cycle, ExplorerResult, FreshnessView, InstallmentsView, Device, Layout, LayoutItem, SpendingView, TransactionDetail, WidgetId };

export interface SecurityView {
  strength: 'password' | 'passkey' | 'device';
  passkeysAvailable: boolean;
  passkeys: Array<{ id: string; name: string; createdAt: string; lastUsedAt: string | null; transports: string[] }>;
  devices: Array<{ id: string; name: string; createdAt: string; lastUsedAt: string; expiresAt: string; current: boolean }>;
}

export interface AccountItem {
  id: string;
  institution: string;
  kind: 'checking' | 'savings' | 'credit_card';
  name: string;
  last4: string | null;
  balance: number;
  creditLimit: number | null;
  limitGroupId: string | null;
  asOf: string | null;
  hidden: boolean;
  /** The owner marked it as an investment account (a broker's cash account). */
  investment: boolean;
  /** Money the bank keeps outside the balance (a piggy bank), in cents. */
  held: number;
  /** The held money also counts as free to spend. */
  heldFree: boolean;
}

export interface CategoriesResponse {
  items: CategoryRow[];
  rules: Array<{ match: string; category: string }>;
  /** Categories renamed or merged by the owner: old name to new name. */
  aliases: Array<{ from: string; to: string }>;
  /** New categories the AI proposes, waiting for the owner. */
  proposals: Array<{ name: string; count: number; examples: Array<{ id: string; description: string; amount: number; occurredAt: string }> }>;
}

export interface FindingItem {
  id: string;
  kind: string;
  severity: 'info' | 'warning';
  accountId: string;
  transactionId: string;
  details: { otherTransactionId?: string; sources?: string[]; amount?: number };
  summary: string;
  openedAt: string;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

/** A contribution typed by hand: what the form sends. Money in cents. */
export interface ManualInvestmentInput {
  kind: string;
  name?: string;
  code?: string;
  institution?: string | null;
  quantity?: number | null;
  amount: number;
  day?: string;
  rateType?: string | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init });
  if (response.status === 401 && !path.startsWith('/api/auth/login')) onUnauthorized();
  const text = await response.text();
  // An answer that is not JSON comes from the proxy (a body over its limit), not from the app.
  let body: unknown = null;
  try {
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    if (response.ok) throw new ApiError(response.status, 'O servidor mandou uma resposta que o app não entende.');
  }
  // A change made by the owner (not a login, a chat question or a preview) can alter any list on screen. Reading a
  // statement file and previewing it write nothing; applying it and undoing it do.
  const changes = (init?.method ?? 'GET') !== 'GET' && !path.startsWith('/api/auth/') && !path.startsWith('/api/chat') && !/^\/api\/layout(\?.*)?$/.test(path) && path !== '/api/rules/preview' && !path.startsWith('/api/auvp/tags') && !/^\/api\/bill-files(\?.*)?$|^\/api\/bill-files\/(preview|vision)$/.test(path);
  if (!response.ok) {
    const message = (body as { message?: string; error?: string } | null)?.message ?? (body as { error?: string } | null)?.error ?? (response.status === 413 ? 'O arquivo é grande demais para enviar.' : response.statusText);
    throw new ApiError(response.status, message);
  }
  if (changes) invalidateData();
  return body as T;
}

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
};

/** How a public source of market data has been answering. */
export interface MarketSource {
  source: string;
  okAt?: string;
  failAt?: string;
  error?: string;
  fails: number;
}

export const api = {
  login: (password: string, code: string, trust = false, deviceName = '') =>
    request<{ expiresAt: string; trusted: boolean }>('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, code, trust, deviceName }) }),
  methods: () => request<{ password: boolean; passkeys: boolean }>('/api/auth/methods'),
  passkeyLoginOptions: () => request<Record<string, unknown>>('/api/auth/passkey/login/options', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  passkeyLogin: (credential: Record<string, unknown>, trust = false, deviceName = '') =>
    request<{ expiresAt: string; trusted: boolean }>('/api/auth/passkey/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential, trust, deviceName }) }),
  security: () => request<SecurityView>('/api/auth/security'),
  passkeyRegisterOptions: () => request<Record<string, unknown>>('/api/auth/passkey/register/options', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  registerPasskey: (credential: Record<string, unknown>, name: string) =>
    request<{ ok: true }>('/api/auth/passkey/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential, name }) }),
  deletePasskey: (id: string) => request<{ ok: true }>(`/api/auth/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  trustDevice: (name: string) => request<{ ok: true }>('/api/auth/devices/trust', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }),
  forgetDevice: (id: string) => request<{ ok: true }>(`/api/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  session: () => request<{ authenticated: true; strength?: string }>('/api/auth/session'),
  balances: () => request<BalancesView>('/api/balances'),
  cards: (cycle = 'open') => request<CardsView>(`/api/cards${query({ cycle })}`),
  cashflow: (from: string, to: string) => request<CashFlowView>(`/api/cashflow${query({ from, to })}`),
  spending: (from: string, to: string, by: 'category' | 'merchant') => request<SpendingView>(`/api/spending${query({ from, to, by })}`),
  bills: () => request<BillsView>('/api/cards/bills'),
  billCheck: () => request<BillCheckView>('/api/bill-check'),
  /** Takes bills out of the check (or puts them back with `dismissed: false`). */
  dismissBills: (bills: Array<{ accountId: string; cycleKey: string }>, dismissed: boolean) =>
    request<{ ok: true }>('/api/bill-check/dismiss', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bills, dismissed }) }),
  installments: () => request<InstallmentsView>('/api/installments'),
  transactions: (from: string, to: string, limit: number, offset = 0) => request<ExplorerResult>(`/api/transactions${query({ from, to, limit, offset })}`),
  /** Explorer with any filters, given as URL parameters. */
  explore: (params: URLSearchParams) => request<ExplorerResult>(`/api/transactions?${params.toString()}`),
  detail: (id: string) => request<TransactionDetail>(`/api/transactions/${encodeURIComponent(id)}`),
  estimatedDetail: (id: string) => request<EstimatedDetail>(`/api/transactions/${encodeURIComponent(id)}`),
  setCategory: (id: string, category: string | null, applyToSimilar: boolean) =>
    request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/category`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category, applyToSimilar }) }),
  candidates: (id: string) => request<{ items: Candidate[] }>(`/api/transactions/${encodeURIComponent(id)}/candidates`),
  duplicates: (id: string) => request<{ items: Candidate[] }>(`/api/transactions/${encodeURIComponent(id)}/duplicates`),
  join: (id: string, otherId: string) =>
    request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/merge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ otherId }) }),
  separate: (id: string) => request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/merge`, { method: 'DELETE' }),
  setIgnored: (id: string, ignored: boolean) =>
    request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/ignore`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ignored }) }),
  setStatus: (id: string, status: 'pending' | 'posted' | null) =>
    request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }),
  setReversal: (id: string, otherId: string | null) =>
    request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/reversal`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ otherId }) }),
  /** The owner's own name for a transaction; on an installment it names the whole purchase. Null or blank removes it. */
  setName: (id: string, name: string | null) =>
    request<{ ok: true; changed: number }>(`/api/transactions/${encodeURIComponent(id)}/name`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }),
  setCycle: (id: string, cycleKey: string | null) =>
    request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/cycle`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cycleKey }) }),
  dismiss: (findingId: string) => request<{ ok: true }>(`/api/findings/${encodeURIComponent(findingId)}/dismiss`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  ai: () => request<AiView>('/api/ai'),
  acceptAi: (key: string, category?: string) => request<{ ok: true }>('/api/ai/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, category }) }),
  rejectAi: (key: string) => request<{ ok: true }>('/api/ai/reject', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }),
  acceptAllAi: () => request<{ accepted: number }>('/api/ai/accept-all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  setInstallment: (id: string, number: number | null, total: number | null) =>
    request<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}/installment`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number, total }) }),
  decisions: (status?: string, q?: string) => request<{ items: Decision[]; counts: Record<DecisionStatus, number> }>(`/api/ai/decisions${query({ status, q })}`),
  decide: (key: string, action: 'accept' | 'reject' | 'reset', category?: string) =>
    request<{ ok: true }>('/api/ai/decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, action, category }) }),
  runAi: (scope: { scope: 'pending' | 'all' | 'categories' } | { scope: 'transaction'; transactionId: string }) => request<AiRunReply>('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(scope) }),
  resetDecisions: (statuses: string[] | 'all') => request<{ reset: number }>('/api/ai/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statuses }) }),
  forecast: () => request<ForecastView>('/api/cards/forecast'),
  accounts: () => request<{ items: AccountItem[] }>('/api/accounts'),
  setInvestment: (id: string, investment: boolean) =>
    request<{ ok: true }>(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ investment }) }),
  setHeldFree: (id: string, heldFree: boolean) =>
    request<{ ok: true }>(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ heldFree }) }),
  setHidden: (id: string, hidden: boolean) =>
    request<{ ok: true }>(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden }) }),
  /** Returns the encrypted file as a Blob. */
  backup: async (passphrase: string): Promise<Blob> => {
    const response = await fetch('/api/backup', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase }) });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { message?: string; error?: string } | null;
      throw new ApiError(response.status, (body?.message ?? body?.error ?? response.statusText));
    }
    return response.blob();
  },
  createManual: (input: { accountId: string; day: string; amount: number; description: string; category?: string; notes?: string }) =>
    request<{ id: string }>('/api/manual-transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  updateManual: (id: string, patch: { accountId?: string; day?: string; amount?: number; description?: string; category?: string }) =>
    request<Record<string, never>>(`/api/manual-transactions/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }),
  deleteManual: (id: string) => request<Record<string, never>>(`/api/manual-transactions/${id}`, { method: 'DELETE' }),
  version: () => request<{ version: string; startedAt: string | null; canDeploy: boolean }>('/api/version'),
  checkForUpdate: () => request<{ asked: true }>('/api/deploy/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  chatStatus: () => request<{ available: boolean }>('/api/chat/status'),
  chatConversations: () => request<{ items: ChatConversation[] }>('/api/chat/conversations'),
  chatMessages: (id: number) => request<{ items: ChatMessageView[] }>(`/api/chat/conversations/${id}`),
  deleteChat: (id: number) => request<unknown>(`/api/chat/conversations/${id}`, { method: 'DELETE' }),
  ask: (question: string, conversationId?: number) =>
    request<AnalystReply>('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, ...(conversationId !== undefined ? { conversationId } : {}) }) }),
  // Undo, confirm and cancel never reach the model. `request` does not refresh the screens after a chat call, so the chat page does (invalidateData).
  changeAction: (id: number, action: 'undo' | 'confirm' | 'decline') => request<{ change: ChangeView }>(`/api/chat/changes/${id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  taxes: (year?: number) => request<TaxesView>(`/api/taxes${year ? `?year=${year}` : ''}`),
  saveTaxRule: (scope: string, path: string, value: number | string | null) => request<unknown>('/api/taxes/rules', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope, path, value }) }),
  resetTaxRules: (scope: string) => request<unknown>(`/api/taxes/rules?scope=${encodeURIComponent(scope)}`, { method: 'DELETE' }),
  /** A patch: an absent field stays, null goes back to the derived value. */
  saveTaxInputs: (patch: TaxInputsPatch, year: number) => request<unknown>(`/api/taxes/inputs?year=${year}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }),
  saveTaxMark: (type: 'deduction' | 'darf' | 'pay' | 'rubric' | 'keep' | 'paid' | 'value', key: string, value: boolean | string | number | null) => request<unknown>('/api/taxes/marks', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, key, value }) }),
  uploadPayslips: (files: Array<{ name: string; data: string }>) => request<{ results: PayslipFileResult[] }>('/api/taxes/payslips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files }) }),
  removePayslip: (id: string) => request<unknown>(`/api/taxes/payslips/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addTrade: (trade: Omit<Trade, 'id' | 'from'>) => request<Trade>('/api/taxes/trades', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(trade) }),
  removeTrade: (id: string) => request<unknown>(`/api/taxes/trades/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importTrades: (text: string) => request<{ added: number; skipped: number; errors: string[] }>('/api/taxes/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) }),
  saveTaxOpening: (opening: Opening) => request<Opening>('/api/taxes/opening', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opening) }),
  goals: () => request<{ items: GoalView[] }>('/api/goals'),
  saveGoal: (goal: { id?: number; name: string; target: number; targetDay: string | null; track: 'manual' | 'account' | 'asset' | 'networth'; trackRef?: string | null; saved?: number; archived?: boolean }) =>
    request<unknown>(goal.id === undefined ? '/api/goals' : `/api/goals/${goal.id}`, { method: goal.id === undefined ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(goal) }),
  deleteGoal: (id: number) => request<unknown>(`/api/goals/${id}`, { method: 'DELETE' }),
  outlook: () => request<OutlookView>('/api/outlook'),
  calendar: (month: string) => request<CalendarView>(`/api/calendar${query({ month })}`),
  recurring: () => request<{ items: RecurringItem[] }>('/api/recurring'),
  markRecurring: (key: string, label: 'subscription' | 'recurring' | 'none' | null) =>
    request<{ ok: true }>('/api/recurring/mark', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, label }) }),
  ignoredRecurring: () => request<{ items: RecurringItem[] }>('/api/recurring/ignored'),
  /** Corrects the name, expected amount (cents) and day of a detected expense; null fields go back to the detected value. */
  overrideRecurring: (key: string, edit: { name: string | null; amount: number | null; dayOfMonth: number | null }) =>
    request<{ ok: true }>('/api/recurring/override', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, ...edit }) }),
  /** Says one merchant name is the same item as another; `into` null separates them again. */
  mergeRecurring: (from: string, into: string | null) =>
    request<{ ok: true }>('/api/recurring/merge', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, into }) }),
  /** Recent transactions that could have paid a late recurring item. */
  paymentCandidates: (key: string) => request<{ items: PaymentCandidate[] }>(`/api/recurring/candidates${query({ key })}`),
  /** Says which transaction paid a late item; `linked` false takes it back. */
  linkRecurring: (input: { key: string; dayOfMonth: number; transactionId: string; linked?: boolean }) =>
    request<{ ok: true }>('/api/recurring/link', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  ignoreRecurring: (key: string, ignored: boolean) =>
    request<{ ok: true }>('/api/recurring/ignore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, ignored }) }),
  spendingCompare: (month?: string) => request<CompareView>(`/api/spending/compare${query({ month })}`),
  spendingTrend: (months: number) => request<TrendView>(`/api/spending/trend${query({ months })}`),
  netWorth: () => request<NetWorthView>('/api/networth'),
  investments: () => request<InvestmentsView>('/api/investments'),
  proceeds: () => request<ProceedsView>('/api/proceeds'),
  fundDocuments: () => request<FundDocumentsView>('/api/investments/documents'),
  addManualProceed: (entry: { kind: ProceedKind; code: string; amount: number; day: string }) =>
    request<ManualProceed>('/api/proceeds/manual', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }),
  updateManualProceed: (id: string, entry: { kind: ProceedKind; code: string; amount: number; day: string }) =>
    request<ManualProceed>(`/api/proceeds/manual/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }),
  removeManualProceed: (id: string) => request<{ ok: true }>(`/api/proceeds/manual/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  allocation: (amount?: number) => request<AllocationView & { config: Plan }>(`/api/allocation${amount ? `?amount=${amount}` : ''}`),
  saveAllocation: (plan: Plan) => request<{ plan: Plan }>('/api/allocation', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(plan) }),
  importAllocationAssets: (input: { classId: string; text: string; dimensionId?: string }) => request<{ plan: Plan; report: { added: number; updated: number; skipped: string[]; createdValues: string[] } }>('/api/allocation/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  balance: (query: string) => request<BalanceView>(`/api/allocation/balance${query}`),
  suggestAllocationFill: () => request<{ asked: number; suggestions: FillSuggestion[]; costUsd: number; stoppedBy: 'budget' | 'error' | null }>('/api/allocation/suggest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  applyAllocationFill: (choices: Array<{ key: string; classId?: string; values?: Array<{ dimensionId: string; valueId?: string; valueName?: string }> }>) =>
    request<{ plan: Plan; applied: number; created: string[] }>('/api/allocation/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choices }) }),
  uploadAllocationReport: (file: Blob) => request<{ id: string; review: ReportReview; ai: AiOutcome }>('/api/allocation/reports', { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file }),
  allocationReports: () => request<{ reports: ReportSummary[] }>('/api/allocation/reports'),
  allocationReport: (id: string) => request<{ summary: ReportSummary; review: ReportReview }>(`/api/allocation/reports/${encodeURIComponent(id)}`),
  applyAllocationReport: (id: string, input: { sections: string[]; removeAssetIds?: string[] }) => request<ApplyOutcome>(`/api/allocation/reports/${encodeURIComponent(id)}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  editAllocationReport: (id: string, input: { classes?: Array<{ name: string; targetPct: number; capPct: number | null; minWealth: number | null }>; assets?: Array<{ className: string; code: string; segment: string | null; status: string; weightPct: number | null }>; slices?: Array<{ kind: 'indexer' | 'issuer'; name: string; targetPct: number | null }> }) =>
    request<{ review: ReportReview }>(`/api/allocation/reports/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  compareAllocationReports: (from: string, to: string) => request<ReportComparison>(`/api/allocation/reports/compare${query({ from, to })}`),
  allocationReportTimeline: () => request<{ points: TimelinePoint[] }>('/api/allocation/reports/timeline'),
  deleteAllocationReport: (id: string) => request<Record<string, never>>(`/api/allocation/reports/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  allocationStarter: () => request<{ plan: Plan }>('/api/allocation/starter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  setInvestmentHidden: (id: string, hidden: boolean) =>
    request<{ ok: true }>(`/api/investments/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden }) }),
  setInvestmentTerms: (id: string, terms: FixedTerms | null) =>
    request<{ ok: true }>(`/api/investments/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ terms }) }),
  setInvestmentCost: (id: string, cost: number | null) =>
    request<{ ok: true }>(`/api/investments/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cost }) }),
  investmentBenchmarks: (from: string) => request<{ fetchedAt: string | null; series: Array<{ key: string; label: string; points: Array<{ day: string; index: number }> }> }>(`/api/investments/benchmarks?from=${from}`),
  addManualInvestment: (entry: ManualInvestmentInput) =>
    request<ManualInvestment>('/api/investments/manual', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }),
  saveLot: (lot: { key: string; unit: number | null; min: number | null }) =>
    request<{ ok: true }>('/api/allocation/lots', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lot) }),
  addManualSale: (sale: { positionId: string; quantity: number | null; amount: number; day: string }) =>
    request<ManualInvestment>('/api/investments/manual', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ side: 'sell', ...sale }) }),
  removeManualInvestment: (id: string) => request<{ ok: true }>(`/api/investments/manual/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  settleManualInvestment: (id: string) =>
    request<{ ok: true }>(`/api/investments/manual/${encodeURIComponent(id)}/settle`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  setInvestmentGoal: (goal: number | null) =>
    request<{ ok: true }>('/api/investments/goal', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal }) }),
  addAsset: (name: string, kind: 'asset' | 'liability', value: number | null) =>
    request<{ id: number }>('/api/assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, kind, value }) }),
  setAssetValue: (id: number, day: string, value: number | null) =>
    request<Record<string, never>>(`/api/assets/${id}/values`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ day, value }) }),
  updateAsset: (id: number, patch: { name?: string; archived?: boolean }) =>
    request<Record<string, never>>(`/api/assets/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }),
  deleteAsset: (id: number) => request<Record<string, never>>(`/api/assets/${id}`, { method: 'DELETE' }),
  budgets: (month: string) => request<BudgetsView>(`/api/budgets${query({ month })}`),
  setBudget: (scope: 'category' | 'group', name: string, month: string, amount: number | null, recurring: boolean) =>
    request<Record<string, never>>('/api/budgets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope, name, month, amount, recurring }) }),
  /** No limit from this month on: ends a budget that repeats from an earlier month. */
  stopBudget: (scope: 'category' | 'group', name: string, month: string) =>
    request<Record<string, never>>('/api/budgets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope, name, month, stop: true }) }),
  budgetSuggestions: (month: string, months: number) => request<{ items: SuggestionLine[] }>(`/api/budgets/suggestions${query({ month, months })}`),
  createBudgets: (month: string, items: Array<{ name: string; amount: number }>) =>
    request<{ created: number }>('/api/budgets/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ month, items }) }),
  copyBudgets: (from: string, to: string, adjustPercent: number, overwrite: boolean) =>
    request<{ copied: number; skipped: number }>('/api/budgets/copy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, adjustPercent, overwrite }) }),
  rules: () => request<{ items: RuleRow[] }>('/api/rules'),
  ruleSuggestions: () => request<{ items: RuleSuggestion[] }>('/api/rules/suggestions'),
  acceptRuleSuggestion: (merchant: string, category: string) =>
    request<{ id: number }>('/api/rules/suggestions/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ merchant, category }) }),
  dismissRuleSuggestion: (merchant: string) =>
    request<Record<string, never>>('/api/rules/suggestions/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ merchant }) }),
  saveRule: (rule: { id?: number; name: string; autoName?: boolean; active: boolean; conditions: RuleConditions; actions: { category: string } }) =>
    request<Rule>(rule.id === undefined ? '/api/rules' : `/api/rules/${rule.id}`, { method: rule.id === undefined ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rule) }),
  setRuleActive: (id: number, active: boolean) => request<Rule>(`/api/rules/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }) }),
  deleteRuleById: (id: number) => request<Record<string, never>>(`/api/rules/${id}`, { method: 'DELETE' }),
  reorderRules: (ids: number[]) => request<Record<string, never>>('/api/rules/reorder', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) }),
  previewRule: (conditions: RuleConditions, category: string) =>
    request<RulePreview>('/api/rules/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conditions, actions: { category } }) }),
  exportRules: () => request<unknown>('/api/rules/export'),
  importRules: (file: unknown, overwrite: boolean) =>
    request<ImportReport>('/api/rules/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(file as object), overwrite }) }),
  categories: () => request<CategoriesResponse>('/api/categories'),
  addCategory: (name: string) => request<{ ok: true }>('/api/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }),
  setCategoryParent: (name: string, parent: string | null) =>
    request<{ ok: true }>(`/api/categories/${encodeURIComponent(name)}/parent`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parent }) }),
  bulkEdit: (ids: string[], change: { category: string | null } | { ignored: boolean } | { status: 'pending' | 'posted' | null } | { cycleKey: string | null }, options: { applyToSimilar?: boolean } = {}) =>
    request<{ ok: true; changed: number; skipped: number; ruled?: number }>('/api/transactions/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, ...change, ...(options.applyToSimilar ? { applyToSimilar: true } : {}) }) }),
  income: () => request<{ items: IncomeItem[] }>('/api/income'),
  saveIncome: (id: number | null, item: Omit<IncomeItem, 'id'>) =>
    request<{ id: number }>(id === null ? '/api/income' : `/api/income/${id}`, { method: id === null ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item) }),
  deleteIncome: (id: number) => request<Record<string, never>>(`/api/income/${id}`, { method: 'DELETE' }),
  loans: () => request<LoansView>('/api/loans'),
  createLoan: (input: { name: string; accountId: string; principal: number; total: number; installments: number; firstDue: string; takenOn: string }) =>
    request<{ id: number }>('/api/loans', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  deleteLoan: (id: number) => request<Record<string, never>>(`/api/loans/${id}`, { method: 'DELETE' }),
  saveGroup: (current: string | null, name: string, members: string[]) =>
    request<{ ok: true }>(current === null ? '/api/category-groups' : `/api/category-groups/${encodeURIComponent(current)}`, { method: current === null ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, members }) }),
  deleteGroup: (name: string) => request<{ ok: true }>(`/api/category-groups/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  renameCategory: (name: string, to: string) =>
    request<{ ok: true }>(`/api/categories/${encodeURIComponent(name)}/rename`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }) }),
  undoRenameCategory: (name: string) => request<{ ok: true }>(`/api/categories/${encodeURIComponent(name)}/rename`, { method: 'DELETE' }),
  deleteCategory: (name: string, to: string) => request<{ ok: true }>(`/api/categories/${encodeURIComponent(name)}?to=${encodeURIComponent(to)}`, { method: 'DELETE' }),
  decideProposal: (name: string, accept: boolean) => request<{ ok: true }>('/api/ai/category-proposal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, accept }) }),
  deleteRule: (match: string) => request<{ ok: true }>(`/api/category-rules/${encodeURIComponent(match)}`, { method: 'DELETE' }),
  setCycleSettled: (accountId: string, cycleKey: string, settled: boolean | null) =>
    request<{ ok: true }>('/api/cycles', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId, cycleKey, settled }) }),
  editBill: (accountId: string, cycleKey: string, edit: { total?: number | null; closingDate?: string | null; dueDate?: string | null; status?: 'paid' | 'unpaid' | null } | { reset: true }) =>
    request<{ ok: true }>('/api/cycles/edit', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId, cycleKey, ...edit }) }),
  cycles: (accountId: string) => request<{ accountId: string; cycles: Cycle[] }>(`/api/cycles${query({ accountId })}`),
  freshness: () => request<FreshnessView>('/api/freshness'),
  hideHealth: (id: string, hide: boolean) => request<{ ok: true }>(`/api/health/${hide ? 'hide' : 'show'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }),
  commitments: () => request<CommitmentsView>('/api/commitments'),
  saveCommitment: (id: number | null, input: { day?: string; amount?: number; direction?: 'in' | 'out'; description?: string; category?: string | null; accountId?: string | null; matchText?: string | null; cancelled?: boolean }) =>
    request<Record<string, unknown>>(id === null ? '/api/commitments' : `/api/commitments/${id}`, { method: id === null ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  deleteCommitment: (id: number) => request<Record<string, never>>(`/api/commitments/${id}`, { method: 'DELETE' }),
  connections: () => request<ConnectionsView>('/api/connections'),
  addConnection: (sourceId: 'pluggy' | 'auvp', itemId: string, label: string) =>
    request<{ ok: true }>('/api/connections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceId, itemId, label }) }),
  changeConnection: (sourceId: 'pluggy' | 'auvp', itemId: string, change: { label?: string; enabled?: boolean }) =>
    request<{ ok: true }>('/api/connections/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceId, itemId, ...change }) }),
  removeConnection: (sourceId: 'pluggy' | 'auvp', itemId: string) =>
    request<{ ok: true }>('/api/connections/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceId, itemId }) }),
  aiOptions: () => request<AiOptionsView>('/api/ai/settings'),
  saveAiOptions: (input: { enabled?: boolean | null; model?: string | null; fallbackModel?: string | null; matchModel?: string | null; monthlyBudgetUsd?: number | null }) =>
    request<AiOptionsView>('/api/ai/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  /** The owner opened Meu Pluggy to refresh: the server checks it every few seconds for a while. */
  setConnectionLink: (institution: string, url: string | null) =>
    request<{ ok: true }>('/api/connection-links', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ institution, url }) }),
  watchSources: () => request<{ until: string }>('/api/sources/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  /** Asks the sources that take a refresh through their API (AUVP) to read their banks now. 202 when one accepted, 200 when every one is blocked by its quota. */
  setConnectionProducts: (sourceId: 'pluggy' | 'auvp', itemId: string, use: string[]) =>
    request<{ ok: true }>('/api/connections/products', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceId, itemId, use }) }),
  checkSource: (sourceId: string) => request<{ asked: true }>('/api/sources/check', { method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceId }) }),
  refreshSources: () => request<RefreshReply>('/api/sources/refresh', { method: 'POST', signal: AbortSignal.timeout(90_000), headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  marketStatus: () => request<{ sources: MarketSource[] }>('/api/market/status'),
  sourceStatus: () => request<{ sources: SourceState[] }>('/api/sources/status', { signal: AbortSignal.timeout(15_000) }),
  refreshQuota: () => request<{ sources: QuotaState[] }>('/api/sources/refresh'),
  resetState: () => request<{ available: boolean; running?: boolean; mode?: 'soft' | 'hard' | null; step?: string | null; startedAt?: string | null; finishedAt?: string | null; result?: 'completed' | 'failed' | null; summary?: string | null; error?: string | null }>('/api/reset'),
  startReset: (mode: 'soft' | 'hard') => request<{ started: true }>('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode }) }),
  /** The saved state of the tags written to AUVP, or null when AUVP is not configured (the route does not exist). Asks AUVP nothing. */
  auvpTagsState: () => request<AuvpTagsState & { plan: null }>('/api/auvp/tags?plan=0').catch((e: unknown) => (e instanceof ApiError && e.status === 404 ? null : Promise.reject(e))),
  /** What would be written. Reads AUVP, so it takes a few seconds. */
  auvpTagsPlan: () => request<AuvpTagsState & { plan: TagPlanSummary }>('/api/auvp/tags'),
  applyAuvpTags: () => request<AuvpTagsState & { plan: TagPlanSummary | null; result: AuvpApplyResult }>('/api/auvp/tags/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) }),
  setAuvpTagsAuto: (enabled: boolean) => request<AuvpTagsState>('/api/auvp/tags/auto', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) }),
  findings: () => request<{ items: FindingItem[] }>('/api/findings'),
  /**
   * Sends one statement PDF as the raw body, the file name in the query (shown back to no one: the server ignores it).
   * Reading it writes nothing, so the screens are not reloaded.
   */
  uploadBill: (file: Blob, name: string) =>
    request<BillPreview | AccountPreview | ImageOnly>(`/api/bill-files${query({ name: name.slice(0, 200) })}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file }),
  previewBill: (input: { fileHash: string; accountId?: string; targets?: Record<string, string> }) =>
    request<BillPreview | AccountPreview>('/api/bill-files/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  applyBill: (input: { fileHash: string; accountId?: string; targets?: Record<string, string>; removeManual?: string[] }) =>
    request<ApplyResult>('/api/bill-files/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  billImports: () => request<{ items: BillImportView[] }>('/api/bill-files'),
  undoBillImport: (id: number) => request<{ removed: number; restoredManual: number }>(`/api/bill-files/${id}`, { method: 'DELETE' }),
  readBillWithAi: (input: { fileHash: string; image: string }) =>
    request<BillPreview>('/api/bill-files/vision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
  layout: (device: Device = 'desktop', page: Page = 'dashboard') => request<Layout>(`/api/layout?device=${device}&page=${page}`),
  saveLayout: (layout: Layout, device: Device = 'desktop', page: Page = 'dashboard') => request<Layout>(`/api/layout?device=${device}&page=${page}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(layout) }),
};

export type { FixedTerms };
