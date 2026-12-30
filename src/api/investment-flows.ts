import { addMonths, dayNumber } from '../core/dates.ts';
import { localDay } from '../core/time.ts';
import type { ManualInvestment } from './manual-investments.ts';
import { isApplication, isAssetTrade, isSweep, isYield, type Role } from './roles.ts';

export interface InvestmentMonth {
  month: string;
  /** Put in, taken out and paid by the investments, in cents. */
  applied: number;
  redeemed: number;
  yield: number;
}

export interface FlowRow {
  id: string;
  accountId: string;
  amount: number;
  occurredAt: string;
  description: string;
  operation: string | null;
  role: Role | null;
  status: 'pending' | 'posted';
  excluded: boolean;
}

/** A transfer and its other side are at most this far apart. */
const PAIR_DAYS = 3;
/** The bank line of an entry typed by hand is dated from this long before it to this long after. */
const ENTRY_DAYS_BEFORE = 5;
const ENTRY_DAYS_AFTER = 10;
/** The line can differ from what was typed by fees and taxes: R$ 5 or 2%, whichever is larger. */
const ENTRY_SLACK = 500;
const ENTRY_SLACK_SHARE = 0.02;

/** The exchange settles a whole trade day in one line, which names that day: "... PREGÃO: 03/12/2026". */
const TRADE_DAY = /preg[aã]o:?\s*(\d{2})\/(\d{2})\/(\d{4})/i;

const dayOf = (t: { occurredAt: string }): number => dayNumber(localDay(t.occurredAt));

/**
 * Transfers to or from an investment account whose purchases and sales the app sees, and their other side. The assets
 * bought with that money are what counts, so neither side does.
 */
function fundingMoves(rows: FlowRow[], itemized: Set<string>, investmentIds: Set<string>): Set<string> {
  const skip = new Set<string>();
  const moves = rows.filter((t) => t.role === 'investment' && !isAssetTrade(t.description) && !isSweep(t.description) && !isYield(t.description, t.operation));
  const other = moves.filter((t) => !investmentIds.has(t.accountId));
  const pairs: Array<{ a: FlowRow; b: FlowRow; ms: number }> = [];
  for (const a of moves.filter((t) => itemized.has(t.accountId))) {
    for (const b of other) {
      if (b.amount === -a.amount && Math.abs(dayOf(a) - dayOf(b)) <= PAIR_DAYS) pairs.push({ a, b, ms: Math.abs(Date.parse(a.occurredAt) - Date.parse(b.occurredAt)) });
    }
  }
  pairs.sort((x, y) => x.ms - y.ms || x.a.id.localeCompare(y.a.id) || x.b.id.localeCompare(y.b.id));
  for (const { a, b } of pairs) {
    if (skip.has(a.id) || skip.has(b.id)) continue;
    skip.add(a.id);
    skip.add(b.id);
  }
  return skip;
}

/**
 * What went into and out of investments in each month, with each movement counted once:
 * - on an investment account that shows its purchases and sales, those count (also before the money returns to a bank) and
 *   the transfers that funded them or took the money back do not;
 * - elsewhere, the application or redemption on the bank account counts, which covers a broker that only shows transfers;
 * - a purchase or sale typed by hand counts until a counted line matches it, and then only the line does;
 * - the balance the bank parks and takes back by itself never counts.
 */
export function monthlyFlows(transactions: FlowRow[], investmentIds: Set<string>, manual: ManualInvestment[], firstMonth: string, currentMonth: string): InvestmentMonth[] {
  const months = new Map<string, InvestmentMonth>();
  for (let m = firstMonth; m <= currentMonth; m = addMonths(m, 1)) months.set(m, { month: m, applied: 0, redeemed: 0, yield: 0 });
  const rows = transactions.filter((t) => !t.excluded && t.status === 'posted');
  const itemized = new Set(rows.filter((t) => investmentIds.has(t.accountId) && isAssetTrade(t.description)).map((t) => t.accountId));
  const funding = fundingMoves(rows, itemized, investmentIds);
  const counted: Array<{ side: 'applied' | 'redeemed'; amount: number; day: number; used: boolean }> = [];
  /** Per side and trade day, what the exchange lines have not yet covered of the entries typed by hand. */
  const exchange = new Map<string, number>();
  for (const t of rows) {
    const row = months.get(localDay(t.occurredAt).slice(0, 7));
    if (isYield(t.description, t.operation)) {
      if (row && t.amount > 0) row.yield += t.amount;
      continue;
    }
    if (t.role !== 'investment' || isSweep(t.description) || funding.has(t.id)) continue;
    if (investmentIds.has(t.accountId) && !(itemized.has(t.accountId) && isAssetTrade(t.description))) continue;
    const side = isApplication(t) ? 'applied' : 'redeemed';
    const traded = TRADE_DAY.exec(t.description);
    if (traded) {
      const key = `${side}|${traded[3]}-${traded[2]}-${traded[1]}`;
      exchange.set(key, (exchange.get(key) ?? 0) + Math.abs(t.amount));
    } else counted.push({ side, amount: Math.abs(t.amount), day: dayOf(t), used: false });
    if (row) row[side] += Math.abs(t.amount);
  }
  for (const e of [...manual].sort((a, b) => a.day.localeCompare(b.day) || a.createdAt.localeCompare(b.createdAt))) {
    const side = e.side === 'sell' ? 'redeemed' : 'applied';
    const day = dayNumber(e.day);
    const slack = Math.max(ENTRY_SLACK, e.amount * ENTRY_SLACK_SHARE);
    const settled = exchange.get(`${side}|${e.day}`) ?? 0;
    if (e.code !== null && settled > 0 && settled >= e.amount - slack) {
      exchange.set(`${side}|${e.day}`, settled - e.amount);
      continue;
    }
    const line = counted
      .filter((c) => !c.used && c.side === side && Math.abs(c.amount - e.amount) <= slack && c.day >= day - ENTRY_DAYS_BEFORE && c.day <= day + ENTRY_DAYS_AFTER)
      .sort((a, b) => Math.abs(a.amount - e.amount) - Math.abs(b.amount - e.amount) || Math.abs(a.day - day) - Math.abs(b.day - day))[0];
    if (line) {
      line.used = true;
      continue;
    }
    const row = months.get(e.day.slice(0, 7));
    if (row) row[side] += e.amount;
  }
  return [...months.values()];
}
