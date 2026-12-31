import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { MANUAL_KEY } from '../../src/api/manual-investments.ts';
import { addTrade, importTrades, readOpening, readTrades, removeTrade, saveOpening, tradeTaxes, type Opening, type Trade, type TradeAsset } from '../../src/api/tax-trades.ts';
import { taxYear } from '../../src/core/tax-rules.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-07T15:00:00Z');
const RULES = taxYear(2026);
const NONE: Opening = { losses: { swing: 0, daytrade: 0, fii: 0 }, positions: [] };
const open = () => openSqliteStore(':memory:', MIGRATIONS);

let n = 0;
const t = (day: string, code: string, side: 'buy' | 'sell', quantity: number, amount: number, asset: TradeAsset = 'stock'): Trade => ({ id: `t${n++}`, day, code, asset, side, quantity, amount, from: 'typed' });

test('share sales up to the limit are exempt, one cent above they are taxed', () => {
  const run = (sale: number) => tradeTaxes([t('2026-01-05', 'ABCD3', 'buy', 100, 1_000_000), t('2026-02-05', 'ABCD3', 'sell', 100, sale)], NONE, RULES).months[1]!;
  const exempt = run(2_000_000);
  assert.equal(exempt.exempt.stock, 1_000_000);
  assert.deepEqual(exempt.darfs, []);
  const taxed = run(2_000_001);
  assert.equal(taxed.exempt.stock, 0);
  assert.deepEqual(taxed.darfs, [{ code: '6015', amount: 150_000 }]);
  assert.equal(taxed.due, '2026-03-31');
});

test('losses carry within their bucket, also from an exempt month', () => {
  const out = tradeTaxes(
    [
      t('2026-01-05', 'ABCD3', 'buy', 100, 1_000_000),
      t('2026-01-20', 'ABCD3', 'sell', 50, 400_000), // loss of 100_000 in an exempt month
      t('2026-02-05', 'BOVT11', 'buy', 10, 100_000, 'etf'),
      t('2026-02-05', 'FUND11', 'buy', 10, 100_000, 'fii'),
      t('2026-03-05', 'BOVT11', 'sell', 10, 400_000, 'etf'),
      t('2026-03-05', 'FUND11', 'sell', 10, 150_000, 'fii'),
    ],
    NONE,
    RULES,
  );
  const march = out.months[2]!;
  assert.equal(march.tax.swing, 30_000); // (300_000 - 100_000) at 15%
  assert.equal(march.tax.fii, 10_000);
  assert.deepEqual(out.losses, { swing: 0, daytrade: 0, fii: 0 });
  assert.deepEqual(out.positions, [{ code: 'ABCD3', asset: 'stock', quantity: 50, cost: 500_000 }]);
});

test('a day trade is taxed apart and keeps the average price', () => {
  const out = tradeTaxes(
    [t('2026-01-05', 'ABCD3', 'buy', 100, 100_000), t('2026-02-05', 'ABCD3', 'sell', 10, 30_000), t('2026-02-05', 'ABCD3', 'buy', 10, 20_000)],
    { ...NONE, losses: { swing: 0, daytrade: 4_000, fii: 0 } },
    RULES,
  );
  assert.equal(out.months[1]!.result.daytrade, 10_000);
  assert.equal(out.months[1]!.tax.daytrade, 1_200);
  assert.deepEqual(out.positions, [{ code: 'ABCD3', asset: 'stock', quantity: 100, cost: 100_000 }]);
});

test('a DARF below the minimum is added to a later one', () => {
  const out = tradeTaxes(
    [t('2026-01-05', 'FUND11', 'buy', 2, 20_000, 'fii'), t('2026-02-05', 'FUND11', 'sell', 1, 13_000, 'fii'), t('2026-03-05', 'FUND11', 'sell', 1, 13_000, 'fii')],
    NONE,
    RULES,
  );
  assert.deepEqual(out.months[1]!.darfs, []);
  assert.equal(out.months[1]!.carried, 600);
  assert.deepEqual(out.months[2]!.darfs, [{ code: '6015', amount: 1_200 }]);
});

test('crypto is taxed above its own limit and does not carry losses', () => {
  const out = tradeTaxes(
    [
      t('2026-01-05', 'BTC', 'buy', 1, 9_000_000, 'crypto'),
      t('2026-02-05', 'BTC', 'sell', 0.25, 2_000_000, 'crypto'),
      t('2026-03-05', 'BTC', 'sell', 0.5, 6_500_000, 'crypto'),
    ],
    NONE,
    RULES,
  );
  assert.equal(out.months[1]!.tax.crypto, 0);
  assert.deepEqual(out.months[2]!.darfs, [{ code: '4600', amount: 300_000 }]);
  assert.deepEqual(out.losses, NONE.losses);
});

