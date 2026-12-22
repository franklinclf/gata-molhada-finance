import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { normalizeAccount, normalizeTransactions } from '../../src/adapters/auvp/normalize.ts';
import { DEFAULT_SOURCE_PRIORITY, runReconciliation, sourcePriority } from '../../src/reconcile/run.ts';
import { reconcileAccounts } from '../../src/reconcile/accounts.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { auvpBank, auvpCard, auvpTx } from '../fixtures/auvp.ts';
import { account, card, fresh, tx, view } from '../support/builders.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-10-26T16:00:00.000Z');
const AT = NOW.toISOString();

test('AUVP ranks after Pluggy and before the PDF statements, whatever order the sources were registered in', () => {
  assert.deepEqual([...DEFAULT_SOURCE_PRIORITY], ['pierre', 'pluggy', 'auvp', 'pdf']);
  const store = openSqliteStore(':memory:', MIGRATIONS);
  for (const id of ['auvp', 'pdf', 'pluggy']) store.registerSource({ id, kind: 'aggregator', capabilities: {} }, AT);
  assert.deepEqual(sourcePriority(store), ['pluggy', 'auvp', 'pdf']);
});

const purchases = [
  { id: 1, amount: -45.9, description: 'Loja Exemplo', date: '2026-10-12T15:00:00.000Z' },
  { id: 2, amount: -120.5, description: 'Restaurante Teste', date: '2026-10-14T15:00:00.000Z' },
  { id: 3, amount: -33.1, description: 'Farmacia Modelo', date: '2026-10-16T15:00:00.000Z' },
];

test('a Pluggy card and its AUVP copy, labelled with different case and accents, become one account with one set of transactions', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  for (const id of ['pluggy', 'auvp']) store.registerSource({ id, kind: 'aggregator', capabilities: {} }, AT);

  store.upsertSourceAccounts('pluggy', [card({ externalId: 'ext-card-1', institution: 'Itaú', name: 'Cartao Exemplo Gold', last4: '4321', balance: 71066 })], AT);
  store.upsertSourceTransactions('pluggy', purchases.map((p) => tx({ externalId: `pl-${p.id}`, accountExternalId: 'ext-card-1', occurredAt: p.date, amount: Math.round(p.amount * 100), description: p.description, descriptionRaw: p.description.toUpperCase(), status: 'posted' })), AT);

  const auvpAccount = normalizeAccount(auvpCard, 'ITAU');
  store.upsertSourceAccounts('auvp', [{ ...auvpAccount, externalId: 'ext-card-1' }], AT);
  // Same charges, plus one that only AUVP has (Pluggy lags behind).
  const raws = [...purchases, { id: 4, amount: -12.9, description: 'Padaria Exemplo', date: '2026-10-25T15:00:00.000Z' }].map((p) => auvpTx(p.id + 5000, { ...p, accountId: 501 }));
  store.upsertSourceTransactions('auvp', normalizeTransactions(raws, 'ext-card-1', new Map(), '2026-10-26'), AT);
  store.upsertFreshness({ sourceId: 'pluggy', institution: 'Itaú', lastUpdatedAt: '2026-10-25T20:00:00.000Z', observedAt: AT });
  store.upsertFreshness({ sourceId: 'auvp', institution: 'ITAU', lastUpdatedAt: '2026-10-26T14:00:00.000Z', observedAt: AT });

  const { accounts, transactions } = runReconciliation(store, { now: () => NOW });
  assert.equal(accounts.accounts.length, 1, 'one canonical card');
  const [canonical] = accounts.accounts;
  assert.deepEqual(canonical?.refs.map((r) => r.sourceId).sort(), ['auvp', 'pluggy']);
  assert.equal(canonical?.institution, 'Itaú', 'the higher-ranked source names it');
  assert.equal(canonical?.balanceSourceId, 'auvp', 'the fresher read gives the balance');
  assert.equal(canonical?.last4, '4321');

  const onCard = store.listCanonicalTransactions({ includeExcluded: true }).filter((t) => t.accountId === canonical?.id);
  assert.equal(onCard.length, 4, 'three shared charges counted once each, plus the one only AUVP has');
  assert.equal(onCard.filter((t) => t.sourceIds.length === 2).length, 3);
  assert.equal(transactions.findings.length, 0);
});

