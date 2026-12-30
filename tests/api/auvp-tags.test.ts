import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stableId } from '../../src/adapters/auvp/normalize.ts';
import { applyAuvpTags, auvpTagsState, autoApplyAfterSync, colorFor, planAuvpTags, runAuvpTags, setAuvpTagsAuto, APPLIED_KEY } from '../../src/api/auvp-tags.ts';
import { setIgnored, setTransactionCategory } from '../../src/api/mutations.ts';
import { effectiveTransactions } from '../../src/api/scope.ts';
import { rig, tag, tx } from '../support/auvp-rig.ts';
import { KEY, NOW } from '../support/fake-auvp.ts';

const noWait = async () => {};
const OPTIONS = { sleep: noWait };

test('a record is found again by its fingerprint after AUVP changed every id, also when two charges are identical', async () => {
  const { server, adapter, store, rows } = await rig([tx(1, 'Padaria Exemplo'), tx(3, 'Cafe Exemplo'), tx(4, 'Cafe Exemplo')]);
  // The two identical charges are told apart by the order AUVP lists them, the same way the sync does it.
  const first = stableId('ext-bank-1', '2026-10-20', -1990, 'Cafe Exemplo', 0);
  const second = stableId('ext-bank-1', '2026-10-20', -1990, 'Cafe Exemplo', 1);
  const linkOf = (externalId: string) => store.listAllTransactionLinks().find((l) => l.externalId === externalId)!.transactionId;
  assert.notEqual(linkOf(first), linkOf(second));
  setTransactionCategory(store, linkOf(first), 'Cinema', false, NOW());
  setTransactionCategory(store, linkOf(second), 'Mercado', false, NOW());
  setTransactionCategory(store, rows().find((t) => t.description === 'Padaria Exemplo')!.id, 'Padaria', false, NOW());

  server.reimport(1000);
  const plan = await planAuvpTags(store, adapter, NOW());
  const target = new Map(plan.items.map((i) => [i.auvpId, i.to]));
  assert.deepEqual([...target], [[1001, 'Padaria'], [1003, 'Cinema'], [1004, 'Mercado']]);
  assert.equal(plan.skipped.not_in_app, 0);
});

test('the plan counts per tag, lists the tags to create and shows at most 20 changes', async () => {
  const txs = Array.from({ length: 25 }, (_, i) => tx(i + 1, `Compra ${i + 1}`, { amount: -(10 + i) }));
  const categories = Object.fromEntries(txs.map((t, i) => [`Compra ${i + 1}`, i < 15 ? 'Mercado' : 'Cinema']));
  const { adapter, store } = await rig(txs, [tag(7, 'mercado')], categories);
  const plan = await planAuvpTags(store, adapter, NOW());
  assert.deepEqual(plan.perTag, [{ name: 'Mercado', count: 15 }, { name: 'Cinema', count: 10 }]);
  assert.deepEqual(plan.toCreate, ['Cinema'], 'the existing tag is reused whatever its case');
  assert.equal(plan.tag, 25);
  assert.equal(plan.retag, 0);
  assert.equal(plan.sample.length, 20);
  assert.deepEqual(Object.keys(plan.sample[0]!).sort(), ['amount', 'day', 'description', 'from', 'to']);
  assert.deepEqual(plan.window, { from: '2026-07-28', to: '2027-11-30' });
});

test('the window never starts before DATA_START', async () => {
  const { adapter, store } = await rig([]);
  const plan = await planAuvpTags(store, adapter, new Date('2026-02-10T12:00:00Z'));
  assert.equal(plan.window.from, '2026-01-01');
});

test('a record the owner tagged is never changed, whatever its category', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo', { tagIds: [55] })], [tag(55, 'Minha tag')], { 'Padaria Exemplo': 'Mercado' });
  const plan = await planAuvpTags(store, adapter, NOW());
  assert.equal(plan.items.length, 0);
  assert.equal(plan.skipped.owner_tag, 1);
  await applyAuvpTags(store, adapter, plan, NOW(), OPTIONS);
  assert.deepEqual(server.writes, []);
  assert.deepEqual(server.tagsOf(1), [55]);
});

