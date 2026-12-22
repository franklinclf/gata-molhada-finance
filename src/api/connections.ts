import { pruneAlerts } from '../http/pluggy-hook.ts';
import type { Store } from '../store/store.ts';
import { AUVP_ITEMS_KEY } from '../core/sources.ts';
import { institutionKey } from '../core/names.ts';
import { mergePositions, positionId, SOURCE_PRIORITY } from '../core/position-merge.ts';
import { PRODUCTS, PRODUCTS_KEY, parseExclusions, productsKeyOf, type Product } from '../core/products.ts';
import { runReconciliation } from '../reconcile/run.ts';
import { addConnection, changeConnection, removeConnection, type ConnectionResult } from '../sync/connections.ts';

export interface ConnectionsView {
  connections: Array<{
    sourceId: 'pluggy' | 'auvp';
    itemId: string;
    label: string;
    enabled: boolean;
    /** AUVP only: whether AUVP still lists the item at its last read. Null when it never read or the item is Pluggy's. */
    listed: boolean | null;
    /** False for an AUVP item the app reads that nobody saved a connection for: its name is a guess, and "Adicionar" saves it. */
    saved: boolean;
    /** The institution name AUVP gives the item, to recognise it. Null for Pluggy and when AUVP gives none. */
    name: string | null;
    /** What the owner takes from this connection. A product that is off is neither read nor shown; its saved records were removed. */
    use: Record<Product, boolean>;
    /** The name without bank-word variants, so "BTG" and "BTGPactual" fall in the same institution. */
    institutionKey: string;
    /** What this connection brought at its last reads. `shown` on a position is false when another connection of the same account has it and that one is used instead. */
    products: {
      accounts: Array<{ name: string; kind: string; last4: string | null }>;
      positions: Array<{ name: string; code: string | null; shown: boolean }>;
      loans: Array<{ name: string }>;
    };
    /** The latest time the app saw a record of this connection. Null when it has none. */
    lastReadAt: string | null;
  }>;
}

type SeenItem = { itemId: string; label: string | null; origin: string; name?: string | null };

function auvpItems(store: Store): SeenItem[] | null {
  const raw = store.getSetting(AUVP_ITEMS_KEY);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((i): i is SeenItem => typeof i === 'object' && i !== null && typeof (i as { itemId?: unknown }).itemId === 'string') : null;
  } catch {
    return null;
  }
}

interface Tally { products: ConnectionsView['connections'][number]['products']; lastReadAt: string | null }

/** What each connection (source and item) holds in the app, so the owner can tell which ones are alive and which repeat another. */
function tallies(store: Store): Map<string, Tally> {
  const out = new Map<string, Tally>();
  const at = (sourceId: string, itemId: string | null): Tally => {
    const key = `${sourceId}|${itemId ?? ''}`;
    const found = out.get(key) ?? { products: { accounts: [], positions: [], loans: [] }, lastReadAt: null };
    out.set(key, found);
    return found;
  };
  const seen = (t: Tally, when: string): void => {
    if (t.lastReadAt === null || when > t.lastReadAt) t.lastReadAt = when;
  };
  for (const sourceId of store.listSourceIds()) {
    for (const a of store.listSourceAccounts(sourceId)) {
      const t = at(sourceId, a.externalItemId);
      t.products.accounts.push({ name: a.name, kind: a.kind, last4: a.last4 });
      seen(t, a.lastSeenAt);
    }
  }
  const investments = store.listSourceInvestments();
  const { kept } = mergePositions(investments, SOURCE_PRIORITY);
  const keptIds = new Set(kept.map(positionId));
  for (const p of investments) {
    const t = at(p.sourceId, p.externalItemId);
    seen(t, p.lastSeenAt);
    if (p.balance > 0) t.products.positions.push({ name: p.name, code: p.code, shown: keptIds.has(positionId(p)) });
  }
  for (const l of store.listSourceLoans()) {
    const t = at(l.sourceId, l.externalItemId);
    t.products.loans.push({ name: l.productName });
    seen(t, l.lastSeenAt);
  }
  return out;
}

