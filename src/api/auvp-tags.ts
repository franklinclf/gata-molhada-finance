import type { AuvpTag, AuvpTagging } from '../adapters/auvp/adapter.ts';
import { UNKNOWN_TAG_ID } from '../adapters/auvp/normalize.ts';
import { SourceHttpError } from '../core/http.ts';
import { normalizeName } from '../core/names.ts';
import { AUVP_SOURCE } from '../core/sources.ts';
import { DATA_START, localDay } from '../core/time.ts';
import type { SyncResult } from '../sync/sync.ts';
import type { Store } from '../store/store.ts';
import { evidenceRole, type Role } from './roles.ts';
import { effectiveTransactions, ROLE_CATEGORY } from './scope.ts';

/** Setting: '1' when the tags are written after every read of AUVP. Off until the owner turns it on. */
export const AUTO_KEY = 'auvp_tags:auto';
/** Setting: JSON object, record fingerprint to the tag name this app put on it. It tells the app's own tags from the owner's. */
export const APPLIED_KEY = 'auvp_tags:applied';
/** Setting: JSON of the last run (time, what it did, what is left, the error). */
export const LAST_RUN_KEY = 'auvp_tags:last_run';

/** Writes (one request each) a run may send. The rest waits for the next run. */
export const WRITE_CAP = 200;
/** Remembered tags kept. The oldest go first, and their records are old enough that AUVP no longer lists them. */
const MEMORY_CAP = 5000;
const BACK_DAYS = 90;
const AHEAD_DAYS = 400;
const DAY_MS = 86_400_000;
const WRITE_DELAY_MS = 150;
/** After this many failed records in a row the run stops, because something is wrong that the next record will not fix. */
const MAX_FAILURES_IN_A_ROW = 5;
const SAMPLE_SIZE = 20;

/** Fixed colors, so a tag always gets the same one and the owner can tell ours apart by name only. */
const PALETTE = ['#E57373', '#F06292', '#BA68C8', '#9575CD', '#7986CB', '#64B5F6', '#4FC3F7', '#4DD0E1', '#4DB6AC', '#81C784', '#AED581', '#DCE775', '#FFD54F', '#FFB74D', '#FF8A65', '#A1887F'];

export function colorFor(name: string): string {
  let hash = 0;
  for (const ch of normalizeName(name)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length]!;
}

export type SkipReason = 'not_in_app' | 'excluded' | 'no_category' | 'owner_tag' | 'already';

export interface TagChange {
  description: string;
  day: string;
  /** Cents, negative for money out. */
  amount: number;
  /** The tag the app put before, when it is being replaced. */
  from: string | null;
  to: string;
}

interface PlannedItem {
  auvpId: number;
  fingerprint: string;
  /** Tag ids to take off first (the app's own earlier tag). */
  removeIds: number[];
  to: string;
  change: TagChange;
}

/** What the owner sees before anything is written. */
export interface TagPlanSummary {
  window: { from: string; to: string };
  perTag: Array<{ name: string; count: number }>;
  toCreate: string[];
  tag: number;
  retag: number;
  skipped: Record<SkipReason, number>;
  sample: TagChange[];
}

export interface AuvpTagPlan extends TagPlanSummary {
  items: PlannedItem[];
  tags: AuvpTag[];
}

export interface ApplyResult {
  at: string;
  trigger: 'manual' | 'auto';
  created: string[];
  tagged: number;
  retagged: number;
  failed: Array<{ description: string; day: string; message: string }>;
  failedCount: number;
  /** Records still to do, for the next run. */
  left: number;
  leftReason: 'rate_limit' | 'cap' | 'failures' | null;
  /** The reason the run could not do its work at all (a failed list, a tag that could not be created). */
  error: string | null;
}

export interface ApplyOptions {
  cap?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  trigger?: 'manual' | 'auto';
}

const tagKey = (name: string): string => normalizeName(name);

