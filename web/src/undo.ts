/**
 * The notice with "Desfazer" for what can be reverted (hide, ignore, take out of a list): do the change at once, then call
 * `offerUndo`. One notice shows at a time, the newest. `UndoHost` (UndoNotice.tsx) is mounted once in App, so the notice stays
 * even when the row or widget that offered it is gone.
 */
export interface UndoOffer {
  /** Short sentence: "“Aluguel” saiu da lista." */
  message: string;
  /** Puts it back. A rejected promise keeps the notice and says it could not be undone. */
  undo: () => unknown;
}

export interface CurrentUndo extends UndoOffer {
  id: number;
}

let current: CurrentUndo | null = null;
let lastId = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export function offerUndo(offer: UndoOffer): void {
  current = { ...offer, id: ++lastId };
  changed();
}

export const currentUndo = (): CurrentUndo | null => current;

/** Closes the notice; with an id, only if that notice is still the one on screen. */
export function dismissUndo(id?: number): void {
  if (current === null || (id !== undefined && current.id !== id)) return;
  current = null;
  changed();
}

export function onUndoChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
