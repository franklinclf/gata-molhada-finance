import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { normalizeTransaction as pluggyNormalize } from '../../src/adapters/pluggy/normalize.ts';
import { createRule, previewRule } from '../../src/api/rules.ts';
import { effectiveTransactions } from '../../src/api/scope.ts';
import { partyFrom } from '../../src/core/parties.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { backfillParties } from '../../src/sync/backfill-parties.ts';
import type { SourceTransaction } from '../../src/core/types.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-10-27T15:00:00Z');
const OWNER = '111.222.333-44';
const FRIEND = '555.666.777-88';

const pluggyRaw = (id: string, amount: number, payer: string, receiver: string, extra: Record<string, unknown> = {}) => ({
  id, accountId: 'acc', description: 'Pix', descriptionRaw: 'Pix', category: 'Transfers',
  amount, date: '2026-10-20T12:00:00Z', status: 'POSTED', operationType: 'PIX',
  paymentData: { payer: { documentNumber: { type: 'CPF', value: payer } }, receiver: { documentNumber: { type: 'CPF', value: receiver } } },
  ...extra,
});
const pierre = (raw: Record<string, unknown>, kind: 'checking' | 'credit_card' = 'checking') => pluggyNormalize(raw, kind);

test('the documents are hashed and only the last four digits stay readable', () => {
  const party = partyFrom('Maria', OWNER)!;
  assert.equal(party.last4, '3344');
  assert.ok(party.hash && !party.hash.includes('3344') && party.hash.length === 24);
  assert.equal(partyFrom(null, '123'), null);
  assert.equal(partyFrom('Only a name', null)?.hash, null);
});

test('both adapters read who paid, who received, the operation and the merchant code', () => {
  const a = pierre(pluggyRaw('p1', -10, OWNER, FRIEND));
  assert.equal(a.parties?.operation, 'PIX');
  assert.equal(a.parties?.receiver?.last4, '7788');
  assert.equal(a.parties?.payer?.hash, partyFrom(null, OWNER)?.hash);
  const card = pierre({ id: 'x', accountId: 'acc', description: 'Shop', amount: 10, date: '2026-10-20T12:00:00Z', status: 'POSTED', creditCardMetadata: { payeeMCC: 5912 } }, 'credit_card');
  assert.equal(card.parties?.mcc, '5912');
  assert.equal(pierre({ ...pluggyRaw('p2', -1, OWNER, FRIEND), paymentData: undefined, operationType: undefined }).parties, undefined);
});

function seeded(extra: Array<Record<string, unknown>> = []) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'aggregator', capabilities: {} }, NOW.toISOString());
  const acct = { id: 'chk', institution: 'Bank', kind: 'checking' as const, name: 'Conta', last4: null, balance: 0, balanceSourceId: 'pluggy', balanceAsOf: NOW.toISOString(), creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [] };
  store.replaceCanonicalAccounts([acct], [], NOW.toISOString());
  const raws = [
    // Three outflows make the owner's document known; one goes to the owner's other account, with no name in the text.
    pluggyRaw('o1', -50, OWNER, FRIEND, { description: 'Transferência enviada|Maria Souza' }),
    pluggyRaw('o2', -60, OWNER, FRIEND, { description: 'Transferência enviada pelo Pix|MARIA SOUZA' }),
    pluggyRaw('o3', -70, OWNER, FRIEND, { description: 'PIX ENVIADO' }),
    pluggyRaw('own', -80, OWNER, OWNER, { description: 'PIX ENVIADO' }),
    pluggyRaw('in1', 90, FRIEND, OWNER), pluggyRaw('in2', 91, FRIEND, OWNER), pluggyRaw('in3', 92, FRIEND, OWNER),
    ...extra,
  ];
  const txns = raws.map((r) => pierre(r));
  store.upsertSourceTransactions('pluggy', txns as SourceTransaction[], NOW.toISOString());
  store.replaceCanonicalTransactions(
    txns.map((t) => ({ id: t.externalId, accountId: 'chk', occurredAt: t.occurredAt, amount: t.amount, description: t.description, descriptionRaw: null, status: 'posted' as const, installment: null, category: t.category, state: 'confirmed' as const, sourceIds: ['pluggy'], excluded: false })),
    txns.map((t) => ({ sourceId: 'pluggy', externalId: t.externalId, transactionId: t.externalId, matchPass: 0 })),
    NOW.toISOString(),
  );
  return store;
}

