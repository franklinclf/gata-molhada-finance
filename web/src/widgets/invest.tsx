import { useState } from 'preact/hooks';
import { Fragment } from 'preact';
import type { InvestmentsView, PositionRow, ProceedKind } from '../api.ts';
import { Bars, CompareChart, DivergingBars, HBars, LineChart, PALETTE, Ring, StackedBars, MaturityLine } from '../charts.tsx';
import type { CompareSeries, RankRow } from '../charts.tsx';
import { api } from '../api.ts';
import { askConfirm } from '../confirm.ts';
import { Badge, Button, Chip, Tabs } from '../ds.tsx';
import { brl, brlCompact, count, monthName, percent, plural, signedBrl, signedPercent } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { chartHeight, CostForm, EyeIcon, EyeOffIcon, fullDay, Goal, IconButton, PencilIcon, resultPercent, tone, useInvestmentActions, useInvestments } from '../invest-parts.tsx';
import { Info } from '../Info.tsx';
import { PlusIcon, RankIcon, RingIcon, TrashIcon, XIcon } from '../icons.tsx';
import { invalidateData } from '../invalidate.ts';
import { Select } from '../Select.tsx';
import { Loading } from '../ui.tsx';
import { Widget } from '../Widget.tsx';
import { TermsForm } from './terms-form.tsx';
import { ManualProceedForm } from './manual-proceed.tsx';
import type { WidgetProps } from './index.ts';

/** What every investment widget needs: the shared view and the frame props. */
function useView() {
  const { data, error, loading } = useInvestments();
  return { data, error, loading };
}

const Seg = ({ value, options, onChange, label }: { value: string; options: Array<[string, string]>; onChange: (next: string) => void; label: string }) => <Tabs kind="seg" label={label} value={value} onChange={onChange} items={options.map(([id, text]) => ({ id, label: text }))} />;

/** Two icon buttons that pick how a split is drawn, with the name of each as its tip. */
const DrawToggle = ({ value, onChange }: { value: 'ring' | 'bars'; onChange: (next: 'ring' | 'bars') => void }) => (
  <span class="icon-row" role="group" aria-label="Mostrar como">
    {([['ring', 'Anel', <RingIcon />], ['bars', 'Barras', <RankIcon />]] as const).map(([key, label, icon]) => (
      <button key={key} type="button" class={key === value ? 'icon-btn sm on' : 'icon-btn sm'} aria-label={label} aria-pressed={key === value} data-tip={label} onClick={() => onChange(key)}>
        {icon}
      </button>
    ))}
  </span>
);

const share = (value: number, total: number): string => percent(total > 0 ? value / total : 0);

/** A return given in points. */
const pct = (value: number): string => signedPercent(value / 100);

/** Days of prices needed before the return is drawn from them (it needs a few changes to show a line). */
const QUOTA_MIN_DAYS = 5;

