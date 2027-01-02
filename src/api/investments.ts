import { addMonths, dayNumber } from '../core/dates.ts';
import { localDay } from '../core/time.ts';
import { mergePositions, positionId, SOURCE_PRIORITY } from '../core/position-merge.ts';
import { applyQuotes, readQuotes } from './quote-cache.ts';
import { readHistory, repriceReadings } from './market-cache.ts';
import { readFundamentals } from './fundamentals.ts';
import { applySales, MANUAL_SOURCE, pendingPositions, readManual } from './manual-investments.ts';
import type { Store, StoredSourceInvestment } from '../store/store.ts';
import { heldOf } from './held.ts';
import { collectProceeds, totalsOf, type ProceedsTotals } from './proceeds.ts';
import { estimateMaturity, readTerms, sourceTerms, type Estimate, type FixedTerms } from './fixed-income.ts';
import { latestCdi, yearlyIndexes } from './benchmarks.ts';
import { expectedIndexes } from './focus.ts';
import { effectiveRules, effectiveSecurities } from './tax-settings.ts';
import { estimateCosts, type CostEstimate } from './position-cost.ts';
import { monthlyFlows, type InvestmentMonth } from './investment-flows.ts';
import { effectiveTransactions, visibleAccounts, type ViewOptions } from './scope.ts';

/** A position's figures older than this are shown with their date: Meu Pluggy can lag by months, and the number may no longer be true. */
export const STALE_POSITION_DAYS = 45;

export interface PositionRow {
  id: string;
  institution: string;
  name: string;
  /** What kind of investment it is, in the owner's words (Tesouro Direto, Ações, Fundos imobiliários ...). */
  kind: string;
  code: string | null;
  /** What it pays or follows (Selic, IPCA+, CDI, Prefixado), or the market it is in (Ações, Fundos imobiliários). */
  indexer: string;
  /** What it is worth now, in cents. */
  value: number;
  /** What was put in: what the owner typed, or else what the source says. */
  cost: number | null;
  /** Where the cost comes from. */
  /** Who the cost is from: the owner, a source (its figure, or its purchases and sales), an estimate from the history of the position, or nobody. */
  costFrom: 'source' | 'owner' | 'estimate' | null;
  /** The owner typed the cost for another quantity than the position has now (a purchase or a sale since), so it may be out of date. */
  costStale: boolean;
  /** The quantity the position had when the owner typed the cost. */
  costQuantity: number | null;
  /** Value minus cost, when the cost is known. */
  result: number | null;
  /** What this position's ticker paid (dividends, JCP, income of a fund) since the app has records, and in the last twelve months. Zero when it paid nothing or has no ticker. */
  income: number;
  income12m: number;
  quantity: number | null;
  /** How much the price of one unit moved between the two latest readings of the source with different dates (a fraction: 0.01 is 1%). Null without a quantity or a second reading. */
  priceChange: number | null;
  /** The date of the earlier reading `priceChange` is measured from. */
  priceChangeSince: string | null;
  purchaseDay: string | null;
  dueDay: string | null;
  /** What the owner typed about a fixed-income title, and what it is expected to pay at maturity. */
  terms?: FixedTerms | null;
  estimate?: Estimate | null;
  /** `priceChange` is the market's change since the previous close. */
  dayChange?: boolean;
  /** Lowest and highest unit price of the last 52 weeks, in cents. */
  range52?: { low: number; high: number };
  /** Indicators of the ticker, when a public source gives them. */
  indicators?: { pvp?: number; dy?: number; pl?: number; vacancy?: number; from: string; at: string };
  /** The day of the official Treasury price that values the position; absent when the value is not from it. */
  officialAt?: string;
  /** When the market quote that values the position was read; absent when the value is the source's. */
  quotedAt?: string;
  /** The day the source's figures are from. */
  referenceDay: string | null;
  /** The figures are older than STALE_POSITION_DAYS, so they may no longer be true. */
  stale: boolean;
  /** Money a bank keeps outside the balance (a piggy bank), which can be taken back at once. It has no cost of its own and no maturity. */
  liquid: boolean;
  /** A contribution the owner typed by hand, counted until a source shows the real position: the day of the purchase. Null for real positions. */
  manualSince: string | null;
}