test('a Pix to the owner\'s own document is a move between own accounts, whatever the text says', () => {
  const byId = new Map(effectiveTransactions(seeded()).map((t) => [t.id, t]));
  assert.equal(byId.get('own')?.role, 'own_transfer');
  assert.equal(byId.get('own')?.counterparty?.isOwner, true);
  assert.equal(byId.get('o3')?.role, null);
});

test('money from the owner\'s own document is a move between own accounts when the source calls the operation "OUTROS", but a yield stays income', () => {
  const byId = new Map(effectiveTransactions(seeded([
    pluggyRaw('outros', 23700, OWNER, OWNER, { description: 'Transferência Recebida', operationType: 'OUTROS' }),
    pluggyRaw('yield', 187, OWNER, OWNER, { description: 'Lucro', operationType: 'RENDIMENTO_APLIC_FINANCEIRA' }),
  ])).map((t) => [t.id, t]));
  assert.equal(byId.get('outros')?.role, 'own_transfer');
  assert.equal(byId.get('yield')?.role, null);
});

test('a piggy bank redemption is not read as money put in, even though the source lists it as a credit', async () => {
  const { cashFlow } = await import('../../src/api/views.ts');
  const piggy = (id: string, amount: number, operationType: string) => pluggyRaw(id, amount, OWNER, OWNER, { description: 'Fintech_Payment_optimization_piggybank', operationType, date: '2026-10-21T12:00:00Z' });
  const store = seeded([piggy('in', 2500, 'APLICACAO_FINANCEIRA'), piggy('out', 5000, 'RESGATE_APLIC_FINANCEIRA')]);
  const byId = new Map(effectiveTransactions(store).map((t) => [t.id, t]));
  assert.deepEqual([byId.get('in')?.role, byId.get('in')?.title], ['investment', 'Aporte no cofrinho']);
  assert.deepEqual([byId.get('out')?.role, byId.get('out')?.title], ['investment', 'Resgate do cofrinho']);
  const flow = cashFlow(store, { from: '2026-10-21', to: '2026-10-21' } as never, NOW);
  assert.deepEqual([flow.applied, flow.redeemed], [250000, 500000]);
});

test('a person is named by the document: a Pix with no name in its text gets the name used elsewhere', () => {
  const byId = new Map(effectiveTransactions(seeded()).map((t) => [t.id, t]));
  assert.equal(byId.get('o3')?.counterparty?.name?.toLowerCase(), 'maria souza');
  assert.equal(byId.get('o3')?.counterparty?.last4, '7788');
  assert.equal(byId.get('in1')?.counterparty?.isOwner, false);
});

test('a rule on the counterparty name catches every Pix to that person, also the one with no name in its text', () => {
  const store = seeded();
  const to = (direction: string) => ({ match: 'all', items: [{ field: 'counterparty', operator: 'equals', value: 'maria souza' }, { field: 'direction', operator: 'equals', value: direction }] });
  const preview = previewRule(store, { conditions: to('out'), actions: { category: 'Mesada' } });
  assert.ok(preview.ok);
  assert.equal(preview.ok && preview.value.matched, 3, 'o1 and o2 carry the name, o3 gets it from the document');
  assert.deepEqual(preview.ok && preview.value.sample.map((s) => s.id).sort(), ['o1', 'o2', 'o3']);
  assert.equal(createRule(store, { name: 'Transferências para Maria Souza', conditions: to('out'), actions: { category: 'Mesada' } }, NOW).ok, true);
  const byId = new Map(effectiveTransactions(store).map((t) => [t.id, t]));
  assert.deepEqual(['o1', 'o2', 'o3'].map((id) => byId.get(id)?.category), ['Mesada', 'Mesada', 'Mesada']);
  assert.equal(byId.get('o3')?.categoryOrigin, 'rule');
  assert.notEqual(byId.get('own')?.category, 'Mesada', 'the owner is not Maria');
  assert.notEqual(byId.get('in1')?.category, 'Mesada', 'money received from her is the other direction');
  const received = previewRule(store, { conditions: to('in'), actions: { category: '' } });
  assert.equal(received.ok && received.value.matched, 3);
});

