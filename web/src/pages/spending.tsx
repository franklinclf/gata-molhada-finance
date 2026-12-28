import { Fragment, type ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Info } from '../Info.tsx';
import { api } from '../api.ts';
import type { CompareView, SpendingView } from '../api.ts';
import { Bars, LineChart, Meter, Ring } from '../charts.tsx';
import { brl, count, cumulative, dayMonth, lastMonths, monthBounds, monthName, plural, signedBrl, sumByMonth } from '../format.ts';
import { shareLabel } from '../grid.ts';
import { useLoad } from '../hooks.ts';
import { DateRangePicker } from '../DateRangePicker.tsx';
import { monthRange } from '../month-range.ts';
import { patchParams, type Route } from '../router.ts';
import { localDay } from '../format.ts';
import { CHART_SLOTS, chartColor } from '../theme.ts';
import { Go, Loading, ScrollX, TxRow } from '../ui.tsx';
import { CHANGES_SHOWN, deltaChip, nameList, trendBadge, trendChange } from './page-logic.ts';

/** What a category (or merchant) is made of: the individual transactions, loaded when the row is opened. */
function Members({ name, by, from, to, hidden }: { name: string; by: 'category' | 'merchant'; from: string; to: string; hidden: boolean }) {
  const query = new URLSearchParams({ from, to, netSpending: 'true', sort: 'amount_desc', limit: '15' });
  query.set(by === 'category' ? 'category' : 'merchant', name);
  const { data, error } = useLoad(() => api.explore(query), [name, by, from, to]);
  if (!data) return <Loading error={error} />;
  return (
    <div class="members">
      <ul class="rows tall tx-list">
        {data.items.map((t) => (
          <TxRow key={t.id} t={t} hidden={hidden} onOpen={(id) => patchParams({ tx: id })} />
        ))}
      </ul>
      <Go page="transactions" params={Object.fromEntries(query)}>
        Ver {data.total > 15 ? `as ${data.total}` : 'todas'} em Transações
      </Go>
    </div>
  );
}

interface Row {
  name: string;
  amount: number;
  count: number;
  share: number;
  /** The categories inside a group, when the row is a group of two or more. */
  children: Row[];
}

/** Puts the categories of one group together. A category with no group stands alone. */
function groupRows(groups: SpendingView['groups']): Row[] {
  const byName = new Map<string, Row>();
  for (const g of groups) {
    const key = g.parent ?? g.name;
    const row = byName.get(key) ?? { name: key, amount: 0, count: 0, share: 0, children: [] };
    row.amount += g.amount;
    row.count += g.count;
    row.share += g.share;
    if (g.parent !== null) row.children.push({ name: g.name, amount: g.amount, count: g.count, share: g.share, children: [] });
    byName.set(key, row);
  }
  return [...byName.values()].sort((a, b) => b.amount - a.amount);
}

/** "1 compra", "2 compras". */
const purchases = (n: number): string => `${count(n)} ${plural(n, 'compra', 'compras')}`;

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** The same shape for every figure that says how much something moved: a pill with a tone (red rose, green fell) and the longer reading in its tip. */
function Chip({ tone, tip, children }: { tone: 'bad' | 'good' | 'warn' | 'muted' | 'info'; tip?: string; children: ComponentChildren }) {
  return (
    <span class={`badge ${tone}`} data-tip={tip}>
      {children}
    </span>
  );
}

/**
 * The month so far against the same days of the month before and against the closed months: one row per change, each with its figure as
 * a chip. The rule of the comparison is in the "i". Only the first few rows show; the rest opens with "Ver mais".
 */
