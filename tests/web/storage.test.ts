import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateStorage } from '../../web/src/storage.ts';

const memory = (initial: Record<string, string>) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

test('every old gmf- preference moves to its gmf. key', () => {
  const store = memory({ 'gmf-palette': 'claro', 'gmf-accent': '#112233', 'gmf-custom-palettes': '[]', 'gmf-nav-order': '["cards"]', 'gmf-wide': '0', 'gmf.hidden': '0' });
  migrateStorage(store);
  assert.deepEqual(Object.fromEntries(store.data), { 'gmf.palette': 'claro', 'gmf.accent': '#112233', 'gmf.custom-palettes': '[]', 'gmf.nav-order': '["cards"]', 'gmf.wide': '0', 'gmf.hidden': '0' });
});

test('a second run changes nothing, and a value already under the new name wins', () => {
  const store = memory({ 'gmf-palette': 'claro', 'gmf.palette': 'menta' });
  migrateStorage(store);
  migrateStorage(store);
  assert.deepEqual(Object.fromEntries(store.data), { 'gmf.palette': 'menta' });
});