export type { InvestmentMonth };

export interface InvestmentsView {
  generatedAt: string;
  /** Sum of the positions with a balance. */
  total: number;
  /** Cash in the accounts marked as investment accounts: money waiting to be invested. */
  cash: number;
  /** Of the positions whose cost is known: the cost, the value and the difference. */
  withCost: { cost: number; value: number; result: number; /** What those positions paid out since the app has records. */ income: number; positions: number };
  /** Everything the held assets and the sold ones paid (dividends, JCP, fund income, coupons): the total over the records, the last twelve months and this year. */
  income: ProceedsTotals;
  /** Positions whose cost the source does not give (stocks and funds from some brokers). */
  withoutCost: number;
  /** The part of `total` that is money held outside an account's balance, which can be taken back at once. */
  liquid: number;
  stale: boolean;
  byKind: Array<{ kind: string; value: number }>;
  byInstitution: Array<{ institution: string; value: number }>;
  byIndexer: Array<{ indexer: string; value: number }>;
  /** The biggest positions with their share of the total, so a concentration is easy to see. */
  top: Array<{ id: string; name: string; value: number; share: number }>;
  positions: PositionRow[];
  /** Sales typed by hand that the sources do not show yet; their money is already out of the positions. */
  pendingSales: Array<{ id: string; name: string; code: string | null; amount: number; quantity: number | null; day: string }>;
  /** Positions with a balance that the owner chose to hide. */
  hiddenPositions: PositionRow[];
  /** Positions that end within three years, soonest first. */
  maturities: Array<{ id: string; name: string; institution: string; dueDay: string; value: number }>;
  /** What falls due in each year, from the first one on, for every position with a due day (the ladder of maturities). */
  ladder: Array<{ year: string; value: number; count: number }>;
  /** The last twelve months, oldest first. */
  months: InvestmentMonth[];
  /** What the owner wants to put into investments each month, in cents. Null when none was set. */
  monthlyGoal: number | null;
  /** The total on each day the app read the positions, oldest first. Only from the day the app started saving them. */
  history: Array<{ day: string; total: number }>;
  /**
   * The return of the portfolio from the change in the price of what is held, as an index that starts at 100 on the first day the app
   * read the positions. A purchase or a sale does not move it: each day counts only what the units held the day before gained or lost.
   */
  quotaReturn: Array<{ day: string; index: number }>;
  /** What was put into the positions with a known cost and a purchase day, added up by day: the line the value is compared with. */
  invested: Array<{ day: string; total: number }>;
}

const KIND_BY_SUBTYPE: Record<string, string> = {
  TREASURY: 'Tesouro Direto',
  CDB: 'CDB',
  LCI: 'LCI',
  LCA: 'LCA',
  CRI: 'CRI',
  CRA: 'CRA',
  DEBENTURE: 'Debêntures',
  STOCK: 'Ações',
  REAL_ESTATE_FUND: 'Fundos imobiliários',
  ETF: 'ETFs',
  BDR: 'BDRs',
  INVESTMENT_FUND: 'Fundos',
  MULTIMARKET_FUND: 'Fundos',
  FIXED_INCOME_FUND: 'Fundos',
  EQUITY_FUND: 'Fundos',
  PENSION: 'Previdência',
  COE: 'COE',
};
const KIND_BY_TYPE: Record<string, string> = { FIXED_INCOME: 'Renda fixa', EQUITY: 'Renda variável', ETF: 'ETFs', MUTUAL_FUND: 'Fundos', COE: 'COE', SECURITY: 'Outros', OTHER: 'Outros' };

export function kindOf(type: string, subtype: string | null): string {
  return (subtype ? KIND_BY_SUBTYPE[subtype] : undefined) ?? KIND_BY_TYPE[type] ?? 'Outros';
}

const MATURITY_YEARS = 3;
const MONTHS_SHOWN = 12;

