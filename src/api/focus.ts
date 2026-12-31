import type { Store } from '../store/store.ts';
import { readChain } from './sources.ts';

/**
 * What the market expects for the years ahead: the median of the Focus survey of the Banco Central, from its open data. It is used to
 * estimate titles that follow the IPCA or the CDI; without it the last twelve months are repeated. Nothing of the owner is sent.
 */
const KEY = 'focus_expectations';
const REFRESH_AFTER_MS = 24 * 3_600_000;
/** A survey older than this is not used. */
const KEEP_MS = 45 * 86_400_000;
/** The CDI runs about this far below the Selic target, in points. */
const CDI_BELOW_SELIC = 0.1;

/** A yearly percentage by calendar year. */
export type ByYear = Record<string, number>;

interface Cache {
  at: string;
  /** The IPCA of each year. */
  ipca: ByYear;
  /** The Selic target at the end of each year. */
  selic: ByYear;
}

/** Yearly indexes expected for the years ahead. */
export interface Ahead {
  ipca: ByYear;
  cdi: ByYear;
}

export const focusUrl = (indicator: 'IPCA' | 'Selic'): string =>
  `https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais?$top=20&$format=json&$orderby=Data%20desc&$filter=Indicador%20eq%20'${indicator}'%20and%20baseCalculo%20eq%200`;

/** The medians of the latest survey in an answer, by the year they are about; null when it is not the expected shape. */
export function parseFocus(text: string): ByYear | null {
  const rows = (JSON.parse(text) as { value?: unknown }).value;
  if (!Array.isArray(rows)) return null;
  const valid = (rows as Array<{ Data?: unknown; DataReferencia?: unknown; Mediana?: unknown }>).filter(
    (r): r is { Data: string; DataReferencia: string; Mediana: number } =>
      typeof r.Data === 'string' && typeof r.DataReferencia === 'string' && /^\d{4}$/.test(r.DataReferencia) && typeof r.Mediana === 'number' && r.Mediana > -10 && r.Mediana < 100,
  );
  const latest = valid.reduce((day, r) => (r.Data > day ? r.Data : day), '');
  const out = Object.fromEntries(valid.filter((r) => r.Data === latest).map((r) => [r.DataReferencia, r.Mediana]));
  return Object.keys(out).length > 0 ? out : null;
}

function readCache(store: Store): Cache | null {
  try {
    const value = JSON.parse(store.getSetting(KEY) || 'null') as Cache | null;
    return value !== null && typeof value.at === 'string' && value.ipca !== null && value.selic !== null ? value : null;
  } catch {
    return null;
  }
}

export async function refreshFocus(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<boolean> {
  const old = readCache(store);
  if (old && now.getTime() - Date.parse(old.at) < REFRESH_AFTER_MS) return false;
  const found = await readChain<Omit<Cache, 'at'>>(store, now, ['all'], [{
    id: 'focus',
    read: async () => {
      const [ipca, selic] = await Promise.all((['IPCA', 'Selic'] as const).map(async (i) => parseFocus(await get(focusUrl(i)))));
      if (!ipca || !selic) throw new Error('a resposta do Focus mudou');
      return { all: { ipca, selic } };
    },
  }], () => true);
  if (!found.all) return false;
  store.setSetting(KEY, JSON.stringify({ at: now.toISOString(), ...found.all.value }), now.toISOString());
  return true;
}

/**
 * The expected IPCA and CDI of each year. The CDI of a year is taken half way between the Selic it starts at (`cdiNow` for the first one,
 * a yearly percentage) and the one it ends at. Null without a recent survey.
 */
export function expectedIndexes(store: Store, now: Date, cdiNow: number | null): Ahead | null {
  const cache = readCache(store);
  if (!cache || cdiNow === null || now.getTime() - Date.parse(cache.at) > KEEP_MS) return null;
  let start = cdiNow + CDI_BELOW_SELIC;
  const cdi: ByYear = {};
  for (const year of Object.keys(cache.selic).sort()) {
    const end = cache.selic[year]!;
    cdi[year] = (start + end) / 2 - CDI_BELOW_SELIC;
    start = end;
  }
  return { ipca: cache.ipca, cdi };
}
