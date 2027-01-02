import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePayslip } from '../../src/pdf/payslip.ts';
import { readPdf } from '../../src/pdf/reader.ts';
import { CLOSING, payslipPdf, type Slip } from './payslip-fixture.ts';

const parse = (slip?: Slip) => parsePayslip(readPdf(payslipPdf(slip)).pages);

test('reads the figures, the month, the payment day and the dependents of a closing, over two pages too', () => {
  for (const twoPages of [false, true]) {
    const result = parse({ dependents: 2, twoPages });
    assert.ok(result.ok, JSON.stringify(result));
    const { rows, ...slip } = result.value;
    assert.deepEqual(slip, { employer: { name: 'Empresa Exemplo Ltda', cnpj: '11.222.333/0001-44' }, month: '2026-03', paidOn: '2026-03-30', kind: 'mensal', dependents: 2, earnings: 810_000, discounts: 488_000, net: 322_000 });
    assert.deepEqual(rows.map((r) => [r.code, r.name, r.side, r.amount]), CLOSING.map((r) => [r.code, r.name, r.earning === undefined ? 'discount' : 'earning', r.earning ?? r.discount]));
  }
});

test('tells the advance and the 13th apart', () => {
  const kind = (rows: Slip['rows']) => {
    const result = parse({ rows });
    return result.ok ? result.value.kind : null;
  };
  assert.equal(kind([{ code: '2820', name: 'Adiant Quinzenal', earning: 300_000 }]), 'adiantamento');
  assert.equal(kind([{ code: '0508', name: '13º Salário - Adiantamento', earning: 400_000 }]), 'decimo');
  assert.equal(kind([{ code: '0512', name: '13º Salário - 2ª Parcela', earning: 800_000 }, { code: '0514', name: 'Desc. 13º', discount: 400_000 }]), 'decimo');
});

test('a layout it does not recognize is refused with a reason', () => {
  const reason = (slip: Slip) => {
    const result = parse(slip);
    return result.ok ? null : result.reason;
  };
  assert.match(reason({ title: 'Extrato' })!, /formato que o app lê/);
  assert.match(reason({ totals: [1, 0, 1] })!, /não somam/);
  assert.match(reason({ month: '31/??/2026' })!, /mês de referência/);
  assert.match(reason({ paidOn: '31/02/2026' })!, /data de pagamento/);
});

test('a payslip of another type is read as long as its rows add up', () => {
  const kind = (rows: Slip['rows']) => {
    const result = parse({ rows });
    return result.ok ? result.value.kind : null;
  };
  assert.equal(kind([{ code: '0999', name: 'Férias', earning: 500_000 }, { code: '5500', name: 'IR Retido', discount: 50_000 }]), 'outro');
  assert.equal(kind([{ code: '0999', name: 'Férias', earning: 500_000 }, { code: '2821', name: 'Adiant Quinzenal', discount: 100_000 }]), 'mensal');
});
