import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuvpAdapter, HISTORY_DAYS } from '../../../src/adapters/auvp/adapter.ts';
import { RefreshQuotaExceededError } from '../../../src/core/adapter.ts';
import { SourceHttpError } from '../../../src/core/http.ts';
import { FakeHttp, ok, type FakeRoute } from '../../support/fake-http.ts';
import {
  accountsBody,
  auvpBank,
  auvpBill,
  auvpCard,
  auvpHidden,
  auvpInactive,
  auvpInvestment,
  auvpItem,
  auvpOtherCard,
  auvpTx,
  categoriesBody,
  ITEM_A,
  ITEM_B,
  txPage,
} from '../../fixtures/auvp.ts';

const NOW = () => new Date('2026-10-26T15:00:00.000Z');
const KEY = 'test-key-not-real';
const CONFIG = { apiKey: KEY, baseUrl: 'https://auvp.test', labels: { [ITEM_A]: 'Itaú' } };
const SINCE = new Date('2026-09-20T00:00:00.000Z');

interface Setup {
  accounts?: unknown[];
  items?: unknown[];
  health?: unknown;
  /** Pages of transactions by AUVP account id and pass. */
  tx?: Record<string, { normal?: unknown[]; internal?: unknown[] }>;
  bills?: unknown[];
  extra?: FakeRoute[];
}

function build(setup: Setup = {}, labels: Record<string, string> = CONFIG.labels) {
  const routes: FakeRoute[] = [
    ...(setup.extra ?? []),
    { method: 'GET', match: '/accounts/connection-health', respond: () => ok(setup.health ?? []) },
    { method: 'GET', match: '/accounts', respond: () => ok(accountsBody(setup.accounts)) },
    { method: 'GET', match: '/items', respond: () => ok(setup.items ?? [auvpItem(ITEM_A)]) },
    { method: 'GET', match: '/categories', respond: () => ok(categoriesBody) },
    {
      method: 'GET',
      match: /\/transactions\?/,
      respond: (url) => {
        const id = /accountIds=(\d+)/.exec(url)?.[1] ?? '';
        const pass = url.includes('includeInternalTransfers=true') ? 'internal' : 'normal';
        return ok(txPage(setup.tx?.[id]?.[pass] ?? []));
      },
    },
    { method: 'GET', match: /\/bills\/account\/\d+$/, respond: () => ok(setup.bills ?? [auvpBill]) },
  ];
  const http = new FakeHttp(routes);
  const snapshots: Array<{ endpoint: string; httpStatus: number; body: unknown }> = [];
  const reported: string[][] = [];
  const itemLists: Array<Array<{ itemId: string; label: string | null; origin: string; name?: string | null }>> = [];
  const adapter = new AuvpAdapter({ ...CONFIG, labels }, { http, sink: (s) => snapshots.push(s), now: NOW, report: (i) => reported.push(i), reportItems: (items) => itemLists.push(items) });
  return { http, snapshots, reported, itemLists, adapter };
}

test('accounts: a card reports what is used of the limit, a bank account its money, and hidden or inactive ones are skipped', async () => {
  const { adapter } = build({ accounts: [auvpCard, auvpBank, auvpHidden, auvpInactive, auvpInvestment] });
  const { accounts } = await adapter.fetchAccounts();
  assert.deepEqual(accounts.map((a) => [a.externalId, a.kind, a.institution]), [
    ['ext-card-1', 'credit_card', 'Itaú'],
    ['ext-bank-1', 'checking', 'Itaú'],
  ]);
  const [card, bank] = accounts;
  assert.equal(card?.balance, 71066);
  assert.equal(card?.creditLimit, 200000);
  assert.equal(card?.availableLimit, 128934);
  assert.equal(card?.minimumPayment, 486);
  assert.equal(card?.dueDate, '2026-11-15');
  assert.equal(card?.last4, '4321');
  assert.equal(card?.externalItemId, ITEM_A);
  assert.equal(bank?.balance, 152345);
  assert.equal(bank?.last4, null);
  assert.equal(bank?.creditLimit, null);
  assert.ok(adapter.drainWarnings().some((w) => /INVESTMENT/.test(w)), 'an unsupported type is a note, not an error');
});