function describe(error: unknown): string {
  if (error instanceof SourceHttpError) return `HTTP ${error.status}`;
  return error instanceof Error ? error.message : String(error);
}

const isRateLimit = (error: unknown): boolean => error instanceof SourceHttpError && error.status === 429;

function readMemory(store: Store): Map<string, string> {
  try {
    const parsed = JSON.parse(store.getSetting(APPLIED_KEY) ?? '{}') as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return new Map();
    return new Map(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return new Map();
  }
}

function saveMemory(store: Store, memory: Map<string, string>, now: Date): void {
  const entries = [...memory];
  const kept = entries.slice(Math.max(0, entries.length - MEMORY_CAP));
  store.setSetting(APPLIED_KEY, JSON.stringify(Object.fromEntries(kept)), now.toISOString());
}

/** The tag name the app would use for a transaction, or why it uses none. */
function wanted(t: { excluded: boolean; role: Role | null; category: string | null; sourceLabels: string[]; description: string }, internal: boolean): { name: string } | { skip: SkipReason } {
  if (t.excluded) return { skip: 'excluded' };
  // The screen calls money sent to an investment account "Investimentos". AUVP already sets these records apart as moves between own
  // accounts, and the purchase made there is tagged on its own, so the tag says it is a transfer.
  if (internal && t.role === 'investment' && evidenceRole(t.sourceLabels, t.description) === 'own_transfer') return { name: ROLE_CATEGORY.own_transfer };
  // A card payment, a move between own accounts, an investment or a loan payment is not spending, but it is still a record the owner
  // looks at in AUVP: it gets the name of its role, so no record is left without a tag.
  if (t.role !== null) return { name: t.category ?? ROLE_CATEGORY[t.role] };
  const name = t.category?.trim() ?? '';
  return name === '' ? { skip: 'no_category' } : { name };
}

/**
 * Reads AUVP now and works out which tags the app would write. Nothing is written. The AUVP ids in the plan are only good
 * for the apply that follows at once, so a plan is never kept for later.
 */
export async function planAuvpTags(store: Store, adapter: AuvpTagging, now: Date): Promise<AuvpTagPlan> {
  const from = [DATA_START, localDay(new Date(now.getTime() - BACK_DAYS * DAY_MS).toISOString())].sort().at(-1)!;
  const to = localDay(new Date(now.getTime() + AHEAD_DAYS * DAY_MS).toISOString());
  const tags = await adapter.listTags();
  const records = await adapter.listTaggable(from, to);

  const canonicalOf = new Map(store.listAllTransactionLinks().filter((l) => l.sourceId === AUVP_SOURCE).map((l) => [l.externalId, l.transactionId]));
  const byId = new Map(effectiveTransactions(store, { includeExcluded: true }).map((t) => [t.id, t]));
  const tagById = new Map(tags.map((t) => [t.id, t]));
  const tagByName = new Map(tags.map((t) => [tagKey(t.name), t]));
  const memory = readMemory(store);

  const skipped: Record<SkipReason, number> = { not_in_app: 0, excluded: 0, no_category: 0, owner_tag: 0, already: 0 };
  const items: PlannedItem[] = [];
  for (const record of records) {
    const t = byId.get(canonicalOf.get(record.externalId) ?? '');
    if (!t) {
      skipped.not_in_app++;
      continue;
    }
    const decision = wanted(t, record.internal === true);
    if ('skip' in decision) {
      skipped[decision.skip]++;
      continue;
    }
    const change = (fromName: string | null): TagChange => ({ description: t.title, day: localDay(t.occurredAt), amount: t.amount, from: fromName, to: decision.name });
    const remembered = memory.get(record.externalId);
    // No tag on a record the app had tagged means the owner took it off.
    if (record.tagIds.length === 0 && remembered === undefined) {
      items.push({ auvpId: record.auvpId, fingerprint: record.externalId, removeIds: [], to: decision.name, change: change(null) });
      continue;
    }
    // Only tags the app put there, under the name it remembers, can be changed. Anything else on the record is the owner's work.
    const ours = remembered !== undefined && record.tagIds.length > 0 && record.tagIds.every((id) => id !== UNKNOWN_TAG_ID && tagById.has(id) && tagKey(tagById.get(id)!.name) === tagKey(remembered));
    if (!ours) skipped.owner_tag++;
    else if (tagKey(remembered) === tagKey(decision.name)) skipped.already++;
    else items.push({ auvpId: record.auvpId, fingerprint: record.externalId, removeIds: record.tagIds, to: decision.name, change: change(remembered) });
  }

  const counts = new Map<string, { name: string; count: number }>();
  for (const item of items) {
    const entry = counts.get(tagKey(item.to)) ?? { name: item.to, count: 0 };
    entry.count++;
    counts.set(tagKey(item.to), entry);
  }
  const perTag = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));
  const sorted = [...items].sort((a, b) => b.change.day.localeCompare(a.change.day) || a.change.description.localeCompare(b.change.description, 'pt-BR'));
  return {
    window: { from, to },
    perTag,
    toCreate: perTag.filter((p) => !tagByName.has(tagKey(p.name))).map((p) => p.name),
    tag: items.filter((i) => i.removeIds.length === 0).length,
    retag: items.filter((i) => i.removeIds.length > 0).length,
    skipped,
    sample: sorted.slice(0, SAMPLE_SIZE).map((i) => i.change),
    items,
    tags,
  };
}

