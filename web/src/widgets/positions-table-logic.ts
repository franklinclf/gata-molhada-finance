import type { AllocationView, Orientation, PositionRow } from '../api.ts';

/** The columns the owner can show. The name and the menu of each row are always there. */
export const COLUMNS = [
  ['q', 'Quant.'],
  ['avg', 'Preço médio'],
  ['px', 'Preço atual'],
  ['mv', 'Variação'],
  ['ret', 'Rentabilidade'],
  ['res', 'Resultado'],
  ['cost', 'Aplicado'],
  ['val', 'Saldo'],
  ['inc', 'Proventos'],
  ['pvp', 'P/VP'],
  ['dy', 'DY 12m'],
  ['pl', 'P/L'],
  ['vac', 'Vacância'],
  ['pct', '% carteira'],
  ['ideal', '% ideal'],
  ['buy', 'Comprar?'],
  ['idx', 'Indexador'],
  ['due', 'Vencimento'],
] as const;
export type ColumnKey = (typeof COLUMNS)[number][0];
export const DEFAULT_COLUMNS: ColumnKey[] = ['q', 'avg', 'px', 'mv', 'ret', 'val', 'pvp', 'dy', 'pct', 'ideal', 'buy'];
/** What a phone shows until the owner picks columns: the balance and the result, which are what the owner opens the table for. */
export const PHONE_COLUMNS: ColumnKey[] = ['val', 'ret'];

/** The columns in the widget's settings (a comma list), in the table's order; unknown keys are dropped. Nothing saved gives the default of the screen size. */
export function columnsOf(saved: string | undefined, narrow = false): ColumnKey[] {
  if (saved === undefined || saved === '') return narrow ? PHONE_COLUMNS : DEFAULT_COLUMNS;
  const keys = new Set(saved.split(','));
  return COLUMNS.map(([key]) => key).filter((key) => keys.has(key));
}

export const GROUPINGS = [['kind', 'Tipo'], ['class', 'Classe'], ['institution', 'Instituição'], ['indexer', 'Indexador'], ['none', 'Nada']] as const;
export type Grouping = (typeof GROUPINGS)[number][0];

/** What the allocation plan says about a position: its ideal share of the whole portfolio and whether to keep buying it. */
export interface PlanFacts {
  /** Ideal value in cents, when a recommended asset with a weight covers the position. */
  ideal: number | null;
  /** `continue` or `stop` from the asset or its class; `avoid`: the adviser does not recommend it; `unlisted`: its class has a list and it is not on it. */
  buy: Orientation | 'avoid' | 'unlisted' | null;
  classId: string | null;
  className: string | null;
}

/**
 * The plan's facts for each position, by id. A recommended asset's target value is split among the positions that hold it, in proportion
 * to what each holds. A position on no list follows its class, unless the class has a list (then it is outside it).
 */
export function planFacts(view: AllocationView | null): Map<string, PlanFacts> {
  const out = new Map<string, PlanFacts>();
  if (!view) return out;
  const classes = new Map(view.classes.map((c) => [c.id, c]));
  for (const a of view.positions) {
    const c = a.classId === null ? undefined : classes.get(a.classId);
    if (!c) {
      out.set(a.key, { ideal: null, buy: null, classId: null, className: null });
      continue;
    }
    const asset = a.asset ? c.assets.find((x) => x.id === a.asset!.id) : undefined;
    const hasList = c.assets.some((x) => x.status === 'recommended');
    let ideal: number | null = null;
    let buy: PlanFacts['buy'] = c.outside ? null : c.orientation;
    if (asset?.status === 'avoid') buy = 'avoid';
    else if (asset?.status === 'recommended') {
      buy = asset.orientation ?? buy;
      if (asset.targetValue !== null) ideal = asset.value > 0 ? Math.round((asset.targetValue * a.value) / asset.value) : asset.targetValue;
    } else if (!asset && hasList && !c.outside) buy = 'unlisted';
    out.set(a.key, { ideal, buy, classId: c.id, className: c.name });
  }
  return out;
}

