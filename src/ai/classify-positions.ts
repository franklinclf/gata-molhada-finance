import { gapsOf, readPlan, type Gap, type PlanDimension } from '../api/allocation.ts';
import { marketValueFor, readProfiles } from '../api/market-cache.ts';
import { localMonth } from '../core/time.ts';
import { normalizeName } from '../core/names.ts';
import type { Store } from '../store/store.ts';
import { parseJson, type AiClient } from './openrouter.ts';
import { monthSpend, recordFailedCost } from './spend.ts';

export interface ClassifyOptions {
  /** Null: the AI is off, and only what the market knows is suggested. */
  client: AiClient | null;
  models: string[];
  now: () => Date;
  monthlyBudgetUsd: number;
}

export interface Suggestion {
  key: string;
  name: string;
  /** The class the model proposes for a position that has none. */
  classId: string | null;
  className: string | null;
  values: Array<{ dimensionId: string; dimensionName: string; valueId: string | null; valueName: string; isNew: boolean }>;
}

export interface ClassifyResult {
  /** Positions that lacked something and were asked about. */
  asked: number;
  suggestions: Suggestion[];
  costUsd: number;
  /** Why it stopped before asking about everything, or null. */
  stoppedBy: 'budget' | 'error' | null;
}

const BATCH = 30;
const MAX_ITEMS = 120;
const MAX_VALUE_LENGTH = 60;

export const CLASSIFY_SYSTEM = `Você ajuda um investidor brasileiro a classificar os ativos da carteira dele. Os ativos são, em geral, ações e fundos imobiliários da B3, ETFs e títulos.
Para cada item, preencha só o que for pedido: a classe (quando "precisaClasse" for verdadeiro) e o valor de cada divisão listada em "divisoes".
Regras:
- Em cada divisão, prefira um dos valores que já existem, escrevendo o nome exatamente como está na lista.
- Se nenhum servir, dê um nome curto, em português, no padrão de classificação da B3: para ações, o setor econômico (por exemplo "Bancos", "Energia Elétrica", "Seguradoras", "Petróleo e Gás", "Telecomunicações"); para fundos imobiliários, o segmento (por exemplo "Logística", "Shoppings", "Lajes Corporativas", "Papel", "Híbrido", "Tijolo"). Use "Tijolo" só se o fundo for de imóveis e nenhum segmento mais específico couber.
- Para a classe, escolha uma das classes dadas só se tiver certeza. Um ETF ou fundo que replica o CDI ou a Selic é renda fixa; um ETF de bitcoin é criptoativo.
- Se você não conhece o ativo ou não tem certeza, devolva null. Não invente.
Responda só com JSON.`;

export const CLASSIFY_SCHEMA = {
  name: 'position_classification',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'classId', 'values'],
          properties: {
            key: { type: 'string' },
            classId: { type: ['string', 'null'] },
            values: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['dimensionId', 'value'],
                properties: { dimensionId: { type: 'string' }, value: { type: ['string', 'null'] } },
              },
            },
          },
        },
      },
    },
  },
} as const;

interface Reply {
  items?: Array<{ key?: unknown; classId?: unknown; values?: Array<{ dimensionId?: unknown; value?: unknown }> }>;
}

/** What the model is told about a batch: the positions with what each lacks, and the classes it may choose from. */
export function promptFor(batch: Gap[], classes: Array<{ id: string; name: string; autoKind: string | null }>): string {
  return JSON.stringify({
    classes: batch.some((g) => g.needsClass) ? classes.map((c) => ({ id: c.id, nome: c.name, tipoPadrao: c.autoKind })) : undefined,
    items: batch.map((g) => ({
      key: g.key,
      codigo: g.code,
      nome: g.name,
      tipo: g.family,
      precisaClasse: g.needsClass,
      divisoes: g.dimensions.map((d) => ({ id: d.id, nome: d.name, valoresExistentes: d.values })),
    })),
  });
}

/**
 * Asks the model for what the positions lack: the class of a position that fits none, and the sector, segment or the like of a position in a class
 * with divisions. Nothing is saved: the answer is checked against the plan here and handed back as suggestions for the owner to accept.
 */
