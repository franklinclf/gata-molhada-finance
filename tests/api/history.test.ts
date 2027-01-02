import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ignoreBrokerTrade, readBrokerTrades, saveBrokerTrades } from '../../src/api/broker-trades.ts';
import { deductionsOf, paySources, saveTaxMark } from '../../src/api/tax-history.ts';
import { readTrades } from '../../src/api/tax-trades.ts';
import type { EffectiveTransaction } from '../../src/api/scope.ts';
import type { SourceInvestment } from '../../src/core/types.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-06-15T12:00:00Z');
const position = (code: string, trades: SourceInvestment['trades']) => ({ code, subtype: 'STOCK', trades }) as SourceInvestment;
const buy = (id: string, day: string, quantity: number, amount: number) => ({ id, day, side: 'BUY' as const, quantity, amount });

test('a new read replaces the trades of an asset from its first day on, and older ones stay', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  saveBrokerTrades(store, [position('ABCD3', [buy('a', '2026-02-01', 1, 100), buy('b', '2026-03-01', 2, 200)])], NOW);
  // The connection was made again: the second order comes with another id.
  saveBrokerTrades(store, [position('ABCD3F', [buy('c', '2026-03-01', 2, 200)])], NOW);
  assert.deepEqual(readBrokerTrades(store).map((t) => [t.id, t.code]), [['a', 'ABCD3'], ['c', 'ABCD3']]);
  assert.equal(ignoreBrokerTrade(store, 'a', NOW), true);
  assert.deepEqual([readBrokerTrades(store).map((t) => t.id), ignoreBrokerTrade(store, 'a', NOW)], [['c'], false]);
  assert.deepEqual(readTrades(store).map((t) => [t.id, t.from, t.asset]), [['c', 'broker', 'stock']]);
});

const tx = (id: string, amount: number, description: string, extra: Partial<EffectiveTransaction> = {}) =>
  ({ id, accountId: 'a', occurredAt: '2026-03-10T12:00:00Z', amount, description, title: description, category: null, role: null, reversal: null, counterparty: null, operation: null, ...extra }) as EffectiveTransaction;

test('pharmacies stay out of the deductions, and only what the owner confirms is taken', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const health = (id: string, amount: number, description: string) => tx(id, amount, description, { category: 'Saúde' });
  const year = [health('1', -5000, 'Clinica Exemplo'), health('2', -900, 'Drogaria Exemplo'), health('3', 1000, 'Reembolso Exemplo'), health('4', -700, 'Loja Exemplo')];
  const before = deductionsOf(store, year);
  assert.deepEqual([before.left, before.deductions[0]!.total, before.deductions[0]!.confirmed], [1, 4700, 0]);
  assert.deepEqual(before.deductions[0]!.items.map((i) => [i.id, i.likely]), [['1', true], ['3', false], ['4', false]]);
  for (const [key, value] of [['1', true], ['3', true], ['4', false]] as const) saveTaxMark(store, { type: 'deduction', key, value }, NOW);
  const after = deductionsOf(store, year).deductions[0]!;
  assert.deepEqual([after.total, after.confirmed], [4000, 4000]);
});

test('salaries are listed by payer, and the mark of the owner stays', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const year = [tx('1', 500_000, 'Salário EMPRESA EXEMPLO'), tx('2', 500_000, 'Salário EMPRESA EXEMPLO'), tx('3', 2000, 'Pix recebido de alguém')];
  saveTaxMark(store, { type: 'pay', key: 'EMPRESA EXEMPLO', value: 'bolsa' }, NOW);
  assert.deepEqual(paySources(store, year, [{ id: 'a', kind: 'checking' }]), [{ payer: 'EMPRESA EXEMPLO', total: 1_000_000, count: 2, months: 1, guess: 'salario', mark: 'bolsa', person: false, byMonth: { '2026-03': 1_000_000 } }]);
  assert.equal(saveTaxMark(store, { type: 'pay', key: 'x', value: 'outra coisa' }, NOW).ok, false);
});
