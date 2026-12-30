import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { transactionDetail } from '../../src/api/detail.ts';
import { amountInText, explore, type ExplorerQuery } from '../../src/api/explorer.ts';
import { bulkEdit, setTransactionName, saveGroup, removeGroup, addCategory, listCategories, removeCategory, renameCategory, setAccountHidden, setCategoryParent, setTransactionCategory, undoRename } from '../../src/api/mutations.ts';
import { apiRoute, parseExplorer } from '../../src/api/routes.ts';
import * as views from '../../src/api/views.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-10-27T15:00:00Z');

function acc(overrides: Partial<CanonicalAccount>): CanonicalAccount {
  return {
    id: 'chk', institution: 'Bank A', kind: 'checking', name: 'Conta', last4: null, balance: 0, balanceSourceId: 'pierre', balanceAsOf: '2026-10-27T14:00:00Z',
    creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [], ...overrides,
  };
}

function txn(id: string, overrides: Partial<CanonicalTransaction> = {}): CanonicalTransaction {
  return {
    id, accountId: 'chk', occurredAt: '2026-10-20T15:00:00Z', amount: -1000, description: 'Shop', descriptionRaw: 'SHOP RAW', status: 'posted', installment: null,
    category: 'Compras', state: 'confirmed', sourceIds: ['pierre'], excluded: false, ...overrides,
  };
}

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pierre', kind: 'test', capabilities: {} }, NOW.toISOString());
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, NOW.toISOString());
  store.replaceCanonicalAccounts([acc({ id: 'chk' }), acc({ id: 'card', institution: 'Bank B', kind: 'credit_card', name: 'Card', last4: '9999' })], [], NOW.toISOString());
  const list = [
    txn('market1', { description: 'Market', category: 'Supermercado', amount: -5000, occurredAt: '2026-10-21T15:00:00Z' }),
    txn('market2', { description: 'Market', category: 'Supermercado', amount: -7000, occurredAt: '2026-09-21T15:00:00Z', accountId: 'card' }),
    txn('rent', { description: 'Rent', category: 'Aluguel do mês', amount: -150000, occurredAt: '2026-10-05T15:00:00Z' }),
    txn('salary', { description: 'Salary', category: 'Salário', amount: 500000, occurredAt: '2026-10-05T15:00:00Z' }),
    txn('nocat', { description: 'Mystery', category: null, amount: -300, status: 'pending', state: 'single_source' }),
    txn('phone', { description: 'Phone', category: 'Compras', amount: -10000, accountId: 'card', installment: { number: 3, total: 10 }, occurredAt: '2026-10-10T15:00:00Z' }),
    txn('phone2', { description: 'Phone', category: 'Compras', amount: -10000, accountId: 'card', installment: { number: 4, total: 10 }, occurredAt: '2026-09-10T15:00:00Z' }),
    txn('stale', { description: 'Ghost', excluded: true, state: 'stale_pending' }),
  ];
  store.replaceCanonicalTransactions(list, list.filter((t) => !t.excluded).map((t, i) => ({ sourceId: 'pierre', externalId: `ext-${t.id}`, transactionId: t.id, matchPass: i === 0 ? 0 : 0 })), NOW.toISOString());
  store.upsertSourceTransactions('pierre', [{ externalId: 'ext-market1', accountExternalId: 'x', occurredAt: '2026-10-21T15:00:00Z', amount: -5000, description: 'Market', descriptionRaw: 'MARKET RAW', status: 'posted', installment: null, category: 'Supermercado' }], NOW.toISOString());
  return store;
}

const base: ExplorerQuery = { kind: 'all', sort: 'date_desc', limit: 50, offset: 0 };
const ids = (r: { items: Array<{ id: string }> }) => r.items.map((t) => t.id).sort();

test('explorer: filters by day, kind, category, amount, text and status', () => {
  const store = seeded();
  assert.equal(explore(store, base, NOW).total, 7);
  assert.deepEqual(ids(explore(store, { ...base, from: '2026-10-01', to: '2026-10-31', kind: 'expense' }, NOW)), ['market1', 'nocat', 'phone', 'rent']);
  assert.deepEqual(ids(explore(store, { ...base, kind: 'income' }, NOW)), ['salary']);
  assert.deepEqual(ids(explore(store, { ...base, categories: ['Supermercado'] }, NOW)), ['market1', 'market2']);
  assert.deepEqual(ids(explore(store, { ...base, categories: [''] }, NOW)), ['nocat']);
  assert.deepEqual(ids(explore(store, { ...base, min: 6000, max: 20000 }, NOW)), ['market2', 'phone', 'phone2']);
  assert.deepEqual(ids(explore(store, { ...base, q: 'mark' }, NOW)), ['market1', 'market2']);
  assert.deepEqual(ids(explore(store, { ...base, status: 'pending' }, NOW)), ['nocat']);
  assert.deepEqual(ids(explore(store, { ...base, states: ['single_source'] }, NOW)), ['nocat']);
  assert.deepEqual(ids(explore(store, { ...base, accountIds: ['card'] }, NOW)), ['market2', 'phone', 'phone2']);
  assert.equal(explore(store, { ...base, includeExcluded: true }, NOW).total, 8);
});

