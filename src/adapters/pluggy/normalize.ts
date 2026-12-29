import type { AccountKind, SourceAccount, SourceBill, SourceInvestment, SourceLoan, SourceTransaction } from '../../core/types.ts';
import { SourceFormatError } from '../../core/http.ts';
import { toCents } from '../../core/money.ts';
import { partiesFrom, partyFrom, type ForeignAmount, type Party } from '../../core/parties.ts';
import { toCashFlow, toStatus } from '../cash-flow.ts';
import { asRecord, dueDayFor, heldOutside, optDay, optNumber, optString, reqIsoInstant, reservedInvestment, reqNumber, reqString, UnsupportedAccountError } from '../shape.ts';

function kindOf(type: string, subtype: string, path: string): AccountKind {
  if (type === 'BANK' && subtype === 'CHECKING_ACCOUNT') return 'checking';
  if (type === 'BANK' && subtype === 'SAVINGS_ACCOUNT') return 'savings';
  if (type === 'CREDIT' && subtype === 'CREDIT_CARD') return 'credit_card';
  throw new UnsupportedAccountError(`${path}: unsupported account type ${type}/${subtype}`);
}

/** `institution` is the label the user gave the item, since MeuPluggy items hide the real bank name. */
export function normalizeAccount(raw: unknown, institution: string): SourceAccount {
  const path = 'pluggy.account';
  const r = asRecord(raw, path);
  const kind = kindOf(reqString(r, 'type', path), reqString(r, 'subtype', path), path);
  const credit = r.creditData === null || r.creditData === undefined ? null : asRecord(r.creditData, `${path}.creditData`);
  const limit = credit ? optNumber(credit, 'creditLimit') : null;
  const available = credit ? optNumber(credit, 'availableCreditLimit') : null;
  const minimum = credit ? optNumber(credit, 'minimumPayment') : null;

  return {
    externalId: reqString(r, 'id', path),
    externalItemId: optString(r, 'itemId'),
    institution,
    kind,
    name: reqString(r, 'name', path),
    last4: kind === 'credit_card' ? optString(r, 'number') : null,
    balance: toCents(reqNumber(r, 'balance', path)),
    creditLimit: limit === null ? null : toCents(limit),
    availableLimit: available === null ? null : toCents(available),
    minimumPayment: minimum === null ? null : toCents(minimum),
    dueDate: credit ? optDay(credit, 'balanceDueDate') : null,
    accountNumber: kind === 'credit_card' ? null : ((optString(r, 'number') ?? '').replace(/\D/g, '').length >= 3 ? (optString(r, 'number') ?? '').replace(/\D/g, '') : null),
    investedBalance: kind === 'credit_card' ? null : (heldOutside(r.bankData, toCents(reqNumber(r, 'balance', path)), 'closingBalance') ?? reservedInvestment(r.bankData)),
  };
}

/** One investment position. Positions in another currency are not read: this app adds up reais only. */
export function normalizeInvestment(raw: unknown, institution: string): SourceInvestment | null {
  const path = 'pluggy.investment';
  const r = asRecord(raw, path);
  const currency = optString(r, 'currencyCode');
  if (currency !== null && currency !== 'BRL') return null;
  const original = optNumber(r, 'amountOriginal');
  return {
    externalId: reqString(r, 'id', path),
    externalItemId: optString(r, 'itemId'),
    institution,
    type: reqString(r, 'type', path),
    subtype: optString(r, 'subtype'),
    name: optString(r, 'name') ?? optString(r, 'code') ?? 'Investimento',
    code: optString(r, 'code'),
    balance: toCents(optNumber(r, 'balance') ?? 0),
    amountOriginal: original === null ? null : toCents(original),
    quantity: optNumber(r, 'quantity'),
    purchaseDate: optDay(r, 'purchaseDate'),
    dueDate: dueDayFor(optString(r, 'name'), optDay(r, 'dueDate')),
    referenceDate: optDay(r, 'date'),
    status: optString(r, 'status'),
    rateType: optString(r, 'rateType'),
    rate: contractedRate(optString(r, 'rateType'), optNumber(r, 'rate'), optNumber(r, 'fixedAnnualRate')),
  };
}

/** An IPCA+ or Selic+ title can come as "100" (of the index) with the contracted rate apart: the contracted rate is the one that says something. */
function contractedRate(rateType: string | null, rate: number | null, fixed: number | null): number | null {
  const spread = rateType === 'IPCA' || rateType === 'SELIC';
  return spread && (rate === null || rate === 100) && fixed !== null && fixed > 0 && fixed < 20 ? fixed : rate;
}

