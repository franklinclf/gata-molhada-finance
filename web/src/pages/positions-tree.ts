import type { AllocationView, PositionAssignment } from '../api.ts';

export interface SubGroup {
  id: string;
  name: string;
  value: number;
  /** Share of the class. */
  pctOfClass: number;
  /** The target of this value inside its class, when the owner set one. */
  targetPct: number | null;
  positions: PositionAssignment[];
}

export interface ClassGroup {
  /** Null: positions with no class. */
  id: string | null;
  name: string;
  value: number;
  /** Share of everything the owner holds in positions. */
  pctOfTotal: number;
  /** Adjusted target in the analysis, or null for a class left outside and for positions with no class. */
  targetPct: number | null;
  /** Share of the analyzed portfolio, when the class is part of it. */
  analysedPct: number | null;
  outside: boolean;
  /** The class has divisions the positions can be grouped by. */
  dimensions: string[];
  subgroups: SubGroup[];
  /** Every position of the class, biggest first (the subgroups hold the same ones, split). */
  positions: PositionAssignment[];
}

export const NONE = 'Sem divisão';

/**
 * The positions grouped by class, and inside a class by the values of one division (by name: "Setor", "Indexador"), when asked.
 * A class that has no such division keeps its positions in one subgroup. Positions with no class come first, since that is what the owner has to fix.
 */
export function groupPositions(view: AllocationView, groupBy: string | null): ClassGroup[] {
  const total = view.positions.reduce((s, p) => s + p.value, 0);
  const bySize = (a: PositionAssignment, b: PositionAssignment) => b.value - a.value || a.name.localeCompare(b.name);
  const groups: ClassGroup[] = [];
  const loose = view.positions.filter((p) => p.classId === null).sort(bySize);
  if (loose.length > 0) {
    const value = loose.reduce((s, p) => s + p.value, 0);
    groups.push({ id: null, name: 'Sem classe', value, pctOfTotal: total > 0 ? (value / total) * 100 : 0, targetPct: null, analysedPct: null, outside: true, dimensions: [], subgroups: [{ id: 'all', name: 'Sem classe', value, pctOfClass: 100, targetPct: null, positions: loose }], positions: loose });
  }
  for (const c of view.classes) {
    const own = view.positions.filter((p) => p.classId === c.id).sort(bySize);
    if (own.length === 0 && c.value === 0) continue;
    const dimension = groupBy === null ? undefined : c.dimensions.find((d) => d.name === groupBy);
    let subgroups: SubGroup[];
    if (dimension === undefined) {
      subgroups = [{ id: 'all', name: c.name, value: c.value, pctOfClass: 100, targetPct: null, positions: own }];
    } else {
      const names = new Map(dimension.values.map((v) => [v.id, v]));
      const buckets = new Map<string, PositionAssignment[]>();
      for (const p of own) {
        const valueId = p.values.find((x) => x.dimensionId === dimension.id)?.valueId ?? null;
        const key = valueId !== null && names.has(valueId) ? valueId : '';
        buckets.set(key, [...(buckets.get(key) ?? []), p]);
      }
      subgroups = [...buckets.entries()]
        .map(([key, positions]): SubGroup => {
          const value = positions.reduce((s, p) => s + p.value, 0);
          const v = key === '' ? undefined : names.get(key);
          return { id: key === '' ? 'none' : key, name: v?.name ?? NONE, value, pctOfClass: c.value > 0 ? (value / c.value) * 100 : 0, targetPct: v?.targetPct ?? null, positions };
        })
        .sort((a, b) => Number(a.id === 'none') - Number(b.id === 'none') || b.value - a.value);
    }
    groups.push({
      id: c.id, name: c.name, value: c.value, pctOfTotal: total > 0 ? (c.value / total) * 100 : 0,
      targetPct: c.outside ? null : c.adjustedPct, analysedPct: c.outside ? null : c.pct, outside: c.outside,
      dimensions: c.dimensions.map((d) => d.name), subgroups, positions: own,
    });
  }
  return groups;
}

/** The names of the divisions any class has, in the order they are first met. */
export function dimensionNames(view: AllocationView): string[] {
  const names: string[] = [];
  for (const c of view.classes) for (const d of c.dimensions) if (!names.includes(d.name)) names.push(d.name);
  return names;
}

/** What a tile of the map is called: the ticker when the code is one, else the name the table shows (a fixed income code is a long number or an ISIN). */
export const tileName = (a: { code?: string | null | undefined; name: string }): string => (a.code && /^(?=.*[A-Z])[A-Z0-9.]{2,7}$/.test(a.code) ? a.code : a.name);
