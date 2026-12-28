import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parsePlan, savePlan, type Plan } from '../../src/api/allocation.ts';
import { apportion, balanceView, parseBalanceParams, planLevel, project, type BalanceNode, type BalanceParams, type LevelItem } from '../../src/api/balance.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { fillDeficits, placeWithLocks } from '../../src/core/balance-level.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-16T15:00:00Z');
const T = NOW.toISOString();

const params = (extra: Partial<BalanceParams> = {}): BalanceParams => ({ amount: 0, monthly: null, months: 0, returnPct: 0, tolerancePp: 2, wealth: null, sell: false, sellTo: 'edge', ...extra });
const OFF = { sell: false, bandPp: 2, sellTo: 'edge' } as const;
const ON = { sell: true, bandPp: 2, sellTo: 'edge' } as const;
const item = (id: string, value: number, share: number, extra: Partial<LevelItem> = {}): LevelItem => ({ id, value, share, ...extra });
const sumOf = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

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

test('whole cents that add up: the leftover goes to the largest fraction, then the larger share', () => {
  assert.deepEqual(apportion([1 / 3, 1 / 3, 1 / 3], 1, [0.5, 0.3, 0.2]), [1, 0, 0]);
  assert.deepEqual(apportion([33.4, 33.3, 33.3], 100, [1, 1, 1]), [34, 33, 33]);
  assert.equal(sumOf(apportion([10.5, 20.5, 69], 100, [1, 1, 1])), 100);
});

test('a contribution below what balancing takes goes to whoever is furthest below, and nothing to what is above', () => {
  const r = planLevel([item('a', 600, 0.5), item('b', 300, 0.3), item('c', 100, 0.2)], 100, OFF);
  // Targets at 1100: 550, 330, 220. a is above and gets nothing; b and c fill up.
  assert.equal(r.lines.get('a')!.phase1 + r.lines.get('a')!.phase2, 0);
  assert.equal(sumOf([...r.lines.values()].map((l) => l.phase1 + l.phase2)), 100);
  assert.ok(r.lines.get('c')!.phase1 > r.lines.get('b')!.phase1, 'the line furthest below gets more');
  assert.equal([...r.lines.values()].every((l) => l.phase2 === 0), true, 'the surplus phase is empty while something still lacks');
});

test('a short contribution closes the largest gaps first, so the largest distance from the targets is as small as it can be', () => {
  // Targets at 1100: 550, 330, 220. Gaps: b 30, c 120. Closing the gaps together leaves 25 short in both.
  const r = planLevel([item('a', 600, 0.5), item('b', 300, 0.3), item('c', 100, 0.2)], 100, OFF);
  assert.equal(r.lines.get('b')!.phase1, 5);
  assert.equal(r.lines.get('c')!.phase1, 95);
  // Filling by the ratio to the target would put all 100 in c and leave b 30 short: a worse largest gap.
  const worst = Math.max(...[['b', 330], ['c', 220]].map(([id, target]) => Math.abs(r.lines.get(id as string)!.after - (target as number))));
  assert.ok(worst <= 25 + 1e-9);
  assert.deepEqual(fillDeficits([0, 10], [5, 30], 10).map((v) => Math.round(v * 100) / 100), [0, 10]);
  assert.deepEqual(fillDeficits([0, 10], [50, 30], 10), [10, 0]);
});

test('with amounts fixed by hand, the free lines share the rest by their gaps, and with nothing fixed they match the plan', () => {
  const items = [item('a', 600, 0.5), item('b', 300, 0.3), item('c', 100, 0.2)];
  for (const amount of [100, 250, 1000]) {
    const plan = planLevel(items, amount, OFF);
    const free = placeWithLocks(items, amount, [null, null, null]);
    assert.deepEqual(free.buys, items.map((i) => plan.lines.get(i.id)!.phase1 + plan.lines.get(i.id)!.phase2), `amount ${amount}`);
  }
  const fixed = placeWithLocks(items, 1000, [null, 400, null]);
  assert.equal(fixed.buys[1], 400);
  assert.equal(sumOf(fixed.buys), 1000);
  // Targets at 2000: a 1000, c 400. a lacks 400 and c 300; the 600 left closes both to 50 short.
  assert.deepEqual([fixed.buys[0], fixed.buys[2]], [350, 250]);
  assert.deepEqual(placeWithLocks(items, 300, [100, 100, 50]), { buys: [100, 100, 50], unplaced: 50 });
  assert.equal(placeWithLocks([item('a', 0, 0), item('b', 0, 1)], 100, [null, null]).buys[0], 0, 'a line without a target takes nothing');
});

