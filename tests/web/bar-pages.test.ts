import { test } from 'node:test';
import assert from 'node:assert/strict';

const load = () => import('../../web/src/bar-pages.ts');

test('the figure above a column has no currency and keeps the cents', async () => {
  const { barFigure } = await load();
  assert.equal(barFigure(153420), '1.534,20');
  assert.equal(barFigure(0), '0,00');
  assert.equal(barFigure(153420, true), '••••');
});

test('columns that fit, and all of them before the width is measured', async () => {
  const { columnsThatFit } = await load();
  assert.equal(columnsThatFit(326, 50, 4, 12), 6);
  assert.equal(columnsThatFit(20, 50, 4, 12), 1);
  assert.equal(columnsThatFit(0, 50, 4, 12), 12);
});

test('a history opens on its latest page and what is ahead on the first', async () => {
  const { pageWindow } = await load();
  assert.deepEqual(pageWindow(12, 5, null, true), [7, 12]);
  assert.deepEqual(pageWindow(12, 5, null, false), [0, 5]);
  assert.deepEqual(pageWindow(3, 5, null, true), [0, 3]);
});

test('paging stops at both ends and keeps the page full', async () => {
  const { pageWindow } = await load();
  assert.deepEqual(pageWindow(12, 5, -3, true), [0, 5]);
  assert.deepEqual(pageWindow(12, 5, 10, false), [7, 12]);
});

test('the column in focus is in view until the owner pages away', async () => {
  const { pageWindow } = await load();
  assert.deepEqual(pageWindow(12, 5, null, true, 2), [2, 7]);
  assert.deepEqual(pageWindow(12, 5, null, false, 8), [4, 9]);
  assert.deepEqual(pageWindow(12, 5, 7, true, 0), [7, 12]);
});
