import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../../src/auth/password.ts';
import { AuthService } from '../../src/auth/service.ts';
import { base32Decode, generateTotpSecret, hotp, totpCounter } from '../../src/auth/totp.ts';
import { handle, type AppDeps, type AppRequest } from '../../src/http/app.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const PASSWORD = 'a long test password';
const NOW = new Date('2026-10-27T12:00:00Z');

function setup() {
  const secret = generateTotpSecret();
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const auth = new AuthService(store, { passwordHash: hashPassword(PASSWORD), totpSecret: secret, recoveryHashes: [] }, () => NOW);
  const deps: AppDeps = { store, version: 't', now: () => NOW, auth, secureCookies: true };
  const code = (offset = 0) => hotp(base32Decode(secret), totpCounter(NOW.getTime()) + offset);
  return { deps, code };
}

const post = (pathname: string, payload: unknown, headers: Record<string, string> = {}): AppRequest => ({
  method: 'POST',
  pathname,
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(payload),
});
const get = (pathname: string, headers: Record<string, string> = {}): AppRequest => ({ method: 'GET', pathname, headers, body: '' });

function cookieOf(setCookie: string | undefined): string {
  return (setCookie ?? '').split(';')[0]!;
}

test('the API is closed without a session and open with one', () => {
  const { deps, code } = setup();
  assert.equal(handle(get('/api/accounts'), deps).status, 401);
  assert.equal(handle(get('/api/auth/session'), deps).status, 401);

  const login = handle(post('/api/auth/login', { password: PASSWORD, code: code() }), deps);
  assert.equal(login.status, 200);
  const setCookie = login.headers['Set-Cookie'];
  assert.match(setCookie ?? '', /HttpOnly; SameSite=Strict; Path=\/; Max-Age=43200; Secure$/);

  const cookie = cookieOf(setCookie);
  assert.equal(handle(get('/api/auth/session', { cookie }), deps).status, 200);
  assert.equal(handle(get('/api/unknown', { cookie }), deps).status, 404);
});

test('logout clears the cookie and ends the session', () => {
  const { deps, code } = setup();
  const cookie = cookieOf(handle(post('/api/auth/login', { password: PASSWORD, code: code() }), deps).headers['Set-Cookie']);
  const out = handle(post('/api/auth/logout', {}, { cookie }), deps);
  assert.equal(out.status, 200);
  assert.match(out.headers['Set-Cookie'] ?? '', /Max-Age=0/);
  assert.equal(handle(get('/api/auth/session', { cookie }), deps).status, 401);
});

test('login rejects bad credentials, bad content type and bad bodies', () => {
  const { deps, code } = setup();
  assert.equal(handle(post('/api/auth/login', { password: 'nope nope nope', code: code() }), deps).status, 401);
  assert.equal(handle({ ...post('/api/auth/login', { password: PASSWORD, code: code() }), headers: { 'content-type': 'text/plain' } }, deps).status, 400);
  assert.equal(handle({ ...post('/api/auth/login', {}), body: 'not json' }, deps).status, 400);
  assert.equal(handle(post('/api/auth/login', { password: PASSWORD }), deps).status, 400);
  assert.equal(handle(get('/api/auth/login'), deps).status, 405);
});

test('too many failures answer 429 with Retry-After', () => {
  const { deps } = setup();
  for (let i = 0; i < 5; i++) handle(post('/api/auth/login', { password: 'wrong password!!', code: '000000' }), deps);
  const res = handle(post('/api/auth/login', { password: 'wrong password!!', code: '000000' }), deps);
  assert.equal(res.status, 429);
  assert.equal(res.headers['Retry-After'], '900');
});

test('login answers 503 when auth is not configured, and health stays public', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const deps: AppDeps = { store, version: 't', now: () => NOW, auth: new AuthService(store, null, () => NOW), secureCookies: true };
  assert.equal(handle(post('/api/auth/login', { password: PASSWORD, code: '123456' }), deps).status, 503);
  assert.equal(handle(get('/healthz'), deps).status, 200);
});

test('secure cookies can be turned off for local development', () => {
  const { deps, code } = setup();
  const res = handle(post('/api/auth/login', { password: PASSWORD, code: code() }), { ...deps, secureCookies: false });
  assert.doesNotMatch(res.headers['Set-Cookie'] ?? '', /Secure/);
});

