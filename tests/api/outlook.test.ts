import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { outlook } from '../../src/api/outlook.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { cards } from '../../src/api/views.ts';
import { toolByName } from '../../src/ai/analyst-tools.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
// Wednesday 14 October 2026: the month ends on the 31st, 18 days left counting today.
const NOW = new Date('2026-10-14T15:00:00Z');
const T = NOW.toISOString();

const account = (id: string, kind: CanonicalAccount['kind'], balance: number, extra: Partial<CanonicalAccount> = {}): CanonicalAccount => ({
  id, institution: id === 'cardA' ? 'Alfa' : id === 'cardB' ? 'Beta' : 'Banco', kind, name: id, last4: null, balanceSourceId: 'pluggy', balance, balanceAsOf: T, creditLimit: null, availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [{ sourceId: 'pluggy', externalId: `ext-${id}`, role: 'member' }], ...extra,
});
const tx = (id: string, description: string, day: string, amount: number, accountId = 'chk', extra: Partial<CanonicalTransaction> = {}): CanonicalTransaction => ({
  id, accountId, occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category: 'Casa e utilidades', state: 'confirmed', sourceIds: ['pluggy'], excluded: false, ...extra,
});
const monthly = (name: string, amount: number, day: string, months = ['05', '06', '07', '08', '09', '10'], accountId = 'chk') => months.map((m) => tx(`${name}-${m}`, name, `2026-${m}-${day}`, amount, accountId));

interface Setup {
  balance?: number;
  bills?: Array<{ card: 'A' | 'B'; due: string; closing: string; total: number }>;
  list?: CanonicalTransaction[];
}

function seeded({ balance = 1_000_000, bills = [], list = [] }: Setup = {}) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account('chk', 'checking', balance), account('cardA', 'credit_card', 0), account('cardB', 'credit_card', 0)], [], T);
  store.upsertSourceBills('pluggy', bills.map((b, i) => ({ externalId: `b${i}`, accountExternalId: `ext-card${b.card}`, dueDate: b.due, closingDate: b.closing, total: b.total, minimumPayment: null })), T);
  store.replaceCanonicalTransactions([tx('start-a', 'Cafe', '2026-07-01', -100, 'cardA'), tx('start-b', 'Cafe', '2026-07-01', -100, 'cardB'), ...list], [], T);
  return store;
}

// Card A closes on the 5th and is due on the 12th. Its September bill was paid; the October one (300,00) was not.
// Card B closes on the 20th and is due on the 28th. Its September bill was paid; the open cycle holds a 120,00 purchase.
const BILLS: Setup['bills'] = [
  { card: 'A', due: '2026-09-12', closing: '2026-09-05', total: 20000 },
  { card: 'A', due: '2026-10-12', closing: '2026-10-05', total: 30000 },
  { card: 'B', due: '2026-09-28', closing: '2026-09-20', total: 15000 },
];

const base = (): CanonicalTransaction[] => [
  tx('a-sep', 'Mercado', '2026-08-20', -20000, 'cardA'),
  tx('a-oct', 'Mercado', '2026-09-20', -30000, 'cardA'),
  tx('pay-a-sep', 'Pagamento recebido', '2026-09-11', 20000, 'cardA', { category: 'Credit card payment' }),
  tx('b-sep', 'Restaurante', '2026-09-10', -15000, 'cardB'),
  tx('pay-b-sep', 'Pagamento recebido', '2026-09-27', 15000, 'cardB', { category: 'Credit card payment' }),
  tx('b-open', 'Livraria', '2026-10-10', -12000, 'cardB'),
];