export async function suggestFill(store: Store, options: ClassifyOptions): Promise<ClassifyResult> {
  const plan = readPlan(store);
  const gaps = gapsOf(store, options.now()).slice(0, MAX_ITEMS);
  const result: ClassifyResult = { asked: 0, suggestions: [], costUsd: 0, stoppedBy: null };
  const classes = plan.classes.filter((c) => !c.outside).map((c) => ({ id: c.id, name: c.name, autoKind: c.autoKind }));
  const classById = new Map(plan.classes.map((c) => [c.id, c]));
  const at = () => options.now().toISOString();
  const month = localMonth(at());
  const valueOf = (dimension: PlanDimension, raw: string): Suggestion['values'][number] => {
    const wanted = normalizeName(raw);
    const existing = dimension.values.find((v) => normalizeName(v.name) === wanted || v.aliases.some((a) => normalizeName(a) === wanted));
    return { dimensionId: dimension.id, dimensionName: dimension.name, valueId: existing?.id ?? null, valueName: existing?.name ?? raw, isNew: existing === undefined };
  };

  // Sectors and fund segments the market knows are filled first; the model is asked only for the rest.
  const profiles = readProfiles(store);
  const known = new Map<string, Suggestion['values']>();
  const rest: Gap[] = [];
  for (const gap of gaps) {
    const dimensions = classById.get(gap.classId ?? '')?.dimensions ?? [];
    const values = gap.dimensions.flatMap((g) => {
      const dimension = dimensions.find((d) => d.id === g.id);
      const value = marketValueFor(g.name, profiles[(gap.code ?? '').trim().toUpperCase()]);
      return dimension && value ? [valueOf(dimension, value)] : [];
    });
    if (values.length > 0) known.set(gap.key, values);
    const left = gap.dimensions.filter((g) => !values.some((v) => v.dimensionId === g.id));
    if (gap.needsClass || left.length > 0) rest.push({ ...gap, dimensions: left });
  }
  const ask = options.client;

  for (let from = 0; ask !== null && from < rest.length; from += BATCH) {
    const batch = rest.slice(from, from + BATCH);
    if (monthSpend(store, month).spent >= options.monthlyBudgetUsd) {
      result.stoppedBy = 'budget';
      break;
    }
    let reply: Reply | null = null;
    for (const model of options.models) {
      try {
        const answer = await ask({ model, system: CLASSIFY_SYSTEM, user: promptFor(batch, classes), schema: CLASSIFY_SCHEMA, maxTokens: 4000 });
        store.recordAiUsage({ kind: 'allocation', model, items: batch.length, costUsd: answer.costUsd, at: at() });
        result.costUsd += answer.costUsd;
        reply = parseJson<Reply>(answer.content);
        break;
      } catch (error) {
        recordFailedCost(store, { kind: 'allocation', model, items: batch.length, at: at() }, error);
      }
    }
    if (reply === null) {
      result.stoppedBy = 'error';
      break;
    }
    result.asked += batch.length;
    const byKey = new Map(batch.map((g) => [g.key, g]));
    for (const item of reply.items ?? []) {
      const gap = typeof item.key === 'string' ? byKey.get(item.key) : undefined;
      if (!gap) continue;
      let classId: string | null = null;
      if (gap.needsClass && typeof item.classId === 'string') classId = classes.some((c) => c.id === item.classId) ? item.classId : null;
      const targetClass = classById.get(classId ?? gap.classId ?? '');
      const values: Suggestion['values'] = [];
      for (const entry of item.values ?? []) {
        if (typeof entry.dimensionId !== 'string' || typeof entry.value !== 'string') continue;
        const dimension = targetClass?.dimensions.find((d) => d.id === entry.dimensionId);
        if (!dimension || (gap.classId !== null && !gap.dimensions.some((d) => d.id === dimension.id))) continue;
        const name = entry.value.trim().replace(/\s+/g, ' ');
        if (name === '' || name.length > MAX_VALUE_LENGTH) continue;
        values.push(valueOf(dimension, name));
      }
      if (classId !== null || values.length > 0) result.suggestions.push({ key: gap.key, name: gap.name, classId, className: classId === null ? null : (classById.get(classId)?.name ?? null), values });
    }
  }
  // What the market gave joins the model's answer for the same position, or stands alone.
  for (const gap of gaps) {
    const values = known.get(gap.key);
    if (!values) continue;
    const found = result.suggestions.find((x) => x.key === gap.key);
    if (found) found.values.push(...values);
    else result.suggestions.push({ key: gap.key, name: gap.name, classId: null, className: null, values });
  }
  return result;
}
