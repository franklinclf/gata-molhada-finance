import { localDay } from '../core/time.ts';
import type { SourceView } from './types.ts';

/** One line per trading day that AUVP writes for the whole settlement: "LIQ BOLSA (Operacoes)- Pregão:03/12/2026", net of fees. */
const ROLLED_UP = /liq bolsa \(operacoes\)/i;
/** The lines Meu Pluggy writes for the same settlement: gross value and one line per fee ("LIQ BOLSA - VISTA TX EMOL B3 - PREGÃO: 03/12/2026"). */
const PIECE = /liq bolsa - vista/i;
const TRADING_DAY = /preg[aã]o:?\s*(\d{2}\/\d{2}\/\d{4})/i;
/** The pieces are rounded one by one, so their sum can differ from the whole by a few cents. */
const TOLERANCE = 3;

/**
 * A broker settlement comes as one net line in AUVP and as a gross line plus fee lines in Meu Pluggy. Both are the same money,
 * and joining them by amount finds no pair. When the pieces of one source add up to the line of another (same day, same
 * trading day), the single line is left out, so the settlement counts once and the fees stay visible.
 */
export function withoutRolledUpSettlements(views: SourceView[]): SourceView[] {
  const pieces = new Map<string, number>();
  for (const v of views) {
    for (const t of v.transactions) {
      const day = TRADING_DAY.exec(t.description)?.[1];
      if (!PIECE.test(t.description) || !day) continue;
      const key = `${localDay(t.occurredAt)}|${day}`;
      pieces.set(key, (pieces.get(key) ?? 0) + t.amount);
    }
  }
  if (pieces.size === 0) return views;
  return views.map((v) => {
    const kept = v.transactions.filter((t) => {
      if (!ROLLED_UP.test(t.description)) return true;
      const day = TRADING_DAY.exec(t.description)?.[1];
      const sum = day ? pieces.get(`${localDay(t.occurredAt)}|${day}`) : undefined;
      return sum === undefined || Math.abs(sum - t.amount) > TOLERANCE;
    });
    return kept.length === v.transactions.length ? v : { ...v, transactions: kept };
  });
}