test('bills of cards that close on different days land on their own due dates, and the paid ones are left out', () => {
  const store = seeded({ bills: BILLS, list: base() });
  const v = outlook(store, NOW);
  assert.equal(v.balance, 1_000_000);
  const bills = v.timeline.filter((e) => e.kind === 'bill');
  // Card A's unpaid October bill is overdue (due the 12th) so it is placed today; card B's open bill is due the 28th.
  assert.deepEqual(bills.map((e) => [e.name, e.day, e.amount, e.late]), [['Fatura Alfa cardA', '2026-10-14', 30000, true], ['Fatura Beta cardB', '2026-10-28', 12000, false]]);
  assert.equal(v.dueOut.bills, 42000);
  // Same definition of "to pay" as the Faturas screen.
  assert.equal(v.dueOut.bills, cards(store, NOW).totals.toPay);
  assert.equal(v.free.value, 1_000_000 - 42000);
  assert.equal(v.firstUncovered, null);
});

test('a bill that was paid does not count, and an overdue one counts today', () => {
  const paid = seeded({ bills: BILLS, list: [...base(), tx('pay-a-oct', 'Pagamento recebido', '2026-10-12', 30000, 'cardA', { category: 'Credit card payment' })] });
  assert.deepEqual(outlook(paid, NOW).timeline.filter((e) => e.kind === 'bill').map((e) => [e.name, e.amount]), [['Fatura Beta cardB', 12000]]);
  const overdue = outlook(seeded({ bills: BILLS, list: base() }), NOW);
  const late = overdue.timeline.find((e) => e.name === 'Fatura Alfa cardA')!;
  assert.equal(late.day, overdue.today);
  assert.equal(late.late, true);
});

test('a bill due after the month ends is shown but is not taken from the free amount', () => {
  const store = seeded({ bills: BILLS, list: [...base(), tx('a-open', 'Farmacia', '2026-10-08', -40000, 'cardA')] });
  const v = outlook(store, NOW);
  // Card A's open cycle closes on the 5th of November and is due on the 12th: after the month.
  const after = v.timeline.filter((e) => e.afterMonth);
  assert.deepEqual(after.map((e) => [e.name, e.day, e.amount]), [['Fatura Alfa cardA', '2026-11-12', 40000]]);
  assert.equal(v.afterMonth.total, 40000);
  assert.equal(v.afterMonth.count, 1);
  assert.equal(v.afterMonth.firstDay, '2026-11-12');
  assert.equal(v.dueOut.bills, 30000 + 12000);
  assert.equal(v.free.value, 1_000_000 - 42000);
});

test('the timeline flags the first payment that the projected balance does not cover, with the cumulative need', () => {
  const store = seeded({ balance: 35000, bills: BILLS, list: base() });
  const v = outlook(store, NOW);
  assert.equal(v.free.value, 35000 - 42000);
  assert.deepEqual(v.timeline.map((e) => [e.name, e.balanceBefore, e.balanceAfter, e.covered, e.shortfall, e.cumulativeOut]), [
    ['Fatura Alfa cardA', 35000, 5000, true, 0, 30000],
    ['Fatura Beta cardB', 5000, -7000, false, 7000, 42000],
  ]);
  assert.equal(v.firstUncovered?.name, 'Fatura Beta cardB');
  assert.deepEqual(v.lowest, { day: '2026-10-28', value: -7000 });
  assert.equal(v.free.perDay, null);
});

test('without registered income the recurring credits are the income, and what already arrived this month is not expected again', () => {
  // Salary on the 20th; rent leaves the account on the 5th, already paid this month; the gym on the 25th is still to come.
  const list = [...base(), ...monthly('SALARIO ACME', 500000, '20', ['05', '06', '07', '08', '09']), ...monthly('ALUGUEL', -150000, '05'), ...monthly('ACADEMIA', -9000, '25', ['05', '06', '07', '08', '09'])];
  const v = outlook(seeded({ bills: BILLS, list }), NOW);
  assert.equal(v.expectedIn.source, 'recurring');
  assert.deepEqual(v.expectedIn.items.map((e) => [e.name, e.day, e.amount]), [['Salario Acme', '2026-10-20', 500000]]);
  assert.deepEqual(v.dueOut.items.filter((e) => e.kind === 'recurring').map((e) => [e.name, e.day, e.amount]), [['Academia', '2026-10-25', 9000]]);
  assert.equal(v.free.value, 1_000_000 + 500000 - 42000 - 9000);
  assert.equal(v.committed.income.amount, 500000);
  assert.equal(v.committed.income.source, 'recurring');
  // The rent is a fixed item (150000) and the gym too (9000): 159000 of 500000.
  assert.equal(v.committed.fixed, 159000);
  assert.equal(v.committed.share, 159000 / 500000);
});

