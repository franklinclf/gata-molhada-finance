import { createHash } from 'node:crypto';
import { SourceFormatError } from '../../core/http.ts';
import { toCents } from '../../core/money.ts';
import { partiesFrom, partyFrom, type Parties, type Party } from '../../core/parties.ts';
import { normalizeName } from '../../core/names.ts';
import { localDay } from '../../core/time.ts';
import type { AccountKind, SourceAccount, SourceBill, SourceInvestment, SourceLoan, SourceTransaction } from '../../core/types.ts';
import { asRecord, dueDayFor, heldOutside, optDay, optNumber, optString, reqIsoInstant, reqNumber, reqString, UnsupportedAccountError } from '../shape.ts';

function kindOf(type: string, subtype: string, path: string): AccountKind {
  if (type === 'BANK' && subtype === 'CHECKING_ACCOUNT') return 'checking';
  if (type === 'BANK' && subtype === 'SAVINGS_ACCOUNT') return 'savings';
  if (type === 'CREDIT' && subtype === 'CREDIT_CARD') return 'credit_card';
  throw new UnsupportedAccountError(`${path}: unsupported account type ${type}/${subtype}`);
}

/** AUVP hides accounts the owner turned off, and lists some that are no longer synced. Neither is read. */
export function isReadable(raw: Record<string, unknown>): boolean {
  return raw.hidden !== true && (raw.status === undefined || raw.status === null || raw.status === 'ACTIVE');
}

