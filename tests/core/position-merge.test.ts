import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePositions, positionId, SOURCE_PRIORITY, type MergeablePosition } from '../../src/core/position-merge.ts';

const pos = (sourceId: string, item: string, institution: string, code: string, over: Partial<MergeablePosition> = {}): MergeablePosition => ({
  sourceId, externalId: `${item}-${code}`, externalItemId: item, institution, type: 'EQUITY', subtype: 'STOCK', name: code, code, balance: 10000, amountOriginal: null, tradeCost: null,
  quantity: 10, dueDate: null, referenceDate: '2026-12-14', status: 'ACTIVE', ...over,
});
const ids = (list: MergeablePosition[]) => list.map(positionId).sort();

// One broker account seen through three connections: Meu Pluggy (stale), AUVP's open banking one (stale) and AUVP's broker one (fresh).
const stalePluggy = ['AAAA3', 'BBBB4', 'CCCC3', 'GONE11'].map((c) => pos('pluggy', 'p1', 'BTG', c));
const staleAuvp = ['AAAA3', 'BBBB4', 'CCCC3', 'GONE11'].map((c) => pos('auvp', 'a1', 'BTGPactual', c));
const fresh = [pos('auvp', 'a2', 'BTGPactual Investimentos', 'AAAA3', { quantity: 42, referenceDate: '2026-12-19' }), pos('auvp', 'a2', 'BTGPactual Investimentos', 'BBBB4', { referenceDate: '2026-12-19' }), pos('auvp', 'a2', 'BTGPactual Investimentos', 'NEWW3', { referenceDate: '2026-12-19' })];

test('one account seen through three connections counts once, from the freshest, and what the fresh one no longer lists is gone', () => {
  const result = mergePositions([...stalePluggy, ...staleAuvp, ...fresh], SOURCE_PRIORITY);
  assert.deepEqual(ids(result.kept), ['auvp:a2-AAAA3', 'auvp:a2-BBBB4', 'auvp:a2-NEWW3']);
  assert.equal(result.kept.find((p) => p.code === 'AAAA3')!.quantity, 42, 'the fresh quantity wins');
  const dropped = new Map(result.dropped.map((d) => [d.id, d.reason]));
  assert.equal(dropped.get('pluggy:p1-GONE11'), 'gone', 'sold since: the fresh feed covers stocks and does not list it');
  assert.equal(dropped.get('pluggy:p1-AAAA3'), 'twin');
  assert.deepEqual(result.aliases.get('auvp:a2-AAAA3')?.sort(), ['auvp:a1-AAAA3', 'pluggy:p1-AAAA3']);
});

test('on a tie in freshness the source that comes first in the priority wins, so using only AUVP later changes nothing else', () => {
  const result = mergePositions([...stalePluggy, ...staleAuvp], ['auvp', 'pluggy']);
  assert.deepEqual(ids(result.kept), ids(staleAuvp));
  assert.deepEqual(ids(mergePositions([...stalePluggy, ...staleAuvp], ['pluggy', 'auvp']).kept), ids(stalePluggy));
  // Nothing is dropped as "gone" on a tie: only twins.
  const extra = pos('pluggy', 'p1', 'BTG', 'ONLY3');
  const tie = mergePositions([...stalePluggy, extra, ...staleAuvp], ['auvp', 'pluggy']);
  assert.ok(ids(tie.kept).includes('pluggy:p1-ONLY3'), 'a position only the older feed has stays unless the other is strictly fresher');
});

test('feeds that share nothing are separate accounts and stay, and so does what the fresher feed does not cover', () => {
  const other = [pos('pluggy', 'p9', 'BTG', 'ZZZZ3'), pos('pluggy', 'p9', 'BTG', 'YYYY3')];
  assert.equal(mergePositions([...fresh, ...other], SOURCE_PRIORITY).kept.length, fresh.length + other.length);
  const coe = pos('pluggy', 'p1', 'BTG', 'COE1', { type: 'COE', subtype: null, referenceDate: '2026-12-10' });
  const merged = mergePositions([...stalePluggy, coe, ...fresh], SOURCE_PRIORITY);
  assert.ok(ids(merged.kept).includes('pluggy:p1-COE1'), 'a kind of position only the older feed knows is kept');
  const otherBank = pos('pluggy', 'p5', 'Itaú', 'AAAA3');
  assert.ok(ids(mergePositions([...fresh, otherBank], SOURCE_PRIORITY).kept).includes('pluggy:p5-AAAA3'), 'the same ticker at another institution is another holding');
});

