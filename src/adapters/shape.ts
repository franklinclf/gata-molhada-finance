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