/** The plan without the AUVP ids, safe to send to the browser. */
export function summaryOf(plan: AuvpTagPlan): TagPlanSummary {
  const { window, perTag, toCreate, tag, retag, skipped, sample } = plan;
  return { window, perTag, toCreate, tag, retag, skipped, sample };
}

/**
 * Writes a plan: creates the missing tags, then tags the records one request at a time. Stops at the first 429 and at the cap,
 * and says how many records are left. A record is remembered only after its write went through, so a failed one is tried again.
 */
export async function applyAuvpTags(store: Store, adapter: AuvpTagging, plan: AuvpTagPlan, now: Date, options: ApplyOptions = {}): Promise<ApplyResult> {
  const cap = options.cap ?? WRITE_CAP;
  const delayMs = options.delayMs ?? WRITE_DELAY_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const result: ApplyResult = { at: now.toISOString(), trigger: options.trigger ?? 'manual', created: [], tagged: 0, retagged: 0, failed: [], failedCount: 0, left: plan.items.length, leftReason: null, error: null };
  const byName = new Map(plan.tags.map((t) => [tagKey(t.name), t]));

  for (const name of plan.toCreate) {
    try {
      const tag = await adapter.createTag({ name, color: colorFor(name) });
      byName.set(tagKey(name), tag);
      result.created.push(name);
      await sleep(delayMs);
    } catch (error) {
      if (isRateLimit(error)) result.leftReason = 'rate_limit';
      else result.error = `não foi possível criar a tag "${name}" no AUVP (${describe(error)}), então nada foi aplicado`;
      return result;
    }
  }

  const memory = readMemory(store);
  let writes = 0;
  let failuresInARow = 0;
  let done = 0;
  try {
    for (const item of plan.items) {
      const needed = item.removeIds.length > 0 ? 2 : 1;
      if (writes + needed > cap) {
        result.leftReason = 'cap';
        break;
      }
      const tag = byName.get(tagKey(item.to));
      try {
        // The old tag goes first: if the new one then fails, the record is untagged (the next run tags it) instead of holding both.
        if (item.removeIds.length > 0) {
          writes++;
          await adapter.removeTags(item.auvpId, item.removeIds);
          // Forgotten as soon as it is off, so a failure below leaves a record the next run tags, not one that looks cleared by the owner.
          memory.delete(item.fingerprint);
          await sleep(delayMs);
        }
        if (!tag) throw new Error('a tag não foi encontrada no AUVP');
        writes++;
        await adapter.assignTags(item.auvpId, [tag.id]);
        memory.delete(item.fingerprint);
        memory.set(item.fingerprint, tag.name);
        if (item.removeIds.length > 0) result.retagged++;
        else result.tagged++;
        done++;
        failuresInARow = 0;
        await sleep(delayMs);
      } catch (error) {
        if (isRateLimit(error)) {
          result.leftReason = 'rate_limit';
          break;
        }
        done++;
        result.failedCount++;
        if (result.failed.length < SAMPLE_SIZE) result.failed.push({ description: item.change.description, day: item.change.day, message: describe(error) });
        if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) {
          result.leftReason = 'failures';
          break;
        }
      }
    }
  } finally {
    saveMemory(store, memory, now);
  }
  // A record that failed for another reason is not "left": the plan will find it again. Only records not tried count.
  result.left = plan.items.length - done;
  if (result.left === 0) result.leftReason = null;
  return result;
}

