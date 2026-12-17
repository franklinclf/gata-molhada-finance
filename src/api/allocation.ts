import { randomUUID } from 'node:crypto';
import { normalizeName } from '../core/names.ts';
import type { Store, StoredSourceInvestment } from '../store/store.ts';
import { activeInvestments, indexerOf } from './investments.ts';
import { stamp, type Stamped } from './stamp.ts';

export type AllocationResult<T = Record<string, never>> = { ok: true; value: T } | { ok: false; status: number; error: string };

/**
 * How the owner divides the portfolio, kept as one document in the settings: classes (Renda Fixa, Ações Brasil...), each with a
 * target share of the portfolio and any number of dimensions (sector, indexer, issuer, segment) whose values have a target share of the
 * class. A position lands in a class and takes one value per dimension, by the owner's choice or by default from what the source says.
 */
export interface PlanValue {
  id: string;
  name: string;
  /** Share of the class, 0 to 100. Null: no target. */
  targetPct: number | null;
  /** Other names that mean this value (for example "Selic" for a post-fixed value), so the default assignment finds it. */
  aliases: string[];
}

export type DimensionAuto = 'indexer' | 'issuer' | null;

export interface PlanDimension {
  id: string;
  name: string;
  /** What fills this dimension by default from the position itself. */
  auto: DimensionAuto;
  values: PlanValue[];
}

export interface PlanClass {
  id: string;
  name: string;
  /** Share of the analyzed portfolio, 0 to 100. */
  targetPct: number;
  /** The most this class can reach when a share is redistributed to it. Null: no limit. */
  capPct: number | null;
  /** Below this portfolio value (cents) the target is zero and its share goes to the other classes. Null: always active. */
  minWealth: number | null;
  /** Kept out of the analysis (the emergency reserve): its positions are neither counted nor compared. */
  outside: boolean;
  /** The family of position (`familyOf`) that lands here when the owner did not choose. */
  autoKind: string | null;
  dimensions: PlanDimension[];
}

export interface PositionChoice {
  /** The class the owner put it in. Null: owner says none (left out). Absent: by default. */
  classId?: string | null;
  /** Dimension id -> value id the owner chose; null: no value. Absent: by default. */
  values?: Record<string, string | null>;
}

export interface Plan {
  classes: PlanClass[];
  positions: Record<string, PositionChoice>;
}

const KEY = 'allocation_plan';
const MAX_CLASSES = 30;
const MAX_DIMENSIONS = 8;
const MAX_VALUES = 80;
const MAX_ALIASES = 10;
const MAX_NAME = 60;
const MAX_WEALTH = 100_000_000_000_00;

export function readPlan(store: Store): Plan {
  const raw = store.getSetting(KEY);
  if (raw === null) return { classes: [], positions: {} };
  try {
    const parsed = JSON.parse(raw) as Plan;
    return Array.isArray(parsed.classes) && typeof parsed.positions === 'object' && parsed.positions !== null ? parsed : { classes: [], positions: {} };
  } catch {
    return { classes: [], positions: {} };
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.trim().replace(/\s+/g, ' ');
  return name.length >= 1 && name.length <= MAX_NAME ? name : null;
}

function pct(v: unknown, field: string, nullable: boolean): { ok: true; value: number | null } | { ok: false; error: string } {
  if (v === null || v === undefined) return nullable ? { ok: true, value: null } : { ok: false, error: `${field} is required` };
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) return { ok: false, error: `${field} must be a number from 0 to 100` };
  return { ok: true, value: Math.round(v * 100) / 100 };
}

const idOf = (v: unknown): string => (typeof v === 'string' && /^[a-z0-9]{4,16}$/.test(v) ? v : randomUUID().replace(/-/g, '').slice(0, 8));