test('freshness: one entry per institution label, from the item list', async () => {
  const items = [auvpItem(ITEM_A, { last_updated_at: '2026-10-26T10:00:00.000Z', consent_expires_at: '2027-02-01T00:00:00.000Z' }), auvpItem('0c0c0c0c-0000-4000-8000-00000000000c', { last_updated_at: '2026-10-26T12:00:00.000Z', consent_expires_at: '2027-01-10T00:00:00.000Z', next_auto_sync_at: '2026-10-27T01:00:00.000Z' })];
  const twin = { ...auvpCard, id: 511, external_id: 'ext-card-dup', item_id: '0c0c0c0c-0000-4000-8000-00000000000c' };
  const { adapter } = build({ accounts: [auvpCard, auvpBank, twin], items }, { [ITEM_A]: 'Itaú', '0c0c0c0c-0000-4000-8000-00000000000c': 'itau' });
  const { freshness } = await adapter.fetchAccounts();
  assert.deepEqual(freshness, [
    { sourceId: 'auvp', institution: 'Itaú', lastUpdatedAt: '2026-10-26T12:00:00.000Z', observedAt: '2026-10-26T15:00:00.000Z', consentExpiresAt: '2027-01-10T00:00:00.000Z', nextSyncAt: '2026-10-27T01:00:00.000Z' },
  ]);
});

test('fetchFreshness reads the items, and the accounts only to label them the first time or when a new item shows up', async () => {
  const { adapter, http } = build({ accounts: [auvpCard, auvpOtherCard], items: [auvpItem(ITEM_A), auvpItem(ITEM_B, { last_updated_at: null }), auvpItem('0d0d0d0d-0000-4000-8000-00000000000d')] });
  const first = await adapter.fetchFreshness();
  assert.deepEqual(first.map((f) => f.institution), ['Itaú'], 'an item never synced has nothing to report, and one with no account is not listed');
  const accountCalls = () => http.calls.filter((c) => c.method === 'GET' && c.url.endsWith('/accounts')).length;
  assert.equal(accountCalls(), 1);
  await adapter.fetchFreshness();
  assert.equal(accountCalls(), 1, 'nothing new, so the accounts are not read again');
});

test('a connection that shows up after the first read is labelled by reading the accounts once more', async () => {
  const items: unknown[] = [auvpItem(ITEM_A)];
  const { adapter, http } = build({ accounts: [auvpCard, auvpOtherCard], items });
  await adapter.fetchAccounts();
  items.push(auvpItem('0e0e0e0e-0000-4000-8000-00000000000e'));
  await adapter.fetchFreshness();
  assert.equal(http.calls.filter((c) => c.method === 'GET' && c.url.endsWith('/accounts')).length, 2);
});

test('a transaction read is two passes per account, merged, and a hidden account is never asked for', async () => {
  const { adapter, http } = build({
    accounts: [auvpCard, auvpBank, auvpHidden],
    tx: {
      '502': {
        normal: [auvpTx(9001, { amount: -19.9, categoryId: 7 }), auvpTx(9002, { amount: 150, type: 'CREDIT', description: 'Pix recebido', date: '2026-10-21T12:00:00.000Z', categoryId: null })],
        internal: [auvpTx(9003, { amount: -300, is_internal_transfer: true, description: 'Transferencia propria', categoryId: 8, date: '2026-10-22T12:00:00.000Z' }), auvpTx(9001, { amount: -19.9 })],
      },
    },
  });
  const read = await adapter.fetchTransactionRead(SINCE);
  assert.deepEqual(read.readAccountIds.sort(), ['ext-bank-1', 'ext-card-1']);
  assert.deepEqual(read.failed, []);
  const amounts = read.transactions.filter((t) => t.accountExternalId === 'ext-bank-1').map((t) => [t.amount, t.category]);
  assert.deepEqual(amounts, [[-1990, 'Supermercado'], [15000, null], [-30000, 'Transferência mesma titularidade - PIX']], 'signed cents, the internal transfer included, the id seen in both passes counted once');
  assert.equal(http.calls.filter((c) => c.url.includes('accountIds=503')).length, 0);
  const bankCalls = http.calls.filter((c) => c.url.includes('accountIds=502')).map((c) => c.url);
  assert.equal(bankCalls.length, 2);
  assert.ok(bankCalls[0]!.includes('from=2026-09-20') && bankCalls[0]!.includes('sortBy=date'));
  assert.ok(bankCalls[1]!.endsWith('&includeInternalTransfers=true'));
});

