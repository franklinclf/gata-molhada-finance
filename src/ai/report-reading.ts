import { localMonth } from '../core/time.ts';
import type { ParsedReport, ReportAsset, ReportClass, ReportGoal, ReportNote, ReportQualitative, ReportRecommendation, ReportSlice } from '../pdf/portfolio-report.ts';
import type { Store } from '../store/store.ts';
import { parseJson, type AiClient } from './openrouter.ts';
import { monthSpend, recordFailedCost } from './spend.ts';

export interface ReportAi {
  client: AiClient;
  models: string[];
  monthlyBudgetUsd: number;
}

export interface AiReading {
  qualitative: ReportQualitative | null;
  /** The tables as the model read them, only when they were asked for. */
  structure: Partial<ParsedReport> | null;
  costUsd: number;
  /** Why something was not read, in words for the owner, or null. */
  note: string | null;
}

const MAX_TEXT = 60_000;
const MAX_ITEMS = 40;
const MAX_TITLE = 120;
const MAX_BODY = 1200;

const NOTE_SCHEMA = { type: 'object', additionalProperties: false, required: ['title', 'text'], properties: { title: { type: 'string' }, text: { type: 'string' } } } as const;
const NULLABLE_STRING = { type: ['string', 'null'] } as const;
const NULLABLE_NUMBER = { type: ['number', 'null'] } as const;

export const QUALITATIVE_SYSTEM = `Você lê a análise de carteira que o consultor de investimentos de um cliente brasileiro escreveu e separa o que o consultor DIZ: metas, recomendações, dicas, insights, riscos e a análise de cada classe de ativo.
Regras:
- Use só o que está no texto. Não invente, não complemente com conhecimento seu e não dê opinião sua. Se o relatório não tem uma seção, devolva lista vazia.
- Escreva em português, em frases curtas e simples. "title" tem poucas palavras; "text" explica em até 3 frases, com os números do relatório quando houver (valores em R$ e percentuais como estão no texto).
- "goals": só os objetivos e as regras de método que o consultor escreve em palavras (formar a reserva de emergência antes de aportar mais, o patamar de patrimônio a partir do qual uma classe passa a ter meta, um limite máximo para uma classe). NÃO liste a meta de cada classe da tabela de alocação nem repita números de tabelas: as tabelas são lidas à parte. "targetPct" só quando o texto dá um percentual.
- "recommendations": o que o consultor manda fazer (aportar em uma classe, parar de aportar, trocar ou sair de um ativo, rebalancear). Preencha "className" com o nome da classe como no relatório, "assets" com os códigos dos ativos citados, e "priority" em "high", "medium" ou "low" só se o texto der a ênfase; senão null.
- "insights": observações e conclusões sobre a carteira que não são uma ordem de ação.
- "tips": dicas gerais de método ou comportamento.
- "risks": riscos, concentrações e pontos de atenção.
- "classes": uma entrada por classe de ativo que o relatório comenta, com o resumo do comentário (a ideia dele, sem recopiar as linhas da tabela) e a orientação ("continue" para continuar aportando, "stop" para parar de aportar, null se não disser).
- "summary": 2 a 4 frases com a situação da carteira segundo o consultor.
O texto já vem sem o nome do cliente. Responda só com JSON.`;

export const QUALITATIVE_SCHEMA = {
  name: 'report_qualitative',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'goals', 'recommendations', 'insights', 'tips', 'risks', 'classes'],
    properties: {
      summary: { type: 'string' },
      goals: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'text', 'className', 'targetPct'], properties: { ...NOTE_SCHEMA.properties, className: NULLABLE_STRING, targetPct: NULLABLE_NUMBER } } },
      recommendations: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'text', 'className', 'priority', 'assets'], properties: { ...NOTE_SCHEMA.properties, className: NULLABLE_STRING, priority: { type: ['string', 'null'], enum: ['high', 'medium', 'low', null] }, assets: { type: 'array', items: { type: 'string' } } } } },
      insights: { type: 'array', items: NOTE_SCHEMA },
      tips: { type: 'array', items: NOTE_SCHEMA },
      risks: { type: 'array', items: NOTE_SCHEMA },
      classes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'analysis', 'orientation'], properties: { name: { type: 'string' }, analysis: { type: 'string' }, orientation: { type: ['string', 'null'], enum: ['continue', 'stop', null] } } } },
    },
  },
} as const;

