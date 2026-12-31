import { dayNumber } from '../core/dates.ts';
import type { Ahead, ByYear } from './focus.ts';
import type { Store } from '../store/store.ts';

/**
 * What a fixed-income position is expected to be worth at maturity. Open Finance gives a rate only for part of the titles (and for
 * Treasury IPCA+ and fixed-rate it leaves out the contracted rate), so the owner can type the terms or the final value. Money in cents.
 */
export const TERMS_KEY = 'fixed_terms';
export const TERM_KINDS = ['pre', 'ipca', 'cdi', 'selic'] as const;
export type TermKind = (typeof TERM_KINDS)[number];

/** Either the contracted rate (`pre`, `ipca`, `selic`: yearly %; `cdi`: % of the CDI) or the value the owner knows it will pay. */
export type FixedTerms = { kind: TermKind; rate: number } | { finalValue: number };

export interface Estimate {
  /** At maturity, before tax. */
  gross: number;
  /** After income tax (the same as `gross` for exempt titles). */
  net: number;
  from: 'informed' | 'owner' | 'source';
  /** The index assumed for the years ahead, in words; empty when none was needed. */
  assumption: string;
}

/** Yearly indexes of the last twelve months, in percent, and what is expected for the years ahead when a survey is at hand. */
export interface Indexes {
  cdi: number | null;
  ipca: number | null;
  ahead?: Ahead | null;
}

/**
 * The yearly index between two days: each calendar year at what is expected for it (the last year expected stands for the ones after),
 * or the last twelve months for all of it.
 */
function indexOver(kind: 'cdi' | 'ipca', indexes: Indexes, from: string, to: string): { value: number; words: string } | null {
  const name = kind.toUpperCase();
  const byYear: ByYear = indexes.ahead?.[kind] ?? {};
  const years = Object.keys(byYear).sort();
  if (years.length > 0) {
    let log = 0;
    let days = 0;
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
      const part = Math.max(0, Math.min(dayNumber(to), dayNumber(`${y + 1}-01-01`)) - Math.max(dayNumber(from), dayNumber(`${y}-01-01`)));
      const rate = byYear[years.find((known) => Number(known) >= y) ?? years.at(-1)!]!;
      log += part * Math.log1p(rate / 100);
      days += part;
    }
    const value = days > 0 ? Math.expm1(log / days) * 100 : byYear[years[0]!]!;
    return { value, words: `${name} de ${percent(value)} (previsão do Focus)` };
  }
  const last = indexes[kind];
  return last === null ? null : { value: last, words: `${name} de ${percent(last)}` };
}

export function readTerms(store: Store): Record<string, FixedTerms> {
  try {
    const value = JSON.parse(store.getSetting(TERMS_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, FixedTerms>) : {};
  } catch {
    return {};
  }
}

export function parseTerms(input: unknown): FixedTerms | null {
  if (input === null || typeof input !== 'object') return null;
  const t = input as Record<string, unknown>;
  if (t.finalValue !== undefined) return Number.isInteger(t.finalValue) && (t.finalValue as number) > 0 && (t.finalValue as number) <= 1e13 ? { finalValue: t.finalValue as number } : null;
  if (!(TERM_KINDS as readonly unknown[]).includes(t.kind)) return null;
  const rate = t.rate;
  return typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= 400 ? { kind: t.kind as TermKind, rate } : null;
}

export function saveTerms(store: Store, id: string, terms: FixedTerms | null, now: Date): void {
  const all = readTerms(store);
  if (terms === null) delete all[id];
  else all[id] = terms;
  store.setSetting(TERMS_KEY, JSON.stringify(all), now.toISOString());
}

/** The terms a source figure is enough for. Banks write IPCA+ titles as "100" (of the index), which hides the contracted rate. */
export function sourceTerms(rateType: string | null, rate: number | null): FixedTerms | null {
  if (rateType === null || rate === null || rate <= 0) return null;
  const type = rateType.toUpperCase();
  if (type === 'CDI' && rate >= 50) return { kind: 'cdi', rate };
  if (type === 'IPCA' && rate < 20) return { kind: 'ipca', rate };
  if (type === 'SELIC' && rate < 5) return { kind: 'selic', rate };
  if (type === 'PRE' && rate < 40) return { kind: 'pre', rate };
  return null;
}

const EXEMPT = new Set(['LCI', 'LCA', 'CRI', 'CRA', 'LIG', 'INCENTIVIZED_DEBENTURE']);
const taxRate = (days: number): number => (days <= 180 ? 0.225 : days <= 360 ? 0.2 : days <= 720 ? 0.175 : 0.15);
const percent = (v: number): string => `${v.toFixed(1).replace('.', ',')}% ao ano`;

export interface EstimateInput {
  subtype: string | null;
  name: string;
  value: number;
  cost: number | null;
  purchaseDay: string | null;
  dueDay: string | null;
}

export function estimateMaturity(p: EstimateInput, own: FixedTerms | null, source: FixedTerms | null, indexes: Indexes, today: string): Estimate | null {
  const due = p.dueDay;
  const terms = own ?? source;
  if (due === null || due < today || terms === null) return null;
  const start = p.purchaseDay ?? today;
  let gross: number;
  let assumption = '';
  if ('finalValue' in terms) gross = terms.finalValue;
  else {
    // A title that pays coupons on the way does not grow to one final sum, so only a typed value is shown for it.
    if (/juros semestrais/i.test(p.name)) return null;
    const rate = terms.rate / 100;
    let yearly: number;
    if (terms.kind === 'pre') yearly = rate;
    else {
      const index = indexOver(terms.kind === 'ipca' ? 'ipca' : 'cdi', indexes, today, due);
      if (index === null) return null;
      assumption = index.words;
      yearly = terms.kind === 'ipca' ? (1 + index.value / 100) * (1 + rate) - 1 : terms.kind === 'cdi' ? (index.value / 100) * rate : index.value / 100 + rate;
    }
    // A fixed rate is exact from what was paid; an index is only known up to today, so it grows from today's value.
    const fromCost = terms.kind === 'pre' && p.cost !== null && p.purchaseDay !== null;
    const years = Math.max(0, dayNumber(due) - dayNumber(fromCost ? p.purchaseDay! : today)) / 365.25;
    gross = Math.round((fromCost ? p.cost! : p.value) * (1 + yearly) ** years);
  }
  const gain = Math.max(0, gross - (p.cost ?? p.value));
  const net = EXEMPT.has(p.subtype ?? '') ? gross : gross - Math.round(gain * taxRate(dayNumber(due) - dayNumber(start)));
  return { gross, net, from: own === null ? 'source' : 'finalValue' in own ? 'informed' : 'owner', assumption };
}
