import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foldRows, type FoldRow } from '../../web/src/pages/tx-groups.ts';

const row = (id: string, amount: number, description: string, extra: Partial<FoldRow> = {}): FoldRow => ({ id, accountId: 'broker', amount, description, occurredAt: '2026-03-10T15:00:00.000Z', role: 'investment', category: 'Investimentos', state: 'confirmed', ...extra });
const PAPER = 'CDB BANCO EXEMPLO S.A. - Venc: 2028-01-01 CDB123';
const plain = { hideFees: false, byCategory: false };

test('a sale takes its taxes and the swept net, even when the sweep is dated the next day', () => {
  const rows = [
    row('sweep', -9900, 'CONTA REMUNERADA - APLICAÇÃO AUTOMÁTICA', { occurredAt: '2026-03-11T03:20:00.000Z' }),
    row('iof', -80, `IOF - ${PAPER}`, { role: null, category: 'Impostos e taxas' }),
    row('sale', 10000, `VENDA - ${PAPER}`),
    row('ir', -20, `IRRF - ${PAPER}`, { role: null, category: 'Impostos e taxas' }),
  ];
  const [entry, ...rest] = foldRows(rows, plain);
  assert.equal(rest.length, 0);
  assert.ok(entry?.kind === 'asset');
  assert.deepEqual([entry.main.id, entry.taxes, entry.net, entry.rows.length], ['sale', -100, 9900, 4]);
});

test('two sides of a move on one day are one entry, each side used once', () => {
  const rows = [
    row('out', -5000, 'Tef', { accountId: 'bank' }),
    row('in', 5000, 'RECEBIMENTO TRANSFERÊNCIA'),
    row('other', -5000, 'Pix', { accountId: 'bank', role: null }),
    row('late', 5000, 'Pix', { accountId: 'third', role: 'own_transfer', occurredAt: '2026-03-12T15:00:00.000Z' }),
  ];
  const entries = foldRows(rows, plain);
  assert.deepEqual(entries.map((e) => e.kind), ['pair', 'row', 'row']);
  assert.ok(entries[0]?.kind === 'pair' && entries[0].out.id === 'out' && entries[0].in.id === 'in');
});

test('hidden fees stay in the entries, and a category of one day folds into one', () => {
  const rows = [
    row('fee', -3, 'LIQ BOLSA - TX EMOL B3', { role: null, category: 'Impostos e taxas' }),
    row('a', -100, 'Mercado', { role: null, category: 'Alimentação' }),
    row('b', -200, 'Padaria', { role: null, category: 'Alimentação' }),
    row('c', -300, 'Padaria', { role: null, category: 'Alimentação', occurredAt: '2026-03-09T15:00:00.000Z' }),
  ];
  const entries = foldRows(rows, { hideFees: true, byCategory: true });
  assert.deepEqual(entries.map((e) => [e.kind, e.hidden ?? false, e.rows.length]), [['row', true, 1], ['category', false, 2], ['row', false, 1]]);
});
