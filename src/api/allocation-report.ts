import { normalizeName } from '../core/names.ts';
import { PdfError, readPdf } from '../pdf/reader.ts';
import { readReportWithAi, type ReportAi } from '../ai/report-reading.ts';
import { isPortfolioReport, parsePortfolioReport, redactLines, reportLines, type ParsedReport, type ReportAsset, type ReportOrientation, type ReportQualitative } from '../pdf/portfolio-report.ts';
import { PDF_MESSAGES } from './bill-import.ts';
import { randomUUID } from 'node:crypto';
import { adjustedTargets, readPlan, savePlan, type AllocationResult, type Plan, type PlanAsset, type PlanClass, type PlanDimension } from './allocation.ts';
import type { Store, StoredAllocationReport } from '../store/store.ts';

/**
 * What the adviser's report would change in the owner's plan, and whether the report adds up. Nothing here is saved: the owner reads it, and
 * the parts they accept are applied later. The checks recompute the report's own numbers (the adjusted target of each class, the sums of the
 * weights) so a table that was read wrongly shows up as a failed check instead of a silent error in the plan.
 */

export type Change = 'new' | 'same' | 'changed';

export interface ClassSettings {
  targetPct: number;
  capPct: number | null;
  minWealth: number | null;
}

export interface ReviewClass {
  name: string;
  /** The row of the report's "Alocação por classe de ativo" table: what the report says the class holds and aims for today. Null when the table has no such row. */
  reported: { value: number; pct: number; adjustedTargetPct: number; orientation: ReportOrientation | null } | null;
  /** The class of the plan with this name, or null when applying would create it. */
  planClassId: string | null;
  current: ClassSettings | null;
  proposed: ClassSettings;
  change: Change;
}

export interface ReviewValue {
  className: string;
  kind: 'indexer' | 'issuer' | 'segment';
  name: string;
  current: number | null;
  proposed: number | null;
  /** False when the plan has no value with this name yet. */
  known: boolean;
  change: Change;
}

export interface ReviewAsset {
  className: string;
  code: string;
  segment: string | null;
  status: ReportAsset['status'];
  weightPct: number | null;
  current: { status: ReportAsset['status']; weightPct: number | null; segment: string | null } | null;
  change: Change;
}

export interface ReviewMissing {
  className: string;
  assetId: string;
  code: string;
}

export interface ReviewCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export interface ReportReview {
  profile: string | null;
  month: string | null;
  baseDay: string | null;
  wealth: number | null;
  classes: ReviewClass[];
  values: ReviewValue[];
  assets: ReviewAsset[];
  /** Assets of the plan, in a class the report covers, that the report does not mention. */
  missing: ReviewMissing[];
  checks: ReviewCheck[];
  warnings: string[];
  /** What the adviser says (goals, recommendations, tips, insights, risks), read by a model. Null when it did not run or found nothing. */
  qualitative: ReportQualitative | null;
  /** Who read the tables: the fixed reader or a model. */
  source: 'deterministic' | 'ai';
  /** The owner corrected what was read from the PDF. */
  edited: boolean;
}

const same = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : Math.abs(a - b) < 0.005);
const round2 = (n: number): number => Math.round(n * 100) / 100;

function findClass(plan: Plan, name: string): PlanClass | undefined {
  const wanted = normalizeName(name);
  return plan.classes.find((c) => normalizeName(c.name) === wanted);
}

/** The division that holds sector or segment values in a class: the one with that name, else the first one the owner fills by hand. */
function segmentDimension(cls: PlanClass | undefined): PlanDimension | undefined {
  if (!cls) return undefined;
  return cls.dimensions.find((d) => /setor|segmento/.test(normalizeName(d.name))) ?? cls.dimensions.find((d) => d.auto === null);
}

function valueNamed(dimension: PlanDimension | undefined, name: string) {
  const wanted = normalizeName(name);
  return dimension?.values.find((v) => normalizeName(v.name) === wanted || v.aliases.some((a) => normalizeName(a) === wanted));
}

function currentSegment(cls: PlanClass | undefined, asset: PlanAsset): string | null {
  for (const dimension of cls?.dimensions ?? []) {
    const id = asset.values[dimension.id];
    const value = id === undefined ? undefined : dimension.values.find((v) => v.id === id);
    if (value && dimension === segmentDimension(cls)) return value.name;
  }
  return null;
}

