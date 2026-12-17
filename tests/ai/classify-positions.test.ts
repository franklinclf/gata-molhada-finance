import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { applyFill, allocationView, gapsOf, parsePlan, readPlan, savePlan, type Plan } from '../../src/api/allocation.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { promptFor, suggestFill } from '../../src/ai/classify-positions.ts';
import type { AiClient, ChatOptions } from '../../src/ai/openrouter.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-17T15:00:00Z');
const T = NOW.toISOString();

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  const pos = (id: string, code: string, type: string, subtype: string | null, balance: number) => ({
    externalId: id, externalItemId: 'item', institution: 'Corretora', type, subtype, name: code, code, balance, amountOriginal: null, quantity: 1,
    purchaseDate: null, dueDate: null, referenceDate: '2026-12-16', status: 'ACTIVE', rateType: null, rate: null,
  });
  store.replaceSourceInvestments('pluggy', ['item'], [
    pos('s1', 'BANC3', 'EQUITY', 'STOCK', 100_000),
    pos('s2', 'ENER3', 'EQUITY', 'STOCK', 80_000),
    pos('s3', 'DESC3', 'EQUITY', 'STOCK', 60_000),
    pos('f1', 'LOGI11', 'EQUITY', 'REAL_ESTATE_FUND', 50_000),
    pos('e1', 'CDIE11', 'ETF', 'ETF', 40_000),
  ], T);
  const parsed = parsePlan({
    classes: [
      { id: 'acao', name: 'Ações Brasil', targetPct: 50, autoKind: 'Ações', dimensions: [{ id: 'setr', name: 'Setor', values: [{ id: 'bcos', name: 'Bancos', targetPct: 50, aliases: [] }, { id: 'ener', name: 'Energia Elétrica', targetPct: 50, aliases: ['Energia'] }] }] },
      { id: 'fiis', name: 'Fundos Imobiliários', targetPct: 10, autoKind: 'Fundos imobiliários', dimensions: [{ id: 'segm', name: 'Segmento', values: [] }] },
      { id: 'rfix', name: 'Renda Fixa', targetPct: 40 },
    ],
    positions: { 'pluggy:s3': { values: { setr: null } } },
  });
  assert.ok(parsed.ok);
  savePlan(store, (parsed as { ok: true; value: Plan }).value, NOW);
  return store;
}

const fake = (answer: unknown, calls: ChatOptions[] = []): AiClient => async (options) => {
  calls.push(options);
  return { content: JSON.stringify(answer), promptTokens: 10, completionTokens: 10, costUsd: 0.001, latencyMs: 1 };
};

test('the gaps: positions with no class, and positions with no value in a division, unless the owner said none', () => {
  const gaps = gapsOf(seeded(), NOW);
  const byKey = Object.fromEntries(gaps.map((g) => [g.key, g]));
  assert.deepEqual(Object.keys(byKey).sort(), ['pluggy:e1', 'pluggy:f1', 'pluggy:s1', 'pluggy:s2']);
  assert.equal(byKey['pluggy:e1']!.needsClass, true, 'an ETF fits no class by default');
  assert.deepEqual(byKey['pluggy:s1']!.dimensions.map((d) => d.name), ['Setor']);
  assert.deepEqual(byKey['pluggy:s1']!.dimensions[0]!.values, ['Bancos', 'Energia Elétrica']);
  assert.equal(byKey['pluggy:s3'], undefined, 'the owner said "no sector" for it');
});

test('suggestions are checked against the plan: known values are matched, new names are marked, and what the model made up is dropped', async () => {
  const calls: ChatOptions[] = [];
  const client = fake({
    items: [
      { key: 'pluggy:s1', classId: null, values: [{ dimensionId: 'setr', value: 'bancos' }] },
      { key: 'pluggy:s2', classId: null, values: [{ dimensionId: 'setr', value: 'Energia' }, { dimensionId: 'zzzz', value: 'x' }] },
      { key: 'pluggy:f1', classId: null, values: [{ dimensionId: 'segm', value: 'Logística' }] },
      { key: 'pluggy:e1', classId: 'rfix', values: [] },
      { key: 'pluggy:nope', classId: 'rfix', values: [] },
    ],
  }, calls);
  const result = await suggestFill(seeded(), { client, models: ['m1'], now: () => NOW, monthlyBudgetUsd: 1 });
  assert.equal(calls.length, 1);
  assert.equal(result.asked, 4);
  const by = Object.fromEntries(result.suggestions.map((s) => [s.key, s]));
  assert.deepEqual(by['pluggy:s1']!.values, [{ dimensionId: 'setr', dimensionName: 'Setor', valueId: 'bcos', valueName: 'Bancos', isNew: false }]);
  assert.deepEqual(by['pluggy:s2']!.values.map((v) => [v.valueId, v.isNew]), [['ener', false]], 'an alias counts, and an unknown division is dropped');
  assert.deepEqual(by['pluggy:f1']!.values.map((v) => [v.valueId, v.valueName, v.isNew]), [[null, 'Logística', true]]);
  assert.deepEqual([by['pluggy:e1']!.classId, by['pluggy:e1']!.className], ['rfix', 'Renda Fixa']);
  assert.equal(by['pluggy:nope'], undefined, 'a key that was not asked about');
  assert.equal(store0(result), 0.001);
});

