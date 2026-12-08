import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { NetWorthView } from '../api.ts';
import { LineChart } from '../charts.tsx';
import { Select } from '../Select.tsx';
import { brl, dayMonth, localDay, parseBrl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';
import { endpoints, splitZero } from './page-logic.ts';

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
  return (
    <li class="budget-line">
      <div class="budget-head">
        <span class="grow clip wrap-phone">
          {item.name} <span class="badge muted">{item.kind === 'asset' ? 'bem' : 'dívida'}</span> {item.archived && <span class="badge muted">arquivado</span>}
        </span>
        <strong>{last ? brl(last.value, hidden) : '—'}</strong>
        {last && <span class="muted">em {dayMonth(last.day)}</span>}
        <button class="link" onClick={() => setEditing(!editing)}>
          Atualizar valor
        </button>
        <button class="link" onClick={() => void run(() => api.updateAsset(item.id, { archived: !item.archived }))}>
          {item.archived ? 'Reativar' : 'Arquivar'}
        </button>
        <button class="link" onClick={() => window.confirm(`Excluir “${item.name}” e todo o histórico de valores?`) && void run(() => api.deleteAsset(item.id))}>
          Excluir
        </button>
      </div>
      {editing && (
        <div class="recat">
          <input type="date" aria-label="Data do valor" value={day} max={localDay(now.toISOString())} onInput={(e) => setDay((e.currentTarget as HTMLInputElement).value)} />
          <input inputMode="decimal" aria-label="Valor em reais" placeholder="Valor" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
          <button class="primary small" disabled={toCents(text) === null || day === ''} onClick={() => void run(() => api.setAssetValue(item.id, day, toCents(text)))}>
            Salvar
          </button>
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
  const ends = endpoints(data.history.map((p) => p.day), data.history.map((p) => p.net), hidden);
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
      <div class="panel">
        <div class="big">{brl(data.net, hidden)}</div>
        <div class="muted">
          {brl(data.assets, hidden)} em bens e saldos, menos {brl(data.liabilities, hidden)} em dívidas
        </div>
        <LineChart points={data.history.map((p) => p.net)} days={data.history.map((p) => p.day)} hidden={hidden} label="Patrimônio" axis scale="fit" />
        {ends && (
          <div class="muted chart-range with-axis">
            <span>{ends.from}</span>
            <span>{ends.to}</span>
          </div>
        )}
        <div class="note">O histórico é reconstruído: parte do saldo e da fatura de hoje e desfaz as transações lançadas depois de cada fim de mês. Bens e dívidas lançados à mão valem a partir da primeira data informada.</div>
      </div>
      <section class="panel">
        <h2>De onde vem</h2>
        <ul class="rows">
          {shown.map((i) => (
            <li key={`${i.kind}${i.name}`}>
              <span class="grow clip wrap-phone">
                {i.name} {i.staleSince && <span class="badge warn" data-tip={`Dados de ${dayMonth(i.staleSince)}/${i.staleSince.slice(0, 4)}`}>desatualizada</span>}
              </span>
              <strong class={i.liability ? 'bad-text' : ''}>{i.liability ? '−' : ''}{brl(i.value, hidden)}</strong>
            </li>
          ))}
        </ul>
        {zero.length > 0 && (
          <details class="zero-accounts">
            <summary>Contas sem saldo ({zero.length})</summary>
            <ul class="rows">
              {zero.map((i) => (
                <li key={`${i.kind}${i.name}`}>
                  <span class="grow clip wrap-phone">{i.name}</span>
                  <strong>{brl(0, hidden)}</strong>
                </li>
              ))}
            </ul>
          </details>
        )}
        {data.items.some((i) => i.kind === 'card') && (
          <div class="note">
            A dívida no cartão é o saldo devedor que o banco informa, contando cada limite compartilhado uma vez. Ela pode ser diferente do "a pagar" da tela de Cartões, que soma as faturas fechadas não pagas e a fatura aberta. Quando a soma do app passa do saldo do banco, a página Fontes e conferência avisa.
          </div>
        )}
      </section>
      <section class="panel">
        <h2>Bens e dívidas lançados à mão</h2>
        <div class="muted">Investimentos, imóvel, carro, empréstimo: o que as fontes bancárias não trazem. Cada valor tem uma data, e vale até o próximo ser informado.</div>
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
        <div class="recat">
          <Select ariaLabel="Tipo" value={kind} onChange={(next) => setKind(next as 'asset' | 'liability')} options={[{ value: 'asset', label: 'Bem' }, { value: 'liability', label: 'Dívida' }]} />
          <input aria-label="Nome" placeholder="Nome (Carro, Tesouro Direto...)" maxLength={60} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          <input inputMode="decimal" aria-label="Valor de hoje em reais" placeholder="Valor hoje" value={value} onInput={(e) => setValue((e.currentTarget as HTMLInputElement).value)} />
          <button class="primary small" disabled={name.trim() === ''} onClick={() => void add()}>
            Adicionar
          </button>
        </div>
      </section>
    </div>
  );
}
