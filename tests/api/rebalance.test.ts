import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parsePlan, savePlan, type Plan } from '../../src/api/allocation.ts';
import { parseRebalanceParams, project, rebalanceView, type RebalanceParams } from '../../src/api/rebalance.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-16T15:00:00Z');
const T = NOW.toISOString();

const params = (extra: Partial<RebalanceParams> = {}): RebalanceParams => ({ amount: 0, monthly: null, months: 0, returnPct: 0, tolerancePp: 2, wealth: null, ...extra });

function plan(targetOfStocks = 25): Plan {
  const parsed = parsePlan({
    classes: [
      {
        id: 'rfix', name: 'Renda Fixa', targetPct: 40, autoKind: 'Renda fixa',
        dimensions: [{ id: 'dxid', name: 'Indexador', auto: 'indexer', values: [{ id: 'ipca', name: 'IPCA+', targetPct: 40, aliases: [] }, { id: 'cdis', name: 'CDI', targetPct: 30, aliases: ['Selic'] }, { id: 'pref', name: 'Prefixado', targetPct: 30, aliases: [] }] }],
      },
      { id: 'acao', name: 'Ações Brasil', targetPct: targetOfStocks, autoKind: 'Ações' },
      { id: 'intl', name: 'Internacional', targetPct: 25, minWealth: 10_000_000, autoKind: 'BDRs' },
      { id: 'fiis', name: 'Fundos Imobiliários', targetPct: 5, autoKind: 'Fundos imobiliários' },
      { id: 'crip', name: 'Cripto', targetPct: 5, capPct: 5 },
    ],
    positions: {},
    assets: [{ classId: 'fiis', code: 'FII1', status: 'avoid' }, { classId: 'acao', code: 'ACAO1', status: 'recommended', weightPct: 100 }],
  });
  assert.ok(parsed.ok);
  return (parsed as { ok: true; value: Plan }).value;
}

function seeded(p: Plan | null) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  const pos = (id: string, name: string, type: string, subtype: string | null, balance: number, extra: Record<string, unknown> = {}) => ({
    externalId: id, externalItemId: 'item', institution: 'Corretora', type, subtype, name, code: null, balance, amountOriginal: null, quantity: 1,
    purchaseDate: null, dueDate: null, referenceDate: '2026-12-15', status: 'ACTIVE', rateType: null, rate: null, ...extra,
  });
  store.replaceSourceInvestments('pluggy', ['item'], [
    pos('tes-ipca', 'Tesouro IPCA+ 2040', 'FIXED_INCOME', 'TREASURY', 300_000, { rateType: 'IPCA' }),
    pos('tes-pre', 'Tesouro Prefixado 2032', 'FIXED_INCOME', 'TREASURY', 260_000, { rateType: 'PRE' }),
    pos('cdb', 'CDB Banco X', 'FIXED_INCOME', 'CDB', 40_000, { rateType: 'CDI' }),
    pos('acao1', 'ACAO1', 'EQUITY', 'STOCK', 290_000),
    pos('fii1', 'FII1', 'EQUITY', 'REAL_ESTATE_FUND', 150_000),
  ], T);
  if (p) savePlan(store, p, NOW);
  return store;
}

test('every class gets the trade that takes it to its target, selling what is above', () => {
  const v = rebalanceView(seeded(plan()), NOW, params());
  assert.equal(v.wealth, 1_040_000);
  const byName = Object.fromEntries(v.trades.map((t) => [t.name, t]));
  assert.ok(byName['Renda Fixa']!.delta < 0, 'above its target: sell');
  assert.ok(byName['Ações Brasil']!.delta > 0);
  assert.ok(byName['Cripto']!.delta > 0);
  assert.equal(byName['Internacional']!.delta, 0, 'a class below its minimum counts as zero');
  assert.ok(Math.abs(v.trades.reduce((s, t) => s + t.delta, 0)) <= v.trades.length, 'with nothing put in, buys and sells cancel out');
  assert.equal(v.buyTotal - v.sellTotal, v.trades.reduce((s, t) => s + t.delta, 0));
  assert.equal(byName['Renda Fixa']!.onTarget, false);
});

test('a contribution made now is part of the portfolio the targets are applied to', () => {
  const v = rebalanceView(seeded(plan()), NOW, params({ amount: 200_000 }));
  assert.equal(v.afterWealth, 1_240_000);
  assert.ok(Math.abs(v.trades.reduce((s, t) => s + t.delta, 0) - 200_000) <= v.trades.length);
  const stocks = v.trades.find((t) => t.name === 'Ações Brasil')!;
  assert.equal(stocks.targetValue, Math.round((stocks.adjustedPct / 100) * 1_240_000));
});

test('inside a class, the values with a target and the listed assets get their own trades', () => {
  const v = rebalanceView(seeded(plan()), NOW, params());
  const rf = v.trades.find((t) => t.name === 'Renda Fixa')!;
  const ipca = rf.values.find((l) => l.name === 'IPCA+')!;
  assert.equal(ipca.delta, Math.round(0.4 * rf.targetValue) - 300_000);
  assert.equal(ipca.dimension, 'Indexador');
  const fii = v.trades.find((t) => t.name === 'Fundos Imobiliários')!;
  assert.deepEqual(fii.assets, [{ id: fii.assets[0]!.id, name: 'FII1', delta: -150_000 }], 'an asset the consultant does not recommend is sold whole');
  const acoes = v.trades.find((t) => t.name === 'Ações Brasil')!;
  assert.equal(acoes.assets[0]!.name, 'ACAO1');
  assert.equal(acoes.assets[0]!.delta, acoes.targetValue - 290_000);
});

