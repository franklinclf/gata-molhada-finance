import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableAgain, billPaymentNote, cellMoney, choiceOf, countNote, currentLabel, cycleCaption, cycleOption, endpoints, estimatedNote, otherCycles, resolveCycle, internalNote, localStamp, recurringWhen, splitZero, tileSums, times, trendChange, trendBadge, deltaChip, nameList, whenAhead } from '../../web/src/pages/page-logic.ts';

const NOW = new Date('2026-11-08T15:00:00Z');

test('times uses the singular for one occurrence', () => {
  assert.equal(times(1), '1 vez');
  assert.equal(times(2), '2 vezes');
});

test('the transaction count says how many refunds sit under their purchase', () => {
  assert.equal(countNote(10, 10), null);
  assert.equal(countNote(1625, 1646), '21 estornos agrupados com a compra');
  assert.equal(countNote(9, 10), '1 estorno agrupado com a compra');
});

test('the totals note names what is not income or spending, and hides the values on request', () => {
  assert.equal(internalNote({ count: 0, income: 0, expense: 0 }, false), null);
  const text = internalNote({ count: 3, income: 20000, expense: 60000 }, false)!;
  assert.match(text, /^3 movimentos fora de renda e gasto: /);
  assert.match(text, /entraram R\$\s?200,00 e saíram R\$\s?600,00\.$/);
  assert.match(internalNote({ count: 1, income: 0, expense: 500 }, false)!, /^1 movimento fora de renda e gasto: saíram R\$\s?5,00\.$/);
  assert.doesNotMatch(internalNote({ count: 3, income: 20000, expense: 60000 }, true)!, /\d,\d\d/);
});

test('a recurring item whose expected day passed says it was expected, not that it is next', () => {
  const r = { dayOfMonth: 22, occurrences: 2, nextDay: '2026-10-22' };
  assert.equal(recurringWhen(r, '2026-11-08'), 'todo dia 22 · 2 vezes · esperada em 22/10, ainda não veio');
  assert.equal(recurringWhen({ ...r, occurrences: 1, nextDay: '2026-11-22' }, '2026-11-08'), 'todo dia 22 · 1 vez · próximo 22/11');
});

test('calendar cells get a short form for thousands', () => {
  assert.deepEqual(cellMoney(383647, false).short, '3,8 mil');
  assert.match(cellMoney(383647, false).full, /^3\.836,47$/);
  assert.deepEqual(cellMoney(4250, false), { full: '42,50', short: '42,50' });
  assert.deepEqual(cellMoney(383647, true), { full: '••', short: '••' });
});

test('accounts with no balance are split from the ones with money; debts and other kinds stay', () => {
  const items = [
    { name: 'a', kind: 'bank', value: 0, liability: false },
    { name: 'b', kind: 'bank', value: 500, liability: false },
    { name: 'c', kind: 'bank', value: 0, liability: true },
    { name: 'd', kind: 'manual', value: 0, liability: false },
  ];
  const { shown, zero } = splitZero(items);
  assert.deepEqual(zero.map((i) => i.name), ['a']);
  assert.deepEqual(shown.map((i) => i.name), ['b', 'c', 'd']);
});

test('instants are written in Brazil time, not in UTC', () => {
  assert.equal(localStamp('2026-11-09T03:40:00Z'), '09/11 00:40');
  assert.equal(whenAhead('2026-11-09T03:40:00Z', NOW), 'amanhã 00:40');
  assert.equal(whenAhead('2026-11-08T21:00:00Z', NOW), 'hoje 18:00');
  assert.equal(whenAhead('2026-11-20T15:00:00Z', NOW), '20/11 12:00');
});

test('endpoints give the first and last value of a chart without axes', () => {
  const e = endpoints(['2026-01-31', '2026-02-28', '2026-03-31'], [100000, 150000, 250000], false)!;
  assert.match(e.from, /^31\/01\/2026: R\$\s?1\.000,00$/);
  assert.match(e.to, /^31\/03\/2026: R\$\s?2\.500,00$/);
  assert.equal(endpoints(['2026-01-31'], [1], false), null);
  assert.doesNotMatch(endpoints(['2026-01-31', '2026-02-28'], [1, 2], true)!.to, /\d,\d\d/);
});