test('the id of a transaction survives a re-import that changes the AUVP ids, and identical charges of one day stay apart', async () => {
  const same = { description: 'Cafe Exemplo', amount: -8.5, date: '2026-10-22T14:00:00.000Z' };
  const first = build({ accounts: [auvpBank], tx: { '502': { normal: [auvpTx(10, same), auvpTx(11, same), auvpTx(12, { ...same, amount: -9 })] } } });
  const second = build({ accounts: [auvpBank], tx: { '502': { normal: [auvpTx(7710, { ...same, amount: -9 }), auvpTx(7711, same), auvpTx(7712, same)] } } });
  const a = (await first.adapter.fetchTransactions(SINCE)).map((t) => t.externalId).sort();
  const b = (await second.adapter.fetchTransactions(SINCE)).map((t) => t.externalId).sort();
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, 3, 'two equal coffees are two records');
  assert.ok(a.every((id) => /^auvp_[0-9a-f]{24}$/.test(id)));
});

test('installments come from the credit data, and a future date is pending', async () => {
  const { adapter } = build({
    accounts: [auvpCard],
    tx: {
      '501': {
        normal: [
          auvpTx(20, { accountId: 501, amount: -99.9, description: 'Loja Exemplo', transaction_credit_data: { installments: 5, current_installment: 2 }, date: '2026-10-21T03:00:00.000Z' }),
          auvpTx(21, { accountId: 501, amount: -99.9, description: 'Loja Exemplo', transaction_credit_data: { installments: 5, current_installment: 3 }, date: '2027-01-21T03:00:00.000Z' }),
          auvpTx(22, { accountId: 501, amount: 320, type: 'CREDIT', description: 'Pagamento recebido', date: '2026-10-26T03:00:00.000Z' }),
        ],
      },
    },
  });
  const [past, today, future] = await adapter.fetchTransactions(SINCE);
  assert.deepEqual(past?.installment, { number: 2, total: 5 });
  assert.equal(past?.status, 'posted');
  assert.deepEqual(future?.installment, { number: 3, total: 5 });
  assert.equal(future?.status, 'pending');
  assert.equal(today?.status, 'posted');
  assert.equal(today?.amount, 32000);
  assert.ok(read(future?.occurredAt ?? '') > read('2027-01-01'), 'a far future date is kept, not dropped');
});

function read(iso: string): number {
  return Date.parse(iso);
}

test('a read covers only the days AUVP keeps, so older records are not pruned by it', async () => {
  const { adapter } = build({ accounts: [auvpBank] });
  const recent = await adapter.fetchTransactionRead(new Date('2026-10-10T00:00:00.000Z'));
  assert.equal(recent.coveredFrom, '2026-10-10T00:00:00.000Z');
  const wide = await adapter.fetchTransactionRead(new Date('2026-01-01T00:00:00.000Z'));
  assert.equal(wide.coveredFrom, new Date(NOW().getTime() - HISTORY_DAYS * 86_400_000).toISOString());
  assert.deepEqual(wide.transactions, [], 'an empty answer is a normal read');
  assert.deepEqual(wide.readAccountIds, ['ext-bank-1']);
});

test('pages are followed until the last one', async () => {
  const pages = [txPage([auvpTx(31)], 1, 2), txPage([auvpTx(32, { amount: -5 })], 2, 2)];
  const { adapter } = build({
    accounts: [auvpBank],
    extra: [{ method: 'GET', match: /accountIds=502$/, respond: (url) => ok(pages[Number(/page=(\d+)/.exec(url)?.[1]) - 1]) }],
  });
  const list = await adapter.fetchTransactions(SINCE);
  assert.deepEqual(list.map((t) => t.amount), [-1990, -500]);
});

