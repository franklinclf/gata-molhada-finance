import { useEffect, useState } from 'preact/hooks';
import type { AllocationView, PositionRow } from '../api.ts';
import { api } from '../api.ts';
import { PHONE_QUERY } from '../breakpoint.ts';
import { askConfirm } from '../confirm.ts';
import { Badge, Button, Chip } from '../ds.tsx';
import { brl, count, percent, plural, positionPercent, signedBrl } from '../format.ts';
import { offerUndo } from '../undo.ts';
import { useLoad } from '../hooks.ts';
import { CostForm, EyeIcon, EyeOffIcon, fullDay, IconButton, PencilIcon, tone, useInvestmentActions, useInvestments } from '../invest-parts.tsx';
import { AlertIcon, ArrowDownIcon, ArrowUpIcon, BanIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ColumnsIcon, PauseIcon, PlusIcon, SellIcon, TrashIcon } from '../icons.tsx';
import { invalidateData } from '../invalidate.ts';
import { ManualSaleForm } from './manual-sale.tsx';
import { ManualInvestmentForm } from './manual-investment.tsx';
import { Mark } from '../marks.tsx';
import { Select } from '../Select.tsx';
import { ScrollX } from '../ui.tsx';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';
import { averagePrice, COLUMNS, columnsOf, DEFAULT_COLUMNS, GROUPINGS, groupPositions, planFacts, returnOf, sortPositions, unitPrice, type ColumnKey, type Grouping, type PlanFacts } from './positions-table-logic.ts';

const LABEL = Object.fromEntries(COLUMNS) as Record<ColumnKey, string>;
const TIP: Partial<Record<ColumnKey, string>> = {
  mv: 'Quanto o preço de uma unidade mudou entre as duas últimas leituras da fonte com datas diferentes.',
  ret: 'Resultado sobre o que foi aplicado.',
  pct: 'Parte do total investido.',
  ideal: 'Parte do total que a carteira recomendada dá a esta posição (peso do ativo vezes a meta da classe). Só para ativos com peso na lista do consultor.',
  buy: 'O que a página Alocação diz: continuar aportando, parar, fora da lista da classe ou não recomendado.',
  inc: 'Dividendos, JCP e rendimentos que o papel pagou desde que o app tem registros.',
  pvp: 'Preço sobre o valor patrimonial de uma unidade.',
  dy: 'O que pagou em 12 meses sobre o preço, segundo o mercado.',
  pl: 'Preço sobre o lucro por ação em 12 meses.',
  vac: 'Parte da área do fundo sem inquilino.',
};

/** True on a phone-sized screen, where the table shows fewer columns and the group headers only their key figures. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const onChange = () => setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

/** A signed percentage, in a green pill up and a red one down. */
function Move({ value, tip }: { value: number | null; tip?: string }) {
  if (value === null) return <span class="muted">—</span>;
  const cls = value > 0.00005 ? 'good' : value < -0.00005 ? 'bad' : 'flat';
  return (
    <span class={`pmove ${cls}`} data-tip={tip}>
      {positionPercent(value)}
    </span>
  );
}

function BuyMark({ facts }: { facts: PlanFacts | undefined }) {
  const buy = facts?.buy ?? null;
  if (buy === null) return <span class="muted">—</span>;
  if (buy === 'continue') return <Mark tone="good" label="Continuar aportando"><ArrowUpIcon /></Mark>;
  if (buy === 'stop') return <Mark tone="warn" label="Parar de aportar"><PauseIcon /></Mark>;
  if (buy === 'avoid') return <Mark tone="bad" label="Não recomendado"><BanIcon /></Mark>;
  return <Mark tone="warn" label="Fora da lista da classe"><AlertIcon /></Mark>;
}

