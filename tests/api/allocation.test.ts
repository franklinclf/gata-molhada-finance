import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { adjustedTargets, allocationView, assetMatches, importAssets, issuerOf, parsePlan, savePlan, starterPlan, type Plan, type PlanClass } from '../../src/api/allocation.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-16T15:00:00Z');
const T = NOW.toISOString();

const cls = (id: string, name: string, targetPct: number, extra: Partial<PlanClass> = {}): PlanClass => ({ id, name, targetPct, capPct: null, minWealth: null, outside: false, autoKind: null, dimensions: [], ...extra });

test('a class below its minimum value counts as zero and its share goes to the others by their targets, up to their caps', () => {
  const classes = [
    cls('rf', 'Renda Fixa', 40),
    cls('ac', 'Ações', 25),
    cls('in', 'Internacional', 25, { minWealth: 10_000_000 }),
    cls('fi', 'Fundos', 5),
    cls('cr', 'Cripto', 5, { capPct: 5 }),
  ];
  const small = adjustedTargets(classes, 866_731);
  const rounded = Object.fromEntries([...small].map(([id, t]) => [id, Math.round(t.pct * 100) / 100]));
  assert.deepEqual(rounded, { rf: 54.29, ac: 33.93, in: 0, fi: 6.79, cr: 5 });
  assert.equal(small.get('in')!.inactive, true);
  assert.equal(small.get('cr')!.capped, true, 'a class held at its cap says so');
  const sum = [...small.values()].reduce((s, t) => s + t.pct, 0);
  assert.ok(Math.abs(sum - 100) < 1e-6);
  // Past the minimum nothing moves.
  const big = adjustedTargets(classes, 20_000_000);
  assert.deepEqual([...big.values()].map((t) => t.pct), [40, 25, 25, 5, 5]);
});

test('with every other class capped, the freed share stays unassigned instead of breaking a cap', () => {
  const t = adjustedTargets([cls('a', 'A', 50, { minWealth: 100 }), cls('b', 'B', 50, { capPct: 55 })], 10);
  assert.equal(t.get('b')!.pct, 55);
});

test('the plan is checked: names, shares, duplicates and choices that point at nothing', () => {
  const bad = (body: unknown) => parsePlan(body);
  assert.equal(bad(null).ok, false);
  assert.equal(bad({ classes: [{ name: '', targetPct: 10 }] }).ok, false);
  assert.equal(bad({ classes: [{ name: 'A', targetPct: 101 }] }).ok, false);
  assert.equal(bad({ classes: [{ name: 'A', targetPct: 60 }, { name: 'a', targetPct: 10 }] }).ok, false, 'same name');
  assert.equal(bad({ classes: [{ name: 'A', targetPct: 60 }, { name: 'B', targetPct: 50 }] }).ok, false, 'over 100%');
  assert.equal(bad({ classes: [{ name: 'A', targetPct: 60 }, { name: 'B', targetPct: 50, outside: true }] }).ok, true, 'the reserve is not part of the sum');
  assert.equal(bad({ classes: [{ name: 'A', targetPct: 10, minWealth: 12.5 }] }).ok, false);
  assert.equal(bad({ classes: [{ name: 'A', targetPct: 10, dimensions: [{ name: 'D', values: [{ name: 'x', targetPct: 70 }, { name: 'y', targetPct: 40 }] }] }] }).ok, false, 'values over 100% of the class');
  const ok = parsePlan({ classes: [{ name: 'A', targetPct: 10, dimensions: [{ name: 'D', values: [{ name: 'x', targetPct: 50 }] }] }], positions: { 'p:1': { classId: 'nope', values: { nope: 'x' } }, 'p:2': { classId: null } } });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.deepEqual(Object.keys(ok.value.positions), ['p:2'], 'a choice that points at a missing class is dropped');
    assert.match(ok.value.classes[0]!.id, /^[a-z0-9]{8}$/);
  }
});

