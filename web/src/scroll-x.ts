/** True while a horizontal scroller still has content hidden past its right edge (1 px of slack for fractional widths). */
export function moreToRight(scrollLeft: number, clientWidth: number, scrollWidth: number): boolean {
  return scrollLeft + clientWidth < scrollWidth - 1;
}

/** True once a horizontal scroller has moved away from its left edge, so the first column can show it is stuck above the rest. */
export function scrolledFromLeft(scrollLeft: number): boolean {
  return scrollLeft > 1;
}
