import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseDocuments, refreshDocuments } from '../../src/api/documents.ts';
import { documentsView } from '../../src/api/documents-cache.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { zipOf } from './zip-of.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-02T12:00:00Z');
const row = (id: number, category: string, kind: string, about: string, status = 'AC') =>
  ({ id, dataEntrega: '01/12/2026 18:00', dataReferencia: '11/2026', categoriaDocumento: category, tipoDocumento: kind, especieDocumento: about, status });
const answer = JSON.stringify({ data: [row(3, 'Assembleia', 'AGE', 'Carta Consulta'), row(2, 'Relatórios', 'Relatório Gerencial ', ''), row(1, 'Fato Relevante', '', ''), row(4, 'Relatórios', 'Outro', '', 'IC')] });

test('the active documents are read, named by what they are', () => {
  assert.deepEqual(parseDocuments(answer)!.map((d) => [d.id, d.on, d.ref, d.title]), [
    [3, '2026-12-01', '11/2026', 'Assembleia (AGE): Carta Consulta'], [2, '2026-12-01', '11/2026', 'Relatório Gerencial'], [1, '2026-12-01', '11/2026', 'Fato Relevante'],
  ]);
  assert.equal(parseDocuments('{"erro":1}'), null);
});

test('a fund is found by its ISIN, and keeps what was read when the source is down', async () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, NOW.toISOString());
  const pos = (externalId: string, code: string) => ({ externalId, externalItemId: 'item', institution: 'Corretora', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', name: code, code, balance: 1000, amountOriginal: null, quantity: 1, purchaseDate: null, dueDate: null, referenceDate: '2026-12-01', status: 'ACTIVE', rateType: null, rate: null });
  store.replaceSourceInvestments('pluggy', ['item'], [pos('a', 'ABCD11'), pos('b', 'WXYZ11')], NOW.toISOString());
  const report = zipOf({ 'inf_mensal_fii_geral_2026.csv': 'CNPJ_Fundo_Classe;Codigo_ISIN\n00.000.000/0001-00;BRABCDCTF000' });
  const asked: string[] = [];
  const web = { bytes: async () => report, text: async (url: string) => { asked.push(url); return answer; } };
  assert.equal(await refreshDocuments(store, NOW, web), 1);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /cnpjFundo=00000000000100&/);
  const later = new Date(NOW.getTime() + 13 * 3_600_000);
  assert.equal(await refreshDocuments(store, later, { bytes: web.bytes, text: async () => { throw new Error('down'); } }), 0);
  const funds = documentsView(store).funds;
  assert.deepEqual(funds.map((f) => [f.code, f.docs.length]), [['ABCD11', 3]]);
  assert.match(funds[0]!.docs[0]!.url, /exibirDocumento\?id=3&/);
});