test('the totals of one bill leave out its payment, which would cancel the purchases', () => {
  const sums = { income: 134530, expense: 134530, net: 0 };
  const internal = { count: 1, income: 134530, expense: 0 };
  assert.deepEqual(tileSums(sums, internal, true), { income: 0, expense: 134530, net: -134530 });
  assert.deepEqual(tileSums(sums, internal, false), sums);
  assert.match(billPaymentNote(internal, false)!, /^Pagamento da fatura \(R\$\s?1\.345,30\): na lista, fora das somas\.$/);
  assert.equal(billPaymentNote({ count: 0, income: 0, expense: 0 }, false), null);
  assert.match(billPaymentNote({ count: 2, income: 1000, expense: 500 }, false)!, /^2 pagamentos ligados à fatura .*fora das somas\.$/);
});

test('the trend row compares the month in progress with the whole month before, and flags only a rise', () => {
  assert.equal(trendChange(100, null, false), null, 'no month before');
  assert.equal(trendChange(0, 0, false), null);
  const fromZero = trendChange(5000, 0, false)!;
  assert.match(fromZero.text, /^\+R\$\s?50,00$/);
  assert.equal(fromZero.rising, true);
  const up = trendChange(30000, 20000, false)!;
  assert.match(up.text, /^\+R\$\s?100,00$/);
  assert.equal(up.rising, true);
  const down = trendChange(5000, 20000, false)!;
  assert.match(down.text, /^[-−]R\$\s?150,00$/);
  assert.equal(down.rising, false);
  assert.equal(trendChange(20000, 20000, false)!.text, 'igual');
  assert.doesNotMatch(trendChange(30000, 20000, true)!.text, /\d,\d\d/);
});

test('the trend badge has one shape for every category and only the tone changes', () => {
  assert.deepEqual(trendBadge(0, 0), null);
  assert.deepEqual(trendBadge(4000, 0), { text: 'novo', tone: 'info' });
  assert.deepEqual(trendBadge(12800, 10000), { text: '▲ 28%', tone: 'bad' });
  assert.deepEqual(trendBadge(11100, 10000), { text: '▲ 11%', tone: 'warn' });
  assert.deepEqual(trendBadge(8800, 10000), { text: '▼ 12%', tone: 'muted' });
  assert.deepEqual(trendBadge(10020, 10000), { text: '= média', tone: 'muted' });
});

test('a change chip is red for a rise, green for a fall and mutes a tie', () => {
  assert.equal(deltaChip(2500, false).tone, 'bad');
  assert.match(deltaChip(2500, false).text, /^\+R\$\s?25,00$/);
  assert.equal(deltaChip(-2500, false).tone, 'good');
  assert.equal(deltaChip(0, false).tone, 'muted');
  assert.doesNotMatch(deltaChip(2500, true).text, /25,00/);
});

test('a name list keeps the first names and counts the rest', () => {
  assert.equal(nameList(['A', 'B'], 3), 'A, B');
  assert.equal(nameList(['A', 'B', 'C', 'D', 'E'], 2), 'A, B e mais 3');
});

const BARS = [{ key: '2026-10', current: false }, { key: '2026-11', current: true }, { key: '2026-12', current: false }];

test('the current cycle is the bar flagged current, and nothing is asked for before the bars are known', () => {
  assert.equal(resolveCycle('current', BARS), '2026-11');
  assert.equal(resolveCycle('current', undefined), undefined);
  // No card has an open bill: the current cycle is everything unpaid.
  assert.equal(resolveCycle('current', [{ key: '2026-10', current: false }]), 'open');
  assert.equal(resolveCycle('open', undefined), 'open');
  assert.equal(resolveCycle('2026-10', undefined), '2026-10');
});

test('the current cycle button carries the short name of its month, and the month of the current bill is the button, not a list entry', () => {
  assert.equal(currentLabel('2026-11'), 'Ciclo atual (nov)');
  assert.equal(currentLabel('2026-11', '2026-11-20'), 'Ciclo atual (nov)');
  assert.equal(currentLabel('2026-07', '2026-12-08'), 'Em atraso (jul)');
  assert.equal(currentLabel('open'), 'Ciclo atual');
  assert.equal(currentLabel(undefined), 'Ciclo atual');
  assert.equal(choiceOf('2026-11', '2026-11'), 'current');
  assert.equal(choiceOf('2026-10', '2026-11'), '2026-10');
});