/** The document the owner sent, checked and cleaned: ids made for new items, duplicates refused, choices pointing at things that no longer exist dropped. */
export function parsePlan(body: unknown): AllocationResult<Plan> {
  const bad = (error: string): AllocationResult<Plan> => ({ ok: false, status: 400, error });
  if (!isRecord(body) || !Array.isArray(body.classes)) return bad('body must be { classes: [...], positions: {...} }');
  if (body.classes.length > MAX_CLASSES) return bad(`at most ${MAX_CLASSES} classes`);
  const classes: PlanClass[] = [];
  const classNames = new Set<string>();
  const usedIds = new Set<string>();
  const fresh = (v: unknown): string => {
    let id = idOf(v);
    while (usedIds.has(id)) id = idOf(null);
    usedIds.add(id);
    return id;
  };
  for (const rawClass of body.classes) {
    if (!isRecord(rawClass)) return bad('every class must be an object');
    const name = cleanName(rawClass.name);
    if (name === null) return bad(`a class name must be text of 1 to ${MAX_NAME} characters`);
    if (classNames.has(normalizeName(name))) return bad(`two classes are named "${name}"`);
    classNames.add(normalizeName(name));
    const target = pct(rawClass.targetPct ?? 0, 'targetPct', false);
    if (!target.ok) return bad(`${name}: ${target.error}`);
    const cap = pct(rawClass.capPct, 'capPct', true);
    if (!cap.ok) return bad(`${name}: ${cap.error}`);
    const min = rawClass.minWealth;
    if (min !== null && min !== undefined && (typeof min !== 'number' || !Number.isInteger(min) || min < 0 || min > MAX_WEALTH)) return bad(`${name}: minWealth must be whole cents or null`);
    const autoKind = typeof rawClass.autoKind === 'string' && rawClass.autoKind !== '' ? rawClass.autoKind : null;
    const dims = Array.isArray(rawClass.dimensions) ? rawClass.dimensions : [];
    if (dims.length > MAX_DIMENSIONS) return bad(`${name}: at most ${MAX_DIMENSIONS} dimensions`);
    const dimensions: PlanDimension[] = [];
    const dimNames = new Set<string>();
    for (const rawDim of dims) {
      if (!isRecord(rawDim)) return bad(`${name}: every dimension must be an object`);
      const dimName = cleanName(rawDim.name);
      if (dimName === null) return bad(`${name}: a dimension name must be text of 1 to ${MAX_NAME} characters`);
      if (dimNames.has(normalizeName(dimName))) return bad(`${name}: two dimensions are named "${dimName}"`);
      dimNames.add(normalizeName(dimName));
      const auto: DimensionAuto = rawDim.auto === 'indexer' || rawDim.auto === 'issuer' ? rawDim.auto : null;
      const rawValues = Array.isArray(rawDim.values) ? rawDim.values : [];
      if (rawValues.length > MAX_VALUES) return bad(`${name} / ${dimName}: at most ${MAX_VALUES} values`);
      const values: PlanValue[] = [];
      const valueNames = new Set<string>();
      for (const rawValue of rawValues) {
        if (!isRecord(rawValue)) return bad(`${name} / ${dimName}: every value must be an object`);
        const valueName = cleanName(rawValue.name);
        if (valueName === null) return bad(`${name} / ${dimName}: a value name must be text of 1 to ${MAX_NAME} characters`);
        if (valueNames.has(normalizeName(valueName))) return bad(`${name} / ${dimName}: two values are named "${valueName}"`);
        valueNames.add(normalizeName(valueName));
        const share = pct(rawValue.targetPct, 'targetPct', true);
        if (!share.ok) return bad(`${name} / ${dimName} / ${valueName}: ${share.error}`);
        const aliases = (Array.isArray(rawValue.aliases) ? rawValue.aliases : []).map(cleanName).filter((a): a is string => a !== null).slice(0, MAX_ALIASES);
        values.push({ id: fresh(rawValue.id), name: valueName, targetPct: share.value, aliases });
      }
      const sum = values.reduce((s, v) => s + (v.targetPct ?? 0), 0);
      if (sum > 100.005) return bad(`${name} / ${dimName}: the targets add up to ${Math.round(sum * 100) / 100}%, more than 100%`);
      dimensions.push({ id: fresh(rawDim.id), name: dimName, auto, values });
    }
    classes.push({ id: fresh(rawClass.id), name, targetPct: target.value ?? 0, capPct: cap.value, minWealth: min === undefined ? null : (min as number | null), outside: rawClass.outside === true, autoKind, dimensions });
  }
  const sum = classes.filter((c) => !c.outside).reduce((s, c) => s + c.targetPct, 0);
  if (sum > 100.005) return bad(`the class targets add up to ${Math.round(sum * 100) / 100}%, more than 100%`);

  const classIds = new Set(classes.map((c) => c.id));
  const dimById = new Map(classes.flatMap((c) => c.dimensions.map((d) => [d.id, d] as const)));
  const positions: Plan['positions'] = {};
  if (body.positions !== undefined && !isRecord(body.positions)) return bad('positions must be an object');
  for (const [key, rawChoice] of Object.entries((body.positions as Record<string, unknown> | undefined) ?? {})) {
    if (!isRecord(rawChoice) || key.length > 200) continue;
    const choice: PositionChoice = {};
    if (rawChoice.classId === null) choice.classId = null;
    else if (typeof rawChoice.classId === 'string' && classIds.has(rawChoice.classId)) choice.classId = rawChoice.classId;
    if (isRecord(rawChoice.values)) {
      const values: Record<string, string | null> = {};
      for (const [dimId, valueId] of Object.entries(rawChoice.values)) {
        const dim = dimById.get(dimId);
        if (!dim) continue;
        if (valueId === null) values[dimId] = null;
        else if (typeof valueId === 'string' && dim.values.some((v) => v.id === valueId)) values[dimId] = valueId;
      }
      if (Object.keys(values).length > 0) choice.values = values;
    }
    if (choice.classId !== undefined || choice.values !== undefined) positions[key] = choice;
  }
  return { ok: true, value: { classes, positions } };
}