test('explorer: sorts, pages and sums the whole filtered set', () => {
  const store = seeded();
  const r = explore(store, { ...base, sort: 'amount_desc', limit: 2 }, NOW);
  assert.deepEqual(r.items.map((t) => t.id), ['salary', 'rent']);
  assert.equal(r.total, 7);
  assert.deepEqual(r.sums, { count: 7, income: 500000, expense: 182300, net: 317700 });
  assert.deepEqual(explore(store, { ...base, sort: 'amount_desc', limit: 2, offset: 2 }, NOW).items.map((t) => t.id), ['phone', 'phone2']);
  assert.equal(explore(store, { ...base, sort: 'date_asc' }, NOW).items[0]!.id, 'phone2');
});

test('explorer: facets ignore their own filter so the other options stay visible', () => {
  const store = seeded();
  const r = explore(store, { ...base, categories: ['Aluguel do mês'] }, NOW);
  assert.equal(r.total, 1);
  assert.ok(r.facets.categories.some((f) => f.name === 'Supermercado' && f.count === 2));
  assert.deepEqual(r.facets.institutions.map((f) => f.name).sort(), ['Bank A']);
  const withAccount = explore(store, { ...base, accountIds: ['card'] }, NOW);
  assert.equal(withAccount.facets.accounts.length, 2);
});

test('explorer: spendingOnly leaves out own transfers and card payments', () => {
  const store = seeded();
  store.replaceCanonicalTransactions([txn('p', { category: 'Pagamento de cartão de crédito' }), txn('s', { category: 'Compras' })], [], NOW.toISOString());
  assert.deepEqual(ids(explore(store, { ...base, spendingOnly: true }, NOW)), ['s']);
});

test('explorer: hidden accounts are left out unless asked for', () => {
  const store = seeded();
  setAccountHidden(store, 'card', true, NOW);
  assert.equal(explore(store, base, NOW).total, 4);
  assert.equal(explore(store, base, NOW, { includeHidden: true }).total, 7);
  assert.equal(views.balances(store, NOW).accounts.length, 1);
});

test('a category only a source sent is flagged as having no equivalent, until you map it or create it', () => {
  const store = seeded();
  const flagged = () => listCategories(store).filter((c) => c.fromSource).map((c) => c.name).sort();
  // "Salário" is translated to Renda by the source table, so only the labels nobody translates are flagged.
  assert.deepEqual(flagged(), ['Aluguel do mês', 'Compras']);
  assert.equal(listCategories(store).find((c) => c.name === 'Supermercado')?.fromSource, false);
  addCategory(store, 'Aluguel do mês', NOW);
  assert.deepEqual(flagged(), ['Compras']);
});

test('the names the app gives to a role are not flagged as having no equivalent', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pierre', kind: 'test', capabilities: {} }, NOW.toISOString());
  store.replaceCanonicalAccounts([acc({ id: 'chk' })], [], NOW.toISOString());
  const list = [txn('loan', { category: 'Pagamento de empréstimo', amount: -90000 }), txn('shop', { category: 'Compras' })];
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pierre', externalId: `ext-${t.id}`, transactionId: t.id, matchPass: 0 })), NOW.toISOString());
  // A loan installment the app recognized gets this name as its category.
  store.setCategoryOverride('loan', 'Pagamento de empréstimo', NOW.toISOString());
  const flagged = listCategories(store).filter((c) => c.fromSource).map((c) => c.name);
  assert.deepEqual(flagged, ['Compras']);
  assert.equal(listCategories(store).find((c) => c.name === 'Pagamento de empréstimo')?.count, 1);
});