function cell(key: ColumnKey, p: PositionRow, total: number, facts: PlanFacts | undefined, hidden: boolean) {
  const dash = <span class="muted">—</span>;
  switch (key) {
    case 'q': return p.quantity === null ? dash : p.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
    case 'avg': {
      const v = averagePrice(p);
      return v === null ? dash : <>{brl(v, hidden)}{p.costFrom === 'estimate' && <small class="muted" data-tip="Custo estimado pelo histórico de compras e vendas"> est.</small>}</>;
    }
    case 'px': {
      const v = unitPrice(p);
      const tip = [p.quotedAt ? `Cotação lida em ${fullDay(p.quotedAt.slice(0, 10))}` : '', p.officialAt ? `Preço de resgate do Tesouro em ${fullDay(p.officialAt)}` : '', p.range52 ? `52 semanas: de ${brl(p.range52.low, hidden)} a ${brl(p.range52.high, hidden)}` : ''].filter(Boolean).join('\n');
      return v === null ? dash : tip ? <span data-tip={tip}>{brl(v, hidden)}</span> : brl(v, hidden);
    }
    case 'mv': return <Move value={p.priceChange} tip={p.dayChange ? 'Desde o fechamento anterior' : p.priceChangeSince ? `Desde ${fullDay(p.priceChangeSince)}` : undefined} />;
    case 'ret': return p.liquid ? dash : <Move value={returnOf(p)} />;
    case 'res': return p.liquid || p.result === null ? dash : <span class={tone(p.result)}>{signedBrl(p.result, hidden)}</span>;
    case 'cost': return p.liquid || p.cost === null ? dash : brl(p.cost, hidden);
    case 'val': return <strong>{brl(p.value, hidden)}</strong>;
    case 'inc': return p.income > 0 ? <span data-tip={p.income12m > 0 ? `${brl(p.income12m, hidden)} nos últimos 12 meses` : undefined}>{brl(p.income, hidden)}</span> : dash;
    case 'pct': return percent(total > 0 ? p.value / total : 0);
    case 'ideal': return facts?.ideal != null && total > 0 ? percent(facts.ideal / total) : dash;
    case 'buy': return <BuyMark facts={facts} />;
    case 'pvp':
    case 'pl':
    case 'dy':
    case 'vac': {
      const read = p.indicators;
      const v = key === 'vac' ? read?.vacancy : read?.[key];
      if (!read || v === undefined) return dash;
      const text = key === 'dy' || key === 'vac' ? percent(v) : v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return <span data-tip={`${read.from}, lido em ${fullDay(read.at.slice(0, 10))}`}>{text}</span>;
    }
    case 'idx': return p.indexer;
    case 'due': return p.dueDay ? fullDay(p.dueDay) : dash;
  }
}