test('a tag the owner put on top of ours makes the record the owner\'s', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  await runAuvpTags(store, adapter, NOW(), OPTIONS);
  server.tags.push(tag(55, 'Minha tag'));
  server.txs[0]!.tagIds.push(55);
  setTransactionCategory(store, store.listCanonicalTransactions({ includeExcluded: true })[0]!.id, 'Cinema', false, NOW());
  const plan = await planAuvpTags(store, adapter, NOW());
  assert.equal(plan.items.length, 0);
  assert.equal(plan.skipped.owner_tag, 1);
});

test('a tag the app put earlier is replaced when the category changes, and nothing else on the record is touched', async () => {
  const { server, adapter, store, idOf } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  const first = await runAuvpTags(store, adapter, NOW(), OPTIONS);
  assert.ok(!first.busy && first.result.tagged === 1);
  assert.deepEqual(server.tagNames(1), ['Mercado']);

  setTransactionCategory(store, idOf('Padaria Exemplo'), 'Cinema', false, NOW());
  const second = await runAuvpTags(store, adapter, NOW(), OPTIONS);
  assert.ok(!second.busy);
  assert.equal(second.plan?.retag, 1);
  assert.equal(second.plan?.sample[0]?.from, 'Mercado');
  assert.equal(second.result.retagged, 1);
  assert.deepEqual(server.tagNames(1), ['Cinema']);
  const last = server.writes.slice(-3);
  assert.deepEqual(last.map((w) => w.method), ['POST', 'DELETE', 'POST'], 'the new tag is created, the old one removed, then the new one added');
  assert.deepEqual(last[1]!.body, { tagIds: [100] });
});

test('excluded records and records with no category are skipped, and a record with a role gets the name of its role', async () => {
  const { server, adapter, store, idOf } = await rig(
    [tx(1, 'Padaria Exemplo'), tx(2, 'Compra ignorada'), tx(3, 'Pagamento de fatura', { categoryId: 10 }), tx(4, 'Sem categoria alguma')],
    [],
    { 'Padaria Exemplo': 'Mercado', 'Compra ignorada': 'Cinema' },
  );
  assert.ok(setIgnored(store, idOf('Compra ignorada'), true, NOW()).ok);
  const row = (d: string) => effectiveTransactions(store, { includeExcluded: true }).find((t) => t.description === d)!;
  assert.ok(row('Pagamento de fatura').role !== null, 'the fixture is a card payment');
  const plan = await planAuvpTags(store, adapter, NOW());
  assert.deepEqual(plan.items.map((i) => i.to).sort(), ['Mercado', 'Pagamento de fatura']);
  assert.equal(plan.skipped.excluded, 1);
  assert.equal(plan.skipped.no_category, 1);
  await applyAuvpTags(store, adapter, plan, NOW(), OPTIONS);
  assert.equal(server.writes.filter((w) => w.path.startsWith('/transactions')).length, 2);
});

test('missing tags are created first, with a color from the fixed palette that depends only on the name', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo'), tx(2, 'Cinema Exemplo')], [], { 'Padaria Exemplo': ' Mercado ', 'Cinema Exemplo': 'Cinema' });
  const run = await runAuvpTags(store, adapter, NOW(), OPTIONS);
  assert.ok(!run.busy);
  assert.deepEqual(run.result.created.sort(), ['Cinema', 'Mercado']);
  const creates = server.writes.filter((w) => w.path === '/tags');
  assert.equal(creates.length, 2);
  assert.ok(server.writes.indexOf(creates[1]!) < server.writes.findIndex((w) => w.path.startsWith('/transactions')), 'every tag exists before the first record is tagged');
  for (const w of creates) {
    const body = w.body as { name: string; color: string };
    assert.match(body.color, /^#[0-9A-F]{6}$/);
    assert.equal(body.color, colorFor(body.name));
  }
  assert.equal(colorFor('Mercado'), colorFor('mercado'));
  assert.deepEqual(server.tagNames(1), ['Mercado']);
});

