import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from './ds.tsx';
import { XIcon } from './icons.tsx';
import { currentUndo, dismissUndo, onUndoChange } from './undo.ts';

/** How long the notice stays when nobody touches it. */
const SECONDS = 10;

/** A floating notice with "Desfazer" and a way to close it. Screens normally do not render it: they call `offerUndo` (undo.ts). */
export function UndoNotice({ message, onUndo, onClose, seconds = SECONDS }: { message: ComponentChildren; onUndo: () => unknown; onClose: () => void; seconds?: number }) {
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (state !== 'ready') return;
    const timer = setTimeout(() => close.current(), seconds * 1000);
    return () => clearTimeout(timer);
  }, [state, seconds]);
  const undo = async () => {
    setState('busy');
    try {
      await onUndo();
      close.current();
    } catch {
      setState('failed');
    }
  };
  return createPortal(
    <div class="undo-notice" role="status" onClick={(e) => e.stopPropagation()}>
      <span class={state === 'failed' ? 'bad-text' : undefined}>{state === 'failed' ? 'Não foi possível desfazer.' : message}</span>
      <Button size="sm" disabled={state === 'busy'} onClick={() => void undo()}>
        Desfazer
      </Button>
      <button type="button" class="icon-btn sm" aria-label="Fechar aviso" onClick={() => close.current()}>
        <XIcon />
      </button>
    </div>,
    document.body,
  );
}

/** Shows what `offerUndo` offered. Mounted once, in App. */
export function UndoHost() {
  const [, bump] = useState(0);
  useEffect(() => {
    const off = onUndoChange(() => bump((n) => n + 1));
    bump((n) => n + 1);
    return () => {
      off();
      dismissUndo();
    };
  }, []);
  const offer = currentUndo();
  return offer ? <UndoNotice key={offer.id} message={offer.message} onUndo={offer.undo} onClose={() => dismissUndo(offer.id)} /> : null;
}
