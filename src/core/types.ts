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
  /** The account number as digits only, or just the last ones when the source masks it. Null for cards and when the source gives none. */
  accountNumber?: string | null;
}

/** A position the owner holds in an investment, as the source reports it. A sold position stays listed with no balance. */
export interface SourceInvestment {
  externalId: string;
  externalItemId: string | null;
  institution: string;
  /** The source's own kind (FIXED_INCOME, EQUITY, ETF, MUTUAL_FUND ...) and its finer kind (TREASURY, CDB, STOCK ...). */
  type: string;
  subtype: string | null;
  name: string;
  /** Ticker or security code, when there is one. */
  code: string | null;
  /** What the position is worth now. Zero once it was sold or redeemed. */
  balance: Cents;
  /** What was put in. */
  amountOriginal: Cents | null;
  /** What the quantity still held cost by its purchases and sales (average price), for positions the source gives no cost for. */
  tradeCost?: Cents | null;
  /** The purchases and sales of a listed asset, when the source reports them. */
  trades?: Array<{ id: string; day: string; side: 'BUY' | 'SELL'; quantity: number; amount: Cents }>;
  quantity: number | null;
  purchaseDate: string | null;
  dueDate: string | null;
  /** The day the source's figures are from. Meu Pluggy can lag by months, so this is not the day it was read. */
  referenceDate: string | null;
  /** The source's own word (ACTIVE, TOTAL_WITHDRAWAL ...). */
  status: string | null;
  rateType: string | null;
  rate: number | null;
}

/** One credit contract the source reports (a personal loan, a financing, an overdraft). Amounts in cents. */
export interface SourceLoan {
  externalId: string;
  externalItemId: string | null;
  institution: string;
  productName: string;
  /** The source's own family: LOAN, FINANCING, INVOICE_FINANCING or UNARRANGED_ACCOUNT_OVERDRAFT. */
  kind: string;
  /** The source's finer kind (CREDITO_PESSOAL_SEM_CONSIGNACAO, CHEQUE_ESPECIAL ...). */
  type: string | null;
  contractAmount: Cents | null;
  /** Monthly installments in all, when the term is counted in months. */
  totalInstallments: number | null;
  paidInstallments: number | null;
  dueInstallments: number | null;
  pastDueInstallments: number | null;
  /** What it takes to settle the debt today. */
  outstanding: Cents | null;
  /** The sum of the installments still to pay, interest included. */
  remainingTotal: Cents | null;
  nextInstallment: Cents | null;
  firstDue: string | null;
  dueDate: string | null;
  contractDate: string | null;
  /** Total effective cost per year, as a fraction (0.45 is 45%). */
  cet: number | null;
  amortization: string | null;
  /** The day the source's figures are from. */
  referenceDate: string | null;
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