test('a tag that cannot be created stops the run with a clear message and writes nothing', async () => {
  for (const shape of ['broken', 'error'] as const) {
    const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
    server.tagResponse = shape;
    const run = await runAuvpTags(store, adapter, NOW(), OPTIONS);
    assert.ok(!run.busy);
    assert.match(run.result.error ?? '', /não foi possível criar a tag "Mercado"/);
    assert.equal(run.result.left, 1);
    assert.deepEqual(server.writes.filter((w) => w.path.startsWith('/transactions')), []);
  }
});

test('the run stops at the per-run cap and the rest waits for the next run', async () => {
  const txs = Array.from({ length: 5 }, (_, i) => tx(i + 1, `Compra ${i + 1}`, { amount: -(10 + i) }));
  const { server, adapter, store } = await rig(txs, [tag(7, 'Mercado')], Object.fromEntries(txs.map((_, i) => [`Compra ${i + 1}`, 'Mercado'])));
  const first = await runAuvpTags(store, adapter, NOW(), { ...OPTIONS, cap: 3 });
  assert.ok(!first.busy);
  assert.equal(first.result.tagged, 3);
  assert.equal(first.result.left, 2);
  assert.equal(first.result.leftReason, 'cap');
  const second = await runAuvpTags(store, adapter, NOW(), { ...OPTIONS, cap: 3 });
  assert.ok(!second.busy);
  assert.equal(second.result.tagged, 2);
  assert.equal(second.result.left, 0);
  assert.equal(server.txs.filter((t) => t.tagIds.length === 1).length, 5);
});

test('a retag that does not fit in what is left of the cap waits whole', async () => {
  const { server, adapter, store, idOf } = await rig([tx(1, 'Compra 1'), tx(2, 'Compra 2', { amount: -11 })], [], { 'Compra 1': 'Mercado', 'Compra 2': 'Mercado' });
  await runAuvpTags(store, adapter, NOW(), OPTIONS);
  setTransactionCategory(store, idOf('Compra 1'), 'Cinema', false, NOW());
  setTransactionCategory(store, idOf('Compra 2'), 'Cinema', false, NOW());
  const run = await runAuvpTags(store, adapter, NOW(), { ...OPTIONS, cap: 3 });
  assert.ok(!run.busy);
  assert.equal(run.result.retagged, 1);
  assert.equal(run.result.left, 1);
  assert.equal(server.tagNames(2).join(), 'Mercado', 'the second record was not half done');
});

test('a 429 stops the run with a partial result and what was done stays remembered', async () => {
  const txs = Array.from({ length: 4 }, (_, i) => tx(i + 1, `Compra ${i + 1}`, { amount: -(10 + i) }));
  const { server, adapter, store } = await rig(txs, [tag(7, 'Mercado')], Object.fromEntries(txs.map((_, i) => [`Compra ${i + 1}`, 'Mercado'])));
  server.rateLimitAfter = 2;
  const first = await runAuvpTags(store, adapter, NOW(), OPTIONS);
  assert.ok(!first.busy);
  assert.equal(first.result.tagged, 2);
  assert.equal(first.result.left, 2);
  assert.equal(first.result.leftReason, 'rate_limit');
  assert.equal(first.result.failedCount, 0);
  assert.equal(server.writes.length, 2, 'no write was tried after the 429');
  assert.equal(Object.keys(JSON.parse(store.getSetting(APPLIED_KEY)!)).length, 2);
  assert.equal(auvpTagsState(store).lastRun?.leftReason, 'rate_limit');

  server.rateLimitAfter = null;
  const second = await runAuvpTags(store, adapter, NOW(), OPTIONS);
  assert.ok(!second.busy);
  assert.equal(second.result.tagged, 2);
  assert.equal(second.result.left, 0);
});

