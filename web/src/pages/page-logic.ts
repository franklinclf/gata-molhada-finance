import { brl, brlShort, dayMonth, localDay, MASK, monthLong, monthName, signedBrl } from '../format.ts';

/** "1 vez", "3 vezes". */
export const times = (n: number): string => `${n} ${n === 1 ? 'vez' : 'vezes'}`;

/**
 * The list hides a refund under its purchase, so the number of rows is lower than the number of transactions in the sums.
 * The card shows the rows and says how many refunds are tucked under their purchases.
 */
export function countNote(shown: number, matching: number): string | null {
  const grouped = matching - shown;
  return grouped > 0 ? `${grouped} ${grouped === 1 ? 'estorno agrupado' : 'estornos agrupados'} com a compra` : null;
}

/** One short line on what the totals hold that is not income or spending; null when all of it is. The long reason is INTERNAL_TIP. */
export function internalNote(internal: { count: number; income: number; expense: number }, hidden: boolean): string | null {
  if (internal.count === 0) return null;
  const money = (cents: number) => brl(cents, hidden);
  const parts = [internal.income > 0 ? `entraram ${money(internal.income)}` : '', internal.expense > 0 ? `saíram ${money(internal.expense)}` : ''].filter(Boolean);
  return `${internal.count} ${internal.count === 1 ? 'movimento' : 'movimentos'} fora de renda e gasto: ${parts.join(' e ')}.`;
}
export const INTERNAL_TIP = 'Pagamento de fatura, transferência entre suas contas e investimento não são renda nem gasto: ficam na lista, mas fora das somas. Ligue "Só gastos reais" para tirá-los também da lista.';

/** One short line on the installments the bank bills but never listed; null when none is in the result. */
export function estimatedNote(estimated: { count: number; expense: number }, hidden: boolean): string | null {
  if (estimated.count === 0) return null;
  return `${estimated.count} ${estimated.count === 1 ? 'parcela estimada' : 'parcelas estimadas'} (${brl(estimated.expense, hidden)}) nas somas.`;
}
export const ESTIMATED_TIP = 'O banco cobra estas parcelas na fatura, mas não as listou. Elas já estão no total da fatura e não podem ser editadas.';

/**
 * The totals of the tiles. `leaveOut` takes out the moves that are neither income nor spending (always, except in a list of only investments). Filtered to one bill, the payment of that bill is left out: it shows in the list but is money moving between
 * the account and the card, so counting it would make the purchases and the payment cancel each other out (income = expenses, result 0).
 */
export function tileSums(sums: { income: number; expense: number; net: number }, internal: { income: number; expense: number }, leaveOut: boolean): { income: number; expense: number; net: number } {
  if (!leaveOut) return sums;
  const income = sums.income - internal.income;
  const expense = sums.expense - internal.expense;
  return { income, expense, net: income - expense };
}

/** One short line on what a bill's totals leave out (see tileSums); null when the bill has no payment in the list. */
export function billPaymentNote(internal: { count: number; income: number; expense: number }, hidden: boolean): string | null {
  if (internal.count === 0) return null;
  const amount = brl(Math.max(internal.income, internal.expense), hidden);
  return internal.count === 1 ? `Pagamento da fatura (${amount}): na lista, fora das somas.` : `${internal.count} pagamentos ligados à fatura (${amount}): na lista, fora das somas.`;
}
export const BILL_TIP = 'O pagamento move dinheiro da conta para o cartão. Somado às compras, entradas e saídas se igualariam e o resultado ficaria em zero.';

/** A recurring item whose expected day is already past is not "next" any more: say it was expected then and has not come. */
export function recurringWhen(r: { dayOfMonth: number; occurrences: number; nextDay: string; periodMonths?: number }, today: string): string {
  const every = r.periodMonths === undefined || r.periodMonths === 1 ? `todo dia ${r.dayOfMonth}` : r.periodMonths === 12 ? `todo ano, dia ${r.dayOfMonth}` : `a cada ${r.periodMonths} meses, dia ${r.dayOfMonth}`;
  const base = `${every} · ${times(r.occurrences)}`;
  return r.nextDay < today ? `${base} · esperada em ${dayMonth(r.nextDay)}, ainda não veio` : `${base} · próximo ${dayMonth(r.nextDay)}`;
}