test('positions of one feed are never folded into each other, even with the same code', () => {
  const twice = [pos('pluggy', 'p1', 'XP', 'AAAA3'), pos('pluggy', 'p1', 'XP', 'AAAA3', { externalId: 'second' })];
  assert.equal(mergePositions(twice, SOURCE_PRIORITY).kept.length, 2);
});

test('a bond without a code is matched by name and maturity, and the cost the winner lacks comes from the twin when the quantity is the same', () => {
  const bond = (source: string, item: string, over: Partial<MergeablePosition> = {}) => pos(source, item, source === 'pluggy' ? 'BTG' : 'BTGPactual', 'X', { code: null, type: 'FIXED_INCOME', subtype: 'TREASURY', name: 'Tesouro IPCA+ 2040', dueDate: '2040-08-15', quantity: 1, ...over });
  const keep = mergePositions([bond('pluggy', 'p1', { tradeCost: 18000, referenceDate: '2026-12-18' }), bond('auvp', 'a1', { referenceDate: '2026-12-18' })], SOURCE_PRIORITY);
  assert.equal(keep.kept.length, 1);
  assert.deepEqual([keep.kept[0]!.sourceId, keep.kept[0]!.tradeCost], ['auvp', 18000]);
  const bought = mergePositions([bond('pluggy', 'p1', { tradeCost: 18000, quantity: 2 }), bond('auvp', 'a1')], SOURCE_PRIORITY);
  assert.equal(bought.kept[0]!.tradeCost, null, 'a cost for another quantity is not carried over');
});

test('a sold position in the winner makes the twin in the older feed gone, not kept', () => {
  const winner = [pos('auvp', 'a2', 'BTG', 'AAAA3', { referenceDate: '2026-12-19' }), pos('auvp', 'a2', 'BTG', 'SOLD3', { referenceDate: '2026-12-19', balance: 0, status: 'TOTAL_WITHDRAWAL' })];
  const older = [pos('pluggy', 'p1', 'BTG', 'AAAA3'), pos('pluggy', 'p1', 'BTG', 'SOLD3')];
  assert.deepEqual(ids(mergePositions([...older, ...winner], SOURCE_PRIORITY).kept.filter((p) => p.balance > 0)), ['auvp:a2-AAAA3']);
});

test('a feed that is fresh for bonds and behind for shares does not win the shares: the freshest position of each security wins', () => {
  // Both connections list the bond repriced today, but only the second one has today's shares.
  const behind = [pos('auvp', 'a0', 'BTG', 'SHARE3', { quantity: 12, referenceDate: '2026-12-14' }), pos('auvp', 'a0', 'BTG', 'OTHER3', { referenceDate: '2026-12-14' }), pos('auvp', 'a0', 'BTG', 'BOND1', { type: 'FIXED_INCOME', subtype: 'TREASURY', referenceDate: '2026-12-21' })];
  const current = [pos('auvp', 'z0', 'BTG', 'SHARE3', { quantity: 42, referenceDate: '2026-12-21' }), pos('auvp', 'z0', 'BTG', 'OTHER3', { referenceDate: '2026-12-21' }), pos('auvp', 'z0', 'BTG', 'BOND1', { type: 'FIXED_INCOME', subtype: 'TREASURY', referenceDate: '2026-12-21' })];
  const result = mergePositions([...behind, ...current], SOURCE_PRIORITY);
  assert.equal(result.kept.find((p) => p.code === 'SHARE3')!.quantity, 42);
  assert.equal(result.kept.length, 3);
  // The same answer whatever the order the connections are read in.
  assert.deepEqual(ids(mergePositions([...current, ...behind], SOURCE_PRIORITY).kept), ids(result.kept));
});
