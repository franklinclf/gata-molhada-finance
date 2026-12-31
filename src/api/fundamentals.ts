import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { eachKey, readChain, readHealth, type Source } from './sources.ts';
import { tickersOf } from './quotes.ts';
import { unzipFile } from './zip.ts';

/**
 * Indicators of each ticker. Fundamentus gives the whole market in two pages (no ticker is sent), fiis.com.br covers a fund it misses,
 * and the monthly reports the funds file with CVM give the book value of a quota when the other two are unavailable.
 */
export interface Fundamentals {
  /** Price over book value. */
  pvp: number;
  /** Book value of one unit, in cents; used for the ratio when no source gives it. */
  vp: number;
  /** What it paid in twelve months over its price, as a fraction. */
  dy: number;
  pl: number;
  /** Share of the area with no tenant, as a fraction. */
  vacancy: number;
}

export interface StoredFundamentals extends Partial<Fundamentals> {
  /** When an indicator was last read, and when the ticker was last asked about (some have none, like an ETF). */
  at: string;
  tried?: string;
  from: Partial<Record<keyof Fundamentals, string>>;
}

const KEY = 'fundamentals';
const REFRESH_AFTER_MS = 20 * 3_600_000;
/** An indicator not read again in this long is no longer shown. */
const KEEP_MS = 45 * 86_400_000;

