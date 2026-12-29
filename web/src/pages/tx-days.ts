/** The rows of a list (newest or oldest first) grouped by the day they happened, for the timeline view. */
export interface DayGroup<T> {
  day: string;
  label: string;
  items: T[];
  /** What the day's rows add up to, in cents: the ones that count (not ignored, not out of the totals, not estimated). */
  net: number;
}

interface DayRow {
  occurredAt: string;
  amount: number;
  state: string;
  estimated?: true | undefined;
}

/** Local (Brazil, UTC-3) calendar day of an instant, as everywhere else on the page. */
const dayOf = (iso: string): string => new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10);

const shiftDay = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const WEEKDAY = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' });

/** "Hoje", "Ontem", or the weekday and date ("ter, 24/12"; with the year when it is not this one). */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Hoje';
  if (day === shiftDay(today, -1)) return 'Ontem';
  const weekday = WEEKDAY.format(new Date(`${day}T00:00:00Z`)).replace('.', '');
  const date = `${day.slice(8, 10)}/${day.slice(5, 7)}`;
  return day.slice(0, 4) === today.slice(0, 4) ? `${weekday}, ${date}` : `${weekday}, ${date}/${day.slice(0, 4)}`;
}

/** Groups consecutive rows of the same day, in the order they come. */
export function groupByDay<T extends DayRow>(rows: readonly T[], today: string): Array<DayGroup<T>> {
  const groups: Array<DayGroup<T>> = [];
  for (const row of rows) {
    const day = dayOf(row.occurredAt);
    let group = groups.at(-1);
    if (!group || group.day !== day) {
      group = { day, label: dayLabel(day, today), items: [], net: 0 };
      groups.push(group);
    }
    group.items.push(row);
    if (row.state !== 'ignored' && row.state !== 'stale_pending' && !row.estimated) group.net += row.amount;
  }
  return groups;
}
