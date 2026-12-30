import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyNavOrder, moveNavItem, NAV, PHONE_TAB_IDS, phoneMoreItems, shiftNavItem, topNavItem } from '../../web/src/nav.ts';

const known = ['a', 'b', 'c', 'd'];

test('a saved order keeps its sequence, drops unknown ids and puts new sections at the end', () => {
  assert.deepEqual(applyNavOrder(['c', 'x', 'a'], known), ['c', 'a', 'b', 'd']);
  assert.deepEqual(applyNavOrder([], known), known);
  assert.deepEqual(applyNavOrder(['b', 'b'], known), ['b', 'a', 'c', 'd']);
});

test('shifting moves one step and stops at the edges', () => {
  assert.deepEqual(shiftNavItem(known, 'c', -1), ['a', 'c', 'b', 'd']);
  assert.deepEqual(shiftNavItem(known, 'b', 1), ['a', 'c', 'b', 'd']);
  assert.deepEqual(shiftNavItem(known, 'a', -1), known);
  assert.deepEqual(shiftNavItem(known, 'd', 1), known);
  assert.deepEqual(shiftNavItem(known, 'zz', 1), known);
});

test('dropping on another section takes its place, after it going down and before it going up', () => {
  assert.deepEqual(moveNavItem(known, 'd', 'b'), ['a', 'd', 'b', 'c']);
  assert.deepEqual(moveNavItem(known, 'a', 'b'), ['b', 'a', 'c', 'd']);
  assert.deepEqual(moveNavItem(known, 'a', 'd'), ['b', 'c', 'd', 'a']);
  assert.deepEqual(moveNavItem(known, 'a', 'a'), known);
  assert.deepEqual(moveNavItem(known, 'a', 'zz'), known);
});

test('sending a section to the top keeps the others in order and ignores unknown or first ids', () => {
  assert.deepEqual(topNavItem(known, 'd'), ['d', 'a', 'b', 'c']);
  assert.deepEqual(topNavItem(known, 'a'), known);
  assert.deepEqual(topNavItem(known, 'zz'), known);
});

test('"Mais" of a phone lists every section that is not on the bottom bar, in the given order', () => {
  const more = phoneMoreItems(NAV).map(([id]) => id);
  assert.deepEqual([...PHONE_TAB_IDS, ...more].sort(), NAV.map(([id]) => id).sort());
  assert.deepEqual(phoneMoreItems([...NAV].reverse()).map(([id]) => id), [...more].reverse());
});
