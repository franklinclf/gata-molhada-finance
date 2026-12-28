/** Room kept between a floating box and the edge of the window, and between the box and what it explains. */
const EDGE = 8;
const GAP = 6;

/**
 * Where a floating explanation goes for the element it explains: under it, starting at its left edge, moved left when it would
 * leave the window, and above it when there is no room below and more room above. All values in px of the window.
 */
export function placeTip(anchor: { left: number; top: number; bottom: number }, tip: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const left = Math.max(EDGE, Math.min(anchor.left, view.width - tip.width - EDGE));
  const below = view.height - anchor.bottom - GAP - EDGE;
  const above = anchor.top - GAP - EDGE;
  const top = tip.height > below && above > below ? Math.max(EDGE, anchor.top - GAP - tip.height) : anchor.bottom + GAP;
  return { left, top };
}

/** How long a tip stays after a tap on something that also acts (a link, a button): long enough to read a few words, short enough not to sit over what the action opens. */
export const TOUCH_TIP_ACTION_MS = 2200;
/** How long a tip stays after a tap on something that only explains itself (a chart column, a mark), when nothing else is tapped. */
export const TOUCH_TIP_PLAIN_MS = 6000;

/** What a tap does to the tip: a tap on the element that owns the open tip closes it, a tap on another tipped element moves it there, a tap elsewhere closes it. */
export function touchTipStep(owner: unknown, tapped: unknown, open: boolean): 'show' | 'hide' {
  if (!tapped) return 'hide';
  return open && owner === tapped ? 'hide' : 'show';
}

/**
 * One floating tooltip for the whole app. Any element with a data-tip attribute shows it on hover, and text that is cut
 * off by an ellipsis (class "clip") shows its full text. On a touch screen, where there is no hover, a tap on an element
 * with a data-tip shows the tip under it (the tap still reaches a link or a button as usual) and a tap elsewhere, a second
 * tap on the same element or a scroll hides it. A long explanation still belongs to the Info component (Info.tsx).
 */
export function installTooltip(): void {
  if (typeof document === 'undefined') return;
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  let current: Element | null = null;

  const textFor = (el: Element): string | null => {
    const marked = el.closest('[data-tip]');
    if (marked) return marked.getAttribute('data-tip');
    const clipped = el.closest('.clip');
    if (clipped && clipped.scrollWidth > clipped.clientWidth + 1) return clipped.textContent;
    return null;
  };

  const place = (x: number, y: number) => {
    const box = tip.getBoundingClientRect();
    // Chart columns ask for the tip beside them, vertically inside the chart, so it never covers the figures above or below the chart.
    const side = current?.closest('[data-tip-at="side"]');
    if (side) {
      const col = side.getBoundingClientRect();
      const chart = (side.parentElement ?? side).getBoundingClientRect();
      const right = col.right + 8;
      const left = right + box.width + 8 > window.innerWidth ? col.left - box.width - 8 : right;
      const top = Math.min(Math.max(8, chart.top + (chart.height - box.height) / 2), window.innerHeight - box.height - 8);
      tip.style.transform = `translate(${Math.max(8, left)}px, ${top}px)`;
      return;
    }
    const left = Math.min(Math.max(8, x + 14), window.innerWidth - box.width - 8);
    const top = y + 18 + box.height > window.innerHeight ? y - box.height - 12 : y + 18;
    tip.style.transform = `translate(${left}px, ${top}px)`;
  };

  // A phone also sends mouse events after a tap; the touch handlers below own those taps.
  let lastTouch = -Infinity;
  const fromTouch = () => performance.now() - lastTouch < 700;
  const hoverCapable = matchMedia('(hover: hover)').matches;

  document.addEventListener('mouseover', (event) => {
    if (!hoverCapable || fromTouch()) return;
    const target = event.target as Element;
    const text = textFor(target);
    current = text ? target : null;
    if (!text) {
      tip.classList.remove('on');
      return;
    }
    tip.textContent = text;
    tip.classList.add('on');
    place(event.clientX, event.clientY);
  });
  document.addEventListener('mousemove', (event) => {
    if (!hoverCapable || fromTouch()) return;
    // The text can change while the pointer stays on one element (the line chart reads the day under it).
    const target = event.target as Element;
    const text = textFor(target);
    if (!text) {
      if (current) {
        current = null;
        tip.classList.remove('on');
      }
      return;
    }
    current = target;
    if (tip.textContent !== text) tip.textContent = text;
    tip.classList.add('on');
    place(event.clientX, event.clientY);
  });
  document.addEventListener('mouseout', (event) => {
    if (!hoverCapable || fromTouch()) return;
    if (!(event.relatedTarget instanceof Element) || !current?.contains(event.relatedTarget)) {
      if (!(event.relatedTarget instanceof Element) || !textFor(event.relatedTarget)) tip.classList.remove('on');
    }
  });
  document.addEventListener('scroll', () => tip.classList.remove('on'), true);

  // Touch and pen: a tap shows the tip of the element under the finger.
  let pointerType = 'mouse';
  let owner: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hide = () => {
    clearTimeout(timer);
    owner = null;
    current = null;
    tip.classList.remove('on');
  };
  document.addEventListener(
    'pointerdown',
    (event) => {
      pointerType = event.pointerType;
      if (event.pointerType !== 'mouse') lastTouch = performance.now();
    },
    true,
  );
  document.addEventListener('click', (event) => {
    if (pointerType === 'mouse') return;
    const target = event.target as Element;
    const marked = target.closest('[data-tip]');
    const open = tip.classList.contains('on');
    if (touchTipStep(owner, marked, open) === 'hide') return hide();
    clearTimeout(timer);
    owner = marked;
    current = marked;
    tip.textContent = marked!.getAttribute('data-tip');
    tip.classList.add('on');
    if (marked!.closest('[data-tip-at="side"]')) place(0, 0);
    else {
      const rect = marked!.getBoundingClientRect();
      const at = placeTip(rect, tip.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
      tip.style.transform = `translate(${at.left}px, ${at.top}px)`;
    }
    const acts = marked!.matches('a, button, input, select, textarea, [role="button"], [role="tab"]') || marked!.closest('a, button') !== null;
    timer = setTimeout(hide, acts ? TOUCH_TIP_ACTION_MS : TOUCH_TIP_PLAIN_MS);
  });
}