test('one failing account is reported and the others still come back', async () => {
  const { adapter } = build({ accounts: [auvpCard, auvpBank], extra: [{ method: 'GET', match: /accountIds=501/, respond: () => ({ status: 500, body: { message: 'boom' } }) }] });
  const read = await adapter.fetchTransactionRead(SINCE);
  assert.deepEqual(read.readAccountIds, ['ext-bank-1']);
  assert.equal(read.failed[0]?.accountId, 'ext-card-1');
  assert.match(read.failed[0]?.label ?? '', /^Itaú \/ /);
  assert.ok(read.failed[0]?.error instanceof SourceHttpError);
});

test('bills: the total, the due day, a closing date of null, and open bills left out', async () => {
  const { adapter } = build({ accounts: [auvpCard, auvpBank], bills: [auvpBill, { ...auvpBill, external_id: 'ext-bill-2', status: 'OPEN', due_date: '2026-12-15T03:00:00.000Z' }] });
  assert.deepEqual(await adapter.fetchBills(), [
    { externalId: 'ext-bill-1', accountExternalId: 'ext-card-1', dueDate: '2026-11-15', closingDate: null, total: 226074, minimumPayment: 22607 },
  ]);
});

test('connection health: a partial import and a reconnect become notes for the sync report and the status page', async () => {
  const health = [
    { item_id: ITEM_A, severity: 'high', needsReconnect: true, sync: { stage: 'PARTIAL', issues: [{ code: 'TRANSACTIONS_IMPORT_FAILED', title: 'x', detail: 'y' }] } },
    { item_id: ITEM_B, severity: 'none', needsReconnect: false, sync: { stage: 'DONE', issues: [] } },
  ];
  const { adapter, reported } = build({ accounts: [auvpCard, auvpOtherCard], items: [auvpItem(ITEM_A), auvpItem(ITEM_B)], health });
  await adapter.fetchAccounts();
  const notes = adapter.drainWarnings().filter((w) => !/Fontes > Conexões/.test(w));
  assert.equal(notes.length, 2);
  assert.match(notes[0]!, /^Itaú: .*reconectar/);
  assert.match(notes[1]!, /^Itaú: .*TRANSACTIONS_IMPORT_FAILED/);
  assert.deepEqual(reported.at(-1), notes);
  assert.deepEqual(adapter.drainWarnings(), [], 'draining clears them');
});

test('a healthy connection reports an empty list, and a failing health call is a note, not an error', async () => {
  const healthy = build({ accounts: [auvpCard] });
  await healthy.adapter.fetchAccounts();
  assert.deepEqual(healthy.reported.at(-1), []);

  const broken = build({ accounts: [auvpCard], extra: [{ method: 'GET', match: '/accounts/connection-health', respond: () => ({ status: 500, body: null }) }] });
  const { accounts } = await broken.adapter.fetchAccounts();
  assert.equal(accounts.length, 1);
  assert.ok(broken.adapter.drainWarnings().some((w) => /saúde das conexões/.test(w)));
});

test('an item without a label is read under a guess and the note says to name it on the connections screen', async () => {
  const { adapter } = build({ accounts: [auvpOtherCard], items: [auvpItem(ITEM_B)] }, {});
  const { accounts } = await adapter.fetchAccounts();
  assert.equal(accounts[0]?.institution, 'Nubank', 'from the account name');
  const warnings = adapter.drainWarnings();
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]!.includes(ITEM_B) && /Fontes > Conexões/.test(warnings[0]!));
});

test('the refresh request is accepted with 202', async () => {
  const { adapter, http } = build({ extra: [{ method: 'POST', match: '/items/resync', respond: () => ({ status: 202, body: { accepted: true } }) }] });
  const handle = await adapter.requestRefresh();
  assert.equal(handle.requestedAt, '2026-10-26T15:00:00.000Z');
  assert.equal(http.callsTo('POST', '/items/resync').length, 1);
});