export function reviewReport(store: Store, report: ParsedReport): ReportReview {
  const plan = readPlan(store);
  const warnings = [...report.warnings];

  // The class settings the report implies: the official target, the cap and the wealth below which the class is zero.
  const classes: ReviewClass[] = report.classes.map((c) => {
    const base = report.rules.baseTargets.find((b) => normalizeName(b.className) === normalizeName(c.name));
    const proposed: ClassSettings = {
      targetPct: base?.pct ?? c.targetPct,
      capPct: report.rules.caps.find((x) => normalizeName(x.className) === normalizeName(c.name))?.pct ?? null,
      minWealth: report.rules.minWealth.find((x) => normalizeName(x.className) === normalizeName(c.name))?.wealth ?? null,
    };
    const existing = findClass(plan, c.name);
    const current: ClassSettings | null = existing ? { targetPct: existing.targetPct, capPct: existing.capPct, minWealth: existing.minWealth } : null;
    const change: Change = current === null ? 'new' : same(current.targetPct, proposed.targetPct) && same(current.capPct, proposed.capPct) && current.minWealth === proposed.minWealth ? 'same' : 'changed';
    return { name: c.name, reported: { value: c.value, pct: c.pct, adjustedTargetPct: c.targetPct, orientation: c.orientation }, planClassId: existing?.id ?? null, current, proposed, change };
  });

  // Fixed income: the target of each indexer and issuer. The sector or segment target is the sum of the weights of the recommended assets in it.
  const values: ReviewValue[] = [];
  const addValue = (className: string, kind: ReviewValue['kind'], name: string, proposed: number | null) => {
    const cls = findClass(plan, className);
    const dimension = kind === 'segment' ? segmentDimension(cls) : cls?.dimensions.find((d) => d.auto === kind);
    const existing = valueNamed(dimension, name);
    const current = existing?.targetPct ?? null;
    values.push({ className, kind, name, current, proposed, known: existing !== undefined, change: existing === undefined ? 'new' : same(current, proposed) ? 'same' : 'changed' });
  };
  const fixedName = report.classes.find((c) => normalizeName(c.name) === 'renda fixa')?.name;
  if (fixedName !== undefined) {
    for (const s of report.fixedIncome.indexers) addValue(fixedName, 'indexer', s.name, s.targetPct);
    for (const s of report.fixedIncome.issuers) addValue(fixedName, 'issuer', s.name, s.targetPct);
  }
  const bySegment = new Map<string, Map<string, number>>();
  for (const a of report.assets) {
    if (a.status !== 'recommended' || a.weightPct === null || a.segment === null) continue;
    const inClass = bySegment.get(a.className) ?? new Map<string, number>();
    inClass.set(a.segment, (inClass.get(a.segment) ?? 0) + a.weightPct);
    bySegment.set(a.className, inClass);
  }
  for (const [className, segments] of bySegment) for (const [name, sum] of segments) addValue(className, 'segment', name, round2(sum));

  const assets: ReviewAsset[] = report.assets.map((a) => {
    const cls = findClass(plan, a.className);
    const existing = cls ? (plan.assets ?? []).find((p) => p.classId === cls.id && p.code === a.code) : undefined;
    const current = existing ? { status: existing.status, weightPct: existing.weightPct, segment: currentSegment(cls, existing) } : null;
    const change: Change = current === null ? 'new' : current.status === a.status && same(current.weightPct, a.status === 'recommended' ? a.weightPct : null) && (a.segment === null || normalizeName(current.segment ?? '') === normalizeName(a.segment)) ? 'same' : 'changed';
    return { className: a.className, code: a.code, segment: a.segment, status: a.status, weightPct: a.status === 'recommended' ? a.weightPct : null, current, change };
  });

  // Assets in the plan, in a class where the report lists assets, that the report no longer has.
  const covered = new Set(report.assets.map((a) => normalizeName(a.className)));
  const mentioned = new Set(report.assets.map((a) => `${normalizeName(a.className)}:${a.code}`));
  const missing: ReviewMissing[] = [];
  for (const asset of plan.assets ?? []) {
    const cls = plan.classes.find((c) => c.id === asset.classId);
    if (!cls || !covered.has(normalizeName(cls.name)) || mentioned.has(`${normalizeName(cls.name)}:${asset.code}`)) continue;
    missing.push({ className: cls.name, assetId: asset.id, code: asset.code });
  }

  return { profile: report.profile, month: report.month, baseDay: report.baseDay, wealth: report.wealth, classes, values, assets, missing, checks: checksOf(report, classes, assets), warnings, qualitative: report.qualitative ?? null, source: report.source ?? 'deterministic', edited: report.edited === true };
}

