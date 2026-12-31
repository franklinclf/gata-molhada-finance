import type { Store } from '../store/store.ts';
import { readChain } from './sources.ts';
import { TREASURY_KEY, readTreasury, type TreasuryTitle, type TreasuryType } from './treasury-cache.ts';

/**
 * Official daily prices of the Treasury titles, from the open data of Tesouro Transparente: one file with every price ever, so nothing of
 * the owner is sent. When it cannot be read, positions keep the value of the source.
 */
const URL = 'https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv';
const REFRESH_AFTER_MS = 12 * 3_600_000;

const TYPES: Record<string, TreasuryType> = {
  'Tesouro Selic': 'selic', 'Tesouro Prefixado': 'pre', 'Tesouro Prefixado com Juros Semestrais': 'pre-juros', 'Tesouro IPCA+': 'ipca',
  'Tesouro IPCA+ com Juros Semestrais': 'ipca-juros', 'Tesouro Renda+ Aposentadoria Extra': 'renda', 'Tesouro Educa+': 'educa',
};

const iso = (br: string): string => `${br.slice(6, 10)}-${br.slice(3, 5)}-${br.slice(0, 2)}`;

/** The latest price of each title still traded, and the one before it. */
export function parseTreasury(csv: string): TreasuryTitle[] {
  const [header = '', ...lines] = csv.split(/\r?\n/);
  const names = header.split(';');
  const [type, maturity, day, sell] = ['Tipo Titulo', 'Data Vencimento', 'Data Base', 'PU Venda Manha'].map((n) => names.indexOf(n));
  if ([type, maturity, day, sell].some((i) => i! < 0)) throw new Error('o arquivo do Tesouro mudou');
  // The two latest days of each title, whatever order the file is in.
  const latest = new Map<string, Array<[string, number]>>();
  let newest = '';
  for (const line of lines) {
    const c = line.split(';');
    const kind = TYPES[c[type!] ?? ''];
    const price = Number((c[sell!] ?? '').replace(',', '.')) * 100;
    if (!kind || !(price > 0)) continue;
    const on = iso(c[day!]!);
    const key = `${kind}|${iso(c[maturity!]!)}`;
    const two = latest.get(key) ?? [];
    two.push([on, price]);
    latest.set(key, two.sort((a, b) => b[0].localeCompare(a[0])).slice(0, 2));
    if (on > newest) newest = on;
  }
  const since = new Date(Date.parse(`${newest || '1970-01-01'}T00:00:00Z`) - 10 * 86_400_000).toISOString().slice(0, 10);
  const titles = [...latest].flatMap(([key, [last, before]]): TreasuryTitle[] => {
    const [kind, due] = key.split('|') as [TreasuryType, string];
    return last![0] >= since ? [{ type: kind, maturity: due, day: last![0], sell: last![1], before: before?.[1] ?? null }] : [];
  });
  if (titles.length === 0) throw new Error('o arquivo do Tesouro veio vazio');
  return titles;
}

/** Twice a day, and only for someone who holds a Treasury title. */
export async function refreshTreasury(store: Store, now: Date, get: (url: string) => Promise<string>): Promise<boolean> {
  if (!store.listSourceInvestments().some((p) => p.subtype === 'TREASURY')) return false;
  const old = readTreasury(store);
  if (old && now.getTime() - Date.parse(old.at) < REFRESH_AFTER_MS) return false;
  const found = await readChain<{ titles: TreasuryTitle[] }>(store, now, ['all'], [{ id: 'tesouro', read: async () => ({ all: { titles: parseTreasury(await get(URL)) } }) }], () => true);
  const titles = found.all?.value.titles;
  if (!titles) return false;
  store.setSetting(TREASURY_KEY, JSON.stringify({ at: now.toISOString(), titles }), now.toISOString());
  return true;
}