/** The last four digits of a card number, or null when the number has fewer. */
function lastFour(number: string | null): string | null {
  const digits = (number ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

/** The digits of an account number, or null when there are fewer than three. */
function digitsOrNull(number: string | null): string | null {
  const digits = (number ?? '').replace(/\D/g, '');
  return digits.length >= 3 ? digits : null;
}

/** Numbers in these payloads come as JSON numbers or decimal strings. */
function centsOrNull(record: Record<string, unknown>, key: string): number | null {
  const value = optNumber(record, key);
  return value === null ? null : toCents(value);
}

/**
 * `balance` of a card is what is used of the limit (positive), the same reading as Meu Pluggy, so both sources agree on
 * what the card owes. `institution` is the label of the item (see labels.ts).
 */
export function normalizeAccount(raw: unknown, institution: string): SourceAccount {
  const path = 'auvp.account';
  const r = asRecord(raw, path);
  const kind = kindOf(reqString(r, 'type', path), reqString(r, 'subtype', path), path);
  const credit = r.credit_account_data === null || r.credit_account_data === undefined ? null : asRecord(r.credit_account_data, `${path}.credit_account_data`);
  return {
    externalId: reqString(r, 'external_id', path),
    externalItemId: optString(r, 'item_id'),
    institution,
    kind,
    name: optString(r, 'name') ?? optString(r, 'external_name') ?? 'Conta',
    last4: kind === 'credit_card' ? lastFour(optString(r, 'number')) : null,
    balance: toCents(reqNumber(r, 'balance', path)),
    creditLimit: credit ? centsOrNull(credit, 'total_limit') : null,
    availableLimit: credit ? centsOrNull(credit, 'available_limit') : null,
    minimumPayment: credit ? centsOrNull(credit, 'balance_minimum_payment') : null,
    dueDate: credit ? optDay(credit, 'balance_due_date') : null,
    accountNumber: kind === 'credit_card' ? null : digitsOrNull(optString(r, 'number')),
    investedBalance: kind === 'credit_card' ? null : heldOutside(r.banking_account_data, toCents(reqNumber(r, 'balance', path)), 'closing_balance'),
  };
}

interface Parsed {
  /** AUVP's own id: not stable, used only to order and de-duplicate within one read. */
  auvpId: string;
  occurredAt: string;
  day: string;
  amount: number;
  description: string;
  installment: SourceTransaction['installment'];
  category: string | null;
  /** Ids of the tags on the transaction in AUVP. */
  tagIds: number[];
  /** AUVP marks the record as a move between the owner's own accounts. */
  internal: boolean;
  /** The operation (PIX, TED, BOLETO, RESGATE_APLIC_FINANCEIRA ...) and who paid and received, when AUVP says. */
  parties?: Parties;
}

/** Stands for a tag on a transaction that could not be read as an id. It never matches a tag of ours, so it counts as the owner's. */
export const UNKNOWN_TAG_ID = -1;

/** The tag ids of a raw transaction, from `tagIds` and from `transaction_tags` (whose entry shape is not confirmed, so a few spellings are accepted). */
function tagIdsOf(r: Record<string, unknown>): number[] {
  const ids = new Set<number>();
  const take = (value: unknown): void => {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    ids.add(typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : UNKNOWN_TAG_ID);
  };
  if (Array.isArray(r.tagIds)) for (const id of r.tagIds) take(id);
  if (Array.isArray(r.transaction_tags)) {
    for (const entry of r.transaction_tags) {
      const e = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : null;
      const nested = e && typeof e.tag === 'object' && e.tag !== null ? (e.tag as Record<string, unknown>).id : undefined;
      take(e ? (e.tagId ?? e.tag_id ?? nested) : entry);
    }
  }
  return [...ids];
}

function installmentOf(raw: unknown): SourceTransaction['installment'] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const total = optNumber(data, 'installments');
  const number = optNumber(data, 'current_installment');
  if (total === null || number === null || !Number.isInteger(total) || !Number.isInteger(number)) return null;
  return number >= 1 && total >= number ? { number, total } : null;
}

/** One side of `payment_data`. The document comes masked ("***.555.666-**"), which `partyFrom` accepts. */
function sideOf(side: unknown): Party | null {
  if (typeof side !== 'object' || side === null || Array.isArray(side)) return null;
  const r = side as Record<string, unknown>;
  return partyFrom(optString(r, 'name'), optString(r, 'document'), optString(r, 'document_type'));
}

function partiesOf(r: Record<string, unknown>): Parties | undefined {
  const data = typeof r.payment_data === 'object' && r.payment_data !== null && !Array.isArray(r.payment_data) ? (r.payment_data as Record<string, unknown>) : {};
  return partiesFrom({ operation: optString(r, 'operation_type') ?? optString(data, 'payment_method'), mcc: null, payer: sideOf(data.payer), receiver: sideOf(data.receiver) });
}

function parse(raw: unknown, categories: ReadonlyMap<string, string>): Parsed {
  const path = 'auvp.transaction';
  const r = asRecord(raw, path);
  const occurredAt = reqIsoInstant(r, 'date', path);
  const categoryId = r.categoryId ?? r.category_id;
  return {
    auvpId: String(r.id ?? ''),
    occurredAt,
    day: localDay(occurredAt),
    // Already signed by AUVP: money out is negative, for cards too.
    amount: toCents(reqNumber(r, 'amount', path)),
    description: (optString(r, 'description') ?? 'Sem descrição').trim(),
    installment: installmentOf(r.transaction_credit_data),
    category: categoryId === null || categoryId === undefined ? null : (categories.get(String(categoryId)) ?? null),
    tagIds: tagIdsOf(r),
    internal: r.is_internal_transfer === true,
    ...(partiesOf(r) ? { parties: partiesOf(r) } : {}),
  };
}

/**
 * AUVP gives no id that survives a re-import, and Pluggy's own transaction id is not exposed. The id is a hash of what
 * identifies the charge for the owner: account, day, amount and text, plus a counter for identical ones on the same day
 * (two coffees at the same price), counted in the order AUVP lists them.
 */
export function stableId(accountExternalId: string, day: string, amount: number, description: string, occurrence: number): string {
  const text = [accountExternalId, day, amount, normalizeName(description), occurrence].join('|');
  return `auvp_${createHash('sha256').update(text).digest('hex').slice(0, 24)}`;
}

interface Fingerprinted extends Parsed {
  externalId: string;
}

/**
 * Parses and de-duplicates the raw transactions of one account and gives each its stable id. A transaction listed twice (the
 * same AUVP id in both passes) counts once.
 */
function fingerprinted(raws: unknown[], accountExternalId: string, categories: ReadonlyMap<string, string>): Fingerprinted[] {
  const seen = new Set<string>();
  const parsed: Parsed[] = [];
  for (const raw of raws) {
    const p = parse(raw, categories);
    if (p.auvpId !== '') {
      if (seen.has(p.auvpId)) continue;
      seen.add(p.auvpId);
    }
    parsed.push(p);
  }
  // The order inside a group of identical charges decides which one gets which counter, so it must not depend on how the passes interleaved.
  parsed.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.auvpId.localeCompare(b.auvpId, 'en', { numeric: true }));

  const counters = new Map<string, number>();
  return parsed.map((p) => {
    const group = `${p.day}|${p.amount}|${normalizeName(p.description)}`;
    const occurrence = counters.get(group) ?? 0;
    counters.set(group, occurrence + 1);
    return { ...p, externalId: stableId(accountExternalId, p.day, p.amount, p.description, occurrence) };
  });
}

/**
 * Turns every raw transaction of one account into records. A day after `today` is a future installment, kept as pending
 * until it is charged.
 */
export function normalizeTransactions(raws: unknown[], accountExternalId: string, categories: ReadonlyMap<string, string>, today: string): SourceTransaction[] {
  return fingerprinted(raws, accountExternalId, categories).map((p) => ({
    externalId: p.externalId,
    accountExternalId,
    occurredAt: p.occurredAt,
    amount: p.amount,
    description: p.description,
    descriptionRaw: null,
    status: p.day > today ? 'pending' : 'posted',
    installment: p.installment,
    category: p.category,
    ...(p.parties ? { parties: p.parties } : {}),
  }));
}

/** The AUVP id, the stable id the sync gave the same record, and the tags on it. The AUVP id is only good right after the list it came from. */
export interface TaggableRecord {
  auvpId: number;
  externalId: string;
  tagIds: number[];
  /** Present when AUVP marks the record as a move between the owner's own accounts. */
  internal?: true;
}

