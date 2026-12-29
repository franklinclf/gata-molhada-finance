import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { addManualProceed, matchSettled, readManualProceeds, removeManualProceed, settleManualProceeds, type ManualProceed } from '../../src/api/manual-proceeds.ts';
import { forecastProceeds, proceedsView, realProceeds, type Proceed } from '../../src/api/proceeds.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-07T15:00:00Z');
const T = NOW.toISOString();

const account: CanonicalAccount = {
  id: 'conta', institution: 'Corretora Teste', kind: 'checking', name: 'conta', last4: null, balance: 100000, balanceSourceId: 'pluggy', balanceAsOf: T, creditLimit: null,
  availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [],
};
const tx = (id: string, day: string, amount: number, description: string): CanonicalTransaction => ({
  id, accountId: 'conta', occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category: null, state: 'confirmed', sourceIds: ['pluggy'], excluded: false,
});

function seeded(extra: CanonicalTransaction[] = []) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account], [], T);
  const list = [tx('d1', '2026-12-04', 1500, 'Entrada COR DIVIDENDOS ABCD3'), tx('f1', '2026-11-15', 900, 'Entrada COR RENDIMENTO XPTO11'), ...extra];
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  store.replaceSourceInvestments('pluggy', ['item'], [
    { externalId: 'a', externalItemId: 'item', institution: 'Corretora Teste', type: 'EQUITY', subtype: 'STOCK', name: 'Ação ABCD3', code: 'ABCD3', balance: 50000, amountOriginal: 40000, quantity: 10, purchaseDate: null, dueDate: null, referenceDate: '2026-12-07', status: 'ACTIVE', rateType: null, rate: null },
    { externalId: 'b', externalItemId: 'item', institution: 'Corretora Teste', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', name: 'Fundo XPTO11', code: 'XPTO11', balance: 20000, amountOriginal: 20000, quantity: 2, purchaseDate: null, dueDate: null, referenceDate: '2026-12-07', status: 'ACTIVE', rateType: null, rate: null },
  ], T);
  return store;
}

const entry = (id: string, code: string, kind: ManualProceed['kind'], day: string, createdAt = '2026-12-01T12:00:00.000Z'): ManualProceed => ({ id, code, kind, day, amount: 1000, createdAt });
const real = (id: string, code: string | null, kind: Proceed['kind'], day: string): Proceed => ({ id, day, amount: 900, code, kind, institution: '', description: '' });

test('an announced provento needs a type, a ticker, whole cents and a sensible day', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const bad = (input: Record<string, unknown>) => addManualProceed(store, { kind: 'fund', code: 'XPTO11', amount: 1000, day: '2026-12-20', ...input }, NOW);
  assert.equal(bad({ kind: 'bonus' }).ok, false);
  assert.equal(bad({ kind: undefined }).ok, false);
  assert.equal(bad({ code: 'X' }).ok, false);
  assert.equal(bad({ code: 'AB CD/3' }).ok, false);
  assert.equal(bad({ amount: 10.5 }).ok, false);
  assert.equal(bad({ amount: 0 }).ok, false);
  assert.equal(bad({ day: '2026-02-30' }).ok, false, 'not a real date');
  assert.equal(bad({ day: '2026-10-01' }).ok, false, 'more than 45 days back');
  assert.equal(bad({ day: '2029-01-01' }).ok, false, 'more than two years ahead');
  assert.deepEqual(readManualProceeds(store), []);
  const made = bad({ code: ' xpto 11 ', day: '2026-11-30' });
  assert.ok(made.ok);
  assert.deepEqual(readManualProceeds(store).map((e) => [e.code, e.kind, e.amount, e.day, e.createdAt]), [['XPTO11', 'fund', 1000, '2026-11-30', T]], 'a payout a few days late can still be announced');
  assert.equal(removeManualProceed(store, 'nope', NOW).ok, false);
  assert.ok(removeManualProceed(store, (made as { value: ManualProceed }).value.id, NOW).ok);
  assert.deepEqual(readManualProceeds(store), []);
});

test('a real payout covers an announced one of the same ticker and type, paid near the expected day, once', () => {
  const entries = [entry('a', 'XPTO11', 'fund', '2026-12-15'), entry('b', 'XPTO11', 'fund', '2026-12-20'), entry('c', 'ABCD3', 'jcp', '2026-12-15')];
  const matches = (proceeds: Proceed[]) => [...matchSettled(entries, proceeds)];
  assert.deepEqual(matches([real('r1', 'XPTO11', 'fund', '2026-12-12')]), [['a', 'r1']], 'up to ten days before the expected day, and the earliest entry first');
  assert.deepEqual(matches([real('r1', 'XPTO11', 'fund', '2026-12-12'), real('r2', 'XPTO11', 'fund', '2026-12-19')]), [['a', 'r1'], ['b', 'r2']], 'a payout settles one entry only');
  assert.deepEqual(matches([real('r1', 'XPTO11', 'fund', '2026-11-28')]), [], 'paid before the entry was made, so it is an older payout');
  assert.deepEqual(matches([real('r1', 'XPTO11', 'fund', '2026-12-04')]), [], 'more than ten days before the expected day');
  assert.deepEqual(matches([real('r1', 'XPTO11', 'fund', '2027-02-10')]), [], 'more than 45 days after');
  assert.deepEqual(matches([real('r1', 'XPTO11', 'dividend', '2026-12-15')]), [], 'another type');
  assert.deepEqual(matches([real('r1', 'XPTO11', 'other', '2026-12-15')]), [['a', 'r1']], 'a payout the bank did not name takes any type');
  assert.deepEqual(matches([real('r1', 'EFGH3', 'jcp', '2026-12-15'), real('r2', null, 'jcp', '2026-12-15')]), [], 'another ticker, or none');
  assert.deepEqual(matches([real('r1', 'ABCD3', 'jcp', '2026-12-16')]), [['c', 'r1']], 'the amount is not compared: it was an estimate');
});

