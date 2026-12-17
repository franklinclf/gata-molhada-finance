import type { PdfDocument } from './reader.ts';

/**
 * Reads the portfolio analysis an investment adviser hands over as a PDF (the layout of the AUVP Capital report: classes, fixed income by
 * indexer and issuer, stocks by sector, real estate funds by segment, a recommended portfolio with target weights, the assets that need
 * attention and a contribution plan). It works on the text lines, with no model: a section is found by its heading, a table by its header
 * and its rows by their shape. What it does not recognise is said in `warnings`, and nothing is invented.
 *
 * The client's name is never read: the cover line is only searched for the profile.
 */

export type ReportStatus = 'recommended' | 'approved' | 'avoid';
export type ReportOrientation = 'continue' | 'stop';

export interface ReportClass {
  name: string;
  /** Cents. */
  value: number;
  /** Share of the analyzed portfolio, in percent. */
  pct: number;
  /** The target the report shows, already adjusted for the size of the portfolio. */
  targetPct: number;
  orientation: ReportOrientation | null;
}

export interface ReportSlice {
  name: string;
  value: number;
  /** Share of the class. */
  pct: number;
  targetPct: number | null;
}

export interface ReportAsset {
  className: string;
  code: string;
  /** The sector (stocks) or segment (real estate funds), when the report gives one. */
  segment: string | null;
  status: ReportStatus;
  /** Target weight in the class, percent. */
  weightPct: number | null;
  /** What the client holds of it according to the report, in cents. Null for an asset the report says is still missing. */
  value: number | null;
}

export interface ReportAttention {
  code: string;
  value: number | null;
  reason: string;
}

export interface ReportRules {
  /** The official target of each class, before the adjustment for the size of the portfolio. */
  baseTargets: Array<{ className: string; pct: number }>;
  /** A class whose target is zero until the portfolio reaches this value (cents). */
  minWealth: Array<{ className: string; wealth: number }>;
  /** A class held at this share when the freed targets are shared out. */
  caps: Array<{ className: string; pct: number }>;
}

export interface ReportNote {
  title: string;
  text: string;
}

export interface ReportGoal extends ReportNote {
  className: string | null;
  /** The share of the portfolio or of the class the goal points to, when it states one. */
  targetPct: number | null;
}

export interface ReportRecommendation extends ReportNote {
  className: string | null;
  priority: 'high' | 'medium' | 'low' | null;
  /** Codes of the assets the recommendation is about. */
  assets: string[];
}

/** What the adviser says, as opposed to the tables: read by a model, so it follows the report whatever its layout. */
export interface ReportQualitative {
  summary: string;
  goals: ReportGoal[];
  recommendations: ReportRecommendation[];
  insights: ReportNote[];
  tips: ReportNote[];
  risks: ReportNote[];
  /** What the report says about each class. */
  classes: Array<{ name: string; analysis: string; orientation: ReportOrientation | null }>;
}

export interface ParsedReport {
  /** Who read the numbers: the fixed reader of the layout, or a model when the layout was not the one the reader knows. */
  source?: 'deterministic' | 'ai';
  /** The owner corrected what was read. */
  edited?: boolean;
  qualitative?: ReportQualitative | null;
  profile: string | null;
  /** YYYY-MM of the report. */
  month: string | null;
  /** The day the positions are from. */
  baseDay: string | null;
  /** Cents. */
  wealth: number | null;
  rules: ReportRules;
  classes: ReportClass[];
  fixedIncome: { indexers: ReportSlice[]; issuers: ReportSlice[] };
  assets: ReportAsset[];
  attention: ReportAttention[];
  /** What to put into each class out of every contribution of 1,000, and what each lacks today. */
  actionPlan: Array<{ className: string; per1000: number; gap: number }>;
  warnings: string[];
}

const MONTHS: Record<string, string> = { janeiro: '01', fevereiro: '02', marco: '03', abril: '04', maio: '05', junho: '06', julho: '07', agosto: '08', setembro: '09', outubro: '10', novembro: '11', dezembro: '12' };

