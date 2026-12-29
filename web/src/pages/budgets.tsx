import { useState } from 'preact/hooks';
import { IconButton, PencilIcon, PlusIcon } from '../invest-parts.tsx';
import { CopyIcon, SparkIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { api, ApiError } from '../api.ts';
import type { BudgetLine, SuggestionLine } from '../api.ts';
import { Meter } from '../charts.tsx';
import { CategorySelect } from '../CategorySelect.tsx';
import { Select } from '../Select.tsx';
import { brl, localDay, monthName, parseBrl, percent } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { patchParams, type Route } from '../router.ts';
import { Go, Loading, Switch } from '../ui.tsx';
import { Badge, Button, Panel, Tabs } from '../ds.tsx';
import { Checkbox } from '../Checkbox.tsx';
import { askConfirm } from '../confirm.ts';
import { offerUndo } from '../undo.ts';

const addMonths = (month: string, n: number): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

const toCents = (text: string): number | null => parseBrl(text);
const reais = (cents: number): string => String(cents / 100).replace('.', ',');

function Line({ line, month, hidden, onChanged, onError }: { line: BudgetLine; month: string; hidden: boolean; onChanged: () => void; onError: (m: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(line.budget !== null ? reais(line.budget) : '');
  const [recurring, setRecurring] = useState(line.budget === null ? true : line.recurring);
  const save = async (amount: number | null): Promise<boolean> => {
    try {
      await api.setBudget(line.scope, line.name, month, amount, recurring);
      setEditing(false);
      onChanged();
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível salvar.');
      return false;
    }
  };
  const stop = async () => {
    try {
      await api.stopBudget(line.scope, line.name, month);
      setEditing(false);
      onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  // Dropping this month's own limit can be reverted by saving it again, so it offers "Desfazer" instead of asking.
  const removeMonth = async () => {
    const before = line.budget;
    const repeats = line.recurring;
    if (!(await save(null))) return;
    offerUndo({ message: `Limite de “${line.name}” removido neste mês.`, undo: () => api.setBudget(line.scope, line.name, month, before, repeats) });
  };
  // Ending a repetition drops the limit of the following months too, which saving again does not bring back as it was.
  const stopRepeating = async () => {
    if (await askConfirm({ message: `Parar de repetir o limite de “${line.name}”? Este mês e os seguintes ficam sem limite.`, action: 'Remover', danger: true })) await stop();
  };
  const over = line.used !== null && line.used > 1;
  // Spending with no limit is a tile that opens the limit form as a whole: nothing small to aim at.
  if (line.budget === null && !editing) {
    return (
      <li class="budget-line">
        <button type="button" class="budget-tile" aria-label={`Definir limite de ${line.name}`} data-tip="Definir limite" onClick={() => setEditing(true)}>
          <span class="grow clip">
            {line.name}
            {line.scope === 'group' && <Badge>grupo</Badge>}
          </span>
          <strong>{brl(line.actual, hidden)}</strong>
          <PlusIcon />
        </button>
      </li>
    );
  }
  const params = line.scope === 'category' ? { category: line.name, from: `${month}-01`, netSpending: 'true' } : undefined;
  return (
    <li class="budget-line">
      <div class="budget-head">
        {params ? (
          <Go class="grow wrap-name" page="transactions" params={{ ...params, to: `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}` }}>
            {line.name}
          </Go>
        ) : (
          <span class="grow wrap-name">
            {line.name} <Badge>grupo</Badge>
          </span>
        )}
        <strong class={over ? 'bad-text' : ''}>{brl(line.actual, hidden)}</strong>
        {line.budget !== null && <span class="muted">de {brl(line.budget, hidden)}</span>}
        <IconButton label={line.budget === null ? 'Definir limite' : 'Editar limite'} onClick={() => setEditing(!editing)}>
          {line.budget === null ? <PlusIcon /> : <PencilIcon />}
        </IconButton>
      </div>
      {line.budget !== null && (
        <>
          <Meter fraction={line.used ?? 0} tip={`${percent(line.used ?? 0)} usado`} color={over ? 'var(--bad)' : line.pace > line.budget ? 'var(--warn)' : undefined} />
          <div class={`muted budget-note${!over && line.pace > line.budget ? ' warn-text' : ''}`}>
            {percent(line.used ?? 0)} usado
            {line.expected > 0 ? ` · faltam ${brl(line.expected, hidden)} esperados` : ''}
            {over ? ` · ${brl(line.actual - line.budget, hidden)} acima do limite` : line.pace > line.budget ? ` · previsto fechar em ${brl(line.pace, hidden)}` : ''}
            {line.previous > 0 ? ` · mês passado ${brl(line.previous, hidden)}` : ''}
            {line.recurring && <Badge tip={line.source === 'recurring' ? 'Vale dos meses anteriores e segue nos próximos' : 'Repete nos meses seguintes'}>repete</Badge>}
          </div>
        </>
      )}
      {editing && (
        <div class="recat budget-edit">
          <input inputMode="decimal" aria-label={`Limite de ${line.name}`} placeholder="Limite em reais" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
          <Switch label="Repetir nos meses seguintes" checked={recurring} onChange={setRecurring} />
          <Button variant="primary" size="sm" disabled={toCents(text) === null} onClick={() => void save(toCents(text))}>
            Salvar
          </Button>
          {line.budget !== null && line.source === 'month' && (
            <Button size="sm" onClick={() => void removeMonth()}>
              Remover
            </Button>
          )}
          {line.budget !== null && line.recurring && (
            <Button size="sm" data-tip="Sem limite neste mês e nos seguintes. Os meses anteriores ficam como estão." onClick={() => void stopRepeating()}>
              Parar de repetir daqui
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function Suggestions({ month, onDone, hidden }: { month: string; onDone: () => void; hidden: boolean }) {
  const [months, setMonths] = useState(3);
  const { data, error } = useLoad(() => api.budgetSuggestions(month, months), [month, months]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const items: SuggestionLine[] = data.items.filter((i) => !i.hasBudget);
  const amountOf = (i: SuggestionLine) => picked[i.name] ?? reais(i.amount);
  const chosen = items.filter((i) => picked[i.name] !== undefined);
  return (
    <Panel title="Sugestão pela média" actions={<Info label="Como a sugestão é feita" tip={`Média dos meses fechados antes de ${monthName(month)}, arredondada para R$ 10. O mês em andamento não entra. Marque os que quiser e ajuste o valor.`} />}>
      <Tabs value={months} onChange={setMonths} items={[3, 6, 12].map((n) => ({ id: n, label: `${n} meses` }))} />
      {items.length === 0 ? (
        <div class="empty">Nada para sugerir.</div>
      ) : (
        <ul class="rows">
          {items.map((i) => (
            <li key={i.name}>
              <Checkbox label={`Incluir ${i.name}`} state={picked[i.name] !== undefined} onChange={(on) => setPicked((p) => { const next = { ...p }; if (on) next[i.name] = reais(i.amount); else delete next[i.name]; return next; })} />
              <span class="grow clip">{i.name}</span>
              <span class="muted">{i.months} {i.months === 1 ? 'mês' : 'meses'}</span>
              <input class="amount-input" inputMode="decimal" aria-label={`Valor para ${i.name}`} value={amountOf(i)} disabled={picked[i.name] === undefined} onInput={(e) => setPicked((p) => ({ ...p, [i.name]: (e.currentTarget as HTMLInputElement).value }))} />
              <span class="muted money">{brl(i.amount, hidden)}</span>
            </li>
          ))}
        </ul>
      )}
      {message && <div class="error">{message}</div>}
      <div class="links">
        <Button variant="link" onClick={onDone}>
          Fechar
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={chosen.length === 0 || chosen.some((i) => toCents(amountOf(i)) === null)}
          onClick={async () => {
            try {
              await api.createBudgets(month, chosen.map((i) => ({ name: i.name, amount: toCents(amountOf(i))! })));
              onDone();
            } catch (e) {
              setMessage(e instanceof ApiError || e instanceof Error ? e.message : 'Não foi possível criar.');
            }
          }}
        >
          Criar {chosen.length > 0 ? chosen.length : ''} {chosen.length === 1 ? 'orçamento' : 'orçamentos'}
        </Button>
      </div>
    </Panel>
  );
}

function NewBudget({ month, onSaved, onError }: { month: string; onSaved: () => void; onError: (m: string) => void }) {
  const categories = useLoad(() => api.categories(), []);
  const [scope, setScope] = useState<'category' | 'group'>('category');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const options = scope === 'category' ? (categories.data?.items.map((c) => c.name) ?? []) : [...new Set((categories.data?.items ?? []).map((c) => c.parent).filter((g): g is string => g !== null))];
  return (
    <div class="recat">
      <Select ariaLabel="Tipo" value={scope} options={[{ value: 'category', label: 'Categoria' }, { value: 'group', label: 'Grupo' }]} onChange={(next) => { setScope(next as 'category' | 'group'); setName(''); }} />
      {scope === 'category' ? <CategorySelect value={name} onChange={setName} categories={categories.data?.items} creatable={false} placeholder="Escolher categoria" /> : <Select ariaLabel="Grupo" value={name} onChange={setName} options={options.map((o) => ({ value: o, label: o }))} placeholder="Escolher grupo" />}
      <input inputMode="decimal" aria-label="Limite em reais" placeholder="Limite" value={amount} onInput={(e) => setAmount((e.currentTarget as HTMLInputElement).value)} />
      <Button
        variant="primary"
        size="sm"
        disabled={name.trim() === '' || toCents(amount) === null}
        onClick={async () => {
          try {
            await api.setBudget(scope, name.trim(), month, toCents(amount), true);
            setName('');
            setAmount('');
            onSaved();
          } catch (e) {
            onError(e instanceof Error ? e.message : 'Não foi possível salvar.');
          }
        }}
      >
        Adicionar
      </Button>
    </div>
  );
}

export function BudgetsPage({ route, now, hidden }: { route: Route; now: Date; hidden: boolean }) {
  const current = localDay(now.toISOString()).slice(0, 7);
  const month = route.params.get('month') ?? current;
  const { data, error, loading, reload } = useLoad(() => api.budgets(month), [month]);
  const [panel, setPanel] = useState<null | 'suggest' | 'copy'>(null);
  const [adjust, setAdjust] = useState('0');
  const [overwrite, setOverwrite] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const go = (m: string) => patchParams({ month: m === current ? null : m });
  const withBudget = data?.lines.filter((l) => l.budget !== null) ?? [];
  const withoutBudget = data?.lines.filter((l) => l.budget === null) ?? [];
  const copy = async () => {
    try {
      const r = await api.copyBudgets(addMonths(month, -1), month, Number(adjust.replace(',', '.')) || 0, overwrite);
      setMessage(`${r.copied} copiados, ${r.skipped} mantidos como estavam.`);
      setPanel(null);
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível copiar.');
    }
  };
  return (
    <div class="page-body">
      <div class="page-title-row">
        <h1 class="page-title">Orçamento</h1>
        <Info label="O que é o orçamento" tip={'O orçamento é um teto de gasto por mês, para uma categoria ou um grupo. A barra mostra quanto já foi gasto.\nA previsão soma o que ainda falta (contas que se repetem e compromissos) ao ritmo do resto dos gastos.\nA renda fixa e o que sobra depois das faturas ficam em Cartões, aba Futuras e parcelas.'} />
      </div>
      <div class="period">
        <Button size="sm" onClick={() => go(addMonths(month, -1))} aria-label="Mês anterior">
          ‹
        </Button>
        <strong>{monthName(month)}</strong>
        <Button size="sm" onClick={() => go(addMonths(month, 1))} aria-label="Próximo mês">
          ›
        </Button>
        {month !== current && (
          <Button variant="link" onClick={() => go(current)}>
            Mês atual
          </Button>
        )}
      </div>
      {error || (loading && !data) ? (
        <Loading error={error} />
      ) : data ? (
        <>
          <Panel
            head={
              <div class="budget-total">
                {data.totals.budget > 0 ? (
                  <>
                    <div class="big">{brl(data.totals.actual, hidden)}</div>
                    <div class="muted">
                      de {brl(data.totals.budget, hidden)}
                      {data.elapsedDays > 0 && data.elapsedDays < data.totalDays && <span class={data.totals.pace > data.totals.budget ? 'warn-text' : ''}> · previsão {brl(data.totals.pace, hidden)}</span>}
                      {data.totals.over > 0 && <span class="bad-text"> · {data.totals.over} acima do limite</span>}{' '}
                      <Info
                        label="Como ler o total"
                        tip={`Soma só das categorias e grupos que têm limite.${data.elapsedDays > 0 && data.elapsedDays < data.totalDays ? `\nDia ${data.elapsedDays} de ${data.totalDays}. A previsão para o fim do mês soma o ritmo dos gastos${data.totals.expected > 0 ? ` e ${brl(data.totals.expected, hidden)} de contas e compromissos que ainda faltam` : ''}.` : ''}`}
                      />
                    </div>
                  </>
                ) : (
                  <div class="muted">
                    Nenhum orçamento neste mês <Info label="Como começar" tip="Defina um limite nas categorias abaixo, peça uma sugestão pela média ou copie o mês anterior." />
                  </div>
                )}
              </div>
            }
            actions={
              <div class="panel-actions">
                <button type="button" class={panel === 'suggest' ? 'icon-btn on' : 'icon-btn'} aria-label="Sugerir pela média" aria-pressed={panel === 'suggest'} data-tip="Sugerir pela média" onClick={() => setPanel(panel === 'suggest' ? null : 'suggest')}>
                  <SparkIcon />
                </button>
                <button type="button" class={panel === 'copy' ? 'icon-btn on' : 'icon-btn'} aria-label="Copiar do mês anterior" aria-pressed={panel === 'copy'} data-tip="Copiar do mês anterior" onClick={() => setPanel(panel === 'copy' ? null : 'copy')}>
                  <CopyIcon />
                </button>
              </div>
            }
          >
            {data.totals.budget > 0 && <Meter fraction={data.totals.actual / data.totals.budget} color={data.totals.actual > data.totals.budget ? 'var(--bad)' : data.totals.pace > data.totals.budget ? 'var(--warn)' : undefined} />}
            {panel === 'copy' && (
              <div class="recat">
                <span class="muted">Ajuste em %</span>
                <input inputMode="decimal" aria-label="Ajuste em porcentagem" value={adjust} onInput={(e) => setAdjust((e.currentTarget as HTMLInputElement).value)} />
                <Switch label="Substituir os que já existem" checked={overwrite} onChange={setOverwrite} />
                <Button variant="primary" size="sm" onClick={() => void copy()}>
                  Copiar
                </Button>
              </div>
            )}
            {message && <div class="note">{message}</div>}
          </Panel>
          {panel === 'suggest' && <Suggestions month={month} hidden={hidden} onDone={() => { setPanel(null); reload(); }} />}
          {data.lines.length === 0 && (
            <Panel>
              <div class="empty">Sem gastos nem orçamentos neste mês.</div>
            </Panel>
          )}
          {withBudget.length > 0 && (
            <Panel title="Com orçamento">
              <ul class="budget-grid">
                {withBudget.map((l) => (
                  <Line key={`${month}|${l.scope}|${l.name}|${l.budget}|${l.source}|${l.recurring}`} line={l} month={month} hidden={hidden} onChanged={reload} onError={setMessage} />
                ))}
              </ul>
            </Panel>
          )}
          {withoutBudget.length > 0 && (
            <Panel title="Gastos sem orçamento">
              <ul class="budget-grid">
                {withoutBudget.map((l) => (
                  <Line key={`${month}|${l.scope}|${l.name}|${l.budget}|${l.source}|${l.recurring}`} line={l} month={month} hidden={hidden} onChanged={reload} onError={setMessage} />
                ))}
              </ul>
            </Panel>
          )}
          <Panel title="Novo orçamento" actions={<Info label="Regra do orçamento" tip="Um grupo e uma categoria dentro dele não podem ter orçamento ao mesmo tempo." />}>
            <NewBudget month={month} onSaved={reload} onError={setMessage} />
          </Panel>
        </>
      ) : null}
    </div>
  );
}
