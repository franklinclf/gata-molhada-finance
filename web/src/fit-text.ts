/** Smallest font size (px) a figure shrinks to before it is allowed to be cut. */
export const MIN_FIT_FONT = 9;

/** The font size at which text that is `contentWidth` wide at `fontPx` fits `boxWidth`. Text that already fits keeps its size; the result never goes below `min`. */
export function fitFontSize(fontPx: number, contentWidth: number, boxWidth: number, min = MIN_FIT_FONT): number {
  if (contentWidth <= boxWidth || contentWidth <= 0 || boxWidth <= 0) return fontPx;
  return Math.max(min, Math.floor(((fontPx * boxWidth) / contentWidth) * 10) / 10);
}

/**
 * Shrinks each key figure (`.big`) under `root` until it shows whole. The size set by the stylesheet is the starting point, so a wider widget grows the figure back.
 * Figures that sit side by side in a `.big-pair` share the smallest size any of them needs, so they read as equals.
 */
export function fitBigFigures(root: HTMLElement): void {
  const sizes = new Map<HTMLElement, number>();
  for (const el of root.querySelectorAll<HTMLElement>('.big')) {
    el.style.fontSize = '';
    const box = el.clientWidth;
    const content = el.scrollWidth;
    const start = parseFloat(getComputedStyle(el).fontSize);
    sizes.set(el, content <= box ? start : fitFontSize(start, content, box));
  }
  for (const group of root.querySelectorAll<HTMLElement>('.big-pair')) {
    const members = [...group.querySelectorAll<HTMLElement>('.big')];
    const smallest = Math.min(...members.map((el) => sizes.get(el)!));
    for (const el of members) sizes.set(el, smallest);
  }
  for (const [el, size] of sizes) if (el.style.fontSize === '' && size !== parseFloat(getComputedStyle(el).fontSize)) el.style.fontSize = `${size}px`;
}