test('the merchant code names the category when the source label does not', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'aggregator', capabilities: {} }, NOW.toISOString());
  const acct = { id: 'c', institution: 'Bank', kind: 'credit_card' as const, name: 'Card', last4: '1111', balance: 0, balanceSourceId: 'pluggy', balanceAsOf: NOW.toISOString(), creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [] };
  store.replaceCanonicalAccounts([acct], [], NOW.toISOString());
  const t = pierre({ id: 'k', accountId: 'c', description: 'PAGUE MENOS 12', category: 'Shopping', amount: 30, date: '2026-10-20T12:00:00Z', status: 'POSTED', creditCardMetadata: { payeeMCC: '5912' } }, 'credit_card');
  store.upsertSourceTransactions('pluggy', [t], NOW.toISOString());
  store.replaceCanonicalTransactions([{ id: 'k', accountId: 'c', occurredAt: t.occurredAt, amount: t.amount, description: t.description, descriptionRaw: null, status: 'posted', installment: null, category: 'Shopping', state: 'confirmed', sourceIds: ['pluggy'], excluded: false }], [{ sourceId: 'pluggy', externalId: 'k', transactionId: 'k', matchPass: 0 }], NOW.toISOString());
  assert.equal(effectiveTransactions(store)[0]?.category, 'Farmácia');
});

test('saved records get their parties from the raw answers once', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'aggregator', capabilities: {} }, NOW.toISOString());
  const t = pierre(pluggyRaw('b1', -10, OWNER, FRIEND));
  store.upsertSourceTransactions('pluggy', [{ ...t, parties: undefined }], NOW.toISOString());
  assert.equal(store.listSourceTransactions('pluggy')[0]?.parties, undefined);
  store.saveSnapshot({ sourceId: 'pluggy', endpoint: '/v2/transactions?accountId=acc', fetchedAt: NOW.toISOString(), httpStatus: 200, body: { results: [pluggyRaw('b1', -10, OWNER, FRIEND)] } });
  assert.equal(backfillParties(store, NOW), 1);
  assert.equal(store.listSourceTransactions('pluggy')[0]?.parties?.receiver?.last4, '7788');
  assert.equal(backfillParties(store, NOW), 0);
});

import { backfillForeignAmounts } from '../../src/sync/backfill-foreign.ts';

const euro = (id: string, extra: Record<string, unknown> = {}) => ({ id, accountId: 'acc', description: 'REAL-DEBRID*20753682', amount: 9, currencyCode: 'EUR', amountInAccountCurrency: 60.85, date: '2026-10-26T12:00:00Z', status: 'POSTED', ...extra });

test('a purchase in another currency is counted by what the bank charged in reais, and keeps the original amount', () => {
  const t = pierre(euro('e1'), 'credit_card');
  assert.equal(t.amount, -6085, '9 euros are R$ 60,85, not R$ 9,00');
  assert.deepEqual(t.parties?.foreign, { currency: 'EUR', amount: 900, converted: true });
  assert.equal(pierre({ ...euro('e2'), amount: -9, amountInAccountCurrency: -60.85 }, 'checking').amount, -6085, 'a refund keeps its sign');
  const unconverted = pierre(euro('e3', { amountInAccountCurrency: null }), 'credit_card');
  assert.deepEqual([unconverted.amount, unconverted.parties?.foreign?.converted], [-900, false], 'without a conversion the number stays as it came, and says so');
  assert.equal(pierre({ ...euro('e4'), currencyCode: 'BRL', amountInAccountCurrency: null }, 'credit_card').parties?.foreign, undefined, 'reais are not foreign');
});

