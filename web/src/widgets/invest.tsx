import { useState } from 'preact/hooks';
import type { InvestmentsView, PositionRow, ProceedKind } from '../api.ts';
import { Bars, CompareChart, DivergingBars, HBars, LineChart, PALETTE, Ring } from '../charts.tsx';
import type { CompareSeries, RankRow } from '../charts.tsx';
import { api } from '../api.ts';
import { brl, brlShort, monthName, percent } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { chartHeight, CostForm, EyeIcon, EyeOffIcon, fullDay, Goal, IconButton, PencilIcon, resultPercent, signed, tone, useInvestmentActions, useInvestments } from '../invest-parts.tsx';
import { Select } from '../Select.tsx';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

/** What every investment widget needs: the shared view and the frame props. */
function useView() {
  const { data, error, loading } = useInvestments();
  return { data, error, loading };
}

const Seg = ({ value, options, onChange, label }: { value: string; options: Array<[string, string]>; onChange: (next: string) => void; label: string }) => (
  <span class="seg" role="group" aria-label={label}>
    {options.map(([key, text]) => (
      <button key={key} class={key === value ? 'tab on' : 'tab'} aria-pressed={key === value} onClick={() => onChange(key)}>
        {text}
      </button>
    ))}
  </span>
);

const share = (value: number, total: number): string => percent(total > 0 ? value / total : 0);