export function savePlan(store: Store, body: unknown, now: Date): AllocationResult<{ plan: Plan }> {
  const parsed = parsePlan(body);
  if (!parsed.ok) return parsed;
  store.setSetting(KEY, JSON.stringify(parsed.value), now.toISOString());
  return { ok: true, value: { plan: parsed.value } };
}

/** The classes most portfolios start from, with no targets: the owner fills them in. */
export function starterPlan(): Plan {
  const make = (name: string, autoKind: string | null, outside = false, dimensions: PlanDimension[] = []): PlanClass => ({ id: randomUUID().replace(/-/g, '').slice(0, 8), name, targetPct: 0, capPct: null, minWealth: null, outside, autoKind, dimensions });
  const dim = (name: string, auto: DimensionAuto, values: string[] = []): PlanDimension => ({ id: randomUUID().replace(/-/g, '').slice(0, 8), name, auto, values: values.map((v) => ({ id: randomUUID().replace(/-/g, '').slice(0, 8), name: v, targetPct: null, aliases: v === 'CDI (pós-fixado)' ? ['CDI', 'Selic'] : v === 'IPCA+' ? ['IPCA'] : [] })) });
  return {
    classes: [
      make('Reserva de emergência', null, true),
      make('Renda Fixa', 'Renda fixa', false, [dim('Indexador', 'indexer', ['IPCA+', 'CDI (pós-fixado)', 'Prefixado']), dim('Emissor', 'issuer', ['Título Público', 'Título Bancário', 'Crédito Privado'])]),
      make('Ações Brasil', 'Ações', false, [dim('Setor', null)]),
      make('Internacional', 'BDRs'),
      make('Fundos Imobiliários', 'Fundos imobiliários', false, [dim('Segmento', null)]),
      make('Criptoativos', null),
    ],
    positions: {},
  };
}

/** The families of position a class can take by default. Coarser than `kindOf`: a Treasury bond and a CDB are both fixed income. */
export const FAMILIES = ['Renda fixa', 'Ações', 'Fundos imobiliários', 'BDRs', 'ETFs', 'Fundos', 'COE', 'Previdência', 'Outros'] as const;

export function familyOf(p: { type: string; subtype: string | null }): string {
  const sub = (p.subtype ?? '').toUpperCase();
  if (p.type === 'FIXED_INCOME') return 'Renda fixa';
  if (sub === 'REAL_ESTATE_FUND') return 'Fundos imobiliários';
  if (sub === 'STOCK') return 'Ações';
  if (sub === 'BDR') return 'BDRs';
  if (p.type === 'ETF' || sub === 'ETF') return 'ETFs';
  if (p.type === 'MUTUAL_FUND' || sub.endsWith('_FUND')) return 'Fundos';
  if (p.type === 'COE' || sub === 'COE') return 'COE';
  if (sub === 'PENSION') return 'Previdência';
  return 'Outros';
}

