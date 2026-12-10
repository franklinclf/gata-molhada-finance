import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { aiOptionsView, liveAiConfig, saveAiOptions } from '../../src/ai/settings.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-11-02T12:00:00Z');
const open = () => openSqliteStore(':memory:', MIGRATIONS);

test('without a saved choice the environment decides', () => {
  const store = open();
  const config = liveAiConfig(store, { AI_ENABLED: 'on', OPENROUTER_API_KEY: 'k', AI_MODEL: 'vendor/model-a', AI_MONTHLY_BUDGET_USD: '5' });
  assert.equal(config.enabled, true);
  assert.equal(config.models[0], 'vendor/model-a');
  assert.equal(config.monthlyBudgetUsd, 5);
});

test('a saved choice wins over the environment, and null brings the environment back', () => {
  const store = open();
  const env = { AI_ENABLED: 'on', OPENROUTER_API_KEY: 'k', AI_MODEL: 'vendor/model-a' };
  assert.equal(saveAiOptions(store, { enabled: false, model: 'vendor/model-b', fallbackModel: 'vendor/model-c', matchModel: 'vendor/model-d', monthlyBudgetUsd: 1.234 }, NOW).ok, true);
  const config = liveAiConfig(store, env);
  assert.equal(config.enabled, false);
  assert.deepEqual(config.models, ['vendor/model-b', 'vendor/model-c']);
  assert.equal(config.matchModels[0], 'vendor/model-d');
  assert.equal(config.monthlyBudgetUsd, 1.23);
  assert.equal(config.apiKey, 'k', 'the key only comes from the environment');
  saveAiOptions(store, { enabled: null, model: null }, NOW);
  const back = liveAiConfig(store, env);
  assert.equal(back.enabled, true);
  assert.equal(back.models[0], 'vendor/model-a');
  assert.equal(back.models[1], 'vendor/model-c', 'a field that was not sent stays as saved');
  assert.equal(aiOptionsView(store, env).keyConfigured, true);
  assert.equal(aiOptionsView(store, {}).keyConfigured, false);
});

test('values that are not a model id or a sensible budget are refused', () => {
  const store = open();
  for (const input of [{ enabled: 'on' }, { model: 'no-slash' }, { model: 'a/b c' }, { fallbackModel: 5 }, { monthlyBudgetUsd: -1 }, { monthlyBudgetUsd: 1001 }, { monthlyBudgetUsd: '3' }]) {
    assert.equal(saveAiOptions(store, input, NOW).ok, false, JSON.stringify(input));
  }
  assert.deepEqual(aiOptionsView(store, {}).saved, {});
});
