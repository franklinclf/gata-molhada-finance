import { useState } from 'preact/hooks';
import type { InvestmentsView, PositionRow, ProceedKind } from '../api.ts';
import { Bars, CompareChart, DivergingBars, HBars, LineChart, PALETTE, Ring } from '../charts.tsx';
import type { CompareSeries, RankRow } from '../charts.tsx';
import { api } from '../api.ts';
import { brl, brlCompact, count, monthName, percent, plural } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { chartHeight, CostForm, EyeIcon, EyeOffIcon, fullDay, Goal, IconButton, PencilIcon, resultPercent, signed, tone, useInvestmentActions, useInvestments } from '../invest-parts.tsx';
import { Info } from '../Info.tsx';
import { PlusIcon, TrashIcon } from '../icons.tsx';
import { invalidateData } from '../invalidate.ts';
import { Select } from '../Select.tsx';
import { Widget } from '../Widget.tsx';
import { ManualProceedForm } from './manual-proceed.tsx';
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

const ringIcon = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true } as const;
const RingIcon = () => (
  <svg {...ringIcon}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
const BarsIcon = () => (
  <svg {...ringIcon}>
    <path d="M4 6h12M4 12h16M4 18h8" />
  </svg>
);

/** Two icon buttons that pick how a split is drawn, with the name of each as its tip. */
const DrawToggle = ({ value, onChange }: { value: 'ring' | 'bars'; onChange: (next: 'ring' | 'bars') => void }) => (
  <span class="icon-row" role="group" aria-label="Mostrar como">
    {([['ring', 'Anel', <RingIcon />], ['bars', 'Barras', <BarsIcon />]] as const).map(([key, label, icon]) => (
      <button key={key} type="button" class={key === value ? 'icon-btn sm on' : 'icon-btn sm'} aria-label={label} aria-pressed={key === value} data-tip={label} onClick={() => onChange(key)}>
        {icon}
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
  // The explanation of the chart lives in an Info tip beside the toggle, so the card keeps only the figures.
  let note: string | null = null;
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
      </div>
    );
    note = spanDays < 30 ? (spanDays <= 0 ? 'Carteira de hoje' : `Carteira com ${count(spanDays)} ${plural(spanDays, 'dia', 'dias')}, desde ${since}`) + ': o gráfico de linha aparece com mais de 30 dias de histórico.' : 'Poucos registros do valor da carteira ao longo do tempo: o gráfico de linha aparece quando houver mais.';
  } else if (data && view === 'value') {
    const series: CompareSeries[] = [];
    if (data.invested.length > 0) series.push({ key: 'invested', label: 'Valor aplicado', color: PALETTE[2]!, step: true, points: data.invested.map((i) => ({ day: i.day, value: i.total })) });
    const gross = data.history.length > 0 ? data.history.map((h) => ({ day: h.day, value: h.total })) : [{ day: today, value: data.total - data.liquid }];
    series.push({ key: 'gross', label: 'Valor bruto', color: 'var(--accent)', points: gross.at(-1)?.day === today ? gross : [...gross, { day: today, value: data.total - data.liquid }] });
    chart = <CompareChart series={series} height={height} format={(v) => brlCompact(Math.round(v), hidden)} />;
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
      </div>
    );
    note = `${spanDays <= 0 ? 'Rentabilidade de hoje' : `Rentabilidade desde ${since} (${count(spanDays)} ${plural(spanDays, 'dia', 'dias')})`}: a comparação em linha aparece com mais histórico.`;
  } else if (data && view === 'return') {
    const lines: CompareSeries[] = (bench.data?.series ?? []).map((b, i) => ({ key: b.key, label: b.label, color: PALETTE[(i + 1) % PALETTE.length]!, points: b.points.map((p) => ({ day: p.day, value: p.index - 100 })) }));
    const mine = data.withCost.cost > 0 ? (data.withCost.result / data.withCost.cost) * 100 : null;
    if (byPrice) lines.push({ key: 'portfolio', label: 'Carteira (variação das cotas)', color: 'var(--accent)', points: data.quotaReturn.map((p) => ({ day: p.day, value: p.index - 100 })) });
    else if (mine !== null) lines.push({ key: 'portfolio', label: 'Carteira', color: 'var(--accent)', points: first && first < today ? [{ day: first, value: 0 }, { day: today, value: mine }] : [{ day: today, value: mine }] });
    chart = lines.length > 0 ? <div class="carteira-chart"><CompareChart series={lines} height={height} format={(v) => pct(v)} showRange /></div> : <div class="muted">{bench.loading ? 'Carregando índices…' : 'Os índices ainda não foram lidos. O app os busca ao iniciar e duas vezes por dia.'}</div>;
    if (!byPrice && data.withCost.cost > 0) note = `Carteira: ${pct((data.withCost.result / data.withCost.cost) * 100)} sobre o custo, nas posições com custo informado. Os índices contam desde ${first ? fullDay(first) : 'o início'}. Com ${QUOTA_MIN_DAYS} dias de preços lidos, a linha passa a mostrar a variação das cotas.`;
  }
  return (
    <Widget
      title="Carteira"
      now={now}
      loading={loading && !data}
      error={error}
      actions={
        <span class="icon-row">
          <Seg value={view} onChange={(next) => setConfig({ view: next })} label="Gráfico" options={[['value', 'Valor'], ['return', 'Rentabilidade']]} />
          {note && <Info tip={note} />}
        </span>
      }
      head={
        data && (
          <>
            <div class="big">{brl(data.total, hidden)}</div>
            <div class="muted">
              {count(data.positions.length)} {plural(data.positions.length, 'posição', 'posições')}
              {data.cash > 0 && <> · {brl(data.cash, hidden)} esperando aplicação</>}
            </div>
          </>
        )
      }
    >
      {data && (
        <>
          {chart}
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
      empty={data && pending.length === 0 ? 'Todos os custos estão informados' : undefined}
      actions={
        <span class="icon-row">
          <Info tip="Quando uma ação ou um fundo novo chegar sem custo, ele aparece aqui para você informar o preço médio ou o custo total." />
          {pending.length > 0 && <Seg value={mode} onChange={(m) => setMode(m as 'avg' | 'total')} label="Como informar o custo" options={[['avg', 'Preço médio'], ['total', 'Custo total']]} />}
        </span>
      }
    >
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

/** The ways a portfolio can be split in the Alocação widget. */
const SPLITS: Array<[string, string]> = [['kind', 'Tipo'], ['indexer', 'Indexador'], ['institution', 'Instituição'], ['position', 'Posição']];
/** A ring with many slices is unreadable: past this, the smallest ones are one "Outros" slice. */
const MAX_SLICES = 10;

function groupRows(view: InvestmentsView, by: string): Array<{ key: string; label: string; value: number; positions: PositionRow[] }> {
  if (by === 'position') return view.positions.map((p) => ({ key: p.id, label: p.name, value: p.value, positions: [p] })).sort((a, b) => b.value - a.value);
  const groups = new Map<string, PositionRow[]>();
  for (const p of view.positions) {
    const key = by === 'institution' ? p.institution : by === 'indexer' ? p.indexer : p.kind;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups].map(([key, positions]) => ({ key, label: key, value: positions.reduce((s, p) => s + p.value, 0), positions })).sort((a, b) => b.value - a.value);
}

/** The biggest groups, and the rest as one "Outros". */
function capped<T extends { key: string; label: string; value: number; positions: PositionRow[] }>(rows: T[]): Array<{ key: string; label: string; value: number; positions: PositionRow[] }> {
  if (rows.length <= MAX_SLICES) return rows;
  const rest = rows.slice(MAX_SLICES - 1);
  return [...rows.slice(0, MAX_SLICES - 1), { key: '__rest', label: `Outros (${rest.length})`, value: rest.reduce((s, r) => s + r.value, 0), positions: rest.flatMap((r) => r.positions) }];
}

/** The list of what is inside a group the owner picked in a chart: name, value and result of each position. */
function GroupDetail({ title, value, total, positions, hidden }: { title: string; value: number; total: number; positions: PositionRow[]; hidden: boolean }) {
  return (
    <div class="chart-detail">
      <strong>
        {title}: {brl(value, hidden)} <span class="muted">({share(value, total)} · {count(positions.length)} {plural(positions.length, 'posição', 'posições')})</span>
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

/** How the portfolio is divided (by kind, what it follows, institution or position), as a ring or as bars. Pick a group to see what is in it. */
export function InvAllocWidget({ now, hidden, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const by = SPLITS.some(([key]) => key === config.by) ? config.by! : 'kind';
  const view = config.view === 'bars' ? 'bars' : 'ring';
  const rows = data ? capped(groupRows(data, by)) : [];
  const current = rows.find((r) => r.key === picked) ?? null;
  const color = (i: number) => PALETTE[i % PALETTE.length]!;
  const bars: RankRow[] = rows.map((g, i) => ({ key: g.key, label: g.label, value: g.value, color: color(i), display: `${share(g.value, data?.total ?? 0)} · ${brlCompact(g.value, hidden)}`, tip: `${g.label}\n${hidden ? '••••' : brl(g.value)}` }));
  return (
    <Widget
      title="Alocação"
      to={{ page: 'allocation' }}
      now={now}
      loading={loading && !data}
      error={error}
      actions={
        <span class="icon-row">
          <Select ariaLabel="Dividir por" value={by} options={SPLITS.map(([value, label]) => ({ value, label: `Por ${label.toLowerCase()}`, short: label }))} onChange={(next) => { setPicked(null); setConfig({ by: next, view }); }} />
          <DrawToggle value={view} onChange={(next) => setConfig({ by, view: next })} />
        </span>
      }
    >
      {data && rows.length > 0 && (
        <>
          {view === 'bars' ? (
            <HBars rows={bars} selected={picked} onSelect={(key) => setPicked(picked === key ? null : key)} />
          ) : (
            <div class="alloc alloc-legend">
              <Ring
                size={120}
                selected={picked}
                onSelect={(key) => setPicked(picked === key ? null : key)}
                segments={rows.map((r, i) => ({ key: r.key, value: r.value, color: color(i), tip: `${r.label}\n${hidden ? '••••' : brl(r.value)} · ${share(r.value, data.total)}` }))}
              >
                {current ? (
                  <>
                    <span class="muted clip">{current.label}</span>
                    <strong>{share(current.value, data.total)}</strong>
                  </>
                ) : (
                  <>
                    <span class="muted">Total</span>
                    <strong>{brlCompact(data.total, hidden)}</strong>
                  </>
                )}
              </Ring>
              <ul class="rows">
                {rows.map((r, i) => (
                  <li key={r.key} class={picked === r.key ? 'on' : ''}>
                    <span class="dot" style={{ background: color(i) }} />
                    <button class="legend-btn grow clip" data-tip={r.label} onClick={() => setPicked(picked === r.key ? null : r.key)}>{r.label}</button>
                    <span class="muted">{share(r.value, data.total)}</span>
                    <strong>{brl(r.value, hidden)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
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
  const net12 = (data?.months ?? []).reduce((sum, m) => sum + m.applied - m.redeemed, 0);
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
            <div class="muted" data-tip="Aplicações menos resgates nos últimos 12 meses">líquido em 12 meses <strong class={tone(net12)}>{signed(net12, hidden)}</strong></div>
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

/** The gain or loss of each position over what it cost. Pick a bar for the figures. */
export function InvResultWidget({ now, hidden }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const ranked = (data?.positions ?? []).filter((p) => !p.liquid && p.result !== null && p.cost !== null && p.cost > 0).sort((a, b) => b.result! / b.cost! - a.result! / a.cost!);
  const current = ranked.find((p) => p.id === picked) ?? null;
  return (
    <Widget
      title="Resultado por posição"
      now={now}
      loading={loading && !data}
      error={error}
      empty={data && ranked.length === 0 ? 'Nenhuma posição com custo conhecido' : undefined}
      actions={<Info tip="O ganho ou a perda de cada posição sobre o que ela custou. Informe o custo das ações e dos fundos para ver o resultado de cada uma." />}
    >
      {ranked.length > 0 && (
        <>
          <div class="result-bars">
            <DivergingBars
              selected={picked}
              onSelect={setPicked}
              rows={ranked.map((p) => ({ key: p.id, label: p.name, value: p.result! / p.cost!, display: resultPercent(p.result!, p.cost!), tip: `${p.name} · ${p.institution}\n${hidden ? '••••' : signed(p.result!, false)} sobre ${hidden ? '••••' : brl(p.cost!)}` }))}
            />
          </div>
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

/** The time left to a due date, in the largest unit that reads well: days, months, then years from two years on. */
function timeLeft(days: number): string {
  if (days <= 0) return 'hoje';
  if (days < 90) return `${count(days)} ${plural(days, 'dia', 'dias')}`;
  const months = Math.round(days / 30);
  if (months < 24) return `${months} ${plural(months, 'mês', 'meses')}`;
  const years = Math.round(days / 365.25);
  return `${years} anos`;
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
    <Widget
      title="Vencimentos"
      now={now}
      loading={loading && !data}
      error={error}
      empty={data && due.length === 0 ? 'Nenhuma posição com vencimento' : undefined}
      actions={<Info tip="O valor que vence em cada ano. Toque numa barra para ver só as posições daquele ano, e de novo para ver todas." />}
    >
      {data && due.length > 0 && (
        <div class="split-pane">
          <div class="pane-chart">
            <Bars
              hidden={hidden}
              height={chartHeight(pixels, 330, 70, 110, 80)}
              selected={picked}
              onSelect={(key) => setPicked(picked === key ? null : key)}
              data={data.ladder.map((l) => ({ key: l.year, label: l.year, value: l.value, color: 'var(--chart-2)', tip: `${l.year}\n${hidden ? '••••' : brl(l.value)} em ${count(l.count)} ${plural(l.count, 'posição', 'posições')}` }))}
            />
            {picked && <div class="muted">Vencem em {picked}: {count(list.length)} {plural(list.length, 'posição', 'posições')}</div>}
          </div>
          <ul class="rows pane-list">
            {list.map((p) => {
              const days = daysLeft(p.dueDay!);
              return (
                <li key={p.id}>
                  <div class="grow">
                    <div class="clip" data-tip={`${p.name} · ${p.institution}`}>{p.name}</div>
                    <div class="muted fine due-meta">{fullDay(p.dueDay!)} · {timeLeft(days)}</div>
                  </div>
                  <strong>{brl(p.value, hidden)}</strong>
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
const EVERY: Record<number, string> = { 1: 'mensal', 3: 'trimestral', 6: 'semestral', 12: 'anual' };
const everyLabel = (months: number): string => EVERY[months] ?? `a cada ${months} meses`;
/** The estimated bars: the color of the received ones, lighter, so a forecast is never taken for money that came in. */
const FORECAST_COLOR = 'color-mix(in srgb, var(--good) 45%, transparent)';

export function InvProceedsWidget({ now, hidden, pixels, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useLoad(() => api.proceeds(), []);
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const mode = config.view === 'payments' ? 'payments' : 'assets';
  const when = config.when === 'future' ? 'future' : 'past';
  const any = (data?.entryCount ?? 0) > 0;
  const forecast = data?.forecast;
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const remove = async (id: string) => {
    setRemoveError(null);
    try {
      await api.removeManualProceed(id);
      invalidateData();
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : 'Não foi possível apagar.');
    }
  };
  const hasForecast = (forecast?.assets.length ?? 0) > 0 || (data?.manual.length ?? 0) > 0;
  return (
    <Widget
      title="Proventos"
      now={now}
      loading={loading && !data}
      error={error ?? removeError}
      actions={
        <span class="icon-row">
          {when === 'future' && <button class={adding ? 'chip with-icon on' : 'chip with-icon'} aria-pressed={adding} onClick={() => setAdding(!adding)} data-tip="Lançar um provento que você sabe que vem"><PlusIcon />Provento</button>}
          <Info tip={'Os proventos recebidos vêm dos créditos nas contas que o app lê (dividendos, JCP, rendimentos de fundos e cupons).\nOs previstos juntam o que você lançou à mão com uma estimativa do histórico de cada ativo que você ainda tem: o ritmo entre os pagamentos e a média dos últimos três. Um provento lançado à mão vale no lugar da estimativa do mesmo ativo e mês, e sai sozinho quando o pagamento de verdade cai numa conta. O mês atual só conta o que ainda falta chegar. O Open Finance e o AUVP só informam o que já foi pago, não o calendário de proventos, então anúncios novos, mudança de valor e de quantidade só entram se você lançar.'} />
          <Seg value={when} onChange={(next) => { setPicked(null); setAdding(false); setConfig({ ...config, when: next }); }} label="Período" options={[['past', 'Recebidos'], ['future', 'Previstos']]} />
        </span>
      }
      head={
        data && (
          <>
            <div class="big">{brl(when === 'future' ? forecast!.total : data.totals.last12, hidden)}</div>
            <div class="muted">{when === 'future' ? 'previstos em 12 meses (estimativa)' : 'recebidos em 12 meses'}</div>
          </>
        )
      }
    >
      {data && when === 'future' && adding && <ManualProceedForm held={data.held} today={today} onDone={() => setAdding(false)} />}
      {data && when === 'future' && !hasForecast && !adding && <div class="muted">Sem histórico para estimar: é preciso ao menos dois meses com pagamento do mesmo ativo que você ainda tem. Você também pode lançar um provento à mão.</div>}
      {data && when === 'future' && hasForecast && (
        <>
          <Bars
            hidden={hidden}
            height={chartHeight(pixels, 330, 70, 150, 90)}
            valueOnSelected
            selected={picked}
            onSelect={(key) => setPicked(picked === key ? null : key)}
            data={forecast!.months.map((m) => ({
              key: m.month,
              label: monthName(m.month).slice(0, 3),
              value: m.amount,
              // A month with something announced by hand is firmer than one that is only an estimate, so it is drawn solid.
              color: m.manual > 0 ? 'var(--good)' : FORECAST_COLOR,
              tip: `${monthName(m.month)}\n${hidden ? '••••' : brl(m.amount)} previstos${m.manual > 0 && m.manual < m.amount ? `\n${hidden ? '••••' : brl(m.manual)} lançados por você` : ''}`,
            }))}
          />
          {data.manual.length > 0 && (
            <>
              <div class="muted fine proceeds-sub">Lançados por você</div>
              <ul class="rows">
                {data.manual.map((e) => (
                  <li key={e.id}>
                    <span class="grow">
                      <strong>{e.code}</strong>
                      <span class="muted fine proceeds-line" data-tip="Data estimada do pagamento">{fullDay(e.day)}</span>
                    </span>
                    {e.late && <span class="badge warn" data-tip="A data passou e o provento ainda não apareceu numa conta que o app lê">atrasado</span>}
                    <span class="badge">{PROCEED_KIND[e.kind]}</span>
                    <strong>{brl(e.amount, hidden)}</strong>
                    <IconButton label="Apagar este provento" onClick={() => window.confirm(`Apagar o provento de ${e.code}?`) && void remove(e.id)}><TrashIcon /></IconButton>
                  </li>
                ))}
              </ul>
            </>
          )}
          {forecast!.assets.length > 0 && (
            <>
              {data.manual.length > 0 && <div class="muted fine proceeds-sub">Estimados pelo histórico</div>}
              <ul class="rows">
                {forecast!.assets.map((a) => (
                  <li key={a.code}>
                    <span class="grow">
                      <strong>{a.code}</strong>
                      <span class="muted fine proceeds-line" data-tip={a.name ?? undefined}>
                        {everyLabel(a.every)} · próximo {fullDay(a.next)} · {brl(a.each, hidden)} cada
                      </span>
                    </span>
                    {!a.steady && <span class="badge warn" data-tip="Os últimos pagamentos foram bem diferentes entre si: o valor é só uma média">varia</span>}
                    <strong data-tip="Previsto em 12 meses">{brl(a.total, hidden)}</strong>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {data && when === 'past' && !any && <div class="muted">Nenhum provento nos registros. Dividendos, JCP e rendimentos de fundos aparecem aqui quando entram numa conta que o app lê.</div>}
      {data && when === 'past' && any && (
        <>
          <Bars
            hidden={hidden}
            height={chartHeight(pixels, 330, 70, 150, 90)}
            valueOnSelected
            selected={picked}
            onSelect={(key) => setPicked(picked === key ? null : key)}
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