function seeded(plan: Plan | null) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  const p = (id: string, name: string, type: string, subtype: string | null, balance: number, extra: Record<string, unknown> = {}) => ({
    externalId: id, externalItemId: 'item', institution: 'Corretora', type, subtype, name, code: null, balance, amountOriginal: null, quantity: 1,
    purchaseDate: null, dueDate: null, referenceDate: '2026-12-15', status: 'ACTIVE', rateType: null, rate: null, ...extra,
  });
  store.replaceSourceInvestments('pluggy', ['item'], [
    p('tes-ipca', 'Tesouro IPCA+ 2040', 'FIXED_INCOME', 'TREASURY', 300_000, { rateType: 'IPCA' }),
    p('tes-pre', 'Tesouro Prefixado 2032', 'FIXED_INCOME', 'TREASURY', 260_000, { rateType: 'PRE' }),
    p('cdb', 'CDB Banco X', 'FIXED_INCOME', 'CDB', 40_000, { rateType: 'CDI' }),
    p('acao1', 'ACAO1', 'EQUITY', 'STOCK', 290_000),
    p('fii1', 'FII1', 'EQUITY', 'REAL_ESTATE_FUND', 150_000),
    p('reserva', 'Tesouro Selic 2029', 'FIXED_INCOME', 'TREASURY', 100_000, { rateType: 'SELIC' }),
    p('solto', 'Algo', 'SECURITY', null, 10_000),
  ], T);
  if (plan) savePlan(store, plan, NOW);
  return store;
}

function plan(): Plan {
  const parsed = parsePlan({
    classes: [
      { id: 'resv', name: 'Reserva', targetPct: 0, outside: true },
      {
        id: 'rfix', name: 'Renda Fixa', targetPct: 40, autoKind: 'Renda fixa',
        dimensions: [
          { id: 'dxid', name: 'Indexador', auto: 'indexer', values: [{ id: 'ipca', name: 'IPCA+', targetPct: 40, aliases: [] }, { id: 'cdis', name: 'CDI (pós-fixado)', targetPct: 30, aliases: ['CDI', 'Selic'] }, { id: 'pref', name: 'Prefixado', targetPct: 30, aliases: [] }] },
          { id: 'emis', name: 'Emissor', auto: 'issuer', values: [{ id: 'publ', name: 'Título Público', targetPct: 40, aliases: [] }, { id: 'banc', name: 'Título Bancário', targetPct: 60, aliases: [] }] },
        ],
      },
      { id: 'acao', name: 'Ações Brasil', targetPct: 25, autoKind: 'Ações', dimensions: [{ id: 'setr', name: 'Setor', auto: null, values: [{ id: 'bcos', name: 'Bancos', targetPct: 60, aliases: [] }, { id: 'ener', name: 'Energia', targetPct: 40, aliases: [] }] }] },
      { id: 'intl', name: 'Internacional', targetPct: 25, minWealth: 10_000_000, autoKind: 'BDRs' },
      { id: 'fiis', name: 'Fundos Imobiliários', targetPct: 5, autoKind: 'Fundos imobiliários' },
      { id: 'crip', name: 'Cripto', targetPct: 5, capPct: 5 },
    ],
    positions: { 'pluggy:reserva': { classId: 'resv' }, 'pluggy:acao1': { values: { setr: 'bcos' } } },
  });
  assert.ok(parsed.ok);
  return (parsed as { ok: true; value: Plan }).value;
}

test('positions land in classes by their family unless the owner chose, and the reserve stays out of the analysis', () => {
  const view = allocationView(seeded(plan()), NOW);
  assert.equal(view.configured, true);
  assert.equal(view.outside, 100_000, 'the reserve');
  assert.equal(view.wealth, 300_000 + 260_000 + 40_000 + 290_000 + 150_000, 'the analyzed portfolio');
  assert.deepEqual(view.unassigned, { count: 1, value: 10_000 }, 'a position of no known family has no class');
  const byName = Object.fromEntries(view.classes.map((c) => [c.name, c]));
  assert.equal(byName['Renda Fixa']!.value, 600_000);
  assert.equal(byName['Ações Brasil']!.value, 290_000);
  assert.equal(byName['Internacional']!.inactive, true, 'below its minimum value');
  assert.equal(view.positions.find((p) => p.key === 'pluggy:reserva')!.classFrom, 'owner');
  assert.equal(view.positions.find((p) => p.key === 'pluggy:tes-ipca')!.classFrom, 'auto');
});

