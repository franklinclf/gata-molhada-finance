import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { priceChanges, indexerOf, investmentsView, kindOf } from '../../src/api/investments.ts';
import { balances, cashFlow, dataHealth, freshness, hiddenHealth } from '../../src/api/views.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-07T15:00:00Z');
const T = NOW.toISOString();

const account = (id: string, institution: string, balance: number): CanonicalAccount => ({
  id, institution, kind: 'checking', name: id, last4: null, balance, balanceSourceId: 'pluggy', balanceAsOf: T, creditLimit: null,
  availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [],
});
const tx = (id: string, accountId: string, day: string, amount: number, description: string, category: string | null = null): CanonicalTransaction => ({
  id, accountId, occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category, state: 'confirmed', sourceIds: ['pluggy'], excluded: false,
});
const position = (externalId: string, over: Partial<Parameters<ReturnType<typeof openSqliteStore>['replaceSourceInvestments']>[2][number]> = {}) => ({
  externalId, externalItemId: 'item', institution: 'Corretora', type: 'FIXED_INCOME', subtype: 'TREASURY', name: externalId, code: null, balance: 100000, amountOriginal: 90000, quantity: 1,
  purchaseDate: '2026-06-01', dueDate: '2030-01-01', referenceDate: '2026-12-07', status: 'ACTIVE', rateType: null, rate: null, ...over,
});

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account('bank', 'Banco', 500000), account('broker', 'Corretora', 30000)], [], T);
  store.setAccountInvestment('broker', true, T);
  const list = [
    tx('in-nov', 'bank', '2026-11-10', -200000, 'Aplicação RDB'),
    tx('in-dec', 'bank', '2026-12-02', -50000, 'Compra de Tesouro Direto: IPCA'),
    tx('out-dec', 'bank', '2026-12-03', 120000, 'Resgate RDB'),
    tx('div', 'bank', '2026-12-04', 1500, 'Entrada COR DIVIDENDOS ABCD3'),
    tx('buy-inside', 'broker', '2026-12-05', -30000, 'Compra de Tesouro Direto: SELIC'),
    tx('coffee', 'bank', '2026-12-06', -1000, 'Padaria'),
  ];
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  store.replaceSourceInvestments('pluggy', ['item'], [
    position('tesouro', { name: 'Tesouro Selic 2029', balance: 105000, amountOriginal: 100000, dueDate: '2029-03-01' }),
    position('fii', { name: 'FII X', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', balance: 40000, amountOriginal: null, dueDate: null, purchaseDate: null }),
    position('old', { name: 'Tesouro velho', institution: 'Outro', balance: 20000, amountOriginal: 25000, referenceDate: '2025-12-26', dueDate: '2031-01-01' }),
    position('sold', { name: 'Vendido', balance: 0, status: 'TOTAL_WITHDRAWAL' }),
    position('far', { name: 'Tesouro 2060', balance: 10000, amountOriginal: 10000, dueDate: '2060-08-15' }),
  ], T);
  return store;
}

test('positions with a balance are totalled, sold ones are left out, and the result counts only where the cost is known', () => {
  const view = investmentsView(seeded(), NOW);
  assert.deepEqual(view.positions.map((p) => p.name), ['Tesouro Selic 2029', 'FII X', 'Tesouro velho', 'Tesouro 2060']);
  assert.equal(view.total, 105000 + 40000 + 20000 + 10000);
  assert.deepEqual(view.withCost, { cost: 100000 + 25000 + 10000, value: 105000 + 20000 + 10000, result: 5000 - 5000 + 0, income: 0, positions: 3 });
  assert.equal(view.withoutCost, 1);
  assert.equal(view.positions.find((p) => p.name === 'FII X')!.result, null);
  assert.deepEqual(view.positions.map((p) => p.stale), [false, false, true, false]);
  assert.equal(view.stale, true);
  assert.deepEqual(view.byKind.map((k) => [k.kind, k.value]), [['Tesouro Direto', 135000], ['Fundos imobiliários', 40000]]);
  assert.deepEqual(view.byInstitution.map((i) => [i.institution, i.value]), [['Corretora', 155000], ['Outro', 20000]]);
});

test('the cash of an investment account is listed apart, and maturities within three years come soonest first', () => {
  const view = investmentsView(seeded(), NOW);
  assert.equal(view.cash, 30000);
  assert.deepEqual(view.maturities.map((m) => [m.name, m.dueDay]), [['Tesouro Selic 2029', '2029-03-01']], 'the ones that end after three years are left out');
});

test('months count money put in, taken out and yield, a purchase made inside an investment account included, and leave out ordinary spending', () => {
  const months = investmentsView(seeded(), NOW).months;
  assert.equal(months.length, 12);
  assert.equal(months.at(-1)!.month, '2026-12');
  const nov = months.find((m) => m.month === '2026-11')!;
  const dec = months.find((m) => m.month === '2026-12')!;
  assert.deepEqual([nov.applied, nov.redeemed, nov.yield], [200000, 0, 0]);
  assert.deepEqual([dec.applied, dec.redeemed, dec.yield], [80000, 120000, 1500]);
});

test('kinds have names in Portuguese, with a fallback by type', () => {
  assert.equal(kindOf('FIXED_INCOME', 'TREASURY'), 'Tesouro Direto');
  assert.equal(kindOf('EQUITY', 'STOCK'), 'Ações');
  assert.equal(kindOf('FIXED_INCOME', 'SOMETHING_NEW'), 'Renda fixa');
  assert.equal(kindOf('WHATEVER', null), 'Outros');
});

test('the investments route answers with the view and does not accept writes', () => {
  const store = seeded();
  const get = apiRoute('GET', '/api/investments', new URLSearchParams(), store, NOW, '');
  assert.equal(get?.status, 200);
  assert.equal((get?.body as { total: number }).total, 175000);
  assert.equal(apiRoute('POST', '/api/investments', new URLSearchParams(), store, NOW, '{}')?.status, 405);
});

test('a position can be hidden across syncs and shown again through the route', () => {
  const store = seeded();
  const put = (id: string, body: unknown) => apiRoute('PUT', `/api/investments/${encodeURIComponent(id)}`, new URLSearchParams(), store, NOW, JSON.stringify(body));

  assert.equal(put('pluggy:old', { hidden: true })?.status, 200);
  const afterHide = investmentsView(store, NOW);
  assert.deepEqual(afterHide.positions.map((p) => p.name), ['Tesouro Selic 2029', 'FII X', 'Tesouro 2060']);
  assert.deepEqual(afterHide.hiddenPositions.map((p) => p.name), ['Tesouro velho']);
  assert.equal(afterHide.total, 155000);
  assert.equal(afterHide.stale, false);

  // A new sync still reporting the stale position does not bring it back.
  store.replaceSourceInvestments('pluggy', ['item'], [
    position('tesouro', { name: 'Tesouro Selic 2029', balance: 105000, amountOriginal: 100000, dueDate: '2029-03-01' }),
    position('old', { name: 'Tesouro velho', institution: 'Outro', balance: 20000, amountOriginal: 25000, referenceDate: '2025-12-26', dueDate: '2031-01-01' }),
  ], '2026-12-08T15:00:00Z');
  assert.deepEqual(investmentsView(store, NOW).positions.map((p) => p.name), ['Tesouro Selic 2029']);
  assert.deepEqual(investmentsView(store, NOW).hiddenPositions.map((p) => p.name), ['Tesouro velho']);

  assert.equal(put('pluggy:old', { hidden: false })?.status, 200);
  assert.equal(investmentsView(store, NOW).hiddenPositions.length, 0);
  assert.equal(investmentsView(store, NOW).total, 125000);

  assert.equal(put('pluggy:missing', { hidden: true })?.status, 404);
  assert.equal(put('pluggy:old', { hidden: 'yes' })?.status, 400);
  assert.equal(apiRoute('GET', '/api/investments/pluggy%3Aold', new URLSearchParams(), store, NOW, '')?.status, 405);
});

test('cash flow counts only what moved into and out of investments from ordinary accounts, never what happens inside an investment account or a bank sweep', () => {
  const store = seeded();
  const list = store.listCanonicalTransactions({ includeExcluded: true });
  const extra = [
    tx('sweep', 'bank', '2026-12-05', -4000, 'Aplicação APL APLIC AUT MAIS'),
    tx('sweep-back', 'bank', '2026-12-06', 4000, 'Resgate RES APLIC AUT MAIS'),
  ];
  store.replaceCanonicalTransactions([...list, ...extra], [...list, ...extra].map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  const flow = cashFlow(store, { from: '2026-12-01', to: '2026-12-31' }, NOW);
  assert.deepEqual([flow.applied, flow.redeemed, flow.invested], [50000, 120000, 50000 - 120000]);
});

test('the balances do not count the cash waiting in an investment account as money to spend', () => {
  const view = balances(seeded(), NOW);
  assert.equal(view.total, 500000);
  assert.equal(view.investmentCash, 30000);
  assert.deepEqual(view.accounts.map((a) => [a.id, a.investment]).sort(), [['bank', false], ['broker', true]]);
  assert.deepEqual(view.institutions.map((i) => i.institution), ['Banco']);
});

test('fees, withheld tax and custody are costs of investing, and JCP, proventos and coupons are yield', async () => {
  const { evidenceRole, isInvestmentCost, isYield, isSweep } = await import('../../src/api/roles.ts');
  for (const text of ['LIQ BOLSA - VISTA TX EMOL B3 - PREGÃO: 03/12/2026', 'IRRF sobre rendimento', 'Taxa de custódia B3', 'IOF resgate']) {
    assert.equal(isInvestmentCost(text), true, text);
    assert.equal(evidenceRole('Investments', text), null, text);
  }
  assert.equal(evidenceRole('Investments', 'LIQ BOLSA - VISTA BRUTO - PREGÃO: 03/12/2026'), 'investment');
  for (const text of ['Entrada COR JSCP ABCD3', 'PROVENTOS ABCD3', 'Pagamento de cupom', 'Juros sobre capital próprio']) assert.equal(isYield(text), true, text);
  assert.equal(isSweep('Aplicação APL APLIC AUT MAIS'), true);
  assert.equal(isSweep('CONTA REMUNERADA - APLICAÇÃO AUTOMÁTICA'), true);
  assert.equal(isSweep('Aplicação RDB'), false);
});

test('the value of the positions is saved once a day, a second save the same day replaces the first, and hidden positions are left out', () => {
  const store = seeded();
  store.savePositionSnapshot('2026-12-05');
  store.replaceSourceInvestments('pluggy', ['item'], [position('tesouro', { balance: 200000 })], '2026-12-07T16:00:00Z');
  store.savePositionSnapshot('2026-12-06');
  store.savePositionSnapshot('2026-12-06');
  assert.deepEqual(store.positionHistory().map((h) => [h.day, h.total]), [['2026-12-05', 175000], ['2026-12-06', 200000]]);
  assert.deepEqual(investmentsView(store, NOW).history.map((h) => h.total), [175000, 200000]);
});

test('a Treasury maturity reported a century late takes the year of its name', async () => {
  const { normalizeInvestment } = await import('../../src/adapters/pluggy/normalize.ts');
  const raw = { id: 'p', type: 'FIXED_INCOME', subtype: 'TREASURY', name: 'Tesouro Selic 2031', balance: 100, currencyCode: 'BRL', dueDate: '2131-03-01T00:00:00.000Z' };
  assert.equal(normalizeInvestment(raw, 'Bank')!.dueDate, '2031-03-01');
  assert.equal(normalizeInvestment({ ...raw, name: 'Tesouro Renda+ 2084', dueDate: '2084-12-15T00:00:00.000Z' }, 'Bank')!.dueDate, '2084-12-15');
});

test('positions are also split by what they follow, and the biggest ones show their share', () => {
  const view = investmentsView(seeded(), NOW);
  assert.deepEqual(view.byIndexer.map((i) => i.indexer), ['Renda fixa', 'Fundos imobiliários']);
  assert.equal(view.top[0]!.name, 'Tesouro Selic 2029');
  assert.ok(Math.abs(view.top.reduce((s, t) => s + t.share, 0) - 1) < 0.001, 'with five positions or fewer the shares add up to the whole');
});

test('what a bond follows comes from its rate type, or from its name when the source gives none', () => {
  const p = (rateType: string | null, name: string, type = 'FIXED_INCOME', subtype: string | null = 'TREASURY') => indexerOf({ type, subtype, name, rateType });
  assert.equal(p('SELIC', 'Tesouro Selic 2031'), 'Selic');
  assert.equal(p('IPCA', 'Tesouro IPCA+ 2035'), 'IPCA+');
  assert.equal(p('CDI', 'CDB X', 'FIXED_INCOME', 'CDB'), 'CDI');
  assert.equal(p(null, 'Tesouro Prefixado 2032 (LTN)'), 'Prefixado');
  assert.equal(p(null, 'Debênture Y', 'FIXED_INCOME', null), 'Renda fixa');
  assert.equal(p(null, 'ABCD3', 'EQUITY', 'STOCK'), 'Ações');
});

test('old positions and cash left in an investment account raise a notice the owner can act on', () => {
  const issues = dataHealth(seeded(), NOW).map((i) => i.id);
  assert.ok(issues.includes('stale-positions-Outro'));
  // Cash waiting in an investment account is shown on the page, not raised as a notice.
  assert.equal(issues.includes('idle-investment-cash'), false);
});

test('a notice the owner hid leaves the list, stays findable, and comes back when shown again', () => {
  const store = seeded();
  const post = (path: string, id: string) => apiRoute('POST', path, new URLSearchParams(), store, NOW, JSON.stringify({ id }));
  assert.equal(post('/api/health/hide', 'stale-positions-Outro')?.status, 200);
  assert.equal(dataHealth(store, NOW).some((i) => i.id === 'stale-positions-Outro'), false);
  assert.deepEqual(hiddenHealth(store, NOW).map((i) => i.id), ['stale-positions-Outro']);
  const view = freshness(store, NOW);
  assert.deepEqual([view.health.some((i) => i.id === 'stale-positions-Outro'), view.healthHidden.length], [false, 1]);
  assert.equal(post('/api/health/show', 'stale-positions-Outro')?.status, 200);
  assert.ok(dataHealth(store, NOW).some((i) => i.id === 'stale-positions-Outro'));
  assert.equal(post('/api/health/hide', '')?.status, 400);
});

test('the analyst can read the investments in reais', async () => {
  const { TOOLS } = await import('../../src/ai/analyst-tools.ts');
  const tool = TOOLS.find((t: { name: string }) => t.name === 'investments');
  assert.ok(tool, 'the tool exists');
  const out = (await tool!.run(seeded(), NOW, {} as never)) as { total: number; porTipo: Array<{ tipo: string }> };
  assert.equal(out.total, 1750);
  assert.deepEqual(out.porTipo.map((t) => t.tipo), ['Tesouro Direto', 'Fundos imobiliários']);
});

test('a cost the owner types is used when the source gives none, can be corrected or removed, and never beats nothing it was not asked for', () => {
  const store = seeded();
  const fii = 'pluggy:fii';
  assert.equal(investmentsView(store, NOW).positions.find((p) => p.name === 'FII X')!.costFrom, null);
  assert.equal(apiRoute('PUT', `/api/investments/${encodeURIComponent(fii)}`, new URLSearchParams(), store, NOW, JSON.stringify({ cost: 35000 }))?.status, 200);
  const row = investmentsView(store, NOW).positions.find((p) => p.name === 'FII X')!;
  assert.deepEqual([row.cost, row.costFrom, row.result], [35000, 'owner', 5000]);
  assert.equal(investmentsView(store, NOW).withoutCost, 0);
  // Hiding keeps the cost, and the cost can be taken away.
  assert.equal(apiRoute('PUT', `/api/investments/${encodeURIComponent(fii)}`, new URLSearchParams(), store, NOW, JSON.stringify({ hidden: true }))?.status, 200);
  assert.equal(store.listInvestmentCosts().get(fii)?.cost, 35000);
  assert.equal(apiRoute('PUT', `/api/investments/${encodeURIComponent(fii)}`, new URLSearchParams(), store, NOW, JSON.stringify({ cost: null }))?.status, 200);
  assert.equal(store.listInvestmentCosts().size, 0);
  // Bad values and unknown positions are refused.
  for (const bad of [0, -5, 12.5, '100', Number.MAX_SAFE_INTEGER]) assert.equal(apiRoute('PUT', `/api/investments/${encodeURIComponent(fii)}`, new URLSearchParams(), store, NOW, JSON.stringify({ cost: bad }))?.status, 400, String(bad));
  assert.equal(apiRoute('PUT', '/api/investments/pluggy%3Anope', new URLSearchParams(), store, NOW, JSON.stringify({ cost: 100 }))?.status, 404);
});

test('the cost from purchases and sales fills in when the source gives none, loses to the source and to the owner, and survives a failed read', () => {
  const store = seeded();
  const costOf = () => investmentsView(store, NOW).positions.find((p) => p.name === 'FII X')!;
  assert.equal(costOf().costFrom, null);
  const fii = (extra: Record<string, unknown>) => position('fii', { name: 'FII X', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', balance: 40000, amountOriginal: null, dueDate: null, purchaseDate: null, ...extra });
  store.replaceSourceInvestments('pluggy', ['item'], [fii({ tradeCost: 33000 })], T);
  assert.deepEqual([costOf().cost, costOf().costFrom, costOf().result], [33000, 'source', 7000]);
  // A read where the trades could not be fetched keeps the last cost; one where they do not add up clears it.
  store.replaceSourceInvestments('pluggy', ['item'], [fii({})], T);
  assert.equal(costOf().cost, 33000);
  store.replaceSourceInvestments('pluggy', ['item'], [fii({ tradeCost: null })], T);
  assert.equal(costOf().cost, null);
  // What the source says was put in comes before the trades, and the owner's figure before both.
  store.replaceSourceInvestments('pluggy', ['item'], [fii({ tradeCost: 33000, amountOriginal: 31000 })], T);
  assert.equal(costOf().cost, 31000);
  apiRoute('PUT', `/api/investments/${encodeURIComponent('pluggy:fii')}`, new URLSearchParams(), store, NOW, JSON.stringify({ cost: 35000 }));
  assert.deepEqual([costOf().cost, costOf().costFrom], [35000, 'owner']);
});

test('the investments-only filter keeps moves of principal and yields, and drops everything else', async () => {
  const { explore } = await import('../../src/api/explorer.ts');
  const store = seeded();
  const base: Parameters<typeof explore>[1] = { from: '2026-11-01', to: '2026-12-31', kind: 'all', sort: 'date_desc', limit: 100, offset: 0 };
  const ids = (q: Partial<Parameters<typeof explore>[1]>) => explore(store, { ...base, ...q }, NOW).items.map((t) => t.id).sort();
  assert.ok(ids({}).includes('coffee'));
  assert.deepEqual(ids({ investmentsOnly: true }), ['buy-inside', 'div', 'in-dec', 'in-nov', 'out-dec']);
});

test('a typed cost is marked out of date when the quantity changes later, and the owner is told about missing and out-of-date costs', () => {
  const store = seeded();
  const put = (cost: number) => apiRoute('PUT', `/api/investments/${encodeURIComponent('pluggy:fii')}`, new URLSearchParams(), store, NOW, JSON.stringify({ cost }));
  const issues = () => dataHealth(store, NOW).map((i) => i.id);
  assert.ok(issues().includes('investment-cost-missing'));
  assert.equal(put(35000)?.status, 200);
  assert.ok(!issues().includes('investment-cost-missing'));
  assert.ok(!issues().includes('investment-cost-outdated'));
  const row = () => investmentsView(store, NOW).positions.find((p) => p.name === 'FII X')!;
  assert.deepEqual([row().costStale, row().costQuantity], [false, 1]);
  // A new purchase arrives: the same position now has more units.
  store.replaceSourceInvestments('pluggy', ['item'], [position('fii', { name: 'FII X', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', balance: 60000, amountOriginal: null, dueDate: null, purchaseDate: null, quantity: 3 })], T);
  assert.equal(row().costStale, true);
  assert.ok(issues().includes('investment-cost-outdated'));
  assert.equal(put(90000)?.status, 200);
  assert.deepEqual([row().costStale, row().costQuantity], [false, 3]);
});

test('a position that falls due shows on its day in the calendar, without touching the projected bank balance', async () => {
  const { calendar } = await import('../../src/api/calendar.ts');
  const store = seeded();
  const march = calendar(store, '2029-03', NOW);
  const day = march.days.find((d) => d.day === '2029-03-01')!;
  assert.deepEqual(day.maturities.map((m) => [m.name, m.amount]), [['Tesouro Selic 2029', 105000]]);
  assert.ok(march.days.every((d) => d.day === '2029-03-01' || d.maturities.length === 0));
  assert.equal(day.projected.length, 0);
  // Before today and in other months nothing shows.
  assert.ok(calendar(store, '2026-12', NOW).days.every((d) => d.maturities.length === 0));
});

test('the monthly investing goal is saved, shown in the view, validated and removable', () => {
  const store = seeded();
  const put = (goal: unknown) => apiRoute('PUT', '/api/investments/goal', new URLSearchParams(), store, NOW, JSON.stringify({ goal }))?.status;
  assert.equal(investmentsView(store, NOW).monthlyGoal, null);
  assert.equal(put(150000), 200);
  assert.equal(investmentsView(store, NOW).monthlyGoal, 150000);
  for (const bad of [0, -1, 10.5, '100']) assert.equal(put(bad), 400, String(bad));
  assert.equal(investmentsView(store, NOW).monthlyGoal, 150000);
  assert.equal(put(null), 200);
  assert.equal(investmentsView(store, NOW).monthlyGoal, null);
});

test('what falls due is added up by year, from today on', () => {
  const view = investmentsView(seeded(), NOW);
  assert.deepEqual(view.ladder, [{ year: '2029', value: 105000, count: 1 }, { year: '2031', value: 20000, count: 1 }, { year: '2060', value: 10000, count: 1 }]);
});

test('what was put in covers every position, and a piggy bank is an investment that does not count as income', async () => {
  const view = investmentsView(seeded(), NOW);
  // A position without a cost counts at its value, so the gap to the value line is only the result of the ones that have it.
  assert.deepEqual(view.invested.at(-1), { day: '2026-12-07', total: 175000 });
  assert.equal(view.invested.at(-1)!.total - view.withCost.cost, view.total - view.liquid - view.withCost.value);
  const { evidenceRole } = await import('../../src/api/roles.ts');
  assert.equal(evidenceRole('Atividades de empreendedorismo', 'Fintech Payment Optimization Piggybank'), 'investment');
  assert.equal(evidenceRole(null, 'Resgate Cofrinho'), 'investment');
  assert.equal(evidenceRole(null, 'Rendimento Cofrinho'), null);
});

test('the applied line follows the readings: the amount they kept, else the cost of the units held that day, else their value', async () => {
  const { investedByDay } = await import('../../src/api/investments.ts');
  const row = (id: string, cost: number | null, quantity: number | null, value: number, costFrom = 'source') => ({ id, cost, quantity, value, costFrom, liquid: false }) as never;
  const reading = (day: string, externalId: string, balance: number, quantity: number | null, amountOriginal: number | null = null) => ({ day, sourceId: 's', externalId, balance, quantity, amountOriginal });
  const readings = [
    reading('2026-12-01', 'units', 550, 5),
    reading('2026-12-01', 'kept', 990, null, 800),
    reading('2026-12-02', 'units', 1200, 10),
    reading('2026-12-02', 'gone', 70, null),
    reading('2026-12-02', 'typed', 400, null, 100),
  ];
  const positions = [row('s:units', 1000, 10, 1300), row('s:kept', 800, null, 990), row('s:typed', 300, null, 400, 'owner')];
  const aliases = new Map<string, string[]>();
  assert.deepEqual(investedByDay(readings, positions, aliases, '2026-12-03'), [{ day: '2026-12-01', total: 1300 }, { day: '2026-12-02', total: 1370 }, { day: '2026-12-03', total: 2100 }]);
  assert.deepEqual(investedByDay([], [row('s:x', null, null, 5)], aliases, '2026-12-03'), []);
});

test('the credit a piggy bank shows is money put in, not taken out, in the cash flow and in the monthly investing', () => {
  const store = seeded();
  const list = store.listCanonicalTransactions({ includeExcluded: true });
  const extra = [tx('piggy', 'bank', '2026-12-05', 247157, 'Fintech Payment Optimization Piggybank'), tx('piggy-out', 'bank', '2026-12-06', -10000, 'Resgate Cofrinho')];
  store.replaceCanonicalTransactions([...list, ...extra], [...list, ...extra].map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  const before = cashFlow(seeded(), { from: '2026-12-01', to: '2026-12-31' }, NOW);
  const flow = cashFlow(store, { from: '2026-12-01', to: '2026-12-31' }, NOW);
  assert.deepEqual([flow.applied - before.applied, flow.redeemed - before.redeemed], [247157, 10000]);
  const month = investmentsView(store, NOW).months.find((m) => m.month === '2026-12')!;
  const monthBefore = investmentsView(seeded(), NOW).months.find((m) => m.month === '2026-12')!;
  assert.deepEqual([month.applied - monthBefore.applied, month.redeemed - monthBefore.redeemed], [247157, 10000]);
});

test('money a bank keeps outside the balance is a position of immediate liquidity, counts as free to spend unless turned off, and has no cost of its own', async () => {
  const { outlook } = await import('../../src/api/outlook.ts');
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([{ ...account('bank', 'Banco', 10000), investedBalance: 250000 }], [], T);
  const view = investmentsView(store, NOW);
  assert.deepEqual(view.positions.map((p) => [p.kind, p.value, p.liquid]), [['Liquidez imediata', 250000, true]]);
  assert.deepEqual([view.total, view.liquid, view.withoutCost, view.withCost.positions], [250000, 250000, 0, 0]);
  assert.equal(outlook(store, NOW).heldFree, 250000);
  const base = outlook(store, NOW).free.value;
  assert.equal(apiRoute('PUT', '/api/accounts/bank', new URLSearchParams(), store, NOW, JSON.stringify({ heldFree: false }))?.status, 200);
  const off = outlook(store, NOW);
  assert.deepEqual([off.heldFree, base - off.free.value], [0, 250000]);
  assert.equal(apiRoute('PUT', '/api/accounts/bank', new URLSearchParams(), store, NOW, JSON.stringify({ heldFree: 'yes' }))?.status, 400);
});

test('a piggy bank credit that is tiny next to what it holds is its yield, and the held money shows in the balances and the calendar', async () => {
  const { effectiveTransactions } = await import('../../src/api/scope.ts');
  const { calendar } = await import('../../src/api/calendar.ts');
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([{ ...account('bank', 'Banco', 10000), investedBalance: 250000 }], [], T);
  const list = [tx('yield', 'bank', '2026-12-05', 95, 'Fintech_Payment_optimization_piggybank', 'Atividades de empreendedorismo'), tx('aporte', 'bank', '2026-12-04', 247157, 'Fintech_Payment_optimization_piggybank', 'Atividades de empreendedorismo')];
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  const rows = new Map(effectiveTransactions(store, {}).map((t) => [t.id, t]));
  assert.deepEqual([rows.get('yield')!.role, rows.get('yield')!.title], [null, 'Rendimento do cofrinho']);
  assert.deepEqual([rows.get('aporte')!.role, rows.get('aporte')!.title], ['investment', 'Aporte no cofrinho']);
  const view = balances(store, NOW);
  assert.deepEqual([view.total, view.held, view.heldFree, view.accounts[0]!.held], [10000, 250000, 250000, 250000]);
  assert.equal(calendar(store, '2026-12', NOW).heldFree, 250000);
  assert.equal(investmentsView(store, NOW).months.find((m) => m.month === '2026-12')!.yield, 95);
});

test('the quota return follows the price of what is held and ignores purchases, sales and new positions', async () => {
  const { quotaReturn } = await import('../../src/api/investments.ts');
  const row = (day: string, externalId: string, balance: number, quantity: number | null) => ({ day, sourceId: 'pluggy', externalId, balance, quantity });
  // Ten units worth 10,00 each go to 11,00 and then 10,50; on the second day five units are bought, which must not look like a gain.
  const rows = [row('2026-12-01', 'a', 10000, 10), row('2026-12-02', 'a', 11000, 10), row('2026-12-03', 'a', 15750, 15)];
  const index = quotaReturn(rows).map((p) => [p.day, Number(p.index.toFixed(3))]);
  assert.deepEqual(index, [['2026-12-01', 100], ['2026-12-02', 110], ['2026-12-03', 105]]);
  // A sale leaves the return as it was, a new position adds nothing the day it appears, and a missing quantity is left out.
  const mixed = [row('2026-12-01', 'a', 10000, 10), row('2026-12-01', 'x', 5000, null), row('2026-12-02', 'a', 5500, 5), row('2026-12-02', 'x', 9000, null), row('2026-12-02', 'n', 2000, 2)];
  assert.deepEqual(quotaReturn(mixed).map((p) => Number(p.index.toFixed(3))), [100, 110]);
  // Two positions are weighted by what they were worth the day before.
  const two = [row('2026-12-01', 'a', 30000, 3), row('2026-12-01', 'b', 10000, 1), row('2026-12-02', 'a', 33000, 3), row('2026-12-02', 'b', 10000, 1)];
  assert.equal(Number(quotaReturn(two)[1]!.index.toFixed(3)), 107.5);
  assert.deepEqual(quotaReturn([]), []);
  assert.deepEqual(quotaReturn([row('2026-12-01', 'a', 100, 1)]), [{ day: '2026-12-01', index: 100 }]);
});

test('the same broker account read through two sources counts once, and what the owner chose on the folded twin holds for the one shown', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.registerSource({ id: 'auvp', kind: 'test', capabilities: {} }, T);
  const stock = (externalId: string, item: string, institution: string, code: string, over: Record<string, unknown> = {}) => position(externalId, { institution, externalItemId: item, name: code, code, type: 'EQUITY', subtype: 'STOCK', balance: 100000, amountOriginal: null, quantity: 10, dueDate: null, purchaseDate: null, referenceDate: '2026-12-04', ...over });
  store.replaceSourceInvestments('pluggy', ['p1'], [stock('p-a', 'p1', 'BTG', 'AAAA3'), stock('p-b', 'p1', 'BTG', 'BBBB4'), stock('p-old', 'p1', 'BTG', 'GONE3')], T);
  store.replaceSourceInvestments('auvp', ['a1'], [stock('a-a', 'a1', 'BTG', 'AAAA3', { referenceDate: '2026-12-06', balance: 120000, quantity: 12 }), stock('a-b', 'a1', 'BTG', 'BBBB4', { referenceDate: '2026-12-06' }), stock('a-new', 'a1', 'BTG', 'NEWW3', { referenceDate: '2026-12-06' })], T);
  const view = investmentsView(store, NOW);
  assert.deepEqual(view.positions.map((p) => p.id).sort(), ['auvp:a-a', 'auvp:a-b', 'auvp:a-new']);
  assert.equal(view.total, 120000 + 100000 + 100000, 'the three positions of the fresher feed, not six or seven');
  // A cost the owner gave the Pluggy twin shows on the position that is displayed; hiding the twin hides it.
  assert.equal(apiRoute('PUT', '/api/investments/pluggy%3Ap-b', new URLSearchParams(), store, NOW, JSON.stringify({ cost: 90000 }))?.status, 200);
  const withCost = investmentsView(store, NOW).positions.find((p) => p.id === 'auvp:a-b')!;
  assert.deepEqual([withCost.cost, withCost.costFrom], [90000, 'owner']);
  assert.equal(apiRoute('PUT', '/api/investments/pluggy%3Ap-a', new URLSearchParams(), store, NOW, JSON.stringify({ hidden: true }))?.status, 200);
  const after = investmentsView(store, NOW);
  assert.deepEqual(after.positions.map((p) => p.id).sort(), ['auvp:a-b', 'auvp:a-new']);
  assert.deepEqual(after.hiddenPositions.map((p) => p.id), ['auvp:a-a']);
  // The daily snapshot saves what is shown: the shown two, not the hidden one or the twins.
  assert.equal(store.savePositionSnapshot('2026-12-07'), 2);
  assert.deepEqual(store.listPositionSnapshots().map((s) => s.externalId).sort(), ['a-b', 'a-new']);
});

test('a later snapshot of the same day replaces the earlier one instead of adding to it', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.registerSource({ id: 'auvp', kind: 'test', capabilities: {} }, T);
  const stock = (externalId: string, source: string, referenceDate: string) => position(externalId, { institution: 'BTG', externalItemId: source, name: 'AAAA3', code: 'AAAA3', type: 'EQUITY', subtype: 'STOCK', balance: 100000, amountOriginal: null, quantity: 10, dueDate: null, purchaseDate: null, referenceDate });
  store.replaceSourceInvestments('pluggy', ['p1'], [stock('p-a', 'p1', '2026-12-04')], T);
  assert.equal(store.savePositionSnapshot('2026-12-07'), 1);
  // Later the same day the other source arrives with the fresher twin: the day holds that one alone, not both.
  store.replaceSourceInvestments('auvp', ['a1'], [stock('a-a', 'a1', '2026-12-06')], T);
  assert.equal(store.savePositionSnapshot('2026-12-07'), 1);
  assert.deepEqual(store.listPositionSnapshots().filter((s) => s.day === '2026-12-07').map((s) => s.externalId), ['a-a']);
});


test('the price change of a position compares what the source says now with the latest reading from an earlier source date', () => {
  const row = (day: string, referenceDate: string | null, balance: number, quantity: number | null, externalId = 'a') => ({ day, sourceId: 'pluggy', externalId, referenceDate, balance, quantity });
  const now = (externalId: string, referenceDate: string | null, balance: number, quantity: number | null) => ({ sourceId: 'pluggy', externalId, referenceDate, balance, quantity });
  const moves = priceChanges(
    [
      row('2026-12-01', '2026-11-30', 10_000, 10),
      row('2026-12-02', '2026-12-01', 10_200, 10),
      // Read again with the same source date as now: the same price, so it is not the one to compare with.
      row('2026-12-03', '2026-12-02', 10_000, 10),
      row('2026-12-01', '2026-11-30', 5_000, 5, 'b'),
      row('2026-12-02', '2026-12-01', 5_000, null, 'c'),
    ],
    [now('a', '2026-12-02', 10_404, 10), now('b', '2026-12-01', 9_900, 10), now('c', '2026-12-02', 5_000, 5), now('d', '2026-12-02', 5_000, 5)],
    '2026-12-03',
  );
  assert.ok(Math.abs(moves.get('pluggy:a')!.change - 0.02) < 1e-9, 'against the reading of 2026-12-01');
  assert.equal(moves.get('pluggy:a')!.since, '2026-12-01');
  // A purchase doubled the quantity: the unit price is what counts.
  assert.ok(Math.abs(moves.get('pluggy:b')!.change - -0.01) < 1e-9);
  assert.equal(moves.has('pluggy:c'), false, 'the earlier reading has no quantity');
  assert.equal(moves.has('pluggy:d'), false, 'no earlier reading');
});