test('two sources name one card differently but share the bank and the last four digits: they are the same card even with no shared transaction', () => {
  const pluggy = view('pluggy', 1, { accounts: [card({ externalId: 'p1', institution: 'Itaú', name: 'Cartao Exemplo', last4: '4321' })], freshness: [fresh('pluggy', 'Itaú', '2026-10-25T20:00:00.000Z')] });
  const auvp = view('auvp', 2, { accounts: [card({ externalId: 'a1', institution: 'ITAU', name: 'gold', last4: '4321' })], freshness: [fresh('auvp', 'ITAU', '2026-10-26T10:00:00.000Z')] });
  assert.equal(reconcileAccounts([pluggy, auvp]).accounts.length, 1);

  const other = view('auvp', 2, { accounts: [card({ externalId: 'a1', institution: 'ITAU', name: 'gold', last4: '9999' })] });
  assert.equal(reconcileAccounts([pluggy, other]).accounts.length, 2, 'other digits, other card');

  const elsewhere = view('auvp', 2, { accounts: [card({ externalId: 'a1', institution: 'Nubank', name: 'gold', last4: '4321' })] });
  assert.equal(reconcileAccounts([pluggy, elsewhere]).accounts.length, 2, 'the same digits at another bank are another card');
});

test('two cards of one bank with the same last digits are not guessed into one', () => {
  const pluggy = view('pluggy', 1, { accounts: [card({ externalId: 'p1', institution: 'Itaú', name: 'Um', last4: '4321' }), card({ externalId: 'p2', institution: 'Itaú', name: 'Dois', last4: '4321' })] });
  const auvp = view('auvp', 2, { accounts: [card({ externalId: 'a1', institution: 'itau', name: 'gold', last4: '4321' })] });
  assert.equal(reconcileAccounts([pluggy, auvp]).accounts.length, 3);
});

test('a checking account matches by shared transactions when the label differs only by case', () => {
  const day = (n: number) => `2026-10-${10 + n}T12:00:00.000Z`;
  const list = (prefix: string, accountId: string) => [0, 1, 2].map((i) => tx({ externalId: `${prefix}${i}`, accountExternalId: accountId, occurredAt: day(i), amount: -(1000 + i * 111), description: `Compra ${i}`, descriptionRaw: null }));
  const pluggy = view('pluggy', 1, { accounts: [account({ externalId: 'p1', institution: 'Itaú', name: 'Conta Corrente' })], transactions: list('p', 'p1') });
  const auvp = view('auvp', 2, { accounts: [{ ...normalizeAccount(auvpBank, 'ITAÚ'), externalId: 'a1' }], transactions: list('a', 'a1') });
  assert.equal(reconcileAccounts([pluggy, auvp]).accounts.length, 1);
});

test('an AUVP bank account that holds money outside the balance reports it, and the account keeps it only from the source that gave the balance', () => {
  const held = { ...auvpBank, balance: '31.09', banking_account_data: { closing_balance: '5031.09', automatically_invested_balance: '5031.12' } };
  assert.equal(normalizeAccount(held, 'Bank').investedBalance, 500000);
  // Everything in the balance, or no bank data: nothing outside it.
  assert.equal(normalizeAccount(auvpBank, 'Bank').investedBalance, null);
  assert.equal(normalizeAccount({ ...held, banking_account_data: null }, 'Bank').investedBalance, null);
  assert.equal(normalizeAccount(auvpCard, 'Bank').investedBalance, null);
});

test('an AUVP bank account keeps its number as digits for matching with the other source', () => {
  assert.equal(normalizeAccount({ ...auvpBank, number: '00012345-6' }, 'Bank A').accountNumber, '000123456');
  assert.equal(normalizeAccount({ ...auvpCard, number: '4321' }, 'Bank A').accountNumber, null);
});