test('recategorizing one transaction changes the totals, and clearing it goes back to the source category', () => {
  const store = seeded();
  assert.deepEqual(setTransactionCategory(store, 'rent', 'Moradia', false, NOW), { ok: true });
  const r = explore(store, { ...base, categories: ['Moradia'] }, NOW);
  assert.deepEqual([r.items[0]!.id, r.items[0]!.categoryOrigin, r.items[0]!.sourceCategory], ['rent', 'override', 'Aluguel do mês']);
  assert.ok(listCategories(store).some((c) => c.name === 'Moradia' && c.custom && c.count === 1));
  const spending = views.spending(store, { from: '2026-10-01', to: '2026-10-31' }, 'category', NOW);
  assert.equal(spending.groups.find((g) => g.name === 'Moradia')?.amount, 150000);
  setTransactionCategory(store, 'rent', null, false, NOW);
  assert.equal(explore(store, { ...base, categories: ['Aluguel do mês'] }, NOW).total, 1);
});

test('a rule recategorizes every transaction with the same description, and one-off choices win over it', () => {
  const store = seeded();
  setTransactionCategory(store, 'market1', 'Mercado', true, NOW);
  assert.deepEqual(ids(explore(store, { ...base, categories: ['Mercado'] }, NOW)), ['market1', 'market2']);
  setTransactionCategory(store, 'market2', 'Presente', false, NOW);
  const r = explore(store, { ...base, categories: ['Presente'] }, NOW);
  assert.equal(r.items[0]!.categoryOrigin, 'override');
  setTransactionCategory(store, 'market1', null, true, NOW);
  assert.deepEqual(ids(explore(store, { ...base, categories: ['Supermercado'] }, NOW)), ['market1']);
});

test('category changes are validated and every category can be deleted', () => {
  const store = seeded();
  assert.equal((setTransactionCategory(store, 'nope', 'X', false, NOW) as { status: number }).status, 404);
  assert.equal((setTransactionCategory(store, 'rent', '   ', false, NOW) as { status: number }).status, 400);
  assert.equal((setTransactionCategory(store, 'rent', 'x'.repeat(61), false, NOW) as { status: number }).status, 400);
  assert.deepEqual(addCategory(store, '  Viagem   2026 ', NOW), { ok: true });
  assert.ok(listCategories(store).some((c) => c.name === 'Viagem 2026' && c.count === 0));
  assert.equal(removeCategory(store, 'Nada disso', '', NOW).ok, false);
  setTransactionCategory(store, 'rent', 'Viagem 2026', true, NOW);
  assert.equal(removeCategory(store, 'Viagem 2026', 'Nada disso', NOW).ok, false);
  assert.deepEqual(removeCategory(store, 'Viagem 2026', '', NOW), { ok: true });
  assert.equal(explore(store, { ...base, categories: ['Viagem 2026'] }, NOW).total, 0);
  assert.ok(!listCategories(store).some((c) => c.name === 'Viagem 2026'));
  assert.deepEqual(removeCategory(store, 'Supermercado', 'Compras', NOW), { ok: true }, 'a system category, moving its transactions');
  assert.equal(explore(store, { ...base, categories: ['Compras'] }, NOW).total, 4);
  assert.deepEqual(undoRename(store, 'Supermercado'), { ok: true });
  assert.equal(explore(store, { ...base, categories: ['Supermercado'] }, NOW).total, 2);
  assert.equal(setAccountHidden(store, 'ghost', true, NOW).ok, false);
  assert.equal(setAccountHidden(store, 'chk', 'yes', NOW).ok, false);
});

test('detail: sources, installments, merchant history and the category rule', () => {
  const store = seeded();
  setTransactionCategory(store, 'market1', 'Mercado', true, NOW);
  const d = transactionDetail(store, 'market1', NOW)!;
  assert.equal(d.transaction.category, 'Mercado');
  assert.equal(d.account.institution, 'Bank A');
  assert.deepEqual(d.sources.map((s) => [s.sourceId, s.record?.descriptionRaw]), [['pierre', 'MARKET RAW']]);
  assert.deepEqual([d.merchant.count, d.merchant.total, d.merchant.firstDay, d.merchant.lastDay], [2, 12000, '2026-09-21', '2026-10-21']);
  assert.deepEqual(d.rule, { category: 'Mercado' });
  const phone = transactionDetail(store, 'phone', NOW)!;
  assert.deepEqual(phone.installments.map((i) => i.number), [3, 4]);
  assert.equal(transactionDetail(store, 'nope', NOW), null);
});

