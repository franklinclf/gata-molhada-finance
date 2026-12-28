import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ago, brl, brlCompact, brlShort, count, cumulative, dayMonth, isStale, localDay, MASK, maskMoney, parseBrl, periodRange, plural, signedBrl } from '../../web/src/format.ts';

const NOW = new Date('2026-10-27T15:00:00Z');

test('brl formats cents as reais and hides the value on request', () => {
  assert.match(brl(123456), /^R\$\s?1\.234,56$/);
  assert.equal(brl(123456, true), MASK);
  assert.equal(brlShort(250000), '2,5 mil');
  assert.equal(brlShort(12345), '123');
  assert.equal(brlShort(12345, true), '••••');
});

test('ago and isStale describe how old the data is', () => {
  assert.equal(ago(null, NOW), 'sem data');
  assert.equal(ago('2026-10-27T14:59:40Z', NOW), 'agora');
  assert.equal(ago('2026-10-27T14:45:00Z', NOW), 'há 15 min');
  assert.equal(ago('2026-10-27T09:00:00Z', NOW), 'há 6 h');
  assert.equal(ago('2026-10-20T15:00:00Z', NOW), 'há 7 dias');
  assert.equal(isStale('2026-10-26T10:00:00Z', NOW), false);
  assert.equal(isStale('2026-10-25T20:00:00Z', NOW), true);
  assert.equal(isStale(null, NOW), true);
});

test('local days use Brazil time', () => {
  assert.equal(localDay('2026-10-27T02:30:00Z'), '2026-10-26');
  assert.equal(dayMonth('2026-10-05'), '05/10');
});

test('periodRange starts on the first day of the month, counting back', () => {
  assert.deepEqual(periodRange('month', NOW), { from: '2026-10-01', to: '2026-10-27' });
  assert.deepEqual(periodRange('3m', NOW), { from: '2026-08-01', to: '2026-10-27' });
  assert.deepEqual(periodRange('1y', NOW), { from: '2025-11-01', to: '2026-10-27' });
  assert.deepEqual(periodRange('6m', new Date('2026-02-10T12:00:00Z')), { from: '2025-09-01', to: '2026-02-10' });
});

test('cumulative gives one running total per day, filling days without spending', () => {
  assert.deepEqual(cumulative([{ day: '2026-10-02', amount: 100 }, { day: '2026-10-04', amount: 50 }], '2026-10-01', '2026-10-05'), [0, 100, 100, 150, 150]);
});

import { shiftRange } from '../../web/src/range.ts';

test('shiftRange moves whole months by months and other ranges by their own length', () => {
  const today = '2026-10-28';
  assert.deepEqual(shiftRange('2026-10-01', '2026-10-28', -1, today), { from: '2026-09-01', to: '2026-09-30' });
  assert.deepEqual(shiftRange('2026-09-01', '2026-09-30', 1, today), { from: '2026-10-01', to: '2026-10-28' }, 'the current month is cut at today');
  assert.deepEqual(shiftRange('2026-07-01', '2026-09-30', -1, today), { from: '2026-04-01', to: '2026-06-30' }, 'three months back');
  assert.deepEqual(shiftRange('2026-10-22', '2026-10-28', -1, today), { from: '2026-10-15', to: '2026-10-21' }, 'seven days back');
  assert.equal(shiftRange('2026-10-01', '2026-10-28', 1, today), null, 'nothing after today');
  assert.deepEqual(shiftRange('2026-01-01', '2026-01-31', -1, today), { from: '2025-12-01', to: '2025-12-31' }, 'across the year');
  assert.deepEqual(shiftRange('2026-10-10', '2026-10-20', 1, today), { from: '2026-10-21', to: '2026-10-28' });
});

test('maskMoney hides the amounts inside a sentence only when values are hidden', () => {
  const text = 'Você gastou R$ 1.234,56 e recebeu -R$ 20,00; o saldo é R$ 5.';
  assert.equal(maskMoney(text, false), text);
  assert.equal(maskMoney(text, true), `Você gastou ${MASK} e recebeu ${MASK}; o saldo é ${MASK}.`);
});

test('parseBrl reads comma, dot and thousands marks the same way everywhere', () => {
  assert.equal(parseBrl('12,50'), 1250);
  assert.equal(parseBrl('12.50'), 1250);
  assert.equal(parseBrl('1.234,56'), 123456);
  assert.equal(parseBrl('1.234'), 123400);
  assert.equal(parseBrl('1.234.567,8'), 123456780);
  assert.equal(parseBrl('R$ 1.234,56'), 123456);
  assert.equal(parseBrl('  7 '), 700);
  assert.equal(parseBrl('0,5'), 50);
});

test('parseBrl rejects what it cannot read and applies the zero and negative options', () => {
  for (const bad of ['', '  ', 'abc', '12,5,0', '1,234.56', '12.345,6.7', '1..2', '12,505', 'R$']) assert.equal(parseBrl(bad, { allowZero: true, allowNegative: true }), null, bad);
  assert.equal(parseBrl('0'), null);
  assert.equal(parseBrl('0,00', { allowZero: true }), 0);
  assert.equal(parseBrl('-5,00'), null);
  assert.equal(parseBrl('-5,00', { allowNegative: true }), -500);
  assert.equal(parseBrl('-R$ 5,00', { allowNegative: true }), -500);
});

test('axis labels are short: thousands as "mil", millions as "mi", and masked when values are hidden', () => {
  const plain = (cents: number) => brlCompact(cents).replace(/\s/g, ' ');
  assert.equal(plain(95000), 'R$ 950');
  assert.equal(plain(1_234_500), 'R$ 12,3 mil');
  assert.equal(plain(125_000_000), 'R$ 1,3 mi');
  assert.equal(plain(-150_000), '\u2212R$ 1,5 mil');
  assert.equal(brlCompact(1_234_500, true), '••••');
});

test('signedBrl always shows the sign and uses the same minus as brl', () => {
  const minus = brl(-100).replace(/\d.*$/, '').replace(/R\$\s?$/, '');
  assert.equal(signedBrl(250_00), `+${brl(250_00)}`);
  assert.equal(signedBrl(-250_00), `${minus}${brl(250_00)}`);
  assert.ok(signedBrl(-250_00).startsWith(brl(-250_00).slice(0, 1)), 'same glyph as brl()');
  assert.equal(signedBrl(0), brl(0));
  assert.equal(signedBrl(250_00, true), `+${MASK}`);
  assert.equal(signedBrl(-250_00, true), `${minus}${MASK}`);
});

test('plural picks the word for a count and count writes the thousands mark', () => {
  assert.equal(plural(1, 'transação', 'transações'), 'transação');
  assert.equal(plural(0, 'transação', 'transações'), 'transações');
  assert.equal(plural(2, 'transação', 'transações'), 'transações');
  assert.equal(plural(-1, 'dia', 'dias'), 'dia');
  assert.equal(count(7), '7');
  assert.equal(count(1234), '1.234');
  assert.equal(count(1234567), '1.234.567');
});

test('brlCompact keeps the currency on chart labels, small and large', () => {
  assert.match(brlCompact(43_800), /^R\$\s?438$/);
  assert.match(brlCompact(190_000), /^R\$\s?1,9\smil$/);
});
