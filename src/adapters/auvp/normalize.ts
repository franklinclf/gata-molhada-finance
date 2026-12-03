import { createHash } from 'node:crypto';
import { SourceFormatError } from '../../core/http.ts';
import { toCents } from '../../core/money.ts';
import { normalizeName } from '../../core/names.ts';
import { localDay } from '../../core/time.ts';
import type { AccountKind, SourceAccount, SourceBill, SourceTransaction } from '../../core/types.ts';
import { asRecord, optDay, optNumber, optString, reqIsoInstant, reqNumber, reqString, UnsupportedAccountError } from '../shape.ts';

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
}

function installmentOf(raw: unknown): SourceTransaction['installment'] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const total = optNumber(data, 'installments');
  const number = optNumber(data, 'current_installment');
  if (total === null || number === null || !Number.isInteger(total) || !Number.isInteger(number)) return null;
  return number >= 1 && total >= number ? { number, total } : null;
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

/**
 * Turns every raw transaction of one account into records. A transaction listed twice (the same AUVP id in both passes)
 * counts once. A day after `today` is a future installment, kept as pending until it is charged.
 */
export function normalizeTransactions(raws: unknown[], accountExternalId: string, categories: ReadonlyMap<string, string>, today: string): SourceTransaction[] {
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
    return {
      externalId: stableId(accountExternalId, p.day, p.amount, p.description, occurrence),
      accountExternalId,
      occurredAt: p.occurredAt,
      amount: p.amount,
      description: p.description,
      descriptionRaw: null,
      status: p.day > today ? 'pending' : 'posted',
      installment: p.installment,
      category: p.category,
    };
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
