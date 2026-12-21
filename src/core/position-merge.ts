import { institutionKey, normalizeName } from './names.ts';

/** What the merge needs to know about a position, whatever source reported it. */
export interface MergeablePosition {
  sourceId: string;
  externalId: string;
  externalItemId: string | null;
  institution: string;
  type: string;
  subtype: string | null;
  name: string;
  code: string | null;
  balance: number;
  amountOriginal: number | null;
  tradeCost?: number | null;
  quantity: number | null;
  dueDate: string | null;
  referenceDate: string | null;
  status: string | null;
}

export interface MergeResult<T> {
  /** The positions to show, in the order they came. */
  kept: T[];
  /** For a kept position, the ids (`source:external`) of the twins that were folded into it, so the owner's choices on them carry over. */
  aliases: Map<string, string[]>;
  /** Positions left out: a twin of a kept one, or one the fresher feed shows as gone. */
  dropped: Array<{ id: string; reason: 'twin' | 'gone' }>;
}

/** Which source's figures win when two feeds of one account are equally fresh. The first one wins; a source not listed comes last. */
export const SOURCE_PRIORITY = ['auvp', 'pluggy'];

export const positionId = (p: { sourceId: string; externalId: string }): string => `${p.sourceId}:${p.externalId}`;

const isActive = (p: MergeablePosition): boolean => p.balance > 0 && (p.status === null || p.status === 'ACTIVE');
const feedOf = (p: MergeablePosition): string => `${p.sourceId}:${p.externalItemId ?? ''}`;
const classOf = (p: MergeablePosition): string => `${p.type}:${p.subtype ?? ''}`;

/** Two positions are the same security when their codes agree, or when either has no code and the name and maturity agree. */
export function sameSecurity(a: MergeablePosition, b: MergeablePosition): boolean {
  const [ca, cb] = [a.code?.trim().toUpperCase() ?? '', b.code?.trim().toUpperCase() ?? ''];
  if (ca !== '' && cb !== '') return ca === cb;
  return normalizeName(a.name) === normalizeName(b.name) && (a.dueDate ?? '') === (b.dueDate ?? '');
}

const sameQuantity = (a: number | null, b: number | null): boolean => a !== null && b !== null && Math.abs(a - b) <= Math.max(1e-6, Math.abs(a) * 1e-6);

/**
 * Several sources can report the same account (Meu Pluggy and AUVP both read the owner's BTG), and one source can read it twice through two
 * connections. Adding them up counts the portfolio twice, so positions are compared before they are used:
 *
 * - A *feed* is what one connection of one source reports (source and item). Feeds of the same institution that list the same securities
 *   (at least half of the smaller one's positions) are the same account seen twice. Feeds that share nothing are separate accounts and stay.
 * - Of the positions of one security in a group of twin feeds, the one with the latest `referenceDate` wins, security by security (a feed can be
 *   fresh for treasury bonds and a week behind for shares); on a tie the source that comes first in `priority` wins. The others are dropped.
 * - A position that is in no fresher feed is dropped too when a feed has a fresher position of the same kind and not this one, or lists it as
 *   closed: it was sold since. Anything else stays, since dropping it would lose a holding only the older feed knows about.
 * - A cost the winner lacks (the broker's average price from the purchases) comes from the dropped twin when the quantities are the same.
 */
