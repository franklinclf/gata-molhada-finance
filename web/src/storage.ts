/** Preferences written before every localStorage key took the "gmf." prefix. */
const OLD_KEYS = ['gmf-palette', 'gmf-accent', 'gmf-custom-palettes', 'gmf-nav-order', 'gmf-wide'];

/**
 * Moves each old "gmf-" preference to its "gmf." key, so no choice is lost. Runs once in main.tsx, before anything reads them.
 * A value already saved under the new name wins over the old one.
 */
export function migrateStorage(store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): void {
  for (const old of OLD_KEYS) {
    const value = store.getItem(old);
    if (value === null) continue;
    const key = `gmf.${old.slice('gmf-'.length)}`;
    if (store.getItem(key) === null) store.setItem(key, value);
    store.removeItem(old);
  }
}