test('routes: explorer filters, detail, writes and validation', () => {
  const store = seeded();
  const call = (method: string, path: string, query = '', body = '') => apiRoute(method, path, new URLSearchParams(query), store, NOW, body);
  const found = call('GET', '/api/transactions', 'category=Supermercado&kind=expense&sort=amount_asc&limit=1');
  assert.equal(found?.status, 200);
  assert.equal((found?.body as { items: unknown[] }).items.length, 1);
  assert.equal(call('GET', '/api/transactions', 'category=Restaurantes, bares&limit=5')?.status, 200);
  assert.equal(call('GET', '/api/transactions', 'kind=weird')?.status, 400);
  assert.equal(call('GET', '/api/transactions', 'sort=weird')?.status, 400);
  assert.equal(call('GET', '/api/transactions', 'limit=0')?.status, 400);
  assert.equal(call('GET', '/api/transactions', 'cycle=2026-13x')?.status, 400);
  assert.equal(call('GET', '/api/transactions', 'from=2026-10-10&to=2026-10-01')?.status, 400);
  assert.equal(call('GET', '/api/transactions/rent')?.status, 200);
  assert.equal(call('GET', '/api/transactions/ghost')?.status, 404);
  assert.equal(call('PUT', '/api/transactions/rent/category', '', '{"category":"Moradia"}')?.status, 200);
  assert.equal(call('PUT', '/api/transactions/rent/category', '', '{}')?.status, 400);
  assert.equal(call('PUT', '/api/accounts/card', '', '{"hidden":true}')?.status, 200);
  assert.equal((call('GET', '/api/accounts')?.body as { items: Array<{ hidden: boolean }> }).items.filter((a) => a.hidden).length, 1);
  assert.equal(call('POST', '/api/categories', '', '{"name":"Viagem"}')?.status, 200);
  assert.equal(call('DELETE', `/api/categories/${encodeURIComponent('Viagem')}`)?.status, 200);
  assert.equal(call('DELETE', '/api/categories/Inexistente')?.status, 404);
  assert.equal(call('GET', '/api/cards', 'cycle=bad')?.status, 400);
  assert.equal(call('GET', '/api/cycles', 'accountId=chk')?.status, 404);
  setTransactionCategory(store, 'market1', 'Mercado', true, NOW);
  const rules = (call('GET', '/api/categories')?.body as { rules: Array<{ match: string; category: string }> }).rules;
  assert.deepEqual(rules, [{ match: 'market', category: 'Mercado' }]);
  assert.equal(call('DELETE', '/api/category-rules/market')?.status, 200);
  assert.equal(call('DELETE', '/api/category-rules/market')?.status, 404);
  assert.equal(call('GET', '/api/nothing'), null);
  assert.equal(call('POST', '/api/balances')?.status, 405);
});

test('the label "Sem categoria" from the spending view finds uncategorized transactions, and cannot be created as a category', () => {
  const store = seeded();
  assert.deepEqual(ids(explore(store, { ...base, categories: ['Sem categoria'] }, NOW)), ['nocat']);
  assert.equal(addCategory(store, 'sem categoria', NOW).ok, false);
});

test('an installment set by the user shows on the transaction, in the detail and in the plan, and can be cleared', () => {
  const store = seeded();
  assert.equal(transactionDetail(store, 'market1', NOW)?.installmentByUser, false);
  assert.equal(apiRoute('PUT', '/api/transactions/market1/installment', new URLSearchParams(), store, NOW, '{"number":3,"total":3}')?.status, 200);
  const d = transactionDetail(store, 'market1', NOW)!;
  assert.deepEqual([d.transaction.installment, d.installmentByUser], [{ number: 3, total: 3 }, true]);
  for (const bad of ['{"number":0,"total":3}', '{"number":4,"total":3}', '{"number":1,"total":1}', '{"number":"x","total":3}', '{"number":2}']) {
    assert.equal(apiRoute('PUT', '/api/transactions/market1/installment', new URLSearchParams(), store, NOW, bad)?.status, 400, bad);
  }
  assert.equal(apiRoute('PUT', '/api/transactions/ghost/installment', new URLSearchParams(), store, NOW, '{"number":1,"total":2}')?.status, 404);
  assert.equal(apiRoute('PUT', '/api/transactions/market1/installment', new URLSearchParams(), store, NOW, '{"number":null,"total":null}')?.status, 200);
  assert.deepEqual([transactionDetail(store, 'market1', NOW)?.transaction.installment, transactionDetail(store, 'market1', NOW)?.installmentByUser], [null, false]);
});

test('the merchant filter matches the names the spending view shows', () => {
  const store = seeded();
  const spending = views.spending(store, { from: '2026-10-01', to: '2026-10-31' }, 'merchant', NOW);
  const top = spending.groups[0]!;
  const r = explore(store, { ...base, kind: 'expense', spendingOnly: true, merchant: top.name }, NOW);
  assert.equal(r.total, top.count);
  assert.equal(-r.items.reduce((sum, t) => sum + t.amount, 0), top.amount);
});

