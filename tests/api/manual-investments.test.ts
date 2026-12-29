import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setInvestmentCost } from '../../src/api/mutations.ts';
import { fileURLToPath } from 'node:url';
import { addManual, readManual, settleByOwner, settleManual } from '../../src/api/manual-investments.ts';
import { investmentsView } from '../../src/api/investments.ts';
import { allocationView, parsePlan, savePlan, type Plan } from '../../src/api/allocation.ts';
import { dataHealth } from '../../src/api/views.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-16T15:00:00Z');
const T = NOW.toISOString();
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

const pos = (id: string, name: string, type: string, subtype: string, balance: number, extra: Record<string, unknown> = {}) => ({
  externalId: id, externalItemId: 'item', institution: 'Corretora Teste', type, subtype, name, code: null, balance, amountOriginal: null, quantity: 1,
  purchaseDate: null, dueDate: null, referenceDate: '2026-12-15', status: 'ACTIVE', rateType: null, rate: null, ...extra,
});

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceSourceInvestments('pluggy', ['item'], [
    pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 100_000, { code: 'TEST3', quantity: 50 }),
    pos('tes', 'Tesouro Selic 2031', 'FIXED_INCOME', 'TREASURY', 200_000, { rateType: 'SELIC' }),
  ], T);
  return store;
}

const ok = <T,>(r: { ok: true; value: T } | { ok: false; status: number; error: string }): T => {
  assert.ok(r.ok, r.ok ? '' : r.error);
  return (r as { ok: true; value: T }).value;
};

test('a hand entry counts as a position until it settles, then the real one takes its place', () => {
  const store = seeded();
  const entry = ok(addManual(store, { kind: 'STOCK', code: 'test3', quantity: 10, amount: 20_000, day: '2026-12-16', institution: 'Corretora Teste' }, NOW));
  assert.equal(entry.code, 'TEST3');
  assert.deepEqual([entry.baseline.quantity, entry.baseline.value], [50, 100_000]);
  const view = investmentsView(store, NOW);
  assert.equal(view.total, 320_000, 'the real positions plus the entry');
  const row = view.positions.find((p) => p.manualSince !== null)!;
  assert.deepEqual([row.kind, row.cost, row.result, row.manualSince], ['Ações', 20_000, 0, '2026-12-16']);
  // A reading from before the purchase, even with more units, is not it.
  store.replaceSourceInvestments('pluggy', ['item'], [pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 120_000, { code: 'TEST3', quantity: 60, referenceDate: '2026-12-15' }), pos('tes', 'Tesouro Selic 2031', 'FIXED_INCOME', 'TREASURY', 200_000)], T);
  assert.equal(settleManual(store, later(1)), 0);
  // Settled: the quantity grew by what was bought, in a reading on or after the purchase.
  store.replaceSourceInvestments('pluggy', ['item'], [pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 121_000, { code: 'TEST3', quantity: 60, referenceDate: '2026-12-18' }), pos('tes', 'Tesouro Selic 2031', 'FIXED_INCOME', 'TREASURY', 200_000)], T);
  assert.equal(settleManual(store, later(2)), 1);
  const settled = readManual(store)[0]!;
  assert.equal(settled.settledBy, 'pluggy:acao');
  const after = investmentsView(store, later(2));
  assert.equal(after.total, 321_000, 'the entry no longer counts');
  assert.equal(after.positions.some((p) => p.manualSince !== null), false);
});