/** Who issues a fixed-income position: the Treasury (public), a bank, or a company (private credit). */
export function issuerOf(p: { type: string; subtype: string | null; name: string }): string | null {
  if (p.type !== 'FIXED_INCOME') return null;
  const sub = (p.subtype ?? '').toUpperCase();
  if (sub === 'TREASURY' || /tesouro/i.test(p.name)) return 'Título Público';
  if (['CDB', 'LCI', 'LCA', 'LC', 'LF', 'LIG', 'RDB'].includes(sub)) return 'Título Bancário';
  if (['CRI', 'CRA', 'DEBENTURE'].includes(sub)) return 'Crédito Privado';
  return null;
}

/**
 * The targets the owner set, adjusted for the portfolio's size: a class whose minimum value is not reached counts as zero, and what it
 * would hold is shared among the other classes in proportion to their own targets, never past a class's cap.
 */
export function adjustedTargets(classes: PlanClass[], wealth: number): Map<string, { pct: number; inactive: boolean; capped: boolean }> {
  const live = classes.filter((c) => !c.outside);
  const out = new Map<string, { pct: number; inactive: boolean; capped: boolean }>();
  for (const c of live) {
    const inactive = c.minWealth !== null && wealth < c.minWealth;
    out.set(c.id, { pct: inactive ? 0 : c.targetPct, inactive, capped: false });
  }
  let free = live.filter((c) => out.get(c.id)!.inactive).reduce((s, c) => s + c.targetPct, 0);
  for (let round = 0; round < 20 && free > 1e-9; round++) {
    const eligible = live.filter((c) => {
      const t = out.get(c.id)!;
      return !t.inactive && c.targetPct > 0 && (c.capPct === null || t.pct < c.capPct - 1e-9);
    });
    const weight = eligible.reduce((s, c) => s + c.targetPct, 0);
    if (eligible.length === 0 || weight <= 0) break;
    let used = 0;
    for (const c of eligible) {
      const t = out.get(c.id)!;
      const room = c.capPct === null ? Infinity : c.capPct - t.pct;
      const give = Math.min((free * c.targetPct) / weight, room);
      t.pct += give;
      used += give;
    }
    free -= used;
  }
  for (const c of live) {
    const t = out.get(c.id)!;
    t.capped = c.capPct !== null && !t.inactive && t.pct >= c.capPct - 1e-9;
  }
  return out;
}

export type Orientation = 'continue' | 'stop';

export interface ValueView {
  /** Null: positions of the class with no value in this dimension. */
  id: string | null;
  name: string;
  value: number;
  /** Share of the class. */
  pct: number;
  targetPct: number | null;
  /** What it lacks to reach its target share of the class, negative when above it. Null when it has no target. */
  gap: number | null;
  orientation: Orientation | null;
}

export interface DimensionView {
  id: string;
  name: string;
  auto: DimensionAuto;
  values: ValueView[];
}

export interface ClassView {
  id: string;
  name: string;
  outside: boolean;
  autoKind: string | null;
  capPct: number | null;
  minWealth: number | null;
  value: number;
  /** Share of the analyzed portfolio. */
  pct: number;
  /** What the owner set. */
  targetPct: number;
  /** What it is after the adjustment for the size of the portfolio. */
  adjustedPct: number;
  inactive: boolean;
  capped: boolean;
  targetValue: number;
  /** What it lacks to reach the adjusted target, negative when above it. */
  gap: number;
  orientation: Orientation | null;
  positionCount: number;
  dimensions: DimensionView[];
}

export interface PositionAssignment {
  key: string;
  name: string;
  institution: string;
  value: number;
  classId: string | null;
  /** Where the class came from: the owner's choice, the kind of position, or nothing. */
  classFrom: 'owner' | 'auto' | null;
  values: Array<{ dimensionId: string; valueId: string | null; from: 'owner' | 'auto' | null }>;
}