/**
 * Active positions with a balance, split into visible and owner-hidden. Sold positions are excluded. Positions that two sources (or two
 * connections of one) report for the same account are folded into one (see `mergePositions`); a choice the owner made on either twin, hiding
 * it or giving its cost, holds for the one that is shown. `dropped` counts what was folded or found gone.
 */
export function activeInvestments(store: Store): { visible: StoredSourceInvestment[]; hidden: StoredSourceInvestment[]; aliases: Map<string, string[]>; dropped: number; sold: Map<string, number>; quoted: Map<string, string>; official: Map<string, { day: string; change: number | null }> } {
  const hiddenKeys = store.listHiddenInvestmentKeys();
  const { kept, aliases, dropped } = mergePositions(store.listSourceInvestments(), SOURCE_PRIORITY);
  const visible: StoredSourceInvestment[] = [];
  const hidden: StoredSourceInvestment[] = [];
  for (const p of kept) {
    if (p.balance <= 0 || (p.status !== null && p.status !== 'ACTIVE')) continue;
    const id = positionId(p);
    (hiddenKeys.has(id) || (aliases.get(id) ?? []).some((a) => hiddenKeys.has(a)) ? hidden : visible).push(p);
  }
  // Contributions typed by hand count like positions until a source shows the real ones.
  for (const p of pendingPositions(store)) (hiddenKeys.has(positionId(p)) ? hidden : visible).push(p);
  // Sales typed by hand take from the positions until the sources show them.
  // Traded positions, typed ones included, are worth their quantity at the last quote.
  const priced = applyQuotes(store, visible);
  const after = applySales(store, priced.positions);
  return { visible: after.positions, hidden: applyQuotes(store, hidden).positions, aliases, dropped: dropped.length, sold: after.sold, quoted: priced.quoted, official: priced.official };
}

/** The owner's costs by position, with the ones given to a folded twin moved to the position that is shown. */
function costsWithAliases(costs: Map<string, { cost: number; quantity: number | null }>, aliases: Map<string, string[]>): Map<string, { cost: number; quantity: number | null }> {
  const out = new Map(costs);
  for (const [id, twins] of aliases) {
    if (out.has(id)) continue;
    const found = twins.map((t) => costs.get(t)).find((c) => c !== undefined);
    if (found) out.set(id, found);
  }
  return out;
}

/** What a position follows. Fixed income says it in `rateType`; a Treasury bond with no index in its name is a fixed-rate one. */
export function indexerOf(p: { type: string; subtype: string | null; name: string; rateType: string | null }): string {
  if (p.type !== 'FIXED_INCOME') return kindOf(p.type, p.subtype);
  const rate = (p.rateType ?? '').toUpperCase();
  if (rate === 'SELIC') return 'Selic';
  if (rate === 'IPCA') return 'IPCA+';
  if (rate === 'CDI' || rate === 'DI') return 'CDI';
  if (rate === 'PRE' || rate === 'PREFIXADO' || /prefixado|ltn|ntn-f/i.test(p.name)) return 'Prefixado';
  return 'Renda fixa';
}

