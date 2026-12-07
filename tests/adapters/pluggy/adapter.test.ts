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

function build(routes: FakeRoute[] = baseRoutes()) {
  const http = new FakeHttp(routes);
  const snapshots: Array<{ endpoint: string; httpStatus: number; body: unknown }> = [];
  const adapter = new PluggyAdapter(CONFIG, { http, sink: (s) => snapshots.push(s), now: NOW });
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
  const warnings = adapter.drainWarnings().filter((w) => !/investment positions/.test(w));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /Bank A: skipped an account/);
  assert.deepEqual(adapter.drainWarnings(), []);
});

test('investment positions are read per item and kept as raw data, and an item without them or an error never stops the read', async () => {
  const routes = baseRoutes([
    { method: 'GET', match: /\/investments\?itemId=item-1/, respond: () => ok({ results: [{ id: 'inv-1' }, { id: 'inv-2' }] }) },
  ]);
  const { adapter, snapshots } = build(routes);
  await adapter.fetchAccounts();
  assert.deepEqual(adapter.drainWarnings(), ['Bank A: 2 investment positions read (kept as raw data, not used yet)']);
  assert.ok(snapshots.some((s) => s.endpoint.startsWith('/investments?itemId=item-1')));

  const refused = build(baseRoutes([{ method: 'GET', match: /\/investments\?itemId=item-1/, respond: () => ({ status: 403, body: { message: 'no' } }) }]));
  const { accounts } = await refused.adapter.fetchAccounts();
  assert.equal(accounts.length, 2);
  assert.deepEqual(refused.adapter.drainWarnings(), ['Bank A: investment positions not available (HTTP 403)']);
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
