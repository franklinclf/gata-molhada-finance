import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { calendar } from '../../src/api/calendar.ts';
import { outlook } from '../../src/api/outlook.ts';
import { detectRecurring, linkRecurring, paymentCandidates } from '../../src/api/recurring.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-09-20T15:00:00Z');
const T = NOW.toISOString();

const account: CanonicalAccount = { id: 'chk', institution: 'Banco', kind: 'checking', name: 'chk', last4: null, balanceSourceId: 'pluggy', balance: 500000, balanceAsOf: T, creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [] };
const tx = (id: string, description: string, day: string, amount: number): CanonicalTransaction => ({
  id, accountId: 'chk', occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category: 'Casa e utilidades', state: 'confirmed', sourceIds: [], excluded: false,
});
const monthly = (name: string, amount: number, day: string) => [5, 6, 7, 8].map((m) => tx(`${name}-${m}`, name, `2026-0${m}-${day}`, amount));

function seeded(list: CanonicalTransaction[]) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account], [], T);
  store.replaceCanonicalTransactions(list, [], T);
  return store;
}

test('linking a payment settles a late expense in the list, the outlook and the calendar, and unlinking brings it back', () => {
  const store = seeded([...monthly('Aluguel', -120000, '03'), tx('pix', 'PIX FULANO', '2026-09-12', -123000), tx('in', 'PIX CICLANO', '2026-09-12', 5000)]);
  const find = () => detectRecurring(store, NOW).find((r) => r.name === 'Aluguel')!;
  assert.equal(find().late, true);
  const owed = () => outlook(store, NOW).timeline.filter((e) => e.name === 'Aluguel').map((e) => e.day);
  assert.deepEqual(owed()[0], '2026-09-20');
  assert.deepEqual(paymentCandidates(store, 'out|aluguel', NOW).map((c) => c.id).filter((id) => !id.startsWith('Aluguel')), ['pix']);

  assert.deepEqual(linkRecurring(store, { key: 'out|aluguel', dayOfMonth: 3, transactionId: 'pix' }, NOW), { ok: true });
  assert.deepEqual([find().late, find().nextDay, find().lastDay, find().amount], [false, '2026-10-03', '2026-09-12', 120000]);
  assert.equal(find().linked?.due, '2026-09-03');
  assert.equal(owed()[0], '2026-10-03');
  assert.deepEqual(calendar(store, '2026-09', NOW).days.flatMap((d) => d.projected).filter((p) => p.name === 'Aluguel'), []);

  assert.deepEqual(linkRecurring(store, { key: 'out|aluguel', dayOfMonth: 3, transactionId: 'pix', linked: false }, NOW), { ok: true });
  assert.deepEqual([find().late, find().linked], [true, null]);
});

test('a late income takes a credit, and only a compatible transaction of a late item can be linked', () => {
  const store = seeded([...monthly('SALARIO ACME', 500000, '04'), tx('cr', 'TED OUTRA EMPRESA', '2026-09-15', 480000), tx('out', 'MERCADO', '2026-09-15', -5000)]);
  const link = (transactionId: string) => linkRecurring(store, { key: 'in|salario acme', dayOfMonth: 4, transactionId }, NOW);
  assert.equal(link('out').ok, false);
  assert.equal(link('cr').ok, true);
  const [salary] = detectRecurring(store, NOW);
  assert.deepEqual([salary?.late, salary?.linked?.name !== undefined], [false, true]);
  assert.ok(salary!.nextDay > '2026-09-20');
  // Not late any more, and the credit is used.
  assert.equal(link('cr').ok, false);
});

test('the routes list candidates and save the link', () => {
  const store = seeded([...monthly('Aluguel', -120000, '03'), tx('pix', 'PIX FULANO', '2026-09-12', -123000)]);
  const found = apiRoute('GET', '/api/recurring/candidates', new URLSearchParams({ key: 'out|aluguel' }), store, NOW);
  assert.equal(found?.status, 200);
  const save = (body: object) => apiRoute('PUT', '/api/recurring/link', new URLSearchParams(), store, NOW, JSON.stringify(body))?.status;
  assert.equal(save({ key: 'out|aluguel', dayOfMonth: 3, transactionId: 'pix' }), 200);
  assert.equal(save({ key: 'nope', transactionId: 'pix' }), 400);
});