test('a used quota (429) is a typed error that carries when it renews, and any other refusal is an HTTP error', async () => {
  const blocked = build({ extra: [{ method: 'POST', match: '/items/resync', respond: () => ({ status: 429, body: { message: 'quota', nextAvailableAt: '2026-10-27T09:30:00.000Z' } }) }] });
  await assert.rejects(blocked.adapter.requestRefresh(), (e: unknown) => e instanceof RefreshQuotaExceededError && e.nextAvailableAt === '2026-10-27T09:30:00.000Z');

  const noDate = build({ extra: [{ method: 'POST', match: '/items/resync', respond: () => ({ status: 429, body: null }) }] });
  await assert.rejects(noDate.adapter.requestRefresh(), (e: unknown) => e instanceof RefreshQuotaExceededError && e.nextAvailableAt === null);

  const broken = build({ extra: [{ method: 'POST', match: '/items/resync', respond: () => ({ status: 500, body: null }) }] });
  await assert.rejects(broken.adapter.requestRefresh(), (e: unknown) => e instanceof SourceHttpError && e.status === 500);
});

test('the quota is read from GET /items/resync', async () => {
  const { adapter } = build({ extra: [{ method: 'GET', match: '/items/resync', respond: () => ok({ available: false, lastRequestedAt: '2026-10-26T09:30:00.000Z', nextAvailableAt: '2026-10-27T09:30:00.000Z' }) }] });
  assert.deepEqual(await adapter.refreshQuota(), { available: false, lastRequestedAt: '2026-10-26T09:30:00.000Z', nextAvailableAt: '2026-10-27T09:30:00.000Z' });
});

test('the key goes only in the x-api-key header: never in a URL, a snapshot or an error', async () => {
  const { adapter, http, snapshots } = build({ accounts: [auvpCard, auvpBank], tx: { '502': { normal: [auvpTx(40)] } } });
  await adapter.fetchAccounts();
  await adapter.fetchTransactions(SINCE);
  await adapter.fetchBills();
  assert.ok(http.calls.length > 0);
  assert.ok(http.calls.every((c) => c.options?.headers?.['x-api-key'] === KEY && !c.url.includes(KEY) && !JSON.stringify(c.options?.body ?? '').includes(KEY)));
  assert.ok(snapshots.length > 0);
  assert.equal(JSON.stringify(snapshots).includes(KEY), false);

  const failing = build({ extra: [{ method: 'GET', match: '/accounts', respond: () => ({ status: 401, body: { message: 'bad key' } }) }] });
  await assert.rejects(failing.adapter.fetchAccounts(), (e: Error) => e instanceof SourceHttpError && !e.message.includes(KEY));
});

test('the raw answers of the account and transaction reads are saved, and the polling reads are not', async () => {
  const { adapter, snapshots } = build({ accounts: [auvpBank], tx: { '502': { normal: [auvpTx(50)] } } });
  await adapter.fetchFreshness();
  assert.equal(snapshots.length, 0);
  await adapter.fetchAccounts();
  await adapter.fetchTransactions(SINCE);
  const endpoints = snapshots.map((s) => s.endpoint.split('?')[0]);
  assert.ok(endpoints.includes('/accounts') && endpoints.includes('/transactions') && endpoints.includes('/accounts/connection-health'));
});

test('a connection that has only cards is labelled from the bank connection whose connector its icon points to, with no note asking for a name', async () => {
  const bank = { ...auvpBank, item_id: ITEM_A, connector_id: 603, connector_image_url: 'https://cdn.test/icons/203.svg', bank_code: '237' };
  const card = { ...auvpCard, id: 601, external_id: 'ext-card-only', item_id: ITEM_B, connector_id: 775, connector_image_url: 'https://cdn.test/icons/603.svg', bank_code: null, name: 'CARTAO ALFA PLATINUM', external_name: 'OUTROS' };
  const { adapter } = build({ accounts: [bank, card], items: [auvpItem(ITEM_A), auvpItem(ITEM_B)] }, {});
  const { accounts } = await adapter.fetchAccounts();
  assert.deepEqual(accounts.map((a) => [a.kind, a.institution]), [['checking', 'Bradesco'], ['credit_card', 'Bradesco']]);
  // Both are still guesses, so both say to name the connection; the card item says how it was guessed and is not "unknown".
  const notes = adapter.drainWarnings();
  assert.equal(notes.length, 2);
  const cardNote = notes.find((n) => n.includes(ITEM_B))!;
  assert.ok(/outra conexão do mesmo banco/.test(cardNote) && !/nenhum dado/.test(cardNote));
});