test('once balanced, the surplus is spread by the targets, and every line lands on its target', () => {
  const items = [item('a', 600, 0.5), item('b', 300, 0.3), item('c', 100, 0.2)];
  const first = planLevel(items, 0, OFF);
  assert.equal(first.buyOnly, 200, 'a holds 600 and is half of the portfolio: it takes 1200 in all, so 200 more than the 1000 held');
  const exact = planLevel(items, 200, OFF);
  assert.equal(exact.lines.get('a')!.phase1 + exact.lines.get('b')!.phase1 + exact.lines.get('c')!.phase1, 200);
  assert.deepEqual([...exact.lines.values()].map((l) => l.after), [600, 360, 240], 'on target at 1200');
  const more = planLevel(items, 1200, OFF);
  assert.equal(sumOf([...more.lines.values()].map((l) => l.phase1)), 200);
  assert.equal(sumOf([...more.lines.values()].map((l) => l.phase2)), 1000);
  assert.deepEqual([...more.lines.values()].map((l) => l.after), [1100, 660, 440], 'the 2200 that results is split 50/30/20');
});

test('the cents of every phase add up exactly', () => {
  const items = [item('a', 33, 1 / 3), item('b', 33, 1 / 3), item('c', 34, 1 / 3)];
  for (const amount of [1, 2, 3, 7, 100, 1001]) {
    const r = planLevel(items, amount, OFF);
    assert.equal(sumOf([...r.lines.values()].map((l) => l.phase1 + l.phase2)), amount, `amount ${amount}`);
  }
});

test('without selling, what is not recommended or has a target of zero is frozen: it takes nothing and keeps its weight in the base', () => {
  const r = planLevel([item('bad', 200, 0, { avoid: true }), item('a', 100, 0.5), item('b', 100, 0.5)], 200, OFF);
  assert.equal(r.lines.get('bad')!.phase1 + r.lines.get('bad')!.phase2, 0);
  assert.equal(r.lines.get('bad')!.frozen, 'avoid');
  assert.equal(r.lines.get('bad')!.after, 200);
  assert.equal(r.lines.get('a')!.after, 200);
});

test('selling: what is not recommended goes whole and pays for what is below', () => {
  const r = planLevel([item('bad', 200, 0, { avoid: true }), item('a', 50, 0.5), item('b', 150, 0.5)], 0, ON);
  assert.equal(r.lines.get('bad')!.sell, 200);
  assert.equal(r.lines.get('bad')!.after, 0);
  assert.equal(r.lines.get('a')!.phase1 + r.lines.get('a')!.phase2, 150);
  assert.equal(r.lines.get('b')!.phase1 + r.lines.get('b')!.phase2, 50, 'each ends at half of the 400');
  assert.equal(sumOf([...r.lines.values()].map((l) => l.after)), 400);
});

test('selling stops at the edge of the band, or goes to the target when asked', () => {
  const items = [item('a', 700, 0.5), item('b', 300, 0.5)];
  // a is 20 pp above its target. Band of 2 pp of 1000 = 20.
  const edge = planLevel(items, 0, ON);
  assert.equal(edge.lines.get('a')!.sell, 700 - 520);
  const target = planLevel(items, 0, { sell: true, bandPp: 2, sellTo: 'target' });
  assert.equal(target.lines.get('a')!.sell, 200);
  assert.equal(target.lines.get('b')!.phase1, 200);
  // Inside the band nothing is sold.
  assert.equal(planLevel([item('a', 515, 0.5), item('b', 485, 0.5)], 0, ON).lines.get('a')!.sell, 0);
});

test('a line is never both bought and sold, and money in equals money out', () => {
  const items = [item('a', 700, 0.4), item('b', 200, 0.4), item('c', 100, 0.2)];
  const r = planLevel(items, 50, ON);
  for (const l of r.lines.values()) assert.ok(l.sell === 0 || l.phase1 + l.phase2 === 0, l.id);
  assert.equal(sumOf([...r.lines.values()].map((l) => l.after)), 1050);
});

test('a level that must give money back drains the lines furthest above their targets', () => {
  const r = planLevel([item('a', 700, 0.5), item('b', 300, 0.5)], -100, ON);
  assert.equal(sumOf([...r.lines.values()].map((l) => l.sell)) - sumOf([...r.lines.values()].map((l) => l.phase1 + l.phase2)), 100);
  assert.equal(sumOf([...r.lines.values()].map((l) => l.after)), 900);
});