export const STRUCTURE_SYSTEM = `Você lê a análise de carteira de um cliente brasileiro e copia as tabelas dela para JSON, sem calcular nada.
Regras:
- Copie os números como estão no texto. Valores em reais como número decimal (R$ 1.234,56 vira 1234.56). Percentuais como número (12,3% vira 12.3).
- "classes": a tabela de alocação por classe de ativo: valor atual, percentual atual, meta e orientação ("continue" para continuar aportando, "stop" para parar de aportar).
- "baseTargets": a meta oficial de cada classe antes de qualquer ajuste pelo tamanho do patrimônio, quando o texto traz. "minWealth": uma classe que fica com meta zero até o patrimônio chegar a um valor. "caps": uma classe travada em um percentual máximo.
- "indexers" e "issuers": as tabelas da renda fixa por indexador e por tipo de emissor (nome, valor, percentual da renda fixa, meta).
- "assets": cada ativo das tabelas de ações, fundos imobiliários e afins, com a classe, o código, o setor ou segmento, a situação ("recommended" para carteira recomendada, "approved" para lista aprovada, "avoid" para não recomendado ou fora da carteira), o peso-alvo na classe (null quando não tem) e o valor atual em reais (null para um ativo que o relatório diz que ainda falta). Um ativo que aparece em mais de uma tabela entra uma vez só, com o que souber.
- "attention": ativos que demandam atenção, com o motivo. "actionPlan": quanto de cada R$ 1.000 vai para cada classe e quanto falta para a meta.
- Datas como AAAA-MM-DD, mês como AAAA-MM. Use null no que não achar. Não invente linhas.
O texto já vem sem o nome do cliente. Responda só com JSON.`;

const slice = { type: 'object', additionalProperties: false, required: ['name', 'value', 'pct', 'targetPct'], properties: { name: { type: 'string' }, value: { type: 'number' }, pct: { type: 'number' }, targetPct: NULLABLE_NUMBER } } as const;
const CLASS_PCT = { type: 'object', additionalProperties: false, required: ['className', 'pct'], properties: { className: { type: 'string' }, pct: { type: 'number' } } } as const;

export const STRUCTURE_SCHEMA = {
  name: 'report_structure',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['profile', 'month', 'baseDay', 'wealth', 'baseTargets', 'minWealth', 'caps', 'classes', 'indexers', 'issuers', 'assets', 'attention', 'actionPlan'],
    properties: {
      profile: NULLABLE_STRING,
      month: NULLABLE_STRING,
      baseDay: NULLABLE_STRING,
      wealth: NULLABLE_NUMBER,
      baseTargets: { type: 'array', items: CLASS_PCT },
      minWealth: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['className', 'wealth'], properties: { className: { type: 'string' }, wealth: { type: 'number' } } } },
      caps: { type: 'array', items: CLASS_PCT },
      classes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'value', 'pct', 'targetPct', 'orientation'], properties: { name: { type: 'string' }, value: { type: 'number' }, pct: { type: 'number' }, targetPct: { type: 'number' }, orientation: { type: ['string', 'null'], enum: ['continue', 'stop', null] } } } },
      indexers: { type: 'array', items: slice },
      issuers: { type: 'array', items: slice },
      assets: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['className', 'code', 'segment', 'status', 'weightPct', 'value'], properties: { className: { type: 'string' }, code: { type: 'string' }, segment: NULLABLE_STRING, status: { type: 'string', enum: ['recommended', 'approved', 'avoid'] }, weightPct: NULLABLE_NUMBER, value: NULLABLE_NUMBER } } },
      attention: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['code', 'value', 'reason'], properties: { code: { type: 'string' }, value: NULLABLE_NUMBER, reason: { type: 'string' } } } },
      actionPlan: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['className', 'per1000', 'gap'], properties: { className: { type: 'string' }, per1000: { type: 'number' }, gap: { type: 'number' } } } },
    },
  },
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cents = (v: unknown): number | null => (num(v) === null ? null : Math.round(num(v)! * 100));
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, MAX_ITEMS * 4) : []);