test('investments: positions are read from /investments, and a broker connection with no account is named after the bank connection of the same icon', async () => {
  const bank = { ...auvpBank, item_id: ITEM_A, connector_id: 675, connector_image_url: 'https://cdn.test/icons/214.svg', bank_code: '208' };
  const position = (id: string, item: string, over: Record<string, unknown> = {}) => ({
    id, item_id: item, institution: 'x', type: 'EQUITY', subtype: 'STOCK', status: 'ACTIVE', name: 'AAAA3', code: 'AAAA3', issuer: null, currency: 'BRL', balance: 812.35, gross_amount: 812.35, invested: null,
    gain: null, quantity: 30, unit_price: 27.08, value_date: '2026-12-19T03:00:00.000Z', due_date: null, rate: null, rate_type: null, fixed_annual_rate: null, ...over,
  });
  const body = {
    currency: 'BRL',
    by_institution: [
      { item_id: ITEM_A, institution: 'BTGPactual', connector_id: 675, image_url: 'https://cdn.test/icons/214.svg', positions: 1 },
      { item_id: ITEM_B, institution: 'BTGPactual Investimentos', connector_id: 614, image_url: 'https://cdn.test/icons/214.svg', positions: 2 },
    ],
    positions: [
      position('p-old', ITEM_A, { value_date: '2026-12-14T03:00:00.000Z', quantity: 8 }),
      position('p-new', ITEM_B),
      position('p-bond', ITEM_B, { type: 'FIXED_INCOME', subtype: 'TREASURY', name: 'Tesouro Selic 2035', code: 'BRXXXXLF0001', balance: 421.17, invested: 410.02, due_date: '2135-03-01', rate_type: 'SELIC', rate: 0.11 }),
      position('p-usd', ITEM_B, { currency: 'USD' }),
    ],
  };
  const { adapter } = build({ accounts: [bank], items: [auvpItem(ITEM_A), auvpItem(ITEM_B)], extra: [{ method: 'GET', match: '/investments', respond: () => ok(body) }] }, { [ITEM_A]: 'BTG' });
  await adapter.fetchAccounts();
  const { investments, readItemIds, itemIds } = await adapter.fetchInvestments();
  assert.deepEqual(investments.map((p) => [p.externalId, p.institution]), [['p-old', 'BTG'], ['p-new', 'BTG'], ['p-bond', 'BTG']], 'another currency is left out');
  const bond = investments.find((p) => p.externalId === 'p-bond')!;
  assert.deepEqual([bond.balance, bond.amountOriginal, bond.dueDate, bond.rateType, bond.referenceDate, bond.externalItemId], [42117, 41002, '2035-03-01', 'SELIC', '2026-12-19', ITEM_B]);
  assert.deepEqual(investments.find((p) => p.externalId === 'p-old')!.referenceDate, '2026-12-14');
  assert.deepEqual([...readItemIds].sort(), [ITEM_A, ITEM_B].sort());
  assert.deepEqual([...itemIds].sort(), [ITEM_A, ITEM_B].sort());
});

test('investments: a connection that is not on the account list is still read when the accounts were not loaded first', async () => {
  const body = { by_institution: [], positions: [] };
  const { adapter } = build({ extra: [{ method: 'GET', match: '/investments', respond: () => ok(body) }] });
  const result = await adapter.fetchInvestments();
  assert.deepEqual(result.investments, []);
});

