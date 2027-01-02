import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import type { AssetRow } from '../../../src/api/tax-annual.ts';
import { PAY_OPTIONS } from '../../../src/api/tax-questions.ts';
import type { TaxesView } from '../../../src/api/taxes.ts';
import { api } from '../api.ts';
import { Badge, Button, Field, Panel } from '../ds.tsx';
import { brl, count, maskMoney, parseBrl, plural } from '../format.ts';
import { IconButton, PencilIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { Select } from '../Select.tsx';
import { askConfirm } from '../confirm.ts';
import { offerUndo } from '../undo.ts';
import { ScrollX } from '../ui.tsx';
import { DEDUCTION_LABEL, Empty, ErrorLine, HiddenForm, useSave, valueOf } from './taxes-common.tsx';
import { DeductionRows, DeductLikely } from './taxes-forms.tsx';
import { centsText, fieldValue, type FieldName } from './taxes-logic.ts';

const FIELDS: Array<{ name: FieldName; label: string; info?: string }> = [
  { name: 'taxableIncome', label: 'Rendimentos de empresas', info: 'Total tributável do ano pago por empresas. O que veio de pessoas físicas vai no carnê-leão, em Imposto do mês.' },
  { name: 'withheld', label: 'Imposto retido na fonte' },
  { name: 'socialSecurity', label: 'Previdência oficial' },
  { name: 'dependents', label: 'Dependentes' },
  { name: 'health', label: 'Despesas médicas', info: 'Já sem reembolsos.' },
  { name: 'education', label: 'Educação por pessoa', info: 'Um valor por pessoa, separados por ponto e vírgula.' },
  { name: 'pension', label: 'PGBL' },
  { name: 'alimony', label: 'Pensão alimentícia' },
  { name: 'paid', label: 'Imposto já pago', info: 'Carnê-leão e outros DARFs que entram na declaração.' },
];

/** One figure of the calculator: its value, where it comes from, and the way to type another or go back. */
function FieldRow({ data, hidden, name, label, info }: { data: TaxesView; hidden: boolean; name: FieldName; label: string; info?: string }) {
  const field = data.fields[name];
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const { error, busy, run, setError } = useSave();
  const show = (value: number | number[]) =>
    Array.isArray(value) ? (value.length === 0 ? brl(0, hidden) : value.map((v) => brl(v, hidden)).join(' + ')) : name === 'dependents' ? String(value) : brl(value, hidden);
  const asText = (value: number | number[]) => (Array.isArray(value) ? value.map(centsText).join('; ') : name === 'dependents' ? String(value) : centsText(value));
  const put = (value: number | number[] | null) => api.saveTaxInputs({ [name]: value }, data.year);
  const save = () => {
    const read = fieldValue(name, text);
    if ('error' in read) return setError(read.error);
    // Saving what was already there as derived would stop it from following the data.
    if (!field.overridden && JSON.stringify(read.value) === JSON.stringify(field.derived)) return setEditing(false);
    void run(() => put(read.value)).then((ok) => void (ok && setEditing(false)));
  };
  const back = () => {
    const typed = field.value;
    void run(async () => {
      await put(null);
      setEditing(false);
      offerUndo({ message: `${label} voltou ao calculado.`, undo: () => put(typed) });
    });
  };
  return (
    <li>
      <div class="tax-field-name">
        <span>{label} {info && <Info tip={info} label={`Sobre ${label}`} />}</span>
        <div class="muted">
          {field.overridden ? <><Badge tone="info">digitado</Badge> {field.derived !== null && <>calculado: {show(field.derived)} · {field.origin}</>}</> : field.origin}
        </div>
        {field.overridden && <Button variant="link" disabled={busy} onClick={back}>{field.derived === null ? 'Apagar o digitado' : 'Voltar ao calculado'}</Button>}
      </div>
      <strong class={field.derived === null && !field.overridden ? 'money muted' : 'money'}>{show(field.value)}</strong>
      {hidden ? <span /> : <IconButton label={`Editar ${label}`} onClick={() => { setText(field.overridden || field.derived !== null ? asText(field.value) : ''); setError(null); setEditing(!editing); }}><PencilIcon /></IconButton>}
      {editing && !hidden && (
        <form class="tax-inline" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input inputMode={name === 'education' ? 'text' : name === 'dependents' ? 'numeric' : 'decimal'} aria-label={label} placeholder="vazio: calculado" value={text} onInput={(e) => setText(valueOf(e))} />
          <Button type="submit" variant="primary" size="sm" disabled={busy}>Salvar</Button>
          <Button variant="link" onClick={() => setEditing(false)}>Cancelar</Button>
        </form>
      )}
      <ErrorLine text={error} />
    </li>
  );
}

const GROUP = { tributavel: 'tributável', isento: 'isento', exclusivo: 'exclusivo' };

function Income({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const list = data.annual.income;
  return (
    <Panel title="Rendimentos">
      {list.length === 0 ? <Empty>Nenhum rendimento no ano.</Empty> : (
        <ul class="rows">
          {list.map((r) => (
            <li key={`${r.group}|${r.kind}|${r.payer}`}>
              <span class="grow">
                {r.kind} <Badge>{GROUP[r.group]}</Badge> {r.note && <Info tip={maskMoney(r.note, hidden)} label={`Sobre ${r.kind}`} />}
                <div class="muted">{r.payer} · {r.code ? `código ${r.code}` : 'confira o código'}</div>
              </span>
              <strong class="money">{brl(r.amount, hidden)}</strong>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const COST_FROM = { source: 'da corretora', owner: 'digitado', estimate: 'estimado' };

/** One thing of a good the owner may type over: blank goes back to what the data says. */
interface AssetInput {
  id: string;
  label: string;
  value: number | null;
  typed: boolean;
  origin: string;
  /** Still to be confirmed by the informe: saving keeps what is shown, even unchanged. */
  confirm?: boolean;
  save: (cents: number | null) => Promise<unknown>;
}

function assetInputs(r: AssetRow, data: TaxesView): AssetInput[] {
  const { year, ended } = data.annual;
  const out: AssetInput[] = [];
  const onDay = (y: number) => (cents: number | null) => api.saveTaxMark('value', `${y}|${r.key}`, cents);
  if (r.positionId !== undefined) {
    out.push({ id: 'cost', label: 'Custo', value: r.cost, typed: r.costFrom === 'owner', origin: r.costFrom ? COST_FROM[r.costFrom] : 'sem dado', save: (cents) => api.setInvestmentCost(r.positionId!, cents) });
  }
  if (r.key !== undefined) {
    const from = (typed: boolean, value: number | null) => (typed ? 'digitado' : value === null ? 'sem dado' : 'última leitura');
    // While the year runs there is no 31/12 to type.
    const pending = r.missing !== null && !r.valueTyped;
    if (ended) out.push({ id: 'value', label: `Em 31/12/${year}`, value: r.value, typed: r.valueTyped, confirm: pending, origin: pending ? 'última leitura; salvar confirma' : r.market !== undefined && !r.valueTyped && r.value !== null ? 'custo de aquisição' : from(r.valueTyped, r.value), save: onDay(year) });
    out.push({ id: 'previous', label: `Em 31/12/${year - 1}`, value: r.previous, typed: r.previousTyped, origin: from(r.previousTyped, r.previous), save: onDay(year - 1) });
  }
  return out;
}

function AssetEdit({ r, data, onDone }: { r: AssetRow; data: TaxesView; onDone: () => void }) {
  const inputs = assetInputs(r, data);
  const initial = (i: AssetInput) => (i.value === null ? '' : centsText(i.value));
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(inputs.map((i) => [i.id, initial(i)])));
  const { error, busy, run, setError } = useSave();
  const save = () => {
    const changes: Array<() => Promise<unknown>> = [];
    for (const i of inputs) {
      const typed = text[i.id]!.trim();
      // Left as it was shown: it keeps following the data.
      if (typed === initial(i) && !i.confirm) continue;
      const cents = typed === '' ? null : parseBrl(typed, { allowZero: true });
      if (typed !== '' && cents === null) return setError(`${i.label}: use o formato 1.234,56.`);
      if (cents === null && !i.typed) continue;
      changes.push(() => i.save(cents));
    }
    void run(async () => {
      for (const change of changes) await change();
    }).then((ok) => void (ok && onDone()));
  };
  return (
    <form class="tax-asset-edit" onSubmit={(e) => { e.preventDefault(); save(); }}>
      {inputs.map((i) => (
        <Field key={i.id} label={i.label} hint={i.origin}>
          <input inputMode="decimal" aria-label={`${i.label} de ${r.name}`} placeholder="vazio: calculado" value={text[i.id]} onInput={(e) => setText({ ...text, [i.id]: valueOf(e) })} />
        </Field>
      ))}
      <div class="tax-inline">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>Salvar</Button>
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <ErrorLine text={error} />
      </div>
    </form>
  );
}

/** Keeps at once every 31/12 value that still waits for the informe, as it is shown. */
function ConfirmValues({ rows, year }: { rows: AssetRow[]; year: number }) {
  const { error, busy, run } = useSave();
  const pending = rows.flatMap((r) => (r.key !== undefined && r.value !== null && !r.valueTyped && /31\/12/.test(r.missing ?? '') ? [{ key: `${year}|${r.key}`, value: r.value }] : []));
  if (pending.length < 2) return null;
  const apply = async () => {
    if (pending.length > 20 && !(await askConfirm({ message: `Confirmar ${pending.length} valores de 31/12 como estão?`, action: 'Confirmar' }))) return;
    void run(async () => {
      for (const p of pending) await api.saveTaxMark('value', p.key, p.value);
      offerUndo({ message: `${pending.length} valores de 31/12 confirmados.`, undo: async () => { for (const p of pending) await api.saveTaxMark('value', p.key, null); } });
    });
  };
  return (
    <>
      <ErrorLine text={error} />
      <Button size="sm" disabled={busy} onClick={() => void apply()}>Confirmar {pending.length} valores</Button>
    </>
  );
}

function Assets({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const [editing, setEditing] = useState<number | null>(null);
  const list = data.annual.assets;
  const { year, ended } = data.annual;
  // A column where every row is empty only takes space; the form of each row still takes the value.
  const before = list.some((r) => r.previous !== null);
  const now = ended ? `31/12/${year}` : 'Hoje';
  return (
    <Panel title="Bens e direitos" actions={hidden || !ended ? undefined : <ConfirmValues rows={list} year={year} />}>
      {list.length === 0 ? <Empty>Nada a listar.</Empty> : (
        <ScrollX stickyFirst><table class="table tax tax-assets">
          <thead><tr><th>Bem</th>{before && <th class="num">31/12/{year - 1}</th>}<th class="num">{now}</th><th class="num">Custo</th><th /></tr></thead>
          <tbody>
            {list.map((r, i) => (
              <Fragment key={i}>
                <tr>
                  <td>
                    {r.name}
                    <div class="muted">{r.institution} · {r.group}</div>
                    {r.missing && <div class="tax-warn">Falta {r.missing}</div>}
                  </td>
                  {before && <td class="num" data-label={`31/12/${year - 1}`}>{r.previous === null ? <span class="muted">sem dado</span> : brl(r.previous, hidden)}</td>}
                  <td class="num" data-label={now}>
                    {r.value === null ? <span class="muted">sem dado</span> : r.market === undefined ? brl(r.value, hidden) : <span tabIndex={0} data-tip={`Valor de mercado: ${brl(r.market, hidden)}`}>{brl(r.value, hidden)}</span>}
                    {r.valueTyped && <div class="muted">digitado</div>}
                  </td>
                  <td class="num" data-label="Custo">
                    {r.cost === null ? <span class="muted">sem dado</span> : brl(r.cost, hidden)}
                    {r.positionId !== undefined && r.cost !== null && r.costFrom && <div class="muted">{COST_FROM[r.costFrom]}</div>}
                  </td>
                  <td class="tax-edit">{r.key !== undefined && !hidden && <IconButton label={`Editar ${r.name}`} onClick={() => setEditing(editing === i ? null : i)}><PencilIcon /></IconButton>}</td>
                </tr>
                {editing === i && !hidden && (
                  <tr class="tax-cost-edit">
                    <td colSpan={before ? 5 : 4}><AssetEdit r={r} data={data} onDone={() => setEditing(null)} /></td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table></ScrollX>
      )}
    </Panel>
  );
}

function Pay({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { error, run } = useSave();
  return (
    <Panel title="Recebimentos sem demonstrativo" actions={<Info label="Sobre os recebimentos" tip={'O que entrou nas suas contas e os demonstrativos não explicam, por quem pagou, pelo valor líquido.\nA renda tributável entra na calculadora e a de carnê-leão no Imposto do mês. Pessoas aparecem quando pagam R$ 300 ou mais em três meses.'} />}>
      <ErrorLine text={error} />
      {data.annual.pay.length === 0 ? <Empty>Nenhum recebimento no ano.</Empty> : (
        <ul class="rows tax-pay">
          {data.annual.pay.map((p) => (
            <li key={p.payer}>
              <span class="grow">
                {p.payer}
                <div class="muted">{count(p.count)} {plural(p.count, 'crédito', 'créditos')} em {count(p.months)} {plural(p.months, 'mês', 'meses')}</div>
              </span>
              <strong class="money">{brl(p.total, hidden)}</strong>
              <Select ariaLabel={`O que é o recebimento de ${p.payer}`} placeholder="O que é?" value={p.mark ?? p.guess ?? ''} onChange={(value) => void run(() => api.saveTaxMark('pay', p.payer, value))} options={PAY_OPTIONS} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Deductions({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const list = data.annual.deductions;
  return (
    <Panel title="Deduções no extrato" actions={<Info label="Sobre as deduções" tip="Marque o que vai deduzir. O marcado, menos os reembolsos, entra junto com o plano de saúde e o PGBL dos demonstrativos." />}>
      {list.length === 0 ? <Empty>Nenhuma despesa encontrada no ano.</Empty> : list.map((d) => (
        <details key={d.kind} class="tax-fold">
          <summary><span class="grow">{DEDUCTION_LABEL[d.kind]} <span class="muted">{brl(d.confirmed, hidden)} marcado</span></span><strong class="money">{brl(d.total, hidden)}</strong></summary>
          <div class="tax-inline"><DeductLikely items={d.items} /></div>
          <DeductionRows items={d.items} hidden={hidden} />
        </details>
      ))}
    </Panel>
  );
}

export function Declaration({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const a = data.annual;
  return (
    <div class="tax-cols">
      <div class="tax-col">
        <Panel title="Dados da declaração">
          <ul class="tax-fields">{FIELDS.map((f) => <FieldRow key={f.name} data={data} hidden={hidden} {...f} />)}</ul>
          {hidden && <HiddenForm />}
        </Panel>
        <Deductions data={data} hidden={hidden} />
        <Pay data={data} hidden={hidden} />
        <Panel title="Dívidas">
          {a.debts.length === 0 ? <Empty>Nenhuma dívida a declarar.</Empty> : (
            <ul class="rows">{a.debts.map((d, i) => <li key={i}><span class="grow">{d.name}<div class="muted">{d.institution}</div></span><strong class="money">{brl(d.balance, hidden)}</strong></li>)}</ul>
          )}
        </Panel>
      </div>
      <div class="tax-col">
        <Income data={data} hidden={hidden} />
        <Assets data={data} hidden={hidden} />
      </div>
    </div>
  );
}
