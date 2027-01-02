import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { normalizeTransaction as pluggyNormalize } from '../../src/adapters/pluggy/normalize.ts';
import { apiRoute } from '../../src/api/routes.ts';
import { payslipWarnings, readPayslips, type Payslip, type PayslipFileResult } from '../../src/api/payslips.ts';
import type { TaxesView } from '../../src/api/taxes.ts';
import type { CanonicalAccount, CanonicalTransaction } from '../../src/core/canonical.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { CLOSING, payslipPdf, type Slip } from '../pdf/payslip-fixture.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const T = '2027-01-02T15:00:00Z';
const NOW = new Date(T);
const NET = 322_000;

const account: CanonicalAccount = {
  id: 'conta', institution: 'Banco Teste', kind: 'checking', name: 'Conta', last4: null, balance: 10_000, balanceSourceId: 'pluggy', balanceAsOf: T, creditLimit: null,
  availableLimit: null, minimumPayment: null, dueDate: null, limitGroupId: null, refs: [],
};
const tx = (id: string, day: string, amount: number, description: string, category: string | null = null): CanonicalTransaction => ({
  id, accountId: 'conta', occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category, state: 'confirmed', sourceIds: ['pluggy'], excluded: false,
});

function setup(list: CanonicalTransaction[] = []) {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  store.registerSource({ id: 'pluggy', kind: 'test', capabilities: {} }, T);
  store.replaceCanonicalAccounts([account], [], T);
  store.replaceCanonicalTransactions(list, list.map((t) => ({ sourceId: 'pluggy', externalId: `e-${t.id}`, transactionId: t.id, matchPass: 0 })), T);
  const call = (method: string, path: string, body?: unknown) => apiRoute(method, path, new URLSearchParams('year=2026'), store, NOW, body === undefined ? '' : JSON.stringify(body))!;
  const view = () => call('GET', '/api/taxes').body as TaxesView;
  const upload = (...slips: Array<Slip | Uint8Array>) => {
    const files = slips.map((s, i) => ({ name: `f${i}.pdf`, data: Buffer.from(s instanceof Uint8Array ? s : payslipPdf(s)).toString('base64') }));
    return (call('POST', '/api/taxes/payslips', { files }).body as { results: PayslipFileResult[] }).results;
  };
  return { store, call, view, upload };
}

test('imports several files at once, answers each one and counts the same content once', () => {
  const { store, call, upload } = setup();
  // The second file has the same figures in different bytes.
  const results = upload({}, { twoPages: true }, new TextEncoder().encode('not a pdf'), { totals: [1, 0, 1] });
  assert.deepEqual(results.map((r) => r.status), ['imported', 'repeated', 'refused', 'refused']);
  assert.equal(results[2]!.reason, 'O arquivo não é um PDF.');
  const [slip] = readPayslips(store);
  assert.deepEqual(Object.keys(slip!).sort(), ['dependents', 'discounts', 'earnings', 'employer', 'id', 'importedAt', 'kind', 'month', 'net', 'paidOn', 'rows']);
  assert.equal(call('DELETE', `/api/taxes/payslips/${slip!.id}`).status, 200);
  assert.equal(call('DELETE', `/api/taxes/payslips/${slip!.id}`).status, 404);
  assert.equal(call('POST', '/api/taxes/payslips', { files: [] }).status, 400);
  assert.equal(call('GET', '/api/taxes/payslips').status, 405);
});

