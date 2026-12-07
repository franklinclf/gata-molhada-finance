import type { CanonicalAccount } from '../core/canonical.ts';
import { normalizeName } from '../core/names.ts';
import type { Store } from '../store/store.ts';

/** A bank account the institution itself calls an investment account ("BTG Investimentos", "Conta Investimento"), not a card. */
const INVESTMENT_NAME = /\b(investimentos?|corretora|brokerage)\b/;

/**
 * Marks the accounts whose name says they are investment accounts, once. An account the owner already made a choice about
 * (marked, unmarked or hidden) is left alone, so unmarking one sticks.
 */
export function markNamedInvestmentAccounts(store: Store, accounts: CanonicalAccount[], now: string): void {
  for (const a of accounts) if (a.kind !== 'credit_card' && INVESTMENT_NAME.test(normalizeName(a.name))) store.markInvestmentAccountIfUnset(a.id, now);
}