/** Same ids as `normalizeTransactions`, from the same code, so a record can be found again in a fresh list. A record without a numeric AUVP id cannot be tagged and is left out. */
export function taggableRecords(raws: unknown[], accountExternalId: string): TaggableRecord[] {
  return fingerprinted(raws, accountExternalId, new Map()).flatMap((p) => {
    const auvpId = /^\d+$/.test(p.auvpId) ? Number(p.auvpId) : null;
    return auvpId === null ? [] : [{ auvpId, externalId: p.externalId, tagIds: p.tagIds, ...(p.internal ? { internal: true as const } : {}) }];
  });
}

/** The bill list for one card. `closingDate` is null when AUVP leaves close_date empty, which it often does. */
export function normalizeBill(raw: unknown, accountExternalId: string): SourceBill | null {
  const path = 'auvp.bill';
  const r = asRecord(raw, path);
  // An open bill is still growing, so its total is not a bill the bank published.
  if (typeof r.status === 'string' && r.status.toUpperCase() === 'OPEN') return null;
  const dueDate = optDay(r, 'due_date');
  if (dueDate === null) throw new SourceFormatError(`${path}.due_date: expected a date`);
  return {
    externalId: reqString(r, 'external_id', path),
    accountExternalId,
    dueDate,
    closingDate: optDay(r, 'close_date'),
    total: toCents(reqNumber(r, 'total_amount', path)),
    minimumPayment: centsOrNull(r, 'minimum_payment_amount'),
  };
}

/**
 * One investment position of `GET /investments`. `value_date` is the day the figures are from (B3 prices of the last session, or the day the
 * bank last priced a bond), and it is what tells a fresh connection from a stale one. Positions in another currency are not read.
 */
export function normalizeInvestment(raw: unknown, institution: string): SourceInvestment | null {
  const path = 'auvp.investment';
  const r = asRecord(raw, path);
  const currency = optString(r, 'currency');
  if (currency !== null && currency !== 'BRL') return null;
  const invested = optNumber(r, 'invested');
  const name = optString(r, 'name') ?? optString(r, 'code') ?? 'Investimento';
  return {
    externalId: reqString(r, 'id', path),
    externalItemId: optString(r, 'item_id'),
    institution,
    type: reqString(r, 'type', path),
    subtype: optString(r, 'subtype'),
    name,
    code: optString(r, 'code'),
    balance: toCents(optNumber(r, 'balance') ?? 0),
    amountOriginal: invested === null ? null : toCents(invested),
    quantity: optNumber(r, 'quantity'),
    purchaseDate: null,
    dueDate: dueDayFor(name, optDay(r, 'due_date')),
    referenceDate: optDay(r, 'value_date'),
    status: optString(r, 'status'),
    rateType: optString(r, 'rate_type'),
    rate: optNumber(r, 'rate'),
  };
}

/** One credit contract of `GET /loans`. The first installment's due day is not given: it is the next one's, as many months back as installments were paid. */
export function normalizeLoan(raw: unknown, institution: string): SourceLoan {
  const path = 'auvp.loan';
  const r = asRecord(raw, path);
  const installments = typeof r.installments === 'object' && r.installments !== null ? (r.installments as Record<string, unknown>) : {};
  const next = typeof r.next_installment === 'object' && r.next_installment !== null ? (r.next_installment as Record<string, unknown>) : {};
  const money = (record: Record<string, unknown>, key: string): number | null => {
    const value = optNumber(record, key);
    return value === null ? null : toCents(value);
  };
  const whole = (key: string): number | null => {
    const value = optNumber(installments, key);
    return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
  };
  const paid = whole('paid');
  const nextDue = optDay(next, 'due_date');
  return {
    externalId: String(r.id ?? reqString(r, 'id', path)),
    externalItemId: optString(r, 'item_id'),
    institution,
    productName: optString(r, 'product_name') ?? 'Empréstimo',
    kind: optString(r, 'category') ?? 'LOAN',
    type: optString(r, 'type'),
    contractAmount: money(r, 'contract_amount'),
    totalInstallments: whole('total'),
    paidInstallments: paid,
    dueInstallments: whole('remaining'),
    pastDueInstallments: whole('past_due'),
    outstanding: money(r, 'outstanding_balance'),
    remainingTotal: money(r, 'total_remaining_amount'),
    nextInstallment: money(next, 'amount'),
    firstDue: nextDue !== null && paid !== null ? monthsBack(nextDue, paid) : null,
    dueDate: optDay(r, 'due_date'),
    contractDate: optDay(r, 'contract_date'),
    cet: optNumber(r, 'cet'),
    amortization: null,
    referenceDate: optDay(r, 'collected_at'),
  };
}

/** A day some whole months earlier, the day of the month kept (or the last day of a shorter month). */
function monthsBack(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) - months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