const LIGATURES: Array<[RegExp, string]> = [[/ﬁ/g, 'fi'], [/ﬂ/g, 'fl'], [/ﬀ/g, 'ff'], [/ﬃ/g, 'ffi'], [/ﬄ/g, 'ffl'], [/ /g, ' ']];

/** The text of a line, with the ligatures a PDF font draws as one glyph spelled out. */
export function cleanLine(text: string): string {
  let out = text;
  for (const [pattern, to] of LIGATURES) out = out.replace(pattern, to);
  return out.replace(/\s+/g, ' ').trim();
}

const norm = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const MONEY = String.raw`R\$\s*(-?[\d.]+,\d{2})`;
const PCT = String.raw`(\d{1,3}(?:,\d+)?)%`;

const cents = (text: string): number => Math.round(Number(text.replace(/\./g, '').replace(',', '.')) * 100);
const pctNumber = (text: string): number => Number(text.replace(',', '.'));

function orientationOf(text: string): ReportOrientation | null {
  const t = norm(text);
  if (t.includes('parar de aportar')) return 'stop';
  if (t.includes('continuar aportando')) return 'continue';
  return null;
}

/** The status in the words of the report. A cell cut by the line break ("Carteira" then "recomendada") is read from the part that is there. */
export function statusOf(text: string): ReportStatus | null {
  const t = norm(text);
  if (/nao recomendad|evitar|fora da carteira/.test(t)) return 'avoid';
  if (/carteira( recomendad)?|^recomendad/.test(t)) return 'recommended';
  if (/lista( aprovad)?|aprovad/.test(t)) return 'approved';
  return null;
}

const CODE = /^[A-Z]{4}\d{1,2}$|^[A-Z]{3,5}\d{1,2}$|^[A-Z]{2,6}$/;
/** A line that starts a row of an asset table. */
const ROW_START = /^([A-Z]{4}\d{1,2}|[A-Z]{3}\d{1,2})\s/;

const FOOTER = /^[A-Za-z]{2,14} \d{1,3}$/;
const HEADER = /^Análise de carteira\b/i;

function pagesToLines(doc: PdfDocument): string[] {
  const out: string[] = [];
  for (const page of doc.pages) {
    for (const line of page.lines) {
      const text = cleanLine(line.text);
      if (text === '' || HEADER.test(text) || FOOTER.test(text)) continue;
      out.push(text);
    }
  }
  return out;
}

/** Splits the lines in sections by the class headings: the lines before the first heading are the summary. */
function sectionsOf(lines: string[], classNames: string[]): Map<string, string[]> {
  const wanted = new Map(classNames.map((n) => [norm(n), n]));
  const sections = new Map<string, string[]>([['', []]]);
  let current = '';
  for (const line of lines) {
    const heading = wanted.get(norm(line));
    if (heading !== undefined) {
      current = heading;
      sections.set(current, sections.get(current) ?? []);
      continue;
    }
    if (/^Ativos que demandam aten[cç][aã]o$/i.test(norm(line) === '' ? '' : line) || /^Plano de a[cç][aã]o$/i.test(line) || /^Conclus[aã]o$/i.test(line)) {
      current = line;
      sections.set(current, []);
      continue;
    }
    sections.get(current)!.push(line);
  }
  return sections;
}

function parseClasses(lines: string[]): ReportClass[] {
  const at = lines.findIndex((l) => /^Classe Valor atual Atual Meta/.test(l));
  if (at < 0) return [];
  const out: ReportClass[] = [];
  for (const line of lines.slice(at + 1)) {
    if (/^Total\b/.test(line)) break;
    const m = new RegExp(`^(.+?)\\s+${MONEY}\\s+${PCT}\\s+${PCT}\\s*(.*)$`).exec(line);
    if (m) out.push({ name: m[1]!, value: cents(m[2]!), pct: pctNumber(m[3]!), targetPct: pctNumber(m[4]!), orientation: orientationOf(m[5] ?? '') });
  }
  return out;
}

