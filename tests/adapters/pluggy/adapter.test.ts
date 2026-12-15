import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PluggyAdapter } from '../../../src/adapters/pluggy/adapter.ts';
import { SourceHttpError } from '../../../src/core/http.ts';
import { FakeHttp, ok, type FakeRoute } from '../../support/fake-http.ts';
import {
  pluggyBankAccount,
  pluggyBankCredit,
  pluggyBill,
  pluggyCardAccount,
  pluggyCardPurchase,
  pluggyItem,
} from '../../fixtures/pluggy.ts';

const NOW = () => new Date('2026-10-26T15:00:00.000Z');
const CONFIG = { clientId: 'cid', clientSecret: 'super-secret', items: [{ label: 'Bank A', itemId: 'item-1' }] };

function baseRoutes(overrides: FakeRoute[] = []): FakeRoute[] {
  return [
    ...overrides,
    { method: 'POST', match: '/auth', respond: () => ok({ apiKey: 'key-1' }) },
    { method: 'GET', match: '/items/item-1', respond: () => ok(pluggyItem) },
    { method: 'GET', match: /\/accounts\?itemId=item-1$/, respond: () => ok({ results: [pluggyBankAccount, pluggyCardAccount] }) },
    { method: 'GET', match: /\/investments\?itemId=item-1/, respond: () => ok({ results: [] }) },
    {
      method: 'GET',
      match: /\/v2\/transactions\?accountId=acc-bank-1/,
      respond: () => ok({ results: [pluggyBankCredit], next: null }),
    },
    {
      method: 'GET',
      match: /\/v2\/transactions\?accountId=acc-card-1/,
      respond: () => ok({ results: [pluggyCardPurchase], next: null }),
    },
    { method: 'GET', match: /\/bills\?accountId=acc-card-1&page=1$/, respond: () => ok({ page: 1, totalPages: 1, results: [pluggyBill] }) },
  ];
}

function build(routes: FakeRoute[] = baseRoutes(), config: typeof CONFIG = CONFIG) {
  const http = new FakeHttp(routes);
  const snapshots: Array<{ endpoint: string; httpStatus: number; body: unknown }> = [];
  const adapter = new PluggyAdapter(config, { http, sink: (s) => snapshots.push(s), now: NOW });
  return { http, snapshots, adapter };
}

test('fetchAccounts returns normalized accounts and one freshness entry per item', async () => {
  const { adapter } = build();
  const { accounts, freshness } = await adapter.fetchAccounts();
  assert.deepEqual(accounts.map((a) => [a.externalId, a.kind, a.institution]), [
    ['acc-bank-1', 'checking', 'Bank A'],
    ['acc-card-1', 'credit_card', 'Bank A'],
  ]);
  assert.deepEqual(freshness, [
    { sourceId: 'pluggy', institution: 'Bank A', lastUpdatedAt: '2026-10-26T14:53:55.112Z', observedAt: '2026-10-26T15:00:00.000Z', consentExpiresAt: null, nextSyncAt: null },
  ]);
});

test('authenticates once and sends the key on every data call', async () => {
  const { http, adapter } = build();
  await adapter.fetchAccounts();
  await adapter.fetchTransactions(new Date('2026-08-01T00:00:00.000Z'));
  assert.equal(http.callsTo('POST', '/auth').length, 1);
  const dataCalls = http.calls.filter((c) => c.method === 'GET');
  assert.ok(dataCalls.length > 0);
  assert.ok(dataCalls.every((c) => c.options?.headers?.['X-API-KEY'] === 'key-1'));
  assert.deepEqual(http.callsTo('POST', '/auth')[0]?.options?.body, { clientId: 'cid', clientSecret: 'super-secret' });
});

test('never passes credentials or the api key to the snapshot sink', async () => {
  const { snapshots, adapter } = build();
  await adapter.fetchAccounts();
  await adapter.fetchTransactions(new Date('2026-08-01T00:00:00.000Z'));
  await adapter.fetchBills();
  assert.ok(snapshots.length >= 5);
  const text = JSON.stringify(snapshots);
  assert.equal(text.includes('super-secret'), false);
  assert.equal(text.includes('key-1'), false);
  assert.ok(snapshots.some((s) => s.endpoint === '/items/item-1'));
});

