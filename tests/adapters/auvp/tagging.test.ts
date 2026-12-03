import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SourceFormatError, SourceHttpError } from '../../../src/core/http.ts';
import { UNKNOWN_TAG_ID } from '../../../src/adapters/auvp/normalize.ts';
import { auvpTx } from '../../fixtures/auvp.ts';
import { BASE, FakeAuvpServer, KEY } from '../../support/fake-auvp.ts';

const WINDOW = ['2026-07-28', '2027-11-30'] as const;
const tag = (id: number, name: string, status = 'ACTIVE') => ({ id, name, color: '#FFFB00', status });

test('listTags leaves out tags that are not active and trims the names', async () => {
  const server = new FakeAuvpServer([], [tag(1, 'Mercado'), tag(2, 'Velha', 'ARCHIVED')]);
  assert.deepEqual(await server.adapter().listTags(), [{ id: 1, name: 'Mercado', color: '#FFFB00' }]);
  server.tags = [tag(3, ' Cinema ')];
  assert.deepEqual((await server.adapter().listTags()).map((t) => t.name), ['Cinema'], 'the name is trimmed');
});

test('createTag sends the name and color and accepts the tag alone or wrapped, and fails clearly on anything else', async () => {
  for (const shape of ['tag', 'plain'] as const) {
    const server = new FakeAuvpServer([]);
    server.tagResponse = shape;
    const created = await server.adapter().createTag({ name: 'Mercado', color: '#64B5F6' });
    assert.equal(created.id, 100);
    assert.deepEqual(server.writes[0], { method: 'POST', path: '/tags', body: { name: 'Mercado', color: '#64B5F6' } });
  }
  const broken = new FakeAuvpServer([]);
  broken.tagResponse = 'broken';
  await assert.rejects(broken.adapter().createTag({ name: 'X', color: '#64B5F6' }), (e: unknown) => e instanceof SourceFormatError && /não trouxe o id/.test(e.message));
  const failing = new FakeAuvpServer([]);
  failing.tagResponse = 'error';
  await assert.rejects(failing.adapter().createTag({ name: 'X', color: '#64B5F6' }), (e: unknown) => e instanceof SourceHttpError && e.status === 500);
});

test('listTaggable reads both passes and every page, and gives the tags on each record', async () => {
  const many = Array.from({ length: 150 }, (_, i) => auvpTx(i + 1, { description: `Compra ${i + 1}`, amount: -(1 + i) }));
  const internal = auvpTx(500, { description: 'Entre minhas contas', is_internal_transfer: true, tagIds: [4] });
  const server = new FakeAuvpServer([...many, internal]);
  const list = await server.adapter().listTaggable(...WINDOW);
  assert.equal(list.length, 151);
  assert.equal(new Set(list.map((r) => r.externalId)).size, 151, 'every record has its own fingerprint');
  assert.deepEqual(list.find((r) => r.auvpId === 500)?.tagIds, [4]);
  const calls = server.http.callsTo('GET', '/transactions?');
  assert.equal(calls.filter((c) => c.url.includes('includeInternalTransfers=true')).length, 1);
  assert.equal(calls.filter((c) => !c.url.includes('includeInternalTransfers=true')).length, 2, 'the first pass has two pages');
  assert.ok(calls.every((c) => c.url.includes('limit=100') && !c.url.includes(KEY)));
});

test('tag ids come from tagIds and from transaction_tags, and a tag that cannot be read counts as the owner\'s', async () => {
  const server = new FakeAuvpServer([
    auvpTx(1, { tagIds: [3], transaction_tags: [{ tagId: 3 }, { tag_id: 4 }, { tag: { id: 5 } }] }),
    auvpTx(2, { tagIds: [], transaction_tags: [{ something: 'else' }] }),
    auvpTx(3, { tagIds: ['6'] }),
  ]);
  const list = await server.adapter().listTaggable(...WINDOW);
  assert.deepEqual(list.map((r) => r.tagIds), [[3, 4, 5], [UNKNOWN_TAG_ID], [6]]);
});

test('assignTags and removeTags send one request each, with the key in the header only', async () => {
  const server = new FakeAuvpServer([auvpTx(7, { tagIds: [1] })], [tag(1, 'A'), tag(2, 'B')]);
  const adapter = server.adapter();
  await adapter.assignTags(7, [2]);
  assert.deepEqual(server.tagsOf(7), [1, 2]);
  await adapter.removeTags(7, [1]);
  assert.deepEqual(server.tagsOf(7), [2]);
  const [post, del] = server.http.calls;
  assert.equal(post?.method, 'POST');
  assert.equal(post?.url, `${BASE}/transactions/7/tags`);
  assert.deepEqual(post?.options?.body, { tagIds: [2] });
  assert.equal(del?.method, 'DELETE');
  assert.deepEqual(del?.options?.body, { tagIds: [1] });
  assert.ok(server.http.calls.every((c) => c.options?.headers?.['x-api-key'] === KEY && !c.url.includes(KEY)));
  await assert.rejects(adapter.assignTags(7, [99]), (e: unknown) => e instanceof SourceHttpError && e.status === 400 && !e.message.includes(KEY));
  await assert.rejects(adapter.assignTags(7, []), RangeError);
  server.rateLimitAfter = 0;
  await assert.rejects(adapter.assignTags(7, [2]), (e: unknown) => e instanceof SourceHttpError && e.status === 429);
});
