import type { PayrollEmployer, PayrollSlip } from '../../../src/api/payslips.ts';
import type { TaxesView } from '../../../src/api/taxes.ts';
import { rubricOptions } from '../../../src/api/tax-questions.ts';
import { api } from '../api.ts';
import { askConfirm } from '../confirm.ts';
import { Badge, Panel } from '../ds.tsx';
import { brl, monthName, plural } from '../format.ts';
import { IconButton, TrashIcon, XIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { Select } from '../Select.tsx';
import { Empty, ErrorLine, fullDay, KIND_LABEL, useSave } from './taxes-common.tsx';
import { PickPayslips, type PayslipUpload } from './taxes-upload.tsx';

const STATUS = { imported: { label: 'importado', tone: 'good' }, repeated: { label: 'repetido', tone: 'muted' }, refused: { label: 'recusado', tone: 'bad' } } as const;

/** Trash button of one payslip; the app keeps no PDF, so it asks first. */
export function SlipDelete({ slip }: { slip: PayrollSlip }) {
  const { error, run } = useSave();
  const name = `${KIND_LABEL[slip.kind]} de ${monthName(slip.month)}`;
  const remove = async () => {
    if (await askConfirm({ message: `Excluir o demonstrativo ${name}, pago em ${fullDay(slip.paidOn)}, e tirar os valores dele do cálculo?`, action: 'Excluir', danger: true })) await run(() => api.removePayslip(slip.id));
  };
  return (
    <>
      <IconButton label={`Excluir o demonstrativo ${name}`} onClick={() => void remove()}><TrashIcon /></IconButton>
      <ErrorLine text={error} />
    </>
  );
}

function Upload({ upload }: { upload: PayslipUpload }) {
  const { results, busy, error } = upload;
  return (
    <Panel title="Importar" actions={<Info label="Sobre a importação" tip={'Demonstrativo de pagamento em PDF com texto, até 2 MB por arquivo, vários de uma vez.\nFicam guardados só os valores, as rubricas, o mês, o dia do pagamento, a empresa com o CNPJ e o número de dependentes. O PDF, seu nome, matrícula e conta não são guardados.\nVale o ano do dia do pagamento.'} />}>
      <div class="links"><PickPayslips upload={upload} label="Escolher PDFs" /></div>
      <ErrorLine text={error} />
      {results.length > 0 && (
        <>
          <div class="row-head">
            <span class="muted">{results.filter((r) => r.status === 'imported').length} de {results.length} {plural(results.length, 'arquivo importado', 'arquivos importados')}</span>
            {!busy && <IconButton label="Dispensar o resultado" onClick={upload.dismiss}><XIcon /></IconButton>}
          </div>
          <ul class="rows tax-results">
            {results.map((r, i) => (
              <li key={`${r.name}|${i}`}>
                <span class="grow">{r.name}<div class="muted">{r.reason ?? (r.month && r.kind ? `${monthName(r.month)} · ${KIND_LABEL[r.kind]}` : '')}</div></span>
                <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

function Employer({ e, data, hidden }: { e: PayrollEmployer; data: TaxesView; hidden: boolean }) {
  const cell = (label: string, value: number) => (
    <div>
      <span class="muted">{label}</span>
      <strong>{brl(value, hidden)}</strong>
    </div>
  );
  // A month with a salary credit listed below already says a payslip is missing.
  const warnings = data.annual.payroll.warnings.filter((w) => w.cnpj === e.cnpj && !e.unmatched.some((c) => c.day.slice(0, 7) === w.month));
  return (
    <Panel title={e.name} actions={<span class="muted">{e.cnpj}</span>}>
      <div class="stat-grid">
        {cell('Salários', e.taxable)}
        {cell('IR retido', e.withheld)}
        {cell('INSS', e.socialSecurity)}
        {cell('PGBL', e.pension)}
        {cell('Plano de saúde', e.health)}
        {e.exclusive !== 0 && cell('Só na fonte', e.exclusive)}
        {e.thirteenth.gross !== 0 && cell('13º bruto', e.thirteenth.gross)}
        {e.thirteenth.gross !== 0 && cell('IR do 13º', e.thirteenth.tax)}
      </div>
      {e.payslips > 0 && (
        <div class="muted">
          {e.matched} de {e.payslips} com o crédito no banco <Info label="Sobre o crédito no banco" tip="O líquido do demonstrativo é igual ao salário que entrou na conta, perto do dia do pagamento." />
        </div>
      )}
      {warnings.map((w) => <div key={w.id} class="tax-warn">{w.text}</div>)}
      {e.unmatched.length > 0 && (
        <ul class="rows">
          {e.unmatched.map((c) => (
            <li key={c.id}>
              <span class="grow">Salário em {fullDay(c.day)}</span>
              <strong class="money">{brl(c.amount, hidden)}</strong>
              <Badge tone="warn">sem demonstrativo</Badge>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** One payslip, closed to a line; open, its rubrics as read from the file. */
function Slip({ p, data, hidden }: { p: PayrollSlip; data: TaxesView; hidden: boolean }) {
  const { error, run } = useSave();
  const own = new Map(data.annual.payroll.ownRubrics.map((r) => [r.code, r.mark]));
  return (
    <details class="tax-fold tax-slip">
      <summary>
        <span class="tax-slip-name">{monthName(p.month)} <Badge>{KIND_LABEL[p.kind]}</Badge></span>
        <span class="tax-slip-paid">pago em {fullDay(p.paidOn)}</span>
        <span class="tax-slip-bank">{p.creditDay && <Badge tone="good" tip={`Crédito no banco em ${fullDay(p.creditDay)}`}>no banco</Badge>}</span>
        <strong class="money">{brl(p.net, hidden)}</strong>
      </summary>
      <ul class="rows tax-rubrics">
        {p.rows.map((r, i) => (
          <li key={i}>
            <span class="muted tax-day">{r.code}</span>
            <span class="grow">{r.name}</span>
            <span class="money">{brl(r.side === 'earning' ? r.amount : -r.amount, hidden)}</span>
            {own.has(r.code) && <Select ariaLabel={`O que é a rubrica ${r.code}`} placeholder="O que é?" value={own.get(r.code) ?? ''} onChange={(value) => void run(() => api.saveTaxMark('rubric', r.code, value))} options={rubricOptions(r.side, p.kind === 'decimo')} />}
          </li>
        ))}
      </ul>
      <ErrorLine text={error} />
      <div class="tax-slip-foot">
        <span class="muted">Vencimentos {brl(p.earnings, hidden)} · Descontos {brl(p.discounts, hidden)}</span>
        <SlipDelete slip={p} />
      </div>
    </details>
  );
}

export function Documents({ data, hidden, upload }: { data: TaxesView; hidden: boolean; upload: PayslipUpload }) {
  const { payroll } = data.annual;
  // The latest first, as the other lists of the app.
  const slips = [...payroll.payslips].reverse();
  return (
    <div class="tax-cols narrow-first">
      <div class="tax-col">
        <Upload upload={upload} />
        {payroll.employers.map((e) => <Employer key={e.cnpj} e={e} data={data} hidden={hidden} />)}
      </div>
      <div class="tax-col">
        <Panel title={`Demonstrativos pagos em ${data.year}`} actions={slips.length > 0 && <Badge>{slips.length}</Badge>}>
          {slips.length === 0 ? <Empty>Nenhum demonstrativo importado.</Empty> : <div class="tax-slips">{slips.map((p) => <Slip key={p.id} p={p} data={data} hidden={hidden} />)}</div>}
        </Panel>
      </div>
    </div>
  );
}
