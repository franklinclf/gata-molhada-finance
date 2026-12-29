import { DATA_START } from './month-range.ts';

/** Day arithmetic of the date field (DateField.tsx). Days are YYYY-MM-DD and months YYYY-MM. */

/** The limits a field accepts: never before the app's first day, whatever `min` says. */
export function dayLimits(min?: string, max?: string): { min: string; max: string | undefined } {
  return { min: min && min > DATA_START ? min : DATA_START, max: max || undefined };
}

export const allowedDay = (day: string, limits: { min: string; max: string | undefined }): boolean => day >= limits.min && (limits.max === undefined || day <= limits.max);

export const clampDayTo = (day: string, limits: { min: string; max: string | undefined }): string => (day < limits.min ? limits.min : limits.max !== undefined && day > limits.max ? limits.max : day);

export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The same day `n` months away, cut to the length of that month (31/01 plus one month is 28/02). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** The cells of a month grid that starts on Sunday: null for the blanks before the first day, then every day of the month. */
export function monthCells(month: string): Array<string | null> {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const blanks = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [...Array<null>(blanks).fill(null), ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
}