test('a record that fails is reported and the run goes on, but five failures in a row stop it', async () => {
  const make = () => Array.from({ length: 8 }, (_, i) => tx(i + 1, `Compra ${i + 1}`, { amount: -(10 + i) }));
  const categories = Object.fromEntries(make().map((_, i) => [`Compra ${i + 1}`, 'Mercado']));
  const one = await rig(make(), [tag(7, 'Mercado')], categories);
  one.server.failFor = new Set([1]);
  const first = await runAuvpTags(one.store, one.adapter, NOW(), OPTIONS);
  assert.ok(!first.busy);
  assert.equal(first.result.tagged, 7);
  assert.equal(first.result.failedCount, 1);
  assert.equal(first.result.failed[0]?.message, 'HTTP 500');

  const many = await rig(make(), [tag(7, 'Mercado')], categories);
  many.server.failFor = new Set([1, 2, 3, 4, 5, 6]);
  const stopped = await runAuvpTags(many.store, many.adapter, NOW(), OPTIONS);
  assert.ok(!stopped.busy);
  assert.equal(stopped.result.failedCount, 5);
  assert.equal(stopped.result.leftReason, 'failures');
  assert.equal(stopped.result.left, 3);
});

test('a second run with nothing new writes nothing', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo'), tx(2, 'Cinema Exemplo')], [], { 'Padaria Exemplo': 'Mercado', 'Cinema Exemplo': 'Cinema' });
  await runAuvpTags(store, adapter, NOW(), OPTIONS);
  const written = server.writes.length;
  const again = await runAuvpTags(store, adapter, NOW(), OPTIONS);
  assert.ok(!again.busy);
  assert.equal(again.plan?.skipped.already, 2);
  assert.ok(again.plan && !('items' in again.plan), 'the plan sent out has no AUVP ids');
  assert.equal(again.result.tagged + again.result.retagged, 0);
  assert.equal(server.writes.length, written);
});

test('a failed read of AUVP is saved as the result and does not throw', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  server.http.calls.length = 0;
  const broken = { ...adapter, listTags: async () => { throw new Error('rede fora'); }, listTaggable: adapter.listTaggable.bind(adapter), createTag: adapter.createTag.bind(adapter), assignTags: adapter.assignTags.bind(adapter), removeTags: adapter.removeTags.bind(adapter) };
  const run = await runAuvpTags(store, broken, NOW(), OPTIONS);
  assert.ok(!run.busy);
  assert.match(run.result.error ?? '', /não foi possível ler o AUVP \(rede fora\)/);
  assert.equal(auvpTagsState(store).lastRun?.error, run.result.error);
});

test('two runs at once do not overlap', async () => {
  const { adapter, store } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  const [a, b] = await Promise.all([runAuvpTags(store, adapter, NOW(), OPTIONS), runAuvpTags(store, adapter, NOW(), OPTIONS)]);
  assert.deepEqual([a.busy, b.busy].sort(), [false, true]);
});

test('automatic mode: off by default, runs after an AUVP read when on, and skips a failed read, another source and a broken adapter', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  const ok = { errors: [], failedAccounts: [] };
  assert.equal(auvpTagsState(store).auto, false);
  await autoApplyAfterSync(store, adapter, 'auvp', ok, NOW(), OPTIONS);
  assert.equal(server.writes.length, 0, 'off by default');

  setAuvpTagsAuto(store, true, NOW());
  assert.equal(auvpTagsState(store).auto, true);
  await autoApplyAfterSync(store, adapter, 'auvp', { errors: ['transactions: HTTP 500'], failedAccounts: [] }, NOW(), OPTIONS);
  await autoApplyAfterSync(store, adapter, 'auvp', { errors: [], failedAccounts: ['Itaú / Conta'] }, NOW(), OPTIONS);
  await autoApplyAfterSync(store, adapter, 'pluggy', ok, NOW(), OPTIONS);
  assert.equal(server.writes.length, 0, 'a failed read or another source writes nothing');
  assert.equal(auvpTagsState(store).lastRun, null, 'and leaves no result');

  await autoApplyAfterSync(store, adapter, 'auvp', ok, NOW(), OPTIONS);
  assert.deepEqual(server.tagNames(1), ['Mercado']);
  const state = auvpTagsState(store);
  assert.equal(state.lastRun?.trigger, 'auto');
  assert.equal(state.lastRun?.tagged, 1);

  const exploding = { listTags: () => { throw new Error('x'); }, createTag: () => { throw new Error('x'); }, listTaggable: () => { throw new Error('x'); }, assignTags: () => { throw new Error('x'); }, removeTags: () => { throw new Error('x'); } };
  await assert.doesNotReject(autoApplyAfterSync(store, exploding, 'auvp', ok, NOW(), OPTIONS));
});