function toRow(p: StoredSourceInvestment, today: string, costs: Map<string, { cost: number; quantity: number | null }>, estimates: Map<string, CostEstimate> = new Map(), paid: Map<string, { total: number; last12: number }> = new Map(), moves: Map<string, PriceChange> = new Map()): PositionRow {
  const id = `${p.sourceId}:${p.externalId}`;
  const typed = costs.get(id);
  const own = typed?.cost;
  // The owner's figure wins, then what the source says was put in, then what the purchases and sales add up to.
  const fromSource = (p.amountOriginal !== null && p.amountOriginal > 0 ? p.amountOriginal : null) ?? (p.tradeCost !== null && p.tradeCost !== undefined && p.tradeCost > 0 ? p.tradeCost : null);
  const estimate = estimates.get(id)?.cost ?? null;
  const cost = own ?? fromSource ?? estimate;
  return {
    id: `${p.sourceId}:${p.externalId}`,
    institution: p.institution,
    name: p.name,
    kind: kindOf(p.type, p.subtype),
    indexer: indexerOf(p),
    code: p.code,
    value: p.balance,
    cost,
    costFrom: own !== undefined ? 'owner' : fromSource !== null ? 'source' : estimate !== null ? 'estimate' : null,
    costStale: typed !== undefined && typed.quantity !== null && p.quantity !== null && Math.abs(typed.quantity - p.quantity) > 1e-6,
    costQuantity: typed?.quantity ?? null,
    result: cost !== null ? p.balance - cost : null,
    income: paid.get((p.code ?? '').trim().toUpperCase())?.total ?? 0,
    income12m: paid.get((p.code ?? '').trim().toUpperCase())?.last12 ?? 0,
    quantity: p.quantity,
    priceChange: moves.get(id)?.change ?? null,
    priceChangeSince: moves.get(id)?.since ?? null,
    purchaseDay: p.purchaseDate,
    dueDay: p.dueDate,
    referenceDay: p.referenceDate,
    stale: p.sourceId !== MANUAL_SOURCE && p.referenceDate !== null && dayNumber(today) - dayNumber(p.referenceDate) > STALE_POSITION_DAYS,
    liquid: false,
    manualSince: p.sourceId === MANUAL_SOURCE ? p.purchaseDate : null,
  };
}

/** What a bank keeps for the owner outside the available balance, shown as a position of immediate liquidity. Its cost is its value, so it adds no result of its own. */
function heldRow(account: { id: string; institution: string; balanceAsOf: string | null }, value: number, today: string): PositionRow {
  return {
    id: `held:${account.id}`, institution: account.institution, name: 'Cofrinho', kind: 'Liquidez imediata', indexer: 'Liquidez diária', code: null, value,
    cost: value, costFrom: 'source', costStale: false, costQuantity: null, result: 0, income: 0, income12m: 0, quantity: null, priceChange: null, priceChangeSince: null, purchaseDay: null, dueDay: null,
    referenceDay: account.balanceAsOf ? localDay(account.balanceAsOf) : today, stale: false, liquid: true, manualSince: null,
  };
}

const GOAL_KEY = 'investment_monthly_goal';

