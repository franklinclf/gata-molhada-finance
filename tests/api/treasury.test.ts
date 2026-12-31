import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseTreasury, refreshTreasury } from '../../src/api/treasury.ts';
import { readTreasury, titleOf, treasuryType } from '../../src/api/treasury-cache.ts';
import { investmentsView } from '../../src/api/investments.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-02T12:00:00Z');
const csv = [
  'Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha',
  'Tesouro Selic;01/03/2029;30/11/2026;0,05;0,06;101,00;100,00;100,00',
  'Tesouro Selic;01/03/2029;01/12/2026;0,05;0,06;102,00;101,00;101,00',
  'Tesouro IPCA+;15/05/2035;01/12/2026;6,00;6,10;51,00;50,00;50,00',
  'Tesouro Selic;01/03/2025;01/03/2025;0,05;0,06;90,00;90,00;90,00',
].join('\n');

test('the latest price of each title still traded is read, with the one before', () => {
  const titles = parseTreasury(csv);
  assert.deepEqual(titles.map((t) => [t.type, t.maturity, t.day, t.sell, t.before]), [['selic', '2029-03-01', '2026-12-01', 10100, 10000], ['ipca', '2035-05-15', '2026-12-01', 5000, null]]);
  assert.throws(() => parseTreasury('outra;coisa\n1;2'));
});

test('a name tells the kind of title, and a position takes the one with its maturity', () => {
  assert.deepEqual(['Tesouro Selic 2029', 'LFT', 'Tesouro IPCA+ 2035', 'NTN-B PRINC', 'NTN-B', 'Tesouro Prefixado com Juros Semestrais 2035', 'LTN', 'Tesouro RendA+ 2040', 'CDB Banco'].map(treasuryType),
    ['selic', 'selic', 'ipca', 'ipca', 'ipca-juros', 'pre-juros', 'pre', 'renda', null]);
  const titles = parseTreasury(csv);
  assert.equal(titleOf({ name: 'Tesouro Selic', dueDate: '2029-03-01' }, titles)?.maturity, '2029-03-01');
  assert.equal(titleOf({ name: 'Tesouro Selic 2029', dueDate: null }, titles)?.maturity, '2029-03-01');
  assert.equal(titleOf({ name: 'Tesouro Selic', dueDate: '2027-03-01' }, titles), null);
});

test('a position is worth its quantity at the official price, unless that is far from what the source says', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, NOW.toISOString());
  const pos = (externalId: string, quantity: number, balance: number) => ({ externalId, externalItemId: 'item', institution: 'Corretora', type: 'FIXED_INCOME', subtype: 'TREASURY', name: 'Tesouro Selic 2029', code: null, balance, amountOriginal: null, quantity, purchaseDate: null, dueDate: '2029-03-01', referenceDate: '2026-12-01', status: 'ACTIVE', rateType: null, rate: null });
  assert.equal(await refreshTreasury(store, NOW, async () => csv), false);
  // The second one counts the whole application as one unit.
  store.replaceSourceInvestments('pluggy', ['item'], [pos('a', 10, 100000), pos('b', 1, 100000)], NOW.toISOString());
  assert.equal(await refreshTreasury(store, NOW, async () => csv), true);
  const rows = investmentsView(store, NOW).positions;
  assert.deepEqual(rows.map((r) => [r.value, r.officialAt ?? null]).sort(), [[100000, null], [101000, '2026-12-01']]);
  assert.equal(await refreshTreasury(store, new Date(NOW.getTime() + 13 * 3_600_000), async () => { throw new Error('down'); }), false);
  assert.equal(readTreasury(store)!.titles.length, 2);
});
