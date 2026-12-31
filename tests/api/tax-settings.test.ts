import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { TAX_YEARS } from '../../src/core/tax-rules.ts';
import { effectiveRules, effectiveSecurities, ruleFields, saveRule } from '../../src/api/tax-settings.ts';
import { estimateMaturity } from '../../src/api/fixed-income.ts';
import { tradeTaxes, type Trade } from '../../src/api/tax-trades.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-02T12:00:00Z');

test('a figure can be changed and brought back, one at a time or all at once', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  assert.equal(saveRule(store, '2026', 'swingRate', 0.175, NOW).ok, true);
  assert.equal(saveRule(store, '2026', 'monthly.1.upTo', 300000, NOW).ok, true);
  assert.equal(effectiveRules(store, 2026).swingRate, 0.175);
  assert.equal(effectiveRules(store, 2026).monthly[1]!.upTo, 300000);
  assert.equal(effectiveRules(store, 2027).swingRate, 0.15);
  assert.equal(TAX_YEARS[2026]!.swingRate, 0.15);
  assert.equal(ruleFields(store, '2026').find((f) => f.path === 'swingRate')!.standard, 0.15);
  saveRule(store, '2026', 'swingRate', null, NOW);
  assert.equal(effectiveRules(store, 2026).swingRate, 0.15);
  saveRule(store, '2026', null, null, NOW);
  assert.equal(effectiveRules(store, 2026).monthly[1]!.upTo, 282665);
});

test('a value out of range or an unknown rule is refused', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  for (const [scope, path, value] of [['2026', 'swingRate', 15], ['2026', '__proto__.x', 1], ['2026', 'stockExemptSales', -1], ['1999', 'swingRate', 0.1], ['securities', 'LCI.from', 'amanhã']] as const) assert.equal(saveRule(store, scope, path, value, NOW).ok, false);
});

test('a title is taxed by the day it was bought, and the owner can change the date and the rate', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const net = (purchaseDay: string) => {
    const e = estimateMaturity({ subtype: 'LCI', name: 'LCI', value: 100000, cost: 100000, purchaseDay, dueDay: '2029-01-01' }, { finalValue: 120000 }, null, { cdi: 10, ipca: 4 }, purchaseDay, { table: effectiveRules(store, 2026).fixedIncome, securities: effectiveSecurities(store) })!;
    return e.gross - e.net;
  };
  assert.equal(net('2026-12-31'), 0);
  assert.equal(net('2027-01-02'), 1000);
  saveRule(store, 'securities', 'LCI.after', 0.075, NOW);
  assert.equal(net('2027-01-02'), 1500);
  assert.equal(effectiveSecurities(store).LCA.after, 0.05);
});

test('crypto taxes each gain, and day-trade sales count in the share exemption', () => {
  const trade = (id: string, day: string, code: string, asset: Trade['asset'], side: Trade['side'], quantity: number, amount: number): Trade => ({ id, day, code, asset, side, quantity, amount, from: 'typed' });
  const opening = { losses: { swing: 0, daytrade: 0, fii: 0 }, positions: [{ code: 'BTC', quantity: 1, cost: 1000000 }, { code: 'ETH', quantity: 1, cost: 1000000 }, { code: 'ABCD3', quantity: 100, cost: 500000 }] };
  const [month] = tradeTaxes([
    trade('1', '2026-03-02', 'BTC', 'crypto', 'sell', 1, 3000000),
    trade('2', '2026-03-03', 'ETH', 'crypto', 'sell', 1, 600000),
    trade('3', '2026-03-04', 'ABCD3', 'stock', 'sell', 100, 1500000),
    trade('4', '2026-03-05', 'EFGH3', 'stock', 'buy', 100, 600000),
    trade('5', '2026-03-05', 'EFGH3', 'stock', 'sell', 100, 600000),
  ], opening, TAX_YEARS[2026]!).months;
  assert.equal(month!.tax.crypto, 300000);
  assert.equal(month!.exempt.stock, 0);
  assert.equal(month!.tax.swing, 150000);
});
