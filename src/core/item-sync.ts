/** How the source's import of one connection went, as of the last read of its connection list. */
export interface ItemSync {
  itemId: string;
  /** `loading` while the source imports, `partial` when some product stayed as it was, `failed` when nothing new can arrive. */
  state: 'loading' | 'ok' | 'partial' | 'failed';
  /** Why, in Portuguese. Null when `ok`. */
  message: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}