function checksOf(report: ParsedReport, classes: ReviewClass[], assets: ReviewAsset[]): ReviewCheck[] {
  const checks: ReviewCheck[] = [];
  const baseSum = round2(classes.reduce((s, c) => s + c.proposed.targetPct, 0));
  checks.push({ label: 'As metas oficiais das classes somam 100%', ok: Math.abs(baseSum - 100) < 0.05, detail: `Soma: ${baseSum}%` });

  const valueSum = report.classes.reduce((s, c) => s + c.value, 0);
  if (report.wealth !== null) {
    checks.push({ label: 'As classes somam o patrimônio analisado', ok: Math.abs(valueSum - report.wealth) <= Math.max(100, report.wealth * 0.001), detail: `Diferença: ${(valueSum - report.wealth) / 100} reais` });
  }

  // Recompute the adjusted target of every class and compare with the report's "Meta" column.
  if (report.wealth !== null) {
    const asPlan: PlanClass[] = classes.map((c) => ({ id: c.name, name: c.name, targetPct: c.proposed.targetPct, capPct: c.proposed.capPct, minWealth: c.proposed.minWealth, outside: false, autoKind: null, dimensions: [] }));
    const adjusted = adjustedTargets(asPlan, report.wealth);
    const off = report.classes.filter((c) => Math.abs((adjusted.get(c.name)?.pct ?? 0) - c.targetPct) > 0.15);
    checks.push({
      label: 'A meta ajustada de cada classe confere com a coluna "Meta" do relatório',
      ok: off.length === 0,
      detail: off.length === 0 ? 'Todas conferem' : off.map((c) => `${c.name}: relatório ${c.targetPct}%, cálculo ${round2(adjusted.get(c.name)?.pct ?? 0)}%`).join('; '),
    });
  }

  for (const [label, slices] of [['indexadores', report.fixedIncome.indexers], ['emissores', report.fixedIncome.issuers]] as const) {
    if (slices.length === 0) continue;
    const sum = round2(slices.reduce((s, x) => s + (x.targetPct ?? 0), 0));
    checks.push({ label: `As metas de ${label} da renda fixa somam 100%`, ok: Math.abs(sum - 100) < 0.15, detail: `Soma: ${sum}%` });
  }

  for (const className of new Set(assets.map((a) => a.className))) {
    const weights = assets.filter((a) => a.className === className && a.status === 'recommended' && a.weightPct !== null);
    if (weights.length === 0) continue;
    const sum = round2(weights.reduce((s, a) => s + (a.weightPct ?? 0), 0));
    checks.push({ label: `Os pesos-alvo de ${className} somam 100%`, ok: Math.abs(sum - 100) < 0.3, detail: `Soma: ${sum}% em ${weights.length} ativos` });
  }

  const noSegment = assets.filter((a) => a.segment === null).length;
  if (noSegment > 0) checks.push({ label: 'Todos os ativos têm setor ou segmento', ok: false, detail: `${noSegment} sem setor ou segmento` });
  return checks;
}

/** Largest report the upload route reads. The adviser's PDFs are a few hundred KB, but an export with charts and images can be much larger. */
export const MAX_REPORT_BYTES = 20 * 1024 * 1024;

export interface AiOutcome {
  /** True when the model was asked. */
  asked: boolean;
  costUsd: number;
  /** Why something was left unread, or null. */
  note: string | null;
}

export type ReportFileResult = { ok: true; value: { id: string; review: ReportReview; ai: AiOutcome } } | { ok: false; status: number; error: string; message: string };

