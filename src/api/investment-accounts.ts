import { dayNumber } from '../core/dates.ts';
import { localDay } from '../core/time.ts';

const WINDOW_DAYS = 3;

/**
 * An account the owner marked as an investment account (a broker's cash account) is where money waits to be invested. A move
 * between it and another account of the owner is money put into or taken out of investments, not a move between two accounts
 * that hold the same kind of money. Returns the ids of those moves: the ones on the investment account, and the matching one on the
 * other account (same amount with the opposite sign, within a few days, each used once).
 */
export function investmentMoves(rows: Array<{ id: string; accountId: string; amount: number; occurredAt: string; role: string | null; excluded: boolean }>, investmentIds: Set<string>): Set<string> {
  const moves = new Set<string>();
  if (investmentIds.size === 0) return moves;
  const own = rows.filter((t) => !t.excluded && t.role === 'own_transfer');
  const here = own.filter((t) => investmentIds.has(t.accountId)).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const free = own.filter((t) => !investmentIds.has(t.accountId));
  const used = new Set<string>();
  for (const t of here) {
    moves.add(t.id);
    const day = dayNumber(localDay(t.occurredAt));
    let best: { id: string; ms: number } | null = null;
    for (const other of free) {
      if (used.has(other.id) || other.amount !== -t.amount) continue;
      if (Math.abs(dayNumber(localDay(other.occurredAt)) - day) > WINDOW_DAYS) continue;
      // The closest in time wins, so two moves of the same amount on one day (a Pix from another bank and a transfer between the owner's own accounts) pair with the right one.
      const ms = Math.abs(Date.parse(other.occurredAt) - Date.parse(t.occurredAt));
      if (best === null || ms < best.ms) best = { id: other.id, ms };
    }
    if (best) {
      used.add(best.id);
      moves.add(best.id);
    }
  }
  return moves;
}
