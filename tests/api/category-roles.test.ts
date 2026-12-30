import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { decideProposal, listProposals, proposeCategories } from '../../src/ai/category-proposals.ts';
import { runCategorizerNow, loadAiConfig } from '../../src/ai/job.ts';
import type { AiClient } from '../../src/ai/openrouter.ts';
import { listCategories, removeCategory, renameCategory, setTransactionCategory } from '../../src/api/mutations.ts';
import { effectiveTransactions } from '../../src/api/scope.ts';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = join(import.meta.dirname, '../../migrations');
const NOW = new Date('2026-10-25T12:00:00Z');
const account: CanonicalAccount = {
  id: 'a1', institution: 'Bank', kind: 'checking', name: 'Conta', last4: null, balance: 0, balanceSourceId: 'pierre', balanceAsOf: NOW.toISOString(),
  creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [],
};
const tx = (id: string, description: string, amount = -1000, category: string | null = null): CanonicalTransaction => ({
  id, accountId: 'a1', occurredAt: '2026-10-20T15:00:00Z', amount, description, descriptionRaw: null, status: 'posted', installment: null, category, state: 'confirmed', sourceIds: ['pierre'], excluded: false,
});

function seeded(list: CanonicalTransaction[]) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.replaceCanonicalAccounts([account], [], NOW.toISOString());
  store.registerSource({ id: 'pierre', kind: 'test', capabilities: {} }, NOW.toISOString());
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pierre', externalId: `ext-${t.id}`, transactionId: t.id, matchPass: 0 })), NOW.toISOString());
  return store;
}
const find = (store: ReturnType<typeof seeded>, id: string) => effectiveTransactions(store).find((t) => t.id === id)!;

test('the loan payment category merges into another one, and what was a loan payment stays one', () => {
  const store = seeded([tx('chosen', 'PARCELA EXEMPLO'), tx('interest', 'JUROS EXEMPLO')]);
  setTransactionCategory(store, 'chosen', 'Pagamento de empréstimo', false, NOW);
  setTransactionCategory(store, 'interest', 'Empréstimos e financiamentos', false, NOW);
  assert.deepEqual(renameCategory(store, 'Pagamento de empréstimo', 'Empréstimos e financiamentos', NOW), { ok: true });
  assert.deepEqual([find(store, 'chosen').category, find(store, 'chosen').role], ['Empréstimos e financiamentos', 'loan_payment']);
  assert.equal(find(store, 'interest').role, null, 'the category merged into keeps its own behavior');
});

test('the role follows a renamed category, for old and new choices and for what the source says', () => {
  const store = seeded([tx('text', 'PAGAMENTO DE FATURA'), tx('old', 'LOJA A'), tx('new', 'LOJA B'), tx('merged', 'LOJA C')]);
  setTransactionCategory(store, 'old', 'Pagamento de fatura', false, NOW);
  assert.deepEqual(renameCategory(store, 'Pagamento de fatura', 'Faturas', NOW), { ok: true });
  setTransactionCategory(store, 'new', 'Faturas', false, NOW);
  setTransactionCategory(store, 'merged', 'Avulsas', false, NOW);
  assert.deepEqual(renameCategory(store, 'Avulsas', 'Faturas', NOW), { ok: true });
  for (const id of ['text', 'old', 'new', 'merged']) assert.deepEqual([find(store, id).category, find(store, id).role], ['Faturas', 'card_payment'], id);
  assert.ok(!listCategories(store).some((c) => c.name === 'Pagamento de fatura' || c.fromSource));
  assert.deepEqual(removeCategory(store, 'Faturas', '', NOW), { ok: true });
  assert.deepEqual([find(store, 'text').category, find(store, 'text').role], [null, 'card_payment'], 'what the transaction is does not depend on the category');
});

const config = { ...loadAiConfig({}), enabled: true };
function fake(proposals: unknown): { client: AiClient; asked: string[] } {
  const asked: string[] = [];
  return { asked, client: async (o) => (asked.push(o.user), { content: JSON.stringify({ proposals }), promptTokens: 1, completionTokens: 1, costUsd: 0.001, latencyMs: 1 }) };
}
const misfits = () => seeded([tx('a', 'AULA DE CERAMICA', -5000), tx('b', 'ATELIE DE BARRO', -3000), tx('c', 'PIX|Pessoa Inventada', -900)]);

test('a proposed category is created only when accepted, and a rejected one is not proposed again', async () => {
  const store = misfits();
  const { client, asked } = fake([{ name: 'Artesanato', items: [0, 1] }, { name: 'Outros', items: [0, 1] }, { name: 'Sozinha', items: [0] }]);
  const reply = await runCategorizerNow(store, config, () => NOW, { kind: 'categories' }, client);
  assert.equal(reply.suggested, 1);
  assert.ok(!asked[0]!.includes('Pessoa'));
  assert.deepEqual(listProposals(store).map((p) => [p.name, p.count, p.examples.length]), [['Artesanato', 2, 2]]);
  assert.ok(!store.listCustomCategories().includes('Artesanato'));
  assert.deepEqual(decideProposal(store, 'Artesanato', true, NOW), { ok: true });
  assert.equal(find(store, 'a').category, 'Artesanato');

  const other = misfits();
  await proposeCategories(other, { client, models: ['m'], now: () => NOW, monthlyBudgetUsd: 1 });
  assert.deepEqual(decideProposal(other, 'Artesanato', false, NOW), { ok: true });
  await proposeCategories(other, { client, models: ['m'], now: () => NOW, monthlyBudgetUsd: 1, force: true });
  assert.deepEqual(listProposals(other), []);
  assert.equal(find(other, 'a').category, null);
});

test('proposals respect the AI switch and the monthly budget', async () => {
  const store = misfits();
  const { client, asked } = fake([]);
  await assert.rejects(runCategorizerNow(store, { ...config, enabled: false }, () => NOW, { kind: 'categories' }, client), RangeError);
  const reply = await runCategorizerNow(store, { ...config, monthlyBudgetUsd: 0 }, () => NOW, { kind: 'categories' }, client);
  assert.equal(reply.stoppedBy, 'budget');
  assert.equal(asked.length, 0);
});
