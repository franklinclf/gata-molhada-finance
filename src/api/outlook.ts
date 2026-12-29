import { addDays, lastDayOf } from '../core/dates.ts';
import type { Cents } from '../core/money.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { commitmentEvents } from './commitments.ts';
import { cyclesFor } from './cycles.ts';
import { heldTotals } from './held.ts';
import { installments } from './installments.ts';
import { groupBill, incomeEvents, loanDays, monthlyDays, ruleOf } from './projection.ts';
import { detectRecurring, isExpected, type RecurringItem } from './recurring.ts';
import { effectiveTransactions, visibleAccounts, type ViewOptions } from './scope.ts';
import { stamp, type Stamped } from './stamp.ts';
import { cards } from './views.ts';

/** One thing that moves money in the bank accounts, with `origin` saying in a short sentence where it comes from. */
export interface OutlookEvent {
  /** The day the money moves. A bill that is already overdue is placed today. */
  day: string;
  name: string;
  /** Positive amount in cents. */
  amount: Cents;
  direction: 'in' | 'out';
  kind: 'bill' | 'recurring' | 'income' | 'commitment';
  origin: string;
  /** Why the day is not the plain day of the month, such as "antecipado: dia 10 cai no sábado" for a salary moved to the business day before. */
  note?: string;
  /** The due day passed and it did not show up (a late bill is still owed; an income expected yesterday that did not come yet is kept, one older than that is left out). */
  late: boolean;
  /** The amount is a guess: an open bill that can still grow, or a recurring item whose amount moves. */
  estimate: boolean;
  /** The bank balance projected just before this event and just after it. */
  balanceBefore: Cents;
  balanceAfter: Cents;
  /** An outflow that the projected balance covers. Always true for an inflow. */
  covered: boolean;
  /** How much is missing in the account to pay it (zero when covered). */
  shortfall: Cents;
  /** Everything that leaves the account up to and including this event. */
  cumulativeOut: Cents;
  /** Past the end of the month: shown so the owner sees what comes right after, but not part of "free to spend". */
  afterMonth: boolean;
}

export interface OutlookView extends Stamped {
  today: string;
  month: string;
  monthEnd: string;
  daysLeft: number;
  /** Money in the bank accounts now. */
  balance: Cents;
  /** Money held outside the balance (a piggy bank) that counts as free to spend. Already in `free` and in the projected balances, not in `balance`. */
  heldFree: Cents;
  /** Money still expected to arrive until the end of the month. */
  expectedIn: { total: Cents; items: OutlookEvent[]; source: 'registered' | 'recurring' | 'none'; explain: string };
  /** Card bills and recurring bank payments that fall until the end of the month. */
  dueOut: { total: Cents; bills: Cents; recurring: Cents; /** One-off payments the owner typed in that no real transaction has replaced yet. */ commitments: Cents; items: OutlookEvent[]; explain: string };
  /** Bills due after the month ends, so they are not in `free`. */
  afterMonth: { total: Cents; count: number; firstDay: string | null; explain: string };
  /** What is left in the account at the end of the month after the money coming and going above. Not a promise: new purchases are not counted. */
  free: {
    value: Cents;
    perDay: Cents | null;
    explain: string;
    /**
     * What can be spent now without leaving any payment uncovered: the lowest projected balance, day by day, from today to `until`.
     * `until` is the last day the balance stays at or above zero (the end of the month when it never goes below), so a credit that comes
     * later does not make up for a payment that comes first. When the balance is already short today, `until` is today and the value is negative.
     * Never above `value`.
     */
    safe: { value: Cents; /** The day of the lowest balance. */ day: string; until: string; explain: string };
  };
  /** Lowest projected balance over the whole timeline. */
  lowest: { day: string; value: Cents } | null;
  /** Every event in date order with the projected balance. */
  timeline: OutlookEvent[];
  /** The first outflow the projected balance does not cover. */
  firstUncovered: OutlookEvent | null;
  committed: {
    income: { amount: Cents | null; source: 'registered' | 'recurring' | null; explain: string };
    installments: Cents;
    installmentCount: number;
    subscriptions: Cents;
    subscriptionCount: number;
    fixed: Cents;
    fixedCount: number;
    total: Cents;
    /** Share of the monthly income, or null when there is no way to estimate the income. */
    share: number | null;
    explain: string;
  };
}

/** Never project further than this, so a card with a far due date does not stretch the list. */
const MAX_AHEAD_DAYS = 62;