function parseSlices(lines: string[], header: RegExp): ReportSlice[] {
  const at = lines.findIndex((l) => header.test(l));
  if (at < 0) return [];
  const out: ReportSlice[] = [];
  for (const line of lines.slice(at + 1)) {
    if (/^(fixa|Tipo de emissor|Títulos na carteira|Indexador)\b/i.test(line) && !new RegExp(MONEY).test(line)) {
      if (/^fixa$/i.test(line)) continue;
      break;
    }
    const m = new RegExp(`^(.+?)\\s+${MONEY}\\s+${PCT}\\s+${PCT}\\s*(.*)$`).exec(line);
    if (m) out.push({ name: m[1]!, value: cents(m[2]!), pct: pctNumber(m[3]!), targetPct: pctNumber(m[4]!) });
    else break;
  }
  return out;
}

/** The text of the rows of a table: a row starts with an asset code and takes the lines under it that do not start another row. */
function rowsOf(lines: string[], from: number, stop: (line: string) => boolean): string[] {
  const rows: string[] = [];
  for (const line of lines.slice(from)) {
    if (stop(line)) break;
    if (ROW_START.test(line)) rows.push(line);
    else if (rows.length > 0) rows[rows.length - 1] += ` ¦${line}`;
  }
  return rows;
}

/** Puts back a cell the PDF broke over two lines. A piece that starts in lower case continues the word. */
function joinBroken(first: string, tail: string): string {
  if (tail === '') return first;
  return /^[a-zà-ú]/.test(tail) ? `${first}${tail}` : `${first} ${tail}`;
}

const STATUS_TAIL = /\s*(recomendada|aprovada)$/i;

/** One row of the stock table: code, sector, value, share, target weight or "-", status, orientation, and what the line break left over. */
function parseStockRow(row: string): ReportAsset | null {
  const [main, ...rest] = row.split(' ¦');
  const m = new RegExp(`^([A-Z0-9]+)\\s+(.*?)\\s*${MONEY}\\s+${PCT}\\s+(?:${PCT}|-)\\s+(.*)$`).exec(main!);
  if (!m) return null;
  const weight = (m[5] ?? null) === null ? null : pctNumber(m[5]!);
  let sector = m[2]!.trim();
  let statusText = (m[6] ?? '').replace(/\s*(Parar de aportar|Continuar aportando)\s*$/i, '').trim();
  for (const extra of rest) {
    const tail = STATUS_TAIL.exec(extra);
    const sectorTail = (tail ? extra.slice(0, tail.index) : extra).trim();
    if (tail) statusText = `${statusText} ${tail[1]}`.trim();
    if (sectorTail !== '') sector = joinBroken(sector, sectorTail);
  }
  const status = statusOf(statusText);
  if (status === null) return null;
  return { className: '', code: m[1]!, segment: sector === '' ? null : sector, status, weightPct: weight, value: cents(m[4]!) };
}

/** One row of the real estate fund table: code, segment (one word), value, share of the class, status. */
function parseFundRow(row: string): ReportAsset | null {
  const [main, ...rest] = row.split(' ¦');
  const m = new RegExp(`^([A-Z0-9]+)\\s+(.+?)\\s+${MONEY}\\s+${PCT}\\s+(.*)$`).exec(main!);
  if (!m) return null;
  let statusText = m[5]!.replace(/\s*(Parar de aportar|Continuar aportando)\s*$/i, '').trim();
  for (const extra of rest) {
    const tail = STATUS_TAIL.exec(extra);
    if (tail) statusText = `${statusText} ${tail[1]}`.trim();
  }
  const status = statusOf(statusText);
  return status === null ? null : { className: '', code: m[1]!, segment: m[2]!.trim(), status, weightPct: null, value: cents(m[3]!) };
}

