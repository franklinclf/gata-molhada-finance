import { pruneAlerts } from '../http/pluggy-hook.ts';
import type { Store } from '../store/store.ts';
import { AUVP_ITEMS_KEY } from '../core/sources.ts';
import { institutionKey } from '../core/names.ts';
import { mergePositions, positionId, SOURCE_PRIORITY } from '../core/position-merge.ts';
import { addConnection, changeConnection, removeConnection, type ConnectionResult } from '../sync/connections.ts';

export interface ConnectionsView {
  connections: Array<{
    sourceId: 'pluggy' | 'auvp';
    itemId: string;
    label: string;
    enabled: boolean;
    /** AUVP only: whether AUVP still lists the item at its last read. Null when it never read or the item is Pluggy's. */
    listed: boolean | null;
    /** The name without bank-word variants, so "BTG" and "BTGPactual" fall in the same institution. */
    institutionKey: string;
    /** What the last reads of this connection brought. */
    reads: { accounts: number; positions: number; loans: number };
    /** Of its open positions, how many the Investimentos screen shows and how many it left out because another connection of the same account has them. */
    positions: { shown: number; repeated: number };
    /** The latest time the app saw a record of this connection. Null when it has none. */
    lastReadAt: string | null;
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

interface Tally { accounts: number; positions: number; loans: number; shown: number; repeated: number; lastReadAt: string | null }

/** What each connection (source and item) holds in the app, so the owner can tell which ones are alive and which repeat another. */
function tallies(store: Store): Map<string, Tally> {
  const out = new Map<string, Tally>();
  const at = (sourceId: string, itemId: string | null): Tally => {
    const key = `${sourceId}|${itemId ?? ''}`;
    const found = out.get(key) ?? { accounts: 0, positions: 0, loans: 0, shown: 0, repeated: 0, lastReadAt: null };
    out.set(key, found);
    return found;
  };
  const seen = (t: Tally, when: string): void => {
    if (t.lastReadAt === null || when > t.lastReadAt) t.lastReadAt = when;
  };
  for (const sourceId of store.listSourceIds()) {
    for (const a of store.listSourceAccounts(sourceId)) {
      const t = at(sourceId, a.externalItemId);
      t.accounts += 1;
      seen(t, a.lastSeenAt);
    }
  }
  const investments = store.listSourceInvestments();
  const { kept } = mergePositions(investments, SOURCE_PRIORITY);
  const keptIds = new Set(kept.map(positionId));
  for (const p of investments) {
    const t = at(p.sourceId, p.externalItemId);
    seen(t, p.lastSeenAt);
    if (p.balance <= 0) continue;
    t.positions += 1;
    if (keptIds.has(positionId(p))) t.shown += 1;
    else t.repeated += 1;
  }
  for (const l of store.listSourceLoans()) {
    const t = at(l.sourceId, l.externalItemId);
    t.loans += 1;
    seen(t, l.lastSeenAt);
  }
  return out;
}

export function connectionsView(store: Store): ConnectionsView {
  const counted = tallies(store);
  const seen = auvpItems(store);
  const listed = seen && seen.length > 0 ? new Set(seen.map((i) => i.itemId)) : null;
  const rows = store.listConnections();
  return {
    connections: rows.map((c) => {
      const t = counted.get(`${c.sourceId}|${c.itemId}`);
      return {
        sourceId: c.sourceId,
        itemId: c.itemId,
        label: c.label,
        enabled: c.enabled,
        listed: c.sourceId === 'auvp' && listed ? listed.has(c.itemId) : null,
        institutionKey: institutionKey(c.label),
        reads: { accounts: t?.accounts ?? 0, positions: t?.positions ?? 0, loans: t?.loans ?? 0 },
        positions: { shown: t?.shown ?? 0, repeated: t?.repeated ?? 0 },
        lastReadAt: t?.lastReadAt ?? null,
      };
    }),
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
