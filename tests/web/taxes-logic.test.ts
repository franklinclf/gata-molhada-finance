import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountOrZero, fieldValue, parsePositions, parseQuantity, taxYearLabel, uploadBatches } from '../../web/src/pages/taxes-logic.ts';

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

test('the label names the declaration year and the year it covers', () => {
  assert.equal(taxYearLabel(2026), 'IR 2027 (ano 2026)');
});

test('a blank field goes back to the derived value, zero stays typed', () => {
  assert.deepEqual(fieldValue('health', '  '), { value: null });
  assert.deepEqual(fieldValue('health', '0'), { value: 0 });
  assert.deepEqual(fieldValue('health', '1.234,56'), { value: 123456 });
  assert.deepEqual(fieldValue('dependents', '2'), { value: 2 });
  assert.deepEqual(fieldValue('education', '100,00; 50'), { value: [10000, 5000] });
  assert.ok('error' in fieldValue('dependents', '1,5'));
  assert.ok('error' in fieldValue('education', '100; x'));
});

test('uploads are split by size and by number of files', () => {
  const files = [4, 4, 4, 4, 4].map((size) => ({ size }));
  assert.deepEqual(uploadBatches(files, 10, 60).map((b) => b.length), [2, 2, 1]);
  assert.deepEqual(uploadBatches(files, 100, 2).map((b) => b.length), [2, 2, 1]);
  assert.deepEqual(uploadBatches([{ size: 50 }], 10).map((b) => b.length), [1]);
  assert.deepEqual(uploadBatches([]), []);
});