test('the adjusted targets, the gap and the orientation of each class', () => {
  const view = allocationView(seeded(plan()), NOW);
  const wealth = view.wealth;
  const c = Object.fromEntries(view.classes.map((x) => [x.name, x]));
  assert.ok(Math.abs(c['Renda Fixa']!.adjustedPct - 54.2857) < 0.001);
  assert.equal(c['Renda Fixa']!.targetValue, Math.round((c['Renda Fixa']!.adjustedPct / 100) * wealth));
  assert.equal(c['Renda Fixa']!.orientation, 'stop', 'above the target');
  assert.equal(c['Ações Brasil']!.orientation, 'continue');
  assert.equal(c['Cripto']!.orientation, 'continue');
  assert.equal(c['Internacional']!.orientation, 'stop', 'a target of zero is already met');
  assert.equal(c['Cripto']!.capped, true);
  assert.equal(view.targetSum, 100);
  assert.equal(c['Ações Brasil']!.gap, c['Ações Brasil']!.targetValue - 290_000);
});

test('dimensions: the default value comes from the indexer and the issuer, the owner can choose, and what has no value is listed apart', () => {
  const view = allocationView(seeded(plan()), NOW);
  const rf = view.classes.find((c) => c.id === 'rfix')!;
  const idx = rf.dimensions.find((d) => d.id === 'dxid')!;
  const byName = Object.fromEntries(idx.values.map((v) => [v.name, v.value]));
  assert.deepEqual(byName, { 'IPCA+': 300_000, 'CDI (pós-fixado)': 40_000, Prefixado: 260_000 });
  assert.ok(Math.abs(idx.values.find((v) => v.name === 'IPCA+')!.pct - 50) < 1e-9);
  assert.equal(idx.values.find((v) => v.name === 'IPCA+')!.orientation, 'stop', '50% against a target of 40%');
  const emi = rf.dimensions.find((d) => d.id === 'emis')!;
  assert.deepEqual(emi.values.map((v) => [v.name, v.value]), [['Título Público', 560_000], ['Título Bancário', 40_000]]);
  const sector = view.classes.find((c) => c.id === 'acao')!.dimensions[0]!;
  assert.equal(sector.values.find((v) => v.id === 'bcos')!.value, 290_000, 'the owner chose the sector');
  assert.equal(sector.values.find((v) => v.id === 'ener')!.orientation, 'continue');
  // A position with no value in a dimension shows under "Sem valor".
  const extra = parsePlan({ classes: plan().classes, positions: { 'pluggy:acao1': { values: { setr: null } } } });
  assert.ok(extra.ok);
  const store = seeded((extra as { ok: true; value: Plan }).value);
  const none = allocationView(store, NOW).classes.find((c) => c.id === 'acao')!.dimensions[0]!.values.find((v) => v.id === null);
  assert.equal(none?.name, 'Sem valor');
});

test('a contribution is split by what each class lacks, and inside a class by what each value lacks', () => {
  const view = allocationView(seeded(plan()), NOW, 100_000);
  const p = view.plan!;
  assert.equal(p.amount, 100_000);
  assert.equal(p.bySize, false);
  assert.equal(p.classes.reduce((s, c) => s + c.amount, 0), 100_000, 'the whole amount is placed');
  const lacking = view.classes.filter((c) => !c.outside && c.gap > 0);
  const total = lacking.reduce((s, c) => s + c.gap, 0);
  for (const c of p.classes) {
    const gap = lacking.find((x) => x.id === c.classId)!.gap;
    assert.ok(Math.abs(c.amount - (100_000 * gap) / total) <= 1, c.name);
  }
  assert.deepEqual(p.classes.map((c) => c.name).sort(), ['Ações Brasil', 'Cripto', 'Fundos Imobiliários'].filter((n) => lacking.some((x) => x.name === n)).sort());
  const acoes = p.classes.find((c) => c.name === 'Ações Brasil')!;
  assert.equal(acoes.dimensions[0]!.lines.reduce((s, l) => s + l.amount, 0), acoes.amount);
  assert.equal(acoes.dimensions[0]!.lines[0]!.name, 'Energia', 'only the sector below its target gets any');
  assert.ok(p.classes.every((c) => c.afterPct > 0));
});

