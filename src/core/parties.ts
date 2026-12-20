import { createHash } from 'node:crypto';

/** One side of a payment. The document is kept as a hash (to tell people apart) and its last four digits (to show). */
export interface Party {
  name: string | null;
  hash: string | null;
  last4: string | null;
  /** CPF means a person and CNPJ a company. */
  kind: 'person' | 'company' | null;
}

/** What a source says about a transaction besides amount and text. Absent fields are null. */
export interface Parties {
  /** The kind of operation the source reports (PIX, TED, BOLETO ...). */
  operation: string | null;
  /** Merchant category code of a card purchase. */
  mcc: string | null;
  payer: Party | null;
  receiver: Party | null;
  /** The original amount of a purchase made in another currency. */
  foreign?: ForeignAmount | null;
  /** The card bill the issuer put the charge on (its id), once it is on one. */
  billId?: string | null;
  /** The due month (YYYY-MM) of the bill the issuer expects the charge to land on. */
  billForecast?: string | null;
}

/** What a purchase in another currency cost in that currency. */
export interface ForeignAmount {
  currency: string;
  /** Absolute amount in minor units (cents) of `currency`. */
  amount: number;
  /** False when the source gave no amount in reais, so the transaction amount is the foreign number as it came. */
  converted: boolean;
}

/** A hash made from a masked document starts with this, so it is never taken for the hash of a full document (it is not stored apart: the prefix says it). */
export const MASKED_PREFIX = 'm_';
export const isMaskedHash = (hash: string): boolean => hash.startsWith(MASKED_PREFIX);

/**
 * A party from a name and a document as written by the source ("123.456.789-00"). A document the source masks ("***.456.789-**", which AUVP
 * does) still tells people apart by the digits that show, as long as there are six of them; it keeps no last four digits, and its hash is of
 * another kind (`isMaskedHash`), so the app learns who the owner is separately for each kind. Null when there is neither a name nor a usable document.
 */
export function partyFrom(name: string | null, document: string | null, type: string | null = null): Party | null {
  const digits = (document ?? '').replace(/\D/g, '');
  const masked = /[*•]/.test(document ?? '');
  const usable = masked ? digits.length >= 6 : digits.length >= 11;
  if (name === null && !usable) return null;
  const kind: Party['kind'] = type === 'CNPJ' || (!masked && digits.length === 14) ? 'company' : type === 'CPF' || (!masked && digits.length === 11) ? 'person' : null;
  if (masked) return { name, hash: usable ? `${MASKED_PREFIX}${createHash('sha256').update(`gmf-document-masked:${kind ?? ''}:${digits}`).digest('hex').slice(0, 22)}` : null, last4: null, kind };
  return {
    name,
    hash: usable ? createHash('sha256').update(`gmf-document:${digits}`).digest('hex').slice(0, 24) : null,
    last4: usable ? digits.slice(-4) : null,
    kind,
  };
}

/** Parties from the fields a source sends, or undefined when it sent none (so records without them stay as they were). */
export function partiesFrom(input: { operation: string | null; mcc: string | null; payer: Party | null; receiver: Party | null; foreign?: ForeignAmount | null; billId?: string | null; billForecast?: string | null }): Parties | undefined {
  return input.operation === null && input.mcc === null && input.payer === null && input.receiver === null && !input.foreign && !input.billId && !input.billForecast ? undefined : input;
}

/** Statement lines read from a PDF carry the id of their bill with this prefix. */
export const PDF_BILL_PREFIX = 'pdfbill_';

/** A PDF line the previous bill already discounted names that bill by month (`billForecast`), which wins over the bill the line is printed on. */
export function namesEarlierBill(parties: Pick<Parties, 'billId' | 'billForecast'> | undefined): boolean {
  return Boolean(parties?.billForecast) && Boolean(parties?.billId?.startsWith(PDF_BILL_PREFIX));
}
