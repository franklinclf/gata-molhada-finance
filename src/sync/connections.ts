import type { AdapterEnv } from './config.ts';
import { parseAuvpLabels } from '../adapters/auvp/labels.ts';
import { parsePluggyItems } from './config.ts';
import type { ConnectionRow, ConnectionSource, Store } from '../store/store.ts';

/** Set once the connections of the environment (PLUGGY_ITEMS, AUVP_LABELS) were copied into the database. After that the database is the only source. */
export const CONNECTIONS_SEEDED_KEY = 'connections_seeded';
/** A personal app has a handful of connections; the limit only stops a runaway client. */
export const MAX_CONNECTIONS = 40;
const MAX_LABEL = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ConnectionResult = { ok: true } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): ConnectionResult => ({ ok: false, status, error });

export interface SeedReport {
  pluggy: number;
  auvp: number;
  /** What could not be read from the environment. The rest was still imported. */
  problems: string[];
}

/**
 * Copies the connections of the environment into the database, once. A value that cannot be read is reported and skipped,
 * so a typo in the old variables cannot stop the app from starting. Returns null when the copy was already made.
 */
export function seedConnections(store: Store, env: Record<string, string | undefined>, now: Date): SeedReport | null {
  if (store.getSetting(CONNECTIONS_SEEDED_KEY) !== null) return null;
  const report: SeedReport = { pluggy: 0, auvp: 0, problems: [] };
  const at = now.toISOString();
  const pluggy = env.PLUGGY_ITEMS?.trim();
  if (pluggy) {
    try {
      for (const item of parsePluggyItems(pluggy)) {
        store.upsertConnection({ sourceId: 'pluggy', itemId: item.itemId.toLowerCase(), label: item.label, enabled: true }, at);
        report.pluggy++;
      }
    } catch (error) {
      report.problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  const auvp = env.AUVP_LABELS?.trim();
  if (auvp) {
    try {
      for (const [itemId, label] of Object.entries(parseAuvpLabels(auvp))) {
        store.upsertConnection({ sourceId: 'auvp', itemId: itemId.toLowerCase(), label, enabled: true }, at);
        report.auvp++;
      }
    } catch (error) {
      report.problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  store.setSetting(CONNECTIONS_SEEDED_KEY, at, at);
  return report;
}

/**
 * The adapters keep this object and read `items` and `labels` at each use, so a connection added or renamed on the screen
 * is read from the next sync on, with no restart. Only the Pluggy items that are switched on are read.
 */
export function liveAdapterEnv(base: AdapterEnv, store: Store): AdapterEnv {
  const out: AdapterEnv = {};
  if (base.pluggy) {
    out.pluggy = {
      clientId: base.pluggy.clientId,
      clientSecret: base.pluggy.clientSecret,
      get items() {
        return store.listConnections().filter((c) => c.sourceId === 'pluggy' && c.enabled).map((c) => ({ label: c.label, itemId: c.itemId }));
      },
    };
  }
  if (base.auvp) {
    out.auvp = {
      apiKey: base.auvp.apiKey,
      baseUrl: base.auvp.baseUrl,
      get labels() {
        return Object.fromEntries(store.listConnections().filter((c) => c.sourceId === 'auvp').map((c) => [c.itemId, c.label]));
      },
    };
  }
  return out;
}

/** The Pluggy items that are switched on, by id, for the webhook and for dropping alerts of items nobody reads. */
export function pluggyLabelsOf(store: Store): Map<string, string> {
  return new Map(store.listConnections().filter((c) => c.sourceId === 'pluggy' && c.enabled).map((c) => [c.itemId, c.label]));
}

export function cleanLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const label = value.trim().replace(/\s+/g, ' ');
  // eslint-disable-next-line no-control-regex
  return label === '' || label.length > MAX_LABEL || /[\u0000-\u001f]/.test(label) ? null : label;
}

export function cleanItemId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value.trim()) ? value.trim().toLowerCase() : null;
}

const sourceOf = (value: unknown): ConnectionSource | null => (value === 'pluggy' || value === 'auvp' ? value : null);

/** Adds a connection. The same item twice is an error, so a typo does not silently rename another one. */
export function addConnection(store: Store, input: { sourceId?: unknown; itemId?: unknown; label?: unknown }, now: Date): ConnectionResult {
  const sourceId = sourceOf(input.sourceId);
  if (!sourceId) return fail(400, 'sourceId must be pluggy or auvp');
  const itemId = cleanItemId(input.itemId);
  if (!itemId) return fail(400, 'itemId must be an item id (a UUID)');
  const label = cleanLabel(input.label);
  if (!label) return fail(400, `label is required, up to ${MAX_LABEL} characters`);
  const all = store.listConnections();
  if (all.some((c) => c.sourceId === sourceId && c.itemId === itemId)) return fail(409, 'this connection already exists');
  if (all.length >= MAX_CONNECTIONS) return fail(409, `at most ${MAX_CONNECTIONS} connections`);
  store.upsertConnection({ sourceId, itemId, label, enabled: true }, now.toISOString());
  return { ok: true };
}

/** Changes the label, the switch, or both, of an existing connection. */
export function changeConnection(store: Store, input: { sourceId?: unknown; itemId?: unknown; label?: unknown; enabled?: unknown }, now: Date): ConnectionResult {
  const sourceId = sourceOf(input.sourceId);
  const itemId = cleanItemId(input.itemId);
  if (!sourceId || !itemId) return fail(400, 'sourceId and itemId are required');
  const current = store.listConnections().find((c) => c.sourceId === sourceId && c.itemId === itemId);
  if (!current) return fail(404, 'not_found');
  let label = current.label;
  if (input.label !== undefined) {
    const cleaned = cleanLabel(input.label);
    if (!cleaned) return fail(400, `label is required, up to ${MAX_LABEL} characters`);
    label = cleaned;
  }
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') return fail(400, 'enabled must be true or false');
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : current.enabled;
  store.upsertConnection({ sourceId, itemId, label, enabled }, now.toISOString());
  return { ok: true };
}

export function removeConnection(store: Store, input: { sourceId?: unknown; itemId?: unknown }): ConnectionResult {
  const sourceId = sourceOf(input.sourceId);
  const itemId = cleanItemId(input.itemId);
  if (!sourceId || !itemId) return fail(400, 'sourceId and itemId are required');
  return store.deleteConnection(sourceId, itemId) ? { ok: true } : fail(404, 'not_found');
}

export type { ConnectionRow };