test('with nothing lacking the contribution follows the targets, and a plan without classes gives no analysis', () => {
  const store = seeded(parsePlan({ classes: [{ id: 'a', name: 'Tudo', targetPct: 100, autoKind: 'Renda fixa' }] }).ok ? (parsePlan({ classes: [{ id: 'a', name: 'Tudo', targetPct: 100, autoKind: 'Renda fixa' }] }) as { ok: true; value: Plan }).value : null);
  const view = allocationView(store, NOW, 5000);
  assert.equal(view.plan!.bySize, true);
  assert.equal(view.plan!.classes[0]!.amount, 5000);
  const empty = allocationView(seeded(null), NOW, 5000);
  assert.deepEqual([empty.configured, empty.wealth, empty.plan?.classes.length], [false, 0, 0]);
});

test('issuer of a fixed-income position', () => {
  assert.equal(issuerOf({ type: 'FIXED_INCOME', subtype: 'TREASURY', name: 'x' }), 'Título Público');
  assert.equal(issuerOf({ type: 'FIXED_INCOME', subtype: 'LCI', name: 'x' }), 'Título Bancário');
  assert.equal(issuerOf({ type: 'FIXED_INCOME', subtype: 'CRA', name: 'x' }), 'Crédito Privado');
  assert.equal(issuerOf({ type: 'EQUITY', subtype: 'STOCK', name: 'x' }), null);
});

test('the routes read the analysis, save the plan, and make the starter once', () => {
  const store = seeded(null);
  const call = (method: string, path: string, params = '', payload?: unknown) => apiRoute(method, path, new URLSearchParams(params), store, NOW, payload === undefined ? '' : JSON.stringify(payload));
  assert.equal((call('GET', '/api/allocation')!.body as { configured: boolean }).configured, false);
  assert.equal(call('POST', '/api/allocation/starter')?.status, 200);
  assert.equal(call('POST', '/api/allocation/starter')?.status, 409);
  const body = call('GET', '/api/allocation', 'amount=100000')!.body as { classes: unknown[]; config: Plan; plan: unknown };
  assert.equal(body.config.classes.length, starterPlan().classes.length);
  assert.ok(body.plan);
  assert.equal(call('GET', '/api/allocation', 'amount=0')?.status, 400);
  assert.equal(call('GET', '/api/allocation', 'amount=12.5')?.status, 400);
  assert.equal(call('PUT', '/api/allocation', '', { classes: [{ name: 'A', targetPct: 200 }] })?.status, 400);
  assert.equal(call('PUT', '/api/allocation', '', { classes: [{ name: 'A', targetPct: 30 }], positions: {} })?.status, 200);
  assert.equal(call('PATCH', '/api/allocation')?.status, 405);
});

function withAssets(): Plan {
  const base = plan();
  const parsed = parsePlan({
    ...base,
    assets: [
      { id: 'asset001', classId: 'acao', code: 'acao1', status: 'recommended', weightPct: 60, values: { setr: 'ener' } },
      { id: 'asset002', classId: 'acao', code: 'ACAO9', status: 'recommended', weightPct: 40, values: { setr: 'bcos' } },
      { id: 'asset003', classId: 'fiis', code: 'FII1', status: 'avoid' },
    ],
  });
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.error);
  return (parsed as { ok: true; value: Plan }).value;
}