/**
 * Reads an uploaded report, keeps what was read from it (never the file, never the client's name) and answers what it would change in the
 * plan. The fixed reader reads the tables of the layout it knows. With a model available, the model also reads what the adviser says (goals,
 * recommendations, tips, insights), from the text with the client's name taken out; and when the fixed reader's result does not add up
 * (or the layout is unknown) the model reads the tables too, and the same checks run over its numbers. The plan itself is only changed by
 * `applyReport`.
 */
export async function readReportFile(store: Store, bytes: Uint8Array, now: Date, ai?: ReportAi): Promise<ReportFileResult> {
  const fail = (status: number, error: string, message: string): ReportFileResult => ({ ok: false, status, error, message });
  if (bytes.length === 0) return fail(400, 'bad_request', 'O arquivo está vazio.');
  if (bytes.length > MAX_REPORT_BYTES) return fail(413, 'payload_too_large', 'O arquivo passa de 20 MB.');
  let parsed: ParsedReport;
  let lines: string[];
  try {
    const doc = readPdf(bytes, { maxBytes: MAX_REPORT_BYTES });
    lines = reportLines(doc);
    // A layout the fixed reader does not know is still read when a model is there to do it.
    const readable = isPortfolioReport(doc) || (ai !== undefined && doc.textChars >= 500 && /carteira|aloca[cç][aã]o/i.test(lines.join(' ')));
    if (!readable) return fail(422, 'unknown_layout', 'Este PDF não parece uma análise de carteira com a tabela "Alocação por classe de ativo".');
    parsed = { ...parsePortfolioReport(doc), source: 'deterministic' };
  } catch (error) {
    if (error instanceof PdfError) return fail(422, 'unreadable_pdf', PDF_MESSAGES[error.code]);
    return fail(422, 'unreadable_pdf', 'Não foi possível ler este PDF.');
  }
  const outcome: AiOutcome = { asked: false, costUsd: 0, note: null };
  if (ai) {
    const reliable = parsed.classes.length > 0 && parsed.warnings.length === 0 && reviewReport(store, parsed).checks.every((c) => c.ok);
    const reading = await readReportWithAi(store, ai, redactLines(lines), now, !reliable);
    Object.assign(outcome, { asked: true, costUsd: reading.costUsd, note: reading.note });
    parsed.qualitative = reading.qualitative;
    if (!reliable && reading.structure) {
      const s = reading.structure;
      parsed = {
        ...parsed,
        ...s,
        profile: s.profile ?? parsed.profile,
        month: s.month ?? parsed.month,
        baseDay: s.baseDay ?? parsed.baseDay,
        wealth: s.wealth ?? parsed.wealth,
        source: 'ai',
        warnings: ['As tabelas foram lidas pela IA, porque a leitura fixa não fechou: confira os números e as conferências antes de aplicar.'],
      } as ParsedReport;
    }
  }
  const id = randomUUID().replace(/-/g, '').slice(0, 12);
  store.saveAllocationReport({ id, importedAt: now.toISOString(), month: parsed.month, baseDay: parsed.baseDay, profile: parsed.profile, wealth: parsed.wealth, data: JSON.stringify(parsed) });
  return { ok: true, value: { id, review: reviewReport(store, parsed), ai: outcome } };
}

export interface ReportSummary {
  id: string;
  importedAt: string;
  month: string | null;
  baseDay: string | null;
  profile: string | null;
  wealth: number | null;
  appliedAt: string | null;
  appliedSections: string[];
  classes: number;
  assets: number;
}

const summaryOf = (r: StoredAllocationReport): ReportSummary => {
  const parsed = JSON.parse(r.data) as ParsedReport;
  return { id: r.id, importedAt: r.importedAt, month: r.month, baseDay: r.baseDay, profile: r.profile, wealth: r.wealth, appliedAt: r.appliedAt, appliedSections: r.appliedSections, classes: parsed.classes.length, assets: parsed.assets.length };
};

export const listReports = (store: Store): ReportSummary[] => store.listAllocationReports().map(summaryOf);

