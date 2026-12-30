/**
 * Confirmation of what cannot be undone, asked in a window of the app. `askConfirm` resolves true only when the owner presses the
 * action button; Cancelar, Esc, a click outside and leaving the screen resolve false. The window is `ConfirmHost` (Dialog.tsx),
 * mounted once in App. What can be reverted does not ask: do it and call `offerUndo` (undo.ts).
 */
export interface ConfirmRequest {
  /** One sentence that names the item and what happens to it. Money in it goes through `brl(cents, hidden)`. */
  message: string;
  /** The verb on the button: "Excluir", "Remover", "Aplicar". */
  action: string;
  /** The action deletes or discards: red button, and the focus starts on Cancelar. */
  danger?: boolean;
  /** One thing to pick along with the answer (where the transactions go). The caller keeps the value given to `onChange`. */
  choice?: { label: string; emptyLabel: string; options: Array<{ value: string; label: string; group?: string }>; onChange: (value: string) => void };
}

export interface PendingConfirm extends ConfirmRequest {
  id: number;
  done: (ok: boolean) => void;
}

let queue: PendingConfirm[] = [];
let lastId = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export function askConfirm(request: ConfirmRequest): Promise<boolean> {
  return new Promise((done) => {
    queue = [...queue, { ...request, id: ++lastId, done }];
    changed();
  });
}

/** The question on screen; others wait their turn. */
export const pendingConfirm = (): PendingConfirm | null => queue[0] ?? null;

/** Answers the question with this id. A second press on a window that is already answered does nothing to the next one. */
export function answerConfirm(id: number, ok: boolean): void {
  const first = queue[0];
  if (!first || first.id !== id) return;
  queue = queue.slice(1);
  first.done(ok);
  changed();
}

export function cancelConfirms(): void {
  const waiting = queue;
  queue = [];
  for (const q of waiting) q.done(false);
  changed();
}

export function onConfirmChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
