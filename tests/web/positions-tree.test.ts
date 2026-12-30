import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dimensionNames, groupPositions, tileName } from '../../web/src/pages/positions-tree.ts';
import type { AllocationView } from '../../web/src/api.ts';

const pos = (key: string, value: number, classId: string | null, valueId: string | null = null) => ({
  key, name: key.toUpperCase(), code: null, family: 'x', institution: 'Corretora', value, classId, classFrom: 'auto', values: valueId === null ? [] : [{ dimensionId: 'sec', valueId, from: 'owner' }], asset: null,
});

const view = {
  wealth: 900,
  classes: [
    { id: 'acao', name: 'Ações', outside: false, value: 600, pct: 66.7, adjustedPct: 60, dimensions: [{ id: 'sec', name: 'Setor', auto: null, values: [{ id: 'en', name: 'Energia', value: 400, targetPct: 50 }, { id: 'sa', name: 'Saúde', value: 100, targetPct: null }] }] },
    { id: 'rf', name: 'Renda fixa', outside: false, value: 300, pct: 33.3, adjustedPct: 40, dimensions: [] },
    { id: 'res', name: 'Reserva', outside: true, value: 0, pct: 0, adjustedPct: 0, dimensions: [] },
  ],
  positions: [pos('a1', 300, 'acao', 'en'), pos('a2', 100, 'acao', 'en'), pos('a3', 100, 'acao', 'sa'), pos('a4', 100, 'acao'), pos('r1', 300, 'rf'), pos('x', 50, null)],
} as unknown as AllocationView;

test('positions without a class come first, then each class with its share of the total', () => {
  const groups = groupPositions(view, null);
  assert.deepEqual(groups.map((g) => g.name), ['Sem classe', 'Ações', 'Renda fixa']);
  assert.equal(groups[0]!.value, 50);
  const total = 950;
  assert.ok(Math.abs(groups[1]!.pctOfTotal - (600 / total) * 100) < 1e-9);
  assert.equal(groups[1]!.targetPct, 60);
  assert.deepEqual(groups[1]!.positions.map((p) => p.key), ['a1', 'a2', 'a3', 'a4'].sort((x, y) => ({ a1: 300, a2: 100, a3: 100, a4: 100 }[y]! - { a1: 300, a2: 100, a3: 100, a4: 100 }[x]!) || x.localeCompare(y)));
});

test('grouped by a division, the values come biggest first and the positions with no value go last', () => {
  const acoes = groupPositions(view, 'Setor').find((g) => g.name === 'Ações')!;
  assert.deepEqual(acoes.subgroups.map((s) => [s.name, s.value]), [['Energia', 400], ['Saúde', 100], ['Sem divisão', 100]]);
  assert.equal(acoes.subgroups[0]!.targetPct, 50);
  assert.equal(acoes.subgroups[1]!.targetPct, null);
  assert.ok(Math.abs(acoes.subgroups[0]!.pctOfClass - (400 / 600) * 100) < 1e-9);
  const rf = groupPositions(view, 'Setor').find((g) => g.name === 'Renda fixa')!;
  assert.equal(rf.subgroups.length, 1, 'a class without that division keeps one subgroup');
});

test('a class with nothing in it is left out, and the division names are listed once', () => {
  assert.equal(groupPositions(view, null).some((g) => g.name === 'Reserva'), false);
  assert.deepEqual(dimensionNames(view), ['Setor']);
});

test('a map tile shows the ticker, and the friendly name when the code is a fixed income identifier', () => {
  assert.equal(tileName({ code: 'ABCD3', name: 'Ação Exemplo' }), 'ABCD3');
  assert.equal(tileName({ code: 'BRXXXXCDB001', name: 'CDB Exemplo 2027' }), 'CDB Exemplo 2027');
  assert.equal(tileName({ code: '123456', name: 'LCI Exemplo' }), 'LCI Exemplo');
  assert.equal(tileName({ code: null, name: 'Tesouro Exemplo' }), 'Tesouro Exemplo');
});
