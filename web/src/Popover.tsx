import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { PHONE_QUERY } from './breakpoint.ts';
import { placePanel } from './placement.ts';

/**
 * A button that opens a floating panel. The panel is placed next to the button, kept inside the viewport and flipped above it
 * when there is no room below. On a narrow screen a dialog turns into a sheet from the bottom; a `menu` stays a small panel
 * anchored to its button at every size. It closes with Esc (focus goes back to the button) and a click outside. The panel is
 * mounted only while open, so what is inside starts fresh each time. `portal` puts the panel on the page body, for a trigger inside
 * a `<label>` or a box that would cut it.
 */
export function Popover({ trigger, label, panelLabel = label, class: triggerClass = 'chip', align = 'left', tip, menu = false, portal = false, disabled = false, children }: { trigger: ComponentChildren; label?: string; /** Name of the panel when it differs from the button's. */ panelLabel?: string; class?: string; align?: 'left' | 'right'; tip?: string; /** A short list of choices: anchored at every size, with arrow keys. */ menu?: boolean; portal?: boolean; disabled?: boolean; children: (close: () => void) => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  const [style, setStyle] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const sheet = narrow && !menu;
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const onChange = () => setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      // A label around the button is part of it: its click reaches the button, which closes the panel.
      const home = root.current?.closest('label') ?? root.current;
      // Lists and panels drawn on the page body (a Select inside this panel) are not "outside".
      if (!home?.contains(target) && !panel.current?.contains(target) && !target.closest?.('[data-float]')) close(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  // Measured before the first paint, and again when the screen or the content changes size, so the panel never shows in the wrong place.
  useLayoutEffect(() => {
    if (!open || sheet) return setStyle(null);
    const place = () => {
      if (!panel.current || !button.current) return;
      const box = panel.current.getBoundingClientRect();
      // The panel is measured without its own height cap, then the cap is the room that is left.
      const full = { width: box.width, height: panel.current.scrollHeight + (box.height - panel.current.clientHeight) };
      const next = placePanel(button.current.getBoundingClientRect(), full, { width: document.documentElement.clientWidth, height: window.innerHeight }, align);
      setStyle((was) => (was && was.left === next.left && was.top === next.top && was.maxHeight === next.maxHeight ? was : { left: next.left, top: next.top, maxHeight: next.maxHeight }));
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const watcher = new ResizeObserver(place);
    if (panel.current) watcher.observe(panel.current);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      watcher.disconnect();
    };
  }, [open, sheet, align]);

  // A menu puts the focus on its current choice (or the first one), so the arrows work at once.
  useEffect(() => {
    if (!open || !menu) return;
    const items = panel.current?.querySelectorAll<HTMLElement>('[role^=menuitem]');
    (panel.current?.querySelector<HTMLElement>('[aria-checked=true]') ?? items?.[0])?.focus();
  }, [open, menu]);

  const onMenuKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!menu || step === 0) return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('[role^=menuitem]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items[(at + step + items.length) % items.length]?.focus();
  };

  const floating = open && (
    <>
      {sheet && <div class="pop-backdrop" data-float onClick={() => close(false)} />}
      <div
        ref={panel}
        class={`pop-panel ${sheet ? 'sheet' : 'anchored'}${menu ? ' pop-menu' : ''}`}
        data-float
        role={menu ? undefined : 'dialog'}
        aria-label={menu ? undefined : panelLabel}
        style={sheet ? undefined : style ? { left: `${style.left}px`, top: `${style.top}px`, maxHeight: `${style.maxHeight}px` } : { left: '0px', top: '0px', visibility: 'hidden' }}
        onKeyDown={onMenuKey}
        // What happens in the panel stays there: a row or a menu around the button does not take these clicks.
        onClick={portal ? (e) => e.stopPropagation() : undefined}
      >
        {sheet && <div class="sheet-handle" aria-hidden="true" />}
        {children(close)}
      </div>
    </>
  );

  return (
    <div class="pop" ref={root}>
      <button ref={button} type="button" class={triggerClass} aria-label={label} data-tip={tip} aria-haspopup={menu ? 'menu' : 'dialog'} aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        {trigger}
      </button>
      {portal && floating ? createPortal(floating, document.body) : floating}
    </div>
  );
}
