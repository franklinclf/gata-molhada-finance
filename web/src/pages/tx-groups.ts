/**
 * Rows of the transaction list that read as one: a sale and its taxes, the two sides of a move between the owner's
 * accounts, and (as an option) the rows of one category on one day. Only the list changes: every total still comes from the
 * transactions themselves.
 */
import { assetTitle } from '../../../src/core/title.ts';
import { isInvestmentCost, isSweep } from '../../../src/api/roles.ts';
import { localDay } from '../../../src/core/time.ts';

export interface FoldRow {
  id: string;
  accountId: string;
  amount: number;
  occurredAt: string;
  description: string;
  role: string | null;
  category: string | null;
  state: string;
  estimated?: true | undefined;
}

interface Base<T> {
  id: string;
  /** The row that gives the entry its place and day. */
  lead: T;
  /** Every transaction the entry stands for. */
  rows: T[];
  /** A fee or tax the owner chose to hide: not drawn, still part of its day. */
  hidden?: true;
}

export type Entry<T> =
  | (Base<T> & { kind: 'row'; row: T })
  | (Base<T> & { kind: 'asset'; main: T; taxes: number; net: number })
  | (Base<T> & { kind: 'pair'; out: T; in: T })
  | (Base<T> & { kind: 'category'; category: string | null; items: Array<Entry<T>> });

/** A fee or a tax of investing (exchange fees, IR, IOF). */
export const isFeeRow = (t: { description: string }): boolean => isInvestmentCost(t.description);

const counts = (t: FoldRow): boolean => t.state !== 'ignored' && t.state !== 'stale_pending' && !t.estimated;
const MOVES = new Set(['own_transfer', 'investment']);
/** "VENDA - CDB ..." and "IRRF - CDB ..." of one paper share what comes after the first word. */
const ASSET_PARTS = /^\s*(\S+)\s+-\s+(.+)$/;
const nextDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

function assetParts(t: FoldRow): { key: string; tax: boolean } | null {
  const found = ASSET_PARTS.exec(t.description);
  if (!found || assetTitle(t.description) === null) return null;
  return { key: `${t.accountId}|${localDay(t.occurredAt)}|${found[2]!.toLowerCase()}`, tax: /^(irrf|iof)$/i.test(found[1]!) };
}

/** Each asset line with the taxes of the same paper and day, and with the balance the bank parked that is exactly what was left of it. */
function assetEntries<T extends FoldRow>(rows: readonly T[], claimed: Set<string>): Array<Entry<T>> {
  const groups = new Map<string, { mains: T[]; taxes: T[] }>();
  for (const t of rows) {
    const parts = counts(t) ? assetParts(t) : null;
    if (!parts) continue;
    const group = groups.get(parts.key) ?? { mains: [], taxes: [] };
    (parts.tax ? group.taxes : group.mains).push(t);
    groups.set(parts.key, group);
  }
  const out: Array<Entry<T>> = [];
  for (const { mains, taxes } of groups.values()) {
    // With two lines of one paper on one day, the taxes go under the larger one.
    const main = [...mains].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0];
    if (!main) continue;
    const tax = taxes.reduce((sum, t) => sum + t.amount, 0);
    const net = main.amount + tax;
    const day = localDay(main.occurredAt);
    const sweep = rows.find((t) => counts(t) && !claimed.has(t.id) && t.accountId === main.accountId && isSweep(t.description) && t.amount === -net && (localDay(t.occurredAt) === day || localDay(t.occurredAt) === nextDay(day)));
    const all = [main, ...taxes, ...(sweep ? [sweep] : [])];
    if (all.length === 1) continue;
    for (const t of all) claimed.add(t.id);
    out.push({ kind: 'asset', id: `asset:${main.id}`, lead: main, rows: all, main, taxes: tax, net });
  }
  return out;
}

/** +X and −X on two accounts of the owner on one day are one move; the closest in time pair first. */
function pairEntries<T extends FoldRow>(rows: readonly T[], claimed: Set<string>): Array<Entry<T>> {
  const moves = rows.filter((t) => counts(t) && !claimed.has(t.id) && t.role !== null && MOVES.has(t.role) && !isSweep(t.description) && !isFeeRow(t) && assetTitle(t.description) === null);
  const found: Array<{ out: T; in: T; ms: number }> = [];
  for (const out of moves.filter((t) => t.amount < 0)) {
    for (const into of moves) {
      if (into.amount === -out.amount && into.accountId !== out.accountId && localDay(into.occurredAt) === localDay(out.occurredAt)) found.push({ out, in: into, ms: Math.abs(Date.parse(into.occurredAt) - Date.parse(out.occurredAt)) });
    }
  }
  found.sort((a, b) => a.ms - b.ms || a.out.id.localeCompare(b.out.id) || a.in.id.localeCompare(b.in.id));
  const entries: Array<Entry<T>> = [];
  for (const pair of found) {
    if (claimed.has(pair.out.id) || claimed.has(pair.in.id)) continue;
    claimed.add(pair.out.id);
    claimed.add(pair.in.id);
    entries.push({ kind: 'pair', id: `pair:${pair.out.id}`, lead: pair.out, rows: [pair.out, pair.in], out: pair.out, in: pair.in });
  }
  return entries;
}

/** The entries of the list, in the order of the rows; each one takes the place of its first row. */
export function foldRows<T extends FoldRow>(rows: readonly T[], options: { hideFees: boolean; byCategory: boolean }): Array<Entry<T>> {
  const claimed = new Set<string>();
  const folded = [...assetEntries(rows, claimed), ...pairEntries(rows, claimed)];
  const entryOf = new Map<string, Entry<T>>();
  for (const entry of folded) for (const t of entry.rows) entryOf.set(t.id, entry);
  const placed = new Set<string>();
  const entries: Array<Entry<T>> = [];
  for (const row of rows) {
    const entry: Entry<T> = entryOf.get(row.id) ?? { kind: 'row', id: row.id, lead: row, rows: [row], row, ...(options.hideFees && isFeeRow(row) ? { hidden: true as const } : {}) };
    // A sweep can be newer than the sale it belongs to; the entry sits where its main line is.
    if (entry.kind === 'asset' && row.id !== entry.main.id) continue;
    if (placed.has(entry.id)) continue;
    placed.add(entry.id);
    entries.push(entry);
  }
  if (!options.byCategory) return entries;

  const keyOf = (e: Entry<T>): string => `${localDay(e.lead.occurredAt)}|${e.lead.category ?? ''}`;
  const groups = new Map<string, Array<Entry<T>>>();
  for (const e of entries) if (!e.hidden) groups.set(keyOf(e), [...(groups.get(keyOf(e)) ?? []), e]);
  return entries.flatMap((e): Array<Entry<T>> => {
    const items = e.hidden ? undefined : groups.get(keyOf(e));
    if (!items || items.length < 2) return [e];
    if (items[0] !== e) return [];
    return [{ kind: 'category', id: `category:${keyOf(e)}`, lead: e.lead, rows: items.flatMap((i) => i.rows), category: e.lead.category, items }];
  });
}