export function readFundamentals(store: Store): Record<string, StoredFundamentals> {
  try {
    const value = JSON.parse(store.getSetting(KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, StoredFundamentals>) : {};
  } catch {
    return {};
  }
}

/** "1.234,56" or "9,79%" as a number (a percentage as a fraction); undefined for anything else. */
export function brNumber(text: string): number | undefined {
  const clean = text.trim();
  if (!/^-?[\d.]+(,\d+)?%?$/.test(clean)) return undefined;
  const value = Number(clean.replace('%', '').replaceAll('.', '').replace(',', '.'));
  // Rounded so 9,88% is 0.0988 and not 0.09880000000000001.
  return Number.isFinite(value) ? (clean.endsWith('%') ? Math.round(value * 1e6) / 1e8 : value) : undefined;
}

/** Values outside these are a page read wrong, not an asset. */
const within = (value: number | undefined, min: number, max: number): number | undefined => (value !== undefined && value >= min && value <= max ? value : undefined);
const ratios = (v: Partial<Fundamentals>): Partial<Fundamentals> => {
  const out: Partial<Fundamentals> = {};
  // A zero ratio is how a source writes "unknown".
  const pvp = within(v.pvp, 0.01, 100);
  const pl = within(v.pl, -1000, 1000);
  const dy = within(v.dy, 0, 1);
  const vacancy = within(v.vacancy, 0, 1);
  if (pvp !== undefined) out.pvp = pvp;
  if (pl !== undefined && pl !== 0) out.pl = pl;
  if (dy !== undefined) out.dy = dy;
  if (vacancy !== undefined) out.vacancy = vacancy;
  return out;
};

const cells = (html: string, tag: 'th' | 'td'): string[] => [...html.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim());

/** The table of a Fundamentus results page, by the names of its columns, so a moved column does not mislead. */
export function parseFundamentus(html: string): Record<string, Partial<Fundamentals>> {
  const header = cells(html, 'th');
  const column = (name: string): number => header.indexOf(name);
  const ticker = column('Papel');
  const pvp = column('P/VP');
  const dy = Math.max(column('Dividend Yield'), column('Div.Yield'));
  if (ticker < 0 || pvp < 0 || dy < 0) throw new Error('a tabela mudou');
  const pl = column('P/L');
  const vacancy = column('Vacância Média');
  const properties = column('Qtd de imóveis');
  const out: Record<string, Partial<Fundamentals>> = {};
  for (const row of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const c = cells(row, 'td');
    if (c.length < header.length) continue;
    const read = (at: number): number | undefined => (at < 0 ? undefined : brNumber(c[at]!));
    out[c[ticker]!] = ratios({ pvp: read(pvp)!, dy: read(dy)!, pl: read(pl)!, ...((read(properties) ?? 0) > 0 ? { vacancy: read(vacancy)! } : {}) });
  }
  if (Object.keys(out).length === 0) throw new Error('a tabela veio vazia');
  return out;
}

/** The indicators written in the summary of a fund page of fiis.com.br. */
export function parseFiis(html: string): Partial<Fundamentals> {
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const after = (label: RegExp): number | undefined => brNumber(label.exec(text)?.[1] ?? '');
  const out = ratios({ pvp: after(/P\/VP ([\d.,]+)/)!, dy: after(/DY 12m ([\d.,]+%)/)! });
  if (Object.keys(out).length === 0) throw new Error('a página mudou');
  return out;
}

/** One table of the CVM monthly report, as rows by column name. */
function cvmTable(zip: Uint8Array, year: number, name: string): Array<Record<string, string>> {
  const file = unzipFile(zip, `inf_mensal_fii_${name}_${year}.csv`);
  if (file === null) throw new Error('o arquivo da CVM mudou');
  const [header = '', ...lines] = file.toString('latin1').split(/\r?\n/);
  const names = header.split(';');
  return lines.filter((l) => l !== '').map((l) => Object.fromEntries(l.split(';').map((v, i) => [names[i]!, v])));
}

/** The CNPJ of each fund asked for, as the CVM report writes it, told by the ISIN. */
export function cvmFunds(zip: Uint8Array, year: number, tickers: readonly string[]): Map<string, string> {
  const wanted = new Map(tickers.filter((t) => t.endsWith('11')).map((t) => [t.slice(0, 4), t]));
  const funds = new Map<string, string>();
  for (const row of cvmTable(zip, year, 'geral')) {
    const ticker = wanted.get(/^BR(.{4})CTF/.exec(row.Codigo_ISIN ?? '')?.[1] ?? '');
    if (ticker) funds.set(row.CNPJ_Fundo_Classe!, ticker);
  }
  return funds;
}

/** The book value of a quota of each fund asked for, from the latest month of the CVM monthly report. */
export function parseCvm(zip: Uint8Array, year: number, tickers: readonly string[]): Record<string, Partial<Fundamentals>> {
  const funds = cvmFunds(zip, year, tickers);
  const latest = new Map<string, [string, number]>();
  for (const row of cvmTable(zip, year, 'complemento')) {
    const ticker = funds.get(row.CNPJ_Fundo_Classe!);
    const value = Number(row.Valor_Patrimonial_Cotas);
    if (ticker && value > 0 && row.Data_Referencia! >= (latest.get(ticker)?.[0] ?? '')) latest.set(ticker, [row.Data_Referencia!, value]);
  }
  return Object.fromEntries([...latest].map(([ticker, [, value]]) => [ticker, { vp: Math.round(value * 100) }]));
}

/** The CVM report of this year, or of the one before while this year's is not there yet. */
export async function cvmReport<T>(web: Web, now: Date, read: (zip: Uint8Array, year: number) => T): Promise<T> {
  const year = Number(localDay(now.toISOString()).slice(0, 4));
  const file = async (y: number) => read(await web.bytes(`https://dados.cvm.gov.br/dados/FII/DOC/INF_MENSAL/DADOS/inf_mensal_fii_${y}.zip`), y);
  return file(year).catch(() => file(year - 1));
}

export interface Web {
  text(url: string, encoding?: string): Promise<string>;
  bytes(url: string): Promise<Uint8Array>;
}

export function fundamentalSources(web: Web, now: Date): Array<Source<Fundamentals>> {
  const only = (all: Record<string, Partial<Fundamentals>>, keys: readonly string[]) => Object.fromEntries(keys.flatMap((k) => (all[k] ? [[k, all[k]]] : [])));
  return [
    {
      id: 'fundamentus',
      read: async (keys) => {
        const pages = await Promise.all(['fii_resultado.php', 'resultado.php'].map(async (page) => parseFundamentus(await web.text(`https://www.fundamentus.com.br/${page}`, 'latin1'))));
        return only({ ...pages[1], ...pages[0] }, keys);
      },
    },
    { id: 'fiis.com.br', read: (keys) => eachKey(keys.filter((k) => k.endsWith('11')), async (k) => {
      // No page is an answer: the ticker is not a fund they follow.
      const html = await web.text(`https://fiis.com.br/${k.toLowerCase()}/`).catch((e: unknown) => {
        if (e instanceof Error && e.message === 'HTTP 404') return null;
        throw e;
      });
      return html === null ? null : parseFiis(html);
    }) },
    {
      id: 'cvm',
      read: async (keys) => {
        if (!keys.some((k) => k.endsWith('11'))) return {};
        return cvmReport(web, now, (zip, year) => parseCvm(zip, year, keys));
      },
    },
  ];
}

/** Reads the indicators of the owner's tickers once a day. What no source gives keeps the value read before, for a while. */
export async function refreshFundamentals(store: Store, now: Date, web: Web): Promise<number> {
  const old = readFundamentals(store);
  const tickers = tickersOf(store);
  const due = tickers.filter((t) => !old[t] || now.getTime() - Date.parse(old[t].tried ?? old[t].at) >= REFRESH_AFTER_MS);
  if (due.length === 0) return 0;
  const found = await readChain(store, now, due, fundamentalSources(web, now), (ticker, v) => v.dy !== undefined && (v.pvp !== undefined || v.vp !== undefined || !ticker.endsWith('11')));
  // With every source down nothing is marked, so it is tried again in an hour.
  if (!Object.values(readHealth(store)).some((h) => h.okAt === now.toISOString())) return 0;
  const next = Object.fromEntries(tickers.flatMap((t): Array<[string, StoredFundamentals]> => {
    const before = old[t] && now.getTime() - Date.parse(old[t].at) < KEEP_MS ? old[t] : undefined;
    const read = found[t];
    const tried = due.includes(t) ? now.toISOString() : before?.tried;
    if (read) return [[t, { ...before, ...read.value, from: { ...before?.from, ...read.from }, at: now.toISOString(), tried: now.toISOString() }]];
    return [[t, { ...(before ?? { at: now.toISOString(), from: {} }), ...(tried ? { tried } : {}) }]];
  }));
  store.setSetting(KEY, JSON.stringify(next), now.toISOString());
  return Object.keys(found).length;
}