/** A day total that fits a narrow calendar cell: thousands are cut to "3,8 mil". */
export function cellMoney(cents: number, hidden: boolean): { full: string; short: string } {
  if (hidden) return { full: '••', short: '••' };
  const full = brl(cents).replace(/\s?R\$\s?/, '');
  return { full, short: Math.abs(cents) >= 100_000 ? brlShort(cents) : full };
}

/** Bank accounts with nothing in them are listed apart so the rows that carry money stay visible. */
export function splitZero<T extends { kind: string; value: number; liability: boolean }>(items: T[]): { shown: T[]; zero: T[] } {
  const isZero = (i: T) => i.kind === 'bank' && !i.liability && i.value === 0;
  return { shown: items.filter((i) => !isZero(i)), zero: items.filter(isZero) };
}

/** An instant as "dd/mm hh:mm" in Brazil time (UTC-3, as everywhere in the app). */
export function localStamp(iso: string): string {
  const shifted = new Date(Date.parse(iso) - 3 * 3_600_000).toISOString();
  return `${dayMonth(shifted.slice(0, 10))} ${shifted.slice(11, 16)}`;
}

/** "amanhã 00:40", "hoje 19:10" or "09/11 00:40", for a moment ahead. */
export function whenAhead(iso: string, now: Date): string {
  const day = localDay(iso);
  const today = localDay(now.toISOString());
  const time = localStamp(iso).slice(6);
  if (day === today) return `hoje ${time}`;
  if (day === localDay(new Date(now.getTime() + 86_400_000).toISOString())) return `amanhã ${time}`;
  return localStamp(iso);
}

/** "Disponível de novo em 19:10" (today), "em amanhã 00:40" or "em 09/11 00:40": when a refresh limit renews. */
export function availableAgain(iso: string, now: Date): string {
  const when = whenAhead(iso, now);
  return `Disponível de novo em ${when.startsWith('hoje ') ? when.slice(5) : when}`;
}

/** First and last point of a series, for the labels a chart without axes needs. */
export function endpoints(days: string[], values: number[], hidden: boolean): { from: string; to: string } | null {
  if (days.length < 2 || values.length !== days.length) return null;
  const at = (i: number) => `${dayMonth(days[i]!)}/${days[i]!.slice(0, 4)}: ${hidden ? MASK : brl(values[i]!)}`;
  return { from: at(0), to: at(days.length - 1) };
}

/**
 * How the month in progress stands against the whole month before, in a few characters: the signed difference ("+R$ 12,00").
 * The month is not over, so a fall says little: only a rise is flagged. Null when there is no month before to compare with.
 */
export function trendChange(current: number, previous: number | null, hidden: boolean): { text: string; rising: boolean } | null {
  if (previous === null || (previous === 0 && current === 0)) return null;
  const delta = current - previous;
  if (delta === 0) return { text: 'igual', rising: false };
  return { text: signedBrl(delta, hidden), rising: delta > 0 };
}

/**
 * The badge beside a category of the trend: the month in progress against the average of the closed months. Every comparable category
 * has one, in the same shape; only the tone changes. A rise of more than a quarter is "bad", any other rise "warn", a fall or a tie
 * "muted" (the month is not over, so a fall says little). "novo" is a category with no spending in the closed months. Null when there
 * is nothing to say (no spending now and none before).
 */
export function trendBadge(current: number, average: number): { text: string; tone: 'bad' | 'warn' | 'muted' | 'info' } | null {
  if (average <= 0) return current > 0 ? { text: 'novo', tone: 'info' } : null;
  const diff = current / average - 1;
  const points = Math.round(Math.abs(diff) * 100);
  if (points === 0) return { text: '= média', tone: 'muted' };
  if (diff > 0) return { text: `▲ ${points}%`, tone: diff > 0.25 ? 'bad' : 'warn' };
  return { text: `▼ ${points}%`, tone: 'muted' };
}