test('records saved with the foreign number are corrected once from the raw answers', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'aggregator', capabilities: {} }, NOW.toISOString());
  const saved = { accountExternalId: 'acc', occurredAt: '2026-10-26T12:00:00.000Z', amount: -900, description: 'REAL-DEBRID', descriptionRaw: null, status: 'posted' as const, installment: null, category: null };
  store.upsertSourceTransactions('pluggy', [{ ...saved, externalId: 'e1' }, { ...saved, externalId: 'brl', amount: -5000 }], NOW.toISOString());
  store.saveSnapshot({ sourceId: 'pluggy', endpoint: '/v2/transactions?accountId=acc', fetchedAt: NOW.toISOString(), httpStatus: 200, body: { results: [euro('e1'), { id: 'brl', currencyCode: 'BRL', amount: 50 }] } });
  assert.equal(backfillForeignAmounts(store, NOW), 1);
  assert.deepEqual(store.listSourceTransactions('pluggy').map((t) => [t.externalId, t.amount, t.parties?.foreign?.currency ?? null]), [['brl', -5000, null], ['e1', -6085, 'EUR']]);
  assert.equal(backfillForeignAmounts(store, NOW), 0, 'it runs once');
});

test('the bill the issuer put a card charge on is read, as an id once billed and as a due month while pending', () => {
  const base = { accountId: 'acc', description: 'Shop', amount: 10, date: '2026-10-20T12:00:00Z' };
  const billed = pierre({ ...base, id: 'b1', status: 'POSTED', creditCardMetadata: { billId: 'bill-9', billForecastDate: '2026-11' } }, 'credit_card');
  assert.deepEqual([billed.parties?.billId, billed.parties?.billForecast], ['bill-9', '2026-11']);
  const pending = pierre({ ...base, id: 'b2', status: 'PENDING', creditCardMetadata: { billForecastDate: '2026-11' } }, 'credit_card');
  assert.deepEqual([pending.parties?.billId, pending.parties?.billForecast], [null, '2026-11']);
  assert.equal(pierre({ ...base, id: 'b3', status: 'PENDING', creditCardMetadata: { billForecastDate: 'soon' } }, 'credit_card').parties, undefined);
});

test('a source that masks documents still gives parties: the owner is learned within the masked kind, and a Pix to oneself is a move between own accounts', () => {
  const OWNER_MASK = '***.555.666-**';
  const FRIEND_MASK = '***.402.118-**';
  const first = pierre(pluggyRaw('m1', -10, OWNER_MASK, FRIEND_MASK)).parties!;
  assert.deepEqual([first.payer?.last4, first.payer?.kind, first.payer?.hash?.startsWith('m_')], [null, 'person', true]);
  assert.notEqual(first.payer?.hash, pierre(pluggyRaw('m2', -10, '123.555.666-45', FRIEND_MASK)).parties!.payer?.hash, 'a masked document never equals the same person unmasked');
  assert.equal(first.payer?.hash, pierre(pluggyRaw('m3', -10, OWNER_MASK, '***.111.222-**')).parties!.payer?.hash, 'the same masked document is the same person');
  assert.equal(partyFrom(null, '***.***.***-12'), null, 'too few digits show to tell anyone apart');
  assert.equal(partyFrom('Maria', '***.***.***-12')?.hash, null, 'but the name still counts');
  // The app learns who the owner is from the transactions: with masked documents too, next to full ones from another source.
  const byId = new Map(effectiveTransactions(seeded([
    pluggyRaw('k1', -20, OWNER_MASK, FRIEND_MASK), pluggyRaw('k2', -21, OWNER_MASK, FRIEND_MASK), pluggyRaw('k3', -22, OWNER_MASK, FRIEND_MASK),
    pluggyRaw('k4', 23, FRIEND_MASK, OWNER_MASK), pluggyRaw('k5', 24, FRIEND_MASK, OWNER_MASK), pluggyRaw('k6', 25, FRIEND_MASK, OWNER_MASK),
    pluggyRaw('self', -30, OWNER_MASK, OWNER_MASK, { description: 'PIX ENVIADO' }),
  ])).map((t) => [t.id, t]));
  assert.equal(byId.get('self')?.counterparty?.isOwner, true, 'the masked owner is recognised');
  assert.equal(byId.get('o3')?.counterparty?.isOwner, false, 'and the owner of the full documents still is who it was');
  assert.equal(byId.get('own')?.counterparty?.isOwner, true);
});