test('an authenticated session reaches the data endpoints with their query string', () => {
  const { deps, code } = setup();
  const cookie = cookieOf(handle(post('/api/auth/login', { password: PASSWORD, code: code() }), deps).headers['Set-Cookie']);
  const ok = handle({ ...get('/api/balances', { cookie }), search: '' }, deps);
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.body ?? '').total, 0);
  assert.equal(handle({ ...get('/api/cashflow', { cookie }), search: 'from=bad' }, deps).status, 400);
  assert.equal(handle(get('/api/balances'), deps).status, 401);
});

test('writes need a JSON content type', () => {
  const { deps, code } = setup();
  const cookie = cookieOf(handle(post('/api/auth/login', { password: PASSWORD, code: code() }), deps).headers['Set-Cookie']);
  const plain: AppRequest = { method: 'PUT', pathname: '/api/accounts/x', headers: { cookie, 'content-type': 'text/plain' }, body: '{"hidden":true}' };
  assert.equal(handle(plain, deps).status, 415);
  const json: AppRequest = { ...plain, headers: { cookie, 'content-type': 'application/json' } };
  assert.equal(handle(json, deps).status, 404);
});

import { createHmac } from 'node:crypto';
import { Debounce, decide, validSignature } from '../../src/http/deploy-hook.ts';

