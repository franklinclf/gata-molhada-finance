import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moreToRight, scrolledFromLeft } from '../../web/src/scroll-x.ts';
import { touchTipStep } from '../../web/src/tooltip.ts';

test('a scroller shows its fade while content is hidden to the right', () => {
  assert.equal(moreToRight(0, 300, 640), true);
  assert.equal(moreToRight(200, 300, 640), true);
  assert.equal(moreToRight(340, 300, 640), false, 'at the end');
  assert.equal(moreToRight(339.5, 300, 640), false, 'fractional widths do not keep the fade on');
  assert.equal(moreToRight(0, 300, 300), false, 'nothing overflows');
});

test('the first column marks itself once the scroller leaves the left edge', () => {
  assert.equal(scrolledFromLeft(0), false);
  assert.equal(scrolledFromLeft(0.5), false);
  assert.equal(scrolledFromLeft(24), true);
});

test('a tap shows a tip, a second tap on the same element or a tap elsewhere hides it', () => {
  const a = {};
  const b = {};
  assert.equal(touchTipStep(null, a, false), 'show');
  assert.equal(touchTipStep(a, a, true), 'hide');
  assert.equal(touchTipStep(a, b, true), 'show', 'moves to the other element');
  assert.equal(touchTipStep(a, null, true), 'hide');
  assert.equal(touchTipStep(a, a, false), 'show', 'the tip had timed out');
});
