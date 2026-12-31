import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { TaxInputs } from '../../../src/api/tax-calculator.ts';
import type { Trade, TradeAsset } from '../../../src/api/tax-trades.ts';
import { api } from '../api.ts';
import type { TaxesView } from '../../../src/api/taxes.ts';
import { DateField } from '../DateField.tsx';
import { Badge, Button, Field, Panel, Tabs } from '../ds.tsx';
import { brl, dayMonth, localDay, maskMoney, monthName, percent, plural, count } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { IconButton, TrashIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { patchParams, type Route } from '../router.ts';
import { Select } from '../Select.tsx';
import { offerUndo } from '../undo.ts';
import { Loading, ScrollX } from '../ui.tsx';
import { RulesEditor } from './tax-rules-editor.tsx';
import { amountOrZero, parsePositions, parseQuantity, quantityText } from './taxes-logic.ts';

type Tab = 'declaracao' | 'mensal' | 'regras';
const TABS: Array<{ id: Tab; label: string }> = [{ id: 'declaracao', label: 'Declaração' }, { id: 'mensal', label: 'Imposto do mês' }, { id: 'regras', label: 'Regras' }];
const ASSET_LABEL: Record<TradeAsset, string> = { stock: 'Ação', fii: 'FII', etf: 'ETF', bdr: 'BDR', crypto: 'Cripto' };
const DEDUCTION_LABEL = { saude: 'Saúde', educacao: 'Educação', previdencia: 'PGBL' };

const fullDay = (day: string) => `${dayMonth(day)}/${day.slice(0, 4)}`;
const valueOf = (e: Event) => (e.currentTarget as HTMLInputElement).value;
const centsText = (cents: number) => (cents === 0 ? '' : (cents / 100).toFixed(2).replace('.', ','));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível salvar.');

/** Runs a change and keeps its error, so a failed save is never silent. */
function useSave() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      setError(null);
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run, setError };
}

const ErrorLine = ({ text }: { text: string | null }) => (text ? <div class="error">{text}</div> : null);
const Empty = ({ children }: { children: ComponentChildren }) => <div class="muted">{children}</div>;

/** The forms show what is typed, so they stay closed while the values are hidden. */
const HiddenForm = () => <Empty>Mostre os valores para editar.</Empty>;

function InputsForm({ data }: { data: TaxesView }) {
  const i = data.inputs;
  const [text, setText] = useState({ taxableIncome: centsText(i.taxableIncome), withheld: centsText(i.withheld), socialSecurity: centsText(i.socialSecurity), health: centsText(i.health), pension: centsText(i.pension), alimony: centsText(i.alimony), paid: centsText(i.paid), dependents: i.dependents ? String(i.dependents) : '', education: i.education.map(centsText).join('; ') });
  const { error, busy, run, setError } = useSave();
  const field = (key: keyof typeof text, label: string, info?: string) => (
    <Field label={label} info={info}>
      <input inputMode={key === 'education' ? 'text' : 'decimal'} aria-label={label} value={text[key]} onInput={(e) => setText({ ...text, [key]: valueOf(e) })} />
    </Field>
  );
  const save = () => {
    const { dependents, education, ...money } = text;
    const amounts = Object.fromEntries(Object.entries(money).map(([k, v]) => [k, amountOrZero(v)]));
    const schooling = education.split(';').filter((v) => v.trim() !== '').map(amountOrZero);
    if (!/^\d*$/.test(dependents.trim())) return setError('Dependentes: informe um número.');
    if (Object.values(amounts).includes(null) || schooling.includes(null)) return setError('Há um valor que não reconheci. Use o formato 1.234,56.');
    void run(() => api.saveTaxInputs({ ...data.inputs, ...amounts, education: schooling as number[], dependents: Number(dependents || 0) } as TaxInputs, data.year));
  };
  return (
    <form class="income-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      {field('taxableIncome', 'Rendimentos tributáveis (R$)', 'Total do ano pago por empresas, pelos informes. O que veio de pessoas físicas vai no carnê-leão, em Imposto do mês.')}
      {field('withheld', 'Imposto retido na fonte (R$)')}
      {field('socialSecurity', 'Previdência oficial (R$)')}
      {field('dependents', 'Dependentes')}
      {field('health', 'Despesas médicas (R$)', 'Já sem reembolsos.')}
      {field('education', 'Educação por pessoa (R$)', 'Um valor por pessoa, separados por ponto e vírgula.')}
      {field('pension', 'PGBL (R$)')}
      {field('alimony', 'Pensão alimentícia (R$)')}
      {field('paid', 'Imposto já pago (R$)', 'Carnê-leão e outros DARFs que entram na declaração.')}
      <div class="dialog-foot">
        <ErrorLine text={error} />
        <Button type="submit" variant="primary" disabled={busy}>Salvar</Button>
      </div>
    </form>
  );
}

