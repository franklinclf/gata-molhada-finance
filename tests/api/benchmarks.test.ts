import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { benchmarkView, parseCdi, parseIndexYear, parseYahoo, refreshBenchmarks } from '../../src/api/benchmarks.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-08T15:00:00Z');
const cdi = JSON.stringify([{ data: '03/12/2026', valor: '0.05' }, { data: '04/12/2026', valor: '0.05' }, { data: '07/12/2026', valor: 'x' }]);
const yahoo = JSON.stringify({ chart: { result: [{ timestamp: [1764806400, 1764892800, 1764979200], indicators: { quote: [{ close: [100, null, 110] }] } }] } });

test('the CDI and the index charts are read from the sources and skip rows that are not numbers', () => {
  assert.deepEqual(parseCdi(cdi), [['2026-12-03', 0.05], ['2026-12-04', 0.05]]);
  assert.deepEqual(parseYahoo(yahoo), [['2025-12-04', 100], ['2025-12-06', 110]]);
  assert.deepEqual(parseYahoo('{}'), []);
});

test('the series are kept, read again only after half a day, and shown as an index of 100 from the chosen day', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  let calls = 0;
  const get = async (url: string) => {
    calls += 1;
    return url.includes('bcb.gov.br') ? cdi : yahoo;
  };
  assert.equal(await refreshBenchmarks(store, NOW, get), true);
  assert.equal(calls, 9);
  assert.equal(await refreshBenchmarks(store, new Date(NOW.getTime() + 3_600_000), get), false);
  assert.equal(calls, 9);
  const view = benchmarkView(store, '2026-12-04');
  const rate = view.series.find((s) => s.key === 'cdi')!;
  assert.equal(rate.points.length, 1);
  assert.ok(Math.abs(rate.points[0]!.index - 100.05) < 1e-9);
  const all = benchmarkView(store, '2025-01-01');
  assert.deepEqual(all.series.find((s) => s.key === 'sp500')!.points.map((p) => Math.round(p.index)), [100, 110]);
  assert.equal(apiRoute('GET', '/api/investments/benchmarks', new URLSearchParams({ from: '2025-01-01' }), store, NOW, '')?.status, 200);
  assert.equal(apiRoute('GET', '/api/investments/benchmarks', new URLSearchParams({ from: 'x' }), store, NOW, '')?.status, 400);
});

test('a source that fails leaves the last values, and all of them failing changes nothing', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  assert.equal(await refreshBenchmarks(store, NOW, async () => { throw new Error('down'); }), false);
  assert.deepEqual(benchmarkView(store, '2020-01-01'), { fetchedAt: null, series: [] });
  assert.equal(await refreshBenchmarks(store, NOW, async (url) => { if (url.includes('bcb')) return cdi; throw new Error('down'); }), true);
  assert.deepEqual(benchmarkView(store, '2020-01-01').series.map((s) => s.key), ['cdi']);
});

test('a year of a B3 index is read from its grid of days by months', () => {
  const text = JSON.stringify({ results: [{ day: 2, rateValue1: '1.000,50', rateValue2: null }, { day: 1, rateValue2: '1.010,00' }] });
  assert.deepEqual(parseIndexYear(text, 2026), [['2026-01-02', 1000.5], ['2026-02-01', 1010]]);
  assert.deepEqual(parseIndexYear('{}', 2026), []);
});