/** 2026-10-28 as 28/10. */
const shortDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const cardLabel = (a: { institution: string; last4: string | null; name: string }) => `${a.institution}${a.last4 ? ` ${a.last4}` : ` ${a.name}`}`;

type Raw = Omit<OutlookEvent, 'balanceBefore' | 'balanceAfter' | 'covered' | 'shortfall' | 'cumulativeOut' | 'afterMonth'>;

/**
 * The month in one view: what is in the account, what is still expected to come in, what falls due (card bills by due
 * date, using the same "to pay" as the Faturas screen, and recurring bank payments), and what is left. Nothing here needs
 * a registered income or budget: income is the registered one when there is any, else the recurring credits found in
 * the bank accounts, else it is left unknown.
 */
/** How often a recurring item comes, for the line that says where an event comes from. */
function every(r: RecurringItem): string {
  return r.periodMonths === 1 ? `repete todo mês, dia ${r.dayOfMonth}` : r.periodMonths === 12 ? `repete todo ano, dia ${r.dayOfMonth}` : `repete a cada ${r.periodMonths} meses, dia ${r.dayOfMonth}`;
}

export function outlook(store: Store, now: Date, opts: ViewOptions = {}): OutlookView {
  const today = localDay(now.toISOString());
  const month = today.slice(0, 7);
  const monthEnd = lastDayOf(month);
  const accounts = visibleAccounts(store, opts);
  const investmentIds = store.listInvestmentAccountIds();
  const bankAccounts = accounts.filter((a) => a.kind !== 'credit_card' && !investmentIds.has(a.id));
  const cardAccounts = accounts.filter((a) => a.kind === 'credit_card');
  const balance = bankAccounts.reduce((s, a) => s + a.balance, 0);
  // Money held outside the balance that the owner counts as free (a piggy bank): it covers payments and adds to what is free to spend.
  const heldFree = heldTotals(store, bankAccounts, investmentIds).free;
  // A marked item with no monthly rhythm, or one that stopped, is listed on its screen but not expected here.
  const recurring = detectRecurring(store, now, opts).filter(isExpected);

  // Card bills: closed ones still owed, and the open one. A bill already overdue is due today.
  const raw: Raw[] = [];
  const transactions = effectiveTransactions(store, opts, accounts);
  const view = cards(store, now, opts, 'open');
  const countedGroups = new Set<string>();
  for (const account of cardAccounts) {
    const label = `Fatura ${cardLabel(account)}`;
    for (const cycle of cyclesFor(store, account, transactions, today)) {
      if (cycle.status === 'open') {
        const row = view.cards.find((c) => c.id === account.id);
        let total = row?.total ?? 0;
        // Cards that share a limit report one open estimate for the group: count it once.
        const group = account.limitGroupId !== null && cycle.billTotal === null ? view.limitGroups.find((g) => g.id === account.limitGroupId) : undefined;
        let name = label;
        let dueDate = cycle.dueDate;
        let closing = cycle.to;
        if (group) {
          total = countedGroups.has(group.id) ? 0 : group.openEstimate;
          countedGroups.add(group.id);
          // One bill for the whole group, named by its cards and dated by the earliest due date among them.
          const shared = total > 0 ? groupBill(store, group, cardAccounts, transactions, today) : null;
          if (shared) ({ label: name, dueDate, closing } = shared);
        }
        if (total <= 0) continue;
        raw.push({ day: dueDate < today ? today : dueDate, name, amount: total, direction: 'out', kind: 'bill', origin: `fatura aberta, fecha em ${shortDay(closing)}; compras novas ainda somam`, late: dueDate < today, estimate: true });
      } else if (cycle.outstanding > 0) {
        raw.push({ day: cycle.dueDate < today ? today : cycle.dueDate, name: label, amount: cycle.outstanding, direction: 'out', kind: 'bill', origin: cycle.dueDate < today ? `fatura fechada vencida em ${shortDay(cycle.dueDate)} e ainda não paga` : 'fatura fechada ainda não paga', late: cycle.dueDate < today, estimate: false });
      }
    }
  }

  // Up to the last card bill, and never less than a month ahead: a loan installment or a fixed bill due after that date still shows.
  const lastBill = raw.reduce((max, e) => (e.day > max ? e.day : max), monthEnd);
  const soon = addDays(today, 30);
  const reach = lastBill > soon ? lastBill : soon;
  const cap = addDays(today, MAX_AHEAD_DAYS);
  const until = reach < cap ? reach : cap;
  const billsInWindow = raw.filter((e) => e.day <= until);

  // Recurring payments from the bank. A card item is already inside its bill. One that is late is still owed today.
  const events: Raw[] = [...billsInWindow];
  for (const r of recurring) {
    if (r.account === 'card' || r.direction !== 'out') continue;
    // A loan is projected from its own installments, which end at its last due day.
    if (r.remaining) {
      for (const s of loanDays(r, today, until)) events.push({ day: s.day < today ? today : s.day, name: r.name, amount: s.amount, direction: 'out', kind: 'recurring', origin: `parcela do empréstimo, vence em ${shortDay(s.day)}`, late: s.day < today && r.late, estimate: false });
      continue;
    }
    const days = monthlyDays(r.nextDay, r.dayOfMonth, today, until, ruleOf(r), r.periodMonths).filter((d) => r.endsOn === undefined || d <= r.endsOn);
    if (r.nextDay < today) days.unshift(today);
    for (const day of days) {
      const isLate = r.nextDay < today && day === today;
      // Rent paid in parts: this month's event is what is still due, the ones after it are the whole.
      const first = day === days[0];
      events.push({ day, name: r.name, amount: first && r.rest !== null ? r.rest : r.amount, direction: 'out', kind: 'recurring', origin: `${every(r)}${r.kind === 'fixed' ? '' : ', valor varia (usado o último valor)'}`, late: isLate && r.late, estimate: r.kind === 'variable' });
    }
  }

  // What the owner typed in as expected (a boleto, an automatic debit) and no real transaction has replaced yet.
  for (const e of commitmentEvents(store, today, until, transactions, opts)) events.push({ day: e.day, name: e.name, amount: e.amount, direction: e.direction, kind: 'commitment', origin: e.origin, late: e.late, estimate: false });

  // Income: what the owner registered, else the credits that come back every month. A late credit is not counted.
  const registered = store.listIncome();
  const income = incomeEvents(store, recurring, today, until, transactions);
  const incomeSource = income.source;
  for (const e of income.events) events.push({ ...e, direction: 'in', kind: 'income' });

  // Walk the days. On the same day the money that arrives is placed first, then the payments, larger ones first.
  events.sort((a, b) => a.day.localeCompare(b.day) || (a.direction === b.direction ? b.amount - a.amount : a.direction === 'in' ? -1 : 1) || a.name.localeCompare(b.name));
  let running = balance + heldFree;
  let outTotal = 0;
  const timeline: OutlookEvent[] = events.map((e) => {
    const balanceBefore = running;
    running += e.direction === 'in' ? e.amount : -e.amount;
    if (e.direction === 'out') outTotal += e.amount;
    const covered = e.direction === 'in' || running >= 0;
    return { ...e, balanceBefore, balanceAfter: running, covered, shortfall: covered ? 0 : Math.min(-running, e.amount), cumulativeOut: outTotal, afterMonth: e.day > monthEnd };
  });

  const lowest = timeline.reduce<OutlookView['lowest']>((low, e) => (low === null || e.balanceAfter < low.value ? { day: e.day, value: e.balanceAfter } : low), null);
  const inMonth = timeline.filter((e) => !e.afterMonth);
  const sum = (list: OutlookEvent[]) => list.reduce((s, e) => s + e.amount, 0);
  const incoming = inMonth.filter((e) => e.direction === 'in');
  const outgoing = inMonth.filter((e) => e.direction === 'out');
  const bills = outgoing.filter((e) => e.kind === 'bill');
  const fixedOut = outgoing.filter((e) => e.kind === 'recurring');
  const commitmentsOut = outgoing.filter((e) => e.kind === 'commitment');
  const after = timeline.filter((e) => e.afterMonth && e.kind === 'bill');
  const freeValue = balance + heldFree + sum(incoming) - sum(outgoing);
  // The window where the balance holds: up to the day before the first payment it cannot cover (the whole month when none fails).
  // The lowest point of that window is what can be spent now. A payment that fails today leaves the window at today, with that payment in it.
  const firstShort = inMonth.find((e) => e.balanceAfter < 0);
  const safeUntil = firstShort === undefined ? monthEnd : firstShort.day <= today ? today : addDays(firstShort.day, -1);
  const safe = inMonth.filter((e) => e.day <= safeUntil).reduce((low, e) => (e.balanceAfter < low.value ? { value: e.balanceAfter, day: e.day } : low), { value: balance + heldFree, day: today });
  const daysLeft = Math.max(1, Math.round((Date.parse(`${monthEnd}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1);

  // Committed share of the monthly income. Card recurring items count here (it is a monthly weight, not cash timing).
  const load = installments(store, now, opts).months.find((m) => m.cycle === month);
  const installmentsMonth = load ? load.paid + load.billed + load.open + load.future : 0;
  const outItems = recurring.filter((r) => r.direction === 'out');
  const subs = outItems.filter((r) => r.label === 'subscription');
  const fixed = outItems.filter((r) => r.label !== 'subscription' && (r.label === 'recurring' || r.kind === 'fixed'));
  // What a yearly or quarterly item weighs in a month: its amount shared over its months.
  const total = (list: RecurringItem[]) => list.reduce((s, r) => s + Math.round(r.amount / r.periodMonths), 0);
  const incomeAmount = incomeSource === 'registered' ? registered.filter((i) => (i.fromMonth === null || i.fromMonth <= month) && (i.untilMonth === null || i.untilMonth >= month)).reduce((s, i) => s + i.amount, 0) : incomeSource === 'recurring' ? total(recurring.filter((r) => r.direction === 'in' && r.account === 'bank')) : null;
  const committedTotal = installmentsMonth + total(subs) + total(fixed);

  return {
    ...stamp(bankAccounts, now),
    today,
    month,
    monthEnd,
    daysLeft,
    balance,
    heldFree,
    expectedIn: {
      total: sum(incoming),
      items: incoming,
      source: incomeSource,
      explain: incomeSource === 'registered' ? 'Renda cadastrada com dia de pagamento de hoje em diante (já ajustado para dia útil) e que ainda não chegou na conta.' : incomeSource === 'recurring' ? 'Entradas que se repetem todo mês nas contas (no dia útil anterior quando o dia cai em fim de semana ou feriado) e ainda não chegaram neste mês.' : 'Nenhuma renda cadastrada nem entrada recorrente encontrada: nada foi somado.',
    },
    dueOut: {
      total: sum(outgoing),
      bills: sum(bills),
      recurring: sum(fixedOut),
      commitments: sum(commitmentsOut),
      items: outgoing,
      explain: 'Faturas ainda não pagas (mesma conta da tela de Faturas) que vencem até o fim do mês, mais pagamentos recorrentes das contas e compromissos cadastrados que ainda não apareceram na conta. Fatura vencida entra hoje.',
    },
    afterMonth: {
      total: sum(after),
      count: after.length,
      firstDay: after[0]?.day ?? null,
      explain: 'Faturas que vencem depois do fim do mês. Não entram no livre para gastar, mas aparecem na linha do tempo.',
    },
    free: {
      value: freeValue,
      perDay: freeValue > 0 ? Math.floor(freeValue / daysLeft) : null,
      explain: 'Saldo das contas, mais o dinheiro guardado de resgate imediato (cofrinho), mais o que ainda deve entrar, menos o que vence até o fim do mês. Compras novas no cartão e gastos do dia a dia não estão descontados.',
      safe: {
        value: safe.value,
        day: safe.day,
        until: safeUntil,
        explain: 'O menor saldo projetado de hoje até o último dia em que o saldo não fica negativo, dia a dia: o que dá para gastar agora sem deixar nenhum vencimento sem cobertura. Um crédito que só chega depois não paga o que vence antes dele.',
      },
    },
    lowest,
    timeline,
    firstUncovered: timeline.find((e) => !e.covered) ?? null,
    committed: {
      income: {
        amount: incomeAmount,
        source: incomeSource === 'none' ? null : incomeSource,
        explain: incomeSource === 'registered' ? 'Soma da renda cadastrada para este mês.' : incomeSource === 'recurring' ? 'Soma das entradas que se repetem todo mês nas contas (estimativa).' : 'Sem renda cadastrada e sem entrada recorrente: não dá para estimar.',
      },
      installments: installmentsMonth,
      installmentCount: load?.count ?? 0,
      subscriptions: total(subs),
      subscriptionCount: subs.length,
      fixed: total(fixed),
      fixedCount: fixed.length,
      total: committedTotal,
      share: incomeAmount !== null && incomeAmount > 0 ? committedTotal / incomeAmount : null,
      explain: 'Parcelas do mês, assinaturas e outros itens fixos que se repetem (aluguel, contas), contados uma vez. Gastos variáveis ficam de fora.',
    },
  };
}
