import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountOrZero, parsePositions, parseQuantity } from '../../web/src/pages/taxes-logic.ts';

test('the forms of Impostos read Brazilian numbers and say which line is wrong', () => {
  assert.equal(amountOrZero(''), 0);
  assert.equal(amountOrZero('1.234,56'), 123456);
  assert.equal(amountOrZero('abc'), null);
  assert.equal(parseQuantity('1.000'), 1000);
  assert.equal(parseQuantity('0,5'), 0.5);
  assert.ok(Number.isNaN(parseQuantity('0.5')));
  assert.deepEqual(parsePositions('ABCD3;100;2.500,00\n\nBTC;0,01;0'), { positions: [{ code: 'ABCD3', quantity: 100, cost: 250000 }, { code: 'BTC', quantity: 0.01, cost: 0 }] });
  assert.deepEqual(parsePositions('ABCD3;100;1\nEFGH3;x;1'), { line: 2 });
});