test('categories sit in groups: built-in defaults, the user can move them, and groups stay one level deep', () => {
  const store = seeded();
  setTransactionCategory(store, 'market1', 'Supermercado', false, NOW);
  const parentOf = (name: string) => listCategories(store).find((c) => c.name === name)?.parent;
  assert.equal(parentOf('Supermercado'), 'Alimentação');
  assert.equal(parentOf('Compras'), null);
  assert.deepEqual(setCategoryParent(store, 'Supermercado', 'Casa', NOW), { ok: true });
  assert.equal(parentOf('Supermercado'), 'Casa');
  assert.equal(views.spending(store, { from: '2026-10-01', to: '2026-10-31' }, 'category', NOW).groups.find((g) => g.name === 'Supermercado')?.parent, 'Casa');
  assert.deepEqual(setCategoryParent(store, 'Supermercado', null, NOW), { ok: true });
  assert.equal(parentOf('Supermercado'), null);
  // A category may sit in a group with its own name: the group Compras holds the category Compras.
  assert.deepEqual(setCategoryParent(store, 'Compras', 'Compras', NOW), { ok: true });
  assert.equal(parentOf('Compras'), 'Compras');
  assert.equal(setCategoryParent(store, 'Compras', 'Moradia', NOW).ok, false, 'Moradia already sits in Casa');
  assert.equal(setCategoryParent(store, 'Casa', 'Compras', NOW).ok, false, 'Casa is a group that holds categories');
  assert.equal(setCategoryParent(store, 'Nao existe', 'Casa', NOW).ok, false);
});

test('net spending matches the spending view: no roles, no bank money in', () => {
  const store = seeded();
  const all = explore(store, { ...base, from: '2026-09-01', to: '2026-10-31' }, NOW);
  const net = explore(store, { ...base, from: '2026-09-01', to: '2026-10-31', netSpending: true }, NOW);
  assert.ok(all.items.some((t) => t.id === 'salary'));
  assert.equal(net.items.some((t) => t.id === 'salary'), false);
  assert.ok(net.items.some((t) => t.id === 'rent'));
});

test('renaming a category, built-in or not, shows the new name everywhere, keeps its group, and can be undone', () => {
  const store = seeded();
  assert.deepEqual(renameCategory(store, 'Supermercado', 'Mercado', NOW), { ok: true });
  const names = listCategories(store).map((c) => c.name);
  assert.ok(names.includes('Mercado') && !names.includes('Supermercado'));
  assert.equal(listCategories(store).find((c) => c.name === 'Mercado')?.count, 2);
  assert.equal(listCategories(store).find((c) => c.name === 'Mercado')?.parent, 'Alimentação', 'the new name takes the old name\'s group');
  assert.deepEqual(explore(store, { ...base, categories: ['Mercado'] }, NOW).items.map((t) => t.category), ['Mercado', 'Mercado']);
  assert.deepEqual(undoRename(store, 'Supermercado'), { ok: true });
  assert.ok(listCategories(store).some((c) => c.name === 'Supermercado' && c.count === 2));
});

test('renaming to a name that already exists merges the two, and loops and group names are refused', () => {
  const store = seeded();
  assert.deepEqual(renameCategory(store, 'Aluguel do mês', 'Supermercado', NOW), { ok: true });
  assert.equal(listCategories(store).find((c) => c.name === 'Supermercado')?.count, 3, 'the 2 market charges and the rent one');
  assert.equal((renameCategory(store, 'Supermercado', 'Aluguel do mês', NOW) as { status: number }).status, 400, 'merging back into its own source would loop');
  assert.equal((renameCategory(store, 'Compras', 'Supermercado', NOW) as { status: number }).status, 400, 'Compras is the name of a group');
  assert.equal((renameCategory(store, 'Supermercado', 'Alimentação', NOW) as { status: number }).status, 400, 'a group name cannot be a category');
  assert.equal((renameCategory(store, 'Nada disso', 'Outra', NOW) as { status: number }).status, 404);
  assert.equal((renameCategory(store, 'Supermercado', 'Supermercado', NOW) as { status: number }).status, 400);
});

test('the budget of a renamed category follows it', () => {
  const store = seeded();
  store.setBudget('category', 'Supermercado', '2026-10', 100000, true, NOW.toISOString());
  renameCategory(store, 'Supermercado', 'Mercado', NOW);
  assert.deepEqual(store.listBudgets().map((b) => [b.scope, b.name]), [['category', 'Mercado']]);
});