export function connectionsView(store: Store): ConnectionsView {
  const counted = tallies(store);
  const seen = auvpItems(store);
  const listed = seen && seen.length > 0 ? new Set(seen.map((i) => i.itemId)) : null;
  const rows = store.listConnections();
  const left = parseExclusions(store.getSetting(PRODUCTS_KEY));
  const nameOf = (c: { sourceId: string; itemId: string }): string | null => (c.sourceId === 'auvp' ? seen?.find((i) => i.itemId === c.itemId)?.name ?? null : null);
  const build = (c: { sourceId: 'pluggy' | 'auvp'; itemId: string; label: string; enabled: boolean }, saved: boolean): ConnectionsView['connections'][number] => {
    const t = counted.get(`${c.sourceId}|${c.itemId}`);
    return {
      sourceId: c.sourceId,
      itemId: c.itemId,
      label: c.label,
      enabled: c.enabled,
      listed: c.sourceId === 'auvp' && listed ? listed.has(c.itemId) : null,
      saved,
      use: Object.fromEntries(PRODUCTS.map((p) => [p, left.get(productsKeyOf(c.sourceId, c.itemId))?.has(p) !== true])) as Record<Product, boolean>,
      name: nameOf(c),
      institutionKey: institutionKey(c.label),
      products: t?.products ?? { accounts: [], positions: [], loans: [] },
      lastReadAt: t?.lastReadAt ?? null,
    };
  };
  // An AUVP item the app reads without a saved connection still shows, under its guessed name, so every connection that feeds the app is visible.
  const unsaved = (seen ?? []).filter((i) => !rows.some((c) => c.sourceId === 'auvp' && c.itemId === i.itemId)).map((i) => build({ sourceId: 'auvp', itemId: i.itemId, label: i.label ?? i.name ?? `AUVP ${i.itemId.slice(0, 8)}`, enabled: true }, false));
  return { connections: [...rows.map((c) => build(c, true)), ...unsaved] };
}

/** The alerts that depend on which items are read (a new item waiting to be added, a deleted item nobody reads) follow the change at once. */
function afterChange(store: Store, now: Date): void {
  pruneAlerts(store, new Set(store.listConnections().filter((c) => c.sourceId === 'pluggy' && c.enabled).map((c) => c.itemId)), now);
}

export function add(store: Store, input: Record<string, unknown>, now: Date): ConnectionResult {
  const result = addConnection(store, input, now);
  if (result.ok) afterChange(store, now);
  return result;
}

export function change(store: Store, input: Record<string, unknown>, now: Date): ConnectionResult {
  const result = changeConnection(store, input, now);
  if (result.ok) afterChange(store, now);
  return result;
}

export function remove(store: Store, input: Record<string, unknown>, now: Date): ConnectionResult {
  const result = removeConnection(store, input);
  if (result.ok) afterChange(store, now);
  return result;
}

/**
 * Chooses which products of one connection the app takes. The ones turned off are removed from what was saved (accounts with their
 * purchases and bills, positions, contracts) and left out of the next reads; turning one back on brings it with the next read.
 * The numbers are rebuilt at once, so the screens do not wait for a read.
 */
export function setProducts(store: Store, input: Record<string, unknown>, now: Date): ConnectionResult {
  const sourceId = input.sourceId === 'pluggy' || input.sourceId === 'auvp' ? input.sourceId : null;
  const itemId = typeof input.itemId === 'string' ? input.itemId.trim().toLowerCase() : '';
  const use = Array.isArray(input.use) ? input.use : null;
  if (!sourceId || itemId === '' || itemId.length > 80 || !use || !use.every((p) => (PRODUCTS as readonly unknown[]).includes(p))) return { ok: false, status: 400, error: 'sourceId, itemId and use (a list of products) are required' };
  const all = parseExclusions(store.getSetting(PRODUCTS_KEY));
  const key = productsKeyOf(sourceId, itemId);
  const before = all.get(key) ?? new Set<Product>();
  const after = new Set(PRODUCTS.filter((p) => !use.includes(p)));
  if (after.size === 0) all.delete(key);
  else all.set(key, after);
  store.setSetting(PRODUCTS_KEY, JSON.stringify(Object.fromEntries([...all].map(([k, v]) => [k, [...v]]))), now.toISOString());
  const added = [...after].filter((p) => !before.has(p));
  if (added.length > 0) {
    store.purgeSourceItemProducts(sourceId, itemId, added);
    runReconciliation(store);
  }
  return { ok: true };
}
