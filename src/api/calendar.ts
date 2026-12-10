import { addDays, lastDayOf } from '../core/dates.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { commitmentEvents } from './commitments.ts';
import { cyclesFor } from './cycles.ts';
import { heldTotals } from './held.ts';
import { groupBill, incomeEvents, loanDays, monthlyDays, ruleOf } from './projection.ts';
import { detectRecurring, isExpected, type RecurringItem } from './recurring.ts';
import { effectiveTransactions, visibleAccounts, type EffectiveTransaction, type ViewOptions } from './scope.ts';
import { activeInvestments } from './investments.ts';
import { cards, cashFlow } from './views.ts';

export interface ProjectedItem {
  name: string;
  /** Positive amount in cents. */
  amount: number;
  direction: 'in' | 'out';
  kind: 'recurring' | 'bill' | 'commitment';
  /** The item was due before today and has not shown up. */
  late: boolean;
  /** Why an income day was moved off a weekend or holiday, when it was. */
  note?: string;
}

/** An investment that reaches its due date. Not a cash flow: the money goes back to the account it came from, and the amount is what the position is worth now. */
export interface Maturity {
  name: string;
  institution: string;
  /** Positive, in cents. */
  amount: number;
}

export interface CalendarDay {
  day: string;
  /** What really went through the bank accounts that day. */
  inflow: number;
  outflow: number;
  projected: ProjectedItem[];
  /** Investments that fall due this day, whatever the distance (the bank projection stops at 100 days). */
  maturities: Maturity[];
  /** Recurring charges expected on the card this day. They go in the card bill, so they are shown for information and are not in the projection or the balance. */
  onCard: Array<{ name: string; amount: number }>;
  /** Bank balance at the end of the day: a projection from today on, null before today. */
  balance: number | null;
}

export interface CalendarView {
  month: string;
  today: string;
  bankBalance: number;
  /** Money held outside the balance (a piggy bank) that counts as free to spend; the projected balances include it. */
  heldFree: number;
  days: CalendarDay[];
  recurring: RecurringItem[];
}


const MAX_AHEAD_DAYS = 100;

/** Everything expected to happen from tomorrow on, by day: recurring items paid from the bank, and the card bills. */
function projectedByDay(store: Store, recurring: RecurringItem[], now: Date, opts: ViewOptions, until: string, transactions: EffectiveTransaction[]): Map<string, ProjectedItem[]> {
  const today = localDay(now.toISOString());
  const out = new Map<string, ProjectedItem[]>();
  const add = (day: string, item: ProjectedItem) => {
    // Something already late is expected today: it can still arrive.
    const at = day < today ? today : day;
    if (at > until) return;
    out.set(at, [...(out.get(at) ?? []), item]);
  };
  // Money out of the bank: recurring payments. One that is late has not shown up and is still expected today, once; the next ones keep their days.
  for (const r of recurring) {
    if (r.account === 'card' || r.direction !== 'out' || !isExpected(r)) continue;
    // A loan is projected from its own installments, which end at its last due day.
    if (r.remaining) {
      for (const s of loanDays(r, today, until)) add(s.day, { name: r.name, amount: s.amount, direction: 'out', kind: 'recurring', late: s.day < today && r.late });
      continue;
    }
    // Rent paid in parts: what is still due this month comes first, the ones after it are the whole.
    let amount = r.rest ?? r.amount;
    if (r.nextDay < today) {
      add(r.nextDay, { name: r.name, amount, direction: 'out', kind: 'recurring', late: r.late });
      amount = r.amount;
    }
    for (const day of monthlyDays(r.nextDay, r.dayOfMonth, today, until, ruleOf(r), r.periodMonths).filter((d) => r.endsOn === undefined || d <= r.endsOn)) {
      add(day, { name: r.name, amount, direction: 'out', kind: 'recurring', late: false });
      amount = r.amount;
    }
  }
  // Money in: the same rule as the outlook (the income the owner registered, else the credits that repeat every month).
  for (const e of incomeEvents(store, recurring, today, until, transactions).events) add(e.day, { name: e.name, amount: e.amount, direction: 'in', kind: 'recurring', late: e.late, ...(e.note ? { note: e.note } : {}) });
  for (const e of commitmentEvents(store, today, until, transactions, opts)) add(e.day, { name: e.name, amount: e.amount, direction: e.direction, kind: 'commitment', late: e.late });
  const accounts = visibleAccounts(store, opts).filter((a) => a.kind === 'credit_card');
  const view = cards(store, now, opts, 'open');
  const openTotal = new Map(view.cards.map((c) => [c.id, c.total]));
  // Cards on a shared limit have one open total, the same estimate the cards screen uses. It is one bill for the group, named by its cards and dated by the earliest due date.
  const shared = new Map<string, ReturnType<typeof groupBill>>();
  for (const g of view.limitGroups) {
    g.cardIds.forEach((id, i) => openTotal.set(id, i === 0 ? g.openEstimate : 0));
    shared.set(g.cardIds[0] ?? '', groupBill(store, g, accounts, transactions, today));
  }
  for (const account of accounts) {
    for (const cycle of cyclesFor(store, account, transactions, today)) {
      const label = `Fatura ${account.institution}${account.last4 ? ` ${account.last4}` : ''}`;
      if (cycle.status === 'open') {
        const total = openTotal.get(account.id) ?? 0;
        const group = shared.get(account.id);
        const dueDate = group?.dueDate ?? cycle.dueDate;
        // An open bill already past its due date is late like a closed one: `add` moves it to today.
        if (total > 0) add(dueDate, { name: group?.label ?? label, amount: total, direction: 'out', kind: 'bill', late: dueDate < today });
      } else if (cycle.outstanding > 0 && (cycle.status === 'unpaid' || cycle.status === 'overdue' || cycle.status === 'partial')) {
        add(cycle.dueDate, { name: label, amount: cycle.outstanding, direction: 'out', kind: 'bill', late: cycle.dueDate < today });
      }
    }
  }
  return out;
}