/** A line of "assets still missing" or "recommended composition": code, sector or segment, weight, target value. */
function parseTargetRow(row: string): ReportAsset | null {
  const m = new RegExp(`^([A-Z0-9]+)\\s+(.+?)\\s+${PCT}\\s+${MONEY}$`).exec(row.split(' ¦')[0]!);
  return m ? { className: '', code: m[1]!, segment: m[2]!.trim(), status: 'recommended', weightPct: pctNumber(m[3]!), value: null } : null;
}

function indexOfLine(lines: string[], pattern: RegExp): number {
  return lines.findIndex((l) => pattern.test(l));
}

function parseAttention(lines: string[]): ReportAttention[] {
  const at = indexOfLine(lines, /^Ativo Valor Por que demanda/);
  if (at < 0) return [];
  const out: ReportAttention[] = [];
  for (const line of lines.slice(at + 1)) {
    const m = new RegExp(`^([A-Z]{4}\\d{1,2})\\s+${MONEY}\\s+(.*)$`).exec(line);
    if (m) out.push({ code: m[1]!, value: cents(m[2]!), reason: m[3]!.trim() });
    else if (out.length > 0 && !/^(Plano de ação|Como distribuir)/i.test(line)) out[out.length - 1]!.reason += ` ${line}`;
    else if (out.length > 0) break;
  }
  return out;
}

function parseActionPlan(lines: string[]): ParsedReport['actionPlan'] {
  const at = indexOfLine(lines, /^Classe Valor a cada/);
  if (at < 0) return [];
  const out: ParsedReport['actionPlan'] = [];
  for (const line of lines.slice(at + 1)) {
    const m = new RegExp(`^(.+?)\\s+${MONEY}\\s+${MONEY}$`).exec(line);
    if (!m) break;
    out.push({ className: m[1]!, per1000: cents(m[2]!), gap: cents(m[3]!) });
  }
  return out;
}

