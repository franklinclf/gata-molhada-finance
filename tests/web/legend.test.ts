import assert from 'node:assert/strict';
import test from 'node:test';
import { soloSeries, toggleSeries } from '../../web/src/legend.ts';

const keys = ['a', 'b', 'c'];

test('a click hides and shows a series, and hiding the last one brings all back', () => {
  assert.deepEqual(toggleSeries([], 'a', keys), ['a']);
  assert.deepEqual(toggleSeries(['a', 'b'], 'a', keys), ['b']);
  assert.deepEqual(toggleSeries(['a', 'b'], 'c', keys), []);
});

test('focusing leaves one series, and focusing it again brings all back', () => {
  assert.deepEqual(soloSeries([], 'b', keys), ['a', 'c']);
  assert.deepEqual(soloSeries(['a', 'c'], 'b', keys), []);
  assert.deepEqual(soloSeries(['b'], 'b', keys), ['a', 'c']);
});
