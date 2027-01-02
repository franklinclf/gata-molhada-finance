import { useEffect, useRef, useState } from 'preact/hooks';
import type { Trade, TradeAsset } from '../../../src/api/tax-trades.ts';
import type { TaxesView } from '../../../src/api/taxes.ts';
import { api } from '../api.ts';
import { DateField } from '../DateField.tsx';
import { Badge, Button, Field, Panel, Tabs } from '../ds.tsx';
import { brl, count, dayMonth, localDay, monthName, plural } from '../format.ts';
import { patchParams } from '../router.ts';
import { IconButton, TrashIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { Select } from '../Select.tsx';
import { offerUndo } from '../undo.ts';
import { ScrollX } from '../ui.tsx';
import { ASSET_LABEL, Empty, ErrorLine, fullDay, HiddenForm, useSave, valueOf } from './taxes-common.tsx';
import { amountOrZero, centsText, parsePositions, parseQuantity, quantityText } from './taxes-logic.ts';

function Darfs({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { error, run } = useSave();
  const list = data.darfs;
  const mark = (d: TaxesView['darfs'][number]) => void run(async () => {
    const key = `${d.month}|${d.code}`;
    await api.saveTaxMark('paid', key, d.marked ? null : true);
    offerUndo({ message: d.marked ? `O DARF de ${monthName(d.month)} voltou a ficar em aberto.` : `O DARF de ${monthName(d.month)} foi marcado como pago.`, undo: () => api.saveTaxMark('paid', key, d.marked ? true : null) });
  });
  const lateTip = (d: TaxesView['darfs'][number]) => `Confira se foi pago. Se não foi, hoje seria ${brl(d.late!.total, hidden)}, com multa de ${brl(d.late!.fine, hidden)} e juros de ${brl(d.late!.interest1, hidden)}.\n${d.late!.note}`;
  const carried = data.monthly.months.at(-1)?.carried ?? 0;
  return (
    <Panel title="DARFs do ano" actions={<Info label="Sobre os DARFs" tip={'Um DARF fica pago quando o extrato mostra um pagamento à Receita do mesmo valor, ou quando você o marca. O imposto retido na fonte pela corretora não é abatido: desconte antes de pagar.\nO carnê-leão aplica o desconto simplificado mensal, sem outras deduções.'} />}>
      <ErrorLine text={error} />
      {list.length === 0 ? <Empty>Nenhum DARF em {data.year}.</Empty> : (
        <ScrollX stickyFirst><table class="table tax">
          <thead><tr><th>Mês</th><th>Código</th><th>Vence</th><th class="num">Valor</th></tr></thead>
          <tbody>
            {list.map((d) => (
              <tr key={`${d.month}|${d.code}`}>
                <td>{monthName(d.month)}</td>
                <td>{d.code}</td>
                <td>
                  {fullDay(d.due)} {d.late && <Badge tone="warn" tip={lateTip(d)}>venceu</Badge>}
                  {d.paidOn && <div class="good-text">pago em {dayMonth(d.paidOn)}</div>}
                  {!d.paidOn && <div>{d.marked && <span class="good-text">pago </span>}<Button variant="link" class="tax-paid" onClick={() => mark(d)}>{d.marked ? 'Desfazer' : 'Marcar como pago'}</Button></div>}
                </td>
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

function TradeForm({ now, initialDay, onDone }: { now: Date; initialDay: string; onDone: () => void }) {
  const today = localDay(now.toISOString());
  const [day, setDay] = useState(initialDay);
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
    <form class="income-form tax-form" onSubmit={(e) => { e.preventDefault(); if (ready) void run(() => api.addTrade({ day, code, asset, side, quantity: q, amount: cents })).then((ok) => void (ok && onDone())); }}>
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

function Trades({ data, hidden, now, day }: { data: TaxesView; hidden: boolean; now: Date; day: string | null }) {
  const [adding, setAdding] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  // A question about a missing trade opens the form with its day.
  useEffect(() => {
    if (!day) return;
    setAdding(true);
    top.current?.scrollIntoView({ block: 'start' });
  }, [day]);
  const close = () => {
    setAdding(false);
    if (day) patchParams({ lancar: null });
  };
  const { error, run } = useSave();
  const remove = (t: Trade) =>
    void run(async () => {
      await api.removeTrade(t.id);
      const { id: _id, from: _from, ...rest } = t;
      // A trade of the broker is set aside, so undoing lists it again as typed.
      offerUndo({ message: `A negociação de ${t.code} foi excluída.`, undo: () => api.addTrade(rest) });
    });
  return (
    <div ref={top} class="tax-anchor">
    <Panel title="Negociações" actions={<Button size="sm" aria-expanded={adding} onClick={() => (adding ? close() : setAdding(true))}>+ Lançar</Button>}>
      {adding && <TradeForm key={day ?? ''} now={now} initialDay={day ?? ''} onDone={close} />}
      <ErrorLine text={error} />
      {data.trades.length === 0 ? <Empty>Nenhuma negociação lançada.</Empty> : (
        <ul class="rows tax-trades">
          {[...data.trades].reverse().map((t) => (
            <li key={t.id}>
              <span class="grow">
                {t.side === 'buy' ? 'Compra' : 'Venda'} de {t.code} <Badge>{ASSET_LABEL[t.asset]}</Badge>
                <div class="muted">
                  {fullDay(t.day)} · {hidden ? '••••' : quantityText(t.quantity)} un.
                  {t.from === 'broker' && <> <Badge tip="Informada pela corretora, com as taxas da B3 do pregão quando o extrato as mostra.">corretora</Badge></>}
                  {t.from === 'manual' && <> <Badge tip="Lançada em Investimentos; apague por lá.">você</Badge></>}
                </div>
              </span>
              <strong class="money">{brl(t.amount, hidden)}</strong>
              {t.from !== 'manual' && (
                <IconButton label={`Excluir a negociação de ${t.code} de ${fullDay(t.day)}`} onClick={() => remove(t)}><TrashIcon /></IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <ImportBox />
    </Panel>
    </div>
  );
}

function OpeningForm({ data }: { data: TaxesView }) {
  const o = data.opening;
  const typed = (cents: number) => (cents === 0 ? '' : centsText(cents));
  const [swing, setSwing] = useState(typed(o.losses.swing));
  const [daytrade, setDaytrade] = useState(typed(o.losses.daytrade));
  const [fii, setFii] = useState(typed(o.losses.fii));
  const [positions, setPositions] = useState(o.positions.map((p) => `${p.code};${quantityText(p.quantity)};${centsText(p.cost)}`).join('\n'));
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
    <form class="income-form tax-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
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

/** What was paid to the Receita may be carnê-leão already settled: the text of the statement does not always say. */
function TaxPayments({ data, hidden }: { data: TaxesView; hidden: boolean }) {
  const { error, run } = useSave();
  const list = data.annual.darfPayments;
  if (list.length === 0) return null;
  return (
    <Panel title="Pagamentos à Receita" actions={<Info label="Sobre os pagamentos" tip="O que saiu para a Receita no extrato. Diga o que é carnê-leão ou imposto complementar: entra como imposto já pago." />}>
      <ErrorLine text={error} />
      <ul class="rows tax-items">
        {list.map((d) => (
          <li key={d.id}>
            <span class="muted tax-day">{dayMonth(d.day)}</span>
            <span class="tax-item-name">{d.name}</span>
            <span class="money">{brl(d.amount, hidden)}</span>
            <Tabs kind="seg" label={`${d.name} é carnê-leão`} items={[{ id: 'yes', label: 'Carnê-leão' }, { id: 'no', label: 'Não' }]} value={d.counts === null ? '' : d.counts ? 'yes' : 'no'} onChange={(v) => void run(() => api.saveTaxMark('darf', d.id, v === 'yes'))} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function CarneLeao({ data, hidden, now }: { data: TaxesView; hidden: boolean; now: Date }) {
  const today = localDay(now.toISOString());
  const [month, setMonth] = useState(today.startsWith(`${data.year}-`) ? today.slice(0, 7) : `${data.year}-12`);
  const [amount, setAmount] = useState('');
  const { error, busy, run } = useSave();
  const cents = amountOrZero(amount);
  const { derived, typed } = data.rental;
  /** Only what the owner typed is saved; null goes back to what the statement shows. */
  const put = (key: string, value: number | null) => {
    const monthlyRental = { ...typed };
    if (value === null) delete monthlyRental[key];
    else monthlyRental[key] = value;
    return api.saveTaxInputs({ monthlyRental }, data.year);
  };
  /** Clears a month: to zero when the statement would fill it again. */
  const clear = (key: string) => {
    const before = typed[key] ?? null;
    const back = derived[key] !== undefined && before !== null;
    void run(async () => {
      await put(key, derived[key] === undefined || back ? null : 0);
      offerUndo({ message: back ? `${monthName(key)} voltou ao extrato.` : `O valor de ${monthName(key)} foi excluído.`, undo: () => put(key, before) });
    });
  };
  const listed = [...new Set([...Object.keys(derived), ...Object.keys(typed)])].filter((m) => m.startsWith(`${data.year}-`)).sort();
  const months = Array.from({ length: 12 }, (_, i) => `${data.year}-${String(i + 1).padStart(2, '0')}`);
  return (
    <Panel title="Carnê-leão" actions={<Info label="Sobre o carnê-leão" tip="Imposto mensal sobre o que pessoas físicas pagaram a você, como aluguel. Quem for marcado como carnê-leão em Declaração, nos recebimentos, entra sozinho; o valor digitado vale no lugar. Com o desconto simplificado mensal." />}>
      {!hidden && (
        <form class="tax-carne" onSubmit={(e) => { e.preventDefault(); if (cents) void run(() => put(month, cents)).then((ok) => void (ok && setAmount(''))); }}>
          <Field label="Mês" group><Select ariaLabel="Mês" value={month} onChange={setMonth} options={months.map((m) => ({ value: m, label: monthName(m) }))} /></Field>
          <Field label="Recebido de pessoas físicas (R$)"><input inputMode="decimal" aria-label="Recebido no mês em reais" value={amount} onInput={(e) => setAmount(valueOf(e))} /></Field>
          <Button type="submit" variant="primary" disabled={!cents || busy}>Salvar</Button>
        </form>
      )}
      <ErrorLine text={error} />
      {listed.length === 0 ? <Empty>Nenhum valor no ano.</Empty> : (
        <ul class="rows">
          {listed.map((month) => {
            const own = typed[month];
            const income = own ?? derived[month] ?? 0;
            return (
              <li key={month}>
                <span class="grow">
                  {monthName(month)}
                  <div class="muted">recebido {brl(income, hidden)} · {own === undefined ? 'do extrato' : derived[month] === undefined ? 'digitado' : `digitado; extrato: ${brl(derived[month], hidden)}`}</div>
                </span>
                <strong class="money">{brl(data.carne.find((c) => c.month === month)?.tax ?? 0, hidden)}</strong>
                <IconButton label={own !== undefined && derived[month] !== undefined ? `Voltar ${monthName(month)} ao extrato` : `Excluir o valor de ${monthName(month)}`} onClick={() => clear(month)}><TrashIcon /></IconButton>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function Monthly({ data, hidden, now, day }: { data: TaxesView; hidden: boolean; now: Date; day: string | null }) {
  const { positions, warnings } = data.monthly;
  return (
    <>
      {warnings.length > 0 && <div>{warnings.map((w) => <div key={w} class="error">{w}</div>)}</div>}
      <div class="tax-cols">
        <div class="tax-col">
          <Darfs data={data} hidden={hidden} />
          <TaxPayments data={data} hidden={hidden} />
          <CarneLeao data={data} hidden={hidden} now={now} />
          <Months data={data} hidden={hidden} />
        </div>
        <div class="tax-col">
          <Trades data={data} hidden={hidden} now={now} day={day} />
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
        </div>
      </div>
    </>
  );
}