test('shares that leave something over go to the line without a target of its own', () => {
  const r = planLevel([item('a', 500, 0.5), item('rest', 500, 0.5, { rest: true })], 1000, OFF);
  assert.equal(sumOf([...r.lines.values()].map((l) => l.phase1 + l.phase2)), 1000);
  assert.equal(r.lines.get('rest')!.after, 1000);
});

const byName = (nodes: BalanceNode[]) => Object.fromEntries(nodes.map((n) => [n.name, n]));

test('the contribution first balances the classes, then spreads the surplus by the targets', () => {
  const store = seeded(plan());
  const small = balanceView(store, NOW, params({ amount: 100_000 }));
  const classes = byName(small.classes);
  assert.equal(small.totals.buy, 100_000);
  assert.equal(small.totals.phase2, 0, 'the amount is below what balancing takes');
  assert.equal(classes['Renda Fixa']!.buy, 0, 'above its target: nothing without selling');
  assert.equal(classes['Fundos Imobiliários']!.buy, 0);
  assert.ok(classes['Cripto']!.buy > 0);
  assert.equal(classes['Internacional']!.buy, 0, 'below its minimum value it counts as zero');
  assert.ok(small.warnings.some((w) => w.code === 'amountBelowBuyOnly'));
  const big = balanceView(store, NOW, params({ amount: 5_000_000 }));
  assert.equal(big.totals.buy, 5_000_000);
  assert.ok(big.totals.phase2 > 0, 'the surplus is spread once the classes are on target');
  assert.equal(big.warnings.some((w) => w.code === 'amountBelowBuyOnly'), false);
});

test('inside a class, the money follows the assets, or the values of a division, and the cents add up', () => {
  const store = seeded(plan());
  const v = balanceView(store, NOW, params({ amount: 5_000_000 }));
  const acoes = byName(v.classes)['Ações Brasil']!;
  assert.equal(acoes.split, 'Ativos');
  assert.equal(sumOf(acoes.children.map((c) => c.buy)), acoes.buy);
  const rf = byName(v.classes)['Renda Fixa']!;
  assert.equal(rf.split, 'Indexador');
  assert.equal(sumOf(rf.children.map((c) => c.buy - c.sell)), rf.buy - rf.sell);
  assert.deepEqual(rf.children.map((c) => c.name).sort(), ['CDI', 'IPCA+', 'Prefixado']);
});

test('selling allowed: the asset that is not recommended is sold whole and the classes above their band come down', () => {
  const store = seeded(plan());
  const v = balanceView(store, NOW, params({ sell: true }));
  const classes = byName(v.classes);
  assert.ok(classes['Renda Fixa']!.sell > 0);
  assert.equal(classes['Fundos Imobiliários']!.current, 150_000);
  const fiiAsset = classes['Fundos Imobiliários']!.children.find((c) => c.name === 'FII1');
  assert.ok(classes['Fundos Imobiliários']!.sell > 0);
  assert.ok(!fiiAsset || fiiAsset.sell === fiiAsset.current);
  assert.equal(v.totals.buy, v.totals.sell, 'with nothing put in, what is bought is what is sold');
  assert.ok(v.totals.distanceAfter < v.totals.distanceBefore);
  assert.ok(v.totals.turnoverPct > 0);
  const noSell = balanceView(store, NOW, params());
  assert.equal(noSell.totals.sell, 0);
  assert.equal(noSell.totals.buy, 0);
});

test('buying only: the portfolio has to grow until the biggest overweight fits its target', () => {
  const v = balanceView(seeded(plan()), NOW, params({ monthly: 50_000 }));
  assert.equal(v.buyOnly.blockers.length, 0);
  assert.equal(v.buyOnly.months, Math.ceil(v.buyOnly.contribution! / 50_000));
  assert.equal(balanceView(seeded(plan()), NOW, params()).buyOnly.months, null, 'no monthly amount, no months');
  const exact = balanceView(seeded(plan()), NOW, params({ amount: v.buyOnly.contribution! }));
  assert.equal(exact.warnings.some((w) => w.code === 'amountBelowBuyOnly'), false);
});

test('a class with a target of zero that holds something can only be fixed by selling', () => {
  const v = balanceView(seeded(plan(0)), NOW, params());
  assert.deepEqual(v.buyOnly.blockers.map((b) => b.name), ['Ações Brasil']);
  assert.equal(v.buyOnly.contribution, null);
  assert.ok(v.warnings.some((w) => w.code === 'blockerZeroTarget'));
  const selling = balanceView(seeded(plan(0)), NOW, params({ sell: true }));
  assert.equal(byName(selling.classes)['Ações Brasil']!.sell, 290_000);
});

