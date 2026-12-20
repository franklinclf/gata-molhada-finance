import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createLoan, loansView } from '../../src/api/loans.ts';
import { netWorth } from '../../src/api/networth.ts';
import { dataHealth } from '../../src/api/views.ts';
import { runReconciliation } from '../../src/reconcile/run.ts';
import type { SourceLoan } from '../../src/core/types.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-10-28T15:00:00Z');
const T = NOW.toISOString();
const LOAN = { name: 'Reforma', principal: 300000, total: 325000, installments: 6, firstDue: '2026-10-10', takenOn: '2026-09-05' };

const contract = (extra: Partial<SourceLoan> = {}): SourceLoan => ({
  externalId: 'c1', externalItemId: 'i1', institution: 'Banco Azul', productName: 'Crédito pessoal', kind: 'LOAN', type: 'CREDITO_PESSOAL_SEM_CONSIGNACAO',
  contractAmount: 300000, totalInstallments: 6, paidInstallments: 2, dueInstallments: 4, pastDueInstallments: 0, outstanding: 210000, remainingTotal: 216668,
  nextInstallment: 54167, firstDue: '2026-10-11', dueDate: null, contractDate: '2026-09-05', cet: 0.5, amortization: 'PRICE', referenceDate: '2026-10-27', ...extra,
});

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.upsertSourceAccounts('pluggy', [
    { externalId: 'a1', externalItemId: 'i1', institution: 'Banco Azul', kind: 'checking', name: 'Conta', last4: null, balance: 500000, creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null },
  ], T);
  runReconciliation(store, { now: () => NOW });
  return { store, accountId: store.listCanonicalAccounts()[0]!.id };
}

test('contracts are replaced per item read, and dropped when the item leaves the source', () => {
  const { store } = seeded();
  store.replaceSourceLoans('pluggy', ['i1'], [contract(), contract({ externalId: 'c2' })], '2026-10-27T10:00:00Z');
  assert.equal(store.listSourceLoans().length, 2);
  // An item that was not read keeps its contracts.
  store.replaceSourceLoans('pluggy', [], [], '2026-10-28T10:00:00Z');
  assert.equal(store.listSourceLoans().length, 2);
  // A read item loses the contract it no longer lists, and the others are updated.
  store.replaceSourceLoans('pluggy', ['i1'], [contract({ outstanding: 150000 })], '2026-10-28T11:00:00Z');
  assert.deepEqual(store.listSourceLoans().map((c) => [c.externalId, c.outstanding, c.firstSeenAt]), [['c1', 150000, '2026-10-27T10:00:00Z']]);
  assert.equal(store.pruneSourceLoansExcept('pluggy', ['other']), 1);
  assert.equal(store.listSourceLoans().length, 0);
});

test('a registered loan takes the bank settle value, the paid installments and the next amount from its contract', () => {
  const { store, accountId } = seeded();
  createLoan(store, { ...LOAN, accountId }, NOW);
  store.replaceSourceLoans('pluggy', ['i1'], [contract({ nextInstallment: 54000 })], T);
  const view = loansView(store, NOW);
  const [item] = view.items;
  assert.equal(item!.bank?.outstanding, 210000);
  assert.equal(item!.debt, 210000);
  assert.equal(item!.paidCount, 2, 'no debit was matched, so the bank count marks the earliest two');
  assert.deepEqual(item!.schedule.slice(0, 3).map((s) => s.status), ['paid', 'paid', 'future']);
  assert.equal(item!.next?.amount, 54000);
  assert.deepEqual(view.detected, [], 'a linked contract is not offered again');
  const worth = netWorth(store, NOW).items.find((i) => i.name === 'Empréstimo Reforma (saldo devedor)')!;
  assert.deepEqual([worth.value, worth.liability], [210000, true]);
});

test('a contract with another number of installments or first due day does not link, and is offered for registration', () => {
  const { store, accountId } = seeded();
  createLoan(store, { ...LOAN, accountId }, NOW);
  store.replaceSourceLoans('pluggy', ['i1'], [contract({ totalInstallments: 12 }), contract({ externalId: 'c2', firstDue: '2026-10-20' })], T);
  const view = loansView(store, NOW);
  assert.equal(view.items[0]!.bank, null);
  assert.equal(view.items[0]!.debt, view.items[0]!.remaining);
  assert.equal(view.detected.length, 2);
  const [first] = view.detected;
  assert.equal(first!.suggested.accountId, accountId, 'the institution checking account is suggested');
  assert.deepEqual([first!.suggested.principal, first!.suggested.installments, first!.suggested.firstDue, first!.suggested.takenOn], [300000, 12, '2026-10-11', '2026-09-05']);
  assert.ok(first!.suggested.total >= first!.suggested.principal);
});

test('a settled contract, or one without installments to count, is not offered', () => {
  const { store } = seeded();
  store.replaceSourceLoans('pluggy', ['i1'], [contract({ outstanding: 0 }), contract({ externalId: 'c2', totalInstallments: null })], T);
  assert.deepEqual(loansView(store, NOW).detected, []);
});

test('an overdraft in use raises a health issue and is never a loan to register', () => {
  const { store } = seeded();
  store.replaceSourceLoans('pluggy', ['i1'], [contract({ externalId: 'od', type: 'CHEQUE_ESPECIAL', kind: 'UNARRANGED_ACCOUNT_OVERDRAFT', totalInstallments: null, outstanding: 12000 })], T);
  const view = loansView(store, NOW);
  assert.deepEqual(view.detected, []);
  assert.deepEqual(view.overdrafts, [{ institution: 'Banco Azul', productName: 'Crédito pessoal', outstanding: 12000 }]);
  const issue = dataHealth(store, NOW).find((i) => i.id === 'overdraft-Banco Azul');
  assert.match(issue!.message, /cheque especial de Banco Azul/);
  store.replaceSourceLoans('pluggy', ['i1'], [contract({ externalId: 'od', type: 'CHEQUE_ESPECIAL', totalInstallments: null, outstanding: 0 })], '2026-10-29T10:00:00Z');
  assert.equal(dataHealth(store, NOW).some((i) => i.id.startsWith('overdraft-')), false, 'nothing owed, no alert');
});

test('the same contract reported by two sources is one: detected once, linked to the registered loan, and counted once in the net worth', () => {
  const { store, accountId } = seeded();
  store.registerSource({ id: 'auvp', kind: 'test', capabilities: {} }, T);
  store.replaceSourceLoans('pluggy', ['i1'], [contract({ outstanding: 215000, referenceDate: '2026-10-26' })], T);
  // AUVP is fresher and does not say the first due day: the registered loan still links, through what the other source knows.
  store.replaceSourceLoans('auvp', ['i9'], [contract({ externalId: '70001', externalItemId: 'i9', outstanding: 210000, firstDue: null, amortization: null, referenceDate: '2026-10-27' })], T);
  assert.equal(createLoan(store, { ...LOAN, accountId }, NOW).ok, true);
  const view = loansView(store, NOW);
  assert.equal(view.detected.length, 0, 'the one contract is the registered loan, not a second detection');
  assert.equal(view.items[0]!.bank?.outstanding, 210000, 'the fresher figure');
  const net = netWorth(store, NOW);
  assert.equal(net.items.filter((i) => i.liability && /Crédito pessoal|Reforma/.test(i.name)).length <= 1, true);
});