test('groups can be created, renamed with their members, and dissolved', () => {
  const store = seeded();
  const parentOf = (name: string) => listCategories(store).find((c) => c.name === name)?.parent;
  assert.deepEqual(saveGroup(store, null, { name: 'Mercado', members: ['Supermercado', 'Farmácia'] }, NOW), { ok: true });
  assert.equal(parentOf('Farmácia'), 'Mercado');
  assert.deepEqual(saveGroup(store, 'Mercado', { name: 'Compras do dia', members: ['Supermercado'] }, NOW), { ok: true });
  assert.equal(parentOf('Supermercado'), 'Compras do dia');
  assert.equal(parentOf('Farmácia'), null, 'left out of the list');
  assert.equal(saveGroup(store, null, { name: 'X', members: ['Nao existe'] }, NOW).ok, false);
  assert.deepEqual(removeGroup(store, 'Compras do dia', NOW), { ok: true });
  assert.equal(parentOf('Supermercado'), null);
  assert.equal(removeGroup(store, 'Compras do dia', NOW).ok, false);
});

test('explorer: planned future charges and data from before the start are not listed unless asked', () => {
  const store = seeded();
  const extra = [
    txn('future', { description: 'Amazon 3/5', accountId: 'card', occurredAt: '2026-12-10T15:00:00Z', status: 'pending' }),
    txn('old', { description: 'Old', occurredAt: '2025-11-10T15:00:00Z' }),
  ];
  const all = store.listCanonicalTransactions({ includeExcluded: true });
  store.replaceCanonicalTransactions([...all, ...extra], [], NOW.toISOString());
  assert.equal(ids(explore(store, base, NOW)).includes('future'), false);
  assert.equal(ids(explore(store, base, NOW)).includes('old'), false);
  assert.equal(ids(explore(store, { ...base, future: true }, NOW)).includes('future'), true);
  assert.equal(ids(explore(store, { ...base, future: true }, NOW)).includes('old'), false);
  assert.equal(transactionDetail(store, 'old', NOW), null);
});

test('bulk edit changes many transactions at once and rejects mixed or empty requests', () => {
  const store = seeded();
  const categoryOf = (id: string) => explore(store, base, NOW).items.find((t) => t.id === id)?.category;
  const r = bulkEdit(store, ['market1', 'rent'], { category: 'Mercado novo' }, NOW);
  assert.deepEqual([r.ok, r.changed], [true, 2]);
  assert.equal(categoryOf('market1'), 'Mercado novo');
  assert.equal(categoryOf('rent'), 'Mercado novo');
  assert.equal(bulkEdit(store, ['rent'], { category: 'A', ignored: true }, NOW).ok, false);
  assert.equal(bulkEdit(store, [], { ignored: true }, NOW).ok, false);
  assert.equal(bulkEdit(store, ['nope'], { ignored: true }, NOW).ok, false);
  assert.equal(bulkEdit(store, ['rent'], { ignored: true }, NOW).ok, true);
  assert.equal(explore(store, base, NOW).items.some((t) => t.id === 'rent'), false);
});

test('bulk edit moves card purchases to a bill, skips the rest and goes back to automatic with null', () => {
  const store = seeded();
  const moved = bulkEdit(store, ['phone', 'rent'], { cycleKey: '2026-12' }, NOW);
  assert.deepEqual([moved.ok, moved.changed, moved.skipped], [true, 1, 1]);
  assert.equal(transactionDetail(store, 'phone', NOW)?.cycleByUser, true);
  const back = bulkEdit(store, ['phone'], { cycleKey: null }, NOW);
  assert.deepEqual([back.ok, back.changed], [true, 1]);
  assert.equal(transactionDetail(store, 'phone', NOW)?.cycleByUser, false);
  assert.equal(bulkEdit(store, ['phone'], { cycleKey: '12/2026' }, NOW).ok, false);
});

test('explorer: says how much of the sums is card payments, moves between own accounts and investments', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pierre', kind: 'test', capabilities: {} }, NOW.toISOString());
  store.replaceCanonicalAccounts([acc({ id: 'chk' })], [], NOW.toISOString());
  const list = [
    txn('shop', { description: 'Shop', amount: -4000 }),
    txn('pay', { description: 'Pagamento de fatura', category: 'Pagamento de fatura', amount: -50000 }),
    txn('own', { description: 'Transferencia mesma titularidade', category: 'Transferências', amount: 20000 }),
    txn('save', { description: 'Aplicacao CDB', category: 'Investimentos', amount: -10000 }),
  ];
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pierre', externalId: `ext-${t.id}`, transactionId: t.id, matchPass: 0 })), NOW.toISOString());
  const all = explore(store, base, NOW);
  assert.deepEqual(all.sums, { count: 4, income: 20000, expense: 64000, net: -44000 });
  assert.deepEqual(all.internal, { count: 3, income: 20000, expense: 60000 });
  // The same numbers the "only real spending" filter leaves out.
  const real = explore(store, { ...base, spendingOnly: true }, NOW);
  assert.deepEqual(real.sums, { count: 1, income: 0, expense: 4000, net: -4000 });
  assert.deepEqual(real.internal, { count: 0, income: 0, expense: 0 });
});

