import type { ComponentChildren, RefObject } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { answerConfirm, cancelConfirms, onConfirmChange, pendingConfirm, type PendingConfirm } from './confirm.ts';
import { Button } from './ds.tsx';
import { Select } from './Select.tsx';

/**
 * `drawer`: side panel on a computer, sheet from the bottom on a phone. `sheet`: a menu from the bottom (phone). `window`: a small box
 * in the middle, a sheet on a phone. `bare`: the panel takes only the given class (the quick search).
 */
export type DialogKind = 'drawer' | 'sheet' | 'window' | 'bare';

const OVERLAY: Record<DialogKind, string> = { drawer: 'overlay', sheet: 'overlay sheet-overlay', window: 'overlay window-overlay', bare: 'overlay center' };
const PANEL: Record<DialogKind, string> = { drawer: 'drawer', sheet: 'drawer sheet', window: 'window', bare: '' };

/** The open dialogs, oldest first: Esc closes only the newest. */
const stack: object[] = [];

interface Props {
  onClose: () => void;
  /** Name of the dialog for a screen reader. */
  label: string;
  kind?: DialogKind;
  /** Added to the panel. */
  class?: string;
  /** A "×" at the top right of the panel. */
  closeButton?: boolean;
  /** What takes the focus on opening; the panel itself when not given. */
  initialFocus?: RefObject<HTMLElement | null>;
  children: ComponentChildren;
}

/**
 * The one overlay of the app, for windows, drawers and sheets. It is drawn on the page body, closes with Esc and with a click on the
 * backdrop, and gives the focus back to what had it before. Mount it to open, unmount it to close.
 */
export function Dialog({ onClose, label, kind = 'window', class: cls, closeButton = false, initialFocus, children }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  // Read on the first render, before anything inside takes the focus.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const self = {};
    stack.push(self);
    if (!el.contains(document.activeElement)) (initialFocus?.current ?? el).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || stack[stack.length - 1] !== self) return;
      // A list, a calendar or a tip open above the dialog takes Esc first.
      if ((e.target as Element | null)?.closest?.('[data-float]') || el.querySelector('[aria-haspopup][aria-expanded="true"]') || document.querySelector('.info-tip.on')) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    // Capture, so the screen behind (selection mode, menus) does not act on the same key.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      stack.splice(stack.indexOf(self), 1);
      const now = document.activeElement;
      // Only when the focus would be lost: a close that moved it elsewhere on purpose keeps it there.
      if (opener?.isConnected && (!now || now === document.body || el.contains(now))) opener.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div class={OVERLAY[kind]} onClick={() => close.current()}>
      <div ref={panel} class={[PANEL[kind], cls].filter(Boolean).join(' ')} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        {kind !== 'bare' && <div class="sheet-handle" aria-hidden="true" />}
        {closeButton && (
          <button type="button" class="x close" aria-label="Fechar" onClick={() => close.current()}>
            ×
          </button>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}

function ConfirmWindow({ request }: { request: PendingConfirm }) {
  const first = useRef<HTMLButtonElement>(null);
  const answer = (ok: boolean) => answerConfirm(request.id, ok);
  const [picked, setPicked] = useState('');
  const { choice } = request;
  return (
    <Dialog label={request.action} initialFocus={first} class="confirm" onClose={() => answer(false)}>
      <p class="dialog-message">{request.message}</p>
      {choice && <Select ariaLabel={choice.label} value={picked} emptyLabel={choice.emptyLabel} placeholder={choice.emptyLabel} options={choice.options} onChange={(value) => { setPicked(value); choice.onChange(value); }} />}
      <div class="dialog-foot">
        {/* A delete starts on Cancelar, so Enter alone does not delete. */}
        <Button variant="link" ref={request.danger ? first : undefined} onClick={() => answer(false)}>
          Cancelar
        </Button>
        <Button variant={request.danger ? 'danger' : 'primary'} ref={request.danger ? undefined : first} onClick={() => answer(true)}>
          {request.action}
        </Button>
      </div>
    </Dialog>
  );
}

/** Shows the question of `askConfirm` (confirm.ts). Mounted once, in App. */
export function ConfirmHost() {
  const [, bump] = useState(0);
  useEffect(() => {
    const off = onConfirmChange(() => bump((n) => n + 1));
    // Leaving the screen (back button) answers no, so nothing is deleted from a screen that is gone.
    window.addEventListener('hashchange', cancelConfirms);
    bump((n) => n + 1);
    return () => {
      off();
      window.removeEventListener('hashchange', cancelConfirms);
      cancelConfirms();
    };
  }, []);
  const request = pendingConfirm();
  return request ? <ConfirmWindow key={request.id} request={request} /> : null;
}
