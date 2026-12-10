import { merchantOf } from '../core/merchant.ts';
import type { TransactionState } from '../core/canonical.ts';
import type { Cents } from '../core/money.ts';
import { DATA_START, localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { cyclesFor } from './cycles.ts';
import { estimatedTransactions } from './installments.ts';
import { detectRecurring, recurringAliases, recurringKeyOf, recurringScopes } from './recurring.ts';
import { effectiveTransactions, visibleAccounts, type EffectiveTransaction, type ViewOptions } from './scope.ts';
import { isNonSpending } from './views.ts';
import { isYield } from './roles.ts';
import { stamp, type Stamped } from './stamp.ts';

/** An amount typed in the search box ("4,61", "R$ 4,61", "4.61", "1.234,56"), in cents; null when the text is not an amount. */
export function amountInText(text: string): Cents | null {
  const cleaned = text.replace(/^[-+]?\s*(r\$)?\s*/i, '').trim();
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:[,.](\d{1,2}))?$/.exec(cleaned);
  if (!m) return null;
  return Number(m[1]!.replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export type SortKey = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';

export interface ExplorerQuery {
  from?: string;
  to?: string;
  accountIds?: string[];
  institutions?: string[];
  /** Category names. The empty string stands for "no category". */
  categories?: string[];
  kind: 'all' | 'expense' | 'income';
  /** Text searched in the name shown (the owner's own name when there is one), the bank description, the raw description and the category. */
  q?: string;
  /** A merchant name as the spending view shows it (see `merchantName`). */
  merchant?: string;
  /** Merchant names as `merchantOf` gives them; keeps a transaction that matches any of them. */
  origins?: string[];
  /** Source ids (`pluggy`, `pdf`, `manual`...); keeps a transaction that has at least one of them. */
  sources?: string[];
  /** `only` keeps installment charges (listed or estimated), `none` keeps the rest. */
  installment?: 'only' | 'none';
  /** Only charges with an amount in a foreign currency. */
  international?: boolean;
  /** Only transactions with no category. */
  uncategorized?: boolean;
  /** Only transactions the owner gave a name of their own (`customName`). */
  named?: boolean;
  /** Only charges that have a refund (`reversal` on the charge side); the refund row itself is not kept. */
  refunded?: boolean;
  status?: 'pending' | 'posted';
  states?: TransactionState[];
  /** Bounds on the absolute amount, in cents. */
  min?: Cents;
  max?: Cents;
  /** `open` or a due month (YYYY-MM): keeps only card transactions inside that billing cycle. */
  cycle?: string;
  /** Leave out card payments, moves between own accounts and investments, as the spending view does. */
  spendingOnly?: boolean;
  /** What the spending view adds up: no roles, and card credits (refunds) count against the spending. Bank money in is left out. */
  netSpending?: boolean;
  /** Leave out moves between the user's own accounts, as the cash flow view does. */
  hideOwnTransfers?: boolean;
  /** Leaves out investment moves (applications, redemptions, contributions), which are money put away or taken back, not money in or out. */
  hideInvestments?: boolean;
  /** Only the transactions that are a move into or out of investments, or a yield they paid. */
  investmentsOnly?: boolean;
  /** Only charges of merchants that are recurring (detected or marked by the owner): `subscription`, `recurring` (the other marked or detected ones) or `any`. */
  recurrence?: 'any' | 'subscription' | 'recurring';
  sort: SortKey;
  limit: number;
  offset: number;
  includeExcluded?: boolean;
  /** Show charges dated after today (planned installments). Left out unless a cycle or an end day is chosen. */
  future?: boolean;
  /** List a refund on its own row even when its purchase is in the result. The Transactions screen folds it into the purchase; a caller that counts every row turns this off. Default true. */
  foldRefunds?: boolean;
}

export interface ExplorerRow extends EffectiveTransaction {
  account: { institution: string; name: string; last4: string | null; kind: string };
}

export interface Facet {
  name: string;
  count: number;
  /** Money out minus money in for the group, positive when it is mostly spending. */
  amount: Cents;
}

export interface ExplorerResult extends Stamped {
  total: number;
  items: ExplorerRow[];
  sums: { count: number; income: Cents; expense: Cents; net: Cents };
  /** The part of `sums` that is not income or spending: card payments, moves between own accounts and investments. The screen says so beside the totals. */
  internal: { count: number; income: Cents; expense: Cents };
  /** The part of `sums` that is made of estimated installments (billed by the bank, never listed): their number and amount. */
  estimated: { count: number; expense: Cents };
  /** Counts for each filter option. A facet ignores its own filter, so the other options stay visible. */
  facets: { categories: Facet[]; origins: Facet[]; sources: Facet[]; accounts: Array<Facet & { id: string; institution: string; kind: string; last4: string | null }>; institutions: Facet[] };
  /** Smallest and largest absolute amount among the rows that match every filter except `min` and `max`, so a slider keeps its scale while it moves. Zero for both when nothing matches. */
  amountRange: { min: Cents; max: Cents };
  /** Date range of each card cycle chosen, for the screen to show. */
  cycleRanges: Record<string, { from: string; to: string; dueDate: string }>;
}

type Dimension = 'category' | 'account' | 'institution' | 'origin' | 'source' | 'amount';

export function explore(store: Store, query: ExplorerQuery, now: Date, opts: ViewOptions = {}): ExplorerResult {
  const accounts = visibleAccounts(store, opts);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  // `real` feeds the bill cycles; the estimated installments (billed by the bank, never listed) join only the list and its sums, because the bill totals already add them.
  const real = effectiveTransactions(store, { ...opts, includeExcluded: query.includeExcluded }, accounts);
  const all = [...real, ...estimatedTransactions(store, now, opts, query.includeExcluded ? undefined : real)];
  const today = localDay(now.toISOString());

  const cycleRanges: ExplorerResult['cycleRanges'] = {};
  if (query.cycle !== undefined) {
    for (const account of accounts.filter((a) => a.kind === 'credit_card')) {
      const cycles = cyclesFor(store, account, real, today);
      const chosen = query.cycle === 'open' ? cycles.find((c) => c.status === 'open') : cycles.find((c) => c.key === query.cycle);
      if (chosen) cycleRanges[account.id] = { from: chosen.from, to: chosen.to, dueDate: chosen.dueDate };
    }
  }

  // The spending view labels uncategorized money "Sem categoria"; accept that label as well as the empty value.
  const wantedCategories = query.categories?.map((c) => (c === 'Sem categoria' ? '' : c));
  const text = query.q?.trim().toLowerCase();
  // A number in the search box also finds the transactions of that amount (the Valor filter without opening it).
  const searchedAmount = text ? amountInText(text) : null;
  const scopes = query.recurrence ? recurringScopes(store) : undefined;
  const aliases = query.recurrence ? recurringAliases(store) : undefined;
  const recurringKeys = query.recurrence ? new Map(detectRecurring(store, now, opts).filter((i) => !i.possible).map((i) => [i.key, i.label])) : null;
  const wanted = (skip?: Dimension) => (t: EffectiveTransaction): boolean => {
    const account = byId.get(t.accountId);
    if (!account) return false;
    const day = localDay(t.occurredAt);
    // Data from before the start stays in the database for installments and bills, but is not browsable, except as part of a chosen bill.
    if (day < DATA_START && query.cycle === undefined) return false;
    if (query.future !== true && query.cycle === undefined && query.to === undefined && day > today) return false;
    // An installment of a bill that has not come yet is a plan, not a charge: it shows only when the future option is on.
    if (t.estimated && t.status === 'pending' && query.future !== true) return false;
    if (query.from !== undefined && day < query.from) return false;
    if (query.to !== undefined && day > query.to) return false;
    if (skip !== 'account' && query.accountIds?.length && !query.accountIds.includes(t.accountId)) return false;
    if (skip !== 'institution' && query.institutions?.length && !query.institutions.includes(account.institution)) return false;
    if (skip !== 'category' && wantedCategories?.length && !wantedCategories.includes(t.category ?? '')) return false;
    if (query.kind === 'expense' && t.amount >= 0) return false;
    if (query.kind === 'income' && t.amount <= 0) return false;
    if (query.status !== undefined && t.status !== query.status) return false;
    if (query.states?.length && !query.states.includes(t.state)) return false;
    const size = Math.abs(t.amount);
    if (query.merchant !== undefined && merchantOf(t) !== query.merchant) return false;
    if (skip !== 'amount' && query.min !== undefined && size < query.min) return false;
    if (skip !== 'amount' && query.max !== undefined && size > query.max) return false;
    if (skip !== 'origin' && query.origins?.length && !query.origins.includes(merchantOf(t))) return false;
    if (skip !== 'source' && query.sources?.length && !t.sourceIds.some((s) => query.sources!.includes(s))) return false;
    if (query.installment !== undefined && (t.installment !== null || t.estimated === true) !== (query.installment === 'only')) return false;
    if (query.international && !t.foreign) return false;
    if (query.uncategorized && t.category !== null) return false;
    if (query.named && t.customName === null) return false;
    if (query.refunded && t.reversal?.side !== 'charge') return false;
    if (query.spendingOnly && isNonSpending(t)) return false;
    if (query.netSpending && (isNonSpending(t) || (t.amount > 0 && account.kind !== 'credit_card' && !t.reversal))) return false;
    if (query.hideOwnTransfers && t.role === 'own_transfer') return false;
    if (query.hideInvestments && t.role === 'investment') return false;
    if (query.investmentsOnly && t.role !== 'investment' && !isYield(t.description, t.operation)) return false;
    if (recurringKeys && query.recurrence) {
      const key = recurringKeyOf(t, scopes, aliases);
      if (!recurringKeys.has(key)) return false;
      const label = recurringKeys.get(key) ?? null;
      if (query.recurrence === 'subscription' && label !== 'subscription') return false;
      if (query.recurrence === 'recurring' && label === 'subscription') return false;
    }
    if (query.cycle !== undefined) {
      const range = cycleRanges[t.accountId];
      if (!range) return false;
      // A charge the owner moved to a bill belongs to that bill, whatever its date.
      if (t.billCycle ? t.billCycle !== range.dueDate.slice(0, 7) : day < range.from || day > range.to) return false;
    }
    if (text) {
      const haystack = `${t.title} ${t.description} ${t.descriptionRaw ?? ''} ${t.category ?? ''}`.toLowerCase();
      if (!haystack.includes(text) && !(searchedAmount !== null && size === searchedAmount)) return false;
    }
    return true;
  };

  const matching = all.filter(wanted());
  const order: Record<SortKey, (a: EffectiveTransaction, b: EffectiveTransaction) => number> = {
    date_desc: (a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id),
    date_asc: (a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id),
    amount_desc: (a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.id.localeCompare(b.id),
    amount_asc: (a, b) => Math.abs(a.amount) - Math.abs(b.amount) || a.id.localeCompare(b.id),
  };
  matching.sort(order[query.sort]);

  let income = 0;
  let expense = 0;
  const internal = { count: 0, income: 0, expense: 0 };
  const estimated = { count: 0, expense: 0 };
  for (const t of matching) {
    if (t.estimated) {
      estimated.count += 1;
      estimated.expense += -t.amount;
    }
    if (t.amount >= 0) income += t.amount;
    else expense += -t.amount;
    if (isNonSpending(t)) {
      internal.count += 1;
      if (t.amount >= 0) internal.income += t.amount;
      else internal.expense += -t.amount;
    }
  }

  const facet = (skip: Dimension, key: (t: EffectiveTransaction) => string): Map<string, Facet> => {
    const map = new Map<string, Facet>();
    for (const t of all.filter(wanted(skip))) {
      const name = key(t);
      const entry = map.get(name) ?? { name, count: 0, amount: 0 };
      entry.count += 1;
      entry.amount += -t.amount;
      map.set(name, entry);
    }
    return map;
  };
  // A transaction with two sources counts once for each.
  const sourceFacets = new Map<string, Facet>();
  for (const t of all.filter(wanted('source'))) {
    for (const id of new Set(t.sourceIds)) {
      const entry = sourceFacets.get(id) ?? { name: id, count: 0, amount: 0 };
      entry.count += 1;
      entry.amount += -t.amount;
      sourceFacets.set(id, entry);
    }
  }
  const originFacets = facet('origin', merchantOf);
  originFacets.delete('');
  let low = Infinity;
  let high = 0;
  for (const t of all.filter(wanted('amount'))) {
    const size = Math.abs(t.amount);
    if (size < low) low = size;
    if (size > high) high = size;
  }
  const sortFacets = (map: Map<string, Facet>) => [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const accountFacets = facet('account', (t) => t.accountId);

  // A refund is shown on the row of its purchase when both are in the result; the sums above still count both.
  const inResult = new Set(matching.map((t) => t.id));
  const shown = query.foldRefunds === false ? matching : matching.filter((t) => !(t.reversal?.side === 'refund' && inResult.has(t.reversal.otherId)));
  const items = shown.slice(query.offset, query.offset + query.limit).map((t) => {
    const a = byId.get(t.accountId)!;
    return { ...t, account: { institution: a.institution, name: a.name, last4: a.last4, kind: a.kind } };
  });

  return {
    ...stamp(accounts, now),
    total: shown.length,
    items,
    sums: { count: matching.length, income, expense, net: income - expense },
    internal,
    estimated,
    facets: {
      categories: sortFacets(facet('category', (t) => t.category ?? '')),
      accounts: [...accountFacets.values()].map((f) => { const a = byId.get(f.name); return { ...f, id: f.name, name: a?.name ?? '', institution: a?.institution ?? '', kind: a?.kind ?? '', last4: a?.last4 ?? null }; }).sort((a, b) => b.count - a.count),
      origins: sortFacets(originFacets).slice(0, 200),
      sources: sortFacets(sourceFacets),
      institutions: sortFacets(facet('institution', (t) => byId.get(t.accountId)?.institution ?? '')),
    },
    amountRange: { min: low === Infinity ? 0 : low, max: high },
    cycleRanges,
  };
}
