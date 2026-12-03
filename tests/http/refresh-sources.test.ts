import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../../src/auth/password.ts';
import { AuthService } from '../../src/auth/service.ts';
import { base32Decode, generateTotpSecret, hotp, totpCounter } from '../../src/auth/totp.ts';
import { RefreshQuotaExceededError, type SourceAdapter } from '../../src/core/adapter.ts';
import { SourceHttpError } from '../../src/core/http.ts';
import { handle, type AppDeps, type AppRequest } from '../../src/http/app.ts';
import { createSourceRefresher } from '../../src/scheduler/refresh-sources.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { FakeAdapter } from '../support/fake-adapter.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-10-27T12:00:00Z');

function signedIn(extra: Partial<AppDeps> = {}) {
  const secret = generateTotpSecret();
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const auth = new AuthService(store, { passwordHash: hashPassword('a long test password'), totpSecret: secret, recoveryHashes: [] }, () => NOW);
  const deps: AppDeps = { store, version: 't', now: () => NOW, auth, secureCookies: true, ...extra };
  const login = handle({ method: 'POST', pathname: '/api/auth/login', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'a long test password', code: hotp(base32Decode(secret), totpCounter(NOW.getTime())) }) }, deps);
  return { deps, cookie: (login.headers['Set-Cookie'] ?? '').split(';')[0]! };
}

const request = (method: string, cookie?: string): AppRequest => ({ method, pathname: '/api/sources/refresh', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: method === 'POST' ? '{}' : '' });

/** A source with an API refresh: it answers `outcome` to the request and `quota` to the quota read. */
function refreshable(id: string, outcome: 'ok' | 'blocked' | 'fails', quota = { available: true, lastRequestedAt: null as string | null, nextAvailableAt: null as string | null }): SourceAdapter & { calls: number } {
  const adapter = new FakeAdapter(id, {}, { refreshOnDemand: true }) as FakeAdapter & SourceAdapter & { calls: number };
  adapter.calls = 0;
  adapter.requestRefresh = async () => {
    adapter.calls++;
    if (outcome === 'blocked') throw new RefreshQuotaExceededError(id, '2026-10-28T09:30:00.000Z');
    if (outcome === 'fails') throw new SourceHttpError(500, `https://x.test/items/resync`);
    return { requestedAt: NOW.toISOString() };
  };
  adapter.refreshQuota = async () => quota;
  return adapter;
}

async function answer(deps: AppDeps, method: string, cookie: string) {
  const first = handle(request(method, cookie), deps);
  assert.ok(first.deferred, 'the answer waits for the source');
  const real = await first.deferred();
  return { status: real.status, body: JSON.parse(real.body as string) as Record<string, unknown> };
}

test('the refresh route needs a session, and answers 503 when no source takes a refresh request', async () => {
  const { deps, cookie } = signedIn();
  assert.equal(handle(request('POST'), deps).status, 401);
  assert.equal(handle(request('POST', cookie), deps).status, 503);
  assert.equal(handle(request('GET', cookie), deps).status, 503);
  assert.equal(handle(request('DELETE', cookie), deps).status, 405);
});

test('a refresh that a source accepts is answered with 202 and boosts that source', async () => {
  const boosted: string[][] = [];
  const auvp = refreshable('auvp', 'ok');
  const { deps, cookie } = signedIn({ refreshSources: createSourceRefresher([auvp], (ids) => boosted.push(ids)) });
  const reply = await answer(deps, 'POST', cookie);
  assert.equal(reply.status, 202);
  assert.deepEqual(reply.body, { requested: ['auvp'], blocked: [], failed: [] });
  assert.deepEqual(boosted, [['auvp']]);
  assert.equal(auvp.calls, 1);
});

test('a source whose quota is used is reported as blocked, with when it renews, and nothing is boosted', async () => {
  const boosted: string[][] = [];
  const { deps, cookie } = signedIn({ refreshSources: createSourceRefresher([refreshable('auvp', 'blocked')], (ids) => boosted.push(ids)) });
  const reply = await answer(deps, 'POST', cookie);
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body, { requested: [], blocked: [{ source: 'auvp', nextAvailableAt: '2026-10-28T09:30:00.000Z' }], failed: [] });
  assert.deepEqual(boosted, []);
});

test('one source accepting and another blocked gives both lists', async () => {
  const { deps, cookie } = signedIn({ refreshSources: createSourceRefresher([refreshable('auvp', 'ok'), refreshable('other', 'blocked')], () => {}) });
  const reply = await answer(deps, 'POST', cookie);
  assert.equal(reply.status, 202);
  assert.deepEqual(reply.body.requested, ['auvp']);
  assert.deepEqual(reply.body.blocked, [{ source: 'other', nextAvailableAt: '2026-10-28T09:30:00.000Z' }]);
});

test('a source that fails for another reason is a 502 with a short reason and no address', async () => {
  const { deps, cookie } = signedIn({ refreshSources: createSourceRefresher([refreshable('auvp', 'fails')], () => {}) });
  const reply = await answer(deps, 'POST', cookie);
  assert.equal(reply.status, 502);
  assert.deepEqual(reply.body.failed, [{ source: 'auvp', message: 'HTTP 500' }]);
});

test('GET gives the quota of each source', async () => {
  const quota = { available: false, lastRequestedAt: '2026-10-27T09:30:00.000Z', nextAvailableAt: '2026-10-28T09:30:00.000Z' };
  const { deps, cookie } = signedIn({ refreshSources: createSourceRefresher([refreshable('auvp', 'ok', quota)], () => {}) });
  const reply = await answer(deps, 'GET', cookie);
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body, { sources: [{ source: 'auvp', ...quota }] });
});

test('two clicks at once send one request', async () => {
  const auvp = refreshable('auvp', 'ok');
  const refresher = createSourceRefresher([auvp], () => {})!;
  await Promise.all([refresher.request(), refresher.request()]);
  assert.equal(auvp.calls, 1);
  await refresher.request();
  assert.equal(auvp.calls, 2, 'a later click asks again');
});

test('only sources with an API refresh are asked: a refreshOnDemand adapter without a quota read (Meu Pluggy) is left out', () => {
  const pluggyLike = new FakeAdapter('pluggy', {}, { refreshOnDemand: true });
  assert.equal(createSourceRefresher([pluggyLike], () => {}), undefined);
  assert.deepEqual(createSourceRefresher([pluggyLike, refreshable('auvp', 'ok')], () => {})?.sources, ['auvp']);
});

test('the freshness view tells which sources can be refreshed, and keeps its other fields', async () => {
  const { deps, cookie } = signedIn({ refreshSources: createSourceRefresher([refreshable('auvp', 'ok')], () => {}) });
  const view = handle({ method: 'GET', pathname: '/api/freshness', headers: { cookie }, body: '' }, deps);
  const body = JSON.parse(view.body as string) as Record<string, unknown>;
  assert.deepEqual(body.refreshOnDemand, ['auvp']);
  for (const key of ['generatedAt', 'health', 'sources', 'connectionAlerts', 'quota']) assert.ok(key in body, key);

  const plain = signedIn();
  const without = JSON.parse(handle({ method: 'GET', pathname: '/api/freshness', headers: { cookie: plain.cookie }, body: '' }, plain.deps).body as string) as Record<string, unknown>;
  assert.deepEqual(without.refreshOnDemand, []);
});