test('the projection adds the monthly amount, grows with the return, and brings the weights to the targets', () => {
  const store = seeded(plan());
  const v = balanceView(store, NOW, params({ months: 24, monthly: 100_000, tolerancePp: 1 }));
  const p = v.projection!;
  assert.equal(p.points.length, 24);
  assert.equal(p.points[0]!.wealth, 1_140_000);
  assert.equal(p.points[23]!.wealth, 1_040_000 + 24 * 100_000);
  assert.equal(p.contributed, 24 * 100_000);
  for (const point of p.points) assert.ok(Math.abs(Object.values(point.pct).reduce((s, x) => s + x, 0) - 100) < 1e-6);
  assert.ok(p.points[23]!.worst < p.points[0]!.worst, 'the portfolio moves toward its targets');
  const grown = balanceView(store, NOW, params({ months: 12, monthly: 0, returnPct: 12 })).projection!;
  assert.ok(Math.abs(grown.points[11]!.wealth - 1_040_000 * 1.12) < 1_040_000 * 0.001, 'twelve months at 12% a year');
});

test('the projection with selling reaches the targets sooner and reports what it sold', () => {
  const store = seeded(plan());
  const buying = balanceView(store, NOW, params({ months: 12, monthly: 50_000, tolerancePp: 1 })).projection!;
  const selling = balanceView(store, NOW, params({ months: 12, monthly: 50_000, tolerancePp: 1, sell: true })).projection!;
  assert.equal(buying.sold, 0);
  assert.ok(selling.sold > 0);
  assert.ok(selling.points[11]!.worst <= buying.points[11]!.worst);
  assert.equal(selling.points[11]!.wealth, buying.points[11]!.wealth, 'selling does not change the size of the portfolio');
});

test('a class with a minimum value starts to count in the month the portfolio reaches it', () => {
  const v = balanceView(seeded(plan()), NOW, params({ months: 30, monthly: 500_000 }));
  const entry = v.projection!.activations.find((a) => a.name === 'Internacional')!;
  assert.equal(entry.month, 18, 'the portfolio plus the contribution reaches the minimum in month 18');
  assert.equal(v.projection!.activations.length, 1);
});

test('without money in the analysis there is nothing to project, and a class list with no wealth gives no lines', () => {
  const empty = balanceView(seeded(null), NOW, params({ months: 12, monthly: 1000 }));
  assert.equal(empty.configured, false);
  assert.equal(empty.projection, null);
  assert.deepEqual(empty.classes, []);
});

test('the targets can be read for another portfolio value', () => {
  const v = balanceView(seeded(plan()), NOW, params({ wealth: 20_000_000 }));
  const intl = v.scenario.classes.find((c) => c.name === 'Internacional')!;
  assert.equal(intl.adjustedPct, 25);
  assert.equal(intl.inactive, false);
  assert.equal(balanceView(seeded(plan()), NOW, params()).scenario.classes.find((c) => c.name === 'Internacional')!.adjustedPct, 0);
});

test('the projection helper alone: contributions follow what each class lacks', () => {
  const classes = plan().classes;
  const result = project(classes, new Map([['rfix', 100], ['acao', 0]]), 100, { monthly: 100, months: 1, returnPct: 0, tolerancePp: 2 });
  assert.equal(result.points[0]!.wealth, 200);
  assert.ok((result.points[0]!.pct.rfix ?? 100) < 100, 'the money went to the classes that lacked');
});

test('the parameters and the route', () => {
  const get = (q: Record<string, string>) => (name: string) => q[name] ?? null;
  assert.equal(parseBalanceParams(get({})).ok, true);
  assert.equal(parseBalanceParams(get({ amount: '12.5' })).ok, false);
  assert.equal(parseBalanceParams(get({ months: '241' })).ok, false);
  assert.equal(parseBalanceParams(get({ return: '300' })).ok, false);
  assert.equal(parseBalanceParams(get({ tolerance: '-1' })).ok, false);
  assert.equal(parseBalanceParams(get({ sell: '2' })).ok, false);
  assert.equal(parseBalanceParams(get({ sellTo: 'half' })).ok, false);
  const ok = parseBalanceParams(get({ sell: '1', sellTo: 'target' }));
  assert.deepEqual(ok.ok && [ok.value.sell, ok.value.sellTo], [true, 'target']);
  const store = seeded(plan());
  const call = (method: string, q = '') => apiRoute(method, '/api/allocation/balance', new URLSearchParams(q), store, NOW, '');
  assert.equal(call('GET', 'amount=100000&monthly=50000&months=12&sell=1')?.status, 200);
  assert.equal(call('GET', 'months=x')?.status, 400);
  assert.equal(call('POST')?.status, 405);
});
