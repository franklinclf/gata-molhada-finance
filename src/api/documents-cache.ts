import type { Store } from '../store/store.ts';
import { tickersOf } from './quotes.ts';

/** The documents each real estate fund filed, as last read. No fetching here, so the views can use it. */
export const DOCUMENTS_KEY = 'fund_documents';

export interface FundDocument {
  id: number;
  /** The day it was delivered. */
  on: string;
  /** What it is about, as written: a month ("11/2026") or a day. */
  ref: string;
  title: string;
}

export interface FundFiles {
  /** Digits only; empty for a ticker that is not a fund in the CVM report. */
  cnpj: string;
  /** When the CNPJ was looked for, and when the documents were last read. */
  tried: string;
  at?: string;
  docs: FundDocument[];
}

export interface FundDocumentsView {
  funds: Array<{ code: string; page: string; at: string | null; docs: Array<FundDocument & { url: string }> }>;
}

export function readDocuments(store: Store): Record<string, FundFiles> {
  try {
    const value = JSON.parse(store.getSetting(DOCUMENTS_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, FundFiles>) : {};
  } catch {
    return {};
  }
}

const FNET = 'https://fnet.bmfbovespa.com.br/fnet/publico';

/** The funds of the owner's tickers, each with its page and its documents. */
export function documentsView(store: Store): FundDocumentsView {
  const all = readDocuments(store);
  return {
    funds: tickersOf(store).flatMap((code) => {
      const fund = all[code];
      if (!fund?.cnpj) return [];
      return [{ code, page: `${FNET}/abrirGerenciadorDocumentosCVM?cnpjFundo=${fund.cnpj}`, at: fund.at ?? null, docs: fund.docs.map((d) => ({ ...d, url: `${FNET}/exibirDocumento?id=${d.id}&cvm=true` })) }];
    }),
  };
}