test('the payslips fill the calculator, replace the salary credits and list the 13th apart', () => {
  const { view, upload, call } = setup([
    tx('w3', '2026-03-31', NET, 'Salário EMPRESA EXEMPLO'),
    tx('w4', '2026-04-30', 999_000, 'Salário EMPRESA EXEMPLO'),
    tx('s1', '2026-06-01', -20_000, 'Clinica Exemplo', 'Saúde'),
    tx('d1', '2026-04-20', -1_500, 'Pagamento de boleto RECEITA FED-DARF'),
    tx('d2', '2026-05-20', -2_500, 'DARF carnê-leão'),
  ]);
  const before = view();
  assert.deepEqual(before.questions.map((q) => q.id), ['payslips:2026', 'deductions:saude', 'darf:d1']);
  assert.equal(before.fields.taxableIncome.derived, null);

  upload({}, { month: '30/novembro/2026', paidOn: '30/11/2026', rows: [{ code: '0508', name: '13º Salário - Adiantamento', earning: 400_000 }] }, {
    month: '31/dezembro/2026', paidOn: '18/12/2026', rows: [
      { code: '0512', name: '13º Salário - 2ª Parcela', earning: 820_000 }, { code: '0514', name: 'Desc. 13º', discount: 400_000 },
      { code: '5250', name: 'IR Retido 13Sal', discount: 80_000 }, { code: '9960', name: 'INSS 13Salário', discount: 60_000 }, { code: '3530', name: 'PGBL 13Sal', discount: 10_000 },
    ],
  });
  call('PUT', '/api/taxes/marks', { type: 'deduction', key: 's1', value: true });
  const after = view();
  const values = Object.fromEntries(Object.entries(after.fields).map(([k, f]) => [k, f.value]));
  assert.deepEqual(values, { taxableIncome: 810_000, withheld: 90_000, socialSecurity: 70_000, dependents: 1, health: 25_000, education: [], pension: 20_000, alimony: 0, paid: 2_500 });
  assert.equal(after.inputs.taxableIncome, 810_000);
  assert.deepEqual(after.annual.payroll.totals.thirteenth, { gross: 820_000, tax: 80_000, socialSecurity: 60_000, pension: 10_000 });
  assert.deepEqual(after.annual.income.map((r) => [r.group, r.kind, r.amount]), [['exclusivo', '13º salário', 670_000], ['tributavel', 'Salários', 810_000]]);
  assert.deepEqual(after.annual.pay, []);
  const [employer] = after.annual.payroll.employers;
  assert.deepEqual([employer!.matched, employer!.unmatched.map((c) => c.id)], [1, ['w4']]);
  assert.equal(after.annual.payroll.payslips[0]!.creditDay, '2026-03-31');
  assert.deepEqual(after.questions.map((q) => q.id), ['payslips:advance:2026-03:11.222.333/0001-44', 'payslips:credit:2026-04:11.222.333/0001-44', 'darf:d1']);

  call('PUT', '/api/taxes/marks', { type: 'darf', key: 'd1', value: true });
  assert.equal(view().fields.paid.value, 4_000);
});

test('a typed value wins, zero included, until it is cleared; older stored inputs keep working', () => {
  const { store, view, upload, call } = setup();
  upload({});
  // Saved before a blank and a zero differed: the zeros are blanks.
  store.setSetting('tax_inputs', JSON.stringify({ 2026: { taxableIncome: 5_000_000, withheld: 0, socialSecurity: 0, dependents: 0, health: 0, education: [], pension: 0, alimony: 0, paid: 0, monthlyRental: {} } }), T);
  assert.deepEqual([view().fields.taxableIncome.value, view().fields.taxableIncome.overridden, view().fields.withheld.value, view().fields.withheld.overridden], [5_000_000, true, 90_000, false]);
  call('PUT', '/api/taxes/inputs', { withheld: 0, taxableIncome: null });
  const { fields } = view();
  assert.deepEqual([fields.withheld.value, fields.withheld.derived, fields.withheld.overridden], [0, 90_000, true]);
  assert.deepEqual([fields.taxableIncome.value, fields.taxableIncome.overridden], [810_000, false]);
  call('PUT', '/api/taxes/inputs', { withheld: null });
  assert.equal(view().fields.withheld.value, 90_000);
});