/** Every position in a table, split by kind (or class, institution, what it follows), with the columns the owner picks and an order by any of them. */
export function InvPositionsWidget({ now, hidden, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useInvestments();
  const actions = useInvestmentActions();
  const [showHidden, setShowHidden] = useState(false);
  const [picking, setPicking] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [selling, setSelling] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const manualAction = async (work: () => Promise<unknown>) => {
    setManualError(null);
    try {
      await work();
      invalidateData();
    } catch (e) {
      setManualError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  const hide = async (p: PositionRow) => {
    if (!(await actions.setHidden([p.id], true))) return;
    offerUndo({
      message: `“${p.name}” saiu da carteira.`,
      undo: async () => {
        await api.setInvestmentHidden(p.id, false);
        invalidateData();
      },
    });
  };
  const narrow = useNarrow();
  const columns = columnsOf(config.cols, narrow);
  const group: Grouping = GROUPINGS.some(([k]) => k === config.group) ? (config.group as Grouping) : 'kind';
  const sortKey = config.sort && (config.sort === 'name' || COLUMNS.some(([k]) => k === config.sort)) ? config.sort : 'val';
  const dir: 'asc' | 'desc' = config.dir === 'asc' ? 'asc' : 'desc';
  const needsPlan = group === 'class' || columns.includes('ideal') || columns.includes('buy');
  const plan = useLoad<AllocationView | null>(() => (needsPlan ? api.allocation() : Promise.resolve(null)), [needsPlan]);
  const facts = planFacts(plan.data);
  const save = (patch: Record<string, string>) => setConfig({ ...config, ...patch });
  const sortBy = (key: string) => save({ sort: key, dir: sortKey === key && dir === 'desc' ? 'asc' : 'desc' });
  const toggleColumn = (key: ColumnKey) => {
    const next = columns.includes(key) ? columns.filter((c) => c !== key) : [...columns, key];
    save({ cols: COLUMNS.map(([k]) => k).filter((k) => next.includes(k)).join(',') });
  };
  const total = data?.total ?? 0;
  const groups = data ? groupPositions(data.positions, group, facts) : [];
  const hiddenList = data?.hiddenPositions ?? [];
  const span = columns.length + 2;
  const head = (key: string, label: string, tip?: string) => (
    <th key={key} class={key === 'name' ? 'pname' : ''} aria-sort={sortKey === key ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button class="psort" onClick={() => sortBy(key)} data-tip={tip}>
        {label}
        {sortKey === key && (dir === 'asc' ? <ArrowUpIcon /> : <ArrowDownIcon />)}
      </button>
    </th>
  );
  // The column names: once at the top without groups, and at the start of every open group, so they stay in sight.
  const headRow = (
    <tr class="phead">
      {head('name', 'Ativo')}
      {columns.map((key) => head(key, LABEL[key], TIP[key]))}
      <th class="popts" aria-label="Opções" />
    </tr>
  );
  return (
    <Widget
      title="Posições"
      now={now}
      loading={loading && !data}
      error={error ?? actions.error ?? manualError}
      actions={
        <span class="icon-row">
          <button type="button" class={adding ? 'icon-btn sm on' : 'icon-btn sm'} aria-label="Lançar aporte" aria-pressed={adding} onClick={() => setAdding(!adding)} data-tip="Lançar um aporte que as fontes ainda não mostram"><PlusIcon /></button>
          <Select ariaLabel="Agrupar por" value={group} options={GROUPINGS.map(([value, label]) => ({ value, label: `Agrupar por ${label.toLowerCase()}`, short: label }))} onChange={(next) => save({ group: next })} />
          <button type="button" class={picking ? 'icon-btn sm on' : 'icon-btn sm'} aria-label="Colunas" aria-pressed={picking} onClick={() => setPicking(!picking)} data-tip="Escolher as colunas"><ColumnsIcon /></button>
        </span>
      }
    >
      {data && (
        <>
          {adding && <ManualInvestmentForm institutions={[...new Set(data.positions.filter((p) => p.manualSince === null && !p.liquid).map((p) => p.institution))].sort()} today={new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)} onDone={() => setAdding(false)} />}
          {picking && (
            <div class="chips pcols" role="group" aria-label="Colunas visíveis">
              {COLUMNS.map(([key, label]) => (
                <Chip key={key} on={columns.includes(key)} onClick={() => toggleColumn(key)}>{label}</Chip>
              ))}
              {columns.join(',') !== DEFAULT_COLUMNS.join(',') && <Button variant="link" onClick={() => save({ cols: '' })}>Padrão</Button>}
            </div>
          )}
          <ScrollX stickyFirst minWidth={narrow ? 0 : 560}>
            <table class="ptable">
              {group === 'none' && <thead>{headRow}</thead>}
              {groups.map((g) => {
                const open = !closed.has(g.key);
                const ret = g.cost > 0 ? g.result / g.cost : null;
                // On a phone the header keeps the name, the total and the return; the rest is in its tip.
                const summary = [`${count(g.positions.length)} ${plural(g.positions.length, 'ativo', 'ativos')}`, g.income > 0 ? `Proventos ${brl(g.income, hidden)}` : null, `${percent(total > 0 ? g.value / total : 0)} da carteira${g.ideal !== null && total > 0 ? ` (ideal ${percent(g.ideal / total)})` : ''}`].filter(Boolean).join('\n');
                return (
                  <tbody key={g.key}>
                    {group !== 'none' && (
                      <tr class="pgroup">
                        <th colSpan={span}>
                          <button class="pgroup-btn" aria-expanded={open} onClick={() => { const next = new Set(closed); if (open) next.add(g.key); else next.delete(g.key); setClosed(next); }}>
                            <span class="c-chevron" aria-hidden="true">{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</span>
                            <strong class="clip">{g.label}</strong>
                            <span class="pgroup-facts" data-tip={narrow ? summary : undefined}>
                              {!narrow && <span><span class="muted">Ativos</span> {count(g.positions.length)}</span>}
                              <span><span class="muted">Total</span> <strong>{brl(g.value, hidden)}</strong></span>
                              {ret !== null && <span><span class="muted">Rentabilidade</span> <Move value={ret} /></span>}
                              {!narrow && g.income > 0 && <span><span class="muted">Proventos</span> {brl(g.income, hidden)}</span>}
                              {!narrow && <span><span class="muted">% carteira</span> {percent(total > 0 ? g.value / total : 0)}{g.ideal !== null && total > 0 && <span class="muted"> / {percent(g.ideal / total)}</span>}</span>}
                            </span>
                          </button>
                        </th>
                      </tr>
                    )}
                    {open && group !== 'none' && headRow}
                    {open && sortPositions(g.positions, sortKey, dir, facts).flatMap((p) => {
                      const f = facts.get(p.id);
                      const rows = [
                        <tr key={p.id} class={p.stale ? 'stale' : ''}>
                          <td class="pname">
                            <div class="pname-box">
                              <span class="pname-main clip" data-tip={p.name}>{p.code ?? p.name}</span>
                              <span class="muted fine clip">{p.code ? `${p.name} · ${p.institution}` : p.institution}</span>
                              {p.manualSince !== null && <Badge tone="info" tip={`Lançado à mão, de ${fullDay(p.manualSince)}. Sai sozinho quando a fonte mostrar a posição.`}>aguardando liquidação</Badge>}
                              {p.stale && <Badge tone="warn" tip={`Dados de ${fullDay(p.referenceDay!)}`}>desatualizada</Badge>}
                              {p.costStale && <Badge tone="warn" tip="A quantidade mudou depois do custo informado">custo antigo</Badge>}
                            </div>
                          </td>
                          {columns.map((key) => <td key={key} class={key === 'idx' || key === 'buy' ? 'ptext' : 'num'}>{cell(key, p, total, f, hidden)}</td>)}
                          <td class="popts">
                            {p.manualSince !== null && (
                              <>
                                <IconButton label="Já está na fonte: parar de contar este aporte" onClick={() => void askConfirm({ message: `O aporte lançado de “${p.name}” deixa de contar na carteira, e não dá para desfazer.`, action: 'Remover', danger: true }).then((ok) => (ok ? manualAction(() => api.settleManualInvestment(p.id.slice('manual:'.length))) : undefined))}><CheckIcon /></IconButton>
                                <IconButton label="Excluir este aporte" onClick={() => void askConfirm({ message: `Excluir o aporte lançado de “${p.name}”? Não dá para desfazer.`, action: 'Excluir', danger: true }).then((ok) => (ok ? manualAction(() => api.removeManualInvestment(p.id.slice('manual:'.length))) : undefined))}><TrashIcon /></IconButton>
                              </>
                            )}
                            {p.manualSince === null && !p.liquid && (p.costFrom !== 'source' ? (
                              <IconButton label={p.costFrom === 'owner' || p.costFrom === 'estimate' ? 'Corrigir custo' : 'Informar custo'} disabled={actions.busy} onClick={() => setEditing(editing === p.id ? null : p.id)}>
                                <PencilIcon />
                              </IconButton>
                            ) : (
                              <span class="popts-gap" aria-hidden="true" />
                            ))}
                            {p.manualSince === null && !p.liquid && (
                              <IconButton label="Lançar venda" onClick={() => setSelling(selling === p.id ? null : p.id)}>
                                <SellIcon />
                              </IconButton>
                            )}
                            {p.manualSince === null && !p.liquid && (
                              <IconButton label="Ocultar da carteira" disabled={actions.busy} onClick={() => void hide(p)}>
                                <EyeOffIcon />
                              </IconButton>
                            )}
                          </td>
                        </tr>,
                      ];
                      if (selling === p.id) {
                        rows.push(
                          <tr key={`${p.id}-sale`} class="pedit">
                            <td colSpan={span}><ManualSaleForm position={p} today={new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)} onDone={() => setSelling(null)} /></td>
                          </tr>,
                        );
                      }
                      if (editing === p.id) {
                        rows.push(
                          <tr key={`${p.id}-cost`} class="pedit">
                            <td colSpan={span}><CostForm p={p} busy={actions.busy} onCost={actions.saveCost} onDone={() => setEditing(null)} /></td>
                          </tr>,
                        );
                      }
                      return rows;
                    })}
                  </tbody>
                );
              })}
            </table>
          </ScrollX>
          {data.positions.length === 0 && <div class="muted">Nenhuma posição.</div>}
          {data.pendingSales.length > 0 && (
            <div class="pos-sales">
              <div class="muted fine">Vendas lançadas, aguardando liquidação</div>
              <ul class="rows">
                {data.pendingSales.map((sale) => (
                  <li key={sale.id}>
                    <span class="grow clip" data-tip={sale.name}>
                      <strong>{sale.code ?? sale.name}</strong>
                      <span class="muted"> {fullDay(sale.day)}{sale.quantity !== null ? ` · ${sale.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} un.` : ''}</span>
                    </span>
                    <strong>{brl(sale.amount, hidden)}</strong>
                    <IconButton label="Já está na fonte: parar de descontar esta venda" onClick={() => void askConfirm({ message: `A venda lançada de “${sale.name}” deixa de ser descontada da carteira, e não dá para desfazer.`, action: 'Remover', danger: true }).then((ok) => (ok ? manualAction(() => api.settleManualInvestment(sale.id)) : undefined))}><CheckIcon /></IconButton>
                    <IconButton label="Excluir esta venda" onClick={() => void askConfirm({ message: `Excluir a venda lançada de “${sale.name}”? A posição volta a contar inteira.`, action: 'Excluir', danger: true }).then((ok) => (ok ? manualAction(() => api.removeManualInvestment(sale.id)) : undefined))}><TrashIcon /></IconButton>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {hiddenList.length > 0 && (
            <div class="pos-filters">
              <Chip on={showHidden} onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? 'Esconder' : 'Mostrar'} posições ocultas ({hiddenList.length})
              </Chip>
              {showHidden &&
                hiddenList.map((p) => (
                  <Badge key={p.id}>
                    {p.name} {brl(p.value, hidden)}
                    <IconButton label="Voltar para a carteira" disabled={actions.busy} onClick={() => void actions.setHidden([p.id], false)}>
                      <EyeIcon />
                    </IconButton>
                  </Badge>
                ))}
            </div>
          )}
        </>
      )}
    </Widget>
  );
}
