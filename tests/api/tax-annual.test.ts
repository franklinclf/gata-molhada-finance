import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { annualDraft } from '../../src/api/tax-annual.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const T = '2027-02-01T15:00:00Z';
const NOW = new Date(T);

const account = (id: string, balance: number): CanonicalAccount => ({
  id, institution: `Banco ${id}`, kind: 'checking', name: id, last4: null, balance, balanceSourceId: 'pluggy', balanceAsOf: T, creditLimit: null,
  availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [],
});
const tx = (id: string, day: string, amount: number, description: string, category: string | null = null): CanonicalTransaction => ({
  id, accountId: 'conta', occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category, state: 'confirmed', sourceIds: ['pluggy'], excluded: false,
});
const position = (balance: number) => ({ externalId: 'a', externalItemId: 'item', institution: 'Corretora Teste', type: 'EQUITY', subtype: 'STOCK', name: 'Ação ABCD3', code: 'ABCD3', balance, amountOriginal: 40000, quantity: 10, purchaseDate: null, dueDate: null, referenceDate: null, status: 'ACTIVE', rateType: null, rate: null });

function seeded() {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account('conta', 100000), account('vazia', 14000)], [], T);
  const list = [
    tx('d1', '2026-03-04', 1500, 'Entrada COR DIVIDENDOS ABCD3'),
    tx('d2', '2026-09-04', 500, 'Entrada COR DIVIDENDOS ABCD3'),
    tx('j1', '2026-04-10', 825, 'Entrada COR JSCP ABCD3'),
    tx('y1', '2026-05-05', 123, 'Rendimentos REND PAGO APLIC AUT MAIS'),
    tx('next', '2027-01-04', 9999, 'Entrada COR DIVIDENDOS ABCD3'),
    tx('s1', '2026-06-01', -20000, 'Clinica Exemplo', 'Saúde'),
    tx('e1', '2026-07-01', -30000, 'Escola Exemplo', 'Educação'),
    tx('p1', '2026-08-01', -40000, 'Aporte PGBL Exemplo'),
    tx('f1', '2026-08-02', -5000, 'Farmacia Exemplo', 'Farmácia'),
  ];
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  for (const [day, balance] of [['2025-12-31', 30000], ['2026-12-31', 45000]] as const) {
    store.replaceSourceInvestments('pluggy', ['item'], [position(balance)], T);
    store.savePositionSnapshot(day);
  }
  store.replaceSourceInvestments('pluggy', ['item'], [position(60000)], T);
  store.saveLoan({ name: 'Empréstimo Teste', accountId: 'conta', principal: 900000, total: 1200000, installments: 12, firstDue: '2026-11-10', takenOn: '2026-10-10', interestManualId: null }, T);
  return store;
}

test('the draft adds up the income of the year, the assets on 31/12, the debts and the candidate deductions', () => {
  const draft = annualDraft(seeded(), 2026, NOW);
  assert.deepEqual(draft.income.map((r) => [r.group, r.code, r.payer, r.amount, r.gross]), [
    ['exclusivo', '10', 'ABCD3', 825, 1000],
    ['exclusivo', '06', 'Banco conta', 123, null],
    ['isento', '09', 'ABCD3', 2000, null],
  ]);
  // A share is declared at cost; its market value on the day goes beside it.
  assert.equal(draft.assets[0]!.market, 45000);
  assert.deepEqual(draft.assets.map((a) => [a.name, a.value, a.cost, a.previous, a.missing]), [
    ['Ação ABCD3', 40000, 40000, 40000, null],
    // Today's balance without the credit of January.
    ['conta', 90001, null, null, 'saldo em 31/12 pelo informe (o valor é estimado pelo extrato)'],
  ]);
  assert.deepEqual(draft.debts.map((d) => [d.name, d.balance]), [['Empréstimo Teste', 1200000]]);
  assert.deepEqual(draft.deductions.map((d) => [d.kind, d.total, d.items.length]), [['previdencia', 40000, 1], ['saude', 20000, 1], ['educacao', 30000, 1]]);
  assert.deepEqual(draft.mustFile.map((m) => [m.value, m.over]), [[2948, false], [130001, false]]);
  assert.ok(draft.pending.includes('Informe de rendimentos de 2026: Corretora Teste.'));
});

test('while the year runs the market value is the latest reading and the draft says it is partial', () => {
  const draft = annualDraft(seeded(), 2026, new Date('2026-12-20T15:00:00Z'));
  assert.deepEqual([draft.assets[0]!.value, draft.assets[0]!.market], [40000, 60000]);
  // There is no informe of 31/12 to ask for yet.
  assert.equal(draft.assets[0]!.missing, null);
  assert.match(draft.pending[0]!, /ainda não acabou/);
});
