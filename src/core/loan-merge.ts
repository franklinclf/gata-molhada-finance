import { institutionKey } from './names.ts';
import { positionId, SOURCE_PRIORITY } from './position-merge.ts';

/** What the merge needs to know about a credit contract, whatever source reported it. */
export interface MergeableContract {
  sourceId: string;
  externalId: string;
  institution: string;
  kind: string;
  type: string | null;
  contractAmount: number | null;
  contractDate: string | null;
  referenceDate: string | null;
}

/** Two sources can report the same contract (Meu Pluggy and AUVP both read the owner's bank). One account has one overdraft, so those match by institution and kind alone. */
function identityOf(c: MergeableContract): string {
  const overdraft = c.type === 'CHEQUE_ESPECIAL' || c.kind === 'UNARRANGED_ACCOUNT_OVERDRAFT';
  const base = `${institutionKey(c.institution)}|${c.kind}|${c.type ?? ''}`;
  return overdraft ? base : `${base}|${c.contractDate ?? ''}|${c.contractAmount ?? ''}`;
}

/**
 * Folds the contracts that are the same loan seen through more than one source (or connection) into one. The one with the freshest
 * `referenceDate` wins, then the source that comes first in the priority; what it leaves unsaid (the first due day the app uses to link
 * the loan the owner registered, for example) is filled in from the others. Contracts of one source are never folded into each other.
 */
export function mergeContracts<T extends MergeableContract>(all: T[], priority: string[] = SOURCE_PRIORITY): T[] {
  const rank = (sourceId: string): number => {
    const at = priority.indexOf(sourceId);
    return at === -1 ? priority.length : at;
  };
  const groups = new Map<string, T[]>();
  for (const c of all) groups.set(identityOf(c), [...(groups.get(identityOf(c)) ?? []), c]);
  const winners = new Map<string, T>();
  for (const group of groups.values()) {
    const sources = new Set(group.map((c) => c.sourceId));
    if (sources.size < 2) {
      for (const c of group) winners.set(positionId(c), c);
      continue;
    }
    const ordered = [...group].sort((a, b) => (b.referenceDate ?? '').localeCompare(a.referenceDate ?? '') || rank(a.sourceId) - rank(b.sourceId) || a.externalId.localeCompare(b.externalId));
    const best = ordered[0]!;
    const merged: T = { ...best };
    for (const other of ordered.slice(1)) {
      if (other.sourceId === best.sourceId) {
        // A second contract of the winner's own source stays a contract of its own.
        winners.set(positionId(other), other);
        continue;
      }
      for (const key of Object.keys(other) as Array<keyof T>) if (merged[key] === null || merged[key] === undefined) merged[key] = other[key];
    }
    winners.set(positionId(best), merged);
  }
  return all.flatMap((c) => (winners.has(positionId(c)) ? [winners.get(positionId(c))!] : []));
}
