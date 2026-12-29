import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUNDLE_VERSION, isNewer, lastObserved, readingDone } from '../../web/src/version.ts';

const a = 'a'.repeat(40);
const b = 'b'.repeat(40);

test('a page is out of date only when both sides know their commit and they differ', () => {
  assert.equal(isNewer(a, b), true);
  assert.equal(isNewer(a, a), false);
  assert.equal(isNewer('dev', b), false, 'a development page never reloads itself');
  assert.equal(isNewer(a, 'dev'), false);
  assert.equal(isNewer('', b), false);
  assert.equal(BUNDLE_VERSION, 'dev', 'outside a build the version is dev');
});

test('a reading is done when the app looked again after the request and nothing is still being read', () => {
  const at = (iso: string, syncing = false) => ({ observedAt: iso, syncing });
  const before = Date.parse('2026-12-29T10:00:00Z');
  assert.equal(lastObserved([]), 0);
  assert.equal(lastObserved([at('2026-12-29T09:00:00Z'), at('2026-12-29T10:00:00Z')]), before);
  assert.equal(readingDone(before, [at('2026-12-29T10:00:00Z')]), false, 'nothing new yet');
  assert.equal(readingDone(before, [at('2026-12-29T10:00:05Z'), at('2026-12-29T09:00:00Z')]), true);
  assert.equal(readingDone(before, [at('2026-12-29T10:00:05Z', true)]), false, 'still reading');
});
