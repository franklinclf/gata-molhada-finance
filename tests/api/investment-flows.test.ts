import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monthlyFlows, type FlowRow } from '../../src/api/investment-flows.ts';
import type { ManualInvestment } from '../../src/api/manual-investments.ts';

const row = (id: string, accountId: string, amount: number, description: string, extra: Partial<FlowRow> = {}): FlowRow => ({ id, accountId, amount, description, occurredAt: '2026-03-10T15:00:00.000Z', operation: null, role: 'investment', status: 'posted', excluded: false, ...extra });
const entry = (id: string, amount: number, side?: 'sell', day = '2026-03-10'): ManualInvestment => ({ id, name: 'CDB Banco Exemplo', code: null, kind: 'CDB', institution: null, quantity: null, amount, day, rateType: null, createdAt: `${day}T12:00:00.000Z`, baseline: { quantity: 0, value: 0, values: {} }, settledAt: null, settledBy: null, ...(side ? { side } : {}) });
const march = (rows: FlowRow[], manual: ManualInvestment[] = []) => monthlyFlows(rows, new Set(['broker']), manual, '2026-03', '2026-03')[0]!;

test('on a broker that shows its trades, the trades count and the transfers and sweeps do not', () => {
  const month = march([
    row('out', 'bank', -100000, 'Tef'),
    row('in', 'broker', 100000, 'RECEBIMENTO TRANSFERÊNCIA'),
    row('buy', 'broker', -90000, 'EMISSAO - LCA BANCO EXEMPLO'),
    row('sale', 'broker', 50100, 'VENDA - CDB BANCO EXEMPLO'),
    row('tax', 'broker', -100, 'IOF - CDB BANCO EXEMPLO', { role: null }),
    row('sweep', 'broker', -50000, 'CONTA REMUNERADA - APLICAÇÃO AUTOMÁTICA'),
  ]);
  assert.deepEqual([month.applied, month.redeemed], [90000, 50100]);
});

test('a broker that only shows transfers is counted by the bank side', () => {
  const month = march([row('out', 'bank', -100000, 'Tef'), row('in', 'broker', 100000, 'RECEBIMENTO TRANSFERÊNCIA')]);
  assert.deepEqual([month.applied, month.redeemed], [100000, 0]);
});

test('a purchase or sale typed by hand counts until its line arrives, and then once', () => {
  assert.deepEqual([march([], [entry('s', 50000, 'sell'), entry('b', 20000)]).redeemed, march([], [entry('b', 20000)]).applied], [50000, 20000]);
  const month = march([row('sale', 'broker', 50100, 'VENDA - CDB BANCO EXEMPLO')], [entry('s', 50000, 'sell'), entry('again', 50000, 'sell')]);
  // One line covers one entry.
  assert.equal(month.redeemed, 100100);
});

test('the one exchange line of a trade day covers every purchase typed for that day', () => {
  const stock = (id: string, amount: number): ManualInvestment => ({ ...entry(id, amount), code: 'ABCD3', kind: 'STOCK' });
  const rows = [row('liq', 'broker', -30050, 'LIQ BOLSA - VISTA BRUTO - PREGÃO: 10/03/2026', { occurredAt: '2026-03-12T15:00:00.000Z' })];
  assert.equal(march(rows, [stock('a', 10000), stock('b', 20000)]).applied, 30050);
  assert.equal(march(rows, [stock('a', 10000), stock('b', 20000), stock('c', 5000)]).applied, 35050);
});
