import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costFromTrades, normalizeTrade, type Trade } from '../../../src/adapters/pluggy/trades.ts';

const trade = (id: string, side: 'BUY' | 'SELL', quantity: number, amount: number, day = '2026-01-01'): Trade => ({ id, day, side, quantity, amount });

test('only purchases and sales with a quantity, an amount and a day are trades', () => {
  assert.deepEqual(normalizeTrade({ id: 'a', type: 'BUY', quantity: 2, amount: 10.5, tradeDate: '2026-03-04T00:00:00.000Z' }), { id: 'a', day: '2026-03-04', side: 'BUY', quantity: 2, amount: 1050 });
  assert.equal(normalizeTrade({ id: 'a', type: 'TRANSFER', quantity: 2, amount: 10 }), null);
  assert.equal(normalizeTrade({ id: 'a', type: 'TAX', quantity: 1, amount: 3, date: '2026-01-01T00:00:00Z' }), null);
  assert.equal(normalizeTrade({ id: 'a', type: 'BUY', quantity: 0, amount: 10, date: '2026-01-01T00:00:00Z' }), null);
  assert.equal(normalizeTrade({ id: 'a', type: 'BUY', quantity: 1, date: '2026-01-01T00:00:00Z' }), null);
});

test('the cost is the average price of what is still held, whatever order the trades arrive in', () => {
  const trades = [trade('s', 'SELL', 4, 9999, '2026-03-01'), trade('b2', 'BUY', 10, 1200, '2026-02-01'), trade('b1', 'BUY', 10, 1000, '2026-01-01')];
  // 20 bought for 2200 (110 each); 4 sold at the average price leaves 16 held at 1760.
  assert.equal(costFromTrades(trades, 16), 1760);
});

test('a history that does not add up to the quantity held gives no cost', () => {
  assert.equal(costFromTrades([trade('b', 'BUY', 10, 1000)], 12), null, 'bought before the history starts');
  assert.equal(costFromTrades([trade('b', 'BUY', 10, 1000)], 8), null, 'a transfer out the trades do not show');
  assert.equal(costFromTrades([trade('s', 'SELL', 1, 100)], 1), null, 'a sale with nothing held');
  assert.equal(costFromTrades([], 1), null);
  assert.equal(costFromTrades([trade('b', 'BUY', 1, 100)], null), null);
});

test('a fractional quantity matches within rounding', () => {
  assert.equal(costFromTrades([trade('a', 'BUY', 0.1, 150), trade('b', 'BUY', 0.2, 310)], 0.30000000000000004), 460);
});
