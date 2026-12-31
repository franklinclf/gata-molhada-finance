import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { eachKey, readChain, readHealth, type Source } from '../../src/api/sources.ts';
import { brNumber, parseCvm, parseFiis, parseFundamentus, readFundamentals, refreshFundamentals } from '../../src/api/fundamentals.ts';
import { parseB3Quote } from '../../src/api/quotes.ts';
import { unzipFile } from '../../src/api/zip.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-01T12:00:00Z');
interface V { a: number; b: number }

test('the next source is asked only for what is missing, and the first value of a field stays', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  const asked: string[][] = [];
  const source = (id: string, give: Record<string, Partial<V>>): Source<V> => ({ id, read: async (keys) => (asked.push([...keys]), give) });
  const found = await readChain<V>(store, NOW, ['x', 'y'], [source('one', { x: { a: 1, b: 2 }, y: { a: 3 } }), source('two', { y: { a: 9, b: 4 } })], (_, v) => v.a !== undefined && v.b !== undefined);
  assert.deepEqual(asked, [['x', 'y'], ['y']]);
  assert.deepEqual(found.y, { value: { a: 3, b: 4 }, from: { a: 'one', b: 'two' } });
});

test('a source that fails three times in a row is left alone for six hours', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  let calls = 0;
  const down: Source<V> = { id: 'down', read: async () => { calls++; throw new Error('HTTP 500'); } };
  for (let i = 0; i < 5; i++) await readChain<V>(store, NOW, ['x'], [down], () => true);
  assert.equal(calls, 3);
  assert.deepEqual([readHealth(store).down!.fails, readHealth(store).down!.error], [3, 'HTTP 500']);
  await readChain<V>(store, new Date(NOW.getTime() + 7 * 3_600_000), ['x'], [down], () => true);
  assert.equal(calls, 4);
});

test('asking key by key fails only when every key failed', async () => {
  const read = async (k: string) => { if (k === 'bad') throw new Error('x'); return k === 'none' ? null : { a: 1 }; };
  assert.deepEqual(await eachKey<V>(['ok', 'bad', 'none'], read), { ok: { a: 1 } });
  await assert.rejects(eachKey<V>(['bad'], read));
});

const table = (header: string[], row: string[]) => `<table><tr>${header.map((h) => `<th>${h}</th>`).join('')}</tr><tr>${row.map((c) => `<td><span>${c}</span></td>`).join('')}</tr></table>`;

test('a Fundamentus table is read by the names of its columns, and a changed one is refused', () => {
  const header = ['Papel', 'Segmento', 'Dividend Yield', 'P/VP', 'Qtd de imóveis', 'Vacância Média'];
  assert.deepEqual(parseFundamentus(table(header, ['ABCD11', 'Outros', '9,50%', '0,90', '4', '2,00%'])), { ABCD11: { pvp: 0.9, dy: 0.095, vacancy: 0.02 } });
  // Without properties a vacancy of zero means nothing, a zero ratio is unknown, and an absurd value is a page read wrong.
  assert.deepEqual(parseFundamentus(table(header, ['ABCD11', 'Outros', '900,00%', '0,00', '0', '0,00%'])), { ABCD11: {} });
  assert.throws(() => parseFundamentus(table(['Papel', 'Cotação'], ['ABCD11', '1,00'])));
  assert.throws(() => parseFundamentus('<html>manutenção</html>'));
  assert.equal(brNumber('1.234,5'), 1234.5);
  assert.equal(brNumber('-'), undefined);
});

test('the summary of a fiis.com.br page gives the ratio and the yield', () => {
  assert.deepEqual(parseFiis('<div>DY 12m <b>9,88%</b></div> <div>P/VP <b>0,92</b></div>'), { pvp: 0.92, dy: 0.0988 });
  assert.throws(() => parseFiis('<div>Página não encontrada</div>'));
});

/** A zip with one deflated file per entry, as far as the reader looks. */
function zipOf(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const body = deflateRawSync(Buffer.from(text, 'latin1'));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), body);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('the book value of a quota comes from the latest month of the CVM report, found by the ISIN', () => {
  const zip = zipOf({
    'inf_mensal_fii_geral_2026.csv': 'CNPJ_Fundo_Classe;Codigo_ISIN\n00.000.000/0001-00;BRABCDCTF000\n',
    'inf_mensal_fii_complemento_2026.csv': 'CNPJ_Fundo_Classe;Data_Referencia;Valor_Patrimonial_Cotas\n00.000.000/0001-00;2026-11-01;101.5\n00.000.000/0001-00;2026-10-01;99\n',
  });
  assert.equal(unzipFile(zip, 'missing.csv'), null);
  assert.deepEqual(parseCvm(zip, 2026, ['ABCD11', 'EFGH3']), { ABCD11: { vp: 10150 } });
  assert.throws(() => parseCvm(zip, 2025, ['ABCD11']));
});

test('a B3 quotation gives the price, nothing for an unknown ticker, and an error for another shape', () => {
  const body = (curPrc: unknown) => JSON.stringify({ BizSts: { cd: 'OK' }, Trad: [{ scty: { SctyQtn: { curPrc, prcFlcn: -1.5 } } }] });
  assert.deepEqual(parseB3Quote(body(10.25)), { price: 1025, change: -0.015 });
  assert.equal(parseB3Quote('{"BizSts":{"cd":"NOK"}}'), null);
  assert.throws(() => parseB3Quote(body('x')));
});

test('indicators are read once a day, a ticker without any included, and a page that is not there is not a failure', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, NOW.toISOString());
  const pos = (code: string) => ({ externalId: code, externalItemId: 'item', institution: 'Corretora', type: 'EQUITY', subtype: 'STOCK', name: 'x', code, balance: 1000, amountOriginal: null, quantity: 1, purchaseDate: null, dueDate: null, referenceDate: '2026-12-01', status: 'ACTIVE', rateType: null, rate: null });
  store.replaceSourceInvestments('pluggy', ['item'], [pos('ABCD3'), pos('WXYZ11')], NOW.toISOString());
  let asked = 0;
  const web = {
    text: async (url: string) => {
      asked++;
      if (url.includes('fiis.com.br')) throw new Error('HTTP 404');
      return table(['Papel', 'P/L', 'P/VP', 'Div.Yield'], ['ABCD3', '8,00', '1,20', '5,00%']);
    },
    bytes: async () => { throw new Error('down'); },
  };
  assert.equal(await refreshFundamentals(store, NOW, web), 1);
  assert.equal(readFundamentals(store).ABCD3!.pvp, 1.2);
  assert.equal(readHealth(store)['fiis.com.br']!.fails, 0);
  const before = asked;
  assert.equal(await refreshFundamentals(store, new Date(NOW.getTime() + 3_600_000), web), 0);
  assert.equal(asked, before);
});

test('the health of the sources is served', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  await readChain<V>(store, NOW, ['x'], [{ id: 'one', read: async () => ({}) }], () => true);
  const answer = apiRoute('GET', '/api/market/status', new URLSearchParams(), store, NOW, '');
  assert.deepEqual(answer, { status: 200, body: { sources: [{ source: 'one', fails: 0, okAt: NOW.toISOString() }] } });
});