/** A saved report seen against the plan as it is now. */
export function reviewSaved(store: Store, id: string): AllocationResult<{ summary: ReportSummary; review: ReportReview }> {
  const saved = store.getAllocationReport(id);
  if (!saved) return { ok: false, status: 404, error: 'report not found' };
  return { ok: true, value: { summary: summaryOf(saved), review: reviewReport(store, JSON.parse(saved.data) as ParsedReport) } };
}

export function deleteReport(store: Store, id: string): AllocationResult {
  return store.deleteAllocationReport(id) ? { ok: true, value: {} } : { ok: false, status: 404, error: 'report not found' };
}

export const SECTIONS = ['classes', 'values', 'assets'] as const;
export type Section = (typeof SECTIONS)[number];

const newId = (): string => randomUUID().replace(/-/g, '').slice(0, 8);

/** The default way a position of a class is recognised, from the class name the adviser used. */
function autoKindOf(name: string): string | null {
  const t = normalizeName(name);
  if (t === 'renda fixa') return 'Renda fixa';
  if (/^acoes/.test(t)) return 'Ações';
  if (/imobiliario/.test(t)) return 'Fundos imobiliários';
  return null;
}

function ensureClass(plan: Plan, review: ReportReview, name: string, updateSettings: boolean): PlanClass {
  const proposed = review.classes.find((c) => c.name === name)?.proposed;
  let cls = findClass(plan, name);
  if (!cls) {
    cls = { id: newId(), name, targetPct: proposed?.targetPct ?? 0, capPct: proposed?.capPct ?? null, minWealth: proposed?.minWealth ?? null, outside: false, autoKind: autoKindOf(name), dimensions: [] };
    plan.classes.push(cls);
  } else if (updateSettings && proposed) {
    cls.targetPct = proposed.targetPct;
    cls.capPct = proposed.capPct;
    cls.minWealth = proposed.minWealth;
  }
  return cls;
}

function ensureDimension(cls: PlanClass, kind: ReviewValue['kind']): PlanDimension {
  const found = kind === 'segment' ? segmentDimension(cls) : cls.dimensions.find((d) => d.auto === kind);
  if (found) return found;
  const name = kind === 'indexer' ? 'Indexador' : kind === 'issuer' ? 'Emissor' : /^acoes/.test(normalizeName(cls.name)) ? 'Setor' : 'Segmento';
  const dimension: PlanDimension = { id: newId(), name, auto: kind === 'segment' ? null : kind, values: [] };
  cls.dimensions.push(dimension);
  return dimension;
}

function ensureValue(dimension: PlanDimension, name: string) {
  let value = valueNamed(dimension, name);
  if (!value) {
    value = { id: newId(), name, targetPct: null, aliases: [] };
    dimension.values.push(value);
  }
  return value;
}

export interface ApplyOutcome {
  plan: Plan;
  applied: { classes: number; values: number; assets: number; removed: number };
  /** What was adjusted to make the plan valid, in words for the owner. */
  adjustments: string[];
}

/**
 * Applies the chosen sections of a saved report to the plan: `classes` (targets, cap and minimum value of each class), `values` (targets of
 * each indexer, issuer, sector and segment) and `assets` (status, weight and sector or segment of each asset). `removeAssetIds` takes out the
 * plan's assets the report no longer mentions, only the ones the owner marked. What the report does not say is left as it is.
 */