/** The portfolio: its value, what was put in, the result, and a chart that compares the value with what was put in, or the return with the CDI and the indexes. */
export function InvTotalWidget({ now, hidden, config, setConfig, pixels }: WidgetProps) {
  const { data, error, loading } = useView();
  const view = config.view === 'return' ? 'return' : 'value';
  const today = now.toISOString().slice(0, 10);
  // With enough days of prices, the portfolio line is the change in the price of what is held, compared with the indexes from the same first day.
  const byPrice = data !== null && data.quotaReturn.length >= QUOTA_MIN_DAYS;
  const first = data ? (byPrice ? data.quotaReturn[0]!.day : (([data.invested[0]?.day, data.history[0]?.day].filter(Boolean) as string[]).sort()[0] ?? null)) : null;
  const bench = useLoad(() => (first ? api.investmentBenchmarks(first) : Promise.resolve(null)), [first, view], 3_600_000, `benchmarks-${first}`);
  const height = chartHeight(pixels, 300, 90, 260, 140);
  let chart: preact.ComponentChildren = null;
  // The explanation of the chart lives in an Info tip beside the toggle, so the card keeps only the figures.
  let note: string | null = null;
  // A portfolio that is a few days old has no line worth drawing on a time scale: the days since the first application are few, so the chart shows the totals side by side.
  const spanDays = first ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000) : 0;
  const short = spanDays < 30 || (data?.history.length ?? 0) < 3;
  const since = first ? `${first.slice(8, 10)}/${first.slice(5, 7)}` : '';
  if (data && view === 'value') {
    // What was put in (a step each time it grew) under the value of the portfolio: the gap between the two areas is the result.
    const series: CompareSeries[] = [];
    if (data.invested.length > 0) series.push({ key: 'invested', label: 'Valor aplicado', color: PALETTE[2]!, step: true, points: data.invested.map((i) => ({ day: i.day, value: i.total })) });
    const gross = data.history.length > 0 ? data.history.map((h) => ({ day: h.day, value: h.total })) : [{ day: today, value: data.total - data.liquid }];
    series.push({ key: 'gross', label: 'Valor bruto', color: 'var(--accent)', points: gross.at(-1)?.day === today ? gross : [...gross, { day: today, value: data.total - data.liquid }] });
    const days = new Set(series.flatMap((x) => x.points.map((p) => p.day)));
    if (days.size >= 2) {
      chart = <CompareChart area sizeKey="inv-value" series={series} height={height} format={(v) => brlCompact(Math.round(v), hidden)} />;
    } else {
      chart = <div class="muted">O gráfico aparece quando a carteira tiver registros de mais de um dia.</div>;
    }
    if (spanDays < 30) note = (spanDays <= 0 ? 'Carteira de hoje' : `Carteira com ${count(spanDays)} ${plural(spanDays, 'dia', 'dias')}, desde ${since}`) + ': com mais histórico as áreas mostram melhor como o valor se afasta do aplicado.';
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
    chart = lines.length > 0 ? <div class="carteira-chart"><CompareChart series={lines} sizeKey="inv-return" height={height} format={(v) => pct(v)} showRange /></div> : bench.loading ? <Loading /> : <div class="muted">Os índices ainda não foram lidos. <Info tip="O app os busca ao iniciar e duas vezes por dia." label="Sobre os índices" /></div>;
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
          <div class="stat-grid even">
            {data.withCost.positions > 0 && (
              <>
                <div>
                  <span class="muted">Valor aplicado</span>
                  <strong>{brl(data.withCost.cost, hidden)}</strong>
                </div>
                <div>
                  <span class="muted">Resultado</span>
                  <strong class={tone(data.withCost.result)}>{signedBrl(data.withCost.result, hidden)}</strong>
                  {data.withCost.cost > 0 && <small class={tone(data.withCost.result)}>{resultPercent(data.withCost.result, data.withCost.cost)}</small>}
                </div>
              </>
            )}
            {data.withCost.income > 0 && data.withCost.cost > 0 && (
              <div>
                <span class="muted" data-tip="Resultado mais o que as posições pagaram em dividendos, JCP e rendimentos, desde que o app tem registros">Resultado com proventos</span>
                <strong class={tone(data.withCost.result + data.withCost.income)}>{signedBrl(data.withCost.result + data.withCost.income, hidden)}</strong>
                <small class={tone(data.withCost.result + data.withCost.income)}>{resultPercent(data.withCost.result + data.withCost.income, data.withCost.cost)}</small>
              </div>
            )}
            <div>
              <span class="muted">Proventos em 12 meses</span>
              <strong>{brl(data.income.last12, hidden)}</strong>
            </div>
            {data.withoutCost > 0 && (
              <div>
                <span class="muted">Sem custo informado</span>
                <strong>{count(data.withoutCost)}</strong>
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

/** How the portfolio is divided (by kind, what it follows, institution or position), as a ring or as bars. Every asset is listed below; picking a group filters the list. */
export function InvAllocWidget({ now, hidden, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const by = SPLITS.some(([key]) => key === config.by) ? config.by! : 'kind';
  const view = config.view === 'bars' ? 'bars' : 'ring';
  const rows = data ? capped(groupRows(data, by)) : [];
  const current = rows.find((r) => r.key === picked) ?? null;
  const color = (i: number) => PALETTE[i % PALETTE.length]!;
  const bars: RankRow[] = rows.map((g, i) => ({ key: g.key, label: g.label, value: g.value, color: color(i), display: `${share(g.value, data?.total ?? 0)} · ${brlCompact(g.value, hidden)}`, tip: `${g.label}\n${brl(g.value, hidden)}` }));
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
                segments={rows.map((r, i) => ({ key: r.key, value: r.value, color: color(i), tip: `${r.label}\n${brl(r.value, hidden)} · ${share(r.value, data.total)}` }))}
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
          {/* By position the legend already is the list of assets. */}
          {by === 'position' && view === 'ring' && !current ? null : (
            <GroupDetail title={current?.label ?? 'Todos os ativos'} value={current?.value ?? data.total} total={data.total} positions={current?.positions ?? [...data.positions].sort((a, b) => b.value - a.value)} hidden={hidden} />
          )}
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
            <div class="muted" data-tip="Aplicações menos resgates nos últimos 12 meses">líquido em 12 meses <strong class={tone(net12)}>{signedBrl(net12, hidden)}</strong></div>
          </>
        )
      }
    >
      {data && (
        <>
          {any ? (
            <>
              <Bars sizeKey="inv-months" fromEnd
                hidden={hidden}
                height={chartHeight(pixels, 300, 70, 200, 100)}
                selected={picked}
                onSelect={(key) => { const m = key.split(':')[0]!; setPicked(picked === m ? null : m); }}
                data={data.months.flatMap((m) => {
                  const label = monthName(m.month).slice(0, 3);
                  const tip = `${monthName(m.month)}\naplicado ${brl(m.applied, hidden)}\nresgatado ${brl(m.redeemed, hidden)}\nrendimento ${brl(m.yield, hidden)}`;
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
                    <strong class={tone(month.applied - month.redeemed)}>{signedBrl(month.applied - month.redeemed, hidden)}</strong>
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
              rows={ranked.map((p) => ({ key: p.id, label: p.name, value: p.result! / p.cost!, display: resultPercent(p.result!, p.cost!), tip: `${p.name} · ${p.institution}\n${signedBrl(p.result!, hidden)} sobre ${brl(p.cost!, hidden)}` }))}
            />
          </div>
          {current && (
            <div class="chart-detail">
              <strong>{current.name}</strong>
              <ul>
                <li><span>Valor bruto</span><span>{brl(current.value, hidden)}</span></li>
                <li><span>Aplicado</span><span>{brl(current.cost!, hidden)}</span></li>
                <li><span>Resultado</span><span class={tone(current.result!)}>{signedBrl(current.result!, hidden)} ({resultPercent(current.result!, current.cost!)})</span></li>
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
export function InvLadderWidget({ now, hidden }: WidgetProps) {
  const { data, error, loading } = useView();
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const daysLeft = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - today) / 86_400_000);
  const due = (data?.positions ?? []).filter((p) => p.dueDay !== null && p.dueDay >= now.toISOString().slice(0, 10)).sort((a, b) => a.dueDay!.localeCompare(b.dueDay!));
  // The timeline shows what each title is expected to pay; without an estimate it shows what it is worth today.
  const paysAt = (p: PositionRow): number => p.estimate?.gross ?? p.value;
  const years = (data?.ladder ?? []).map((l) => ({ year: l.year, value: due.filter((p) => p.dueDay!.startsWith(l.year)).reduce((sum, p) => sum + paysAt(p), 0) }));
  const list = picked ? due.filter((p) => p.dueDay!.startsWith(picked)) : due;
  return (
    <Widget
      title="Vencimentos"
      now={now}
      loading={loading && !data}
      error={error}
      empty={data && due.length === 0 ? 'Nenhuma posição com vencimento' : undefined}
      actions={<Info tip="Cada marca é um título, na data em que vence; quanto maior, mais dinheiro. Em cima, o total de cada ano. Toque numa marca para ver só aquele ano, e de novo para ver todos. O valor no vencimento é uma estimativa (≈) pela taxa do título; o Open Finance não informa a taxa contratada de todos, então informe a sua em cada um. IPCA e CDI futuros seguem a previsão do boletim Focus; sem ela, repetem os últimos 12 meses." />}
    >
      {data && due.length > 0 && (
        <div>
          <MaturityLine
            hidden={hidden}
            from={now.toISOString().slice(0, 10)}
            years={years}
            selected={picked}
            onSelect={(year) => setPicked(picked === year ? null : year)}
            items={due.map((p) => ({ id: p.id, day: p.dueDay!, value: paysAt(p), tip: `${p.name}\n${fullDay(p.dueDay!)}\nhoje ${brl(p.value, hidden)}${p.estimate ? `\nno vencimento ≈ ${brl(p.estimate.gross, hidden)}` : ''}` }))}
          />
          {picked && <div class="muted">Vencem em {picked}: {count(list.length)} {plural(list.length, 'posição', 'posições')}</div>}
          <ul class="rows">
            {list.map((p) => {
              const days = daysLeft(p.dueDay!);
              const e = p.estimate;
              return (
                <Fragment key={p.id}>
                  <li>
                    <div class="grow">
                      <div class="clip" data-tip={`${p.name} · ${p.institution}`}>{p.name}</div>
                      <div class="muted fine due-meta">{fullDay(p.dueDay!)} · {timeLeft(days)} · hoje {brl(p.value, hidden)}</div>
                    </div>
                    {e ? (
                      <span class="due-pay" data-tip={`${e.from === 'informed' ? 'Valor que você informou' : e.from === 'owner' ? 'Estimado pela taxa que você informou' : 'Estimado pela taxa do banco'}${e.assumption ? `, com ${e.assumption} nos próximos anos` : ''}.\nApós o IR: ${brl(e.net, hidden)}`}>
                        <strong>{e.from === 'informed' ? '' : '≈ '}{brl(e.gross, hidden)}</strong>
                        <span class="muted fine">no vencimento</span>
                      </span>
                    ) : p.id.startsWith('manual:') ? (
                      <strong>{brl(p.value, hidden)}</strong>
                    ) : p.terms ? (
                      <Button size="sm" data-tip={`Taxa salva. A conta aparece quando o app ler o ${'kind' in p.terms && p.terms.kind === 'ipca' ? 'IPCA' : 'CDI'} no Banco Central (ao iniciar e duas vezes por dia). Toque para corrigir.`} onClick={() => setEditing(editing === p.id ? null : p.id)}>Sem índice</Button>
                    ) : (
                      <Button size="sm" onClick={() => setEditing(editing === p.id ? null : p.id)}>Informar taxa</Button>
                    )}
                    {e && !p.id.startsWith('manual:') && <IconButton label="Corrigir taxa ou valor final" onClick={() => setEditing(editing === p.id ? null : p.id)}><PencilIcon /></IconButton>}
                  </li>
                  {editing === p.id && <li><TermsForm position={p} onDone={() => setEditing(null)} /></li>}
                </Fragment>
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
/** What the three parts of a month are called and drawn in, in the bars and in the legend. */
const PROCEED_PARTS = [['Recebido', 'var(--good)'], ['Confirmado', 'color-mix(in srgb, var(--good) 45%, transparent)'], ['Lançado por você', 'var(--chart-2)']] as const;

/** "2026-12" is followed by "2027-01". */
const nextMonth = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);

export function InvProceedsWidget({ now, hidden, pixels, config, setConfig }: WidgetProps) {
  const { data, error, loading } = useLoad(() => api.proceeds(), []);
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const mode = config.view === 'payments' ? 'payments' : 'assets';
  const any = (data?.entryCount ?? 0) > 0;
  const forecast = data?.forecast;
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const remove = async (id: string) => {
    setRemoveError(null);
    try {
      await api.removeManualProceed(id);
      invalidateData();
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : 'Não foi possível excluir.');
    }
  };
  const hasForecast = (forecast?.months.length ?? 0) > 0;
  // What the owner typed can be changed or removed, shown alone or together with a confirmed payout.
  const actions = (e: { id: string; code: string; amount: number }) => (
    <>
      <IconButton label={`Editar o provento de ${e.code}`} onClick={() => setEditing(editing === e.id ? null : e.id)}><PencilIcon /></IconButton>
      <IconButton label={`Excluir o provento de ${e.code}`} onClick={() => void askConfirm({ message: `Excluir o provento de ${e.code}, de ${brl(e.amount, hidden)}? Não dá para desfazer.`, action: 'Excluir', danger: true }).then((ok) => (ok ? remove(e.id) : undefined))}><TrashIcon /></IconButton>
    </>
  );
  const editor = (e: { id: string; kind?: ProceedKind; code: string; amount: number; day: string }) =>
    editing === e.id && !hidden && <li class="expandable"><ManualProceedForm held={data!.held} today={today} entry={e} onDone={() => setEditing(null)} /></li>;
  const current = today.slice(0, 7);
  // A late entry counts in the current month, as in the totals.
  const monthOf = (day: string): string => (day.slice(0, 7) < current ? current : day.slice(0, 7));
  const months = new Map<string, [number, number, number]>();
  for (const m of data?.months ?? []) months.set(m.month, [m.amount, 0, 0]);
  for (const m of forecast?.months ?? []) months.set(m.month, [months.get(m.month)?.[0] ?? 0, m.amount - m.manual, m.manual]);
  // The chart starts at the first month with something and goes on month by month, the empty ones included, at least to the current one.
  const filled = [...months].flatMap(([m, v]) => (v.some((x) => x > 0) ? [m] : [])).sort();
  const timeline: Array<[string, [number, number, number]]> = [];
  if (filled.length > 0) {
    const end = filled.at(-1)! > current ? filled.at(-1)! : current;
    for (let m = filled[0]!; m <= end; m = nextMonth(m)) timeline.push([m, months.get(m) ?? [0, 0, 0]]);
  }
  const years = new Set(timeline.map(([m]) => m.slice(0, 4))).size;
  const columnLabel = (m: string): string => (years > 1 ? `${monthName(m).slice(0, 3)}/${m.slice(2, 4)}` : monthName(m).slice(0, 3));
  const month = picked !== null && timeline.some(([m]) => m === picked) ? picked : null;
  const confirmed = (forecast?.confirmed ?? []).filter((c) => month === null || monthOf(c.day) === month);
  const manual = (data?.manual ?? []).filter((e) => month === null || monthOf(e.day) === month);
  const entries = (data?.entries ?? []).filter((e) => month === null || e.day.startsWith(month));
  // A chosen month is read payment by payment.
  const byPayment = mode === 'payments' || month !== null;
  return (
    <Widget
      title="Proventos"
      now={now}
      loading={loading && !data}
      error={error ?? removeError}
      actions={
        <span class="icon-row">
          <Chip on={adding} icon={<PlusIcon />} onClick={() => setAdding(!adding)} data-tip="Lançar um provento que você sabe que vem">Provento</Chip>
          <Info tip={'Recebidos vêm dos créditos nas contas que o app lê (dividendos, JCP, rendimentos de fundos e cupons).\nConfirmados são os de ativos que você comprovadamente tinha antes da data ex e que ainda não caíram; o tipo, o valor por cota e o dia do pagamento vêm da B3 (sem ela, o valor vem do Yahoo Finance e o dia é estimado). O JCP aparece líquido do IR.\nOs lançados por você somem quando o pagamento cai numa conta; um que é o mesmo de um confirmado (mesmo ativo, com o mesmo valor, ou mesmo tipo e dia) aparece uma vez só, e pode ser editado ou excluído.\nToque numa coluna para ver só aquele mês.'} />
        </span>
      }
      head={
        data && (
          <>
            <div class="big">{brl(data.totals.last12, hidden)}</div>
            <div class="muted">recebidos em 12 meses{hasForecast && <> · {brl(forecast!.total, hidden)} a receber</>}</div>
          </>
        )
      }
    >
      {data && adding && <ManualProceedForm held={data.held} today={today} onDone={() => setAdding(false)} />}
      {data && !any && !hasForecast && !adding && <div class="muted">Nenhum provento nos registros. <Info tip="Dividendos, JCP e rendimentos de fundos aparecem aqui quando entram numa conta que o app lê. Você também pode lançar um provento à mão." label="Sobre os proventos" /></div>}
      {data && (any || hasForecast) && (
        <>
          <StackedBars sizeKey="inv-proceeds"
            compact
            fromEnd
            zeros
            pad={(last) => {
              const m = nextMonth(last.key);
              return { key: m, label: columnLabel(m), parts: PROCEED_PARTS.map(([label, color]) => ({ label, color, value: 0 })), tip: monthName(m) };
            }}
            hidden={hidden}
            height={chartHeight(pixels, 330, 70, 150, 90)}
            selected={month}
            onSelect={(key) => setPicked(month === key ? null : key)}
            data={timeline.map(([m, values]) => ({
              key: m,
              label: columnLabel(m),
              parts: PROCEED_PARTS.map(([label, color], i) => ({ label, color, value: values[i]! })),
              tip: [monthName(m), ...PROCEED_PARTS.flatMap(([label], i) => (values[i]! > 0 ? [`${label} ${brl(values[i]!, hidden)}`] : []))].join('\n'),
            }))}
          />
          <div class="muted chart-legend">
            {PROCEED_PARTS.map(([label, color]) => <span key={label}><span class="dot" style={{ background: color }} />{label.toLowerCase()} </span>)}
          </div>
          {month !== null && <div class="chips"><Chip on icon={<XIcon />} onClick={() => setPicked(null)}>{monthName(month)}</Chip></div>}
          {any && (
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
          )}
          {confirmed.length > 0 && (
            <>
              <div class="muted fine proceeds-sub">Confirmados</div>
              <ul class="rows">
                {confirmed.map((c) => (
                  <Fragment key={`${c.code}-${c.day}-${c.amount}-${c.typed?.id ?? c.perUnit}`}>
                    <li>
                      <span class="grow">
                        <strong>{c.code}</strong>
                        <span class="muted fine proceeds-line" data-tip={c.name ?? undefined}>
                          {c.estimated ? 'previsto para' : 'pagamento em'} {fullDay(c.day)} · {c.units.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} cotas × {brl(Math.round(c.perUnit), hidden)}
                        </span>
                      </span>
                      {c.computed !== null && Math.abs(c.computed - c.amount) > 2 && <Badge tone="warn" tip={`Pelos números do mercado seriam ${brl(c.computed, hidden)}. Vale o que você lançou.`}>valor difere</Badge>}
                      {c.typed !== null && <Badge tip={c.typed.amount === c.amount ? 'Igual ao que você lançou: contado uma vez só' : `Você lançou ${brl(c.typed.amount, hidden)}, o valor bruto. Vale o líquido.`}>lançado por você</Badge>}
                      {c.kind !== null && <Badge>{PROCEED_KIND[c.kind]}</Badge>}
                      <strong>{brl(c.amount, hidden)}</strong>
                      {c.typed !== null && actions(c.typed)}
                    </li>
                    {c.typed !== null && editor(c.typed)}
                  </Fragment>
                ))}
              </ul>
            </>
          )}
          {manual.length > 0 && (
            <>
              <div class="muted fine proceeds-sub">Lançados por você</div>
              <ul class="rows">
                {manual.map((e) => (
                  <Fragment key={e.id}>
                    <li>
                      <span class="grow">
                        <strong>{e.code}</strong>
                        <span class="muted fine proceeds-line" data-tip="Data estimada do pagamento">{fullDay(e.day)}</span>
                      </span>
                      {e.late && <Badge tone="warn" tip="A data passou e o provento ainda não apareceu numa conta que o app lê">atrasado</Badge>}
                      <Badge>{PROCEED_KIND[e.kind]}</Badge>
                      <strong>{brl(e.amount, hidden)}</strong>
                      {actions(e)}
                    </li>
                    {editor(e)}
                  </Fragment>
                ))}
              </ul>
            </>
          )}
          {any && (month === null || entries.length > 0) && <div class="muted fine proceeds-sub">Recebidos</div>}
          {any && month === null && <Seg value={mode} label="Ver proventos" options={[['assets', 'Por ativo'], ['payments', 'Pagamentos']]} onChange={(next) => setConfig({ ...config, view: next })} />}
          {any && (!byPayment ? (
            <ul class="rows">
              {data.assets.map((a) => (
                <li key={a.code ?? 'none'}>
                  <span class="grow clip" data-tip={a.name ?? undefined}>
                    <strong>{a.code}</strong>{a.name && <span class="muted"> {a.name}</span>}
                  </span>
                  {a.kinds.map((kind) => <Badge key={kind}>{PROCEED_KIND[kind]}</Badge>)}
                  {!a.held && <Badge tip="Não está mais na carteira">vendido</Badge>}
                  {a.yieldPct !== null && a.last12 > 0 && <Badge tone="good" tip="O que pagou em 12 meses sobre o valor de hoje">{signedPercent(a.yieldPct / 100)}</Badge>}
                  <span class="muted" data-tip="Último pagamento">{fullDay(a.lastDay)}</span>
                  <strong>{brl(a.last12 > 0 ? a.last12 : a.total, hidden)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <ul class="rows">
              {entries.map((e) => (
                <li key={e.id}>
                  <span class="muted">{fullDay(e.day)}</span>
                  <span class="grow clip" data-tip={e.description}>
                    <strong>{e.code ?? '—'}</strong> <span class="muted">{e.institution}</span>
                  </span>
                  <Badge>{PROCEED_KIND[e.kind]}</Badge>
                  <strong>{brl(e.amount, hidden)}</strong>
                </li>
              ))}
            </ul>
          ))}
          {mode === 'payments' && month === null && data.entryCount > data.entries.length && <div class="muted">Os {data.entries.length} mais recentes de {data.entryCount}.</div>}
        </>
      )}
    </Widget>
  );
}