test('registered income wins over the estimate, and with neither the income is unknown instead of invented', () => {
  const store = seeded({ bills: BILLS, list: [...base(), ...monthly('SALARIO ACME', 500000, '20', ['05', '06', '07', '08', '09'])] });
  store.saveIncome({ name: 'Salario', amount: 420000, dayOfMonth: 22, nonBusinessRule: 'previous', fromMonth: null, untilMonth: null }, T);
  const v = outlook(store, NOW);
  assert.equal(v.expectedIn.source, 'registered');
  assert.deepEqual(v.expectedIn.items.map((e) => [e.name, e.day, e.amount]), [['Salario', '2026-10-22', 420000]]);
  assert.equal(v.committed.income.amount, 420000);

  const none = outlook(seeded({ bills: BILLS, list: base() }), NOW);
  assert.equal(none.expectedIn.source, 'none');
  assert.equal(none.expectedIn.total, 0);
  assert.equal(none.committed.income.amount, null);
  assert.equal(none.committed.share, null);
});

test('installments and subscriptions weigh on the committed share', () => {
  const list = [
    ...base(),
    ...monthly('SALARIO ACME', 500000, '20', ['05', '06', '07', '08', '09']),
    ...monthly('NETFLIX.COM', -4590, '08', ['05', '06', '07', '08', '09', '10'], 'cardA').map((t) => ({ ...t, category: 'Assinaturas e streaming' })),
    ...['07', '08', '09', '10'].map((m, i) => tx(`phone-${m}`, 'Celular', `2026-${m}-07`, -10000, 'cardA', { installment: { number: i + 1, total: 6 } })),
  ];
  const v = outlook(seeded({ bills: BILLS, list }), NOW);
  assert.equal(v.committed.subscriptions, 4590);
  assert.equal(v.committed.subscriptionCount, 1);
  assert.ok(v.committed.installments >= 10000, `installments ${v.committed.installments}`);
  assert.equal(v.committed.total, v.committed.installments + 4590 + v.committed.fixed);
  assert.ok(v.committed.share !== null && v.committed.share > 0 && v.committed.share < 1);
  // The subscription is charged on the card, so it is inside the bill and not a separate payment from the account.
  assert.equal(v.dueOut.items.some((e) => e.kind === 'recurring'), false);
});

test('the outlook answers over the API, and the analyst tool shows the same free amount', () => {
  const store = seeded({ bills: BILLS, list: base() });
  const res = apiRoute('GET', '/api/outlook', new URLSearchParams(), store, NOW);
  assert.equal(res?.status, 200);
  const body = res?.body as ReturnType<typeof outlook>;
  assert.equal(body.free.value, 958000);
  assert.equal(apiRoute('POST', '/api/outlook', new URLSearchParams(), store, NOW, '{}')?.status, 405);
  const tool = toolByName.get('outlook')!.run(store, NOW, {}) as { livreParaGastar: { valor: number } };
  assert.equal(tool.livreParaGastar.valor, 9580);
  store.setAccountHidden('cardA', true, T);
  assert.equal(outlook(store, NOW).dueOut.bills, 12000);
});