const SECRET = 'a-webhook-secret';
const sign = (body: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const ci = (extra: Record<string, unknown> = {}) => JSON.stringify({ action: 'completed', workflow_run: { name: 'CI', conclusion: 'success', head_branch: 'main', event: 'push', ...extra } });
const hook = (body: string, headers: Record<string, string>): AppRequest => ({ method: 'POST', pathname: '/api/hooks/deploy', headers: { 'content-type': 'application/json', ...headers }, body });

test('the deploy webhook does not exist without a secret', () => {
  const { deps } = setup();
  assert.equal(handle(hook(ci(), { 'x-github-event': 'workflow_run', 'x-hub-signature-256': sign(ci()) }), deps).status, 404);
});

test('the deploy webhook needs a valid signature, and only a green CI run on main triggers a deploy', () => {
  const { deps } = setup();
  let triggered = 0;
  const armed: AppDeps = { ...deps, deployHook: { secret: SECRET, trigger: () => void triggered++ } };
  const send = (body: string, event: string, signature = sign(body)) => handle(hook(body, { 'x-github-event': event, 'x-hub-signature-256': signature }), armed);

  assert.equal(send(ci(), 'workflow_run', 'sha256=00').status, 401, 'a wrong signature is refused');
  assert.equal(send(ci(), 'workflow_run', sign(ci(), 'other-secret')).status, 401);
  assert.equal(handle(hook(ci(), { 'x-github-event': 'workflow_run' }), armed).status, 401, 'no signature at all');
  assert.equal(triggered, 0);

  assert.deepEqual(JSON.parse(send('{"zen":"x"}', 'ping').body ?? ''), { decision: 'ping' });
  assert.equal(JSON.parse(send(ci({ conclusion: 'failure' }), 'workflow_run').body ?? '').decision, 'ignore');
  assert.equal(JSON.parse(send(ci({ head_branch: 'feature' }), 'workflow_run').body ?? '').decision, 'ignore');
  assert.equal(JSON.parse(send(ci({ event: 'pull_request' }), 'workflow_run').body ?? '').decision, 'ignore');
  assert.equal(JSON.parse(send(ci({ name: 'Other' }), 'workflow_run').body ?? '').decision, 'ignore');
  assert.equal(JSON.parse(send(ci(), 'push').body ?? '').decision, 'ignore');
  assert.equal(triggered, 0);

  const ok = send(ci(), 'workflow_run');
  assert.deepEqual([ok.status, JSON.parse(ok.body ?? '').decision, triggered], [202, 'deploy', 1]);
  assert.equal(send('not json', 'workflow_run').status, 400);
  assert.equal(handle({ ...hook(ci(), {}), method: 'GET' }, armed).status, 405);
});

test('signature and decision helpers, and the debounce', () => {
  assert.equal(validSignature('body', sign('body'), SECRET), true);
  assert.equal(validSignature('body', sign('body'), ''), false, 'an empty secret never validates');
  assert.equal(validSignature('body', undefined, SECRET), false);
  assert.equal(validSignature('body', 'sha256=zz', SECRET), false);
  assert.equal(decide('workflow_run', null), 'ignore');
  let clock = 1_000_000;
  const gate = new Debounce(10_000, () => clock);
  assert.deepEqual([gate.allow(), gate.allow()], [true, false]);
  clock += 10_001;
  assert.equal(gate.allow(), true);
});

test('the chat needs a session, answers through a deferred result, and takes one question at a time', async () => {
  const { deps, code } = setup();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const analyst: NonNullable<AppDeps['analyst']> = async (input) => {
    await gate;
    return { conversationId: 1, answer: `eco: ${input.question}`, steps: [], model: 'm', costUsd: 0, stoppedBy: null, messageId: 1, changes: [] };
  };
  const armed: AppDeps = { ...deps, analyst };
  assert.equal(handle(post('/api/chat', { question: 'oi' }), armed).status, 401);
  const login = handle(post('/api/auth/login', { password: PASSWORD, code: code() }), armed);
  const cookie = cookieOf(login.headers['Set-Cookie']);
  const send = (payload: unknown) => handle(post('/api/chat', payload, { cookie }), armed);

  assert.equal(handle(post('/api/chat', { question: 'oi' }, { cookie }), deps).status, 503, 'no analyst, no chat');
  assert.equal(send({ question: '   ' }).status, 400);

  const first = send({ question: 'quanto gastei?' });
  assert.ok(first.deferred);
  const running = first.deferred();
  assert.equal(send({ question: 'outra' }).status, 429, 'a second question waits for the first');
  release();
  const done = await running;
  assert.equal(done.status, 200);
  assert.equal(JSON.parse(done.body ?? '').answer, 'eco: quanto gastei?');
  assert.ok(send({ question: 'agora pode' }).deferred, 'free again once the first is done');
  assert.deepEqual(JSON.parse(handle(get('/api/chat/status', { cookie }), armed).body ?? ''), { available: true });
});

test('the version route tells what is running, and checking for a new version needs a recent sign-in and is rate limited', () => {
  const { deps, code } = setup();
  let asked = 0;
  const armed: AppDeps = { ...deps, version: 'abc1234', startedAt: '2026-10-29T16:24:00.000Z', deployNow: () => (asked++ === 0) };
  assert.equal(handle(get('/api/version'), armed).status, 401);
  const cookie = cookieOf(handle(post('/api/auth/login', { password: PASSWORD, code: code() }), armed).headers['Set-Cookie']);
  assert.deepEqual(JSON.parse(handle(get('/api/version', { cookie }), armed).body ?? ''), { version: 'abc1234', startedAt: '2026-10-29T16:24:00.000Z', canDeploy: true });
  assert.equal(handle(post('/api/deploy/check', {}, { cookie }), deps).status, 503, 'not under the deploy service');
  assert.equal(handle(post('/api/deploy/check', {}, { cookie }), armed).status, 202);
  assert.equal(handle(post('/api/deploy/check', {}, { cookie }), armed).status, 429, 'asked again too soon');
  assert.equal(handle(get('/api/deploy/check', { cookie }), armed).status, 405);
});

function signedIn() {
  const { deps, code } = setup();
  const login = handle(post('/api/auth/login', { password: PASSWORD, code: code() }), deps);
  return { deps, cookie: cookieOf(login.headers['Set-Cookie']) };
}

test('asking to follow a refresh at Meu Pluggy needs a session and an observer', () => {
  const { deps, cookie } = signedIn();
  assert.equal(handle(post('/api/sources/watch', {}), deps).status, 401);
  assert.equal(handle(post('/api/sources/watch', {}, { cookie }), deps).status, 503, 'nothing watches the source');
  const watching = { ...deps, watchSources: () => ({ until: '2026-10-29T16:34:00.000Z' }) };
  const reply = handle(post('/api/sources/watch', {}, { cookie }), watching);
  assert.equal(reply.status, 202);
  assert.deepEqual(JSON.parse(reply.body as string), { until: '2026-10-29T16:34:00.000Z' });
  assert.equal(handle(get('/api/sources/watch', { cookie }), watching).status, 405);
});

test('the chat conversation list, the card bills and the bill check are served to a session', () => {
  const { deps, cookie } = signedIn();
  assert.equal(handle(get('/api/chat/conversations'), deps).status, 401);
  assert.deepEqual(JSON.parse(handle(get('/api/chat/conversations', { cookie }), deps).body as string), { items: [] });
  assert.equal(handle(get('/api/cards/bills', { cookie }), deps).status, 200);
  assert.equal(handle(get('/api/bill-check', { cookie }), deps).status, 200);
  assert.equal(handle({ ...get('/api/chat', { cookie }), method: 'GET' }, deps).status, 405);
});

test('the backup needs a recent sign-in and a passphrase of at least 12 characters', () => {
  const { deps, cookie } = signedIn();
  assert.equal(handle(post('/api/backup', { passphrase: 'long enough passphrase' }), deps).status, 401);
  const noBackup = handle(post('/api/backup', { passphrase: 'long enough passphrase' }, { cookie }), deps);
  assert.equal(noBackup.status, 503);
  const withBackup = { ...deps, backup: (p: string) => Buffer.from(`copy:${p.length}`) };
  assert.equal(handle(post('/api/backup', { passphrase: 'short' }, { cookie }), withBackup).status, 400);
  assert.equal(handle({ ...get('/api/backup', { cookie }), method: 'GET' }, withBackup).status, 405);
  const ok = handle(post('/api/backup', { passphrase: 'long enough passphrase' }, { cookie }), withBackup);
  assert.equal(ok.status, 200);
  assert.match(ok.headers['Content-Disposition'] ?? '', /gmf-backup-2026-10-27/);
});

test('a backup that takes time is sent when it is ready, and a failing one answers with an error', async () => {
  const { deps, cookie } = signedIn();
  const slow = handle(post('/api/backup', { passphrase: 'long enough passphrase' }, { cookie }), { ...deps, backup: async () => Buffer.from('packed') });
  assert.equal(typeof slow.deferred, 'function');
  const done = await slow.deferred!();
  assert.equal(done.status, 200);
  assert.deepEqual(done.bytes, Buffer.from('packed'));
  assert.match(done.headers['Content-Disposition'] ?? '', /gmf-backup-2026-10-27/);
  const failing = handle(post('/api/backup', { passphrase: 'long enough passphrase' }, { cookie }), { ...deps, backup: async () => { throw new Error('disk full'); } });
  assert.equal((await failing.deferred!()).status, 500);
});

test('failed sign-ins from one address lock that address and leave another free', () => {
  const { deps, code } = setup();
  const attempt = (ip: string, password: string) => handle(post('/api/auth/login', { password, code: code() }, { 'x-forwarded-for': `1.1.1.1, ${ip}` }), deps);
  for (let i = 0; i < 5; i++) assert.equal(attempt('203.0.113.9', 'wrong password!!').status, 401);
  assert.equal(attempt('203.0.113.9', PASSWORD).status, 429);
  assert.equal(attempt('198.51.100.7', PASSWORD).status, 200);
});

test('the reset route needs a recent sign-in, takes soft or hard, and 409s while one is running', () => {
  const { deps, cookie } = signedIn();
  assert.equal(handle(get('/api/reset'), deps).status, 401);
  assert.deepEqual(JSON.parse(handle(get('/api/reset', { cookie }), deps).body as string), { available: false });
  assert.equal(handle(post('/api/reset', { mode: 'soft' }, { cookie }), deps).status, 503);
  const calls: string[] = [];
  let busy = false;
  const armed = { ...deps, resetter: { state: () => ({ running: busy, mode: null, step: null, startedAt: null, finishedAt: null, result: null, summary: null, error: null }), start: (mode: 'soft' | 'hard') => (busy ? { started: false as const, reason: 'busy' } : (calls.push(mode), (busy = true), { started: true as const })) } };
  assert.equal(handle(post('/api/reset', { mode: 'both' }, { cookie }), armed).status, 400);
  assert.equal(handle(post('/api/reset', { mode: 'hard' }, { cookie }), armed).status, 202);
  assert.equal(handle(post('/api/reset', { mode: 'soft' }, { cookie }), armed).status, 409);
  assert.deepEqual(calls, ['hard']);
  assert.equal(handle(post('/api/reset', { mode: 'soft' }), armed).status, 401);
});

test('asking a source to list its connections again needs a session and answers 503 when nothing can do it', () => {
  const { deps, cookie } = signedIn();
  assert.equal(handle(post('/api/sources/check', { sourceId: 'auvp' }), deps).status, 401);
  assert.equal(handle(post('/api/sources/check', { sourceId: 'auvp' }, { cookie }), deps).status, 503);
  const asked: string[] = [];
  const armed = { ...deps, checkSource: (id: string) => (asked.includes(id) ? false : (asked.push(id), true)) };
  assert.equal(handle(post('/api/sources/check', { sourceId: 'auvp' }, { cookie }), armed).status, 202);
  assert.equal(handle(post('/api/sources/check', { sourceId: 'auvp' }, { cookie }), armed).status, 429);
  assert.deepEqual(asked, ['auvp']);
});

test('the connections are listed, changed and removed only with a recent sign-in', () => {
  const { deps, cookie } = signedIn();
  const item = '44444444-4444-4444-8444-444444444444';
  assert.equal(handle(get('/api/connections'), deps).status, 401);
  assert.equal(handle(post('/api/connections', { sourceId: 'pluggy', itemId: item, label: 'Banco A' }), deps).status, 401);
  assert.equal(handle(post('/api/connections', { sourceId: 'pluggy', itemId: 'x', label: 'Banco A' }, { cookie }), deps).status, 400);
  assert.equal(handle(post('/api/connections', { sourceId: 'pluggy', itemId: item, label: 'Banco A' }, { cookie }), deps).status, 200);
  assert.equal(handle(post('/api/connections', { sourceId: 'pluggy', itemId: item, label: 'Banco A' }, { cookie }), deps).status, 409);
  assert.equal(handle(post('/api/connections/update', { sourceId: 'pluggy', itemId: item, label: 'Banco B', enabled: false }, { cookie }), deps).status, 200);
  const list = JSON.parse(handle(get('/api/connections', { cookie }), deps).body as string);
  assert.deepEqual(list.connections, [{ sourceId: 'pluggy', itemId: item, label: 'Banco B', enabled: false, listed: null, saved: true, use: { accounts: true, cards: true, investments: true, loans: true }, name: null, institutionKey: 'banco b', products: { accounts: [], positions: [], loans: [] }, lastReadAt: null }]);
  assert.equal(handle(post('/api/connections/remove', { sourceId: 'pluggy', itemId: item }, { cookie }), deps).status, 200);
  assert.equal(handle(post('/api/connections/remove', { sourceId: 'pluggy', itemId: item }, { cookie }), deps).status, 404);
});

test('the AI options route exists only when the process supports it, and saving needs a sign-in', () => {
  const { deps, cookie } = signedIn();
  assert.equal(handle(get('/api/ai/settings', { cookie }), deps).status, 404);
  const saved: Array<Record<string, unknown>> = [];
  const armed = { ...deps, aiOptions: { view: () => ({ saved: saved.length }), save: (input: Record<string, unknown>) => (input.model === 'bad' ? { ok: false as const, status: 400, error: 'model' } : (saved.push(input), { ok: true as const })) } };
  assert.equal(handle(get('/api/ai/settings'), armed).status, 401);
  assert.equal(handle(post('/api/ai/settings', { model: 'a/b' }), armed).status, 401);
  assert.equal(handle(post('/api/ai/settings', { model: 'bad' }, { cookie }), armed).status, 400);
  const out = handle(post('/api/ai/settings', { model: 'a/b' }, { cookie }), armed);
  assert.equal(out.status, 200);
  assert.deepEqual(JSON.parse(out.body as string), { saved: 1 });
});

test('the chat and the categorizer answer 503 while the owner has the AI switched off', () => {
  const { deps, cookie } = signedIn();
  let on = true;
  const armed = { ...deps, aiEnabled: () => on, analyst: async () => ({ conversationId: 1, answer: 'x', changes: [] }) as never, categorize: async () => ({}) as never };
  assert.deepEqual(JSON.parse(handle(get('/api/chat/status', { cookie }), armed).body as string), { available: true });
  on = false;
  assert.deepEqual(JSON.parse(handle(get('/api/chat/status', { cookie }), armed).body as string), { available: false });
  assert.equal(handle(post('/api/chat', { question: 'oi' }, { cookie }), armed).status, 503);
  assert.equal(handle(post('/api/ai/run', { scope: 'pending' }, { cookie }), armed).status, 503);
});