/** A change in spending as a chip: the signed amount, red when spending rose, green when it fell, muted when it did not move. */
export function deltaChip(delta: number, hidden: boolean): { text: string; tone: 'bad' | 'good' | 'muted' } {
  return { text: signedBrl(delta, hidden), tone: delta > 0 ? 'bad' : delta < 0 ? 'good' : 'muted' };
}

/** How many changes "O que mudou" shows before "Ver mais". */
export const CHANGES_SHOWN = 3;

/** Names for a short line ("A, B e mais 2"): the first `max`, then how many were left out. */
export function nameList(names: string[], max: number): string {
  if (names.length <= max) return names.join(', ');
  const left = names.length - max;
  return `${names.slice(0, max).join(', ')} e mais ${left}`;
}

// ---------- which card bills the Faturas widget and the Cartões page show ----------

/**
 * `current`: the bills of the next due month to pay, the bar /api/cards/bills flags as current. A month whose bills have all closed
 * stays current until they are paid, also after the due day; then the month still open takes over. `open`: everything still unpaid,
 * closed bills and the open ones of any due month. Any other value is one due month (YYYY-MM).
 */
export const CURRENT_CYCLE = 'current';

/**
 * The cycle to ask /api/cards for. Undefined while the bars are not loaded, so no request is made for a month not known yet.
 * With no open bar at all (no card has a bill) the current cycle falls back to everything unpaid.
 */
export function resolveCycle(choice: string, bars: ReadonlyArray<{ key: string; current: boolean }> | undefined): string | undefined {
  if (choice !== CURRENT_CYCLE) return choice;
  if (bars === undefined) return undefined;
  return bars.find((b) => b.current)?.key ?? 'open';
}

/** The choice a month stands for: the current bill is the "current" button, not a month of the list. */
export function choiceOf(key: string, currentKey: string | undefined): string {
  return key === currentKey ? CURRENT_CYCLE : key;
}

/** Label of the "current cycle" button: the short name of the month the bill falls due in ("Ciclo atual (nov)"), or "Em atraso (jul)" when that month is over. */
export function currentLabel(currentKey: string | undefined, today?: string): string {
  if (currentKey === undefined || currentKey === 'open') return 'Ciclo atual';
  // The current cycle is the oldest bill still to pay: when it fell due in an earlier month it is late, not "current".
  const late = today !== undefined && currentKey < today.slice(0, 7);
  return `${late ? 'Em atraso' : 'Ciclo atual'} (${monthName(currentKey).slice(0, 3)})`;
}

/**
 * The due months of the dropdown: every cycle but the current one, which has its button; the month picked stays listed. Newest first.
 * `cycles` are the closed months of /api/cards; the months of the bars add the ones still open, which are not current while an
 * earlier bill is still to pay.
 */
export function otherCycles(cycles: readonly string[], currentKey: string | undefined, picked: string, bars: ReadonlyArray<{ key: string }> = []): string[] {
  const months = new Set([...cycles, ...bars.map((b) => b.key)]);
  if (/^\d{4}-\d{2}$/.test(picked)) months.add(picked);
  months.delete(currentKey ?? '');
  return [...months].sort().reverse();
}

/** An option of the "Outros ciclos" dropdown, as short as the bars' tips: "Venc. dez/2026". */
export const cycleOption = (key: string): { value: string; label: string } => ({ value: key, label: `Venc. ${monthName(key)}` });

/** Hover text of the two buttons, the same on the widget and on the Cartões page. */
export const CURRENT_TIP = 'Faturas do próximo vencimento a pagar. Ficam aqui até serem pagas, mesmo depois do vencimento; depois vem o mês seguinte.';
export const OPEN_TIP = 'Tudo que falta pagar: faturas fechadas não pagas e a fatura aberta de cada cartão';

/** One line that says what the numbers on show count. `today` is a local day. */
export function cycleCaption(cycle: string, today: string): string {
  return cycle === 'open' ? 'Tudo que falta pagar nos cartões' : `Faturas que vencem em ${monthLong(cycle, today)}`;
}
