import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../../src/auth/password.ts';
import { AuthService } from '../../src/auth/service.ts';
import { base32Decode, generateTotpSecret, hotp, totpCounter } from '../../src/auth/totp.ts';
import { handle, type AppDeps, type AppRequest } from '../../src/http/app.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { rig, tx } from '../support/auvp-rig.ts';
import { KEY, NOW } from '../support/fake-auvp.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

function signedIn(extra: Partial<AppDeps> = {}) {
  const secret = generateTotpSecret();
  const store = extra.store ?? openSqliteStore(':memory:', MIGRATIONS);
  const auth = new AuthService(store, { passwordHash: hashPassword('a long test password'), totpSecret: secret, recoveryHashes: [] }, NOW);
  const deps: AppDeps = { store, version: 't', now: NOW, auth, secureCookies: true, ...extra };
  const login = handle({ method: 'POST', pathname: '/api/auth/login', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'a long test password', code: hotp(base32Decode(secret), totpCounter(NOW().getTime())) }) }, deps);
  return { deps, cookie: (login.headers['Set-Cookie'] ?? '').split(';')[0]! };
}

const request = (method: string, pathname: string, cookie?: string, body?: unknown, search = ''): AppRequest => ({ method, pathname, search, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? '' : JSON.stringify(body) });

/** The answer of a route, waiting for the real one when the route defers. */
async function answer(deps: AppDeps, req: AppRequest) {
  const first = handle(req, deps);
  const real = first.deferred ? await first.deferred() : first;
  return { status: real.status, text: real.body ?? '', body: JSON.parse(real.body ?? 'null') as Record<string, any> };
}

async function withRig() {
  const r = await rig([tx(1, 'Padaria Exemplo'), tx(2, 'Cinema Exemplo')], [], { 'Padaria Exemplo': 'Mercado', 'Cinema Exemplo': 'Cinema' });
  return { ...r, ...signedIn({ store: r.store, auvpTags: r.adapter }) };
}

test('without an AUVP adapter the three routes do not exist', async () => {
  const { deps, cookie } = signedIn();
  for (const [method, path] of [['GET', '/api/auvp/tags'], ['POST', '/api/auvp/tags/apply'], ['PUT', '/api/auvp/tags/auto']] as const) {
    assert.equal((await answer(deps, request(method, path, cookie, method === 'GET' ? undefined : { confirm: true, enabled: true }))).status, 404, `${method} ${path}`);
  }
});

test('the routes need a session', async () => {
  const { deps } = await withRig();
  for (const [method, path] of [['GET', '/api/auvp/tags'], ['POST', '/api/auvp/tags/apply'], ['PUT', '/api/auvp/tags/auto']] as const) {
    assert.equal((await answer(deps, request(method, path))).status, 401);
  }
});

test('the preview gives the plan and the saved state, and writes nothing', async () => {
  const { deps, cookie, server } = await withRig();
  const { status, body } = await answer(deps, request('GET', '/api/auvp/tags', cookie));
  assert.equal(status, 200);
  assert.equal(body.auto, false);
  assert.equal(body.lastRun, null);
  assert.deepEqual(body.plan.perTag.map((p: { name: string }) => p.name).sort(), ['Cinema', 'Mercado']);
  assert.deepEqual(body.plan.toCreate.sort(), ['Cinema', 'Mercado']);
  assert.equal(body.plan.items, undefined, 'the AUVP ids stay on the server');
  assert.deepEqual(server.writes, []);

  server.http.calls.length = 0;
  const stateOnly = await answer(deps, request('GET', '/api/auvp/tags', cookie, undefined, 'plan=0'));
  assert.equal(stateOnly.body.plan, null);
  assert.equal(server.http.calls.length, 0, 'the state alone does not ask AUVP anything');
});

