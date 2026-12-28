import { monthName } from '../format.ts';

/** Where each month starts along the line (as a share of its width), thinned to at most `max` labels so they never touch. */
export function monthTicks(days: string[], max: number): Array<{ at: number; label: string }> {
  if (days.length < 2) return [];
  const starts: Array<{ at: number; key: string }> = [];
  days.forEach((day, i) => {
    const key = day.slice(0, 7);
    if (i === 0 || key !== days[i - 1]!.slice(0, 7)) starts.push({ at: i / (days.length - 1), key });
  });
  // A month that starts a day or two before the end would sit on the edge: it is dropped.
  const usable = starts.filter((t) => t.at < 0.94);
  const step = Math.max(1, Math.ceil(usable.length / max));
  return usable
    .filter((_, i) => i % step === 0)
    .map((t, i) => {
      const [year, month] = t.key.split('-');
      const name = monthName(t.key).slice(0, 3);
      return { at: t.at, label: i === 0 || month === '01' ? `${name}/${year!.slice(2)}` : name };
    });
}