test('an unknown rubric counts nowhere until the owner says what it is', () => {
  const { view, upload, call } = setup();
  upload({ rows: [...CLOSING, { code: '0777', name: 'Abono Exemplo', earning: 1_000 }] });
  assert.equal(view().fields.taxableIncome.value, 810_000);
  assert.ok(view().questions.some((q) => q.id === 'rubric:0777'));
  assert.equal(call('PUT', '/api/taxes/marks', { type: 'rubric', key: '0777', value: 'x' }).status, 400);
  assert.equal(call('PUT', '/api/taxes/marks', { type: 'rubric', key: '0777', value: 'tributavel' }).status, 200);
  assert.equal(view().fields.taxableIncome.value, 811_000);
});

test('warns about the months and the installments that seem to be missing', () => {
  const slip = (month: string, kind: Payslip['kind'], codes: string[] = []): Payslip => ({
    id: `${month}${kind}`, importedAt: T, employer: { name: 'Empresa Exemplo', cnpj: '1' }, month, paidOn: `${month}-28`, kind, dependents: 0, earnings: 0, discounts: 0, net: 0,
    rows: codes.map((code) => ({ code, name: code, side: 'earning', amount: 0 })),
  });
  const warnings = payslipWarnings([slip('2026-01', 'mensal'), slip('2026-03', 'mensal', ['2821']), slip('2026-05', 'adiantamento'), slip('2026-12', 'decimo', ['0512', '0514'])], '2027-01-02');
  assert.deepEqual(warnings.map((w) => w.id), ['closing:2026-02:1', 'closing:2026-05:1', 'advance:2026-03:1', '13-first:2026:1']);
  assert.deepEqual(payslipWarnings([slip('2026-11', 'decimo', ['0508'])], '2027-01-02').map((w) => w.id), ['13-second:2026:1']);
  assert.deepEqual(payslipWarnings([slip('2027-01', 'adiantamento')], '2027-01-16'), []);
});

test('what the owner says about an unknown rubric of a 13th stays inside the 13th', () => {
  const { view, upload, call } = setup();
  upload({ month: '31/dezembro/2026', paidOn: '18/12/2026', rows: [{ code: '0512', name: '13º Salário', earning: 800_000 }, { code: '0777', name: 'Média Exemplo', earning: 1_000 }] });
  assert.match(view().questions.find((q) => q.id === 'rubric:0777')!.text, /do 13º/);
  call('PUT', '/api/taxes/marks', { type: 'rubric', key: '0777', value: 'tributavel' });
  const { annual, fields } = view();
  assert.equal(fields.taxableIncome.value, 0);
  assert.equal(annual.payroll.totals.thirteenth.gross, 801_000);
  assert.deepEqual(annual.payroll.ownRubrics.map((r) => [r.code, r.mark]), [['0777', 'tributavel']]);
});

test('two payslips of the same payment are asked about until one goes or both are kept', () => {
  const { view, upload, call } = setup();
  upload({}, { rows: [{ code: '0101', name: 'Diferença', earning: 5_000 }, { code: '2821', name: 'Adiant Quinzenal', discount: 1_000 }] });
  const question = view().questions.find((q) => q.answer.type === 'remove-payslip')!;
  assert.ok(question.answer.type === 'remove-payslip');
  assert.equal(call('PUT', '/api/taxes/marks', { type: 'keep', key: question.answer.ids.join(':'), value: true }).status, 200);
  assert.deepEqual(view().annual.payroll.conflicts, []);
});

