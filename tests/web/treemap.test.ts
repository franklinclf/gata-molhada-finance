import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutTree, squarify, type TreeNode } from '../../web/src/treemap.ts';

const area = (b: { w: number; h: number }) => b.w * b.h;

test('treemap: every value gets an area in proportion to it and the boxes fill the space', () => {
  const values = [60, 25, 10, 5];
  const boxes = squarify(values, { x: 0, y: 0, w: 400, h: 200 });
  const total = boxes.reduce((s, b) => s + area(b), 0);
  assert.ok(Math.abs(total - 80_000) < 1e-6);
  values.forEach((v, i) => assert.ok(Math.abs(area(boxes[i]!) - (v / 100) * 80_000) < 1e-6, `value ${v}`));
  for (const b of boxes) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 400 + 1e-6 && b.y + b.h <= 200 + 1e-6);
});

test('treemap: boxes do not overlap', () => {
  const boxes = squarify([5, 3, 3, 2, 2, 1, 1], { x: 0, y: 0, w: 300, h: 300 });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6;
      assert.equal(overlap, false, `${i} and ${j}`);
    }
  }
});

test('treemap: zero values and empty space give empty boxes', () => {
  assert.deepEqual(squarify([0, 0], { x: 0, y: 0, w: 100, h: 100 }).map(area), [0, 0]);
  assert.deepEqual(squarify([5], { x: 0, y: 0, w: 0, h: 100 }).map(area), [0]);
});

test('treemap: a group leaves room for its title and its children stay inside it', () => {
  const tree: Array<TreeNode<null>> = [
    { id: 'a', label: 'A', value: 70, data: null, children: [{ id: 'a1', label: 'A1', value: 40, data: null }, { id: 'a2', label: 'A2', value: 30, data: null }] },
    { id: 'b', label: 'B', value: 30, data: null },
  ];
  const placed = layoutTree(tree, { x: 0, y: 0, w: 500, h: 300 }, 18, 2);
  const a = placed.find((p) => p.node.id === 'a')!;
  assert.equal(a.inner.y, a.box.y + 18);
  for (const id of ['a1', 'a2']) {
    const c = placed.find((p) => p.node.id === id)!;
    assert.equal(c.depth, 1);
    assert.ok(c.box.x >= a.inner.x - 1e-6 && c.box.y >= a.inner.y - 1e-6 && c.box.x + c.box.w <= a.inner.x + a.inner.w + 1e-6 && c.box.y + c.box.h <= a.inner.y + a.inner.h + 1e-6, id);
  }
  assert.ok(placed.findIndex((p) => p.node.id === 'a') < placed.findIndex((p) => p.node.id === 'a1'), 'parents come before children');
});