function parseRules(text: string, classNames: string[], wealth: number | null): ParsedReport['rules'] {
  const rules: ParsedReport['rules'] = { baseTargets: [], minWealth: [], caps: [] };
  // The sentence that lists the official targets: "A alocação contempla 60% em renda variável — ... 25% em Ações Brasil, ... e 40% em Renda Fixa."
  const start = text.search(/aloca[cç][aã]o contempla/i);
  if (start >= 0) {
    const rest = text.slice(start);
    const end = rest.search(/\.\s+[A-ZÀ-Ú]/);
    const sentence = end < 0 ? rest : rest.slice(0, end + 1);
    for (const name of classNames) {
      const m = new RegExp(`(\\d{1,3}(?:,\\d+)?)%\\s+em\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').exec(sentence);
      if (m) rules.baseTargets.push({ className: name, pct: pctNumber(m[1]!) });
    }
  }
  // "a parcela de 25% de Internacional fica temporariamente com meta de 0%" with "abaixo de R$ 100.000,00" before it.
  const below = new RegExp(`abaixo de ${MONEY}`, 'i').exec(text);
  for (const name of classNames) {
    const m = new RegExp(`parcela de \\d{1,3}(?:,\\d+)?% de ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+fica (?:temporariamente )?com meta de 0%`, 'i').exec(text);
    if (m && below) rules.minWealth.push({ className: name, wealth: cents(below[1]!) });
  }
  for (const m of text.matchAll(/meta de ([\p{L} ]+?) (?:permanece|fica) travada no limite de (\d{1,3}(?:,\d+)?)%/giu)) {
    const name = classNames.find((n) => norm(n) === norm(m[1]!));
    if (name) rules.caps.push({ className: name, pct: pctNumber(m[2]!) });
  }
  void wealth;
  return rules;
}

function parseMeta(lines: string[], text: string): Pick<ParsedReport, 'profile' | 'month' | 'baseDay' | 'wealth'> {
  // The cover line is "<name> - <risk> | <phase>": only the part after the last dash is kept, so the name is never read.
  const cover = lines.slice(0, 12).find((l) => /\|/.test(l) && / - /.test(l));
  const profile = cover ? cover.slice(cover.lastIndexOf(' - ') + 3).trim() : null;
  const monthLine = lines.slice(0, 15).map((l) => /^([A-Za-zçÇ]+) de (\d{4})$/.exec(l)).find((m) => m !== null && MONTHS[norm(m[1]!)] !== undefined) ?? null;
  const month = monthLine ? `${monthLine[2]}-${MONTHS[norm(monthLine[1]!)]}` : null;
  const base = /posi[cç][aã]o (?:em|de) (\d{2})\/(\d{2})\/(\d{4})/i.exec(text);
  // The summary is a table: a header line with "Patrimônio analisado", then the first amount of the next line.
  const header = lines.findIndex((l) => /^Patrim[oô]nio analisado\b/i.test(l));
  const fromTable = header >= 0 ? new RegExp(MONEY).exec(lines[header + 1] ?? '') : null;
  const wealth = fromTable ?? new RegExp(`patrim[oô]nio (?:analisado|investido) (?:atual )?(?:hoje )?(?:[ée] )?de ${MONEY}`, 'i').exec(text);
  return { profile, month, baseDay: base ? `${base[3]}-${base[2]}-${base[1]}` : null, wealth: wealth ? cents(wealth[1]!) : null };
}

export function parsePortfolioReportLines(lines: string[]): ParsedReport {
  const warnings: string[] = [];
  const text = lines.join(' ');
  const classes = parseClasses(lines);
  if (classes.length === 0) warnings.push('A tabela "Alocação por classe de ativo" não foi encontrada.');
  const classNames = classes.map((c) => c.name);
  const sections = sectionsOf(lines, classNames);
  const meta = parseMeta(lines, text);
  const rules = parseRules(text, classNames, meta.wealth);
  if (classes.length > 0 && rules.baseTargets.length === 0) warnings.push('As metas oficiais de cada classe não foram encontradas no texto: confira e preencha à mão.');

  const assets: ReportAsset[] = [];
  const pushAll = (className: string, items: Array<ReportAsset | null>, what: string, source: number) => {
    const read = items.filter((a): a is ReportAsset => a !== null);
    if (read.length < source) warnings.push(`${className}: ${source - read.length} linha(s) de ${what} não foram lidas.`);
    for (const a of read) assets.push({ ...a, className });
  };

  const fixed = sections.get(classNames.find((n) => norm(n) === 'renda fixa') ?? '') ?? [];
  const fixedIncome = {
    indexers: parseSlices(fixed, /^Indexador Valor/),
    issuers: parseSlices(fixed, /^Tipo de emissor Valor/),
  };

  for (const name of classNames) {
    const lines2 = sections.get(name) ?? [];
    const kind = norm(name);
    if (/acoes/.test(kind)) {
      const header = indexOfLine(lines2, /^Ativo Setor Valor/);
      if (header >= 0) {
        const rows = rowsOf(lines2, header + 1, (l) => /^Total\b/.test(l));
        pushAll(name, rows.map(parseStockRow), 'ativo', rows.length);
      }
      const missing = indexOfLine(lines2, /^Ativo Setor Peso-alvo/);
      if (missing >= 0) {
        const rows = rowsOf(lines2, missing + 1, (l) => !ROW_START.test(l) && !/^(nas ações|hoje)$/i.test(l) && !/^valor-alvo/i.test(l));
        pushAll(name, rows.map(parseTargetRow), 'ativo que falta', rows.length);
      }
    } else if (/imobiliario/.test(kind)) {
      const header = indexOfLine(lines2, /^Ativo Descrição/);
      if (header >= 0) {
        const rows = rowsOf(lines2, header + 1, (l) => /^Composição da carteira recomendada/i.test(l));
        pushAll(name, rows.map(parseFundRow), 'fundo', rows.length);
      }
      const composition = indexOfLine(lines2, /^Ativo Segmento Peso na classe/);
      if (composition >= 0) {
        const rows = rowsOf(lines2, composition + 1, (l) => !ROW_START.test(l));
        pushAll(name, rows.map(parseTargetRow), 'fundo da carteira recomendada', rows.length);
      }
    }
  }

  const attentionLines = [...sections.entries()].find(([k]) => /^Ativos que demandam aten/i.test(k))?.[1] ?? [];
  const actionLines = [...sections.entries()].find(([k]) => /^Plano de a/i.test(k))?.[1] ?? [];
  const attention = parseAttention(attentionLines);
  const actionPlan = parseActionPlan(actionLines);

  // A code in the holdings table and in the recommended list is one asset: the listing says "recommended" and gives the weight.
  const merged = new Map<string, ReportAsset>();
  for (const a of assets) {
    const key = `${norm(a.className)}:${a.code}`;
    const old = merged.get(key);
    if (!old) merged.set(key, a);
    else merged.set(key, { ...old, segment: old.segment ?? a.segment, weightPct: old.weightPct ?? a.weightPct, status: old.status === 'avoid' ? 'avoid' : (a.weightPct !== null ? 'recommended' : old.status), value: old.value ?? a.value });
  }
  const finalAssets = [...merged.values()].filter((a) => CODE.test(a.code));
  for (const item of attention) {
    const match = finalAssets.find((a) => a.code === item.code);
    if (match && match.status !== 'avoid') warnings.push(`${item.code} aparece em "ativos que demandam atenção" mas a tabela não o marca como não recomendado.`);
  }

  return { ...meta, rules, classes, fixedIncome, assets: finalAssets, attention, actionPlan, warnings };
}

export function parsePortfolioReport(doc: PdfDocument): ParsedReport {
  return parsePortfolioReportLines(pagesToLines(doc));
}

/** True when the text looks like this kind of report, so a statement or a random PDF is refused with a clear message. */
export function isPortfolioReport(doc: PdfDocument): boolean {
  const text = norm(doc.pages.flatMap((p) => p.lines.map((l) => cleanLine(l.text))).join(' '));
  return /alocacao por classe de ativo/.test(text) && /classe valor atual atual meta/.test(text);
}

/** The text lines of the report, in reading order, with the page headers and footers left out. */
export function reportLines(doc: PdfDocument): string[] {
  return pagesToLines(doc);
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The lines with what identifies the client taken out, before anything is sent to a model: the name (read from the cover line, and every
 * word of it of three letters or more), document numbers, e-mail addresses and phone numbers.
 */
export function redactLines(lines: string[]): string[] {
  const cover = lines.slice(0, 12).find((l) => /\|/.test(l) && / - /.test(l));
  const names = new Set<string>();
  if (cover) names.add(cover.slice(0, cover.lastIndexOf(' - ')).trim());
  // A layout that labels the name ("Cliente: Fulano de Tal") gives it away too.
  for (const line of lines) {
    const labeled = /^(?:cliente|nome|investidor|titular)\s*[:\-]\s*(\p{L}[\p{L} .']{4,60})$/iu.exec(line);
    if (labeled) names.add(labeled[1]!.trim());
  }
  const patterns: RegExp[] = [];
  for (const name of names) {
    if (name === '') continue;
    patterns.push(new RegExp(escapeRegex(name), 'giu'));
    for (const word of name.split(/\s+/).filter((w) => w.length >= 3)) patterns.push(new RegExp(`(?<![\\p{L}])${escapeRegex(word)}(?![\\p{L}])`, 'giu'));
  }
  return lines.map((line) => {
    // Addresses and numbers first: the name is often part of an e-mail address.
    let out = line
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[e-mail]')
      .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[documento]')
      .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[documento]')
      .replace(/\(?\b\d{2}\)?\s?9?\d{4}-?\d{4}\b/g, '[telefone]');
    for (const pattern of patterns) out = out.replace(pattern, '[cliente]');
    return out;
  });
}