export interface PlanLine {
  /** Share of the amount that goes to this item. */
  amount: number;
  /** Share of the amount, 0 to 1. */
  share: number;
}

export interface ClassPlan extends PlanLine {
  classId: string;
  name: string;
  /** The class's share of the portfolio after the contribution. */
  afterPct: number;
  adjustedPct: number;
  dimensions: Array<{ id: string; name: string; lines: Array<PlanLine & { id: string; name: string }> }>;
}

export interface ContributionPlan {
  amount: number;
  classes: ClassPlan[];
  /** True when no class lacks anything: the amount was spread by the targets. */
  bySize: boolean;
}

export interface AllocationView extends Stamped {
  configured: boolean;
  /** The analyzed portfolio: positions in classes that are not left outside. */
  wealth: number;
  /** Positions in outside classes (the emergency reserve). */
  outside: number;
  /** Positions that landed in no class. They are not part of `wealth`. */
  unassigned: { count: number; value: number };
  /** Sum of the targets the owner set for the classes in the analysis. */
  targetSum: number;
  classes: ClassView[];
  positions: PositionAssignment[];
  /** The kinds of position the classes can take by default. */
  kinds: string[];
  plan: ContributionPlan | null;
}

/** Spreads `amount` over the lines in proportion to what each lacks. Nothing lacking: in proportion to `fallback`. */
function spread(amount: number, lacks: number[], fallback: number[]): number[] {
  const positive = lacks.map((l) => Math.max(0, l));
  const total = positive.reduce((s, v) => s + v, 0);
  const base = total > 0 ? positive : fallback;
  const sum = base.reduce((s, v) => s + v, 0);
  if (sum <= 0) return lacks.map(() => 0);
  const raw = base.map((v) => (amount * v) / sum);
  // Whole cents that add up to the amount: the rest goes to the largest share.
  const cents = raw.map((v) => Math.floor(v));
  let rest = amount - cents.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    if (base[i]! > 0) {
      cents[i]! += 1;
      rest -= 1;
    }
  }
  return cents;
}

export const MAX_PLAN_AMOUNT = 100_000_000_000;

