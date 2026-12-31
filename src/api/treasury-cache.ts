import type { Store, StoredSourceInvestment } from '../store/store.ts';

/** The last official price of each Treasury title, and how it values the positions. No fetching here, so the views can use it. */
export const TREASURY_KEY = 'treasury_prices';

export type TreasuryType = 'selic' | 'pre' | 'pre-juros' | 'ipca' | 'ipca-juros' | 'renda' | 'educa';

export interface TreasuryTitle {
  type: TreasuryType;
  maturity: string;
  /** The day of the price. */
  day: string;
  /** What the Treasury pays for one title sold back, in cents (not rounded), and the same on the business day before. */
  sell: number;
  before: number | null;
}

export interface TreasuryPrices {
  at: string;
  titles: TreasuryTitle[];
}

export function readTreasury(store: Store): TreasuryPrices | null {
  try {
    const value = JSON.parse(store.getSetting(TREASURY_KEY) || 'null') as TreasuryPrices | null;
    return value !== null && Array.isArray(value.titles) ? value : null;
  } catch {
    return null;
  }
}

/** Which kind of title a name says, in the words of the Treasury or of the market codes; null when it does not say. */
export function treasuryType(name: string): TreasuryType | null {
  const text = name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
  const coupons = /JUROS|SEMESTR/.test(text);
  if (/RENDA\s*\+/.test(text)) return 'renda';
  if (/EDUCA\s*\+/.test(text)) return 'educa';
  if (/SELIC|\bLFT\b/.test(text)) return 'selic';
  if (/IPCA|NTN-?B/.test(text)) return coupons || (/NTN-?B(?![\s-]*PRINC)/.test(text) && !/PRINC/.test(text)) ? 'ipca-juros' : 'ipca';
  if (/PREFIXADO|\bLTN\b|NTN-?F/.test(text)) return coupons || /NTN-?F/.test(text) ? 'pre-juros' : 'pre';
  return null;
}

/** The title of a position: the same kind and maturity (or the year in the name, without one). Null unless exactly one fits. */
export function titleOf(position: { name: string; dueDate: string | null }, titles: readonly TreasuryTitle[]): TreasuryTitle | null {
  const type = treasuryType(position.name);
  if (type === null) return null;
  const year = /\b(20\d{2})\b/.exec(position.name)?.[1];
  const fits = titles.filter((t) => t.type === type && (position.dueDate !== null ? t.maturity === position.dueDate.slice(0, 10) : t.maturity.slice(0, 4) === year));
  return fits.length === 1 ? fits[0]! : null;
}

/** A source may count something other than titles as the quantity, so a price that moves the value more than this is not used. */
const PLAUSIBLE = 0.15;

/** The price of a Treasury position by the official one; null when it has none that makes sense for it. */
export function treasuryValue(position: StoredSourceInvestment, titles: readonly TreasuryTitle[]): { balance: number; day: string; change: number | null } | null {
  if (position.subtype !== 'TREASURY' || !position.quantity || position.quantity <= 0 || position.balance <= 0) return null;
  const title = titleOf(position, titles);
  if (!title || (position.referenceDate !== null && title.day < position.referenceDate)) return null;
  const balance = Math.round(title.sell * position.quantity);
  if (Math.abs(balance - position.balance) / position.balance > PLAUSIBLE) return null;
  return { balance, day: title.day, change: title.before ? title.sell / title.before - 1 : null };
}
