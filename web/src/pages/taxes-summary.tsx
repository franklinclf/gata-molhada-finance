import type { TaxQuestion } from '../../../src/api/tax-questions.ts';
import type { TaxesView } from '../../../src/api/taxes.ts';
import { api } from '../api.ts';
import { patchParams } from '../router.ts';
import { offerUndo } from '../undo.ts';
import { Badge, Button, Panel, Tabs } from '../ds.tsx';
import { brl, maskMoney } from '../format.ts';
import { Info } from '../Info.tsx';
import { ScrollX } from '../ui.tsx';
import { Empty, ErrorLine, fullDay, useSave } from './taxes-common.tsx';
import { SlipDelete } from './taxes-documents.tsx';
import { AmountForm, DeductionRows, DeductLikely } from './taxes-forms.tsx';
import { PickPayslips, type PayslipUpload } from './taxes-upload.tsx';

function Result({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { complete, simplified, best, missing } = data.calc;
  if (missing) return null;
  const model = best === 'complete' ? complete : simplified;
  const back = model.balance < 0;
  const tile = (label: string, value: number, tone?: string) => (
    <div>
      <span class="muted">{label}</span>
      <strong class={tone}>{brl(value, hidden)}</strong>
    </div>
  );
  return (
    <div class="summary fit">
      <div>
        <span class="muted">{back ? 'A restituir' : 'A pagar'} <Info label="Sobre o resultado" tip="Estimativa: confira com os informes de rendimentos antes de declarar." /></span>
        <strong class={back ? 'good-text' : undefined}>{brl(Math.abs(model.balance), hidden)}</strong>
        <Badge tone="good">{best === 'complete' ? 'completa' : 'simplificada'}</Badge>
      </div>
      {tile('Imposto devido', model.due)}
      {tile('Retido e já pago', data.inputs.withheld + data.inputs.paid)}
      {tile('Rendimentos tributáveis', complete.rows[0]!.value)}
    </div>
  );
}

function Comparison({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { complete, simplified, best, missing } = data.calc;
  if (missing) return <Empty>Sem rendimentos para comparar.</Empty>;
  const lines: Array<[string, number, number]> = [
    ['Rendimentos tributáveis', complete.rows[0]!.value, simplified.rows[0]!.value],
    ['Deduções', complete.deductions, simplified.deductions],
    ['Base de cálculo', complete.base, simplified.base],
    ['Imposto pela tabela', complete.tax, simplified.tax],
    ['Redução da Lei 15.270', complete.reduction, simplified.reduction],
    ['Imposto devido', complete.due, simplified.due],
  ];
  const balance = (cents: number) => (
    <>
      <div class="muted">{cents < 0 ? 'restituir' : 'pagar'}</div>
      <strong>{brl(Math.abs(cents), hidden)}</strong>
    </>
  );
  const head = (label: string, id: 'complete' | 'simplified') => <th class={best === id ? 'num tax-best' : 'num'}>{label}{best === id && <span class="sr-only"> (melhor)</span>}</th>;
  return (
    <ScrollX stickyFirst><table class="table tax">
      <thead>
        <tr><th />{head('Completa', 'complete')}{head('Simplificada', 'simplified')}</tr>
      </thead>
      <tbody>
        {lines.map(([label, a, b]) => (
          <tr key={label}><td>{label}</td><td class="num">{brl(a, hidden)}</td><td class="num">{brl(b, hidden)}</td></tr>
        ))}
        <tr><td><strong>Saldo</strong></td><td class="num">{balance(complete.balance)}</td><td class="num">{balance(simplified.balance)}</td></tr>
      </tbody>
    </table></ScrollX>
  );
}

function MustFile({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const rules = data.rules.mustFile;
  return (
    <Panel title="Obrigado a declarar?" actions={<Info label="Sobre os limites" tip={`Limites de ${rules.referenceOf}, como referência. Há outros critérios, como operações em bolsa acima de ${brl(rules.exchangeOperations)} no ano. Ficar abaixo aqui não dispensa a declaração.`} />}>
      <ul class="rows">
        {data.annual.mustFile.map((m) => (
          <li key={m.label}>
            <span class="grow">{m.label}<div class="muted">limite {brl(m.limit)}</div></span>
            <strong class="money">{brl(m.value, hidden)}</strong>
            <Badge tone={m.over ? 'warn' : 'muted'}>{m.over ? 'acima' : 'abaixo'}</Badge>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** One question with the control that answers it. */
function Question({ q, data, hidden, upload }: { q: TaxQuestion; data: TaxesView; hidden: boolean; upload: PayslipUpload }) {
  const { error, run } = useSave();
  const a = q.answer;
  return (
    <li>
      <div class="tax-q-text">
        {maskMoney(q.text, hidden)}
        {q.amount !== undefined && <strong class="money">{brl(q.amount, hidden)}</strong>}
      </div>
      {a.type === 'choice' && (
        <Tabs kind="chips" label={q.text} value={a.guess ?? ''} items={a.options.map((o) => ({ id: String(o.value), label: o.label }))} onChange={(id) => {
          const picked = a.options.find((o) => String(o.value) === id)!;
          void run(async () => {
            await api.saveTaxMark(a.mark, a.key, picked.value);
            offerUndo({ message: `Resposta salva: ${picked.label}.`, undo: () => api.saveTaxMark(a.mark, a.key, null) });
          });
        }} />
      )}
      {a.type === 'deductions' && (
        <>
          {a.items.length <= 3 ? <DeductionRows items={a.items} hidden={hidden} /> : (
            <details class="tax-fold">
              <summary><span class="grow">Ver as {a.items.length} despesas</span></summary>
              <DeductionRows items={a.items} hidden={hidden} />
            </details>
          )}
          <div class="tax-inline"><DeductLikely items={a.items} /></div>
        </>
      )}
      {a.type === 'cost' && (
        <ul class="rows tax-costs">
          {a.positions.map((p) => (
            <li key={p.id}>
              <span class="grow">{p.name}<div class="muted">{p.institution}</div></span>
              <AmountForm label={`Custo de ${p.name}`} onSave={(cents) => api.setInvestmentCost(p.id, cents)} />
            </li>
          ))}
        </ul>
      )}
      {a.type === 'field' && <AmountForm label={`Rendimentos tributáveis de ${data.year}`} onSave={(cents) => api.saveTaxInputs({ [a.field]: cents }, data.year)} />}
      {(a.type === 'payslips' || a.type === 'field') && <div class="tax-inline"><PickPayslips upload={upload} small /></div>}
      {a.type === 'trade' && (
        <div class="tax-inline"><Button size="sm" onClick={() => patchParams({ tab: 'mensal', lancar: a.day }, false)}>Lançar ou importar</Button></div>
      )}
      {a.type === 'remove-payslip' && (
        <ul class="rows">
          {data.annual.payroll.payslips.filter((p) => a.ids.includes(p.id)).map((p) => (
            <li key={p.id}>
              <span class="grow">Pago em {fullDay(p.paidOn)}<div class="muted">importado em {fullDay(p.importedAt.slice(0, 10))}</div></span>
              <strong class="money">{brl(p.net, hidden)}</strong>
              <SlipDelete slip={p} />
            </li>
          ))}
        </ul>
      )}
      {a.type === 'remove-payslip' && (
        <div class="tax-inline">
          <Button size="sm" onClick={() => void run(async () => {
            const key = a.ids.join(':');
            await api.saveTaxMark('keep', key, true);
            offerUndo({ message: 'Os demonstrativos do mesmo pagamento ficam todos.', undo: () => api.saveTaxMark('keep', key, null) });
          })}>Manter todos</Button>
        </div>
      )}
      <ErrorLine text={error} />
    </li>
  );
}

export function Summary({ data, hidden, upload }: { data: TaxesView; hidden: boolean; upload: PayslipUpload }) {
  const notes = data.pending;
  return (
    <>
      <Result data={data} hidden={hidden} />
      <div class="settings-pair">
        <div class="tax-col">
          <Panel title="Falta responder" actions={data.questions.length > 0 && <Badge tone="warn">{data.questions.length}</Badge>}>
            {data.questions.length === 0 ? <Empty>Nada pendente.</Empty> : (
              <ul class="tax-questions">
                {data.questions.map((q) => <Question key={q.id} q={q} data={data} hidden={hidden} upload={upload} />)}
              </ul>
            )}
          </Panel>
        </div>
        <div class="tax-col">
          <Panel title="Completa ou simplificada"><Comparison data={data} hidden={hidden} /></Panel>
          <MustFile data={data} hidden={hidden} />
          {notes.length > 0 && (
            <Panel>
              <details class="tax-fold">
                <summary><span class="grow">Avisos</span><Badge>{notes.length}</Badge></summary>
                <ul class="rows">{notes.map((p) => <li key={p}><span class="grow">{maskMoney(p, hidden)}</span></li>)}</ul>
              </details>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