function notes(v: unknown): ReportNote[] {
  const out: ReportNote[] = [];
  for (const item of list(v).slice(0, MAX_ITEMS)) {
    if (!isRecord(item)) continue;
    const title = text(item.title, MAX_TITLE);
    const body = text(item.text, MAX_BODY);
    if (title !== null && body !== null) out.push({ title, text: body });
  }
  return out;
}

/** The qualitative answer, kept to what has the right shape and a sensible size. */
export function cleanQualitative(raw: unknown): ReportQualitative | null {
  if (!isRecord(raw)) return null;
  const goals: ReportGoal[] = [];
  const recommendations: ReportRecommendation[] = [];
  const base = (item: unknown): { title: string; text: string; className: string | null; record: Record<string, unknown> } | null => {
    if (!isRecord(item)) return null;
    const title = text(item.title, MAX_TITLE);
    const body = text(item.text, MAX_BODY);
    return title !== null && body !== null ? { title, text: body, className: text(item.className, 60), record: item } : null;
  };
  for (const item of list(raw.goals).slice(0, MAX_ITEMS)) {
    const b = base(item);
    const pct = b ? num(b.record.targetPct) : null;
    if (b) goals.push({ title: b.title, text: b.text, className: b.className, targetPct: pct !== null && pct >= 0 && pct <= 100 ? pct : null });
  }
  for (const item of list(raw.recommendations).slice(0, MAX_ITEMS)) {
    const b = base(item);
    if (!b) continue;
    const priority = b.record.priority;
    recommendations.push({ title: b.title, text: b.text, className: b.className, priority: priority === 'high' || priority === 'medium' || priority === 'low' ? priority : null, assets: list(b.record.assets).map((a) => text(a, 20)).filter((a): a is string => a !== null).slice(0, 20) });
  }
  const classes: ReportQualitative['classes'] = [];
  for (const item of list(raw.classes).slice(0, MAX_ITEMS)) {
    if (!isRecord(item)) continue;
    const name = text(item.name, 60);
    const analysis = text(item.analysis, MAX_BODY);
    if (name !== null && analysis !== null) classes.push({ name, analysis, orientation: item.orientation === 'continue' || item.orientation === 'stop' ? item.orientation : null });
  }
  const result: ReportQualitative = { summary: text(raw.summary, MAX_BODY * 2) ?? '', goals, recommendations, insights: notes(raw.insights), tips: notes(raw.tips), risks: notes(raw.risks), classes };
  const empty = result.summary === '' && goals.length + recommendations.length + result.insights.length + result.tips.length + result.risks.length + classes.length === 0;
  return empty ? null : result;
}

const slices = (v: unknown): ReportSlice[] =>
  list(v).flatMap((item) => {
    if (!isRecord(item)) return [];
    const name = text(item.name, 60);
    const [value, pct] = [cents(item.value), num(item.pct)];
    return name !== null && value !== null && pct !== null ? [{ name, value, pct, targetPct: num(item.targetPct) }] : [];
  });

