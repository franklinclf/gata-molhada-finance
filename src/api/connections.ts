import { pruneAlerts } from '../http/pluggy-hook.ts';
import type { Store } from '../store/store.ts';
import { AUVP_ITEMS_KEY } from '../core/sources.ts';
import { addConnection, changeConnection, removeConnection, type ConnectionResult } from '../sync/connections.ts';

export interface ConnectionsView {
  connections: Array<{
    sourceId: 'pluggy' | 'auvp';
    itemId: string;
    label: string;
    enabled: boolean;
    /** AUVP only: whether AUVP still lists the item at its last read. Null when it never read or the item is Pluggy's. */
    listed: boolean | null;
  }>;
  /** Items AUVP lists that have no saved connection, so their name is a guess. */
  unnamed: Array<{ itemId: string; guess: string | null }>;
}

function auvpItems(store: Store): Array<{ itemId: string; label: string | null; origin: string }> | null {
  const raw = store.getSetting(AUVP_ITEMS_KEY);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((i): i is { itemId: string; label: string | null; origin: string } => typeof i === 'object' && i !== null && typeof (i as { itemId?: unknown }).itemId === 'string') : null;
  } catch {
    return null;
  }
}

export function connectionsView(store: Store): ConnectionsView {
  const seen = auvpItems(store);
  const listed = seen && seen.length > 0 ? new Set(seen.map((i) => i.itemId)) : null;
  const rows = store.listConnections();
  return {
    connections: rows.map((c) => ({ sourceId: c.sourceId, itemId: c.itemId, label: c.label, enabled: c.enabled, listed: c.sourceId === 'auvp' && listed ? listed.has(c.itemId) : null })),
    unnamed: (seen ?? []).filter((i) => !rows.some((c) => c.sourceId === 'auvp' && c.itemId === i.itemId)).map((i) => ({ itemId: i.itemId, guess: i.label })),
  };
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