test('the key is in no plan, result, saved setting or recorded body', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  server.rateLimitAfter = 0;
  const run = await runAuvpTags(store, adapter, NOW(), OPTIONS);
  const everything = JSON.stringify([run, auvpTagsState(store), store.getSetting(APPLIED_KEY), server.writes, server.http.calls.map((c) => [c.url, c.options?.body])]);
  assert.ok(!everything.includes(KEY));
  assert.ok(server.http.calls.every((c) => c.options?.headers?.['x-api-key'] === KEY), 'the key only travels in the header');
});

test('a tag the owner took off is not put back', async () => {
  const { server, adapter, store } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  await runAuvpTags(store, adapter, NOW(), OPTIONS);
  server.txs[0]!.tagIds = [];
  const plan = await planAuvpTags(store, adapter, NOW());
  assert.equal(plan.items.length, 0);
  assert.equal(plan.skipped.owner_tag, 1);
});

test('a change of tag that stops halfway is finished by the next run', async () => {
  const { server, adapter, store, idOf } = await rig([tx(1, 'Padaria Exemplo')], [], { 'Padaria Exemplo': 'Mercado' });
  await runAuvpTags(store, adapter, NOW(), OPTIONS);
  setTransactionCategory(store, idOf('Padaria Exemplo'), 'Cinema', false, NOW());
  const plan = await planAuvpTags(store, adapter, NOW());
  const assign = adapter.assignTags.bind(adapter);
  adapter.assignTags = async () => {
    throw new Error('boom');
  };
  await applyAuvpTags(store, adapter, plan, NOW(), OPTIONS);
  adapter.assignTags = assign;
  assert.deepEqual(server.tagsOf(1), []);
  await runAuvpTags(store, adapter, NOW(), OPTIONS);
  assert.deepEqual(server.tagNames(1), ['Cinema']);
});

test('money AUVP sets apart as a transfer to an investment account is tagged as a transfer, not as an investment', async () => {
  const transfer = tx(1, 'Transferencia mesma titularidade', { is_internal_transfer: true });
  const { adapter, store, rows } = await rig([transfer]);
  store.markInvestmentAccountIfUnset(rows()[0]!.accountId, NOW().toISOString());
  assert.equal(effectiveTransactions(store, { includeExcluded: true })[0]!.role, 'investment');
  const plan = await planAuvpTags(store, adapter, NOW());
  assert.equal(plan.items[0]?.to, 'Transferência entre minhas contas');
});

test('a payroll deposit is salary whatever the source called it, and tax withheld on an ETF is a tax', async () => {
  const pay = tx(1, 'Salario Empresa Exemplo', { amount: 1234, type: 'CREDIT', operation_type: 'FOLHA_PAGAMENTO' });
  const tax = tx(2, 'LIQ BOLSA (IR ETF Exemplo)', { amount: -5 });
  const { rows } = await rig([pay, tax]);
  const of = (description: string) => rows().find((t) => t.description === description)!;
  assert.equal(of('Salario Empresa Exemplo').category, 'Salário');
  assert.equal(of('LIQ BOLSA (IR ETF Exemplo)').role, null);
});
