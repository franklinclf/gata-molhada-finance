import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_HEIGHT, MIN_HEIGHT, parseSizes, savedHeight, withHeight } from '../../web/src/chart-size.ts';

test('a dragged height is kept per chart and per device, inside the limits, and can be reset', () => {
  const one = withHeight(null, 'desktop', 'inv-months', 120.4);
  assert.equal(savedHeight(one, 'desktop', 'inv-months'), 120);
  assert.equal(savedHeight(one, 'phone', 'inv-months'), null);
  assert.equal(savedHeight(one, 'desktop', 'other'), null);
  const two = withHeight(one, 'phone', 'inv-months', 5);
  assert.equal(savedHeight(two, 'phone', 'inv-months'), MIN_HEIGHT);
  assert.equal(savedHeight(two, 'desktop', 'inv-months'), 120);
  assert.equal(savedHeight(withHeight(two, 'desktop', 'w-cards', 5000), 'desktop', 'w-cards'), MAX_HEIGHT);
  assert.equal(savedHeight(withHeight(two, 'desktop', 'inv-months', null), 'desktop', 'inv-months'), null);
});

test('broken or unexpected storage reads as nothing saved', () => {
  for (const raw of [null, '', 'x', '[1]', '7', 'null']) assert.deepEqual(parseSizes(raw), {}, String(raw));
  assert.equal(savedHeight('{"desktop":{"a":"big"}}', 'desktop', 'a'), null);
});