const store0 = (r: { costUsd: number }) => r.costUsd;

test('a model that is not sure says null, and a class that does not exist is ignored', async () => {
  const client = fake({ items: [{ key: 'pluggy:e1', classId: 'invented', values: [] }, { key: 'pluggy:s1', classId: null, values: [{ dimensionId: 'setr', value: null }] }] });
  const result = await suggestFill(seeded(), { client, models: ['m1'], now: () => NOW, monthlyBudgetUsd: 1 });
  assert.deepEqual(result.suggestions, []);
});

test('the prompt carries only what each position lacks, and the classes only when one is needed', () => {
  const gaps = gapsOf(seeded(), NOW);
  const withClass = JSON.parse(promptFor(gaps, [{ id: 'rfix', name: 'Renda Fixa', autoKind: null }])) as { classes?: unknown[]; items: Array<{ key: string; precisaClasse: boolean; divisoes: unknown[] }> };
  assert.equal(withClass.classes?.length, 1);
  assert.equal(withClass.items.find((i) => i.key === 'pluggy:s1')!.precisaClasse, false);
  const without = JSON.parse(promptFor(gaps.filter((g) => !g.needsClass), [])) as { classes?: unknown };
  assert.equal(without.classes, undefined);
});

test('a model that fails is replaced by the next one, and a month over the budget asks nothing', async () => {
  const store = seeded();
  let n = 0;
  const flaky: AiClient = async (options) => {
    n += 1;
    if (options.model === 'bad') throw new Error('HTTP 500');
    return { content: JSON.stringify({ items: [] }), promptTokens: 1, completionTokens: 1, costUsd: 0, latencyMs: 1 };
  };
  const ok = await suggestFill(store, { client: flaky, models: ['bad', 'good'], now: () => NOW, monthlyBudgetUsd: 1 });
  assert.equal(n, 2);
  assert.equal(ok.stoppedBy, null);
  const broke = await suggestFill(store, { client: async () => { throw new Error('down'); }, models: ['a', 'b'], now: () => NOW, monthlyBudgetUsd: 1 });
  assert.equal(broke.stoppedBy, 'error');
  store.recordAiUsage({ kind: 'x', model: 'm', items: 1, costUsd: 5, at: T });
  let asked = 0;
  const capped = await suggestFill(store, { client: async () => { asked += 1; return { content: '{}', promptTokens: 0, completionTokens: 0, costUsd: 0, latencyMs: 0 }; }, models: ['m'], now: () => NOW, monthlyBudgetUsd: 1 });
  assert.deepEqual([capped.stoppedBy, asked], ['budget', 0]);
});

test('accepting a suggestion sets the class and the values, creates the values that are new, and refuses what does not exist', () => {
  const store = seeded();
  const result = applyFill(store, {
    choices: [
      { key: 'pluggy:s1', values: [{ dimensionId: 'setr', valueId: 'bcos' }] },
      { key: 'pluggy:f1', values: [{ dimensionId: 'segm', valueName: 'Logística' }, { dimensionId: 'segm', valueName: 'logistica' }] },
      { key: 'pluggy:e1', classId: 'rfix' },
      { key: 'pluggy:ghost', classId: 'rfix' },
      { key: 'pluggy:s2', classId: 'nope', values: [{ dimensionId: 'setr', valueId: 'nope' }] },
    ],
  }, NOW);
  assert.ok(result.ok, result.ok ? '' : result.error);
  if (!result.ok) return;
  assert.equal(result.value.applied, 3);
  assert.deepEqual(result.value.created, ['Segmento: Logística']);
  const plan = readPlan(store);
  assert.equal(plan.positions['pluggy:s1']!.values!.setr, 'bcos');
  assert.equal(plan.positions['pluggy:e1']!.classId, 'rfix');
  assert.equal(plan.positions['pluggy:ghost'], undefined);
  assert.equal(plan.positions['pluggy:s2'], undefined);
  const view = allocationView(store, NOW);
  assert.equal(view.classes.find((c) => c.id === 'acao')!.dimensions[0]!.values.find((v) => v.id === 'bcos')!.value, 100_000);
  assert.equal(view.classes.find((c) => c.id === 'fiis')!.dimensions[0]!.values[0]!.name, 'Logística');
  assert.equal(view.classes.find((c) => c.id === 'rfix')!.value, 40_000);
  // The gaps that were filled are gone.
  assert.deepEqual(gapsOf(store, NOW).map((g) => g.key), ['pluggy:s2']);
});

test('the apply route', () => {
  const store = seeded();
  const call = (method: string, payload?: unknown) => apiRoute(method, '/api/allocation/apply', new URLSearchParams(), store, NOW, payload === undefined ? '' : JSON.stringify(payload));
  assert.equal(call('GET')?.status, 405);
  assert.equal(call('POST', { choices: [{ key: 'pluggy:e1', classId: 'rfix' }] })?.status, 200);
  assert.equal(call('POST', { nothing: true })?.status, 400);
});