export function monthlyGoalOf(store: Store): number | null {
  const n = Number(store.getSetting(GOAL_KEY));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** The monthly amount the owner wants to invest, in cents; null takes it away. */
export function setMonthlyGoal(store: Store, goal: unknown, now: Date): { ok: true } | { ok: false; status: number; error: string } {
  if (goal !== null && (typeof goal !== 'number' || !Number.isInteger(goal) || goal <= 0 || goal > 100_000_000_000)) return { ok: false, status: 400, error: 'goal must be a whole number of cents above zero, or null' };
  store.setSetting(GOAL_KEY, goal === null ? '' : String(goal), now.toISOString());
  return { ok: true };
}

/**
 * What was put in, day by day, over the same readings as the value line. A position counts on each day it was read, by the first of:
 * the applied amount that reading kept; today's cost in proportion to the units held that day; its value, which is a result of zero.
 * A cost the owner typed wins over the reading. The last point is today's, over the positions held now. Empty when no cost is known.
 */
export function investedByDay(
  readings: ReadonlyArray<{ day: string; sourceId: string; externalId: string; balance: number; amountOriginal: number | null; quantity: number | null }>,
  positions: readonly PositionRow[],
  aliases: ReadonlyMap<string, string[]>,
  today: string,
): Array<{ day: string; total: number }> {
  const held = positions.filter((p) => !p.liquid);
  if (!held.some((p) => p.cost !== null) && !readings.some((r) => (r.amountOriginal ?? 0) > 0)) return [];
  const byId = new Map<string, PositionRow>();
  for (const p of held) for (const id of [p.id, ...(aliases.get(p.id) ?? [])]) byId.set(id, p);
  const byDay = new Map<string, number>();
  for (const r of readings) {
    if (r.day >= today) continue;
    const p = byId.get(`${r.sourceId}:${r.externalId}`);
    const scaled = p && p.cost !== null ? Math.round(p.quantity && r.quantity ? (p.cost * r.quantity) / p.quantity : p.cost) : null;
    const read = (r.amountOriginal ?? 0) > 0 ? r.amountOriginal : null;
    const cost = (p?.costFrom === 'owner' ? scaled : read) ?? scaled ?? r.balance;
    byDay.set(r.day, (byDay.get(r.day) ?? 0) + cost);
  }
  byDay.set(today, held.reduce((sum, p) => sum + (p.cost ?? p.value), 0));
  return [...byDay].map(([day, total]) => ({ day, total })).sort((a, b) => a.day.localeCompare(b.day));
}

const byValue = (a: PositionRow, b: PositionRow) => b.value - a.value || a.name.localeCompare(b.name, 'pt-BR');

/** What the owner holds in investments (as the sources report it) and the money that moved in and out of them. */
/**
 * Chains the daily return of the positions held on two days in a row. For each position seen on both days, what its units of the
 * first day gain is `balance2 * quantity1 / quantity2 - balance1` (the same units at the new price), so more units bought or some sold
 * between the days change nothing. The day's return is that gain over what those positions were worth the day before. A day with
 * nothing in common with the one before it (a position that appeared, or the first day) adds no return and keeps the index.
 */
export interface PriceChange {
  change: number;
  since: string;
}

/**
 * The move in the price of one unit of each position: what the source says now against the latest saved daily reading with an earlier
 * source date (a reading of the same source date is the same price read again). Positions without a quantity have none.
 */
export function priceChanges(
  rows: Array<{ day: string; sourceId: string; externalId: string; referenceDate: string | null; balance: number; quantity: number | null }>,
  current: Array<{ sourceId: string; externalId: string; referenceDate: string | null; balance: number; quantity: number | null }>,
  today: string,
): Map<string, PriceChange> {
  const byKey = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.quantity === null || r.quantity <= 0 || r.balance <= 0) continue;
    const key = `${r.sourceId}:${r.externalId}`;
    byKey.set(key, [...(byKey.get(key) ?? []), r]);
  }
  const out = new Map<string, PriceChange>();
  for (const p of current) {
    if (p.quantity === null || p.quantity <= 0 || p.balance <= 0) continue;
    const key = `${p.sourceId}:${p.externalId}`;
    const now = p.referenceDate ?? today;
    const dateOf = (r: (typeof rows)[number]) => r.referenceDate ?? r.day;
    const before = (byKey.get(key) ?? []).filter((r) => dateOf(r) < now).sort((x, y) => dateOf(y).localeCompare(dateOf(x)) || y.day.localeCompare(x.day))[0];
    if (!before) continue;
    const unitBefore = before.balance / before.quantity!;
    if (unitBefore > 0) out.set(key, { change: p.balance / p.quantity / unitBefore - 1, since: dateOf(before) });
  }
  return out;
}

export function quotaReturn(rows: Array<{ day: string; sourceId: string; externalId: string; balance: number; quantity: number | null }>): Array<{ day: string; index: number }> {
  const byDay = new Map<string, Map<string, { balance: number; quantity: number | null }>>();
  for (const r of rows) {
    const day = byDay.get(r.day) ?? new Map();
    day.set(`${r.sourceId}|${r.externalId}`, { balance: r.balance, quantity: r.quantity });
    byDay.set(r.day, day);
  }
  const days = [...byDay.keys()].sort();
  if (days.length === 0) return [];
  const out: Array<{ day: string; index: number }> = [{ day: days[0]!, index: 100 }];
  let index = 100;
  for (let i = 1; i < days.length; i++) {
    const before = byDay.get(days[i - 1]!)!;
    const now = byDay.get(days[i]!)!;
    let gain = 0;
    let base = 0;
    for (const [key, a] of before) {
      const b = now.get(key);
      if (!b || a.quantity === null || b.quantity === null || a.quantity <= 0 || b.quantity <= 0) continue;
      gain += (b.balance * a.quantity) / b.quantity - a.balance;
      base += a.balance;
    }
    if (base > 0) index *= 1 + gain / base;
    out.push({ day: days[i]!, index });
  }
  return out;
}