test('an asset is matched by its code as a whole word, and a code inside another word does not match', () => {
  assert.equal(assetMatches('XPTO11', { code: null, name: 'FII Exemplo XPTO11' }), true);
  assert.equal(assetMatches('XPTO11', { code: ' xpto11 ', name: 'qualquer' }), true);
  assert.equal(assetMatches('PETR4', { code: null, name: 'PETR4 - Petrobras' }), true);
  assert.equal(assetMatches('TIM', { code: null, name: 'TIMS3' }), false);
  assert.equal(assetMatches('ACAO1', { code: null, name: 'XACAO10' }), false);
});

test('the asset list is checked: codes, weights and a class that must exist', () => {
  const base = plan();
  const bad = (assets: unknown[]) => parsePlan({ ...base, assets });
  assert.equal(bad([{ classId: 'acao', code: 'a b!', status: 'approved' }]).ok, false);
  assert.equal(bad([{ classId: 'acao', code: 'A1', status: 'recommended', weightPct: 60 }, { classId: 'acao', code: 'a1', status: 'approved' }]).ok, false, 'twice in a class');
  assert.equal(bad([{ classId: 'acao', code: 'A1', status: 'recommended', weightPct: 70 }, { classId: 'acao', code: 'A2', status: 'recommended', weightPct: 40 }]).ok, false, 'weights over 100%');
  const ok = bad([{ classId: 'nope', code: 'A1' }, { classId: 'acao', code: 'A2', status: 'approved', weightPct: 50, values: { setr: 'bcos', zzzz: 'x' } }]);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.assets!.length, 1, 'an asset of a missing class is dropped');
    assert.equal(ok.value.assets![0]!.weightPct, null, 'only a recommended asset has a weight');
    assert.deepEqual(ok.value.assets![0]!.values, { setr: 'bcos' });
  }
});

test('listed assets: what is held, what is missing with its target value, and what needs attention', () => {
  const view = allocationView(seeded(withAssets()), NOW);
  const acoes = view.classes.find((c) => c.id === 'acao')!;
  const held = acoes.assets.find((a) => a.code === 'ACAO1')!;
  const missing = acoes.assets.find((a) => a.code === 'ACAO9')!;
  assert.equal(held.held, true);
  assert.equal(held.value, 290_000);
  assert.equal(missing.held, false);
  assert.equal(missing.targetValue, Math.round(0.4 * acoes.targetValue), 'its weight times what the class should hold');
  assert.equal(missing.gap, missing.targetValue);
  assert.equal(missing.orientation, 'continue');
  assert.equal(held.targetValue, Math.round(0.6 * acoes.targetValue));
  // The asset gives the position its sector, unless the owner chose one: here the plan has no owner choice, so the sector is the asset's.
  const noOwner = parsePlan({ ...withAssets(), positions: {} });
  assert.ok(noOwner.ok);
  const sector = allocationView(seeded((noOwner as { ok: true; value: Plan }).value), NOW).classes.find((c) => c.id === 'acao')!.dimensions[0]!;
  assert.equal(sector.values.find((v) => v.id === 'ener')!.value, 290_000);
  // The owner's own choice wins over the asset's.
  assert.equal(allocationView(seeded(withAssets()), NOW).classes.find((c) => c.id === 'acao')!.dimensions[0]!.values.find((v) => v.id === 'bcos')!.value, 290_000);
  assert.deepEqual(view.attention.map((a) => [a.reason, a.name]), [['avoid', 'FII1']]);
  // A position on no list of a class that has a list is flagged too.
  const fiis = view.classes.find((c) => c.id === 'fiis')!;
  assert.equal(fiis.unlisted.length, 0, 'FII1 is listed, as not recommended');
  const rf = view.classes.find((c) => c.id === 'rfix')!;
  assert.equal(rf.unlisted.length, 0, 'a class with no list flags nothing');
});