test('loans: the contracts of /loans are read, named after the connection, with the first installment worked back from the next one', async () => {
  const bank = { ...auvpBank, item_id: ITEM_A };
  const body = {
    total_outstanding_balance: 3200.4,
    loans: [{
      id: 70001, item_id: ITEM_A, category: 'LOAN', type: 'CREDITO_PESSOAL_SEM_CONSIGNACAO', product_name: 'Credito Pessoal', institution: { name: 'Banco X', image_url: 'https://cdn.test/icons/212.svg' },
      currency_code: 'BRL', contract_amount: 5000, outstanding_balance: 3200.4, cet: 0.38, contract_date: '2026-10-05', due_date: '2027-08-10',
      installments: { total: 10, paid: 3, remaining: 7, past_due: 0 }, next_installment: { due_date: '2027-02-10', amount: 612.5, amount_is_estimate: false },
      total_remaining_amount: 4287.5, total_remaining_is_estimate: false, collected_at: '2026-12-20T14:00:00.000Z',
    }],
  };
  const { adapter } = build({ accounts: [bank], extra: [{ method: 'GET', match: '/loans', respond: () => ok(body) }] });
  await adapter.fetchAccounts();
  const { loans, readItemIds } = await adapter.fetchLoans();
  assert.equal(loans.length, 1);
  const [loan] = loans;
  assert.deepEqual([loan!.externalId, loan!.institution, loan!.outstanding, loan!.contractAmount, loan!.nextInstallment, loan!.totalInstallments, loan!.paidInstallments, loan!.dueInstallments], ['70001', 'Itaú', 320040, 500000, 61250, 10, 3, 7]);
  assert.deepEqual([loan!.firstDue, loan!.contractDate, loan!.cet, loan!.referenceDate], ['2026-11-10', '2026-10-05', 0.38, '2026-12-20']);
  assert.deepEqual(readItemIds, [ITEM_A]);
});

test('transactions carry the operation and who paid and received, with the masked documents AUVP gives', async () => {
  const { adapter } = build({
    accounts: [auvpCard, auvpBank],
    tx: {
      '502': {
        normal: [
          auvpTx(30, { accountId: 502, amount: -50, description: 'Pix enviado', operation_type: 'PIX', payment_data: { payment_method: 'PIX', payer: { name: null, document: '***.111.222-**', document_type: 'CPF' }, receiver: { name: 'Fulano', document: '***.333.444-**', document_type: 'CPF' } } }),
          auvpTx(31, { accountId: 502, amount: -12, description: 'Loja Exemplo', operation_type: 'PAGAMENTO', payment_data: null, date: '2026-10-21T03:00:00.000Z' }),
          auvpTx(32, { accountId: 502, amount: -5, description: 'Sem dados', date: '2026-10-22T03:00:00.000Z' }),
        ],
      },
    },
  });
  await adapter.fetchAccounts();
  const [pix, shop, bare] = await adapter.fetchTransactions(SINCE);
  assert.equal(pix?.parties?.operation, 'PIX');
  assert.deepEqual([pix?.parties?.payer?.last4, pix?.parties?.payer?.kind, pix?.parties?.payer?.hash?.startsWith('m_')], [null, 'person', true]);
  assert.equal(pix?.parties?.receiver?.name, 'Fulano');
  assert.deepEqual([shop?.parties?.operation, shop?.parties?.payer, shop?.parties?.receiver], ['PAGAMENTO', null, null]);
  assert.equal(bare?.parties, undefined, 'a transaction AUVP says nothing about stays as it was');
});

test('investments: a connection that only has investments is reported with the name AUVP gives it and the label it resolved to', async () => {
  const body = {
    by_institution: [{ item_id: ITEM_B, institution: 'Corretora Teste', connector_id: 614, image_url: 'https://cdn.test/icons/9999.svg', positions: 1 }],
    positions: [{ id: 'p-1', item_id: ITEM_B, institution: 'Corretora Teste', type: 'EQUITY', subtype: 'STOCK', status: 'ACTIVE', name: 'AAAA3', code: 'AAAA3', currency: 'BRL', balance: 100, invested: null, quantity: 2, value_date: '2026-12-19T03:00:00.000Z' }],
  };
  const bank = { ...auvpBank, item_id: ITEM_A };
  const { adapter, itemLists } = build({ accounts: [bank], items: [auvpItem(ITEM_A)], extra: [{ method: 'GET', match: '/investments', respond: () => ok(body) }] }, { [ITEM_A]: 'Banco Teste' });
  await adapter.fetchAccounts();
  assert.equal(itemLists.at(-1)!.some((i) => i.itemId === ITEM_B), false, 'before the investments are read the item is unknown');
  await adapter.fetchInvestments();
  const last = itemLists.at(-1)!.find((i) => i.itemId === ITEM_B);
  assert.deepEqual([last?.name, last?.label !== null], ['Corretora Teste', true]);
});