export function allocationView(store: Store, now: Date, amount: number | null = null): AllocationView {
  const plan = readPlan(store);
  const accounts = store.listCanonicalAccounts();
  const positions = activeInvestments(store).visible;
  const keyOf = (p: StoredSourceInvestment) => `${p.sourceId}:${p.externalId}`;
  const classById = new Map(plan.classes.map((c) => [c.id, c]));

  const assignments: PositionAssignment[] = positions.map((p) => {
    const key = keyOf(p);
    const choice = plan.positions[key];
    let classId: string | null = null;
    let classFrom: PositionAssignment['classFrom'] = null;
    if (choice && choice.classId !== undefined) {
      classId = choice.classId === null || classById.has(choice.classId) ? choice.classId : null;
      classFrom = choice.classId === null ? null : 'owner';
    } else {
      const family = familyOf(p);
      const match = plan.classes.find((c) => c.autoKind === family);
      if (match) {
        classId = match.id;
        classFrom = 'auto';
      }
    }
    const cls = classId === null ? null : classById.get(classId)!;
    const values = (cls?.dimensions ?? []).map((d): PositionAssignment['values'][number] => {
      const chosen = choice?.values?.[d.id];
      if (chosen !== undefined) return { dimensionId: d.id, valueId: chosen, from: chosen === null ? null : 'owner' };
      const text = d.auto === 'indexer' ? indexerOf(p) : d.auto === 'issuer' ? issuerOf(p) : null;
      if (text !== null) {
        const wanted = normalizeName(text);
        const hit = d.values.find((v) => normalizeName(v.name) === wanted || v.aliases.some((a) => normalizeName(a) === wanted));
        if (hit) return { dimensionId: d.id, valueId: hit.id, from: 'auto' };
      }
      return { dimensionId: d.id, valueId: null, from: null };
    });
    return { key, name: p.name, institution: p.institution, value: p.balance, classId, classFrom, values };
  });

  const inAnalysis = assignments.filter((a) => a.classId !== null && !classById.get(a.classId)!.outside);
  const wealth = inAnalysis.reduce((s, a) => s + a.value, 0);
  const outside = assignments.filter((a) => a.classId !== null && classById.get(a.classId)!.outside).reduce((s, a) => s + a.value, 0);
  const unassigned = assignments.filter((a) => a.classId === null);
  const adjusted = adjustedTargets(plan.classes, wealth);

  const classes: ClassView[] = plan.classes.map((c) => {
    const own = assignments.filter((a) => a.classId === c.id);
    const value = own.reduce((s, a) => s + a.value, 0);
    const t = adjusted.get(c.id);
    const adjustedPct = c.outside ? 0 : (t?.pct ?? 0);
    const targetValue = Math.round((adjustedPct / 100) * wealth);
    const gap = targetValue - value;
    const dimensions = c.dimensions.map((d): DimensionView => {
      const sums = new Map<string | null, number>();
      for (const a of own) {
        const id = a.values.find((v) => v.dimensionId === d.id)?.valueId ?? null;
        sums.set(id, (sums.get(id) ?? 0) + a.value);
      }
      const rows: ValueView[] = d.values.map((v) => {
        const vv = sums.get(v.id) ?? 0;
        const targetShare = v.targetPct;
        const lack = targetShare === null ? null : Math.round((targetShare / 100) * value) - vv;
        return { id: v.id, name: v.name, value: vv, pct: value > 0 ? (vv / value) * 100 : 0, targetPct: targetShare, gap: lack, orientation: lack === null ? null : lack > 0 ? 'continue' : 'stop' };
      });
      const none = sums.get(null) ?? 0;
      if (none > 0) rows.push({ id: null, name: 'Sem valor', value: none, pct: value > 0 ? (none / value) * 100 : 0, targetPct: null, gap: null, orientation: null });
      return { id: d.id, name: d.name, auto: d.auto, values: rows };
    });
    return {
      id: c.id, name: c.name, outside: c.outside, autoKind: c.autoKind, capPct: c.capPct, minWealth: c.minWealth, value,
      pct: !c.outside && wealth > 0 ? (value / wealth) * 100 : 0,
      targetPct: c.targetPct, adjustedPct, inactive: t?.inactive ?? false, capped: t?.capped ?? false, targetValue, gap,
      orientation: c.outside ? null : value >= targetValue ? 'stop' : 'continue',
      positionCount: own.length, dimensions,
    };
  });

  let contribution: ContributionPlan | null = null;
  if (amount !== null && amount > 0) {
    const live = classes.filter((c) => !c.outside);
    const shares = spread(amount, live.map((c) => c.gap), live.map((c) => c.adjustedPct));
    const bySize = live.every((c) => c.gap <= 0);
    const newWealth = wealth + amount;
    contribution = {
      amount,
      bySize,
      classes: live.map((c, i): ClassPlan => {
        const alloc = shares[i]!;
        const dims = c.dimensions.map((d) => {
          const withTarget = d.values.filter((v) => v.id !== null && v.targetPct !== null);
          const parts = spread(alloc, withTarget.map((v) => v.gap ?? 0), withTarget.map((v) => v.targetPct ?? 0));
          return { id: d.id, name: d.name, lines: withTarget.map((v, j) => ({ id: v.id!, name: v.name, amount: parts[j]!, share: alloc > 0 ? parts[j]! / alloc : 0 })).filter((l) => l.amount > 0) };
        });
        return { classId: c.id, name: c.name, amount: alloc, share: amount > 0 ? alloc / amount : 0, afterPct: newWealth > 0 ? ((c.value + alloc) / newWealth) * 100 : 0, adjustedPct: c.adjustedPct, dimensions: dims.filter((d) => d.lines.length > 0) };
      }).filter((c) => c.amount > 0),
    };
  }

  return {
    ...stamp(accounts, now),
    configured: plan.classes.length > 0,
    wealth,
    outside,
    unassigned: { count: unassigned.length, value: unassigned.reduce((s, a) => s + a.value, 0) },
    targetSum: Math.round(plan.classes.filter((c) => !c.outside).reduce((s, c) => s + c.targetPct, 0) * 100) / 100,
    classes,
    positions: assignments.sort((a, b) => b.value - a.value),
    kinds: [...FAMILIES],
    plan: contribution,
  };
}
