const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
/**
 * The one rule for hidden values: an amount in text (and in tooltips) is MASK, "R$ ••••", which `brl(cents, true)` and `signedBrl`
 * write; a label drawn on a chart or in a tight figure is CHART_MASK, which `brlCompact`, `numCompact` and `brlShort` write.
 */
export const MASK = 'R$ ••••';
export const CHART_MASK = '••••';

/** An amount in another currency, from its minor units, for example 900 EUR as "€ 9,00". */
export function foreignMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2).replace('.', ',')}`;
  }
}

/** The minus sign of every amount on screen: the typographic minus (U+2212), the one the pages that write a sign by hand already use. */
export const MINUS = '\u2212';
/** Intl writes a hyphen for negatives; amounts use MINUS instead, so the app never mixes two glyphs. */
const withMinus = (text: string): string => text.replace('-', MINUS);

export function brl(cents: number, hidden = false): string {
  return hidden ? MASK : withMinus(BRL.format(cents / 100));
}

/** An amount with its sign always shown: "+R$ 12,00", "−R$ 12,00" (same minus as brl()), "R$ 0,00" for zero. */
export function signedBrl(cents: number, hidden = false): string {
  const sign = cents > 0 ? '+' : cents < 0 ? MINUS : '';
  return `${sign}${brl(Math.abs(cents), hidden)}`;
}

/** The word that goes with a count: plural(1, 'transação', 'transações') is "transação", and zero takes the plural as well. */
export function plural(n: number, one: string, many: string): string {
  return Math.abs(n) === 1 ? one : many;
}

const COUNT = new Intl.NumberFormat('pt-BR');

/** A whole number with the pt-BR thousands mark: 1234 is "1.234". */
export function count(n: number): string {
  return COUNT.format(n);
}

/** Hides the amounts written inside a sentence ("R$ 1.234,56") when values are hidden. */
export function maskMoney(text: string, hidden: boolean): string {
  return hidden ? text.replace(/-?R\$\s?-?\d+(?:\.\d{3})*(?:,\d{1,2})?/g, MASK) : text;
}

const BRL_COMPACT = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 });
const BRL_WHOLE = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0, maximumFractionDigits: 0 });

/** "R$ 437", "R$ 12,3 mil", "R$ 1,2 mi": a value on a chart, where there is room for a few characters. Under a thousand it is whole reais, because a decimal there reads as cents. */
export function brlCompact(cents: number, hidden = false): string {
  if (hidden) return CHART_MASK;
  const reais = cents / 100;
  return withMinus((Math.abs(Math.round(reais)) < 1000 ? BRL_WHOLE : BRL_COMPACT).format(reais));
}

/** brlCompact without the "R$", for a bar so thin that the currency would cut the figure ("3,7 mil"). */
export function numCompact(cents: number, hidden = false): string {
  return hidden ? CHART_MASK : brlCompact(cents).replace(/R\$\s*/, '');
}

/** Whole reais without the currency, for a figure beside a name that already says what it is. Chart labels use brlCompact. */
export function brlShort(cents: number, hidden = false): string {
  if (hidden) return CHART_MASK;
  const reais = cents / 100;
  if (Math.abs(reais) >= 1000) return withMinus(`${(reais / 1000).toFixed(1).replace('.', ',')} mil`);
  return withMinus(String(Math.round(reais)));
}

/**
 * Cents from an amount typed by the owner: "12,50", "12.50", "1.234,56" or "R$ 1.234,56".
 * A comma is always the decimal mark. Without a comma, a dot followed by 1 or 2 digits at the end is decimal
 * ("12.50") and a dot followed by exactly 3 digits is a thousands mark ("1.234"). Anything else is rejected.
 */
export function parseBrl(text: string, options: { allowZero?: boolean; allowNegative?: boolean } = {}): number | null {
  let clean = text.trim().replace(/^\u2212/, '-').replace(/^(-?)\s*R\$\s*/, '$1').replace(/\s+/g, '');
  const negative = clean.startsWith('-');
  if (negative) clean = clean.slice(1);
  let normalized: string;
  if (clean.includes(',')) {
    const match = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{1,2})$/.exec(clean);
    if (!match) return null;
    normalized = `${match[1]!.replace(/\./g, '')}.${match[2]}`;
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(clean)) {
    normalized = clean.replace(/\./g, '');
  } else if (/^\d+(?:\.\d{1,2})?$/.test(clean)) {
    normalized = clean;
  } else {
    return null;
  }
  const cents = Math.round(Number(normalized) * 100);
  if (!Number.isFinite(cents)) return null;
  if (cents === 0) return options.allowZero ? 0 : null;
  if (negative && !options.allowNegative) return null;
  return negative ? -cents : cents;
}

/*
 * The three percentage rules. All take a fraction (0.5 is 50%); divide by 100 when the number is already in points.
 * Participation and progress: `percent`. Change and return: `signedPercent`. The positions table only: `positionPercent`.
 */

/** Participation and progress: a whole number. "<1%" for a positive share that rounds to nothing, so a real amount never sits beside "0%". */
export function percent(fraction: number): string {
  if (fraction > 0 && fraction < 0.005) return '<1%';
  // `+ 0` turns -0 into 0, so a tiny negative share is "0%".
  return withMinus(`${Math.round(fraction * 100) + 0}%`);
}

/** The sign goes by what is written, so a value that rounds to zero has none. */
function signed(fraction: number, digits: number): string {
  const text = Math.abs(fraction * 100).toFixed(digits);
  const sign = Number(text) === 0 ? '' : fraction > 0 ? '+' : MINUS;
  return `${sign}${text.replace('.', ',')}%`;
}

/** Change and return: one decimal and the sign, "+12,3%", "−4,0%", "0,0%". */
export const signedPercent = (fraction: number): string => signed(fraction, 1);

/** Two decimals and the sign, for the positions table: "+12,34%". */
export const positionPercent = (fraction: number): string => signed(fraction, 2);

/** "há 5 min", "há 3 h", "há 2 dias". Returns "sem data" when the time is missing. */
export function ago(iso: string | null, now: Date): string {
  if (!iso) return 'sem data';
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `há ${hours} h`;
  return `há ${Math.round(hours / 24)} dias`;
}

/** Data older than this is shown as stale: Meu Pluggy reads each bank once a day, so a day and a half is still on time (see EXPECTED_READ_HOURS in the API). */
export const STALE_AFTER_HOURS = 36;

export function isStale(iso: string | null, now: Date): boolean {
  return iso === null || now.getTime() - Date.parse(iso) > STALE_AFTER_HOURS * 3_600_000;
}

/** "27/10" from YYYY-MM-DD. */
export function dayMonth(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** Local (Brazil, UTC-3) calendar day of an instant. */
export function localDay(iso: string): string {
  return new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10);
}

export type PeriodId = 'month' | '3m' | '6m' | '1y';
export const PERIODS: Array<{ id: PeriodId; label: string }> = [
  { id: 'month', label: 'Este mês' },
  { id: '3m', label: '3 meses' },
  { id: '6m', label: '6 meses' },
  { id: '1y', label: '1 ano' },
];

/** From/to local days for a period ending today. Month-based periods start on the first day of the month. */
export function periodRange(period: PeriodId, now: Date): { from: string; to: string } {
  const to = localDay(now.toISOString());
  const back = { month: 0, '3m': 2, '6m': 5, '1y': 11 }[period];
  const [year, month] = to.split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) - back;
  const from = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
  return { from, to };
}

/** Running total of daily amounts over every day of the range, so a line chart has a point per day. */
export function cumulative(daily: Array<{ day: string; amount: number }>, from: string, to: string): number[] {
  const byDay = new Map(daily.map((d) => [d.day, d.amount]));
  const out: number[] = [];
  let sum = 0;
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    sum += byDay.get(new Date(t).toISOString().slice(0, 10)) ?? 0;
    out.push(sum);
  }
  return out;
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "out/2026" from YYYY-MM. */
export function monthName(key: string): string {
  const [year, month] = key.split('-');
  return `${MONTHS[Number(month) - 1] ?? month}/${year}`;
}

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "novembro" from YYYY-MM; the year is added only when it is not the one of `today` (a local day). */
export function monthLong(key: string, today: string): string {
  const [year, month] = key.split('-');
  const name = MONTHS_LONG[Number(month) - 1] ?? month ?? key;
  return year === today.slice(0, 4) ? name : `${name} de ${year}`;
}

/** Local day N days before another local day. */
export function daysBefore(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

/** First and last local day of a month (YYYY-MM); the last day is capped at `today` for the current month. */
export function monthBounds(key: string, today: string): { from: string; to: string } {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { from: `${key}-01`, to: last > today ? today : last };
}

/** Totals of daily amounts per month (YYYY-MM), oldest first. */
export function sumByMonth(daily: Array<{ day: string; amount: number }>): Array<{ month: string; amount: number }> {
  const map = new Map<string, number>();
  for (const d of daily) map.set(d.day.slice(0, 7), (map.get(d.day.slice(0, 7)) ?? 0) + d.amount);
  return [...map].sort(([a], [b]) => a.localeCompare(b)).map(([month, amount]) => ({ month, amount }));
}

/** The last `count` months as YYYY-MM, ending with the month of `today`. */
export function lastMonths(today: string, count: number): string[] {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const base = y * 12 + (m - 1);
  return Array.from({ length: count }, (_, i) => {
    const index = base - (count - 1 - i);
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
  });
}