test('cards on a shared limit show one bill named by the cards and dated by the earliest due date, in the outlook and in the calendar', async () => {
  const { calendar } = await import('../../src/api/calendar.ts');
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  const card = (id: string, last4: string) => account(id, 'credit_card', 200000, { institution: 'Alfa', last4, creditLimit: 500000, availableLimit: 300000, limitGroupId: 'g1' });
  store.replaceCanonicalAccounts([account('chk', 'checking', 1_000_000), card('cardA', '1111'), card('cardB', '2222')], [{ id: 'g1', institution: 'Alfa', creditLimit: 500000, memberIds: ['cardA', 'cardB'] }], T);
  store.upsertSourceBills('pluggy', BILLS.map((b, i) => ({ externalId: `b${i}`, accountExternalId: `ext-card${b.card}`, dueDate: b.due, closingDate: b.closing, total: b.total, minimumPayment: null })), T);
  store.replaceCanonicalTransactions([tx('start-a', 'Cafe', '2026-07-01', -100, 'cardA'), tx('start-b', 'Cafe', '2026-07-01', -100, 'cardB'), ...base().filter((t) => t.accountId !== 'cardB' || t.id === 'b-sep' || t.id === 'pay-b-sep'), tx('pay-a-oct', 'Pagamento recebido', '2026-10-12', 30000, 'cardA', { category: 'Credit card payment' })], [], T);
  // Card A's open bill is due on 12/11 (after the month); card B's on 28/10 (inside it): the group bill takes the earlier one.
  const v = outlook(store, NOW);
  const bills = v.timeline.filter((e) => e.kind === 'bill');
  assert.equal(bills.length, 1);
  assert.deepEqual([bills[0]!.name, bills[0]!.day, bills[0]!.afterMonth], ['Fatura Alfa, limite compartilhado 1111 + 2222', '2026-10-28', false]);
  assert.equal(v.dueOut.bills, bills[0]!.amount);
  const projected = calendar(store, '2026-10', NOW).days.find((d) => d.day === '2026-10-28')!.projected;
  assert.deepEqual(projected.map((p) => [p.name, p.amount, p.kind]), [[bills[0]!.name, bills[0]!.amount, 'bill']]);
});

test('the calendar and the outlook project the same income and the same balance at the end of the month', async () => {
  const { calendar } = await import('../../src/api/calendar.ts');
  // A recurring salary of 5.000,00 on the 20th and a registered income of 4.200,00 on the 22nd: both views use the registered one.
  const store = seeded({ bills: BILLS, list: [...base(), ...monthly('SALARIO ACME', 500000, '20', ['05', '06', '07', '08', '09'])] });
  store.saveIncome({ name: 'Salario', amount: 420000, dayOfMonth: 22, nonBusinessRule: 'previous', fromMonth: null, untilMonth: null }, T);
  const v = outlook(store, NOW);
  const days = calendar(store, '2026-10', NOW).days;
  const incomes = days.flatMap((d) => d.projected.filter((p) => p.direction === 'in').map((p) => [d.day, p.name, p.amount]));
  assert.deepEqual(incomes, [['2026-10-22', 'Salario', 420000]]);
  assert.equal(days[days.length - 1]!.balance, v.free.value);
});

const incomes = (store: ReturnType<typeof seeded>, now: Date) => outlook(store, now).expectedIn.items.map((e) => [e.day, e.name, e.amount, e.note, e.late]);
const register = (store: ReturnType<typeof seeded>, name: string, amount: number, dayOfMonth: number, nonBusinessRule: 'previous' | 'next' | 'keep' = 'previous') => store.saveIncome({ name, amount, dayOfMonth, nonBusinessRule, fromMonth: null, untilMonth: null }, T);