test('a grant is asked about, and what is taxable or from an individual reaches the calculator', () => {
  const months = ['2026-01', '2026-02', '2026-03'];
  const { view, call, store } = setup([
    tx('g1', '2026-03-10', 70_000, 'Bolsa Fundação Exemplo'),
    ...months.map((m) => tx(m, `${m}-05`, 300_000, 'Pix recebido')),
  ]);
  // Who paid comes from what the source says about each movement.
  store.upsertSourceTransactions('pluggy', months.map((m) => pluggyNormalize({
    id: `e-${m}`, accountId: 'acc', description: 'Pix recebido', amount: 3000, date: `${m}-05T12:00:00Z`, status: 'POSTED', operationType: 'PIX',
    paymentData: { payer: { name: 'Fulano Exemplo', documentNumber: { type: 'CPF', value: '000.000.000-00' } } },
  }, 'checking')), T);
  const first = view();
  const grant = first.annual.pay.find((p) => p.guess === 'bolsa')!;
  const asked = first.questions.find((q) => q.id === `pay:${grant.payer}`)!;
  assert.ok(asked.answer.type === 'choice' && asked.answer.guess === 'bolsa');
  // An individual is listed to be marked, not asked about.
  assert.ok(!first.questions.some((q) => q.id === 'pay:Fulano Exemplo'));
  call('PUT', '/api/taxes/marks', { type: 'pay', key: grant.payer, value: 'bolsa' });
  assert.ok(view().annual.income.some((r) => r.group === 'isento' && r.payer === grant.payer && r.amount === grant.total));
  call('PUT', '/api/taxes/marks', { type: 'pay', key: grant.payer, value: 'outro' });
  assert.equal(view().fields.taxableIncome.value, grant.total);
  assert.equal(call('PUT', '/api/taxes/marks', { type: 'pay', key: 'Fulano Exemplo', value: 'carne-leao' }).status, 200);
  assert.deepEqual(view().rental.derived, { '2026-01': 300_000, '2026-02': 300_000, '2026-03': 300_000 });
  call('PUT', '/api/taxes/inputs', { monthlyRental: { '2026-02': 0 } });
  assert.deepEqual(view().inputs.monthlyRental, { '2026-01': 300_000, '2026-02': 0, '2026-03': 300_000 });
});

test('a DARF is paid when the statement has its amount or the owner says so, and a DAS is not asked about', () => {
  const { view, call } = setup([tx('das', '2026-04-20', -9_000, 'RECEITA FED DARF SIMPLES')]);
  call('PUT', '/api/taxes/inputs', { monthlyRental: { '2026-03': 800_000, '2026-04': 800_000 } });
  const [march, april] = view().darfs;
  assert.deepEqual([march!.paidOn, march!.marked, april!.paidOn], [null, false, null]);
  assert.ok(!view().questions.some((q) => q.id === 'darf:das'));
  call('PUT', '/api/taxes/marks', { type: 'paid', key: `${march!.month}|${march!.code}`, value: true });
  assert.deepEqual([view().darfs[0]!.late, view().fields.paid.value], [null, march!.amount]);

  const paid = setup([tx('d', '2026-04-20', -march!.amount, 'Pagamento de boleto RECEITA FED-DARF')]);
  paid.call('PUT', '/api/taxes/inputs', { monthlyRental: { '2026-03': 800_000 } });
  const after = paid.view();
  assert.deepEqual([after.darfs[0]!.paidOn, after.darfs[0]!.late, after.fields.paid.value], ['2026-04-20', null, march!.amount]);
  assert.ok(!after.questions.some((q) => q.id === 'darf:d'));
});

test('the values of 31/12 may be typed over the readings, and clearing goes back', () => {
  const { store, view, call } = setup();
  // Above the smallest balance that has to be declared.
  store.replaceCanonicalAccounts([{ ...account, balance: 900_000 }], [], T);
  const conta = () => view().annual.assets.find((a) => a.key === 'conta')!;
  assert.equal(conta().valueTyped, false);
  assert.equal(call('PUT', '/api/taxes/marks', { type: 'value', key: 'conta', value: 1 }).status, 400);
  call('PUT', '/api/taxes/marks', { type: 'value', key: '2026|conta', value: 55_000 });
  call('PUT', '/api/taxes/marks', { type: 'value', key: '2025|conta', value: 44_000 });
  assert.deepEqual([conta().value, conta().valueTyped, conta().previous, conta().missing], [55_000, true, 44_000, null]);
  call('PUT', '/api/taxes/marks', { type: 'value', key: '2026|conta', value: null });
  assert.deepEqual([conta().value, conta().valueTyped], [900_000, false]);
});
