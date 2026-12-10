import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { calendar } from '../../src/api/calendar.ts';
import { commitmentsView, createCommitment, deleteCommitment, updateCommitment } from '../../src/api/commitments.ts';
import { outlook } from '../../src/api/outlook.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
// Wednesday 14 October 2026.
const NOW = new Date('2026-10-14T15:00:00Z');
const T = NOW.toISOString();

const account = (id: string, kind: CanonicalAccount['kind'], balance: number): CanonicalAccount => ({
  id, institution: 'Banco', kind, name: id, last4: null, balanceSourceId: 'pluggy', balance, balanceAsOf: T, creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [{ sourceId: 'pluggy', externalId: `ext-${id}`, role: 'member' }],
});
const tx = (id: string, description: string, day: string, amount: number, accountId = 'chk'): CanonicalTransaction => ({
  id, accountId, occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category: null, state: 'confirmed', sourceIds: ['pluggy'], excluded: false,
});

function seeded(list: CanonicalTransaction[] = []) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account('chk', 'checking', 1_000_000), account('sav', 'savings', 0), account('card', 'credit_card', 0)], [], T);
  store.replaceCanonicalTransactions(list, [], T);
  return store;
}
const add = (store: ReturnType<typeof seeded>, body: Record<string, unknown>) => createCommitment(store, { day: '2026-10-20', amount: 15000, description: 'Conta de luz', ...body }, NOW);
const states = (store: ReturnType<typeof seeded>) => commitmentsView(store, NOW).items.map((i) => `${i.description}:${i.state}`);

test('a commitment is validated', () => {
  const store = seeded();
  const bad = (body: Record<string, unknown>) => add(store, body);
  assert.equal(bad({ amount: 0 }).ok, false);
  assert.equal(bad({ amount: 12.5 }).ok, false);
  assert.equal(bad({ amount: -100 }).ok, false);
  assert.equal(bad({ day: '2026-02-30' }).ok, false);
  assert.equal(bad({ day: '2026-08-01' }).ok, false, 'more than a month in the past');
  assert.equal(bad({ day: '2031-01-01' }).ok, false, 'too far ahead');
  assert.equal(bad({ description: '  ' }).ok, false);
  assert.equal(bad({ direction: 'sideways' }).ok, false);
  assert.equal(bad({ matchText: 'ab' }).ok, false);
  assert.equal(bad({ accountId: 'nope' }).ok, false);
  assert.equal(bad({ accountId: 'card' }).ok, false, 'a card is paid through its bill');
  assert.equal(add(store, { accountId: 'chk', category: 'Casa e utilidades' }).ok, true);
  assert.equal(commitmentsView(store, NOW).items.length, 1);
  assert.deepEqual(commitmentsView(store, NOW).accounts.map((a) => a.id), ['chk', 'sav']);
});

test('an open commitment lowers what is free to spend and shows on its day in the calendar', () => {
  const store = seeded();
  const before = outlook(store, NOW).free.value;
  add(store, {});
  const v = outlook(store, NOW);
  assert.equal(v.free.value, before - 15000);
  assert.equal(v.dueOut.commitments, 15000);
  assert.equal(v.dueOut.recurring, 0, 'it is not counted as a fixed bill');
  const event = v.timeline.find((e) => e.kind === 'commitment');
  assert.deepEqual([event?.day, event?.name, event?.late], ['2026-10-20', 'Conta de luz', false]);
  const day = calendar(store, '2026-10', NOW).days.find((d) => d.day === '2026-10-20');
  assert.deepEqual(day?.projected.map((p) => [p.kind, p.amount, p.direction]), [['commitment', 15000, 'out']]);
  assert.equal(day?.balance, 1_000_000 - 15000);
});

test('an expected receipt adds to what is coming', () => {
  const store = seeded();
  add(store, { direction: 'in', description: 'Restituição', amount: 80000, day: '2026-10-25' });
  const v = outlook(store, NOW);
  assert.equal(v.expectedIn.total, 80000);
  assert.equal(v.free.value, 1_000_000 + 80000);
});