test('registered income on a weekend or holiday moves by its rule, in the outlook and in the calendar', async () => {
  const { calendar } = await import('../../src/api/calendar.ts');
  // 10/10/2026 is a Saturday and 25/10/2026 a Sunday.
  const monday = new Date('2026-10-05T15:00:00Z');
  const store = seeded();
  register(store, 'Salario A', 410000, 10);
  register(store, 'Salario B', 198750, 25);
  assert.deepEqual(incomes(store, monday), [['2026-10-09', 'Salario A', 410000, 'antecipado: dia 10 cai no sábado', false], ['2026-10-23', 'Salario B', 198750, 'antecipado: dia 25 cai no domingo', false]]);
  const projected = calendar(store, '2026-10', monday).days.flatMap((d) => d.projected.map((p) => [d.day, p.name, p.note]));
  assert.deepEqual(projected, [['2026-10-09', 'Salario A', 'antecipado: dia 10 cai no sábado'], ['2026-10-23', 'Salario B', 'antecipado: dia 25 cai no domingo']]);

  const next = seeded();
  register(next, 'Salario A', 410000, 10, 'next');
  // The Monday after (12/10) is a holiday, so the payment goes to the 13th.
  assert.deepEqual(incomes(next, monday), [['2026-10-13', 'Salario A', 410000, 'adiado: dia 10 cai no sábado', false]]);
  const keep = seeded();
  register(keep, 'Salario A', 410000, 10, 'keep');
  assert.deepEqual(incomes(keep, monday), [['2026-10-10', 'Salario A', 410000, undefined, false]]);

  // Christmas 2026 is a Friday holiday.
  const december = seeded();
  register(december, 'Salario A', 410000, 25);
  assert.deepEqual(incomes(december, new Date('2026-12-01T15:00:00Z')), [['2026-12-24', 'Salario A', 410000, 'antecipado: dia 25 cai no feriado (Natal)', false]]);
});

test('a credit posted the day after the payment day, or a few days before it, is the payment and is not expected again', () => {
  const tenth = new Date('2026-11-11T15:00:00Z');
  const pay = (id: string, day: string, amount: number, extra: Partial<CanonicalTransaction> = {}) => tx(id, 'Salario ACME', day, amount, 'chk', { category: 'Salario', ...extra });
  const setup = (list: CanonicalTransaction[]) => {
    const store = seeded({ list });
    register(store, 'Salario A', 410000, 10);
    register(store, 'Salario B', 198750, 25);
    return store;
  };
  // Nothing posted yet on the 11th: the 10th payment can still come this morning, so it stays expected and is marked late.
  assert.deepEqual(incomes(setup([]), tenth).map((e) => [e[0], e[4]]), [['2026-11-10', true], ['2026-11-25', false]]);
  // Posted on the 11th, a day after the payment day: it is in the balance.
  assert.deepEqual(incomes(setup([pay('s1', '2026-11-11', 410000)]), tenth).map((e) => e[0]), ['2026-11-25']);
  // Within 10% of the registered amount counts; far from it does not; a card payment or an own transfer is not income.
  assert.deepEqual(incomes(setup([pay('s2', '2026-11-11', 380000)]), tenth).map((e) => e[0]), ['2026-11-25']);
  assert.deepEqual(incomes(setup([pay('s3', '2026-11-11', 250000)]), tenth).map((e) => e[0]), ['2026-11-10', '2026-11-25']);
  assert.deepEqual(incomes(setup([pay('s4', '2026-11-11', 410000, { category: 'Credit card payment' })]), tenth).map((e) => e[0]), ['2026-11-10', '2026-11-25']);
  // A credit from before the window, last month's salary, does not settle this month's.
  assert.deepEqual(incomes(setup([pay('s5', '2026-10-09', 410000)]), tenth).map((e) => e[0]), ['2026-11-10', '2026-11-25']);
});

test('a salary that arrived days before its day is not expected again, and one credit settles one payment', () => {
  const early = new Date('2026-10-08T15:00:00Z');
  const store = seeded({ list: [tx('s1', 'Salario ACME', '2026-10-07', 410000, 'chk', { category: 'Salario' })] });
  register(store, 'Salario A', 410000, 10);
  register(store, 'Salario B', 198750, 25);
  assert.deepEqual(incomes(store, early).map((e) => e[0]), ['2026-10-23']);
  // Two registered incomes of the same amount on the same day need two credits.
  const twin = seeded({ list: [tx('r1', 'Aluguel recebido', '2026-10-05', 150000, 'chk', { category: 'Renda' })] });
  register(twin, 'Aluguel A', 150000, 5);
  register(twin, 'Aluguel B', 150000, 6);
  assert.deepEqual(incomes(twin, new Date('2026-10-05T15:00:00Z')).map((e) => [e[0], e[1]]), [['2026-10-06', 'Aluguel B']]);
});

