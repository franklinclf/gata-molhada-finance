import { normalizeName } from '../core/names.ts';
import { PdfError, readPdf } from '../pdf/reader.ts';
import { isPortfolioReport, parsePortfolioReport, type ParsedReport, type ReportAsset } from '../pdf/portfolio-report.ts';
import { PDF_MESSAGES } from './bill-import.ts';
import { adjustedTargets, readPlan, type Plan, type PlanAsset, type PlanClass, type PlanDimension } from './allocation.ts';
import type { Store } from '../store/store.ts';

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
    return { name: c.name, planClassId: existing?.id ?? null, current, proposed, change };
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

  return { profile: report.profile, month: report.month, baseDay: report.baseDay, wealth: report.wealth, classes, values, assets, missing, checks: checksOf(report, classes, assets), warnings };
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

/** Largest report the upload route reads. The adviser's PDFs are a few hundred KB. */
export const MAX_REPORT_BYTES = 6 * 1024 * 1024;

export type ReportFileResult = { ok: true; value: ReportReview } | { ok: false; status: number; error: string; message: string };

/**
 * Reads an uploaded report and answers what it would change in the plan. Nothing is saved, not the file and not the client's name: the
 * parser never reads the name, and only the extracted figures leave this function.
 */
export function readReportFile(store: Store, bytes: Uint8Array): ReportFileResult {
  const fail = (status: number, error: string, message: string): ReportFileResult => ({ ok: false, status, error, message });
  if (bytes.length === 0) return fail(400, 'bad_request', 'O arquivo está vazio.');
  if (bytes.length > MAX_REPORT_BYTES) return fail(413, 'payload_too_large', 'O arquivo passa de 6 MB.');
  try {
    const doc = readPdf(bytes, { maxBytes: MAX_REPORT_BYTES });
    if (!isPortfolioReport(doc)) return fail(422, 'unknown_layout', 'Este PDF não parece uma análise de carteira com a tabela "Alocação por classe de ativo".');
    return { ok: true, value: reviewReport(store, parsePortfolioReport(doc)) };
  } catch (error) {
    if (error instanceof PdfError) return fail(422, 'unreadable_pdf', PDF_MESSAGES[error.code]);
    return fail(422, 'unreadable_pdf', 'Não foi possível ler este PDF.');
  }
}