test('a sale beyond the position warns and taxes only the covered part', () => {
  const out = tradeTaxes([t('2026-02-05', 'FUND11', 'sell', 20, 400_000, 'fii')], { ...NONE, positions: [{ code: 'FUND11', quantity: 10, cost: 100_000 }] }, RULES);
  assert.equal(out.months[0]!.tax.fii, 20_000);
  assert.equal(out.warnings.length, 1);
});

const B3 = [
  'Data do Negócio\tTipo de Movimentação\tMercado\tInstituição\tCódigo de Negociação\tQuantidade\tPreço\tValor',
  '05/01/2026\tCompra\tMercado Fracionário\tCorretora Teste\tABCD3F\t5\tR$ 250,00\tR$ 1.250,00',
  '05/01/2026\tCompra\tMercado Fracionário\tCorretora Teste\tABCD3F\t5\tR$ 250,00\tR$ 1.250,00',
  '06/02/2026\tVenda\tMercado à Vista\tCorretora Teste\tXPTO11\t2\tR$ 100,00\tR$ 200,00',
  '',
].join('\n');

test('imports the B3 export once, keeping equal orders', () => {
  const store = open();
  const first = importTrades(store, B3, NOW);
  assert.equal(first.added, 3);
  assert.equal(first.errors.length, 1); // XPTO11 taken as a fund
  assert.deepEqual(importTrades(store, B3, NOW), { added: 0, skipped: 3, errors: [] });
  const [a, , c] = readTrades(store);
  assert.deepEqual({ ...a, id: '' }, { id: '', day: '2026-01-05', code: 'ABCD3', asset: 'stock', side: 'buy', quantity: 5, amount: 125_000, from: 'imported' });
  assert.equal(c!.asset, 'fii');
});

test('imports the simple header and reports bad lines', () => {
  const store = open();
  const out = importTrades(store, 'data;codigo;tipo;quantidade;valor\n05/01/2026;BTC;compra;0,015;1.000,00\n31/02/2026;ABCD3;compra;1;1,00\n05/01/2026;BTC;compra;0.015;10,00', NOW);
  assert.equal(out.added, 1);
  assert.deepEqual(out.errors, ['Linha 3: data inválida.', 'Linha 4: quantidade inválida.']);
  assert.equal(readTrades(store)[0]!.quantity, 0.015);
  assert.equal(importTrades(store, 'a;b\n1;2', NOW).errors.length, 1);
});

test('typed investments count once', () => {
  const store = open();
  const manual = (id: string, code: string, quantity: number, side?: 'sell') => ({ id, code, quantity, side, kind: 'STOCK', amount: 10_000, day: '2026-03-02', settledAt: null });
  store.setSetting(MANUAL_KEY, JSON.stringify([manual('m1', 'ABCD3', 10), manual('v1', 'ABCD3', 4, 'sell'), { ...manual('m2', 'X', 1), code: null, kind: 'CDB' }]), NOW.toISOString());
  for (const quantity of [6, 4]) assert.equal(addTrade(store, { day: '2026-03-02', code: 'abcd3', asset: 'stock', side: 'buy', quantity, amount: 5_000 }, NOW).ok, true);
  assert.deepEqual(readTrades(store).map((x) => [x.from, x.side, x.quantity]), [['typed', 'buy', 6], ['typed', 'buy', 4], ['manual', 'sell', 4]]);
});

test('validates what is typed', () => {
  const store = open();
  const good = { day: '2026-03-02', code: 'ABCD3', asset: 'stock', side: 'buy', quantity: 1, amount: 100 };
  for (const wrong of [{ day: '2027-01-01' }, { code: 'ABCDA123' }, { asset: 'x' }, { quantity: 0 }, { amount: 1.5 }]) assert.equal(addTrade(store, { ...good, ...wrong }, NOW).ok, false);
  const added = addTrade(store, good, NOW);
  assert.ok(added.ok);
  assert.equal(removeTrade(store, added.value.id, NOW).ok, true);
  assert.equal(removeTrade(store, added.value.id, NOW).ok, false);
  assert.deepEqual(readOpening(store), NONE);
  assert.equal(saveOpening(store, { losses: { swing: -1 } }, NOW).ok, false);
  assert.equal(saveOpening(store, { positions: [{ code: 'ABCD3', quantity: 2, cost: 300 }] }, NOW).ok, true);
  assert.deepEqual(readOpening(store).positions, [{ code: 'ABCD3', quantity: 2, cost: 300 }]);
});
