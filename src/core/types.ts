import type { Cents } from './money.ts';
import type { Parties } from './parties.ts';

export type SourceId = string;
export type AccountKind = 'checking' | 'savings' | 'credit_card';
export type TransactionStatus = 'pending' | 'posted';

export interface Freshness {
  sourceId: SourceId;
  /** Institution as the source names it, for example the bank or card issuer. */
  institution: string;
  /** When the source last synced this institution with the bank (ISO 8601 UTC). */
  lastUpdatedAt: string;
  /** When our observer saw that value (ISO 8601 UTC). */
  observedAt: string;
  /** True when the source reports that the bank refused further reads this month. Omitted otherwise. */
  quotaExhausted?: boolean;
  /** When the owner's consent for this institution ends (ISO 8601 UTC), if the source says. */
  consentExpiresAt?: string | null;
  /** When the source will read this institution next (ISO 8601 UTC), if it says. */
  nextSyncAt?: string | null;
}

export interface SourceAccount {
  externalId: string;
  externalItemId: string | null;
  institution: string;
  kind: AccountKind;
  name: string;
  last4: string | null;
  balance: Cents;
  creditLimit: Cents | null;
  availableLimit: Cents | null;
  minimumPayment: Cents | null;
  dueDate: string | null;
  /** Money the bank holds for the owner outside the available balance (automatic investments, boxes). Null when the source does not say. */
  investedBalance?: Cents | null;
}

export interface SourceTransaction {
  externalId: string;
  accountExternalId: string;
  /** Instant the source reports for the transaction (ISO 8601 UTC). */
  occurredAt: string;
  amount: Cents;
  description: string;
  descriptionRaw: string | null;
  status: TransactionStatus;
  installment: { number: number; total: number } | null;
  category: string | null;
  /** Who paid and who received, the operation kind and the merchant code, when the source gives them. */
  parties?: Parties;
}

export interface SourceBill {
  externalId: string;
  accountExternalId: string;
  dueDate: string;
  closingDate: string | null;
  total: Cents;
  minimumPayment: Cents | null;
}
