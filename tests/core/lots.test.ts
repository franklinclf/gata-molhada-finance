import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitLots } from '../../src/core/lots.ts';

test('purchases come in whole units, and what rounding frees buys more where it is most wanted', () => {
  const r = fitLots([{ want: 1000, unit: 300 }, { want: 700, unit: 250 }, { want: 300 }], 2000);
  assert.deepEqual(r, { buys: [900, 750, 350], left: 0 });
});

test('a minimum is all or nothing, and with nothing divisible the rest is left over', () => {
  assert.deepEqual(fitLots([{ want: 400, min: 1000 }], 400), { buys: [0], left: 400 });
  assert.deepEqual(fitLots([{ want: 1200, min: 1000 }, { want: 0 }], 1200), { buys: [1200, 0], left: 0 });
  assert.deepEqual(fitLots([{ want: 500, unit: 400 }, { want: 100, unit: 400 }], 600), { buys: [400, 0], left: 200 });
  assert.deepEqual(fitLots([{ want: 260, unit: 100, min: 300 }], 400), { buys: [300], left: 100 });
});