test('a position of a class that has a list but is not on it is flagged', () => {
  const only = parsePlan({ ...plan(), assets: [{ classId: 'acao', code: 'OUTRA3', status: 'approved' }] });
  assert.ok(only.ok);
  const view = allocationView(seeded((only as { ok: true; value: Plan }).value), NOW);
  assert.deepEqual(view.attention.map((a) => [a.reason, a.name]), [['unlisted', 'ACAO1']]);
});

test('a contribution also says which recommended assets lack something, held or not', () => {
  const view = allocationView(seeded(withAssets()), NOW, 100_000);
  const acoes = view.plan!.classes.find((c) => c.name === 'Ações Brasil')!;
  assert.ok(acoes.assets.length > 0);
  assert.equal(acoes.assets.reduce((s, a) => s + a.amount, 0), acoes.amount);
  assert.ok(acoes.assets.every((a) => a.code === 'ACAO9' || a.code === 'ACAO1'));
  assert.equal(acoes.assets.find((a) => a.code === 'ACAO9')!.held, false);
});

test('a pasted list creates assets, reads the weight, the status and the sector wherever they stand, and creates the sectors it does not know', () => {
  const store = seeded(plan());
  const text = ['Ativo\tSetor\tPeso-alvo\tValor-alvo hoje', 'ACAO1\tBancos\t7,5%\tR$ 77,34', 'NOVA3; Água e Saneamento; 10,5', 'RUIM4 | Petróleo e Gás | Não recomendada', 'ACAO1;Bancos;30%;Carteira recomendada', 'x y z', '', 'LISTA3;Bancos'].join('\n');
  const result = importAssets(store, { classId: 'acao', dimensionId: 'setr', text }, NOW);
  assert.ok(result.ok, result.ok ? '' : result.error);
  if (!result.ok) return;
  assert.deepEqual([result.value.report.added, result.value.report.updated], [3 + 1, 1], 'three new, ACAO1 listed twice: the second line updates');
  assert.deepEqual(result.value.report.createdValues.sort(), ['Petróleo e Gás', 'Água e Saneamento'].sort());
  assert.equal(result.value.report.skipped.length, 1, 'the line that is not a code');
  const assets = result.value.plan.assets!;
  const by = Object.fromEntries(assets.map((a) => [a.code, a]));
  assert.deepEqual([by.ACAO1!.status, by.ACAO1!.weightPct], ['recommended', 30]);
  assert.deepEqual([by.NOVA3!.status, by.NOVA3!.weightPct], ['recommended', 10.5], 'a weight without a status is a recommended asset');
  assert.equal(by.RUIM4!.status, 'avoid');
  assert.deepEqual([by.LISTA3!.status, by.LISTA3!.weightPct], ['approved', null]);
  const sectors = result.value.plan.classes.find((c) => c.id === 'acao')!.dimensions[0]!.values.map((v) => v.name);
  assert.ok(sectors.includes('Água e Saneamento') && sectors.includes('Petróleo e Gás'));
  // What was saved is what the view reads.
  assert.equal(allocationView(store, NOW).classes.find((c) => c.id === 'acao')!.assets.length, 4);
  // Bad requests.
  assert.equal(importAssets(store, { classId: 'nope', text: 'A1' }, NOW).ok, false);
  assert.equal(importAssets(store, { classId: 'acao', dimensionId: 'zzzz', text: 'A1' }, NOW).ok, false);
  assert.equal(importAssets(store, { classId: 'acao', text: 'A2;80%;recomendada\nA3;80%;recomendada' }, NOW).ok, false, 'weights over 100% are refused whole');
});

test('the import route', () => {
  const store = seeded(plan());
  const call = (method: string, payload?: unknown) => apiRoute(method, '/api/allocation/import', new URLSearchParams(), store, NOW, payload === undefined ? '' : JSON.stringify(payload));
  assert.equal(call('GET')?.status, 405);
  assert.equal(call('POST', { classId: 'acao', text: 'ZZZ3;Bancos;10%' })?.status, 200);
  assert.equal(call('POST', { classId: 'acao' })?.status, 400);
});
