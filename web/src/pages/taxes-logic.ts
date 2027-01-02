import type { TaxInputs } from '../../../src/api/tax-calculator.ts';
import type { Opening } from '../../../src/api/tax-trades.ts';
import { parseBrl } from '../format.ts';

/** An amount field: empty is zero, anything that is not an amount is null. */
export const amountOrZero = (text: string): number | null => (text.trim() === '' ? 0 : parseBrl(text, { allowZero: true }));

/** The declaration is made the year after the one it covers. */
export const taxYearLabel = (year: number): string => `IR ${year + 1} (ano ${year})`;

export type FieldName = Exclude<keyof TaxInputs, 'monthlyRental'>;

/**
 * What was typed in a field of the declaration, as the patch takes it: null (blank) goes back to the derived value, a number is kept
 * as typed, zero included. `{ error }` when it does not read.
 */
export function fieldValue(field: FieldName, text: string): { value: number | number[] | null } | { error: string } {
  if (text.trim() === '') return { value: null };
  if (field === 'dependents') return /^\d{1,2}$/.test(text.trim()) ? { value: Number(text) } : { error: 'Informe um número.' };
  const amounts = (field === 'education' ? text.split(';').filter((v) => v.trim() !== '') : [text]).map(amountOrZero);
  if (amounts.includes(null)) return { error: 'Use o formato 1.234,56.' };
  return { value: field === 'education' ? (amounts as number[]) : amounts[0]! };
}

/** An amount as its field shows it while being edited. */
export const centsText = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');

/** Splits files into requests the server takes: at most `maxFiles` and about `maxBytes` of file content each. */
export function uploadBatches<T extends { size: number }>(files: readonly T[], maxBytes = 11 * 1024 * 1024, maxFiles = 60): T[][] {
  const out: T[][] = [];
  let size = 0;
  for (const file of files) {
    const last = out.at(-1);
    if (!last || last.length >= maxFiles || size + file.size > maxBytes) {
      out.push([file]);
      size = file.size;
    } else {
      last.push(file);
      size += file.size;
    }
  }
  return out;
}

/** A quantity as typed in Brazil ("1.000", "0,5"); NaN for anything else. */
export function parseQuantity(text: string): number {
  const t = text.trim();
  return /^([1-9]\d{0,2}(\.\d{3})+|\d+)(,\d+)?$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : NaN;
}

/** One opening position per line, "code;quantity;total cost". Null and the line number when a line does not read. */
export function parsePositions(text: string): { positions: Opening['positions'] } | { line: number } {
  const positions: Opening['positions'] = [];
  for (const [i, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue;
    const [code = '', quantity = '', cost = ''] = line.split(';').map((c) => c.trim());
    const q = parseQuantity(quantity);
    const c = parseBrl(cost, { allowZero: true });
    if (code === '' || !(q > 0) || c === null) return { line: i + 1 };
    positions.push({ code, quantity: q, cost: c });
  }
  return { positions };
}

export const quantityText = (n: number): string => n.toLocaleString('pt-BR', { maximumFractionDigits: 8 });

/** A rule as its field shows it: money in reais, a rate in percent. */
export function ruleText(type: 'money' | 'percent' | 'number' | 'date', value: number | string): string {
  if (typeof value === 'string') return value;
  const shown = type === 'money' ? value / 100 : type === 'percent' ? value * 100 : value;
  return shown.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: type === 'money' ? 2 : 6, ...(type === 'money' ? { minimumFractionDigits: 2 } : {}) });
}

/** What was typed in a rule field, in the unit the rules use; null when it does not read. */
export function ruleValue(type: 'money' | 'percent' | 'number' | 'date', text: string): number | null {
  if (type === 'money') return parseBrl(text, { allowZero: true });
  const n = parseQuantity(text.replace('%', ''));
  return Number.isNaN(n) ? null : type === 'percent' ? Math.round(n * 1e6) / 1e8 : n;
}

/** The bytes of a file as the upload takes them. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
