/** A node of a treemap: a group (with children) or a leaf (with its own value). A group's value is the sum of its children. */
export interface TreeNode<T = unknown> {
  id: string;
  label: string;
  value: number;
  data: T;
  children?: Array<TreeNode<T>>;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placed<T = unknown> {
  node: TreeNode<T>;
  depth: number;
  box: Box;
  /** The box the children fill, below the group's title strip. */
  inner: Box;
}

/** Squarified layout (Bruls, Huizing and van Wijk): rows of tiles that keep their sides as close to a square as they can. Returns one box per value, in the order given. */
export function squarify(values: number[], box: Box): Box[] {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  const out: Box[] = values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  if (total <= 0 || box.w <= 0 || box.h <= 0) return out;
  const order = values.map((v, i) => [Math.max(0, v), i] as const).filter(([v]) => v > 0).sort((a, b) => b[0] - a[0]);
  const scale = (box.w * box.h) / total;
  let rest = { ...box };
  let at = 0;
  const worst = (row: number[], side: number): number => {
    const sum = row.reduce((s, v) => s + v, 0);
    const max = Math.max(...row);
    const min = Math.min(...row);
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };
  while (at < order.length) {
    const side = Math.min(rest.w, rest.h);
    const row: number[] = [];
    let end = at;
    while (end < order.length) {
      const next = [...row, order[end]![0] * scale];
      if (row.length > 0 && worst(next, side) > worst(row, side)) break;
      row.push(order[end]![0] * scale);
      end++;
    }
    const sum = row.reduce((s, v) => s + v, 0);
    const thickness = side > 0 ? sum / side : 0;
    const horizontal = rest.w >= rest.h;
    let offset = 0;
    row.forEach((area, k) => {
      const length = thickness > 0 ? area / thickness : 0;
      const index = order[at + k]![1];
      out[index] = horizontal ? { x: rest.x, y: rest.y + offset, w: thickness, h: length } : { x: rest.x + offset, y: rest.y, w: length, h: thickness };
      offset += length;
    });
    rest = horizontal ? { x: rest.x + thickness, y: rest.y, w: rest.w - thickness, h: rest.h } : { x: rest.x, y: rest.y + thickness, w: rest.w, h: rest.h - thickness };
    at = end;
  }
  return out;
}

/** Places a tree: every node gets a box, groups leave `title` pixels for their name and `pad` pixels around their children. Flat list, parents before children. */
export function layoutTree<T>(roots: Array<TreeNode<T>>, box: Box, title = 18, pad = 2): Array<Placed<T>> {
  const placed: Array<Placed<T>> = [];
  const walk = (nodes: Array<TreeNode<T>>, area: Box, depth: number) => {
    const boxes = squarify(nodes.map((n) => n.value), area);
    nodes.forEach((node, i) => {
      const b = boxes[i]!;
      if (b.w <= 0 || b.h <= 0) return;
      const hasChildren = node.children !== undefined && node.children.length > 0;
      const inner: Box = hasChildren ? { x: b.x + pad, y: b.y + title, w: Math.max(0, b.w - pad * 2), h: Math.max(0, b.h - title - pad) } : b;
      placed.push({ node, depth, box: b, inner });
      if (hasChildren) walk(node.children!, inner, depth + 1);
    });
  };
  walk(roots, box, 0);
  return placed;
}
