import type { Store } from '../store/store.ts';
import { loadAiConfig, type AiConfig } from './job.ts';

/** Setting that holds the options the owner chose on the screen (JSON). What is missing there comes from the environment. */
export const AI_OPTIONS_KEY = 'ai_options';

export interface AiOptions {
  enabled?: boolean;
  model?: string;
  fallbackModel?: string;
  matchModel?: string;
  monthlyBudgetUsd?: number;
}

export interface AiOptionsView {
  /** Whether an OpenRouter key is set. The key itself stays in the environment. */
  keyConfigured: boolean;
  /** What is in force: the owner's choice, or else the environment's, or else the built-in default. */
  effective: { enabled: boolean; model: string; fallbackModel: string; matchModel: string; monthlyBudgetUsd: number };
  /** What the owner saved, so the screen can tell a chosen value from a default. */
  saved: AiOptions;
}

export type AiOptionsResult = { ok: true } | { ok: false; status: number; error: string };

const MODEL = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i;
const MAX_MODEL = 80;
const MAX_BUDGET = 1000;

export function readAiOptions(store: Store): AiOptions {
  try {
    const parsed: unknown = JSON.parse(store.getSetting(AI_OPTIONS_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    const o = parsed as Record<string, unknown>;
    const out: AiOptions = {};
    if (typeof o.enabled === 'boolean') out.enabled = o.enabled;
    for (const key of ['model', 'fallbackModel', 'matchModel'] as const) if (typeof o[key] === 'string' && MODEL.test(o[key])) out[key] = o[key];
    if (typeof o.monthlyBudgetUsd === 'number' && Number.isFinite(o.monthlyBudgetUsd) && o.monthlyBudgetUsd >= 0) out.monthlyBudgetUsd = o.monthlyBudgetUsd;
    return out;
  } catch {
    return {};
  }
}

/** The configuration in force now: the environment's values with the owner's choices on top. Read at each use, so a change applies without a restart. */
export function liveAiConfig(store: Store, env: Record<string, string | undefined>): AiConfig {
  const base = loadAiConfig(env);
  const o = readAiOptions(store);
  return {
    ...base,
    enabled: o.enabled ?? base.enabled,
    models: [o.model ?? base.models[0]!, o.fallbackModel ?? base.models[1]!],
    matchModels: [o.matchModel ?? base.matchModels[0]!, ...base.matchModels.slice(1)],
    monthlyBudgetUsd: o.monthlyBudgetUsd ?? base.monthlyBudgetUsd,
  };
}

export function aiOptionsView(store: Store, env: Record<string, string | undefined>): AiOptionsView {
  const config = liveAiConfig(store, env);
  return {
    keyConfigured: config.apiKey !== null,
    effective: { enabled: config.enabled, model: config.models[0]!, fallbackModel: config.models[1]!, matchModel: config.matchModels[0]!, monthlyBudgetUsd: config.monthlyBudgetUsd },
    saved: readAiOptions(store),
  };
}

const bad = (error: string): AiOptionsResult => ({ ok: false, status: 400, error });

/**
 * Saves the options sent. A field that is absent is left as it was, and null clears it back to the environment's value.
 * A model is an OpenRouter id (vendor/name); the budget is in US$ per month.
 */
export function saveAiOptions(store: Store, input: Record<string, unknown>, now: Date): AiOptionsResult {
  const options = readAiOptions(store);
  if (input.enabled !== undefined) {
    if (input.enabled === null) delete options.enabled;
    else if (typeof input.enabled === 'boolean') options.enabled = input.enabled;
    else return bad('enabled must be true, false or null');
  }
  for (const key of ['model', 'fallbackModel', 'matchModel'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (value === null || value === '') delete options[key];
    else if (typeof value === 'string' && value.trim().length <= MAX_MODEL && MODEL.test(value.trim())) options[key] = value.trim();
    else return bad(`${key} must be a model id like vendor/name`);
  }
  if (input.monthlyBudgetUsd !== undefined) {
    const value = input.monthlyBudgetUsd;
    if (value === null) delete options.monthlyBudgetUsd;
    else if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_BUDGET) options.monthlyBudgetUsd = Math.round(value * 100) / 100;
    else return bad(`monthlyBudgetUsd must be a number from 0 to ${MAX_BUDGET}`);
  }
  store.setSetting(AI_OPTIONS_KEY, JSON.stringify(options), now.toISOString());
  return { ok: true };
}
