import { brl } from './format.ts';

/** The figure above a column: the full value with cents and without "R$" ("1.534,20"), so narrow columns can hold it. */
export function barFigure(cents: number, hidden = false): string {
  return brl(cents, hidden).replace(/R\$\s*/, '');
}

/** How many columns at least `column` px wide fit side by side; every column until the width is known. */
export function columnsThatFit(width: number, column: number, gap: number, count: number): number {
  if (width <= 0) return count;
  return Math.max(1, Math.floor((width + gap) / (column + gap)));
}

/**
 * The columns on screen, as `[from, to)`. `picked` is where the owner paged to; without it the chart opens on the last page (a history)
 * or on the first (what is ahead), and moves as little as needed for the column in focus to be in view.
 */
export function pageWindow(count: number, size: number, picked: number | null, fromEnd: boolean, focus = -1): [number, number] {
  const last = Math.max(0, count - size);
  let from = picked ?? (fromEnd ? last : 0);
  if (picked === null && focus >= 0) {
    if (focus < from) from = focus;
    else if (focus >= from + size) from = focus - size + 1;
  }
  from = Math.min(last, Math.max(0, from));
  return [from, Math.min(count, from + size)];
}