test('buying only: the portfolio has to grow until the biggest overweight fits its target', () => {
  const v = rebalanceView(seeded(plan()), NOW, params({ monthly: 50_000 }));
  const fiis = v.trades.find((t) => t.name === 'Fundos Imobiliários')!;
  assert.equal(v.buyOnly.blockers.length, 0);
  assert.equal(v.buyOnly.contribution, Math.ceil(150_000 / (fiis.adjustedPct / 100)) - 1_040_000, 'the real estate fund class needs the most room');
  assert.equal(v.buyOnly.months, Math.ceil(v.buyOnly.contribution! / 50_000));
  assert.equal(rebalanceView(seeded(plan()), NOW, params()).buyOnly.months, null, 'no monthly amount, no months');
});

test('a class with a target of zero that holds something can only be fixed by selling', () => {
  const v = rebalanceView(seeded(plan(0)), NOW, params());
  // Stocks have a target of zero; the freed share goes to the others.
  assert.deepEqual(v.buyOnly.blockers.map((b) => b.name), ['Ações Brasil']);
  assert.equal(v.buyOnly.contribution, null);
});

test('the projection adds the monthly amount, grows with the return, and brings the weights to the targets', () => {
  const store = seeded(plan());
  const v = rebalanceView(store, NOW, params({ months: 24, monthly: 100_000, tolerancePp: 1 }));
  const p = v.projection!;
  assert.equal(p.points.length, 24);
  assert.equal(p.points[0]!.wealth, 1_140_000);
  assert.equal(p.points[23]!.wealth, 1_040_000 + 24 * 100_000);
  for (const point of p.points) assert.ok(Math.abs(Object.values(point.pct).reduce((s, x) => s + x, 0) - 100) < 1e-6);
  assert.ok(p.points[23]!.worst < p.points[0]!.worst, 'the portfolio moves toward its targets');
  // A return grows the portfolio beyond what was put in.
  const grown = rebalanceView(store, NOW, params({ months: 12, monthly: 0, returnPct: 12 })).projection!;
  assert.ok(Math.abs(grown.points[11]!.wealth - 1_040_000 * 1.12) < 1_040_000 * 0.001, 'twelve months at 12% a year');
});

test('a class with a minimum value starts to count in the month the portfolio reaches it', () => {
  const v = rebalanceView(seeded(plan()), NOW, params({ months: 30, monthly: 500_000 }));
  const entry = v.projection!.activations.find((a) => a.name === 'Internacional')!;
  assert.equal(entry.month, 18, 'the portfolio plus the contribution reaches the minimum in month 18');
  assert.equal(v.projection!.activations.length, 1);
});

test('without money in the analysis there is nothing to project, and a class list with no wealth gives no trades', () => {
  const empty = rebalanceView(seeded(null), NOW, params({ months: 12, monthly: 1000 }));
  assert.equal(empty.configured, false);
  assert.equal(empty.projection, null);
  assert.deepEqual(empty.trades, []);
});

test('the targets can be read for another portfolio value', () => {
  const v = rebalanceView(seeded(plan()), NOW, params({ wealth: 20_000_000 }));
  const intl = v.scenario.classes.find((c) => c.name === 'Internacional')!;
  assert.equal(intl.adjustedPct, 25);
  assert.equal(intl.inactive, false);
  assert.equal(rebalanceView(seeded(plan()), NOW, params()).scenario.classes.find((c) => c.name === 'Internacional')!.adjustedPct, 0);
});

test('the projection helper alone: contributions follow what each class lacks', () => {
  const classes = plan().classes;
  const result = project(classes, new Map([['rfix', 100], ['acao', 0]]), 100, { monthly: 100, months: 1, returnPct: 0, tolerancePp: 2 });
  assert.equal(result.points[0]!.wealth, 200);
  assert.ok((result.points[0]!.pct.rfix ?? 100) < 100, 'the money went to the classes that lacked');
});

test('the parameters and the route', () => {
  const get = (q: Record<string, string>) => (name: string) => q[name] ?? null;
  assert.equal(parseRebalanceParams(get({})).ok, true);
  assert.equal(parseRebalanceParams(get({ amount: '12.5' })).ok, false);
  assert.equal(parseRebalanceParams(get({ months: '241' })).ok, false);
  assert.equal(parseRebalanceParams(get({ return: '300' })).ok, false);
  assert.equal(parseRebalanceParams(get({ tolerance: '-1' })).ok, false);
  const store = seeded(plan());
  const call = (method: string, q = '') => apiRoute(method, '/api/allocation/rebalance', new URLSearchParams(q), store, NOW, '');
  assert.equal(call('GET', 'amount=100000&monthly=50000&months=12')?.status, 200);
  assert.equal(call('GET', 'months=x')?.status, 400);
  assert.equal(call('POST')?.status, 405);
});