test('fetchTransactions reads the date window and the ingestion window, and uses the account kind for the sign', async () => {
  const { http, adapter } = build();
  const txs = await adapter.fetchTransactions(new Date('2026-08-01T10:00:00.000Z'));
  assert.ok(http.callsTo('GET', 'dateFrom=2026-08-01&dateTo=2026-10-26').length === 2);
  assert.ok(http.callsTo('GET', 'createdAtFrom=2026-08-01T10%3A00%3A00.000Z').length === 2);
  assert.equal(new Set(txs.map((t) => t.externalId)).size, txs.length, 'a row in both windows is returned once');
  const byId = Object.fromEntries(txs.map((t) => [t.externalId, t]));
  assert.equal(byId['tx-1']?.amount, 15000);
  assert.equal(byId['tx-2']?.amount, -9990);
});

test('fetchTransactions follows the cursor across pages', async () => {
  const routes = baseRoutes([
    {
      method: 'GET',
      match: /\/v2\/transactions\?after=abc$/,
      respond: () => ok({ results: [{ ...pluggyBankCredit, id: 'tx-1b' }], next: null }),
    },
    {
      method: 'GET',
      match: /\/v2\/transactions\?accountId=acc-bank-1/,
      respond: () => ok({ results: [pluggyBankCredit], next: '?after=abc' }),
    },
  ]);
  const { adapter } = build(routes);
  const txs = await adapter.fetchTransactions(new Date('2026-08-01T00:00:00.000Z'));
  assert.deepEqual(txs.filter((t) => t.accountExternalId === 'acc-bank-1').map((t) => t.externalId), ['tx-1', 'tx-1b']);
});

test('re-authenticates once when the cached key is rejected', async () => {
  let accountCalls = 0;
  let authCalls = 0;
  const routes: FakeRoute[] = [
    ...baseRoutes().filter((r) => !(r.method === 'POST' && r.match === '/auth') && !String(r.match).includes('accounts')),
    { method: 'POST', match: '/auth', respond: () => ok({ apiKey: `key-${++authCalls}` }) },
    {
      method: 'GET',
      match: /\/accounts\?itemId=item-1$/,
      respond: (_url, options) => {
        accountCalls++;
        return options?.headers?.['X-API-KEY'] === 'key-1' && accountCalls === 2
          ? { status: 403, body: { message: 'expired' } }
          : ok({ results: [pluggyBankAccount] });
      },
    },
  ];
  const { adapter } = build(routes);
  await adapter.fetchAccounts();
  await adapter.fetchAccounts();
  assert.equal(authCalls, 2);
});

test('raises SourceHttpError for a failing endpoint', async () => {
  const routes = baseRoutes([{ method: 'GET', match: '/items/item-1', respond: () => ({ status: 500, body: { message: 'boom' } }) }]);
  const { adapter } = build(routes);
  await assert.rejects(adapter.fetchAccounts(), (e: Error) => e instanceof SourceHttpError && (e as SourceHttpError).status === 500);
});

test('skips unsupported account types and reports them once', async () => {
  const routes = baseRoutes([
    {
      method: 'GET',
      match: /\/accounts\?itemId=item-1$/,
      respond: () => ok({ results: [pluggyBankAccount, { ...pluggyBankAccount, id: 'acc-x', type: 'INVESTMENT', subtype: 'FUND' }] }),
    },
  ]);
  const { adapter } = build(routes);
  const { accounts } = await adapter.fetchAccounts();
  assert.deepEqual(accounts.map((a) => a.externalId), ['acc-bank-1']);
  const warnings = adapter.drainWarnings();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /Bank A: skipped an account/);
  assert.deepEqual(adapter.drainWarnings(), []);
});

const pluggyPosition = {
  id: 'inv-1', itemId: 'item-1', name: 'Tesouro Selic 2031', type: 'FIXED_INCOME', subtype: 'TREASURY', code: null, currencyCode: 'BRL',
  balance: 1500.5, amountOriginal: 1400, quantity: 0.1, purchaseDate: '2026-03-10T00:00:00.000Z', dueDate: '2031-03-01T00:00:00.000Z',
  date: '2026-11-30T00:00:00.000Z', status: 'ACTIVE', rateType: 'SELIC', rate: 0.1,
};