/** One credit contract. Figures the bank does not give stay null; the term counts only when it is in months. */
export function normalizeLoan(raw: unknown, institution: string): SourceLoan {
  const path = 'pluggy.loan';
  const r = asRecord(raw, path);
  const money = (key: string): number | null => {
    const value = optNumber(r, key);
    return value === null ? null : toCents(value);
  };
  const installments = typeof r.installments === 'object' && r.installments !== null ? (r.installments as Record<string, unknown>) : {};
  const payments = typeof r.payments === 'object' && r.payments !== null ? (r.payments as Record<string, unknown>) : {};
  const outstanding = optNumber(payments, 'contractOutstandingBalance');
  const whole = (key: string): number | null => {
    const value = optNumber(installments, key);
    return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
  };
  return {
    externalId: reqString(r, 'id', path),
    externalItemId: optString(r, 'itemId'),
    institution,
    productName: optString(r, 'productName') ?? 'Empréstimo',
    kind: optString(r, 'kind') ?? 'LOAN',
    type: optString(r, 'type'),
    contractAmount: money('contractAmount'),
    totalInstallments: optString(r, 'installmentPeriodicity') === 'MONTHLY' ? whole('totalNumberOfInstallments') : null,
    paidInstallments: whole('paidInstallments'),
    dueInstallments: whole('dueInstallments'),
    pastDueInstallments: whole('pastDueInstallments'),
    outstanding: outstanding === null ? null : toCents(outstanding),
    remainingTotal: money('totalRemainingAmount'),
    nextInstallment: money('nextInstallmentAmount'),
    firstDue: optDay(r, 'firstInstallmentDueDate'),
    dueDate: optDay(r, 'dueDate'),
    contractDate: optDay(r, 'contractDate'),
    cet: optNumber(r, 'CET'),
    amortization: optString(r, 'amortizationScheduled'),
    referenceDate: optDay(r, 'date'),
  };
}

function partyOf(side: unknown): Party | null {
  if (typeof side !== 'object' || side === null || Array.isArray(side)) return null;
  const record = side as Record<string, unknown>;
  const number = typeof record.documentNumber === 'object' && record.documentNumber !== null ? (record.documentNumber as Record<string, unknown>) : {};
  return partyFrom(optString(record, 'name'), typeof number.value === 'string' ? number.value : null, typeof number.type === 'string' ? number.type : null);
}

/**
 * The amount the account was charged. A purchase in another currency comes with `amount` in that currency and
 * `amountInAccountCurrency` in reais; using `amount` would count 9 euros as 9 reais.
 */
export function chargedAmount(r: Record<string, unknown>): { value: number; foreign: ForeignAmount | null } {
  const amount = reqNumber(r, 'amount', 'pluggy.transaction');
  const currency = optString(r, 'currencyCode');
  if (currency === null || currency === 'BRL') return { value: amount, foreign: null };
  const inAccount = optNumber(r, 'amountInAccountCurrency');
  const sign = amount < 0 ? -1 : 1;
  return { value: inAccount === null ? amount : sign * Math.abs(inAccount), foreign: { currency, amount: Math.abs(toCents(amount)), converted: inAccount !== null } };
}

export function partiesOf(r: Record<string, unknown>) {
  const data = typeof r.paymentData === 'object' && r.paymentData !== null ? (r.paymentData as Record<string, unknown>) : {};
  const card = typeof r.creditCardMetadata === 'object' && r.creditCardMetadata !== null ? (r.creditCardMetadata as Record<string, unknown>) : {};
  const mcc = card.payeeMCC;
  const forecast = card.billForecastDate;
  return partiesFrom({ operation: optString(r, 'operationType'), mcc: typeof mcc === 'string' || typeof mcc === 'number' ? String(mcc) : null, payer: partyOf(data.payer), receiver: partyOf(data.receiver), foreign: chargedAmount(r).foreign, billId: typeof card.billId === 'string' && card.billId !== '' ? card.billId : null, billForecast: typeof forecast === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(forecast) ? forecast : null });
}

export function normalizeTransaction(raw: unknown, kind: AccountKind): SourceTransaction {
  const path = 'pluggy.transaction';
  const r = asRecord(raw, path);
  const rawStatus = reqString(r, 'status', path);
  const status = toStatus(rawStatus);
  if (status === null) throw new SourceFormatError(`${path}.status: unsupported value ${rawStatus}`);

  let installment: SourceTransaction['installment'] = null;
  if (r.creditCardMetadata !== null && r.creditCardMetadata !== undefined) {
    const meta = asRecord(r.creditCardMetadata, `${path}.creditCardMetadata`);
    const number = optNumber(meta, 'installmentNumber');
    const total = optNumber(meta, 'totalInstallments');
    if (number !== null && total !== null) installment = { number, total };
  }

  const parties = partiesOf(r);
  return {
    externalId: reqString(r, 'id', path),
    accountExternalId: reqString(r, 'accountId', path),
    occurredAt: reqIsoInstant(r, 'date', path),
    amount: toCashFlow(kind, chargedAmount(r).value),
    description: reqString(r, 'description', path),
    descriptionRaw: optString(r, 'descriptionRaw'),
    status,
    installment,
    category: optString(r, 'category'),
    ...(parties ? { parties } : {}),
  };
}

export function normalizeBill(raw: unknown, accountExternalId: string): SourceBill {
  const path = 'pluggy.bill';
  const r = asRecord(raw, path);
  const minimum = optNumber(r, 'minimumPaymentAmount');
  const dueDate = optDay(r, 'dueDate');
  if (dueDate === null) throw new SourceFormatError(`${path}.dueDate: expected a date`);
  return {
    externalId: reqString(r, 'id', path),
    accountExternalId,
    dueDate,
    closingDate: optDay(r, 'billClosingDate'),
    total: toCents(reqNumber(r, 'totalAmount', path)),
    minimumPayment: minimum === null ? null : toCents(minimum),
  };
}