export function applyReport(store: Store, id: string, body: unknown, now: Date): AllocationResult<ApplyOutcome> {
  const bad = (error: string): AllocationResult<ApplyOutcome> => ({ ok: false, status: 400, error });
  const saved = store.getAllocationReport(id);
  if (!saved) return { ok: false, status: 404, error: 'report not found' };
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { sections?: unknown }).sections)) return bad('body must be { sections, removeAssetIds? }');
  const input = body as { sections: unknown[]; removeAssetIds?: unknown };
  const sections = new Set<Section>();
  for (const name of input.sections) {
    if (!SECTIONS.includes(name as Section)) return bad(`sections must be among ${SECTIONS.join(', ')}`);
    sections.add(name as Section);
  }
  if (sections.size === 0) return bad('choose at least one section');
  const removeIds = input.removeAssetIds === undefined ? [] : input.removeAssetIds;
  if (!Array.isArray(removeIds) || removeIds.some((v) => typeof v !== 'string')) return bad('removeAssetIds must be a list of asset ids');

  const report = JSON.parse(saved.data) as ParsedReport;
  const review = reviewReport(store, report);
  const plan = structuredClone(readPlan(store));
  plan.assets = plan.assets ?? [];
  const applied = { classes: 0, values: 0, assets: 0, removed: 0 };
  const adjustments: string[] = [];

  if (sections.has('classes')) {
    for (const c of review.classes) {
      if (c.change === 'same') continue;
      ensureClass(plan, review, c.name, true);
      applied.classes += 1;
    }
  }
  if (sections.has('values')) {
    for (const v of review.values) {
      if (v.change === 'same' || v.proposed === null) continue;
      const cls = ensureClass(plan, review, v.className, false);
      ensureValue(ensureDimension(cls, v.kind), v.name).targetPct = v.proposed;
      applied.values += 1;
    }
    for (const cls of plan.classes) for (const dimension of cls.dimensions) trimOver100(dimension);
  }
  if (sections.has('assets')) {
    for (const a of review.assets) {
      if (a.change === 'same') continue;
      const cls = ensureClass(plan, review, a.className, false);
      const values: Record<string, string> = {};
      if (a.segment !== null) {
        const dimension = ensureDimension(cls, 'segment');
        values[dimension.id] = ensureValue(dimension, a.segment).id;
      }
      const existing = plan.assets.find((p) => p.classId === cls.id && p.code === a.code);
      if (existing) {
        existing.status = a.status;
        existing.weightPct = a.weightPct;
        existing.values = { ...existing.values, ...values };
      } else {
        plan.assets.push({ id: newId(), classId: cls.id, code: a.code, name: null, status: a.status, weightPct: a.weightPct, values });
      }
      applied.assets += 1;
    }
    const allowed = new Set(review.missing.map((m) => m.assetId));
    for (const assetId of removeIds as string[]) {
      if (!allowed.has(assetId)) return bad('removeAssetIds has an asset the report does not leave out');
      plan.assets = plan.assets.filter((p) => p.id !== assetId);
      applied.removed += 1;
    }
    trimWeights(plan, adjustments);
  } else if (removeIds.length > 0) {
    return bad('removeAssetIds needs the assets section');
  }

  const result = savePlan(store, plan, now);
  if (!result.ok) return result;
  store.markAllocationReportApplied(id, now.toISOString(), [...sections]);
  return { ok: true, value: { plan: result.value.plan, applied, adjustments } };
}

/**
 * The weights a report prints are rounded to one decimal, so the recommended assets of a class can add to a hair over 100. The excess, up to
 * half a point, comes off the largest weight, and the owner is told. A bigger excess is left for the plan check to refuse.
 */
function trimWeights(plan: Plan, adjustments: string[]): void {
  for (const cls of plan.classes) {
    const recommended = (plan.assets ?? []).filter((a) => a.classId === cls.id && a.status === 'recommended' && a.weightPct !== null);
    const sum = recommended.reduce((s, a) => s + (a.weightPct ?? 0), 0);
    if (sum <= 100 || sum > 100.5) continue;
    const largest = recommended.reduce((a, b) => ((b.weightPct ?? 0) > (a.weightPct ?? 0) ? b : a));
    const cut = Math.round((sum - 100) * 100) / 100;
    largest.weightPct = Math.round(((largest.weightPct ?? 0) - cut) * 100) / 100;
    adjustments.push(`${cls.name}: os pesos somavam ${String(Math.round(sum * 100) / 100).replace('.', ',')}% por causa do arredondamento do relatório, então o peso de ${largest.code} baixou ${String(cut).replace('.', ',')} ponto para a soma ficar em 100%.`);
  }
}

/** Targets that come from rounded weights can add to a hair over 100; the excess comes off the largest one. */
function trimOver100(dimension: PlanDimension): void {
  const sum = dimension.values.reduce((s, v) => s + (v.targetPct ?? 0), 0);
  if (sum <= 100 || sum > 100.5) return;
  const largest = dimension.values.reduce((a, b) => ((b.targetPct ?? 0) > (a.targetPct ?? 0) ? b : a));
  largest.targetPct = Math.round(((largest.targetPct ?? 0) - (sum - 100)) * 100) / 100;
}