export interface PositionGroup {
  key: string;
  label: string;
  positions: PositionRow[];
  value: number;
  /** Of the positions with a known cost. */
  cost: number;
  result: number;
  income: number;
  /** Ideal value of the group's positions that have one. Null when none has. */
  ideal: number | null;
}

const keyOf = (p: PositionRow, by: Grouping, facts: Map<string, PlanFacts>): [string, string] => {
  if (by === 'institution') return [p.institution, p.institution];
  if (by === 'indexer') return [p.indexer, p.indexer];
  if (by === 'class') {
    const f = facts.get(p.id);
    return f?.classId ? [f.classId, f.className ?? ''] : ['', 'Sem classe'];
  }
  if (by === 'none') return ['all', 'Todas'];
  return [p.kind, p.kind];
};

export function groupPositions(positions: PositionRow[], by: Grouping, facts: Map<string, PlanFacts>): PositionGroup[] {
  const groups = new Map<string, PositionGroup>();
  for (const p of positions) {
    const [key, label] = keyOf(p, by, facts);
    const g = groups.get(key) ?? { key, label, positions: [], value: 0, cost: 0, result: 0, income: 0, ideal: null };
    g.positions.push(p);
    g.value += p.value;
    if (p.cost !== null && p.result !== null && !p.liquid) {
      g.cost += p.cost;
      g.result += p.result;
    }
    g.income += p.income;
    const ideal = facts.get(p.id)?.ideal ?? null;
    if (ideal !== null) g.ideal = (g.ideal ?? 0) + ideal;
    groups.set(key, g);
  }
  // Positions with no class go last, the rest by size.
  return [...groups.values()].sort((a, b) => Number(a.key === '' && by === 'class') - Number(b.key === '' && by === 'class') || b.value - a.value);
}

export const unitPrice = (p: PositionRow): number | null => (p.quantity !== null && p.quantity > 0 ? Math.round(p.value / p.quantity) : null);
export const averagePrice = (p: PositionRow): number | null => (p.cost !== null && p.quantity !== null && p.quantity > 0 && !p.liquid ? Math.round(p.cost / p.quantity) : null);
export const returnOf = (p: PositionRow): number | null => (p.result !== null && p.cost !== null && p.cost > 0 && !p.liquid ? p.result / p.cost : null);

/** What a column sorts by; null values go last whatever the direction. */
export function sortValue(p: PositionRow, key: string, facts: Map<string, PlanFacts>): number | string | null {
  switch (key) {
    case 'name': return p.name.toLocaleLowerCase('pt-BR');
    case 'q': return p.quantity;
    case 'avg': return averagePrice(p);
    case 'px': return unitPrice(p);
    case 'mv': return p.priceChange;
    case 'ret': return returnOf(p);
    case 'res': return p.liquid ? null : p.result;
    case 'cost': return p.liquid ? null : p.cost;
    case 'val':
    case 'pct': return p.value;
    case 'inc': return p.income;
    case 'pvp': return p.indicators?.pvp ?? null;
    case 'dy': return p.indicators?.dy ?? null;
    case 'pl': return p.indicators?.pl ?? null;
    case 'vac': return p.indicators?.vacancy ?? null;
    case 'ideal': return facts.get(p.id)?.ideal ?? null;
    case 'buy': {
      const b = facts.get(p.id)?.buy ?? null;
      return b === null ? null : b === 'continue' ? 0 : b === 'stop' ? 1 : b === 'unlisted' ? 2 : 3;
    }
    case 'idx': return p.indexer.toLocaleLowerCase('pt-BR');
    case 'due': return p.dueDay;
    default: return p.value;
  }
}

export function sortPositions(positions: PositionRow[], key: string, dir: 'asc' | 'desc', facts: Map<string, PlanFacts>): PositionRow[] {
  return [...positions].sort((a, b) => {
    const x = sortValue(a, key, facts);
    const y = sortValue(b, key, facts);
    if (x === null && y === null) return b.value - a.value;
    if (x === null) return 1;
    if (y === null) return -1;
    const c = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y), 'pt-BR') : x - y;
    return (dir === 'asc' ? c : -c) || b.value - a.value;
  });
}