/** The tables as the model read them, in the shape of the fixed reader's result. Rows without what they need are dropped. */
export function cleanStructure(raw: unknown): Partial<ParsedReport> | null {
  if (!isRecord(raw)) return null;
  const classes: ReportClass[] = list(raw.classes).flatMap((item) => {
    if (!isRecord(item)) return [];
    const name = text(item.name, 60);
    const [value, pct, target] = [cents(item.value), num(item.pct), num(item.targetPct)];
    return name !== null && value !== null && pct !== null && target !== null ? [{ name, value, pct, targetPct: target, orientation: item.orientation === 'continue' || item.orientation === 'stop' ? item.orientation : null }] : [];
  });
  if (classes.length === 0) return null;
  const assets: ReportAsset[] = list(raw.assets).flatMap((item) => {
    if (!isRecord(item)) return [];
    const [className, code] = [text(item.className, 60), text(item.code, 20)?.toUpperCase().replace(/\s+/g, '') ?? null];
    const status = item.status === 'recommended' || item.status === 'approved' || item.status === 'avoid' ? item.status : null;
    if (className === null || code === null || status === null || !/^[A-Z0-9.\-]{1,20}$/.test(code)) return [];
    const weight = num(item.weightPct);
    return [{ className, code, segment: text(item.segment, 60), status, weightPct: weight !== null && weight >= 0 && weight <= 100 ? weight : null, value: cents(item.value) }];
  });
  const byClass = (v: unknown) => list(v).flatMap((item) => (isRecord(item) && text(item.className, 60) !== null && num(item.pct) !== null ? [{ className: text(item.className, 60)!, pct: num(item.pct)! }] : []));
  const month = text(raw.month, 7);
  const baseDay = text(raw.baseDay, 10);
  return {
    profile: text(raw.profile, 80),
    month: month !== null && /^\d{4}-\d{2}$/.test(month) ? month : null,
    baseDay: baseDay !== null && /^\d{4}-\d{2}-\d{2}$/.test(baseDay) ? baseDay : null,
    wealth: cents(raw.wealth),
    rules: {
      baseTargets: byClass(raw.baseTargets),
      minWealth: list(raw.minWealth).flatMap((item) => (isRecord(item) && text(item.className, 60) !== null && cents(item.wealth) !== null ? [{ className: text(item.className, 60)!, wealth: cents(item.wealth)! }] : [])),
      caps: byClass(raw.caps),
    },
    classes,
    fixedIncome: { indexers: slices(raw.indexers), issuers: slices(raw.issuers) },
    assets,
    attention: list(raw.attention).flatMap((item) => (isRecord(item) && text(item.code, 20) !== null ? [{ code: text(item.code, 20)!.toUpperCase(), value: cents(item.value), reason: text(item.reason, MAX_BODY) ?? '' }] : [])),
    actionPlan: list(raw.actionPlan).flatMap((item) => (isRecord(item) && text(item.className, 60) !== null && cents(item.per1000) !== null && cents(item.gap) !== null ? [{ className: text(item.className, 60)!, per1000: cents(item.per1000)!, gap: cents(item.gap)! }] : [])),
  };
}

/**
 * Asks a model for what the report says (goals, recommendations, tips, insights, risks and the comment on each class) and, when the fixed
 * reader could not be trusted, for the tables too. `lines` must already be free of the client's name (`redactLines`). An answer that does
 * not come, or that comes in a shape that cannot be used, leaves that part null with a note: the upload never fails because of the model.
 */
export async function readReportWithAi(store: Store, ai: ReportAi, lines: string[], now: Date, wantStructure: boolean): Promise<AiReading> {
  const result: AiReading = { qualitative: null, structure: null, costUsd: 0, note: null };
  const month = localMonth(now.toISOString());
  const body = lines.join('\n').slice(0, MAX_TEXT);
  const ask = async (system: string, schema: { name: string; schema: Record<string, unknown> }, maxTokens: number): Promise<unknown | null> => {
    if (monthSpend(store, month).spent >= ai.monthlyBudgetUsd) {
      result.note = 'O limite de gasto com IA do mês foi atingido.';
      return null;
    }
    for (const model of ai.models) {
      try {
        const answer = await ai.client({ model, system, user: body, schema, maxTokens });
        store.recordAiUsage({ kind: 'allocation', model, items: 1, costUsd: answer.costUsd, at: now.toISOString() });
        result.costUsd += answer.costUsd;
        return parseJson<unknown>(answer.content);
      } catch (error) {
        recordFailedCost(store, { kind: 'allocation', model, items: 1, at: now.toISOString() }, error);
      }
    }
    result.note = 'O modelo de IA não respondeu.';
    return null;
  };
  result.qualitative = cleanQualitative(await ask(QUALITATIVE_SYSTEM, QUALITATIVE_SCHEMA, 6000));
  if (result.qualitative === null && result.note === null) result.note = 'O modelo não achou comentários do consultor no texto.';
  if (wantStructure) result.structure = cleanStructure(await ask(STRUCTURE_SYSTEM, STRUCTURE_SCHEMA, 12000));
  return result;
}