test('a detected monthly credit lands on the business day before a weekend, and a credit that already came under another name settles it', () => {
  // Salary on the 14th; 14/11/2026 is a Saturday.
  const salary = monthly('SALARIO ACME', 500000, '14');
  const monday = new Date('2026-11-02T15:00:00Z');
  const detected = seeded({ list: salary });
  assert.deepEqual(incomes(detected, monday), [['2026-11-13', 'Salario Acme', 500000, 'antecipado: dia 14 cai no sábado', false]]);
  const view = outlook(detected, monday);
  assert.equal(view.expectedIn.source, 'recurring');
  // The same amount posted on the 9th by a payer with another name: it is this month's salary. Off by a cent, it is not (a fixed amount has to match).
  const later = new Date('2026-11-10T15:00:00Z');
  const paid = seeded({ list: [...salary, tx('folha', 'FOLHA ACME', '2026-11-09', 500000)] });
  assert.deepEqual(incomes(paid, later), []);
  const other = seeded({ list: [...salary, tx('folha', 'FOLHA ACME', '2026-11-09', 500001)] });
  assert.deepEqual(incomes(other, later).map((e) => e[0]), ['2026-11-13']);
});

test('the safe amount is the lowest balance of the month, so a credit that comes after a payment does not make up for it', () => {
  // 400,00 in the account, the 300,00 bill is due today, the salary comes on the 20th and the 120,00 bill on the 28th.
  const list = [...base(), ...monthly('SALARIO ACME', 500000, '20', ['05', '06', '07', '08', '09'])];
  const v = outlook(seeded({ balance: 40000, bills: BILLS, list }), NOW);
  assert.equal(v.free.value, 40000 + 500000 - 42000);
  assert.deepEqual([v.free.safe.value, v.free.safe.day, v.free.safe.until], [10000, '2026-10-14', '2026-10-31']);
  // Short before the salary: the final balance is positive but the account goes negative first.
  const short = outlook(seeded({ balance: 20000, bills: BILLS, list }), NOW);
  assert.ok(short.free.value > 0);
  assert.deepEqual([short.free.safe.value, short.free.safe.day, short.free.safe.until], [-10000, '2026-10-14', '2026-10-14']);
});

test('with nothing coming or going the safe amount is the balance, and it is never above the final one', () => {
  const idle = outlook(seeded({ balance: 70000 }), NOW);
  assert.deepEqual([idle.free.value, idle.free.safe.value, idle.free.safe.day], [70000, 70000, '2026-10-14']);
  // A payment late in the month lowers it to the final balance when no credit follows.
  const store = seeded({ bills: BILLS, list: base() });
  const v = outlook(store, NOW);
  assert.ok(v.free.safe.value <= v.free.value);
  assert.equal(v.free.safe.value, v.free.value);
  assert.equal(v.free.safe.day, '2026-10-28');
});

test('the safe amount holds until the day before the first payment the balance cannot cover', () => {
  // 400,00 now, the 300,00 bill today leaves 100,00, and the 120,00 bill on the 28th would take the account below zero.
  const v = outlook(seeded({ balance: 40000, bills: BILLS, list: base() }), NOW);
  assert.equal(v.timeline.find((e) => !e.covered)?.day, '2026-10-28');
  assert.deepEqual([v.free.safe.value, v.free.safe.day, v.free.safe.until], [10000, '2026-10-14', '2026-10-27']);
  assert.equal(v.free.value, 40000 - 42000);
});
