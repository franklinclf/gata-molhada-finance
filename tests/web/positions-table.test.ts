import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLUMNS, columnsOf, DEFAULT_COLUMNS, PHONE_COLUMNS, groupPositions, planFacts, sortPositions } from '../../web/src/widgets/positions-table-logic.ts';
import type { AllocationView, PositionRow } from '../../web/src/api.ts';

const row = (id: string, value: number, extra: Partial<PositionRow> = {}): PositionRow => ({
  id, institution: 'Corretora', name: id.toUpperCase(), kind: 'Ações', code: id.toUpperCase(), indexer: 'Ações', value, cost: null, costFrom: null, costStale: false, costQuantity: null,
  result: null, income: 0, income12m: 0, quantity: null, priceChange: null, priceChangeSince: null, purchaseDay: null, dueDay: null, referenceDay: null, stale: false, liquid: false, manualSince: null, ...extra,
});

const view = {
  classes: [
    { id: 'acao', name: 'Ações', outside: false, orientation: 'continue', assets: [
      { id: 'x1', status: 'recommended', value: 300, targetValue: 600, orientation: 'continue' },
      { id: 'x2', status: 'avoid', value: 100, targetValue: null, orientation: null },
    ] },
    { id: 'rf', name: 'Renda fixa', outside: false, orientation: 'stop', assets: [] },
  ],
  positions: [
    { key: 'a', classId: 'acao', asset: { id: 'x1', code: 'X1', status: 'recommended', weightPct: 50 }, value: 200 },
    { key: 'b', classId: 'acao', asset: { id: 'x1', code: 'X1', status: 'recommended', weightPct: 50 }, value: 100 },
    { key: 'c', classId: 'acao', asset: { id: 'x2', code: 'X2', status: 'avoid', weightPct: null }, value: 100 },
    { key: 'd', classId: 'acao', asset: null, value: 50 },
    { key: 'e', classId: 'rf', asset: null, value: 500 },
    { key: 'f', classId: null, asset: null, value: 10 },
  ],
} as unknown as AllocationView;

test('the plan: a recommended asset splits its ideal among the positions that hold it, and the class speaks for the rest', () => {
  const f = planFacts(view);
  assert.equal(f.get('a')!.ideal, 400);
  assert.equal(f.get('b')!.ideal, 200);
  assert.equal(f.get('a')!.buy, 'continue');
  assert.equal(f.get('c')!.buy, 'avoid');
  assert.equal(f.get('d')!.buy, 'unlisted', 'its class has a list and it is not on it');
  assert.equal(f.get('e')!.buy, 'stop');
  assert.equal(f.get('e')!.ideal, null);
  assert.deepEqual(f.get('f'), { ideal: null, buy: null, classId: null, className: null });
  assert.equal(planFacts(null).size, 0);
});

test('groups add up value, cost, result and ideal, and positions with no class go last', () => {
  const positions = [row('a', 200, { cost: 150, result: 50 }), row('b', 100), row('e', 500, { kind: 'Tesouro Direto' }), row('f', 10)];
  const byKind = groupPositions(positions, 'kind', planFacts(view));
  assert.deepEqual(byKind.map((g) => [g.label, g.value]), [['Tesouro Direto', 500], ['Ações', 310]]);
  const acoes = byKind.find((g) => g.label === 'Ações')!;
  assert.deepEqual([acoes.cost, acoes.result, acoes.ideal], [150, 50, 600]);
  const byClass = groupPositions(positions, 'class', planFacts(view));
  assert.deepEqual(byClass.map((g) => g.label), ['Renda fixa', 'Ações', 'Sem classe']);
});

test('sorting by a column keeps empty values last in both directions', () => {
  const positions = [row('a', 100, { priceChange: 0.02 }), row('b', 300), row('c', 200, { priceChange: -0.01 })];
  assert.deepEqual(sortPositions(positions, 'mv', 'desc', new Map()).map((p) => p.id), ['a', 'c', 'b']);
  assert.deepEqual(sortPositions(positions, 'mv', 'asc', new Map()).map((p) => p.id), ['c', 'a', 'b']);
  assert.deepEqual(sortPositions(positions, 'name', 'asc', new Map()).map((p) => p.id), ['a', 'b', 'c']);
});

test('the saved columns keep the table order and drop unknown keys; nothing saved gives the default', () => {
  assert.deepEqual(columnsOf('val,q,nope'), ['q', 'val']);
  assert.deepEqual(columnsOf(undefined), DEFAULT_COLUMNS);
  assert.deepEqual(columnsOf(undefined, true), PHONE_COLUMNS);
  assert.deepEqual(columnsOf('q,val', true), ['q', 'val'], 'a saved choice wins on a phone too');
  assert.ok(DEFAULT_COLUMNS.join(',').length <= 60, 'fits a widget setting');
  assert.ok(COLUMNS.map(([k]) => k).join(',').length <= 80, 'every column fits a widget setting');
});