test('two pending entries of the same ticker: the second needs both quantities on top of its baseline', () => {
  const store = seeded();
  ok(addManual(store, { kind: 'STOCK', code: 'TEST3', quantity: 10, amount: 20_000, day: '2026-12-16' }, NOW));
  ok(addManual(store, { kind: 'STOCK', code: 'TEST3', quantity: 5, amount: 10_000, day: '2026-12-16' }, later(0.01)));
  store.replaceSourceInvestments('pluggy', ['item'], [pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 120_000, { code: 'TEST3', quantity: 60, referenceDate: '2026-12-18' })], T);
  assert.equal(settleManual(store, later(2)), 1, 'only the first: 10 more units are not 15');
  store.replaceSourceInvestments('pluggy', ['item'], [pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 130_000, { code: 'TEST3', quantity: 65, referenceDate: '2026-12-19' })], T);
  assert.equal(settleManual(store, later(3)), 1);
  assert.equal(readManual(store).every((e) => e.settledAt !== null), true);
});

test('without a ticker: a new position of the same kind and about the same amount settles one entry, and a grown one settles too', () => {
  const store = seeded();
  ok(addManual(store, { kind: 'TREASURY', name: 'Tesouro IPCA+ 2035', amount: 50_000, day: '2026-12-16', rateType: 'IPCA' }, NOW));
  ok(addManual(store, { kind: 'TREASURY', name: 'Tesouro IPCA+ 2035', amount: 50_000, day: '2026-12-16', rateType: 'IPCA' }, later(0.01)));
  ok(addManual(store, { kind: 'TREASURY', name: 'Mais Selic', amount: 30_000, day: '2026-12-16' }, later(0.02)));
  store.replaceSourceInvestments('pluggy', ['item'], [
    pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 100_000, { code: 'TEST3', quantity: 50 }),
    pos('tes', 'Tesouro Selic 2031', 'FIXED_INCOME', 'TREASURY', 229_000, { referenceDate: '2026-12-17' }),
    pos('ipca', 'Tesouro IPCA+ 2035', 'FIXED_INCOME', 'TREASURY', 49_000, { referenceDate: '2026-12-17', amountOriginal: 50_000 }),
  ], T);
  assert.equal(settleManual(store, later(1)), 2, 'the new bond settles one of the two, and the Selic that grew settles the third');
  const left = readManual(store).filter((e) => e.settledAt === null);
  assert.equal(left.length, 1);
  assert.equal(left[0]!.name, 'Tesouro IPCA+ 2035');
  const settledBy = readManual(store).filter((e) => e.settledAt !== null).map((e) => e.settledBy).sort();
  assert.deepEqual(settledBy, ['pluggy:ipca', 'pluggy:tes']);
});

test('the owner can settle or remove an entry, and an old pending one becomes a notice', () => {
  const store = seeded();
  const a = ok(addManual(store, { kind: 'CDB', name: 'CDB Teste', amount: 10_000, day: '2026-12-01' }, NOW));
  const b = ok(addManual(store, { kind: 'CDB', name: 'CDB Outro', amount: 10_000, day: '2026-12-10' }, NOW));
  const notices = dataHealth(store, NOW).map((h) => h.id);
  assert.ok(notices.includes(`manual-investment-${a.id}`), 'fifteen days without the real one');
  assert.equal(notices.includes(`manual-investment-${b.id}`), false);
  ok(settleByOwner(store, a.id, NOW));
  assert.equal(dataHealth(store, NOW).some((h) => h.id === `manual-investment-${a.id}`), false);
  const call = (method: string, path: string, body = '') => apiRoute(method, path, new URLSearchParams(), store, NOW, body);
  assert.equal(call('DELETE', `/api/investments/manual/${b.id}`)?.status, 200);
  assert.equal(call('DELETE', `/api/investments/manual/${b.id}`)?.status, 404);
  assert.equal((call('GET', '/api/investments/manual')?.body as { items: unknown[] }).items.length, 1);
});