export function calendar(store: Store, month: string, now: Date, opts: ViewOptions = {}): CalendarView {
  const today = localDay(now.toISOString());
  // Cash in an investment account waits to be invested: it is not what the month can spend.
  const investmentIds = store.listInvestmentAccountIds();
  const accounts = visibleAccounts(store, opts).filter((a) => a.kind !== 'credit_card' && !investmentIds.has(a.id));
  const bankBalance = accounts.reduce((s, a) => s + a.balance, 0);
  // Money held outside the balance that the owner counts as free (a piggy bank) is spendable too, so the projection starts from it as well.
  const heldFree = heldTotals(store, accounts, investmentIds).free;
  const monthStart = `${month}-01`;
  const monthEnd = lastDayOf(month);
  const recurring = detectRecurring(store, now, opts);
  const horizon = addDays(today, MAX_AHEAD_DAYS);
  const projected = projectedByDay(store, recurring, now, opts, monthEnd < horizon ? monthEnd : horizon, effectiveTransactions(store, opts));
  const actual = new Map(cashFlow(store, { from: monthStart, to: monthEnd < today ? monthEnd : today }, now, opts).days.map((d) => [d.day, d]));

  // The projected balance starts from today's balance and walks forward, through the days before the month if it is ahead.
  let balance = bankBalance + heldFree;
  const balanceAt = new Map<string, number>();
  for (let day = today; day <= monthEnd && day <= horizon; day = addDays(day, 1)) {
    for (const item of projected.get(day) ?? []) balance += item.direction === 'in' ? item.amount : -item.amount;
    balanceAt.set(day, balance);
  }
  // A recurring charge on a card is inside the card bill: shown on its day for information, never counted twice.
  const onCard = new Map<string, Array<{ name: string; amount: number }>>();
  const cardUntil = monthEnd < horizon ? monthEnd : horizon;
  for (const r of recurring) {
    if (r.account !== 'card' || r.direction !== 'out' || !isExpected(r) || r.remaining) continue;
    for (const day of monthlyDays(r.nextDay, r.dayOfMonth, today, cardUntil, 'keep', r.periodMonths)) {
      if (day >= today && day >= monthStart) onCard.set(day, [...(onCard.get(day) ?? []), { name: r.name, amount: r.amount }]);
    }
  }
  const due = new Map<string, Maturity[]>();
  for (const p of activeInvestments(store).visible) {
    if (!p.dueDate || p.dueDate < today || p.dueDate < monthStart || p.dueDate > monthEnd) continue;
    due.set(p.dueDate, [...(due.get(p.dueDate) ?? []), { name: p.name, institution: p.institution, amount: p.balance }]);
  }
  const days: CalendarDay[] = [];
  for (let day = monthStart; day <= monthEnd; day = addDays(day, 1)) {
    const real = actual.get(day);
    days.push({ day, inflow: real?.inflow ?? 0, outflow: real?.outflow ?? 0, projected: projected.get(day) ?? [], maturities: due.get(day) ?? [], onCard: onCard.get(day) ?? [], balance: balanceAt.get(day) ?? null });
  }
  return { month, today, bankBalance, heldFree, days, recurring };
}
