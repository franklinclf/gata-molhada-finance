import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { NetWorthView } from '../api.ts';
import { LineChart } from '../charts.tsx';
import { askConfirm } from '../confirm.ts';
import { DateField } from '../DateField.tsx';
import { Badge, Button, Field, Panel } from '../ds.tsx';
import { offerUndo } from '../undo.ts';
import { Select } from '../Select.tsx';
import { Info } from '../Info.tsx';
import { EyeIcon, EyeOffIcon, IconButton, PencilIcon, TrashIcon } from '../icons.tsx';
import { brl, dayMonth, localDay, parseBrl, signedBrl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { netWorthLabel } from '../names.ts';
import { Loading } from '../ui.tsx';
import { monthTicks } from './month-ticks.ts';
import { splitZero } from './page-logic.ts';

const toCents = (text: string): number | null => parseBrl(text, { allowZero: true });

function ManualRow({ item, now, hidden, onChanged, onError }: { item: NetWorthView['manual'][number]; now: Date; hidden: boolean; onChanged: () => void; onError: (m: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [day, setDay] = useState(localDay(now.toISOString()));
  const last = item.values.at(-1);
  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setEditing(false);
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  // Archiving can be taken back, so it happens at once and offers the way back.
  const archive = () =>
    run(async () => {
      const next = !item.archived;
      await api.updateAsset(item.id, { archived: next });
      if (next) offerUndo({ message: `“${item.name}” foi arquivado.`, undo: () => api.updateAsset(item.id, { archived: false }).then(onChanged) });
    });
  return (
    <li class="budget-line">
      <div class="budget-head">
        <span class="grow clip wrap-phone">
          {item.name} <Badge>{item.kind === 'asset' ? 'bem' : 'dívida'}</Badge> {item.archived && <Badge>arquivado</Badge>}
        </span>
        <strong class="money">{last ? brl(last.value, hidden) : '—'}</strong>
        {last && <span class="muted">em {dayMonth(last.day)}</span>}
        <IconButton label="Atualizar valor" onClick={() => setEditing(!editing)}>
          <PencilIcon />
        </IconButton>
        <IconButton label={item.archived ? 'Reativar' : 'Arquivar'} onClick={() => void archive()}>
          {item.archived ? <EyeIcon /> : <EyeOffIcon />}
        </IconButton>
        <IconButton label="Excluir com todo o histórico de valores" onClick={() => void askConfirm({ message: `Excluir “${item.name}” e todo o histórico de valores dele?`, action: 'Excluir', danger: true }).then((ok) => void (ok && run(() => api.deleteAsset(item.id))))}>
          <TrashIcon />
        </IconButton>
      </div>
      {editing && (
        <div class="field-row">
          <Field label="Data">
            <DateField label="Data do valor" value={day} max={localDay(now.toISOString())} onChange={setDay} />
          </Field>
          <Field label="Valor (R$)">
            <input inputMode="decimal" aria-label="Valor em reais" placeholder="0,00" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
          </Field>
          <Button variant="primary" size="sm" disabled={toCents(text) === null || day === ''} onClick={() => void run(() => api.setAssetValue(item.id, day, toCents(text)))}>
            Salvar
          </Button>
        </div>
      )}
    </li>
  );
}

export function NetWorthPage({ now, hidden, embedded = false }: { now: Date; hidden: boolean; embedded?: boolean }) {
  const { data, error, loading, reload } = useLoad(() => api.netWorth(), []);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'asset' | 'liability'>('asset');
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  if (error || (loading && !data)) return <div class="page-body">{!embedded && <h1 class="page-title">Patrimônio</h1>}<Loading error={error} /></div>;
  if (!data) return null;
  const { shown, zero } = splitZero(data.items);
  const first = data.history[0];
  const last = data.history.at(-1);
  const ticks = monthTicks(data.history.map((p) => p.day), typeof window !== 'undefined' && window.innerWidth <= 560 ? 4 : 8);
  const owned = shown.filter((i) => !i.liability);
  const owed = shown.filter((i) => i.liability);
  const item = (i: (typeof shown)[number]) => (
    <li key={`${i.kind}${i.name}${i.assetId ?? ''}`}>
      <span class="grow wrap-phone">
        {netWorthLabel(i.name, i.kind)} {i.staleSince && <Badge tone="warn" tip={`Dados de ${dayMonth(i.staleSince)}/${i.staleSince.slice(0, 4)}`}>desatualizada</Badge>}
      </span>
      <strong class={i.liability ? 'money bad-text' : 'money'}>{i.liability ? '−' : ''}{brl(i.value, hidden)}</strong>
    </li>
  );
  const add = async () => {
    try {
      await api.addAsset(name, kind, toCents(value));
      setName('');
      setValue('');
      setMessage(null);
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível adicionar.');
    }
  };
  return (
    <div class="page-body">
      {!embedded && <h1 class="page-title">Patrimônio</h1>}
      <Panel>
        <span class="muted tile-label">
          Patrimônio líquido
          <Info label="Sobre o histórico" tip={'O histórico é reconstruído: parte do saldo e da fatura de hoje e desfaz as transações lançadas depois de cada fim de mês.\nBens e dívidas lançados à mão valem a partir da primeira data informada.\nA escala vai do menor ao maior valor do período, não do zero: uma variação pequena parece maior do que é.'} />
        </span>
        <div class="big">{brl(data.net, hidden)}</div>
        <div class="muted">
          {brl(data.assets, hidden)} em bens e saldos, menos {brl(data.liabilities, hidden)} em dívidas
        </div>
        <LineChart sizeKey="networth-history" points={data.history.map((p) => p.net)} days={data.history.map((p) => p.day)} hidden={hidden} label="Patrimônio" axis scale="fit" />
        {ticks.length > 0 && (
          <div class="chart-ticks with-axis" aria-hidden="true">
            {ticks.map((t) => (
              <span key={t.at} class={t.at === 0 ? 'first' : ''} style={{ left: `${t.at * 100}%` }}>
                {t.label}
              </span>
            ))}
          </div>
        )}
        {first && last && first.day !== last.day && (
          <div class="muted">
            Em {dayMonth(first.day)}/{first.day.slice(0, 4)}: {brl(first.net, hidden)} · variação {signedBrl(last.net - first.net, hidden)}
          </div>
        )}
      </Panel>
      <Panel
        title="De onde vem"
        titleClass="card-title"
        actions={
          data.items.some((i) => i.kind === 'card') && (
            <Info label="Sobre a dívida no cartão" tip={'A dívida no cartão é o saldo devedor que o banco informa, contando cada limite compartilhado uma vez.\nEla pode ser diferente do "a pagar" da tela de Cartões, que soma as faturas fechadas não pagas e a fatura aberta.\nQuando a soma do app passa do saldo do banco, a página Fontes e conferência avisa.'} />
          )
        }
      >
        {owned.length > 0 && (
          <>
            <div class="list-head">
              <span class="section-title">Bens e saldos</span>
              <strong>{brl(data.assets, hidden)}</strong>
            </div>
            <ul class="rows">{owned.map(item)}</ul>
          </>
        )}
        {zero.length > 0 && (
          <details class="zero-accounts">
            <summary>Contas sem saldo ({zero.length})</summary>
            <ul class="rows">
              {zero.map((i) => (
                <li key={`${i.kind}${i.name}`}>
                  <span class="grow wrap-phone">{netWorthLabel(i.name, i.kind)}</span>
                  <strong>{brl(0, hidden)}</strong>
                </li>
              ))}
            </ul>
          </details>
        )}
        {owed.length > 0 && (
          <>
            <div class="list-head">
              <span class="section-title">Dívidas</span>
              <strong class="bad-text">−{brl(data.liabilities, hidden)}</strong>
            </div>
            <ul class="rows">{owed.map(item)}</ul>
          </>
        )}
      </Panel>
      <Panel
        title="Bens e dívidas lançados à mão"
        titleClass="card-title"
        actions={<Info label="Sobre o que se lança à mão" tip="Investimentos, imóvel, carro, empréstimo: o que as fontes bancárias não trazem. Cada valor tem uma data, e vale até o próximo ser informado." />}
      >
        {message && <div class="error">{message}</div>}
        {data.manual.length === 0 ? (
          <div class="empty">Nada lançado ainda.</div>
        ) : (
          <ul class="rows tall">
            {data.manual.map((m) => (
              <ManualRow key={m.id} item={m} now={now} hidden={hidden} onChanged={reload} onError={setMessage} />
            ))}
          </ul>
        )}
        <div class="asset-form">
          <Field label="Tipo" group>
            <Select ariaLabel="Tipo" value={kind} onChange={(next) => setKind(next as 'asset' | 'liability')} options={[{ value: 'asset', label: 'Bem' }, { value: 'liability', label: 'Dívida' }]} />
          </Field>
          <Field label="Nome" class="asset-name">
            <input aria-label="Nome" placeholder="Nome do bem ou dívida" maxLength={60} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </Field>
          <Field label="Valor hoje (R$)">
            <input inputMode="decimal" aria-label="Valor de hoje em reais" placeholder="0,00" value={value} onInput={(e) => setValue((e.currentTarget as HTMLInputElement).value)} />
          </Field>
          <Button variant="primary" size="sm" disabled={name.trim() === ''} onClick={() => void add()}>
            Adicionar
          </Button>
        </div>
      </Panel>
    </div>
  );
}