test('the dropdown lists the other cycles, newest first, with no "Em aberto" and not the current one', () => {
  assert.deepEqual(otherCycles(['2026-09', '2026-10', '2026-11'], '2026-11', 'current'), ['2026-10', '2026-09']);
  // A month picked on the chart is listed even when no bill of it is closed yet.
  assert.deepEqual(otherCycles(['2026-10'], '2026-11', '2026-12'), ['2026-12', '2026-10']);
  assert.deepEqual(otherCycles(['2026-10'], '2026-11', 'open'), ['2026-10']);
});

/** Bars as /api/cards/bills sends them on three days of one story: November closed and unpaid, then paid, or past due and unpaid. */
const bar = (key: string, status: string, current: boolean, open = false) => ({ key, status, current, open });
const NOV_CLOSED_UNPAID = [bar('2026-10', 'paid', false), bar('2026-11', 'unpaid', true), bar('2026-12', 'open', false, true)];
const NOV_PAID = [bar('2026-10', 'paid', false), bar('2026-11', 'paid', false), bar('2026-12', 'open', true, true)];
const NOV_PAST_DUE = [bar('2026-10', 'paid', false), bar('2026-11', 'overdue', true), bar('2026-12', 'open', false, true)];
const CLOSED = ['2026-11', '2026-10'];

test('current cycle: a closed bill not paid yet is the current cycle, and the open month moves to "Outros ciclos"', () => {
  assert.equal(resolveCycle('current', NOV_CLOSED_UNPAID), '2026-11');
  assert.equal(currentLabel(resolveCycle('current', NOV_CLOSED_UNPAID)), 'Ciclo atual (nov)');
  assert.deepEqual(otherCycles(CLOSED, '2026-11', 'current', NOV_CLOSED_UNPAID).map((c) => cycleOption(c).label), ['Venc. dez/2026', 'Venc. out/2026']);
  // A click on the open month's bar picks that month, not the current button.
  assert.equal(choiceOf('2026-12', '2026-11'), '2026-12');
});

test('current cycle: after the payment the open month is current and the paid one is listed with the others', () => {
  assert.equal(resolveCycle('current', NOV_PAID), '2026-12');
  assert.equal(currentLabel('2026-12'), 'Ciclo atual (dez)');
  assert.deepEqual(otherCycles(CLOSED, '2026-12', 'current', NOV_PAID), ['2026-11', '2026-10']);
});

test('current cycle: a bill past its due day and unpaid keeps the current cycle', () => {
  assert.equal(resolveCycle('current', NOV_PAST_DUE), '2026-11');
  assert.equal(choiceOf('2026-11', resolveCycle('current', NOV_PAST_DUE)), 'current');
  assert.ok(!otherCycles(CLOSED, '2026-11', 'current', NOV_PAST_DUE).includes('2026-11'));
});

test('the dropdown options are short: "Venc." and the month', () => {
  assert.deepEqual(cycleOption('2026-12'), { value: '2026-12', label: 'Venc. dez/2026' });
});

test('the caption says what each view counts', () => {
  assert.equal(cycleCaption('2026-11', '2026-11-08'), 'Faturas que vencem em novembro');
  assert.equal(cycleCaption('2027-01', '2026-11-08'), 'Faturas que vencem em janeiro de 2027');
  assert.equal(cycleCaption('open', '2026-11-08'), 'Tudo que falta pagar nos cartões');
});

test('the list says how many estimated installments are in its totals', () => {
  assert.equal(estimatedNote({ count: 0, expense: 0 }, false), null);
  assert.match(estimatedNote({ count: 1, expense: 5500 }, false)!, /^1 parcela estimada \(R\$\s?55,00\) nas somas\.$/);
  assert.match(estimatedNote({ count: 3, expense: 5500 }, false)!, /3 parcelas estimadas/);
  assert.doesNotMatch(estimatedNote({ count: 3, expense: 5500 }, true)!, /\d,\d\d/);
});

test('a blocked refresh says when it can be asked again', () => {
  assert.equal(availableAgain('2026-11-08T21:00:00Z', NOW), 'Disponível de novo em 18:00');
  assert.equal(availableAgain('2026-11-09T03:40:00Z', NOW), 'Disponível de novo em amanhã 00:40');
  assert.equal(availableAgain('2026-11-20T15:00:00Z', NOW), 'Disponível de novo em 20/11 12:00');
});
