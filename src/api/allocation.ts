import { readQuotes } from './quote-cache.ts';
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

export type AssetStatus = 'recommended' | 'approved' | 'avoid';

/** One security the owner's adviser has an opinion on: part of the recommended portfolio with a target weight, on the approved list, or not recommended. */
export interface PlanAsset {
  id: string;
  classId: string;
  /** Ticker or code, upper case without spaces. A position matches when its code is this or its name has it as a word. */
  code: string;
  name: string | null;
  status: AssetStatus;
  /** Share of the class the recommended portfolio gives it, 0 to 100. Null: none. */
  weightPct: number | null;
  /** The value of each dimension of its class (a position of it takes these unless the owner chose otherwise). */
  values: Record<string, string>;
}

export interface Plan {
  classes: PlanClass[];
  positions: Record<string, PositionChoice>;
  assets?: PlanAsset[];
}

const KEY = 'allocation_plan';
const MAX_CLASSES = 30;
const MAX_DIMENSIONS = 8;
const MAX_VALUES = 80;
const MAX_ALIASES = 10;
const MAX_ASSETS = 400;
const MAX_NAME = 60;
const MAX_WEALTH = 100_000_000_000_00;

export function readPlan(store: Store): Plan {
  const raw = store.getSetting(KEY);
  if (raw === null) return { classes: [], positions: {}, assets: [] };
  try {
    const parsed = JSON.parse(raw) as Plan;
    return Array.isArray(parsed.classes) && typeof parsed.positions === 'object' && parsed.positions !== null ? { ...parsed, assets: Array.isArray(parsed.assets) ? parsed.assets : [] } : { classes: [], positions: {}, assets: [] };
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
  const assets: PlanAsset[] = [];
  const rawAssets = body.assets === undefined ? [] : body.assets;
  if (!Array.isArray(rawAssets)) return bad('assets must be a list');
  if (rawAssets.length > MAX_ASSETS) return bad(`at most ${MAX_ASSETS} assets`);
  const seenCodes = new Set<string>();
  for (const raw of rawAssets) {
    if (!isRecord(raw)) return bad('every asset must be an object');
    const classId = typeof raw.classId === 'string' && classIds.has(raw.classId) ? raw.classId : null;
    if (classId === null) continue;
    const code = typeof raw.code === 'string' ? raw.code.toUpperCase().replace(/\s+/g, '') : '';
    if (!/^[A-Z0-9.\-]{1,20}$/.test(code)) return bad(`"${String(raw.code)}" is not a valid asset code`);
    if (seenCodes.has(`${classId}:${code}`)) return bad(`${code} is listed twice in the same class`);
    seenCodes.add(`${classId}:${code}`);
    const status: AssetStatus = raw.status === 'recommended' || raw.status === 'avoid' ? raw.status : 'approved';
    const weight = pct(raw.weightPct, 'weightPct', true);
    if (!weight.ok) return bad(`${code}: ${weight.error}`);
    const values: Record<string, string> = {};
    if (isRecord(raw.values)) {
      for (const [dimId, valueId] of Object.entries(raw.values)) {
        const dim = dimById.get(dimId);
        if (dim && typeof valueId === 'string' && dim.values.some((v) => v.id === valueId) && classes.find((c) => c.id === classId)!.dimensions.includes(dim)) values[dimId] = valueId;
      }
    }
    assets.push({ id: fresh(raw.id), classId, code, name: cleanName(raw.name), status, weightPct: status === 'recommended' ? weight.value : null, values });
  }
  for (const c of classes) {
    const sumWeights = assets.filter((a) => a.classId === c.id && a.status === 'recommended').reduce((t, a) => t + (a.weightPct ?? 0), 0);
    if (sumWeights > 100.005) return bad(`${c.name}: the weights of the recommended assets add up to ${Math.round(sumWeights * 100) / 100}%, more than 100%`);
  }
  return { ok: true, value: { classes, positions, assets } };
}

export function savePlan(store: Store, body: unknown, now: Date): AllocationResult<{ plan: Plan }> {
  const parsed = parsePlan(body);
  if (!parsed.ok) return parsed;
  store.setSetting(KEY, JSON.stringify(parsed.value), now.toISOString());
  return { ok: true, value: { plan: parsed.value } };
}

export interface ImportReport {
  added: number;
  updated: number;
  /** Lines that were not read, with the reason. */
  skipped: string[];
  /** Values created in the dimension because the list named them. */
  createdValues: string[];
}

const HEADER_WORDS = new Set(['ativo', 'ativos', 'codigo', 'ticker', 'papel', 'titulo']);

function statusOf(text: string): AssetStatus | null {
  const t = normalizeName(text);
  if (/nao recomend|evitar|evite|avoid|fora da carteira/.test(t)) return 'avoid';
  if (/recomend/.test(t)) return 'recommended';
  if (/aprovad/.test(t)) return 'approved';
  return null;
}

/**
 * Reads a pasted list of assets (a table copied from the adviser's report): one asset per line, fields split by tab, `;` or `|`. The
 * first field is the code. The other fields are told apart by what they look like: a number with % is the weight in the class, a word
 * about being recommended, approved or not recommended is the status, an amount in R$ is ignored, and any other text is the value of
 * `dimensionId` (the sector of a stock, the segment of a real estate fund), created in that dimension when it is new.
 */
export function importAssets(store: Store, body: unknown, now: Date): AllocationResult<{ plan: Plan; report: ImportReport }> {
  const bad = (error: string): AllocationResult<{ plan: Plan; report: ImportReport }> => ({ ok: false, status: 400, error });
  if (!isRecord(body) || typeof body.classId !== 'string' || typeof body.text !== 'string') return bad('body must be { classId, text, dimensionId? }');
  if (body.text.length > 200_000) return bad('the text is too long');
  const plan = structuredClone(readPlan(store));
  const cls = plan.classes.find((c) => c.id === body.classId);
  if (!cls) return bad('classId must be one of your classes');
  const dimension = body.dimensionId === undefined || body.dimensionId === null ? null : cls.dimensions.find((d) => d.id === body.dimensionId);
  if (dimension === undefined) return bad('dimensionId must be a division of that class');
  const report: ImportReport = { added: 0, updated: 0, skipped: [], createdValues: [] };
  const assets = plan.assets ?? [];
  plan.assets = assets;
  const lines = body.text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  for (const [index, line] of lines.entries()) {
    const fields = line.split(/\t|;|\|/).map((f) => f.trim()).filter((f) => f !== '');
    const first = fields[0] ?? '';
    if (index === 0 && HEADER_WORDS.has(normalizeName(first))) continue;
    const code = first.toUpperCase();
    if (!/^[A-Z0-9.\-]{1,20}$/.test(code)) {
      report.skipped.push(`${line.slice(0, 40)}: o primeiro campo não parece um código de ativo`);
      continue;
    }
    let status: AssetStatus | null = null;
    let weight: number | null = null;
    let valueName: string | null = null;
    for (const field of fields.slice(1)) {
      const word = statusOf(field);
      if (word !== null) {
        status = word;
        continue;
      }
      if (/^r\$/i.test(field) || /^-$/.test(field)) continue;
      const number = /^(\d{1,3}(?:[.,]\d+)?)\s*%?$/.exec(field);
      if (number) {
        const n = Number(number[1]!.replace(',', '.'));
        if (n <= 100 && weight === null) weight = n;
        continue;
      }
      if (valueName === null && dimension) valueName = field;
    }
    const finalStatus: AssetStatus = status ?? (weight !== null ? 'recommended' : 'approved');
    const values: Record<string, string> = {};
    if (dimension && valueName !== null) {
      const wanted = normalizeName(valueName);
      let value = dimension.values.find((v) => normalizeName(v.name) === wanted || v.aliases.some((a) => normalizeName(a) === wanted));
      if (!value) {
        if (dimension.values.length >= MAX_VALUES) {
          report.skipped.push(`${code}: a divisão já tem ${MAX_VALUES} valores`);
          continue;
        }
        value = { id: randomUUID().replace(/-/g, '').slice(0, 8), name: valueName.slice(0, MAX_NAME), targetPct: null, aliases: [] };
        dimension.values.push(value);
        report.createdValues.push(value.name);
      }
      values[dimension.id] = value.id;
    }
    const existing = assets.find((a) => a.classId === cls.id && a.code === code);
    if (existing) {
      existing.status = finalStatus;
      existing.weightPct = finalStatus === 'recommended' ? weight : null;
      existing.values = { ...existing.values, ...values };
      report.updated += 1;
    } else {
      assets.push({ id: randomUUID().replace(/-/g, '').slice(0, 8), classId: cls.id, code, name: null, status: finalStatus, weightPct: finalStatus === 'recommended' ? weight : null, values });
      report.added += 1;
    }
  }
  const saved = savePlan(store, plan, now);
  return saved.ok ? { ok: true, value: { plan: saved.value.plan, report } } : saved;
}

/** Something a position lacks: a class, or the value of one division of its class. */
export interface Gap {
  key: string;
  name: string;
  code: string | null;
  family: string;
  value: number;
  /** The class it is in, or null when it has none (then `needsClass`). */
  classId: string | null;
  needsClass: boolean;
  /** The divisions of its class it has no value in. */
  dimensions: Array<{ id: string; name: string; values: string[] }>;
}

/**
 * What the portfolio still lacks to be fully divided: positions with no class (and no choice by the owner to leave them out) and
 * positions with no value in a division of their class (unless the owner said "none"). The reserve is left alone.
 */
export function gapsOf(store: Store, now: Date): Gap[] {
  return gapsIn(allocationView(store, now).positions, readPlan(store));
}

function gapsIn(positions: PositionAssignment[], plan: Plan): Gap[] {
  const classById = new Map(plan.classes.map((c) => [c.id, c]));
  const out: Gap[] = [];
  for (const a of positions) {
    const choice = plan.positions[a.key];
    const cls = a.classId === null ? null : classById.get(a.classId)!;
    if (cls?.outside) continue;
    const needsClass = a.classId === null && choice?.classId === undefined;
    const dimensions = (cls?.dimensions ?? [])
      .filter((d) => a.values.find((v) => v.dimensionId === d.id)?.valueId === null && choice?.values?.[d.id] === undefined)
      .map((d) => ({ id: d.id, name: d.name, values: d.values.map((v) => v.name) }));
    if (needsClass || dimensions.length > 0) out.push({ key: a.key, name: a.name, code: a.code, family: a.family, value: a.value, classId: a.classId, needsClass, dimensions });
  }
  return out;
}

export interface FillChoice {
  key: string;
  /** Put the position in this class. Absent: leave it where it is. */
  classId?: string;
  /** The value of each division: an existing value, or a name for a new one. */
  values?: Array<{ dimensionId: string; valueId?: string; valueName?: string }>;
}

/** Applies what the owner accepted: the class, and the values of the divisions, creating the values that are new. Everything is checked again here. */
export function applyFill(store: Store, body: unknown, now: Date): AllocationResult<{ plan: Plan; applied: number; created: string[] }> {
  const bad = (error: string): AllocationResult<{ plan: Plan; applied: number; created: string[] }> => ({ ok: false, status: 400, error });
  if (!isRecord(body) || !Array.isArray(body.choices)) return bad('body must be { choices: [{ key, classId?, values? }] }');
  if (body.choices.length > 500) return bad('at most 500 choices');
  const plan = structuredClone(readPlan(store));
  const current = new Map(allocationView(store, now).positions.map((a) => [a.key, a.classId]));
  const known = new Set(current.keys());
  const created: string[] = [];
  let applied = 0;
  for (const raw of body.choices) {
    if (!isRecord(raw) || typeof raw.key !== 'string' || !known.has(raw.key)) continue;
    const choice: PositionChoice = { ...(plan.positions[raw.key] ?? {}) };
    if (typeof raw.classId === 'string' && plan.classes.some((c) => c.id === raw.classId)) {
      if (choice.classId !== raw.classId) choice.values = {};
      choice.classId = raw.classId;
    }
    const classId = choice.classId ?? current.get(raw.key) ?? null;
    const cls = classId ? plan.classes.find((c) => c.id === classId) : undefined;
    if (cls && Array.isArray(raw.values)) {
      for (const entry of raw.values) {
        if (!isRecord(entry) || typeof entry.dimensionId !== 'string') continue;
        const dimension = cls.dimensions.find((d) => d.id === entry.dimensionId);
        if (!dimension) continue;
        let value = typeof entry.valueId === 'string' ? dimension.values.find((v) => v.id === entry.valueId) : undefined;
        if (!value && typeof entry.valueName === 'string') {
          const name = cleanName(entry.valueName);
          if (name === null) continue;
          const wanted = normalizeName(name);
          value = dimension.values.find((v) => normalizeName(v.name) === wanted || v.aliases.some((a) => normalizeName(a) === wanted));
          if (!value) {
            if (dimension.values.length >= MAX_VALUES) continue;
            value = { id: randomUUID().replace(/-/g, '').slice(0, 8), name, targetPct: null, aliases: [] };
            dimension.values.push(value);
            created.push(`${dimension.name}: ${name}`);
          }
        }
        if (value) choice.values = { ...(choice.values ?? {}), [dimension.id]: value.id };
      }
    }
    if (choice.classId !== undefined || (choice.values !== undefined && Object.keys(choice.values).length > 0)) {
      plan.positions[raw.key] = choice;
      applied += 1;
    }
  }
  const saved = savePlan(store, plan, now);
  return saved.ok ? { ok: true, value: { plan: saved.value.plan, applied, created } } : saved;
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
  /** The adviser's listings for this class, with what is held of each. Recommended ones that are not held come with their target value. */
  assets: AssetView[];
  unlisted: UnlistedPosition[];
}

export interface PositionAssignment {
  key: string;
  name: string;
  /** The ticker or code the source gives. */
  code: string | null;
  /** The family of position (`familyOf`). */
  family: string;
  institution: string;
  value: number;
  classId: string | null;
  /** Where the class came from: the owner's choice, the kind of position, or nothing. */
  classFrom: 'owner' | 'auto' | null;
  values: Array<{ dimensionId: string; valueId: string | null; from: 'owner' | 'asset' | 'auto' | null }>;
  /** The adviser's listing it matched, if any. */
  asset: { id: string; code: string; status: AssetStatus; weightPct: number | null } | null;
}

export interface AssetView {
  id: string;
  code: string;
  name: string | null;
  status: AssetStatus;
  weightPct: number | null;
  /** What the owner holds of it (the matching positions). */
  value: number;
  held: boolean;
  /** Share of the class. */
  pct: number;
  /** For a recommended asset: its weight times what the class should hold, and what is lacking (negative above). */
  targetValue: number | null;
  gap: number | null;
  orientation: Orientation | null;
  /** The value it takes in each dimension of its class, by name. */
  values: Array<{ dimension: string; value: string }>;
}

/** A position in a class that has a list of assets, and is on none of it. */
export interface UnlistedPosition {
  key: string;
  name: string;
  value: number;
  pct: number;
}

export interface AttentionItem {
  /** `avoid`: the adviser does not recommend it. `unlisted`: it is on no list of its class. */
  reason: 'avoid' | 'unlisted';
  classId: string;
  className: string;
  name: string;
  value: number;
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
  /** Where the class's share goes among the recommended assets that lack something. */
  assets: Array<PlanLine & { id: string; code: string; held: boolean }>;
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
  /** Positions the adviser does not recommend, and positions on no list of a class that has one. */
  attention: AttentionItem[];
  /** Positions that lack a class or the value of a division. */
  gaps: Array<{ key: string; name: string; needsClass: boolean; dimensions: string[] }>;
  positions: PositionAssignment[];
  /** The kinds of position the classes can take by default. */
  kinds: string[];
  plan: ContributionPlan | null;
}

/** Spreads `amount` over the lines in proportion to what each lacks. Nothing lacking: in proportion to `fallback`. */
export function spread(amount: number, lacks: number[], fallback: number[]): number[] {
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

/** A position is a listed asset when its own code is the asset's, or the asset's code is a whole word of its name (a name like "FII Exemplo XPTO11"). */
export function assetMatches(code: string, p: { code: string | null; name: string }): boolean {
  const clean = (t: string) => t.toUpperCase().replace(/\s+/g, '');
  if (p.code !== null && clean(p.code) === code) return true;
  const upper = p.name.toUpperCase();
  const at = upper.indexOf(code);
  if (at < 0) return false;
  const before = at === 0 ? '' : upper[at - 1]!;
  const after = upper[at + code.length] ?? '';
  return !/[A-Z0-9]/.test(before) && !/[A-Z0-9]/.test(after);
}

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
    const asset = classId === null ? undefined : (plan.assets ?? []).find((a) => a.classId === classId && assetMatches(a.code, p));
    const values = (cls?.dimensions ?? []).map((d): PositionAssignment['values'][number] => {
      const chosen = choice?.values?.[d.id];
      if (chosen !== undefined) return { dimensionId: d.id, valueId: chosen, from: chosen === null ? null : 'owner' };
      const listed = asset?.values[d.id];
      if (listed !== undefined) return { dimensionId: d.id, valueId: listed, from: 'asset' };
      const text = d.auto === 'indexer' ? indexerOf(p) : d.auto === 'issuer' ? issuerOf(p) : null;
      if (text !== null) {
        const wanted = normalizeName(text);
        const hit = d.values.find((v) => normalizeName(v.name) === wanted || v.aliases.some((a) => normalizeName(a) === wanted));
        if (hit) return { dimensionId: d.id, valueId: hit.id, from: 'auto' };
      }
      return { dimensionId: d.id, valueId: null, from: null };
    });
    return { key, name: p.name, code: p.code, family: familyOf(p), institution: p.institution, value: p.balance, classId, classFrom, values, asset: asset ? { id: asset.id, code: asset.code, status: asset.status, weightPct: asset.weightPct } : null };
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
    const targetValueOfClass = targetValue;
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
    const listed = (plan.assets ?? []).filter((a) => a.classId === c.id);
    const quotes = readQuotes(store);
    const assets: AssetView[] = listed.map((a) => {
      const mine = own.filter((x) => x.asset?.id === a.id);
      const held = mine.reduce((t, x) => t + x.value, 0);
      const recommended = a.status === 'recommended' && a.weightPct !== null;
      const targetValue = recommended ? Math.round((a.weightPct! / 100) * targetValueOfClass) : null;
      const lack = targetValue === null ? null : targetValue - held;
      const names = c.dimensions.flatMap((d) => {
        const v = d.values.find((x) => x.id === a.values[d.id]);
        return v ? [{ dimension: d.name, value: v.name }] : [];
      });
      return { id: a.id, code: a.code, name: a.name ?? quotes[a.code.trim().toUpperCase()]?.name ?? null, status: a.status, weightPct: a.weightPct, value: held, held: mine.length > 0, pct: value > 0 ? (held / value) * 100 : 0, targetValue, gap: lack, orientation: lack === null ? null : lack > 0 ? ('continue' as const) : ('stop' as const), values: names };
    }).sort((x, y) => (y.weightPct ?? -1) - (x.weightPct ?? -1) || y.value - x.value);
    const unlisted: UnlistedPosition[] = listed.length === 0 ? [] : own.filter((x) => x.asset === null).map((x) => ({ key: x.key, name: x.name, value: x.value, pct: value > 0 ? (x.value / value) * 100 : 0 }));
    return {
      id: c.id, name: c.name, outside: c.outside, autoKind: c.autoKind, capPct: c.capPct, minWealth: c.minWealth, value, assets, unlisted,
      pct: !c.outside && wealth > 0 ? (value / wealth) * 100 : 0,
      targetPct: c.targetPct, adjustedPct, inactive: t?.inactive ?? false, capped: t?.capped ?? false, targetValue, gap,
      orientation: c.outside ? null : value >= targetValue ? 'stop' : 'continue',
      positionCount: own.length, dimensions,
    };
  });

  const attention: AttentionItem[] = [];
  for (const c of classes) {
    if (c.outside) continue;
    for (const a of assignments.filter((x) => x.classId === c.id && x.asset?.status === 'avoid')) attention.push({ reason: 'avoid', classId: c.id, className: c.name, name: a.name, value: a.value });
    for (const u of c.unlisted) attention.push({ reason: 'unlisted', classId: c.id, className: c.name, name: u.name, value: u.value });
  }
  attention.sort((a, b) => b.value - a.value);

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
        const recommended = c.assets.filter((a) => a.targetValue !== null);
        const byAsset = spread(alloc, recommended.map((a) => a.gap ?? 0), recommended.map((a) => a.weightPct ?? 0));
        const assetLines = recommended.map((a, j) => ({ id: a.id, code: a.code, held: a.held, amount: byAsset[j]!, share: alloc > 0 ? byAsset[j]! / alloc : 0 })).filter((l) => l.amount > 0);
        return { classId: c.id, name: c.name, amount: alloc, share: amount > 0 ? alloc / amount : 0, afterPct: newWealth > 0 ? ((c.value + alloc) / newWealth) * 100 : 0, adjustedPct: c.adjustedPct, dimensions: dims.filter((d) => d.lines.length > 0), assets: assetLines };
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
    attention,
    gaps: gapsIn(assignments, plan).map((g) => ({ key: g.key, name: g.name, needsClass: g.needsClass, dimensions: g.dimensions.map((d) => d.name) })),
    positions: assignments.sort((a, b) => b.value - a.value),
    kinds: [...FAMILIES],
    plan: contribution,
  };
}
