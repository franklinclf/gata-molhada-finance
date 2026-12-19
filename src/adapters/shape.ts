import { SourceFormatError } from '../core/http.ts';
import { toCents } from '../core/money.ts';

export type Json = Record<string, unknown>;

/** The account type is valid data we do not model (for example an investment account). */
export class UnsupportedAccountError extends SourceFormatError {}

export function asRecord(value: unknown, path: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SourceFormatError(`${path}: expected an object`);
  }
  return value as Json;
}

export function asArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw new SourceFormatError(`${path}: expected an array`);
  return value;
}

export function reqString(record: Json, key: string, path: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value === '') throw new SourceFormatError(`${path}.${key}: expected a non-empty string`);
  return value;
}

export function optString(record: Json, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Accepts a number or a numeric string. */
export function reqNumber(record: Json, key: string, path: string): number {
  const value = record[key];
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new SourceFormatError(`${path}.${key}: expected a number`);
  return n;
}

/**
 * What a bank holds for the owner beyond the available balance: the closing balance minus the balance. Banks that keep
 * everything in the balance, or that do not report a closing balance, give null.
 */
export function heldOutside(bankData: unknown, balance: number, closingKey: string): number | null {
  if (typeof bankData !== 'object' || bankData === null || Array.isArray(bankData)) return null;
  const closing = optNumber(bankData as Json, closingKey);
  if (closing === null) return null;
  const held = toCents(closing) - balance;
  return held > 0 ? held : null;
}

/**
 * Money a bank lists as reserved for an investment (Pluggy's `reservedBalances`, such as the 99Pay piggy bank, named "Investimento"),
 * for banks whose closing balance equals the balance and so shows nothing held. Reserved amounts of any other kind (a card hold) are not counted.
 */
export function reservedInvestment(bankData: unknown): number | null {
  if (typeof bankData !== 'object' || bankData === null || Array.isArray(bankData)) return null;
  const reserved = (bankData as Json).reservedBalances;
  if (!Array.isArray(reserved)) return null;
  let total = 0;
  for (const entry of reserved) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const name = optString(entry as Json, 'name');
    if (name === null || !/invest/i.test(name.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) continue;
    const amounts = (entry as Json).availableAmounts;
    if (!Array.isArray(amounts)) continue;
    for (const amount of amounts) {
      if (typeof amount !== 'object' || amount === null || Array.isArray(amount)) continue;
      const currency = optString(amount as Json, 'currencyCode');
      const value = optNumber(amount as Json, 'amount');
      if ((currency === null || currency === 'BRL') && value !== null && value > 0) total += toCents(value);
    }
  }
  return total > 0 ? total : null;
}

export function optNumber(record: Json, key: string): number | null {
  const value = record[key];
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

export function reqIsoInstant(record: Json, key: string, path: string): string {
  const raw = reqString(record, key, path);
  const time = new Date(raw);
  if (Number.isNaN(time.getTime())) throw new SourceFormatError(`${path}.${key}: not a valid date`);
  return time.toISOString();
}

/** Date part (YYYY-MM-DD) of an ISO string, or null when absent or invalid. */
export function optDay(record: Json, key: string): string | null {
  const raw = optString(record, key);
  if (raw === null) return null;
  const time = new Date(raw);
  return Number.isNaN(time.getTime()) ? null : time.toISOString().slice(0, 10);
}

/** Itaú reports some Treasury maturities a century late ("Tesouro Selic 2031" due in 2131). The year in the name is the one the bond is sold under. */
export function dueDayFor(name: string | null, due: string | null): string | null {
  const named = name === null ? null : /\b(20\d{2})\b/.exec(name)?.[1];
  if (!due || !named) return due;
  return Number(due.slice(0, 4)) === Number(named) + 100 ? `${named}${due.slice(4)}` : due;
}