test('a number typed in the search box finds the transactions of that amount', () => {
  for (const text of ['4,61', 'R$ 4,61', '4.61', '-4,61']) assert.equal(amountInText(text), 461, text);
  assert.equal(amountInText('1.234,56'), 123456);
  assert.equal(amountInText('12'), 1200);
  assert.equal(amountInText('padaria'), null);
  assert.equal(amountInText('99pay'), null);
});

test('explorer: installment, source, origin and international filters', () => {
  const store = seeded();
  store.registerSource({ id: 'manual', kind: 'test', capabilities: {} }, NOW.toISOString());
  const extra = [
    txn('pdfbuy', { description: 'Bookshop', amount: -2500, sourceIds: ['pierre', 'pluggy'] }),
    txn('cash', { description: 'Cash tip', amount: -400, sourceIds: ['manual'] }),
  ];
  // The stored sources of a transaction come from its links.
  const links = store.listAllTransactionLinks().map((l) => ({ ...l, matchPass: 0 }));
  store.replaceCanonicalTransactions([...store.listCanonicalTransactions(), ...extra], [...links, { sourceId: 'pierre', externalId: 'ext-pdfbuy', transactionId: 'pdfbuy', matchPass: 0 }, { sourceId: 'pluggy', externalId: 'ext-pdfbuy-2', transactionId: 'pdfbuy', matchPass: 0 }, { sourceId: 'manual', externalId: 'ext-cash', transactionId: 'cash', matchPass: 0 }], NOW.toISOString());

  assert.deepEqual(ids(explore(store, { ...base, installment: 'only' }, NOW)), ['phone', 'phone2']);
  assert.ok(!ids(explore(store, { ...base, installment: 'none' }, NOW)).includes('phone'));
  assert.ok(ids(explore(store, { ...base, installment: 'none' }, NOW)).includes('rent'));

  assert.deepEqual(ids(explore(store, { ...base, sources: ['manual'] }, NOW)), ['cash']);
  assert.deepEqual(ids(explore(store, { ...base, sources: ['pluggy'] }, NOW)), ['pdfbuy']);
  assert.ok(ids(explore(store, { ...base, sources: ['pluggy', 'manual'] }, NOW)).length === 2);

  assert.deepEqual(ids(explore(store, { ...base, origins: ['Market', 'Rent'] }, NOW)), ['market1', 'market2', 'rent']);
  assert.deepEqual(ids(explore(store, { ...base, merchant: 'Rent' }, NOW)), ['rent']);

  // A facet ignores its own filter, so the other options stay visible.
  const filtered = explore(store, { ...base, origins: ['Bookshop'], sources: ['manual'] }, NOW);
  assert.ok(filtered.facets.origins.some((f) => f.name === 'Cash Tip' || f.name === 'Cash tip'));
  assert.deepEqual(filtered.facets.sources.map((f) => f.name).sort(), ['pierre', 'pluggy']);
  const both = explore(store, base, NOW).facets.sources;
  assert.equal(both.find((f) => f.name === 'pluggy')?.count, 1);
  assert.equal(both.find((f) => f.name === 'pierre')?.count, 7 + 1);
  assert.ok(explore(store, base, NOW).facets.origins.every((f) => f.name !== ''));
  assert.equal(explore(store, base, NOW).facets.origins.find((f) => f.name === 'Market')?.count, 2);
});

test('explorer: international keeps charges with a foreign amount', () => {
  const store = seeded();
  store.upsertSourceTransactions('pierre', [{ externalId: 'ext-market1', accountExternalId: 'x', occurredAt: '2026-10-21T15:00:00Z', amount: -5000, description: 'Market', descriptionRaw: 'MARKET RAW', status: 'posted', installment: null, category: 'Supermercado', parties: { operation: null, mcc: null, payer: null, receiver: null, foreign: { currency: 'EUR', amount: 800, converted: true } } }], NOW.toISOString());
  assert.deepEqual(ids(explore(store, { ...base, international: true }, NOW)), ['market1']);
  assert.equal(explore(store, { ...base, international: false }, NOW).total, 7);
});