test('settling drops the covered entries from the saved list, and only those', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const a = addManualProceed(store, { kind: 'fund', code: 'XPTO11', amount: 1000, day: '2026-12-15' }, NOW) as { value: ManualProceed };
  const b = addManualProceed(store, { kind: 'dividend', code: 'ABCD3', amount: 2000, day: '2026-12-20' }, NOW) as { value: ManualProceed };
  const proceeds = [real('r1', 'XPTO11', 'fund', '2026-12-14')];
  assert.equal(settleManualProceeds(store, proceeds, NOW), 1);
  assert.deepEqual(readManualProceeds(store).map((e) => e.id), [b.value.id]);
  assert.equal(settleManualProceeds(store, proceeds, NOW), 0);
  assert.ok(a.value.id !== b.value.id);
});

test('an announced payout wins over the estimate of the same asset in the same month, and one that is late counts in the current month', () => {
  const held = new Map([['XPTO11', { name: 'Fundo X' }]]);
  const history = [['2026-08', 10000], ['2026-09', 10000], ['2026-10', 10000], ['2026-11', 10000]].map(([m, v]) => ({ id: `h${m}`, day: `${m}-15`, amount: v as number, code: 'XPTO11', kind: 'fund' as const, institution: '', description: '' }));
  const plain = forecastProceeds(history, held, '2026-12-07');
  assert.equal(plain.months[0]!.amount, 10000);
  const announced = forecastProceeds(history, held, '2026-12-07', [{ code: 'XPTO11', day: '2026-12-18', amount: 12500 }, { code: 'ABCD3', day: '2026-11-20', amount: 3000 }, { code: 'ABCD3', day: '2027-03-10', amount: 4000 }, { code: 'ABCD3', day: '2029-01-10', amount: 9000 }]);
  // December: the announced fund payout instead of the estimate, plus the late one of another asset.
  assert.deepEqual(announced.months[0], { month: '2026-12', amount: 12500 + 3000, manual: 12500 + 3000 });
  assert.deepEqual(announced.months[3], { month: '2027-03', amount: 10000 + 4000, manual: 4000 }, 'the other months keep the estimate');
  assert.equal(announced.total, 11 * 10000 + 12500 + 3000 + 4000, 'what is past the twelve months does not count');
  assert.equal(announced.assets[0]!.total, 11 * 10000, 'the estimated rows lose the replaced month');
});

test('the view lists what is still announced, counts it in the forecast, and hides what a real payout already covers', () => {
  const store = seeded();
  const fund = addManualProceed(store, { kind: 'fund', code: 'XPTO11', amount: 3000, day: '2026-11-25' }, NOW) as { value: ManualProceed };
  addManualProceed(store, { kind: 'dividend', code: 'ABCD3', amount: 2000, day: '2026-12-20' }, NOW);
  const view = proceedsView(store, NOW);
  assert.deepEqual(view.manual.map((e) => [e.code, e.day, e.late]), [['XPTO11', '2026-11-25', true], ['ABCD3', '2026-12-20', false]]);
  assert.equal(view.forecast.months[0]!.manual, 5000);
  assert.deepEqual(view.held.map((h) => h.code), ['ABCD3', 'XPTO11']);

  // The real income of the fund lands: the entry is covered at once, before anything cleans it up.
  const later = seeded([tx('x1', '2026-12-18', 3100, 'Entrada COR RENDIMENTO XPTO11')]);
  addManualProceed(later, { kind: 'fund', code: 'XPTO11', amount: 3000, day: '2026-12-15' }, NOW);
  const covered = proceedsView(later, NOW);
  assert.deepEqual(covered.manual, []);
  assert.equal(covered.forecast.months[0]!.manual, 0);
  assert.equal(readManualProceeds(later).length, 1, 'the view does not write');
  assert.equal(settleManualProceeds(later, realProceeds(later), NOW), 1);
  assert.deepEqual(readManualProceeds(later), []);
  assert.ok(fund.value.id.length > 0);
});

test('the routes add and remove an announced provento', () => {
  const store = seeded();
  const post = (body: unknown) => apiRoute('POST', '/api/proceeds/manual', new URLSearchParams(), store, NOW, JSON.stringify(body));
  assert.equal(post({ kind: 'jcp', code: 'abcd3', amount: 2500, day: '2026-12-22' })?.status, 200);
  assert.equal(post({ kind: 'jcp', code: 'abcd3', amount: 25.5, day: '2026-12-22' })?.status, 400);
  const view = apiRoute('GET', '/api/proceeds', new URLSearchParams(), store, NOW)?.body as { manual: ManualProceed[] };
  assert.deepEqual(view.manual.map((e) => [e.code, e.kind, e.amount]), [['ABCD3', 'jcp', 2500]]);
  assert.equal(apiRoute('GET', '/api/proceeds/manual', new URLSearchParams(), store, NOW)?.status, 405);
  assert.equal(apiRoute('DELETE', '/api/proceeds/manual/nope', new URLSearchParams(), store, NOW)?.status, 404);
  assert.equal(apiRoute('DELETE', `/api/proceeds/manual/${view.manual[0]!.id}`, new URLSearchParams(), store, NOW)?.status, 200);
  assert.deepEqual(readManualProceeds(store), []);
});