export function mergePositions<T extends MergeablePosition>(all: T[], priority: string[]): MergeResult<T> {
  const rank = (sourceId: string): number => {
    const at = priority.indexOf(sourceId);
    return at === -1 ? priority.length : at;
  };
  const byInstitution = new Map<string, Map<string, T[]>>();
  for (const p of all) {
    const key = institutionKey(p.institution);
    const feeds = byInstitution.get(key) ?? new Map<string, T[]>();
    feeds.set(feedOf(p), [...(feeds.get(feedOf(p)) ?? []), p]);
    byInstitution.set(key, feeds);
  }

  const drop = new Map<string, 'twin' | 'gone'>();
  const aliases = new Map<string, string[]>();
  const patch = new Map<string, Partial<MergeablePosition>>();

  for (const feeds of byInstitution.values()) {
    if (feeds.size < 2) continue;
    const names = [...feeds.keys()];
    const activeOf = (feed: string): T[] => (feeds.get(feed) ?? []).filter(isActive);
    // Groups of feeds that are the same account: connected by a large enough overlap.
    const parent = new Map(names.map((n) => [n, n]));
    const find = (n: string): string => (parent.get(n) === n ? n : find(parent.get(n)!));
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const [a, b] = [activeOf(names[i]!), activeOf(names[j]!)];
        const smaller = Math.min(a.length, b.length);
        if (smaller === 0) continue;
        const shared = a.filter((p) => b.some((q) => sameSecurity(p, q))).length;
        if (shared >= Math.max(1, Math.ceil(smaller / 2))) parent.set(find(names[i]!), find(names[j]!));
      }
    }
    const groups = new Map<string, string[]>();
    for (const n of names) groups.set(find(n), [...(groups.get(find(n)) ?? []), n]);

    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const all = group.flatMap((f) => feeds.get(f) ?? []);
      const active = all.filter(isActive);
      // The figures of one security come from the position with the latest reference day, wherever it is reported: a feed can be fresh for
      // some kinds (a treasury bond is repriced every day) and a week behind for others (its shares). A tie goes to the source that comes first
      // in `priority`, then to the feed and position with the smaller id, so the choice never flips between reads.
      const order = (x: T, y: T): number => (y.referenceDate ?? '').localeCompare(x.referenceDate ?? '') || rank(x.sourceId) - rank(y.sourceId) || feedOf(x).localeCompare(feedOf(y)) || x.externalId.localeCompare(y.externalId);
      // First, what the fresher feeds no longer list was sold since: a closed twin that is as fresh, or a kind of position the fresher feed reports without it.
      for (const p of active) {
        const closedTwin = all.some((q) => !isActive(q) && feedOf(q) !== feedOf(p) && sameSecurity(p, q) && (q.referenceDate ?? '') >= (p.referenceDate ?? ''));
        const fresherFeed = group.some((f) => f !== feedOf(p) && activeOf(f).some((q) => classOf(q) === classOf(p) && (q.referenceDate ?? '') > (p.referenceDate ?? '')) && !activeOf(f).some((q) => sameSecurity(p, q)));
        if (closedTwin || fresherFeed) drop.set(positionId(p), 'gone');
      }
      // Then, of what is left, the twins.
      const claimed = new Set<string>();
      const left = active.filter((p) => !drop.has(positionId(p)));
      for (const best of [...left].sort(order)) {
        if (claimed.has(positionId(best))) continue;
        claimed.add(positionId(best));
        for (const other of left) {
          if (claimed.has(positionId(other)) || feedOf(other) === feedOf(best) || !sameSecurity(best, other)) continue;
          claimed.add(positionId(other));
          drop.set(positionId(other), 'twin');
          aliases.set(positionId(best), [...(aliases.get(positionId(best)) ?? []), positionId(other)]);
          const lacksCost = (best.amountOriginal ?? 0) <= 0 && (best.tradeCost ?? 0) <= 0;
          const knowsCost = (other.amountOriginal ?? 0) > 0 || (other.tradeCost ?? 0) > 0;
          if (lacksCost && knowsCost && sameQuantity(best.quantity, other.quantity)) patch.set(positionId(best), { amountOriginal: other.amountOriginal, tradeCost: other.tradeCost ?? null });
        }
      }
    }
  }

  const kept: T[] = [];
  for (const p of all) {
    if (drop.has(positionId(p))) continue;
    const extra = patch.get(positionId(p));
    kept.push(extra ? { ...p, ...extra } : p);
  }
  return { kept, aliases, dropped: [...drop].map(([id, reason]) => ({ id, reason })) };
}