test('explorer: amountRange ignores min and max but not the other filters', () => {
  const store = seeded();
  const all = explore(store, base, NOW).amountRange;
  assert.deepEqual(all, { min: 300, max: 500000 });
  assert.deepEqual(explore(store, { ...base, min: 6000, max: 20000 }, NOW).amountRange, all);
  assert.deepEqual(explore(store, { ...base, categories: ['Compras'], min: 1, max: 2 }, NOW).amountRange, { min: 10000, max: 10000 });
  assert.deepEqual(explore(store, { ...base, q: 'no such text' }, NOW).amountRange, { min: 0, max: 0 });
});

test('parseExplorer: installment, source, origin and international', () => {
  const ok = parseExplorer(new URLSearchParams('installment=only&source=pluggy&source=manual&origin=Shop, Inc&origin=Cafe&international=true'));
  assert.ok(ok.ok);
  assert.deepEqual([ok.value.installment, ok.value.sources, ok.value.origins, ok.value.international], ['only', ['pluggy', 'manual'], ['Shop, Inc', 'Cafe'], true]);
  const none = parseExplorer(new URLSearchParams(''));
  assert.ok(none.ok);
  assert.deepEqual([none.value.installment, none.value.sources, none.value.origins, none.value.international], [undefined, undefined, undefined, false]);
  for (const bad of ['installment=yes', 'installment=ONLY', 'installment=true']) {
    const result = parseExplorer(new URLSearchParams(bad));
    assert.equal(result.ok, false, bad);
  }
});

test('explorer: uncategorized, named and refunded filters', () => {
  const store = seeded();
  const extra = [
    txn('toy', { description: 'Toy store', amount: -4000, occurredAt: '2026-10-12T15:00:00Z' }),
    txn('toyback', { description: 'Estorno de compra', amount: 4000, occurredAt: '2026-10-13T15:00:00Z', category: null }),
  ];
  const links = store.listAllTransactionLinks().map((l) => ({ ...l, matchPass: 0 }));
  store.replaceCanonicalTransactions([...store.listCanonicalTransactions(), ...extra], [...links, ...extra.map((t) => ({ sourceId: 'pierre', externalId: `ext-${t.id}`, transactionId: t.id, matchPass: 0 }))], NOW.toISOString());

  assert.ok(ids(explore(store, { ...base, uncategorized: true }, NOW)).includes('nocat'));
  assert.ok(explore(store, { ...base, uncategorized: true }, NOW).items.every((t) => t.category === null));
  assert.ok(!ids(explore(store, { ...base, uncategorized: true }, NOW)).includes('rent'));

  assert.deepEqual(ids(explore(store, { ...base, refunded: true, foldRefunds: false }, NOW)), ['toy']);
  assert.ok(ids(explore(store, { ...base, refunded: false, foldRefunds: false }, NOW)).includes('toyback'));

  assert.deepEqual(ids(explore(store, { ...base, named: true }, NOW)), []);
  assert.deepEqual(setTransactionName(store, 'rent', 'Aluguel de casa', NOW), { ok: true, changed: 1 });
  assert.deepEqual(ids(explore(store, { ...base, named: true }, NOW)), ['rent']);
});

test('parseExplorer: uncategorized, named and refunded', () => {
  const ok = parseExplorer(new URLSearchParams('uncategorized=true&named=true&refunded=true'));
  assert.ok(ok.ok);
  assert.deepEqual([ok.value.uncategorized, ok.value.named, ok.value.refunded], [true, true, true]);
  const none = parseExplorer(new URLSearchParams('named=yes'));
  assert.ok(none.ok);
  assert.deepEqual([none.value.uncategorized, none.value.named, none.value.refunded], [false, false, false]);
});

test('explorer: hideInvestments leaves out applications, contributions and redemptions but keeps real income', () => {
  const store = seeded();
  store.replaceCanonicalTransactions([
    txn('aporte', { description: 'Resgate RDB', category: null, amount: 64861 }),
    txn('aplic', { description: 'Aplicação RDB', category: null, amount: -50000 }),
    txn('pay', { description: 'Salary', category: 'Salário', amount: 500000 }),
  ], [], NOW.toISOString());
  assert.deepEqual(ids(explore(store, { ...base, hideInvestments: true }, NOW)).sort(), ['pay']);
  assert.deepEqual(ids(explore(store, { ...base, kind: 'income' }, NOW)).sort(), ['aporte', 'pay']);
  const parsed = parseExplorer(new URLSearchParams({ hideInvestments: 'true' }));
  assert.equal(parsed.ok && parsed.value.hideInvestments, true);
});
