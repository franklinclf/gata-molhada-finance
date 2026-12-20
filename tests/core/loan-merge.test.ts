import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeContracts, type MergeableContract } from '../../src/core/loan-merge.ts';

type Contract = MergeableContract & { firstDue: string | null; outstanding: number | null };
const contract = (sourceId: string, externalId: string, over: Partial<Contract> = {}): Contract => ({
  sourceId, externalId, institution: 'Nubank', kind: 'LOAN', type: 'CREDITO_PESSOAL_SEM_CONSIGNACAO', contractAmount: 500000, contractDate: '2026-10-05', referenceDate: '2026-12-19', firstDue: null, outstanding: 320040, ...over,
});

test('a contract that two sources report is one, from the fresher, with what it leaves unsaid taken from the other', () => {
  const pluggy = contract('pluggy', 'p1', { firstDue: '2026-11-10', outstanding: 330000, referenceDate: '2026-12-18' });
  const auvp = contract('auvp', 'a1');
  const merged = mergeContracts([pluggy, auvp]);
  assert.equal(merged.length, 1);
  assert.deepEqual([merged[0]!.sourceId, merged[0]!.outstanding, merged[0]!.firstDue], ['auvp', 320040, '2026-11-10']);
});

test('on a tie the source that comes first in the priority wins', () => {
  const a = mergeContracts([contract('pluggy', 'p1'), contract('auvp', 'a1')]);
  assert.equal(a[0]!.sourceId, 'auvp');
  assert.equal(mergeContracts([contract('pluggy', 'p1'), contract('auvp', 'a1')], ['pluggy', 'auvp'])[0]!.sourceId, 'pluggy');
});

test('different contracts stay apart, and so do two contracts of one source', () => {
  const other = contract('auvp', 'a2', { contractAmount: 100000 });
  assert.equal(mergeContracts([contract('pluggy', 'p1'), other]).length, 2);
  assert.equal(mergeContracts([contract('auvp', 'a1'), contract('auvp', 'a3')]).length, 2);
  assert.equal(mergeContracts([contract('pluggy', 'p1', { institution: 'Itaú' }), contract('auvp', 'a1')]).length, 2);
});

test('an overdraft is matched by institution alone, since an account has one and it has no contract date or amount', () => {
  const od = (source: string, id: string, over: Partial<Contract> = {}) => contract(source, id, { kind: 'UNARRANGED_ACCOUNT_OVERDRAFT', type: 'CHEQUE_ESPECIAL', contractAmount: null, contractDate: null, ...over });
  assert.equal(mergeContracts([od('pluggy', 'p1'), od('auvp', 'a1')]).length, 1);
});