test('investment positions are read per item, with the pages, and a sold one stays listed with no balance', async () => {
  const routes = baseRoutes([
    { method: 'GET', match: /\/investments\?itemId=item-1&pageSize=500&page=1$/, respond: () => ok({ page: 1, totalPages: 2, results: [pluggyPosition] }) },
    { method: 'GET', match: /\/investments\?itemId=item-1&pageSize=500&page=2$/, respond: () => ok({ page: 2, totalPages: 2, results: [{ ...pluggyPosition, id: 'inv-2', balance: 0, status: 'TOTAL_WITHDRAWAL' }, { ...pluggyPosition, id: 'inv-3', currencyCode: 'USD' }] }) },
  ]);
  const { adapter } = build(routes);
  const { investments, readItemIds } = await adapter.fetchInvestments();
  assert.deepEqual(readItemIds, ['item-1']);
  assert.deepEqual(investments.map((p) => [p.externalId, p.institution, p.balance, p.amountOriginal, p.purchaseDate, p.referenceDate, p.status]), [
    ['inv-1', 'Bank A', 150050, 140000, '2026-03-10', '2026-11-30', 'ACTIVE'],
    ['inv-2', 'Bank A', 0, 140000, '2026-03-10', '2026-11-30', 'TOTAL_WITHDRAWAL'],
  ]);
  assert.deepEqual(adapter.drainWarnings(), ['Bank A: 2 posições de investimento, 1 com saldo']);
});

test('an item whose positions cannot be read is left out of readItemIds and never stops the sync', async () => {
  const { adapter } = build(baseRoutes([{ method: 'GET', match: /\/investments\?itemId=item-1/, respond: () => ({ status: 403, body: { message: 'no' } }) }]));
  assert.deepEqual(await adapter.fetchInvestments(), { investments: [], readItemIds: [], itemIds: ['item-1'] });
  assert.deepEqual(adapter.drainWarnings(), ['Bank A: posições de investimento indisponíveis (HTTP 403)']);
});

test('fetchBills reads only credit card accounts and all pages', async () => {
  const routes = baseRoutes([
    { method: 'GET', match: /\/bills\?accountId=acc-card-1&page=2$/, respond: () => ok({ page: 2, totalPages: 2, results: [{ ...pluggyBill, id: 'bill-2' }] }) },
    { method: 'GET', match: /\/bills\?accountId=acc-card-1&page=1$/, respond: () => ok({ page: 1, totalPages: 2, results: [pluggyBill] }) },
  ]);
  const { http, adapter } = build(routes);
  const bills = await adapter.fetchBills();
  assert.deepEqual(bills.map((b) => b.externalId), ['bill-1', 'bill-2']);
  assert.equal(http.callsTo('GET', 'acc-bank-1').filter((c) => c.url.includes('/bills')).length, 0);
});

test('fetchFreshness reads only the items and records nothing', async () => {
  const { http, snapshots, adapter } = build();
  const freshness = await adapter.fetchFreshness();
  assert.deepEqual(freshness, [
    { sourceId: 'pluggy', institution: 'Bank A', lastUpdatedAt: '2026-10-26T14:53:55.112Z', observedAt: '2026-10-26T15:00:00.000Z', consentExpiresAt: null, nextSyncAt: null },
  ]);
  assert.equal(http.calls.filter((c) => c.method === 'GET').length, 1);
  assert.deepEqual(snapshots, []);
});

test('fetchFreshness flags an item whose bank read limit was reached', async () => {
  const limited = {
    ...pluggyItem,
    status: 'PARTIAL_SUCCESS',
    statusDetail: { accounts: { isUpdated: false, warnings: [{ code: '423', message: 'Open Finance monthly rate limit reached' }] } },
  };
  const { adapter } = build(baseRoutes([{ method: 'GET', match: '/items/item-1', respond: () => ok(limited) }]));
  const [entry] = await adapter.fetchFreshness();
  assert.equal(entry?.quotaExhausted, true);
});