export function investmentsView(store: Store, now: Date, options: ViewOptions = {}): InvestmentsView {
  const today = localDay(now.toISOString());
  const accounts = visibleAccounts(store, options);
  const investmentIds = store.listInvestmentAccountIds();
  const cash = accounts.filter((a) => investmentIds.has(a.id) && a.kind !== 'credit_card').reduce((s, a) => s + Math.max(a.balance, 0), 0);

  const active = activeInvestments(store);
  const costs = costsWithAliases(store.listInvestmentCosts(), active.aliases);
  const estimates = estimateCosts(store, [...active.visible, ...active.hidden].filter((p) => !costs.has(positionId(p))));
  const held = heldOf(accounts, investmentIds).map(({ account, value }) => heldRow(account, value, today));
  const transactions = effectiveTransactions(store, options, accounts);
  const proceeds = totalsOf(collectProceeds(transactions, accounts), today);
  // The owner's and the estimated costs are of the whole position: they shrink with what was sold.
  for (const [id, share] of active.sold) {
    const typed = costs.get(id);
    if (typed) costs.set(id, { cost: Math.round(typed.cost * (1 - share)), quantity: typed.quantity === null ? null : typed.quantity * (1 - share) });
    const guess = estimates.get(id);
    if (guess) estimates.set(id, { ...guess, cost: Math.round(guess.cost * (1 - share)) });
  }
  const snapshots = store.listPositionSnapshots();
  // For the lines over time, each saved day is valued at that day's market close where there is one.
  const repriced = repriceReadings(snapshots, readHistory(store));
  const shift = new Map<string, number>();
  repriced.forEach((r, i) => shift.set(r.day, (shift.get(r.day) ?? 0) + r.balance - snapshots[i]!.balance));
  const moves = priceChanges(snapshots, [...active.visible, ...active.hidden], today);
  const positions = [...active.visible.map((p) => toRow(p, today, costs, estimates, proceeds.byCode, moves)), ...held].sort(byValue);
  const hiddenPositions = active.hidden.map((p) => toRow(p, today, costs, estimates, proceeds.byCode, moves)).sort(byValue);
  const typed = readTerms(store);
  const fixedTax = { table: effectiveRules(store, Number(today.slice(0, 4))).fixedIncome, securities: effectiveSecurities(store) };
  const indexes = { ...yearlyIndexes(store), ahead: expectedIndexes(store, now, latestCdi(store)) };
  const stored = new Map(active.visible.map((p) => [`${p.sourceId}:${p.externalId}`, p]));
  const quotes = readQuotes(store);
  const fundamentals = readFundamentals(store);
  for (const row of positions) {
    const code = (row.code ?? '').trim().toUpperCase();
    const read = fundamentals[code];
    if (read && Object.keys(read.from).length > 0) {
      // The ratio a source computed, or else the price over the book value.
      const pvp = read.pvp ?? (read.vp && quotes[code] ? quotes[code].price / read.vp : undefined);
      row.indicators = { ...(pvp !== undefined ? { pvp } : {}), ...(read.dy !== undefined ? { dy: read.dy } : {}), ...(read.pl !== undefined ? { pl: read.pl } : {}), ...(read.vacancy !== undefined ? { vacancy: read.vacancy } : {}), from: [...new Set(Object.values(read.from))].join(', '), at: read.at };
    }
    const official = active.official.get(row.id);
    if (official) {
      row.officialAt = official.day;
      if (official.change !== null) {
        row.priceChange = official.change;
        row.priceChangeSince = null;
        row.dayChange = true;
      }
    }
    const at = active.quoted.get(row.id);
    const quote = quotes[(row.code ?? '').trim().toUpperCase()];
    if (quote?.name && row.name.trim().toUpperCase() === (row.code ?? '').trim().toUpperCase()) row.name = quote.name;
    if (quote?.high52 !== undefined && quote.low52 !== undefined) row.range52 = { low: quote.low52, high: quote.high52 };
    if (at) {
      row.quotedAt = at;
      // The day's change of the market is newer than the one between two readings of the source.
      if (quote?.change !== undefined) {
        row.priceChange = quote.change;
        row.priceChangeSince = null;
        row.dayChange = true;
      }
    }
  }
  for (const row of positions) {
    if (row.dueDay === null) continue;
    row.terms = typed[row.id] ?? null;
    row.estimate = estimateMaturity({ ...row, subtype: stored.get(row.id)?.subtype ?? null }, row.terms, sourceTerms(stored.get(row.id)?.rateType ?? null, stored.get(row.id)?.rate ?? null), indexes, today, fixedTax);
  }

  const sumBy = <K extends string>(key: (p: PositionRow) => string, label: K): Array<Record<K, string> & { value: number }> => {
    const totals = new Map<string, number>();
    for (const p of positions) totals.set(key(p), (totals.get(key(p)) ?? 0) + p.value);
    return [...totals].map(([k, value]) => ({ [label]: k, value }) as Record<K, string> & { value: number }).sort((a, b) => b.value - a.value);
  };

  const known = positions.filter((p) => p.cost !== null && !p.liquid);
  const limit = dayNumber(today) + MATURITY_YEARS * 366;

  const currentMonth = today.slice(0, 7);
  const months = monthlyFlows(transactions, investmentIds, readManual(store), addMonths(currentMonth, -(MONTHS_SHOWN - 1)), currentMonth);
  return {
    generatedAt: now.toISOString(),
    total: positions.reduce((s, p) => s + p.value, 0),
    cash,
    withCost: { cost: known.reduce((s, p) => s + p.cost!, 0), value: known.reduce((s, p) => s + p.value, 0), result: known.reduce((s, p) => s + p.result!, 0), income: known.reduce((s, p) => s + p.income, 0), positions: known.length },
    income: proceeds.totals,
    withoutCost: positions.filter((p) => !p.liquid && p.cost === null).length,
    liquid: held.reduce((s, p) => s + p.value, 0),
    stale: positions.some((p) => p.stale),
    byKind: sumBy((p) => p.kind, 'kind'),
    byInstitution: sumBy((p) => p.institution, 'institution'),
    byIndexer: sumBy((p) => p.indexer, 'indexer'),
    top: positions.slice(0, 5).map((p) => ({ id: p.id, name: p.name, value: p.value, share: positions.reduce((s, x) => s + x.value, 0) > 0 ? p.value / positions.reduce((s, x) => s + x.value, 0) : 0 })),
    positions,
    hiddenPositions,
    pendingSales: readManual(store).filter((e) => e.side === 'sell' && e.settledAt === null).map((e) => ({ id: e.id, name: e.name, code: e.code, amount: e.amount, quantity: e.quantity, day: e.day })),
    maturities: positions
      .filter((p) => p.dueDay !== null && dayNumber(p.dueDay) >= dayNumber(today) && dayNumber(p.dueDay) <= limit)
      .sort((a, b) => a.dueDay!.localeCompare(b.dueDay!))
      .map((p) => ({ id: p.id, name: p.name, institution: p.institution, dueDay: p.dueDay!, value: p.value })),
    ladder: [...positions.filter((p) => p.dueDay !== null && p.dueDay >= today).reduce((m, p) => {
      const year = p.dueDay!.slice(0, 4);
      const row = m.get(year) ?? { year, value: 0, count: 0 };
      row.value += p.value;
      row.count += 1;
      return m.set(year, row);
    }, new Map<string, { year: string; value: number; count: number }>()).values()].sort((a, b) => a.year.localeCompare(b.year)),
    months,
    monthlyGoal: monthlyGoalOf(store),
    history: store.positionHistory().map((h) => ({ day: h.day, total: h.total + (shift.get(h.day) ?? 0) })),
    quotaReturn: quotaReturn(repriced),
    invested: investedByDay(repriced, positions, active.aliases, today),
  };
}