function Comparison({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { complete, simplified, best, missing } = data.calc;
  if (missing) return <Empty>Informe os rendimentos para comparar.</Empty>;
  const lines: Array<[string, number, number]> = [
    ['Rendimentos tributáveis', complete.rows[0]!.value, simplified.rows[0]!.value],
    ['Deduções', complete.deductions, simplified.deductions],
    ['Base de cálculo', complete.base, simplified.base],
    ['Imposto pela tabela', complete.tax, simplified.tax],
    ['Redução da Lei 15.270', complete.reduction, simplified.reduction],
    ['Imposto devido', complete.due, simplified.due],
  ];
  const balance = (cents: number) => `${cents < 0 ? 'restituir' : 'pagar'} ${brl(Math.abs(cents), hidden)}`;
  const head = (label: string, id: 'complete' | 'simplified') => (
    <th class="num">
      {label} {best === id && <Badge tone="good">melhor</Badge>}
    </th>
  );
  return (
    <ScrollX stickyFirst><table class="table tax">
      <thead>
        <tr><th />{head('Completa', 'complete')}{head('Simplificada', 'simplified')}</tr>
      </thead>
      <tbody>
        {lines.map(([label, a, b]) => (
          <tr key={label}><td>{label}</td><td class="num">{brl(a, hidden)}</td><td class="num">{brl(b, hidden)}</td></tr>
        ))}
        <tr><td><strong>Saldo</strong></td><td class="num"><strong>{balance(complete.balance)}</strong></td><td class="num"><strong>{balance(simplified.balance)}</strong></td></tr>
      </tbody>
    </table></ScrollX>
  );
}

function Declaration({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const a = data.annual;
  return (
    <>
      {data.pending.length > 0 && (
        <Panel title="A completar">
          <ul class="rows">{data.pending.map((p) => <li key={p}><span class="grow">{maskMoney(p, hidden)}</span></li>)}</ul>
        </Panel>
      )}
      <Panel title="Obrigado a declarar?" actions={<Info label="Sobre os limites" tip={`Limites de ${data.rules.mustFile.referenceOf}, como referência. Há outros critérios, como operações em bolsa acima de ${brl(data.rules.mustFile.exchangeOperations)} no ano. Ficar abaixo aqui não dispensa a declaração.`} />}>
        <ScrollX stickyFirst><table class="table tax">
          <thead><tr><th>Critério</th><th class="num">Seu valor</th><th class="num">Limite</th></tr></thead>
          <tbody>
            {a.mustFile.map((m) => (
              <tr key={m.label}>
                <td>{m.label} <Badge tone={m.over ? 'warn' : 'muted'}>{m.over ? 'acima' : 'abaixo'}</Badge></td>
                <td class="num">{brl(m.value, hidden)}</td>
                <td class="num">{brl(m.limit)}</td>
              </tr>
            ))}
          </tbody>
        </table></ScrollX>
      </Panel>
      <Panel title="Completa ou simplificada"><Comparison data={data} hidden={hidden} /></Panel>
      <Panel title="Seus dados do ano">{hidden ? <HiddenForm /> : <InputsForm data={data} />}</Panel>
      <Panel title="Rendimentos recebidos">
        {a.income.length === 0 ? <Empty>Nenhum rendimento no ano.</Empty> : (
          <ScrollX stickyFirst><table class="table tax">
            <thead><tr><th>Tipo</th><th>Fonte pagadora</th><th class="hide-phone">Código</th><th class="num">Valor</th></tr></thead>
            <tbody>
              {a.income.map((r) => (
                <tr key={`${r.group}|${r.kind}|${r.payer}`}>
                  <td>{r.kind} <Badge>{r.group === 'tributavel' ? 'tributável' : r.group}</Badge> {r.note && <Info tip={maskMoney(r.note, hidden)} label={`Sobre ${r.kind}`} />}</td>
                  <td>{r.payer}</td>
                  <td class="hide-phone">{r.code ?? 'confira'}</td>
                  <td class="num">{brl(r.amount, hidden)}</td>
                </tr>
              ))}
            </tbody>
          </table></ScrollX>
        )}
      </Panel>
      <Panel title="Bens e direitos">
        {a.assets.length === 0 ? <Empty>Nada a listar.</Empty> : (
          <ScrollX stickyFirst><table class="table tax">
            <thead><tr><th>Bem</th><th class="num hide-phone">31/12/{data.year - 1}</th><th class="num">31/12/{data.year}</th><th class="num">Custo</th></tr></thead>
            <tbody>
              {a.assets.map((r, i) => (
                <tr key={i}>
                  <td>
                    {r.name} {r.missing && <Badge tone="warn" tip={`Falta: ${r.missing}`}>falta</Badge>}
                    <div class="muted">{r.institution} · {r.group}</div>
                  </td>
                  <td class="num hide-phone">{r.previous === null ? 'sem dado' : brl(r.previous, hidden)}</td>
                  <td class="num">{brl(r.value, hidden)}</td>
                  <td class="num">{r.cost === null ? 'sem dado' : brl(r.cost, hidden)}</td>
                </tr>
              ))}
            </tbody>
          </table></ScrollX>
        )}
      </Panel>
      <Panel title="Dívidas">
        {a.debts.length === 0 ? <Empty>Nenhuma dívida a declarar.</Empty> : (
          <ul class="rows">{a.debts.map((d, i) => <li key={i}><span class="grow">{d.name} <span class="muted">{d.institution}</span></span><strong class="money">{brl(d.balance, hidden)}</strong></li>)}</ul>
        )}
      </Panel>
      <Pay data={data} hidden={hidden} />
      <Deductions data={data} hidden={hidden} />
    </>
  );
}

const PAY_OPTIONS = [['salario', 'Salário'], ['bolsa', 'Bolsa'], ['outro', 'Outro rendimento'], ['ignorar', 'Não é rendimento']] as const;

function Pay({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { error, run } = useSave();
  return (
    <Panel title="Recebimentos" actions={<Info label="Sobre os recebimentos" tip={'O que entrou nas suas contas, por quem pagou. É o valor líquido.\nDiga o que é cada um: o extrato não mostra se um recebimento é isento.'} />}>
      <ErrorLine text={error} />
      {data.annual.pay.length === 0 ? <Empty>Nenhum recebimento encontrado no ano.</Empty> : (
        <ul class="rows">
          {data.annual.pay.map((p) => (
            <li key={p.payer}>
              <span class="grow">
                {p.payer}
                <div class="muted">{count(p.count)} {plural(p.count, 'crédito', 'créditos')} em {count(p.months)} {plural(p.months, 'mês', 'meses')}</div>
              </span>
              <strong class="money">{brl(p.total, hidden)}</strong>
              <Select ariaLabel={`O que é o recebimento de ${p.payer}`} placeholder="O que é?" value={p.mark ?? p.guess ?? ''} onChange={(value) => void run(() => api.saveTaxMark('pay', p.payer, value))} options={PAY_OPTIONS.map(([value, label]) => ({ value, label }))} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Deductions({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { error, run } = useSave();
  const list = data.annual.deductions;
  return (
    <Panel title="Possíveis deduções" actions={<Info label="Sobre as deduções" tip={'Marque o que vai deduzir. A soma marcada, menos os reembolsos marcados, entra na calculadora quando o campo está em branco.'} />}>
      <ErrorLine text={error} />
      {list.length === 0 ? <Empty>Nenhuma despesa encontrada no ano.</Empty> : list.map((d) => (
        <details key={d.kind} class="tax-fold">
          <summary><span class="grow">{DEDUCTION_LABEL[d.kind]} <span class="muted">{brl(d.confirmed, hidden)} marcado</span></span><strong class="money">{brl(d.total, hidden)}</strong></summary>
          <ul class="rows">
            {d.items.map((x) => (
              <li key={x.id}>
                <span class="muted">{dayMonth(x.day)}</span>
                <span class="grow">{x.name} {x.amount < 0 ? <Badge tone="info">reembolso</Badge> : !x.likely && <Badge tone="warn" tip="Confira se esta despesa é dedutível.">confira</Badge>}</span>
                <span class="money">{brl(x.amount, hidden)}</span>
                <Tabs kind="seg" label={`Deduzir ${x.name}`} items={[{ id: 'yes', label: x.amount < 0 ? 'Descontar' : 'Deduzir' }, { id: 'no', label: 'Não' }]} value={x.confirmed === null ? '' : x.confirmed ? 'yes' : 'no'} onChange={(v) => void run(() => api.saveTaxMark('deduction', x.id, v === 'yes'))} />
              </li>
            ))}
          </ul>
        </details>
      ))}
    </Panel>
  );
}

function Darfs({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const list = data.darfs;
  const lateTip = (d: TaxesView['darfs'][number]) => `Confira se foi pago. Se não foi, hoje seria ${brl(d.late!.total, hidden)}, com multa de ${brl(d.late!.fine, hidden)} e juros de ${brl(d.late!.interest1, hidden)}.\n${d.late!.note}`;
  const carried = data.monthly.months.at(-1)?.carried ?? 0;
  return (
    <Panel title="DARFs do ano" actions={<Info label="Sobre os DARFs" tip={'O app não sabe o que já foi pago. O imposto retido na fonte pela corretora não é abatido: desconte antes de pagar.\nO carnê-leão aplica o desconto simplificado mensal, sem outras deduções.'} />}>
      {list.length === 0 ? <Empty>Nenhum DARF em {data.year}.</Empty> : (
        <ScrollX stickyFirst><table class="table tax">
          <thead><tr><th>Mês</th><th>Código</th><th>Vence</th><th class="num">Valor</th></tr></thead>
          <tbody>
            {list.map((d) => (
              <tr key={`${d.month}|${d.code}`}>
                <td>{monthName(d.month)}</td>
                <td>{d.code}</td>
                <td>{fullDay(d.due)} {d.late && <Badge tone="warn" tip={lateTip(d)}>venceu</Badge>}</td>
                <td class="num">{brl(d.amount, hidden)}</td>
              </tr>
            ))}
          </tbody>
        </table></ScrollX>
      )}
      {carried > 0 && <Empty>{brl(carried, hidden)} abaixo do mínimo, a somar em um próximo DARF.</Empty>}
    </Panel>
  );
}

function Months({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  if (data.monthly.months.length === 0) return null;
  return (
    <Panel title="Meses com negociação">
      <ScrollX stickyFirst><table class="table tax">
        <thead><tr><th>Mês</th><th class="num hide-phone">Vendas de ações</th><th class="num">Resultado</th><th class="num">Imposto</th></tr></thead>
        <tbody>
          {data.monthly.months.map((m) => {
            const r = m.result;
            const exempt = m.exempt.stock + m.exempt.crypto;
            return (
              <tr key={m.month}>
                <td>{monthName(m.month)} {exempt > 0 && <Badge tone="good" tip={`Ganho isento: ${brl(exempt, hidden)}`}>isento</Badge>}</td>
                <td class="num hide-phone">{brl(m.stockSales, hidden)}</td>
                <td class="num">{brl(r.swing + r.daytrade + r.fii + r.crypto, hidden)}</td>
                <td class="num">{brl(m.tax.swing + m.tax.daytrade + m.tax.fii + m.tax.crypto, hidden)}</td>
              </tr>
            );
          })}
        </tbody>
      </table></ScrollX>
    </Panel>
  );
}

function TradeForm({ now, onDone }: { now: Date; onDone: () => void }) {
  const today = localDay(now.toISOString());
  const [day, setDay] = useState('');
  const [code, setCode] = useState('');
  const [asset, setAsset] = useState<TradeAsset>('stock');
  const [side, setSide] = useState<Trade['side']>('buy');
  const [quantity, setQuantity] = useState('');
  const [amount, setAmount] = useState('');
  const { error, busy, run } = useSave();
  const q = parseQuantity(quantity);
  const cents = amountOrZero(amount);
  const ready = day !== '' && code.trim() !== '' && q > 0 && cents !== null && cents > 0;
  return (
    <form class="income-form" onSubmit={(e) => { e.preventDefault(); if (ready) void run(() => api.addTrade({ day, code, asset, side, quantity: q, amount: cents })).then((ok) => void (ok && onDone())); }}>
      <Field label="Operação" group><Tabs kind="seg" label="Operação" items={[{ id: 'buy', label: 'Compra' }, { id: 'sell', label: 'Venda' }]} value={side} onChange={setSide} /></Field>
      <Field label="Data" group><DateField label="Data da negociação" max={today} value={day} onChange={setDay} /></Field>
      <Field label="Código"><input aria-label="Código do ativo" placeholder="ABCD3 ou BTC" value={code} onInput={(e) => setCode(valueOf(e))} /></Field>
      <Field label="Classe" group><Select ariaLabel="Classe do ativo" value={asset} onChange={(v) => setAsset(v as TradeAsset)} options={Object.entries(ASSET_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
      <Field label="Quantidade"><input inputMode="decimal" aria-label="Quantidade" value={quantity} onInput={(e) => setQuantity(valueOf(e))} /></Field>
      <Field label="Valor total (R$)"><input inputMode="decimal" aria-label="Valor total em reais" value={amount} onInput={(e) => setAmount(valueOf(e))} /></Field>
      <div class="dialog-foot">
        <ErrorLine text={error} />
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button type="submit" variant="primary" disabled={!ready || busy}>Lançar</Button>
      </div>
    </form>
  );
}

function ImportBox() {
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ added: number; skipped: number; errors: string[] } | null>(null);
  const { error, busy, run } = useSave();
  return (
    <details class="tax-fold">
      <summary>Importar planilha</summary>
      <Field label="Linhas coladas" info={'A planilha "Negociação" da Área do Investidor da B3, ou o cabeçalho data;codigo;tipo;quantidade;valor com uma negociação por linha.'}>
        <textarea class="tax-text" rows={5} placeholder={'data;codigo;tipo;quantidade;valor\n05/03/2026;ABCD3;compra;100;2.500,00'} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} />
      </Field>
      <div class="dialog-foot">
        <ErrorLine text={error} />
        <Button variant="primary" disabled={busy || text.trim() === ''} onClick={() => void run(async () => setResult(await api.importTrades(text)))}>Importar</Button>
      </div>
      {result && (
        <div class="muted">
          {count(result.added)} {plural(result.added, 'importada', 'importadas')}, {count(result.skipped)} {plural(result.skipped, 'repetida', 'repetidas')}.
          {result.errors.map((e, i) => <div key={i} class="error">{e}</div>)}
        </div>
      )}
    </details>
  );
}

function Trades({ data, hidden, now }: { data: TaxesView; hidden: boolean; now: Date }) {
  const [adding, setAdding] = useState(false);
  const { error, run } = useSave();
  const remove = (t: Trade) =>
    void run(async () => {
      await api.removeTrade(t.id);
      const { id: _id, from: _from, ...rest } = t;
      // A trade of the broker is set aside, so undoing lists it again as typed.
      offerUndo({ message: `A negociação de ${t.code} foi excluída.`, undo: () => api.addTrade(rest) });
    });
  return (
    <Panel title="Negociações" actions={<Button size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>+ Lançar</Button>}>
      {adding && <TradeForm now={now} onDone={() => setAdding(false)} />}
      <ErrorLine text={error} />
      {data.trades.length === 0 ? <Empty>Nenhuma negociação lançada.</Empty> : (
        <ul class="rows tax-trades">
          {[...data.trades].reverse().map((t) => (
            <li key={t.id}>
              <span class="grow">
                {t.side === 'buy' ? 'Compra' : 'Venda'} de {t.code} <Badge>{ASSET_LABEL[t.asset]}</Badge>
                <div class="muted">{fullDay(t.day)} · {hidden ? '••••' : quantityText(t.quantity)} un.</div>
              </span>
              <strong class="money">{brl(t.amount, hidden)}</strong>
              {t.from === 'broker' && <Badge tip="Informada pela corretora, com as taxas da B3 do pregão quando o extrato as mostra.">corretora</Badge>}
              {t.from === 'manual' ? (
                <Badge tip="Lançada em Investimentos; apague por lá.">você</Badge>
              ) : (
                <IconButton label={`Excluir a negociação de ${t.code} de ${fullDay(t.day)}`} onClick={() => remove(t)}><TrashIcon /></IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <ImportBox />
    </Panel>
  );
}

function OpeningForm({ data }: { data: TaxesView }) {
  const o = data.opening;
  const [swing, setSwing] = useState(centsText(o.losses.swing));
  const [daytrade, setDaytrade] = useState(centsText(o.losses.daytrade));
  const [fii, setFii] = useState(centsText(o.losses.fii));
  const [positions, setPositions] = useState(o.positions.map((p) => `${p.code};${quantityText(p.quantity)};${centsText(p.cost) || '0'}`).join('\n'));
  const { error, busy, run, setError } = useSave();
  const save = () => {
    const losses = { swing: amountOrZero(swing), daytrade: amountOrZero(daytrade), fii: amountOrZero(fii) };
    if (losses.swing === null || losses.daytrade === null || losses.fii === null) return setError('Há um prejuízo que não reconheci. Use o formato 1.234,56.');
    const rows = parsePositions(positions);
    if ('line' in rows) return setError(`Posições, linha ${rows.line}: use código;quantidade;custo.`);
    void run(() => api.saveTaxOpening({ losses: losses as { swing: number; daytrade: number; fii: number }, positions: rows.positions }));
  };
  const money = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}><input inputMode="decimal" aria-label={label} value={value} onInput={(e) => set(valueOf(e))} /></Field>
  );
  return (
    <form class="income-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      {money('Prejuízo comum (R$)', swing, setSwing)}
      {money('Prejuízo day trade (R$)', daytrade, setDaytrade)}
      {money('Prejuízo FII (R$)', fii, setFii)}
      <Field label="Posições (código;quantidade;custo total)" class="wide">
        <textarea class="tax-text" rows={3} placeholder="ABCD3;100;2.500,00" value={positions} onInput={(e) => setPositions((e.currentTarget as HTMLTextAreaElement).value)} />
      </Field>
      <div class="dialog-foot">
        <ErrorLine text={error} />
        <Button type="submit" variant="primary" disabled={busy}>Salvar</Button>
      </div>
    </form>
  );
}

function CarneLeao({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const [month, setMonth] = useState(`${data.year}-01`);
  const [amount, setAmount] = useState('');
  const { error, busy, run } = useSave();
  const cents = amountOrZero(amount);
  const put = (key: string, value: number) => {
    const monthlyRental = { ...data.inputs.monthlyRental };
    if (value > 0) monthlyRental[key] = value;
    else delete monthlyRental[key];
    return api.saveTaxInputs({ ...data.inputs, monthlyRental }, data.year);
  };
  const months = Array.from({ length: 12 }, (_, i) => `${data.year}-${String(i + 1).padStart(2, '0')}`);
  return (
    <Panel title="Carnê-leão" actions={<Info label="Sobre o carnê-leão" tip="Imposto mensal sobre o que pessoas físicas pagaram a você, como aluguel. Com o desconto simplificado mensal, sem outras deduções." />}>
      {!hidden && (
        <form class="field-row" onSubmit={(e) => { e.preventDefault(); if (cents) void run(() => put(month, cents)).then((ok) => void (ok && setAmount(''))); }}>
          <Field label="Mês" group><Select ariaLabel="Mês" value={month} onChange={setMonth} options={months.map((m) => ({ value: m, label: monthName(m) }))} /></Field>
          <Field label="Recebido de pessoas físicas (R$)"><input inputMode="decimal" aria-label="Recebido no mês em reais" value={amount} onInput={(e) => setAmount(valueOf(e))} /></Field>
          <Button type="submit" variant="primary" disabled={!cents || busy}>Salvar</Button>
        </form>
      )}
      <ErrorLine text={error} />
      {data.carne.length === 0 ? <Empty>Nenhum valor informado.</Empty> : (
        <ul class="rows">
          {data.carne.map((c) => (
            <li key={c.month}>
              <span class="grow">{monthName(c.month)}<div class="muted">recebido {brl(c.income, hidden)}</div></span>
              <strong class="money">{brl(c.tax, hidden)}</strong>
              <IconButton label={`Excluir o valor de ${monthName(c.month)}`} onClick={() => void run(async () => { await put(c.month, 0); offerUndo({ message: `O valor de ${monthName(c.month)} foi excluído.`, undo: () => put(c.month, c.income) }); })}><TrashIcon /></IconButton>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Monthly({ data, hidden, now }: { data: TaxesView; hidden: boolean; now: Date }) {
  const { positions, warnings } = data.monthly;
  return (
    <>
      {warnings.length > 0 && <div>{warnings.map((w) => <div key={w} class="error">{w}</div>)}</div>}
      <Darfs data={data} hidden={hidden} />
      <Months data={data} hidden={hidden} />
      <Trades data={data} hidden={hidden} now={now} />
      {positions.length > 0 && (
        <Panel title="Posição pelo cálculo">
          <ScrollX stickyFirst><table class="table tax">
            <thead><tr><th>Ativo</th><th class="num">Quantidade</th><th class="num">Custo</th></tr></thead>
            <tbody>{positions.map((p) => <tr key={p.code}><td>{p.code} <Badge>{ASSET_LABEL[p.asset]}</Badge></td><td class="num">{hidden ? '••••' : quantityText(p.quantity)}</td><td class="num">{brl(p.cost, hidden)}</td></tr>)}</tbody>
          </table></ScrollX>
        </Panel>
      )}
      <Panel title="Posição inicial e prejuízos" actions={<Info label="Sobre a posição inicial" tip="O que você tinha, e os prejuízos a compensar, antes da primeira negociação listada." />}>
        {hidden ? <HiddenForm /> : <OpeningForm data={data} />}
      </Panel>
      <CarneLeao data={data} hidden={hidden} />
    </>
  );
}

const rate = (r: number) => `${(r * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const upTo = (limit: number | null) => (limit === null ? 'acima' : `até ${brl(limit)}`);

function RuleTable({ title, source, head, rows }: { title: string; source: string; head?: string[]; rows: Array<string[]> }) {
  return (
    <Panel title={title} actions={<a href={source} target="_blank" rel="noreferrer">Fonte</a>}>
      <ScrollX stickyFirst><table class="table tax">
        {head && <thead><tr>{head.map((h, i) => <th key={h} class={i ? 'num' : undefined}>{h}</th>)}</tr></thead>}
        <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i} class={i ? 'num' : undefined}>{c}</td>)}</tr>)}</tbody>
      </table></ScrollX>
    </Panel>
  );
}

function securityRows(data: TaxesView): Array<string[]> {
  const fields = data.editable.securities;
  return [...new Set(fields.map((f) => f.group))].map((group) => {
    const of = (end: string) => fields.find((f) => f.group === group && f.path.endsWith(end))!.value;
    return [group, rate(of('.before') as number), `${fullDay(of('.from') as string)}: ${rate(of('.after') as number)}`];
  });
}

function Rules({ data }: { data: TaxesView }) {
  const { rules: r, sources: s } = data;
  const reduction = (x: TaxesView['rules']['monthlyReduction']) => [
    [`Renda até ${brl(x.full)}`, `até ${brl(x.fullMax)}`],
    [`Renda até ${brl(x.partial)}`, `${brl(x.base)} − ${x.factor.toLocaleString('pt-BR', { maximumFractionDigits: 6 })} × renda`],
    ['Acima disso', 'sem redução'],
  ];
  const table = (t: TaxesView['rules']['monthly']) => t.map((b) => [upTo(b.upTo), rate(b.rate), brl(b.deduct)]);
  return (
    <div class="cards-grid tax-rules">
      <RuleTable title={`Tabela mensal de ${r.year}`} source={s.tables} head={['Base', 'Alíquota', 'Deduzir']} rows={table(r.monthly)} />
      <RuleTable title={`Tabela anual de ${r.year}`} source={s.tables} head={['Base', 'Alíquota', 'Deduzir']} rows={table(r.annual)} />
      <RuleTable title="Redução mensal" source={s.law15270} rows={reduction(r.monthlyReduction)} />
      <RuleTable title="Redução anual" source={s.law15270} rows={reduction(r.annualReduction)} />
      <RuleTable title="Deduções do ano" source={s.tables} rows={[['Desconto simplificado', `${percent(r.simplified.share)}, até ${brl(r.simplified.max)}`], ['Por dependente', brl(r.dependent)], ['Educação por pessoa', `até ${brl(r.educationPerPerson)}`], ['PGBL', `até ${percent(r.pensionShare)} da renda`], ['Saúde', 'sem limite']]} />
      <RuleTable title="Renda variável" source={s.law11033} rows={[['Ações, operação comum', rate(r.swingRate)], ['Isenção de ações', `vendas até ${brl(r.stockExemptSales)} no mês`], ['Day trade', rate(r.dayTradeRate)], ['Cotas de FII', rate(r.fundQuotaRate)], ['DARF', r.darf.variableIncome], ['DARF mínimo', brl(r.darfMinimum)]]} />
      <RuleTable title="Cripto e ganho de capital" source={s.faq} rows={[['Isenção de cripto', `vendas até ${brl(r.cryptoExemptSales)} no mês`], ...r.capitalGains.map((g) => [`Ganho ${upTo(g.upTo)}`, rate(g.rate)]), ['DARF', r.darf.capitalGains]]} />
      <RuleTable title={`Quem declara (limites de ${r.mustFile.referenceOf})`} source={s.who} rows={[['Rendimentos tributáveis', `acima de ${brl(r.mustFile.taxableIncome)}`], ['Isentos e exclusivos', `acima de ${brl(r.mustFile.exemptIncome)}`], ['Bens e direitos', `acima de ${brl(r.mustFile.assets)}`], ['Operações em bolsa', `acima de ${brl(r.mustFile.exchangeOperations)}`]]} />
      <RuleTable title="Títulos por data de emissão" source={s.law15588} head={['Título', 'Antes', 'Depois de']} rows={securityRows(data)} />
      <Panel title="Calendário" actions={<a href={s.carneLeao} target="_blank" rel="noreferrer">Fonte</a>}>
        <ul class="rows tall">{data.calendar.map((c) => <li key={c.label}><span class="muted tax-day">{fullDay(c.day)}</span><span class="grow">{c.label} <Info tip={c.detail} label={`Sobre ${c.label}`} /></span></li>)}</ul>
      </Panel>
      <RulesEditor data={data} />
      <Panel title="A confirmar">
        <ul class="rows">{r.unconfirmed.map((u) => <li key={u}><span class="grow">{u}</span></li>)}</ul>
      </Panel>
    </div>
  );
}

export function TaxesPage({ route, now, hidden }: { route: Route; now: Date; hidden: boolean }) {
  const year = Number(route.params.get('year')) || undefined;
  const taxes = useLoad(() => api.taxes(year), [year]);
  const tab = TABS.find((t) => t.id === route.params.get('tab'))?.id ?? 'declaracao';
  const data = taxes.data;
  return (
    <div class="page-body">
      <h1 class="page-title">Impostos</h1>
      <div class="tab-row">
        <Tabs label="Seções de impostos" items={TABS} value={tab} onChange={(id) => patchParams({ tab: id === 'declaracao' ? null : id }, false)} />
        {data && <Select ariaLabel="Ano" value={String(data.year)} onChange={(v) => patchParams({ year: v }, false)} options={data.years.map((y) => ({ value: String(y), label: String(y) }))} />}
        {data && <span class="muted">Estimativa: confira com os informes.</span>}
      </div>
      {!data ? <Loading error={taxes.error} /> : tab === 'declaracao' ? <Declaration key={data.year} data={data} hidden={hidden} /> : tab === 'mensal' ? <Monthly key={data.year} data={data} hidden={hidden} now={now} /> : <Rules key={data.year} data={data} />}
    </div>
  );
}