test('a partial success without the 423 warning is not a quota problem', async () => {
  const other = { ...pluggyItem, status: 'PARTIAL_SUCCESS', statusDetail: { accounts: { warnings: [{ code: '500', message: 'other' }] } } };
  const { adapter } = build(baseRoutes([{ method: 'GET', match: '/items/item-1', respond: () => ok(other) }]));
  const [entry] = await adapter.fetchFreshness();
  assert.equal('quotaExhausted' in (entry ?? {}), false);
});

test('requestRefresh asks Pluggy to update each item once', async () => {
  const { http, adapter } = build(baseRoutes([{ method: 'PATCH', match: '/items/item-1', respond: () => ok(pluggyItem) }]));
  assert.equal(adapter.capabilities.refreshOnDemand, true);
  const handle = await adapter.requestRefresh();
  assert.equal(handle.requestedAt, '2026-10-26T15:00:00.000Z');
  assert.equal(http.callsTo('PATCH', '/items/item-1').length, 1);
});

test('requestRefresh reports the status Pluggy answered when it refuses every item', async () => {
  const { adapter } = build(baseRoutes([{ method: 'PATCH', match: '/items/item-1', respond: () => ({ status: 400, body: { code: 400 } }) }]));
  await assert.rejects(() => adapter.requestRefresh(), (error: Error) => error.name === 'RefreshRefusedError' && /Bank A: HTTP 400/.test(error.message));
});

test('a connection deleted at Meu Pluggy (404) is reported and skipped, and the other institutions are still read', async () => {
  const routes = baseRoutes([
    { method: 'GET', match: '/items/item-gone', respond: () => ({ status: 404, body: { message: 'not found' } }) },
  ]);
  const { adapter } = build(routes, { ...CONFIG, items: [{ label: 'Bank A', itemId: 'item-1' }, { label: 'Old Bank', itemId: 'item-gone' }] });
  const read = await adapter.fetchAccounts();
  assert.equal(read.incomplete, true);
  assert.deepEqual(read.freshness.map((f) => f.institution), ['Bank A']);
  assert.equal(read.accounts.length, 2);
  assert.match(adapter.drainWarnings().join('\n'), /Old Bank: a conexão não existe mais/);
  assert.equal((await adapter.fetchFreshness()).length, 1);
  // Any other error still stops the read.
  const broken = build(baseRoutes([{ method: 'GET', match: '/items/item-1', respond: () => ({ status: 500, body: null }) }]));
  await assert.rejects(broken.adapter.fetchAccounts(), SourceHttpError);
});

const pluggyLoan = {
  id: 'loan-1',
  itemId: 'item-1',
  productName: 'Crédito pessoal',
  type: 'CREDITO_PESSOAL_SEM_CONSIGNACAO',
  kind: 'LOAN',
  contractAmount: 5000,
  totalRemainingAmount: 3600.5,
  nextInstallmentAmount: 720.1,
  date: '2026-10-20T00:00:00.000Z',
  firstInstallmentDueDate: '2026-07-10T00:00:00.000Z',
  contractDate: '2026-06-10T00:00:00.000Z',
  installmentPeriodicity: 'MONTHLY',
  CET: 0.45,
  installments: { totalNumberOfInstallments: 10, paidInstallments: 4, dueInstallments: 5, pastDueInstallments: 1 },
  payments: { contractOutstandingBalance: 3400.25 },
};