const busy = new WeakSet<Store>();

/** Plan and apply in one go, with the lock and the saved result. Never throws: a failure is the `error` of the result. */
export async function runAuvpTags(store: Store, adapter: AuvpTagging, now: Date, options: ApplyOptions = {}): Promise<{ busy: true } | { busy: false; plan: TagPlanSummary | null; result: ApplyResult }> {
  if (busy.has(store)) return { busy: true };
  busy.add(store);
  try {
    let result: ApplyResult;
    let plan: AuvpTagPlan | null = null;
    try {
      plan = await planAuvpTags(store, adapter, now);
      result = await applyAuvpTags(store, adapter, plan, now, options);
    } catch (error) {
      result = { at: now.toISOString(), trigger: options.trigger ?? 'manual', created: [], tagged: 0, retagged: 0, failed: [], failedCount: 0, left: 0, leftReason: isRateLimit(error) ? 'rate_limit' : null, error: isRateLimit(error) ? 'o AUVP pediu para esperar (HTTP 429), tente de novo mais tarde' : `não foi possível ler o AUVP (${describe(error)})` };
    }
    try {
      store.setSetting(LAST_RUN_KEY, JSON.stringify(result), now.toISOString());
    } catch {
      // The result is only a note for the owner.
    }
    return { busy: false, plan: plan ? summaryOf(plan) : null, result };
  } finally {
    busy.delete(store);
  }
}

export interface AuvpTagsState {
  auto: boolean;
  /** Records the app remembers having tagged. */
  remembered: number;
  lastRun: ApplyResult | null;
}

export function auvpTagsState(store: Store): AuvpTagsState {
  let lastRun: ApplyResult | null = null;
  try {
    const raw = store.getSetting(LAST_RUN_KEY);
    lastRun = raw === null ? null : (JSON.parse(raw) as ApplyResult);
  } catch {
    lastRun = null;
  }
  return { auto: store.getSetting(AUTO_KEY) === '1', remembered: readMemory(store).size, lastRun };
}

export function setAuvpTagsAuto(store: Store, enabled: boolean, now: Date): void {
  store.setSetting(AUTO_KEY, enabled ? '1' : '0', now.toISOString());
}

/**
 * Runs after a sync of any source. Does something only for AUVP, only when the owner turned it on and only when the read
 * went through: a failed read says nothing about what AUVP holds. Never throws, so it cannot stop the sync loop.
 */
export async function autoApplyAfterSync(store: Store, adapter: AuvpTagging, sourceId: string, sync: Pick<SyncResult, 'errors' | 'failedAccounts'>, now: Date, options: ApplyOptions = {}): Promise<void> {
  try {
    if (sourceId !== AUVP_SOURCE || store.getSetting(AUTO_KEY) !== '1') return;
    if (sync.errors.length > 0 || sync.failedAccounts.length > 0) return;
    await runAuvpTags(store, adapter, now, { ...options, trigger: 'auto' });
  } catch (error) {
    console.warn(`auvp tags: automatic run failed (${describe(error)})`);
  }
}