test('the entry is checked, and lands in the class of its kind', () => {
  const store = seeded();
  const bad = (input: Record<string, unknown>) => {
    const r = addManual(store, input, NOW);
    assert.equal(r.ok, false, JSON.stringify(input));
  };
  bad({ kind: 'STOCK', quantity: 1, amount: 100 });
  bad({ kind: 'STOCK', code: 'TEST3', amount: 100 });
  bad({ kind: 'NOPE', name: 'x', amount: 100 });
  bad({ kind: 'CDB', name: 'x', amount: 0 });
  bad({ kind: 'CDB', name: 'x', amount: 100, day: '2027-01-01' });
  const call = (body: unknown) => apiRoute('POST', '/api/investments/manual', new URLSearchParams(), store, NOW, JSON.stringify(body));
  assert.equal(call({ kind: 'CDB', name: 'CDB Teste', amount: 10_000 })?.status, 200);
  assert.equal(call({ kind: 'CDB' })?.status, 400);
  const parsed = parsePlan({ classes: [{ id: 'rf', name: 'Renda fixa', targetPct: 60, autoKind: 'Renda fixa' }, { id: 'ac', name: 'Ações', targetPct: 40, autoKind: 'Ações' }], positions: {} });
  assert.ok(parsed.ok);
  savePlan(store, (parsed as { ok: true; value: Plan }).value, NOW);
  const v = allocationView(store, NOW);
  const manual = v.positions.find((p) => p.key.startsWith('manual:'))!;
  assert.equal(v.classes.find((c) => c.id === manual.classId)?.name, 'Renda fixa');
});

test('a sale typed by hand takes from the position and its cost until the source shows it', () => {
  const store = seeded();
  setInvestmentCost(store, 'pluggy:acao', 80_000, NOW);
  const sale = ok(addManual(store, { side: 'sell', positionId: 'pluggy:acao', quantity: 20, amount: 41_000, day: '2026-12-16' }, NOW));
  assert.deepEqual([sale.side, sale.code, sale.baseline.quantity], ['sell', 'TEST3', 50]);
  const view = investmentsView(store, NOW);
  const row = view.positions.find((p) => p.id === 'pluggy:acao')!;
  assert.deepEqual([row.quantity, row.value, row.cost, row.result, row.costStale], [30, 60_000, 48_000, 12_000, false]);
  assert.equal(view.total, 260_000);
  assert.deepEqual(view.pendingSales.map((x) => [x.id, x.amount]), [[sale.id, 41_000]]);
  assert.equal(view.positions.some((p) => p.manualSince !== null), false, 'a sale is not a position');
  assert.equal(addManual(store, { side: 'sell', positionId: 'pluggy:acao', quantity: 31, amount: 1 }, NOW).ok, false, 'only 30 are left');
  assert.equal(addManual(store, { side: 'sell', positionId: 'pluggy:nada', amount: 1 }, NOW).ok, false);
  // The same reading does not settle it; the reduced one does.
  assert.equal(settleManual(store, later(1)), 0);
  store.replaceSourceInvestments('pluggy', ['item'], [pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 61_000, { code: 'TEST3', quantity: 30, referenceDate: '2026-12-18' }), pos('tes', 'Tesouro Selic 2031', 'FIXED_INCOME', 'TREASURY', 200_000)], T);
  assert.equal(settleManual(store, later(2)), 1);
  assert.equal(investmentsView(store, later(2)).total, 261_000);
});

test('a position sold whole leaves the portfolio, and settles when the source drops it', () => {
  const store = seeded();
  ok(addManual(store, { side: 'sell', positionId: 'pluggy:tes', amount: 200_000, day: '2026-12-16' }, NOW));
  const view = investmentsView(store, NOW);
  assert.equal(view.total, 100_000);
  assert.equal(view.positions.some((p) => p.id === 'pluggy:tes'), false);
  assert.equal(settleManual(store, later(1)), 0);
  store.replaceSourceInvestments('pluggy', ['item'], [pos('acao', 'Ação Teste', 'EQUITY', 'STOCK', 100_000, { code: 'TEST3', quantity: 50 })], later(1).toISOString());
  assert.equal(settleManual(store, later(2)), 1);
  assert.deepEqual(investmentsView(store, later(2)).pendingSales, []);
});