test('the loan contracts of every item are read, and an item that refuses them keeps what was saved', async () => {
  const withLoans = build(baseRoutes([
    { method: 'GET', match: /\/loans\?itemId=item-1/, respond: () => ok({ page: 1, totalPages: 1, results: [pluggyLoan] }) },
  ]));
  const read = await withLoans.adapter.fetchLoans();
  assert.deepEqual(read.readItemIds, ['item-1']);
  assert.equal(read.loans.length, 1);
  assert.deepEqual(read.loans[0], {
    externalId: 'loan-1', externalItemId: 'item-1', institution: 'Bank A', productName: 'Crédito pessoal', kind: 'LOAN', type: 'CREDITO_PESSOAL_SEM_CONSIGNACAO',
    contractAmount: 500000, totalInstallments: 10, paidInstallments: 4, dueInstallments: 5, pastDueInstallments: 1, outstanding: 340025, remainingTotal: 360050,
    nextInstallment: 72010, firstDue: '2026-07-10', dueDate: null, contractDate: '2026-06-10', cet: 0.45, amortization: null, referenceDate: '2026-10-20',
  });
  // A bank without loans may answer an error: the item is not read, so what was saved for it stays.
  const refused = build(baseRoutes([{ method: 'GET', match: /\/loans\?itemId=item-1/, respond: () => ({ status: 404, body: { message: 'unsupported' } }) }]));
  const none = await refused.adapter.fetchLoans();
  assert.deepEqual(none.readItemIds, []);
  assert.deepEqual(none.loans, []);
  assert.deepEqual(none.itemIds, ['item-1']);
  assert.deepEqual(refused.adapter.drainWarnings(), []);
});

test('a loan without a monthly term keeps the number of installments unknown', async () => {
  const overdraft = { id: 'od-1', itemId: 'item-1', type: 'CHEQUE_ESPECIAL', kind: 'UNARRANGED_ACCOUNT_OVERDRAFT', installmentPeriodicity: 'WITHOUT_REGULAR_PERIODICITY', installments: { totalNumberOfInstallments: 1 }, payments: { contractOutstandingBalance: 120.5 } };
  const { adapter } = build(baseRoutes([{ method: 'GET', match: /\/loans\?itemId=item-1/, respond: () => ok({ page: 1, totalPages: 1, results: [overdraft] }) }]));
  const [loan] = (await adapter.fetchLoans()).loans;
  assert.equal(loan!.totalInstallments, null);
  assert.equal(loan!.outstanding, 12050);
  assert.equal(loan!.productName, 'Empréstimo');
});

test('a position with no cost from the source gets one from its purchases and sales, and a failed call leaves it unknown', async () => {
  const noCost = { ...pluggyPosition, amountOriginal: null };
  const trade = (id: string, type: string, quantity: number, amount: number, tradeDate: string) => ({ id, type, quantity, value: amount / quantity, amount, netAmount: amount, tradeDate: `${tradeDate}T00:00:00.000Z`, expenses: { brokerageFee: 9 } });
  const routes = baseRoutes([
    { method: 'GET', match: /\/investments\?itemId=item-1&pageSize=500&page=1$/, respond: () => ok({ page: 1, totalPages: 1, results: [
      { ...noCost, id: 'inv-a', quantity: 6 },
      { ...noCost, id: 'inv-b', quantity: 5 },
      { ...noCost, id: 'inv-c', quantity: 1 },
      { ...pluggyPosition, id: 'inv-d' },
    ] }) },
    // 10 bought for 1000, 4 sold: 6 are left at the average price, 600. The fee does not count.
    { method: 'GET', match: /\/investments\/inv-a\/transactions\?pageSize=500&page=1$/, respond: () => ok({ page: 1, totalPages: 1, results: [trade('t2', 'SELL', 4, 500, '2026-05-01'), trade('t1', 'BUY', 10, 1000, '2026-04-01'), { id: 't3', type: 'TRANSFER', quantity: 1, amount: 9 }] }) },
    // Only 5 of the 8 bought are accounted for as held: the history does not add up.
    { method: 'GET', match: /\/investments\/inv-b\/transactions/, respond: () => ok({ page: 1, totalPages: 1, results: [trade('t1', 'BUY', 8, 800, '2026-04-01')] }) },
    { method: 'GET', match: /\/investments\/inv-c\/transactions/, respond: () => ({ status: 500, body: null }) },
  ]);
  const { adapter, snapshots } = build(routes);
  const read = await adapter.fetchInvestments();
  assert.deepEqual(read.investments.map((p) => [p.externalId, p.tradeCost]), [['inv-a', 60000], ['inv-b', null], ['inv-c', undefined], ['inv-d', undefined]]);
  assert.equal(snapshots.some((x) => x.endpoint.includes('inv-d')), false, 'a position the source already gives a cost for is not asked about');
});
