import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brl, brlCompact, brlShort, CHART_MASK, MASK, numCompact, percent, positionPercent, signedPercent } from '../../web/src/format.ts';

test('participation and progress are whole, with "<1%" for a share that would round to nothing', () => {
  assert.equal(percent(0.426), '43%');
  assert.equal(percent(0.001), '<1%');
  assert.equal(percent(0), '0%');
  assert.equal(percent(-0.001), '0%');
  assert.equal(percent(-0.12), '\u221212%');
});

test('change and return have one decimal and a sign; the positions table has two', () => {
  assert.equal(signedPercent(0.1234), '+12,3%');
  assert.equal(signedPercent(-0.04), '\u22124,0%');
  assert.equal(signedPercent(0.0001), '0,0%');
  assert.equal(signedPercent(-0.0001), '0,0%');
  assert.equal(positionPercent(0.12345), '+12,35%');
  assert.equal(positionPercent(-0.005), '\u22120,50%');
});

test('hidden amounts are masked in one way for text and one for chart labels', () => {
  assert.equal(brl(123, true), MASK);
  for (const label of [brlCompact, numCompact, brlShort]) assert.equal(label(123, true), CHART_MASK);
});