export interface ClassPoint {
  value: number;
  pct: number;
  targetPct: number;
}

export interface ClassComparison {
  name: string;
  from: ClassPoint | null;
  to: ClassPoint | null;
}

export interface AssetComparison {
  className: string;
  code: string;
  change: 'added' | 'removed' | 'status' | 'weight';
  from: { status: ReportAsset['status']; weightPct: number | null } | null;
  to: { status: ReportAsset['status']; weightPct: number | null } | null;
}

export interface ReportComparison {
  from: ReportSummary;
  to: ReportSummary;
  classes: ClassComparison[];
  /** Only what differs: assets that came in or went out, changed status, or changed weight. */
  assets: AssetComparison[];
  unchangedAssets: number;
}

const pointOf = (c: ParsedReport['classes'][number] | undefined): ClassPoint | null => (c ? { value: c.value, pct: c.pct, targetPct: c.targetPct } : null);

/** What changed from one saved report to another: each class (share and target) and each asset that came in, went out or changed. */
export function compareReports(store: Store, fromId: string, toId: string): AllocationResult<ReportComparison> {
  const a = store.getAllocationReport(fromId);
  const b = store.getAllocationReport(toId);
  if (!a || !b) return { ok: false, status: 404, error: 'report not found' };
  if (a.id === b.id) return { ok: false, status: 400, error: 'choose two different reports' };
  const before = JSON.parse(a.data) as ParsedReport;
  const after = JSON.parse(b.data) as ParsedReport;
  const names = [...new Set([...before.classes, ...after.classes].map((c) => c.name))];
  const classes = names.map((name) => ({
    name,
    from: pointOf(before.classes.find((c) => normalizeName(c.name) === normalizeName(name))),
    to: pointOf(after.classes.find((c) => normalizeName(c.name) === normalizeName(name))),
  }));
  const key = (x: ReportAsset) => `${normalizeName(x.className)}:${x.code}`;
  const shape = (x: ReportAsset | undefined) => (x ? { status: x.status, weightPct: x.status === 'recommended' ? x.weightPct : null } : null);
  const was = new Map(before.assets.map((x) => [key(x), x]));
  const is = new Map(after.assets.map((x) => [key(x), x]));
  const assets: AssetComparison[] = [];
  let unchanged = 0;
  for (const k of new Set([...was.keys(), ...is.keys()])) {
    const x = was.get(k);
    const y = is.get(k);
    const [from, to] = [shape(x), shape(y)];
    const ref = (y ?? x)!;
    const change = !x ? 'added' : !y ? 'removed' : from!.status !== to!.status ? 'status' : !same(from!.weightPct, to!.weightPct) ? 'weight' : null;
    if (change === null) unchanged += 1;
    else assets.push({ className: ref.className, code: ref.code, change, from, to });
  }
  assets.sort((p, q) => p.className.localeCompare(q.className) || p.code.localeCompare(q.code));
  return { ok: true, value: { from: summaryOf(a), to: summaryOf(b), classes, assets, unchangedAssets: unchanged } };
}

export interface TimelinePoint {
  id: string;
  month: string | null;
  baseDay: string | null;
  wealth: number | null;
  classes: Array<{ name: string; pct: number; targetPct: number }>;
}

/** The share and the target of each class in every saved report, oldest first: how the portfolio and the adviser's targets moved. */
export function reportTimeline(store: Store): TimelinePoint[] {
  return store
    .listAllocationReports()
    .map((r) => ({ r, parsed: JSON.parse(r.data) as ParsedReport }))
    .sort((p, q) => (p.r.baseDay ?? p.r.importedAt).localeCompare(q.r.baseDay ?? q.r.importedAt))
    .map(({ r, parsed }) => ({ id: r.id, month: r.month, baseDay: r.baseDay, wealth: r.wealth, classes: parsed.classes.map((c) => ({ name: c.name, pct: c.pct, targetPct: c.targetPct })) }));
}

const ASSET_CODE = /^[A-Z0-9.\-]{1,20}$/;
const percent = (v: unknown): number | null | undefined => (v === null || v === undefined ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v * 100) / 100 : undefined);

