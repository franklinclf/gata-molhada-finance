import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { FakeAdapter } from '../support/fake-adapter.ts';
import { registerAdapter, syncSource } from '../../src/sync/sync.ts';
import { setProducts, connectionsView } from '../../src/api/connections.ts';
import { PRODUCTS_KEY } from '../../src/core/products.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import type { SourceAccount, SourceInvestment, SourceTransaction } from '../../src/core/types.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-10-26T15:00:00.000Z');
const SINCE = new Date('2026-08-01T00:00:00.000Z');
const ITEM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const acc = (externalId: string, kind: SourceAccount['kind']): SourceAccount => ({ externalId, externalItemId: ITEM, institution: 'Banco Teste', kind, name: kind === 'credit_card' ? 'Cartão' : 'Conta', last4: null, balance: 1000, creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null });
const tx = (id: string, accountExternalId: string): SourceTransaction => ({ externalId: id, accountExternalId, occurredAt: '2026-10-20T12:00:00.000Z', amount: -500, description: 'Compra', descriptionRaw: null, status: 'posted', installment: null, category: null });
const position: SourceInvestment = { externalId: 'inv-1', externalItemId: ITEM, institution: 'Banco Teste', type: 'FIXED_INCOME', subtype: 'CDB', name: 'CDB', code: null, balance: 5000, amountOriginal: 4000, quantity: 1, purchaseDate: null, dueDate: null, referenceDate: '2026-10-25', status: 'ACTIVE', rateType: null, rate: null };

const adapter = () => new FakeAdapter('pluggy', {
  accounts: [acc('conta', 'checking'), acc('cartao', 'credit_card')],
  transactions: [tx('t1', 'conta'), tx('t2', 'cartao')],
  investments: { investments: [position], readItemIds: [ITEM], itemIds: [ITEM] },
});

test('products left out of a connection are not stored, and the others still are', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  registerAdapter(adapter(), store, NOW);
  store.upsertConnection({ sourceId: 'pluggy', itemId: ITEM, label: 'Banco Teste', enabled: true }, NOW.toISOString());
  store.setSetting(PRODUCTS_KEY, JSON.stringify({ [`pluggy|${ITEM}`]: ['cards', 'investments'] }), NOW.toISOString());
  await syncSource(adapter(), { store, now: () => NOW }, SINCE);
  assert.deepEqual(store.listSourceAccounts('pluggy').map((a) => a.externalId), ['conta']);
  assert.equal(store.listSourceInvestments().length, 0);
  const view = connectionsView(store).connections[0]!;
  assert.deepEqual(view.use, { accounts: true, cards: false, investments: false, loans: true });
});

test('turning a product off removes what the connection had saved for it and keeps the rest; turning it on brings it back with the next read', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  registerAdapter(adapter(), store, NOW);
  store.upsertConnection({ sourceId: 'pluggy', itemId: ITEM, label: 'Banco Teste', enabled: true }, NOW.toISOString());
  await syncSource(adapter(), { store, now: () => NOW }, SINCE);
  assert.equal(store.listSourceAccounts('pluggy').length, 2);
  assert.equal(store.listSourceInvestments().length, 1);
  assert.equal(setProducts(store, { sourceId: 'pluggy', itemId: ITEM, use: ['accounts', 'loans'] }, NOW).ok, true);
  assert.deepEqual(store.listSourceAccounts('pluggy').map((a) => a.externalId), ['conta']);
  assert.equal(store.listSourceInvestments().length, 0);
  assert.deepEqual(store.listSourceTransactions('pluggy').map((t) => t.externalId), ['t1']);
  // The next read leaves them out as well.
  await syncSource(adapter(), { store, now: () => NOW }, SINCE);
  assert.equal(store.listSourceAccounts('pluggy').length, 1);
  assert.equal(setProducts(store, { sourceId: 'pluggy', itemId: ITEM, use: ['accounts', 'cards', 'investments', 'loans'] }, NOW).ok, true);
  await syncSource(adapter(), { store, now: () => NOW }, SINCE);
  assert.equal(store.listSourceAccounts('pluggy').length, 2);
  assert.equal(store.listSourceInvestments().length, 1);
  assert.equal(store.getSetting(PRODUCTS_KEY), '{}');
});

test('a choice that names no source or an unknown product is refused', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  assert.equal(setProducts(store, { sourceId: 'x', itemId: ITEM, use: [] }, NOW).ok, false);
  assert.equal(setProducts(store, { sourceId: 'pluggy', itemId: ITEM, use: ['cheese'] }, NOW).ok, false);
});

test('a reconnected account that comes back under a new id replaces the old copy, even when every account of the source changed at once', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const before = new FakeAdapter('pluggy', { accounts: [acc('old-conta', 'checking'), acc('old-cartao', 'credit_card')], transactions: [tx('t-old', 'old-conta')] });
  registerAdapter(before, store, NOW);
  await syncSource(before, { store, now: () => NOW }, SINCE);
  assert.equal(store.listSourceAccounts('pluggy').length, 2);
  const later = new Date(NOW.getTime() + 3_600_000);
  const after = new FakeAdapter('pluggy', { accounts: [acc('new-conta', 'checking'), acc('new-cartao', 'credit_card')], transactions: [tx('t-new', 'new-conta')] });
  await syncSource(after, { store, now: () => later }, SINCE);
  assert.deepEqual(store.listSourceAccounts('pluggy').map((a) => a.externalId).sort(), ['new-cartao', 'new-conta']);
  assert.deepEqual(store.listSourceTransactions('pluggy').map((t) => t.externalId), ['t-new']);
});

test('an account of another name that was not listed this time is not taken for a replaced one', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const before = new FakeAdapter('pluggy', { accounts: [acc('a', 'checking'), { ...acc('b', 'checking'), name: 'Outra conta' }] });
  registerAdapter(before, store, NOW);
  await syncSource(before, { store, now: () => NOW }, SINCE);
  const later = new Date(NOW.getTime() + 3_600_000);
  await syncSource(new FakeAdapter('pluggy', { accounts: [acc('a', 'checking')] }), { store, now: () => later }, SINCE);
  assert.equal(store.listSourceAccounts('pluggy').length, 2, 'the other one stays: it is for the owner or the usual guard to judge');
});