const pct = (value: number): string => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1).replace('.', ',')}%`;

/** Days of prices needed before the return is drawn from them (it needs a few changes to show a line). */
const QUOTA_MIN_DAYS = 5;

/** The portfolio: its value, what was put in, the result, and a chart that compares the value with what was put in, or the return with the CDI and the indexes. */
export function InvTotalWidget({ now, hidden, config, setConfig, pixels }: WidgetProps) {
  const { data, error, loading } = useView();
  const view = config.view === 'return' ? 'return' : 'value';
  const yieldYear = data?.months.reduce((s, m) => s + m.yield, 0) ?? 0;
  const today = now.toISOString().slice(0, 10);
  // With enough days of prices, the portfolio line is the change in the price of what is held, compared with the indexes from the same first day.
  const byPrice = data !== null && data.quotaReturn.length >= QUOTA_MIN_DAYS;
  const first = data ? (byPrice ? data.quotaReturn[0]!.day : (([data.invested[0]?.day, data.history[0]?.day].filter(Boolean) as string[]).sort()[0] ?? null)) : null;
  const bench = useLoad(() => (first ? api.investmentBenchmarks(first) : Promise.resolve(null)), [first, view], 3_600_000, `benchmarks-${first}`);
  const height = chartHeight(pixels, 250, 90, 260, 140);
  let chart: preact.ComponentChildren = null;
  // A portfolio that is a few days old has no line worth drawing on a time scale: the days since the first application are few, so the chart shows the totals side by side.
  const spanDays = first ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000) : 0;
  const short = spanDays < 30 || (data?.history.length ?? 0) < 3;
  const since = first ? `${first.slice(8, 10)}/${first.slice(5, 7)}` : '';
  if (data && view === 'value' && short && data.withCost.positions > 0) {
    const rows: RankRow[] = [
      { key: 'invested', label: 'Aplicado', value: data.withCost.cost, display: brl(data.withCost.cost, hidden), color: PALETTE[2]! },
      { key: 'gross', label: 'Bruto', value: data.withCost.value, display: brl(data.withCost.value, hidden), color: 'var(--accent)' },
    ];
    chart = (
      <div class="short-chart">
        <HBars rows={rows} />
        <div class="muted">
          {spanDays < 30 ? (spanDays <= 0 ? 'Carteira de hoje' : `Carteira com ${spanDays} ${spanDays === 1 ? 'dia' : 'dias'}, desde ${since}`) + ': o gráfico de linha aparece com mais de 30 dias de histórico.' : 'Poucos registros do valor da carteira ao longo do tempo: o gráfico de linha aparece quando houver mais.'}
        </div>
      </div>
    );
  } else if (data && view === 'value') {
    const series: CompareSeries[] = [];
    if (data.invested.length > 0) series.push({ key: 'invested', label: 'Valor aplicado', color: PALETTE[2]!, step: true, points: data.invested.map((i) => ({ day: i.day, value: i.total })) });
    const gross = data.history.length > 0 ? data.history.map((h) => ({ day: h.day, value: h.total })) : [{ day: today, value: data.total - data.liquid }];
    series.push({ key: 'gross', label: 'Valor bruto', color: 'var(--accent)', points: gross.at(-1)?.day === today ? gross : [...gross, { day: today, value: data.total - data.liquid }] });
    chart = <CompareChart series={series} height={height} format={(v) => brlShort(Math.round(v), hidden)} />;
  }
  if (data && view === 'return' && short && !byPrice && data.withCost.cost > 0 && bench.data) {
    const mine = (data.withCost.result / data.withCost.cost) * 100;
    const rows: RankRow[] = [
      { key: 'portfolio', label: 'Carteira', value: mine, display: pct(mine), color: 'var(--accent)' },
      ...bench.data.series.map((b, i) => {
        const last = b.points.at(-1);
        const value = last ? last.index - 100 : 0;
        return { key: b.key, label: b.label, value, display: pct(value), color: PALETTE[(i + 1) % PALETTE.length]! };
      }),
    ];
    chart = (
      <div class="short-chart">
        <DivergingBars rows={rows} />
        <div class="muted">{spanDays <= 0 ? 'Rentabilidade de hoje' : `Rentabilidade desde ${since} (${spanDays} ${spanDays === 1 ? 'dia' : 'dias'})`}: a comparação em linha aparece com mais histórico.</div>
      </div>
    );
  } else if (data && view === 'return') {
    const lines: CompareSeries[] = (bench.data?.series ?? []).map((b, i) => ({ key: b.key, label: b.label, color: PALETTE[(i + 1) % PALETTE.length]!, points: b.points.map((p) => ({ day: p.day, value: p.index - 100 })) }));
    const mine = data.withCost.cost > 0 ? (data.withCost.result / data.withCost.cost) * 100 : null;
    if (byPrice) lines.push({ key: 'portfolio', label: 'Carteira (variação das cotas)', color: 'var(--accent)', points: data.quotaReturn.map((p) => ({ day: p.day, value: p.index - 100 })) });
    else if (mine !== null) lines.push({ key: 'portfolio', label: 'Carteira', color: 'var(--accent)', points: first && first < today ? [{ day: first, value: 0 }, { day: today, value: mine }] : [{ day: today, value: mine }] });
    chart = lines.length > 0 ? <CompareChart series={lines} height={height} format={(v) => pct(v)} /> : <div class="muted">{bench.loading ? 'Carregando índices…' : 'Os índices ainda não foram lidos. O app os busca ao iniciar e duas vezes por dia.'}</div>;
  }
  return (
    <Widget
      title="Carteira"
      now={now}
      loading={loading && !data}
      error={error}
      actions={<Seg value={view} onChange={(next) => setConfig({ view: next })} label="Gráfico" options={[['value', 'Valor'], ['return', 'Rentabilidade']]} />}
      head={
        data && (
          <>
            <div class="big">{brl(data.total, hidden)}</div>
            <div class="muted">
              {data.positions.length} {data.positions.length === 1 ? 'posição' : 'posições'}
              {data.cash > 0 && <> · {brl(data.cash, hidden)} esperando aplicação</>}
            </div>
          </>
        )
      }
    >
      {data && (
        <>
          {chart}
          {view === 'return' && byPrice && (
            <div class="muted">
              A linha da carteira é a variação do preço do que você tem, desde {fullDay(first!)}: comprar ou vender não a move. Ela mostra <span class={tone(data.quotaReturn.at(-1)!.index - 100)}>{pct(data.quotaReturn.at(-1)!.index - 100)}</span> no período, e os índices contam do mesmo dia.
            </div>
          )}
          {view === 'return' && !byPrice && data.withCost.cost > 0 && (
            <div class="muted">
              Carteira: <span class={tone(data.withCost.result)}>{pct((data.withCost.result / data.withCost.cost) * 100)}</span> sobre o custo, nas posições com custo informado. Os índices contam desde {first ? fullDay(first) : 'o início'}. Com {QUOTA_MIN_DAYS} dias de preços lidos, a linha passa a mostrar a variação das cotas.
            </div>
          )}
          <div class="stat-grid">
            {data.withCost.positions > 0 && (
              <>
                <div>
                  <span class="muted">Valor aplicado</span>
                  <strong>{brl(data.withCost.cost, hidden)}</strong>
                </div>
                <div>
                  <span class="muted">Resultado</span>
                  <strong class={tone(data.withCost.result)}>
                    {signed(data.withCost.result, hidden)} {data.withCost.cost > 0 && <small>({resultPercent(data.withCost.result, data.withCost.cost)})</small>}
                  </strong>
                </div>
              </>
            )}
            {data.withCost.income > 0 && data.withCost.cost > 0 && (
              <div>
                <span class="muted" data-tip="Resultado mais o que as posições pagaram em dividendos, JCP e rendimentos, desde que o app tem registros">Resultado com proventos</span>
                <strong class={tone(data.withCost.result + data.withCost.income)}>
                  {signed(data.withCost.result + data.withCost.income, hidden)} <small>({resultPercent(data.withCost.result + data.withCost.income, data.withCost.cost)})</small>
                </strong>
              </div>
            )}
            <div>
              <span class="muted">Proventos em 12 meses</span>
              <strong>{brl(data.income.last12, hidden)}</strong>
            </div>
            {yieldYear - data.income.last12 > 0 && (
              <div>
                <span class="muted" data-tip="O que o banco pagou sobre o dinheiro parado na conta e no cofrinho">Juros do saldo em 12 meses</span>
                <strong>{brl(yieldYear - data.income.last12, hidden)}</strong>
              </div>
            )}
            {data.withoutCost > 0 && (
              <div>
                <span class="muted">Sem custo informado</span>
                <strong>{data.withoutCost}</strong>
              </div>
            )}
          </div>
        </>
      )}
    </Widget>
  );
}

/** What went in minus what came out, month by month, over the last year. */
export function InvNetWidget({ now, hidden, pixels }: WidgetProps) {
  const { data, error, loading } = useView();
  const net = (data?.months ?? []).reduce<number[]>((acc, m) => [...acc, (acc.at(-1) ?? 0) + m.applied - m.redeemed], []);
  const any = net.some((n) => n !== 0);
  return (
    <Widget title="Aporte líquido" now={now} loading={loading && !data} error={error} head={data && <div class="big">{brl(net.at(-1) ?? 0, hidden)}</div>}>
      {data && any ? (
        <>
          <LineChart points={net} days={data.months.map((m) => `${m.month}-01`)} hidden={hidden} label="Aporte líquido" axis scale="fit" height={chartHeight(pixels, 110, 70, 200, 110)} />
          <div class="muted">Aplicações menos resgates, somados mês a mês nos últimos 12 meses.</div>
        </>
      ) : (
        data && <div class="muted">Sem aplicações nem resgates nos últimos 12 meses.</div>
      )}
    </Widget>
  );
}

/** Stocks and funds come without cost from the broker: the owner types the average price, and the result of the position appears. */
export function InvCostsWidget({ now }: WidgetProps) {
  const { data, error, loading } = useView();
  const actions = useInvestmentActions();
  const [mode, setMode] = useState<'avg' | 'total'>('avg');
  const pending = (data?.positions ?? []).filter((p) => p.costFrom === null || p.costStale);
  return (
    <Widget
      title="Custos para informar"
      now={now}
      loading={loading && !data}
      error={error ?? actions.error}
      actions={<Seg value={mode} onChange={(m) => setMode(m as 'avg' | 'total')} label="Como informar o custo" options={[['avg', 'Preço médio'], ['total', 'Custo total']]} />}
    >
      {data && pending.length === 0 && <div class="muted">Todos os custos estão informados. Quando uma ação ou um fundo novo chegar sem custo, ele aparece aqui.</div>}
      {pending.length > 0 && (
        <ul class="rows cost-list">
          {pending.map((p) => (
            <li key={p.id} class="cost-row">
              <div class="grow">
                <div>{p.name}</div>
                <div class="muted position-meta">
                  {[p.institution, p.quantity !== null ? `${p.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} un.` : null, p.costStale ? 'quantidade mudou desde o último custo' : null].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div class="cost-form">
                <CostForm p={p} busy={actions.busy} onCost={actions.saveCost} onDone={() => undefined} cancellable={false} fixed={mode} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Widget>
  );
}

function groupRows(view: InvestmentsView, by: string): Array<{ key: string; label: string; value: number; positions: PositionRow[] }> {
  const groups = new Map<string, PositionRow[]>();
  for (const p of view.positions) {
    const key = by === 'institution' ? p.institution : by === 'indexer' ? p.indexer : p.kind;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups].map(([key, positions]) => ({ key, label: key, value: positions.reduce((s, p) => s + p.value, 0), positions })).sort((a, b) => b.value - a.value);
}

/** The list of what is inside a group the owner picked in a chart: name, value and result of each position. */
function GroupDetail({ title, value, total, positions, hidden }: { title: string; value: number; total: number; positions: PositionRow[]; hidden: boolean }) {
  return (
    <div class="chart-detail">
      <strong>
        {title}: {brl(value, hidden)} <span class="muted">({share(value, total)} · {positions.length} {positions.length === 1 ? 'posição' : 'posições'})</span>
      </strong>
      <ul>
        {positions.map((p) => (
          <li key={p.id}>
            <span class="clip">{p.name}</span>
            <span>
              {brl(p.value, hidden)}
              {!p.liquid && p.result !== null && p.cost !== null && p.cost > 0 && <span class={tone(p.result)}> {resultPercent(p.result, p.cost)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** How the portfolio is divided, by kind or by institution. Pick a slice to see what is in it. */
export function InvAllocWidget({ now, hidden, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const by = config.by === 'institution' ? 'institution' : 'kind';
  const rows = data ? groupRows(data, by) : [];
  const current = rows.find((r) => r.key === picked) ?? null;
  return (
    <Widget
      title="Alocação"
      to={{ page: 'allocation' }}
      now={now}
      loading={loading && !data}
      error={error}
      actions={<Seg value={by} onChange={(next) => { setPicked(null); setConfig({ by: next }); }} label="Dividir por" options={[['kind', 'Tipo'], ['institution', 'Instituição']]} />}
    >
      {data && rows.length > 0 && (
        <>
          <div class="alloc">
            <Ring
              size={150}
              selected={picked}
              onSelect={(key) => setPicked(picked === key ? null : key)}
              segments={rows.map((r, i) => ({ key: r.key, value: r.value, color: PALETTE[i % PALETTE.length]!, tip: `${r.label}\n${hidden ? '••••' : brl(r.value)} · ${share(r.value, data.total)}` }))}
            >
              {current ? (
                <>
                  <span class="muted clip">{current.label}</span>
                  <strong>{share(current.value, data.total)}</strong>
                </>
              ) : (
                <>
                  <span class="muted">Total</span>
                  <strong>{brlShort(data.total, hidden)}</strong>
                </>
              )}
            </Ring>
            <ul class="rows">
              {rows.map((r, i) => (
                <li key={r.key} class={picked === r.key ? 'on' : ''}>
                  <span class="dot" style={{ background: PALETTE[i % PALETTE.length] }} />
                  <button class="legend-btn grow clip" onClick={() => setPicked(picked === r.key ? null : r.key)}>{r.label}</button>
                  <span class="muted">{share(r.value, data.total)}</span>
                  <strong>{brl(r.value, hidden)}</strong>
                </li>
              ))}
            </ul>
          </div>
          <GroupDetail title={current ? current.label : 'Todas as posições'} value={current ? current.value : data.total} total={data.total} positions={current ? current.positions : data.positions} hidden={hidden} />
        </>
      )}
    </Widget>
  );
}

/** What weighs most: by what it follows, by institution or by position. Pick a row to see what is in it. */
export function InvConcentrationWidget({ now, hidden, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const by = config.by === 'institution' || config.by === 'position' ? config.by : 'indexer';
  const groups = data ? (by === 'position' ? data.positions.map((p) => ({ key: p.id, label: p.name, value: p.value, positions: [p] })) : groupRows(data, by)) : [];
  const rows: RankRow[] = groups.slice(0, 10).map((g, i) => ({ key: g.key, label: g.label, value: g.value, color: PALETTE[i % PALETTE.length], display: `${share(g.value, data?.total ?? 0)} · ${brlShort(g.value, hidden)}`, tip: `${g.label}\n${hidden ? '••••' : brl(g.value)}` }));
  const current = groups.find((g) => g.key === picked) ?? null;
  return (
    <Widget
      title="Concentração"
      now={now}
      loading={loading && !data}
      error={error}
      actions={<Select ariaLabel="Concentração por" value={by} options={[{ value: 'indexer', label: 'Por indexador' }, { value: 'institution', label: 'Por instituição' }, { value: 'position', label: 'Por posição' }]} onChange={(next) => { setPicked(null); setConfig({ by: next }); }} />}
    >
      {data && rows.length > 0 && (
        <>
          <HBars rows={rows} selected={picked} onSelect={setPicked} />
          {current && <GroupDetail title={current.label} value={current.value} total={data.total} positions={current.positions} hidden={hidden} />}
        </>
      )}
    </Widget>
  );
}

/** Money put in, taken out and received as yield, month by month; pick a month for its figures. The monthly goal sits below. */
export function InvMonthsWidget({ now, hidden, pixels }: WidgetProps) {
  const { data, error, loading } = useView();
  const actions = useInvestmentActions();
  const [picked, setPicked] = useState<string | null>(null);
  const current = data?.months.at(-1);
  const month = data?.months.find((m) => m.month === picked) ?? current;
  const any = (data?.months ?? []).some((m) => m.applied > 0 || m.redeemed > 0 || m.yield > 0);
  return (
    <Widget
      title="Aplicações por mês"
      now={now}
      loading={loading && !data}
      error={error ?? actions.error}
      head={
        current && (
          <>
            <div class="big">{brl(current.applied, hidden)}</div>
            <div class="muted">aplicados em {monthName(current.month)}</div>
          </>
        )
      }
    >
      {data && (
        <>
          {any ? (
            <>
              <Bars
                hidden={hidden}
                height={chartHeight(pixels, 300, 70, 200, 100)}
                selected={picked}
                onSelect={(key) => { const m = key.split(':')[0]!; setPicked(picked === m ? null : m); }}
                data={data.months.flatMap((m) => {
                  const label = monthName(m.month).slice(0, 3);
                  const tip = `${monthName(m.month)}\naplicado ${hidden ? '••••' : brl(m.applied)}\nresgatado ${hidden ? '••••' : brl(m.redeemed)}\nrendimento ${hidden ? '••••' : brl(m.yield)}`;
                  return [
                    { key: `${m.month}:a`, group: m.month, label, value: m.applied, color: 'var(--accent)', tip },
                    { key: `${m.month}:r`, group: m.month, label: '', value: m.redeemed, color: PALETTE[2], tip },
                    { key: `${m.month}:y`, group: m.month, label: '', value: m.yield, color: 'var(--good)', tip },
                  ];
                })}
              />
              <div class="muted chart-legend">
                <span class="dot" style={{ background: 'var(--accent)' }} />aplicado<span class="dot" style={{ background: PALETTE[2] }} /> resgatado<span class="dot" style={{ background: 'var(--good)' }} /> rendimento
              </div>
              {month && (
                <div class="stat-grid">
                  <div>
                    <span class="muted">Aplicado em {monthName(month.month)}</span>
                    <strong>{brl(month.applied, hidden)}</strong>
                  </div>
                  <div>
                    <span class="muted">Resgatado</span>
                    <strong>{brl(month.redeemed, hidden)}</strong>
                  </div>
                  <div>
                    <span class="muted">Rendimento</span>
                    <strong>{brl(month.yield, hidden)}</strong>
                  </div>
                  <div>
                    <span class="muted">Líquido</span>
                    <strong class={tone(month.applied - month.redeemed)}>{signed(month.applied - month.redeemed, hidden)}</strong>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div class="muted">Nenhuma aplicação, resgate ou rendimento nos últimos 12 meses.</div>
          )}
          <Goal view={data} hidden={hidden} onGoal={actions.saveGoal} busy={actions.busy} />
        </>
      )}
    </Widget>
  );
}

const SORTS: Array<[string, string]> = [['value', 'Maior valor'], ['result', 'Resultado'], ['due', 'Vencimento'], ['name', 'Nome']];

/** One position as a small card: what it is worth, what was put in, the result, the average price and the quantity. */
function PositionCard({ p, hidden, busy, onHide, onCost }: { p: PositionRow; hidden: boolean; busy: boolean; onHide: (id: string, hide: boolean) => void; onCost: (id: string, cost: number | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const average = p.cost !== null && p.quantity !== null && p.quantity > 0 ? Math.round(p.cost / p.quantity) : null;
  const quote = p.quantity !== null && p.quantity > 0 ? Math.round(p.value / p.quantity) : null;
  return (
    <article class={`pos-card${p.stale ? ' stale' : ''}`}>
      <div class="pos-head">
        <div class="grow">
          <strong>{p.name}</strong>
          <span class="muted position-meta">{[p.kind, p.institution].join(' · ')}</span>
        </div>
        {p.stale && <span class="badge warn" data-tip={`Dados de ${fullDay(p.referenceDay!)}`}>desatualizada</span>}
        <div class="pos-actions">
          {!p.liquid && p.costFrom !== 'source' && (
            <IconButton label={p.costFrom === 'owner' || p.costFrom === 'estimate' ? 'Corrigir custo' : 'Informar custo'} disabled={busy} onClick={() => setEditing(!editing)}>
              <PencilIcon />
            </IconButton>
          )}
          {!p.liquid && (
            <IconButton label="Ocultar da carteira" disabled={busy} onClick={() => onHide(p.id, true)}>
              <EyeOffIcon />
            </IconButton>
          )}
        </div>
      </div>
      <div class="pos-stats">
        <div>
          <span class="muted">Valor bruto</span>
          <span>{brl(p.value, hidden)}</span>
        </div>
        {p.liquid ? (
          <div>
            <span class="muted">Liquidez</span>
            <span>Resgate imediato</span>
          </div>
        ) : (
          <>
        <div>
          <span class="muted">Aplicado</span>
          <span>{p.cost !== null ? brl(p.cost, hidden) : '—'}{p.costFrom === 'estimate' && <small class="muted" data-tip="Estimado pelo histórico: o último custo exato que uma fonte deu, mais as compras e vendas vistas desde então, a preço de fechamento ajustado ao que a corretora liquidou na conta. Informe o custo para fixar o seu."> estimado</small>}</span>
        </div>
        <div>
          <span class="muted">Resultado</span>
          <span class={p.result !== null ? tone(p.result) : ''}>
            {p.result !== null && p.cost !== null && p.cost > 0 ? (
              <>
                {signed(p.result, hidden)}
                <small> {resultPercent(p.result, p.cost)}</small>
              </>
            ) : (
              '—'
            )}
          </span>
        </div>
        <div>
          <span class="muted">Preço médio</span>
          <span>{average !== null ? brl(average, hidden) : '—'}</span>
        </div>
          </>
        )}
        {p.income > 0 && (
          <div>
            <span class="muted" data-tip="Dividendos, JCP e rendimentos que este papel pagou, desde que o app tem registros">Proventos</span>
            <span>{brl(p.income, hidden)}{p.income12m > 0 && p.income12m !== p.income && <small class="muted"> {brl(p.income12m, hidden)} em 12 meses</small>}</span>
          </div>
        )}
        {quote !== null && (
          <div>
            <span class="muted">Cotação</span>
            <span>{brl(quote, hidden)}</span>
          </div>
        )}
        {p.quantity !== null && (
          <div>
            <span class="muted">Quantidade</span>
            <span>{p.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</span>
          </div>
        )}
        {p.indexer !== p.kind && (
          <div>
            <span class="muted">Indexador</span>
            <span>{p.indexer}</span>
          </div>
        )}
        {p.dueDay && (
          <div>
            <span class="muted">Vencimento</span>
            <span>{fullDay(p.dueDay)}</span>
          </div>
        )}
        {p.purchaseDay && !p.dueDay && (
          <div>
            <span class="muted">Compra</span>
            <span>{fullDay(p.purchaseDay)}</span>
          </div>
        )}
      </div>
      {p.costStale && !editing && <div class="muted warn-text">A quantidade mudou depois do custo informado.</div>}
      {editing && <CostForm p={p} busy={busy} onCost={onCost} onDone={() => setEditing(false)} />}
    </article>
  );
}

/** Every position as a card, with a filter by kind, an order and the hidden ones kept apart. */
export function InvPositionsWidget({ now, hidden, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useView();
  const actions = useInvestmentActions();
  const [showHidden, setShowHidden] = useState(false);
  const kind = config.kind ?? '';
  const sort = config.sort ?? 'value';
  const kinds = [...new Set((data?.positions ?? []).map((p) => p.kind))];
  const order = (a: PositionRow, b: PositionRow): number => {
    if (sort === 'name') return a.name.localeCompare(b.name, 'pt-BR');
    if (sort === 'due') return (a.dueDay ?? '9999').localeCompare(b.dueDay ?? '9999') || b.value - a.value;
    if (sort === 'result') return (b.result !== null && b.cost ? b.result / b.cost : -Infinity) - (a.result !== null && a.cost ? a.result / a.cost : -Infinity);
    return b.value - a.value;
  };
  const list = (data?.positions ?? []).filter((p) => kind === '' || p.kind === kind).sort(order);
  const hiddenList = data?.hiddenPositions ?? [];
  return (
    <Widget
      title="Posições"
      now={now}
      loading={loading && !data}
      error={error ?? actions.error}
      head={
        data && (
          <div class="pos-filters">
            <span class="seg" role="group" aria-label="Filtrar por tipo">
              <button class={kind === '' ? 'tab on' : 'tab'} aria-pressed={kind === ''} onClick={() => setConfig({ kind: '' })}>Todas ({data.positions.length})</button>
              {kinds.map((k) => (
                <button key={k} class={kind === k ? 'tab on' : 'tab'} aria-pressed={kind === k} onClick={() => setConfig({ kind: k })}>{k}</button>
              ))}
            </span>
            <Select ariaLabel="Ordenar por" value={sort} options={SORTS.map(([value, label]) => ({ value, label }))} onChange={(next) => setConfig({ sort: next })} />
          </div>
        )
      }
    >
      {data && (
        <>
          <div class="pos-grid">
            {list.map((p) => (
              <PositionCard key={p.id} p={p} hidden={hidden} busy={actions.busy} onHide={(id, hide) => void actions.setHidden([id], hide)} onCost={actions.saveCost} />
            ))}
          </div>
          {list.length === 0 && <div class="muted">Nenhuma posição neste filtro.</div>}
          {hiddenList.length > 0 && (
            <div class="pos-filters">
              <button class="icon small" aria-pressed={showHidden} onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? 'Esconder' : 'Mostrar'} posições ocultas ({hiddenList.length})
              </button>
              {showHidden &&
                hiddenList.map((p) => (
                  <span key={p.id} class="badge muted">
                    {p.name} {brl(p.value, hidden)}
                    <IconButton label="Voltar para a carteira" disabled={actions.busy} onClick={() => void actions.setHidden([p.id], false)}>
                      <EyeIcon />
                    </IconButton>
                  </span>
                ))}
            </div>
          )}
        </>
      )}
    </Widget>
  );
}

/** The gain or loss of each position over what it cost. Pick a bar for the figures. */
export function InvResultWidget({ now, hidden }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const ranked = (data?.positions ?? []).filter((p) => !p.liquid && p.result !== null && p.cost !== null && p.cost > 0).sort((a, b) => b.result! / b.cost! - a.result! / a.cost!);
  const current = ranked.find((p) => p.id === picked) ?? null;
  return (
    <Widget title="Resultado por posição" now={now} loading={loading && !data} error={error}>
      {data && ranked.length === 0 && <div class="muted">Nenhuma posição com custo conhecido. Informe o custo das ações e dos fundos para ver o resultado de cada uma.</div>}
      {ranked.length > 0 && (
        <>
          <DivergingBars
            selected={picked}
            onSelect={setPicked}
            rows={ranked.map((p) => ({ key: p.id, label: p.name, value: p.result! / p.cost!, display: resultPercent(p.result!, p.cost!), tip: `${p.name}\n${hidden ? '••••' : signed(p.result!, false)} sobre ${hidden ? '••••' : brl(p.cost!)}` }))}
          />
          {current && (
            <div class="chart-detail">
              <strong>{current.name}</strong>
              <ul>
                <li><span>Valor bruto</span><span>{brl(current.value, hidden)}</span></li>
                <li><span>Aplicado</span><span>{brl(current.cost!, hidden)}</span></li>
                <li><span>Resultado</span><span class={tone(current.result!)}>{signed(current.result!, hidden)} ({resultPercent(current.result!, current.cost!)})</span></li>
              </ul>
            </div>
          )}
        </>
      )}
    </Widget>
  );
}

/** What falls due: the amount by year (pick a year for its positions) and the next positions to fall due, with the days left. */
export function InvLadderWidget({ now, hidden, pixels }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const daysLeft = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - today) / 86_400_000);
  const due = (data?.positions ?? []).filter((p) => p.dueDay !== null && p.dueDay >= now.toISOString().slice(0, 10)).sort((a, b) => a.dueDay!.localeCompare(b.dueDay!));
  const list = picked ? due.filter((p) => p.dueDay!.startsWith(picked)) : due;
  return (
    <Widget title="Vencimentos" now={now} loading={loading && !data} error={error}>
      {data && due.length === 0 && <div class="muted">Nenhuma posição com vencimento.</div>}
      {data && due.length > 0 && (
        <div class="split-pane">
          <div class="pane-chart">
            <Bars
              hidden={hidden}
              height={chartHeight(pixels, 330, 70, 110, 80)}
              selected={picked}
              onSelect={(key) => setPicked(picked === key ? null : key)}
              data={data.ladder.map((l) => ({ key: l.year, label: l.year, value: l.value, color: 'var(--chart-2)', tip: `${l.year}\n${hidden ? '••••' : brl(l.value)} em ${l.count} ${l.count === 1 ? 'posição' : 'posições'}` }))}
            />
            <div class="muted">{picked ? `Vencem em ${picked}: ${list.length}. Toque na barra de novo para ver todas.` : 'Toque numa barra para ver só as posições daquele ano.'}</div>
          </div>
          <ul class="rows pane-list">
            {list.map((p) => {
              const days = daysLeft(p.dueDay!);
              return (
                <li key={p.id}>
                  <span class="grow clip" data-tip={`${p.name} · ${p.institution}`}>{p.name}</span>
                  <span class="badge muted">{days <= 0 ? 'hoje' : days === 1 ? '1 dia' : days < 90 ? `${days} dias` : `${Math.round(days / 30)} meses`}</span>
                  <span class="muted">{fullDay(p.dueDay!)}</span>
                  <strong>{brlShort(p.value, hidden)}</strong>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Widget>
  );
}

const PROCEED_KIND: Record<ProceedKind, string> = { dividend: 'Dividendo', jcp: 'JCP', fund: 'Rendimento', coupon: 'Cupom', other: 'Provento' };

/** What the assets paid: the total of the last twelve months, the amount by month, and a list by asset or payment by payment. */
export function InvProceedsWidget({ now, hidden, pixels, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useLoad(() => api.proceeds(), []);
  const mode = config.view === 'payments' ? 'payments' : 'assets';
  const any = (data?.entryCount ?? 0) > 0;
  return (
    <Widget
      title="Proventos"
      now={now}
      loading={loading && !data}
      error={error}
      head={
        data && (
          <>
            <div class="big">{brl(data.totals.last12, hidden)}</div>
            <div class="muted">recebidos em 12 meses</div>
          </>
        )
      }
    >
      {data && !any && <div class="muted">Nenhum provento nos registros. Dividendos, JCP e rendimentos de fundos aparecem aqui quando entram numa conta que o app lê.</div>}
      {data && any && (
        <>
          <Bars
            hidden={hidden}
            height={chartHeight(pixels, 330, 70, 150, 90)}
            data={data.months.map((m) => ({ key: m.month, label: monthName(m.month).slice(0, 3), value: m.amount, color: 'var(--good)', tip: `${monthName(m.month)}\n${hidden ? '••••' : brl(m.amount)}` }))}
          />
          <div class="stat-grid">
            <div>
              <span class="muted">No ano</span>
              <strong>{brl(data.totals.year, hidden)}</strong>
            </div>
            <div>
              <span class="muted">Desde o início dos registros</span>
              <strong>{brl(data.totals.all, hidden)}</strong>
            </div>
            <div>
              <span class="muted">Pagamentos</span>
              <strong>{data.entryCount}</strong>
            </div>
          </div>
          <Seg value={mode} label="Ver proventos" options={[['assets', 'Por ativo'], ['payments', 'Pagamentos']]} onChange={(next) => setConfig({ ...config, view: next })} />
          {mode === 'assets' ? (
            <ul class="rows">
              {data.assets.map((a) => (
                <li key={a.code ?? 'none'}>
                  <span class="grow clip" data-tip={a.name ?? undefined}>
                    <strong>{a.code}</strong>{a.name && <span class="muted"> {a.name}</span>}
                  </span>
                  {!a.held && <span class="badge muted" data-tip="Não está mais na carteira">vendido</span>}
                  {a.yieldPct !== null && a.last12 > 0 && <span class="badge good" data-tip="O que pagou em 12 meses sobre o valor de hoje">{a.yieldPct.toFixed(1).replace('.', ',')}%</span>}
                  <span class="muted" data-tip="Último pagamento">{fullDay(a.lastDay)}</span>
                  <strong>{brl(a.last12 > 0 ? a.last12 : a.total, hidden)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <ul class="rows">
              {data.entries.map((e) => (
                <li key={e.id}>
                  <span class="muted">{fullDay(e.day)}</span>
                  <span class="grow clip" data-tip={e.description}>
                    <strong>{e.code ?? '—'}</strong> <span class="muted">{e.institution}</span>
                  </span>
                  <span class="badge">{PROCEED_KIND[e.kind]}</span>
                  <strong>{brl(e.amount, hidden)}</strong>
                </li>
              ))}
            </ul>
          )}
          {mode === 'payments' && data.entryCount > data.entries.length && <div class="muted">Os {data.entries.length} mais recentes de {data.entryCount}.</div>}
        </>
      )}
    </Widget>
  );
}