test('applying needs confirm: true, then writes, saves the result and answers with it', async () => {
  const { deps, cookie, server } = await withRig();
  for (const body of [undefined, {}, { confirm: 'yes' }, { confirm: false }]) {
    const refused = await answer(deps, request('POST', '/api/auvp/tags/apply', cookie, body ?? {}));
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error, 'confirm_required');
  }
  assert.deepEqual(server.writes, []);

  const done = await answer(deps, request('POST', '/api/auvp/tags/apply', cookie, { confirm: true }));
  assert.equal(done.status, 200);
  assert.equal(done.body.result.tagged, 2);
  assert.deepEqual(done.body.result.created.sort(), ['Cinema', 'Mercado']);
  assert.equal(done.body.lastRun.tagged, 2);
  assert.deepEqual(server.tagNames(1), ['Mercado']);
  assert.equal((await answer(deps, request('POST', '/api/auvp/tags/apply', cookie, { confirm: true }))).body.result.tagged, 0, 'the second apply does nothing');
});

test('the automatic switch is off by default, takes only a boolean and is saved', async () => {
  const { deps, cookie, store } = await withRig();
  assert.equal((await answer(deps, request('GET', '/api/auvp/tags', cookie, undefined, 'plan=0'))).body.auto, false);
  assert.equal((await answer(deps, request('PUT', '/api/auvp/tags/auto', cookie, { enabled: 'yes' }))).status, 400);
  assert.equal((await answer(deps, request('PUT', '/api/auvp/tags/auto', cookie, {}))).status, 400);
  const on = await answer(deps, request('PUT', '/api/auvp/tags/auto', cookie, { enabled: true }));
  assert.equal(on.status, 200);
  assert.equal(on.body.auto, true);
  assert.equal(store.getSetting('auvp_tags:auto'), '1');
  assert.equal((await answer(deps, request('PUT', '/api/auvp/tags/auto', cookie, { enabled: false }))).body.auto, false);
  assert.equal((await answer(deps, request('GET', '/api/auvp/tags/auto', cookie))).status, 405);
  assert.equal((await answer(deps, request('GET', '/api/auvp/tags/apply', cookie))).status, 405);
  assert.equal((await answer(deps, request('POST', '/api/auvp/tags', cookie, {}))).status, 405);
});

test('a preview that cannot read AUVP answers 502 with a message', async () => {
  const { deps, cookie, server } = await withRig();
  server.http.calls.length = 0;
  const failing = { ...deps, auvpTags: { ...deps.auvpTags!, listTags: async () => { throw new Error('rede fora'); }, listTaggable: deps.auvpTags!.listTaggable.bind(deps.auvpTags), createTag: deps.auvpTags!.createTag.bind(deps.auvpTags), assignTags: deps.auvpTags!.assignTags.bind(deps.auvpTags), removeTags: deps.auvpTags!.removeTags.bind(deps.auvpTags) } };
  const { status, body } = await answer(failing, request('GET', '/api/auvp/tags', cookie));
  assert.equal(status, 502);
  assert.equal(body.error, 'plan_failed');
  assert.match(body.message, /rede fora/);
});

test('the key is in no answer and no log line', async () => {
  const logged: string[] = [];
  const originals = { log: console.log, warn: console.warn, error: console.error };
  for (const name of ['log', 'warn', 'error'] as const) console[name] = (...args: unknown[]) => void logged.push(args.map(String).join(' '));
  try {
    const { deps, cookie, server } = await withRig();
    server.rateLimitAfter = 1;
    const texts = [
      (await answer(deps, request('GET', '/api/auvp/tags', cookie))).text,
      (await answer(deps, request('POST', '/api/auvp/tags/apply', cookie, { confirm: true }))).text,
      (await answer(deps, request('PUT', '/api/auvp/tags/auto', cookie, { enabled: true }))).text,
    ];
    assert.ok(texts.every((t) => t.length > 0 && !t.includes(KEY)));
    assert.ok(logged.every((l) => !l.includes(KEY)));
  } finally {
    Object.assign(console, originals);
  }
});
