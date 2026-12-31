import type { Store } from '../store/store.ts';
import { DOCUMENTS_KEY, readDocuments, type FundDocument, type FundFiles } from './documents-cache.ts';
import { cvmFunds, cvmReport, type Web } from './fundamentals.ts';
import { tickersOf } from './quotes.ts';
import { eachKey, readChain } from './sources.ts';

/**
 * What each real estate fund files in Fundos.NET (reports, notices, meetings). The fund is asked for by its CNPJ, which the CVM monthly
 * report gives for the ISIN. Both are public; only the CNPJ of the funds is sent. What cannot be read keeps what was read before.
 */
const REFRESH_AFTER_MS = 12 * 3_600_000;
const LOOK_AGAIN_MS = 24 * 3_600_000;
const SHOWN = 15;

export const documentsUrl = (cnpj: string): string =>
  `https://fnet.bmfbovespa.com.br/fnet/publico/pesquisarGerenciadorDocumentosDados?d=1&s=0&l=${SHOWN}&tipoFundo=1&cnpjFundo=${cnpj}&o%5B0%5D%5BdataEntrega%5D=desc`;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The documents in an answer of Fundos.NET, without the replaced and cancelled ones; null when it is not the expected shape. */
export function parseDocuments(answer: string): FundDocument[] | null {
  const rows = (JSON.parse(answer) as { data?: unknown }).data;
  if (!Array.isArray(rows)) return null;
  return (rows as Array<Record<string, unknown>>).flatMap((row) => {
    const delivered = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(text(row.dataEntrega));
    const category = text(row.categoriaDocumento);
    if (typeof row.id !== 'number' || !delivered || !category || text(row.status) !== 'AC') return [];
    const kind = text(row.tipoDocumento);
    const about = text(row.especieDocumento);
    const title = category === 'Assembleia' ? [kind ? `Assembleia (${kind})` : category, about].filter(Boolean).join(': ') : kind || category;
    return [{ id: row.id, on: `${delivered[3]}-${delivered[2]}-${delivered[1]}`, ref: text(row.dataReferencia).split(' ')[0]!, title }];
  });
}

export async function refreshDocuments(store: Store, now: Date, web: Web): Promise<number> {
  const old = readDocuments(store);
  const tickers = tickersOf(store).filter((t) => t.endsWith('11'));
  const all: Record<string, FundFiles> = Object.fromEntries(tickers.flatMap((t) => (old[t] ? [[t, old[t]]] : [])));
  const save = () => store.setSetting(DOCUMENTS_KEY, JSON.stringify(all), now.toISOString());

  const unknown = tickers.filter((t) => !all[t]?.cnpj && (!all[t] || now.getTime() - Date.parse(all[t].tried) >= LOOK_AGAIN_MS));
  if (unknown.length > 0) {
    let answered = false;
    const found = await readChain<{ cnpj: string }>(store, now, unknown, [{
      id: 'cvm-cadastro',
      read: async (keys) => {
        const funds = await cvmReport(web, now, (zip, year) => cvmFunds(zip, year, keys));
        answered = true;
        return Object.fromEntries([...funds].map(([cnpj, ticker]) => [ticker, { cnpj: cnpj.replace(/\D/g, '') }]));
      },
    }], () => true);
    // With the report unread nothing is marked, so it is tried again in an hour.
    if (answered) {
      for (const t of unknown) all[t] = { cnpj: found[t]?.value.cnpj ?? '', tried: now.toISOString(), docs: [] };
      save();
    }
  }

  const due = tickers.filter((t) => all[t]?.cnpj && (!all[t].at || now.getTime() - Date.parse(all[t].at) >= REFRESH_AFTER_MS));
  const read = await readChain<{ docs: FundDocument[] }>(store, now, due, [{
    id: 'fnet',
    read: (keys) => eachKey(keys, async (ticker) => {
      const docs = parseDocuments(await web.text(documentsUrl(all[ticker]!.cnpj)));
      if (docs === null) throw new Error('a resposta do Fundos.NET mudou');
      return { docs };
    }),
  }], () => true);
  for (const [t, f] of Object.entries(read)) all[t] = { ...all[t]!, at: now.toISOString(), docs: f.value.docs! };
  const got = Object.keys(read).length;
  if (got > 0) save();
  return got;
}