function Changes({ month, today, hidden }: { month: string; today: string; hidden: boolean }) {
  const [all, setAll] = useState(false);
  const { data, error } = useLoad(() => api.spendingCompare(month), [month], 300_000);
  if (!data) return <Loading error={error} />;
  const c: CompareView = data;
  const prevName = monthName(c.previous.from.slice(0, 7));
  const thisMonth = c.month === today.slice(0, 7);
  const days = thisMonth ? `Até o dia ${Number(c.to.slice(8, 10))}` : `Em ${monthName(c.month)}`;
  const link = (extra: Record<string, string>) => ({ from: c.from, to: c.to, netSpending: 'true', ...extra });
  const nothing = c.total.current === 0 && c.total.previous === 0;
  const money = (cents: number) => brl(cents, hidden);

  const rows: Array<{ key: string; node: ComponentChildren }> = [];
  const vsPrevious = c.total.previous > 0 ? deltaChip(c.total.delta, hidden) : null;
  const vsAverage = c.total.average !== null && c.total.deltaAverage !== null ? deltaChip(c.total.deltaAverage, hidden) : null;
  rows.push({
    key: 'total',
    node: (
      <li class="change-row">
        <div class="change-main">
          <span class="change-name">{days}</span>
          <strong class="change-amount">{money(c.total.current)}</strong>
        </div>
        <div class="change-side">
          {vsPrevious ? (
            <Chip tone={vsPrevious.tone} tip={`Contra o mesmo trecho de ${prevName}: ${money(c.total.previous)}`}>
              {vsPrevious.text} vs {prevName}
            </Chip>
          ) : (
            <Chip tone="muted" tip={`Em ${prevName} não houve gastos nesse trecho`}>sem gastos em {prevName}</Chip>
          )}
          {vsAverage && (
            <Chip tone={vsAverage.tone} tip={`Média dos ${c.baselineMonths.length === 1 ? 'último mês fechado' : `últimos ${c.baselineMonths.length} meses fechados`} nesse trecho: ${money(c.total.average!)}`}>
              {vsAverage.text} vs média
            </Chip>
          )}
        </div>
      </li>
    ),
  });
  for (const d of c.drivers) {
    rows.push({
      key: `driver:${d.category}`,
      node: (
        <li class="change-row">
          <div class="change-main">
            <Go class="change-name clip" page="transactions" params={link({ category: d.category })}>
              {d.category}
            </Go>
            {d.merchants.length > 0 && (
              <span class="change-sub clip">
                por{' '}
                {d.merchants.slice(0, 2).map((m, i) => (
                  <span key={m.name}>
                    {i > 0 && ', '}
                    <Go page="transactions" params={link({ merchant: m.name })}>
                      {m.name}
                    </Go>
                  </span>
                ))}
              </span>
            )}
          </div>
          <div class="change-side">
            <Chip tone="bad" tip={`Subiu contra o mesmo trecho de ${prevName}${d.merchants.length > 0 ? `\n${d.merchants.map((m) => `${m.name} ${signedBrl(m.delta, hidden)}`).join('\n')}` : ''}`}>
              {signedBrl(d.delta, hidden)}
            </Chip>
          </div>
        </li>
      ),
    });
  }
  if (c.drivers.length === 0) {
    rows.push({
      key: 'no-drivers',
      node: (
        <li class="change-row">
          <span class="change-sub">Nenhuma categoria gastou mais que no mesmo trecho de {prevName}.</span>
        </li>
      ),
    });
  }
  if (c.newMerchants.length > 0) {
    const sum = c.newMerchants.reduce((total, m) => total + m.amount, 0);
    rows.push({
      key: 'new',
      node: (
        <li class="change-row">
          <div class="change-main">
            <span class="change-name">{plural(c.newMerchants.length, 'Estabelecimento novo', 'Estabelecimentos novos')}</span>
            <span class="change-sub clip">
              {c.newMerchants.slice(0, 3).map((m, i) => (
                <span key={m.name}>
                  {i > 0 && ', '}
                  <Go page="transactions" params={link({ merchant: m.name })}>
                    {m.name}
                  </Go>
                </span>
              ))}
              {c.newMerchants.length > 3 && ` e mais ${c.newMerchants.length - 3}`}
            </span>
          </div>
          <div class="change-side">
            <Chip tone="muted" tip={c.newMerchants.map((m) => `${m.name} ${money(m.amount)}`).join('\n')}>
              {money(sum)}
            </Chip>
          </div>
        </li>
      ),
    });
  }
  for (const b of c.bigPurchases) {
    rows.push({
      key: `big:${b.id}`,
      node: (
        <li class="change-row">
          <div class="change-main">
            <span class="change-name clip">
              Compra grande:{' '}
              <Go page="transactions" params={link({ merchant: b.merchant })}>
                {b.merchant}
              </Go>
            </span>
            <span class="change-sub">
              {money(b.amount)} em {dayMonth(b.day)}
            </span>
          </div>
          <div class="change-side">
            <Chip tone="warn" tip={`O valor usual é ${money(b.usual)}`}>
              {String(b.times).replace('.', ',')}× o usual
            </Chip>
          </div>
        </li>
      ),
    });
  }
  const shown = all ? rows : rows.slice(0, CHANGES_SHOWN);
  return (
    <section class="panel changes">
      <div class="panel-head">
        <h2>{thisMonth ? 'O que mudou neste mês' : `O que mudou em ${monthName(c.month)}`}</h2>
        <Info label="Como a comparação é feita" tip="Compara os mesmos dias de cada mês, pela data da compra. Vermelho é gasto maior, verde é menor. A média usa os meses fechados antes deste." />
      </div>
      {nothing ? (
        <div class="muted">Ainda não há gastos para comparar neste trecho.</div>
      ) : (
        <>
          <ul class="change-list">
            {shown.map((r) => (
              <Fragment key={r.key}>{r.node}</Fragment>
            ))}
          </ul>
          {rows.length > CHANGES_SHOWN && (
            <button type="button" class="link change-more" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'Ver menos' : `Ver mais (${rows.length - CHANGES_SHOWN})`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

const TABS: Array<{ view: 'group' | 'category' | 'merchant' | 'trend'; label: string; by: string | null }> = [
  { view: 'group', label: 'Grupos', by: null },
  { view: 'category', label: 'Categorias', by: 'category' },
  { view: 'merchant', label: 'Estabelecimentos', by: 'merchant' },
  { view: 'trend', label: 'Tendência', by: 'trend' },
];

export function SpendingPage({ route, now, hidden }: { route: Route; now: Date; hidden: boolean }) {
  const today = localDay(now.toISOString());
  const month = monthRange(today.slice(0, 7), today);
  const from = route.params.get('from') ?? month.from;
  const to = route.params.get('to') ?? month.to;
  const view = route.params.get('by') === 'merchant' ? 'merchant' : route.params.get('by') === 'category' ? 'category' : route.params.get('by') === 'trend' ? 'trend' : 'group';
  const by = view === 'merchant' ? 'merchant' : 'category';
  const trend = useLoad(() => (view === 'trend' ? api.spendingTrend(6) : Promise.resolve(null)), [view]);
  const [open, setOpen] = useState<string | null>(null);
  const [openChild, setOpenChild] = useState<string | null>(null);
  const { data, error, loading } = useLoad(() => api.spending(from, to, by), [from, to, by]);
  const months = lastMonths(today, 12);
  const year = useLoad(() => api.spending(`${months[0]}-01`, today, 'category'), [today]);
  const perMonth = new Map(months.map((m) => [m, 0]));
  for (const row of sumByMonth(year.data?.daily ?? [])) perMonth.set(row.month, row.amount);
  const selectedMonth = from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === monthBounds(from.slice(0, 7), today).to ? from.slice(0, 7) : null;
  // The tab row scrolls sideways on a phone: the tab in use is kept in view.
  useEffect(() => {
    document.querySelector('.spending-tabs .tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view]);

  const rows: Row[] = data ? (view === 'group' ? groupRows(data.groups) : data.groups.map((g) => ({ ...g, children: [] }))) : [];
  const picked = rows.find((r) => r.name === open) ?? null;
  // The ring draws the first slots; what is left is one grey slice, so a long list of merchants does not become a hundred slivers.
  const ringRows = rows.slice(0, CHART_SLOTS);
  const rest = rows.slice(CHART_SLOTS).reduce((sum, r) => sum + r.amount, 0);
  const noun = view === 'group' ? plural(rows.length, 'grupo', 'grupos') : view === 'category' ? plural(rows.length, 'categoria', 'categorias') : plural(rows.length, 'estabelecimento', 'estabelecimentos');
  return (
    <div class="page-body">
      <h1 class="page-title">Gastos</h1>
      {/* The period row keeps its place on every tab so the tabs below do not jump; the trend always covers the last six months, so it is off there. */}
      <div class={view === 'trend' ? 'period-slot off' : 'period-slot'} inert={view === 'trend'} data-tip={view === 'trend' ? 'A tendência mostra sempre os últimos 6 meses' : undefined}>
        <DateRangePicker arrows from={from} to={to} now={now} onChange={(r) => patchParams({ from: r.from ?? month.from, to: r.to ?? month.to })} />
      </div>
      <ScrollX row fade="var(--bg)" class="spending-tabs">
        {TABS.map((t) => (
          <button key={t.view} class={view === t.view ? 'tab on' : 'tab'} onClick={() => patchParams({ by: t.by })}>
            {t.label}
          </button>
        ))}
      </ScrollX>
      {view === 'trend' ? (
        !trend.data ? (
          <Loading error={trend.error} />
        ) : (
          <section class="panel trend-panel">
            <div class="panel-head">
              <h2>Gasto por categoria nos últimos {trend.data.months.length} meses</h2>
              <Info
                label="Como ler a tendência"
                tip={`De ${monthName(trend.data.months[0]!)} a ${monthName(trend.data.months.at(-1)!)}; o último ponto do gráfico é o mês em andamento, que ainda não terminou.\nO selo ao lado do nome compara este mês com a média dos meses fechados: a seta para cima só aparece quando passou da média, e "novo" é uma categoria sem gasto nesses meses.\nO número pequeno abaixo do valor deste mês compara com o mês passado inteiro. Só uma alta é destacada, porque o mês em andamento ainda não acabou.\nO gráfico de cada categoria começa em zero.`}
              />
            </div>
            <ul class="trend-grid">
              {trend.data.rows.map((r) => {
                // The current month is partial, so being under the average of whole months says nothing yet; only a rise is a signal.
                const badge = trendBadge(r.current, r.average);
                // The month before the current one, when the data goes back that far.
                const previous = r.points.length >= 2 ? r.points.at(-2)! : null;
                const change = trendChange(r.current, previous, hidden);
                return (
                  <li key={r.name} class="trend-card">
                    <div class="trend-name">
                      <Go class="clip" page="transactions" params={{ category: r.name, from: `${today.slice(0, 7)}-01`, to: today, netSpending: 'true' }}>
                        {r.name}
                      </Go>
                      {badge && (
                        <span class={`badge ${badge.tone}`} data-tip={badge.tone === 'info' ? 'Sem gasto nos meses fechados' : `Este mês contra a média dos meses fechados: ${brl(r.average, hidden)}`}>
                          {badge.text}
                        </span>
                      )}
                      <span class="trend-group muted clip">{r.parent ?? 'Sem grupo'}</span>
                    </div>
                    <div class="trend-chart">
                      <LineChart points={r.points} hidden={hidden} days={(trend.data?.months ?? []).map((m) => `${m}-01`)} label={r.name} height={64} />
                    </div>
                    <div class="trend-stats">
                      <div>
                        <span class="muted">Este mês</span>
                        <strong>{brl(r.current, hidden)}</strong>
                        {change && (
                          <small class={change.rising ? 'trend-delta bad-text' : 'trend-delta muted'} data-tip={`Contra o mês passado inteiro${previous === null ? '' : `: ${brl(previous, hidden)}`}`}>
                            {change.text}
                          </small>
                        )}
                      </div>
                      <div>
                        <span class="muted">Média</span>
                        <span>{brl(r.average, hidden)}</span>
                      </div>
                      <div>
                        <span class="muted">Mês passado</span>
                        <span>{previous === null ? '—' : brl(previous, hidden)}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )
      ) : error || (loading && !data) ? (
        <Loading error={error} />
      ) : data ? (
        <>
          <div class="chart-grid">
            <div class="panel">
              <div class="big">{brl(data.total, hidden)}</div>
              <div class="muted">
                {count(rows.length)} {noun}{' '}
                <Info
                  label="Como o gasto é contado"
                  tip={`Compras no cartão entram na data da compra.${data.creditsNotListed > 0 ? `\nJá descontados ${brl(data.creditsNotListed, hidden)} em estornos.` : ''}`}
                />
              </div>
              <LineChart axis points={cumulative(data.daily, data.from, data.to)} hidden={hidden} days={daysBetween(data.from, data.to)} />
              <div class="muted chart-range with-axis">
                <span>{dayMonth(data.from)}</span>
                <span>{dayMonth(data.to)}</span>
              </div>
            </div>
            <div class="panel year-bars">
              <div class="panel-head">
                <h3>Últimos 12 meses</h3>
                <Info label="Como ler as barras" tip="Clique em uma barra para ver só aquele mês. Passe o mouse ou toque para ver o valor exato." />
              </div>
              {/* Until the year is back, bars would draw zero months as if they were facts. */}
              {year.data ? (
                <Bars
                  compact
                  hidden={hidden}
                  height={140}
                  valueOnSelected
                  selected={selectedMonth}
                  onSelect={(m) => patchParams(monthBounds(m, today))}
                  data={months.map((m) => ({ key: m, label: monthName(m).slice(0, 3), value: perMonth.get(m) ?? 0, tip: `${monthName(m)}: ${hidden ? '••••' : brl(perMonth.get(m) ?? 0)}` }))}
                />
              ) : (
                <Loading error={year.error} />
              )}
            </div>
          </div>
          <Changes month={selectedMonth ?? today.slice(0, 7)} today={today} hidden={hidden} />
          <div class="panel split top">
            <Ring
              size={170}
              selected={open}
              onSelect={(k) => setOpen(open === k ? null : k)}
              segments={[
                ...ringRows.map((g, i) => ({ key: g.name, value: g.amount, color: chartColor(i), tip: `${g.name}\n${hidden ? '••••' : brl(g.amount)} · ${shareLabel(g.share)}` })),
                ...(rest > 0 ? [{ value: rest, color: 'var(--muted)', tip: `Outros\n${hidden ? '••••' : brl(rest)}` }] : []),
              ]}
            >
              <span class="ring-label">{picked ? picked.name : 'Total'}</span>
              <strong class="ring-total">{brl(picked ? picked.amount : data.total, hidden)}</strong>
            </Ring>
            <ul class="rows grow big-rows">
              {rows.map((g, i) => (
                <li key={g.name} class="expandable">
                  <button class="row-btn grp-btn" onClick={() => setOpen(open === g.name ? null : g.name)} aria-expanded={open === g.name}>
                    <span class="swatch" style={{ background: chartColor(i) }} />
                    <span class="grp-name clip" data-tip={g.name}>{g.name}</span>
                    <span class="grp-bar" aria-hidden="true">
                      <Meter fraction={rows[0]!.amount > 0 ? g.amount / rows[0]!.amount : 0} color={chartColor(i)} />
                    </span>
                    <span class="grp-meta muted">{purchases(g.count)} · {shareLabel(g.share)}</span>
                    <strong class="grp-amount">{brl(g.amount, hidden)}</strong>
                    <span class="grp-caret" aria-hidden="true">{open === g.name ? '▾' : '▸'}</span>
                  </button>
                  {open === g.name && g.children.length === 0 && <Members name={g.name} by={by} from={from} to={to} hidden={hidden} />}
                  {open === g.name && g.children.length > 0 && (
                    <ul class="rows sub-rows">
                      {g.children.map((c) => (
                        <li key={c.name} class="expandable">
                          <button class="row-btn grp-btn sub" onClick={() => setOpenChild(openChild === c.name ? null : c.name)} aria-expanded={openChild === c.name}>
                            <span class="grp-name clip" data-tip={c.name}>{c.name}</span>
                            <span class="grp-bar" aria-hidden="true">
                              <Meter fraction={g.amount > 0 ? c.amount / g.amount : 0} color={chartColor(i)} />
                            </span>
                            <span class="grp-meta muted">{purchases(c.count)} · {shareLabel(c.amount / g.amount)}</span>
                            <strong class="grp-amount">{brl(c.amount, hidden)}</strong>
                            <span class="grp-caret" aria-hidden="true">{openChild === c.name ? '▾' : '▸'}</span>
                          </button>
                          {openChild === c.name && <Members name={c.name} by="category" from={from} to={to} hidden={hidden} />}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}