/**
 * The owner's corrections to what was read from a report: the official target, cap and minimum wealth of each class, the status, weight and
 * sector or segment of each asset (the list sent replaces the one read, assets can be added and left out), and the target of each indexer and
 * issuer. The stored figures change, so the review and every later apply use them.
 */
export function editReport(store: Store, id: string, body: unknown): AllocationResult<{ review: ReportReview }> {
  const bad = (error: string): AllocationResult<{ review: ReportReview }> => ({ ok: false, status: 400, error });
  const saved = store.getAllocationReport(id);
  if (!saved) return { ok: false, status: 404, error: 'report not found' };
  if (typeof body !== 'object' || body === null) return bad('body must be { classes?, assets?, slices? }');
  const input = body as { classes?: unknown; assets?: unknown; slices?: unknown };
  const report = JSON.parse(saved.data) as ParsedReport;
  const known = new Map(report.classes.map((c) => [normalizeName(c.name), c.name]));

  if (input.classes !== undefined) {
    if (!Array.isArray(input.classes)) return bad('classes must be a list');
    const rules: ParsedReport['rules'] = { baseTargets: [], minWealth: [], caps: [] };
    for (const item of input.classes as Array<Record<string, unknown>>) {
      const name = typeof item?.name === 'string' ? known.get(normalizeName(item.name)) : undefined;
      const target = percent(item?.targetPct);
      const cap = percent(item?.capPct);
      if (!name || target === undefined || target === null || cap === undefined) return bad('each class needs a name from the report, a targetPct and an optional capPct from 0 to 100');
      rules.baseTargets.push({ className: name, pct: target });
      if (cap !== null) rules.caps.push({ className: name, pct: cap });
      const min = item.minWealth;
      if (min !== null && min !== undefined) {
        if (typeof min !== 'number' || !Number.isInteger(min) || min < 0) return bad('minWealth must be whole cents or null');
        rules.minWealth.push({ className: name, wealth: min });
      }
    }
    report.rules = rules;
  }

  if (input.assets !== undefined) {
    if (!Array.isArray(input.assets) || input.assets.length > 400) return bad('assets must be a list of up to 400');
    const before = new Map(report.assets.map((a) => [`${normalizeName(a.className)}:${a.code}`, a]));
    const assets: ReportAsset[] = [];
    const seen = new Set<string>();
    for (const item of input.assets as Array<Record<string, unknown>>) {
      const className = typeof item?.className === 'string' ? known.get(normalizeName(item.className)) : undefined;
      const code = typeof item?.code === 'string' ? item.code.trim().toUpperCase() : '';
      const status = item?.status === 'recommended' || item?.status === 'approved' || item?.status === 'avoid' ? item.status : null;
      const weight = percent(item?.weightPct);
      const segment = typeof item?.segment === 'string' && item.segment.trim() !== '' ? item.segment.trim().replace(/\s+/g, ' ').slice(0, 60) : null;
      if (!className || !ASSET_CODE.test(code) || status === null || weight === undefined) return bad('each asset needs a class from the report, a code, a status and a weight from 0 to 100');
      const key = `${normalizeName(className)}:${code}`;
      if (seen.has(key)) return bad(`${code} appears twice in ${className}`);
      seen.add(key);
      assets.push({ className, code, segment, status, weightPct: status === 'recommended' ? weight : null, value: before.get(key)?.value ?? null });
    }
    report.assets = assets;
  }

  if (input.slices !== undefined) {
    if (!Array.isArray(input.slices)) return bad('slices must be a list');
    for (const item of input.slices as Array<Record<string, unknown>>) {
      const list = item?.kind === 'indexer' ? report.fixedIncome.indexers : item?.kind === 'issuer' ? report.fixedIncome.issuers : null;
      const target = percent(item?.targetPct);
      const slice = list?.find((x) => typeof item.name === 'string' && normalizeName(x.name) === normalizeName(item.name));
      if (!slice || target === undefined) return bad('each slice needs a kind, a name from the report and a targetPct from 0 to 100');
      slice.targetPct = target;
    }
  }

  report.edited = true;
  store.updateAllocationReportData(id, JSON.stringify(report));
  return { ok: true, value: { review: reviewReport(store, report) } };
}
