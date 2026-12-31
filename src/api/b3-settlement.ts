import type { Store } from '../store/store.ts';
import { effectiveTransactions, visibleAccounts } from './scope.ts';

/**
 * What the broker settled with B3 for each trading day, from the bank lines "LIQ BOLSA - VISTA ... PREGÃO: dd/mm/aaaa". They do not name
 * the asset, so they make no trade: they give the fees of the day and a total to check the listed trades against. Money in cents.
 */
export interface Settlement {
  /** Purchases less sales, without fees. */
  net: number;
  fees: number;
}

const LINE = /liq bolsa - vista (bruto|tx \S+ b3) - preg[aã]o: (\d{2})\/(\d{2})\/(\d{4})/i;

export function settlements(store: Store): Map<string, Settlement> {
  const out = new Map<string, Settlement>();
  for (const t of effectiveTransactions(store, { includeHidden: true }, visibleAccounts(store, { includeHidden: true }))) {
    if (t.excluded || t.status !== 'posted') continue;
    const found = LINE.exec(t.description);
    if (!found) continue;
    const day = `${found[4]}-${found[3]}-${found[2]}`;
    const row = out.get(day) ?? { net: 0, fees: 0 };
    if (found[1]!.toLowerCase() === 'bruto') row.net -= t.amount;
    else row.fees -= t.amount;
    out.set(day, row);
  }
  return out;
}