test('a real transaction of about the same amount takes its place, and the commitment stops counting', () => {
  const store = seeded([tx('t1', 'ENEL DISTRIB DEBITO AUTOMATICO', '2026-10-21', -15400)]);
  add(store, {});
  const view = commitmentsView(store, NOW);
  assert.equal(view.items[0]?.state, 'fulfilled');
  assert.equal(view.items[0]?.fulfilledBy?.id, 't1');
  assert.equal(outlook(store, NOW).dueOut.commitments, 0);
  assert.equal(calendar(store, '2026-10', NOW).days.find((d) => d.day === '2026-10-20')?.projected.length, 0);
});

test('a transaction outside the days, the amount or the direction does not take its place', () => {
  const store = seeded([
    tx('far', 'Luz', '2026-10-31', -15000),
    tx('big', 'Luz', '2026-10-20', -30000),
    tx('credit', 'Luz', '2026-10-20', 15000),
    tx('card', 'Luz', '2026-10-20', -15000, 'card'),
  ]);
  add(store, {});
  assert.deepEqual(states(store), ['Conta de luz:upcoming']);
});

test('with a text to look for, the amount may differ, and the text must be in the description', () => {
  const store = seeded([tx('a', 'PAGTO BOLETO CONDOMINIO', '2026-10-19', -52000), tx('b', 'PAGTO BOLETO ESCOLA', '2026-10-20', -45000)]);
  add(store, { description: 'Condomínio', amount: 45000, matchText: 'condominio' });
  const [item] = commitmentsView(store, NOW).items;
  assert.equal(item?.state, 'fulfilled');
  assert.equal(item?.fulfilledBy?.id, 'a');
});

test('one transaction takes the place of only one commitment, the closest in day', () => {
  const store = seeded([tx('t1', 'Luz', '2026-10-21', -15000)]);
  add(store, { day: '2026-10-18', description: 'Luz A' });
  add(store, { day: '2026-10-21', description: 'Luz B' });
  assert.deepEqual(states(store), ['Luz A:upcoming', 'Luz B:fulfilled']);
});

test('one that did not show up is late and still owed today, then stops counting after a month', () => {
  const store = seeded();
  add(store, { day: '2026-10-10' });
  const late = outlook(store, NOW);
  const event = late.timeline.find((e) => e.kind === 'commitment');
  assert.deepEqual([event?.day, event?.late], ['2026-10-14', true]);
  assert.deepEqual(states(store), ['Conta de luz:late']);
  const much = new Date('2026-11-20T15:00:00Z');
  assert.equal(commitmentsView(store, much).items[0]?.state, 'expired');
  assert.equal(outlook(store, much).dueOut.commitments, 0);
});

test('cancelling, editing and deleting a commitment', () => {
  const store = seeded();
  const created = add(store, {});
  assert.equal(created.ok, true);
  const id = (created as { value: { id: number } }).value.id;
  assert.equal(updateCommitment(store, id, { amount: 20000, day: '2026-10-22' }, NOW).ok, true);
  assert.equal(outlook(store, NOW).dueOut.commitments, 20000);
  assert.equal(updateCommitment(store, id, { cancelled: true }, NOW).ok, true);
  assert.deepEqual(states(store), ['Conta de luz:cancelled']);
  assert.equal(outlook(store, NOW).dueOut.commitments, 0);
  assert.equal(updateCommitment(store, id, { cancelled: false }, NOW).ok, true);
  assert.equal(updateCommitment(store, 999, {}, NOW).ok, false);
  assert.equal(deleteCommitment(store, id).ok, true);
  assert.equal(deleteCommitment(store, id).ok, false);
  assert.equal(commitmentsView(store, NOW).items.length, 0);
});

test('a commitment already past can be edited without moving its day', () => {
  const store = seeded();
  const created = add(store, { day: '2026-09-20' }) as { ok: boolean };
  assert.equal(created.ok, true);
  const id = store.listCommitments()[0]!.id;
  assert.equal(updateCommitment(store, id, { amount: 16000 }, NOW).ok, true);
  assert.equal(store.listCommitments()[0]?.day, '2026-09-20');
});
