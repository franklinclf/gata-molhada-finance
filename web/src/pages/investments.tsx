import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { InvestmentsView, PositionRow } from '../api.ts';
import { Bars, DivergingBars, HBars, LineChart, PALETTE, Ring } from '../charts.tsx';
import { brl, brlShort, monthName, parseBrl, percent } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';

/** "01/03/2031" from YYYY-MM-DD. */
const fullDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

const signed = (cents: number, hidden: boolean): string => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${brl(Math.abs(cents), hidden)}`;
const tone = (cents: number): string => (cents > 0 ? 'good-text' : cents < 0 ? 'bad-text' : '');

type CostMode = 'avg' | 'total' | 'new';

/** The total cost in cents from what the owner typed, by the way they chose to say it. Null when the text is not a value. */
function costFromText(p: PositionRow, mode: CostMode, text: string): number | null {
  const typed = parseBrl(text);
  if (typed === null || typed <= 0) return null;
  const quantity = p.quantity ?? 0;
  if (mode === 'total' || quantity <= 0) return typed;
  if (mode === 'avg') return Math.round(typed * quantity);
  const added = quantity - (p.costQuantity ?? quantity);
  return p.cost !== null && added > 0 ? p.cost + Math.round(typed * added) : null;
}

const modeLabel: Record<CostMode, string> = { avg: 'Preço médio', total: 'Custo total', new: 'Preço das novas' };

/** Asks for what a position cost: the average price (what the broker's app shows), the total, or only the price of units bought since the cost was typed. */
function CostForm({ p, busy, onCost, onDone, cancellable = true, fixed }: { p: PositionRow; busy: boolean; onCost: (id: string, cost: number | null) => Promise<void>; onDone: () => void; cancellable?: boolean; fixed?: 'avg' | 'total' }) {
  const canNew = p.costStale && p.cost !== null && p.quantity !== null && p.costQuantity !== null && p.quantity > p.costQuantity;
  const [picked, setMode] = useState<CostMode>(canNew ? 'new' : p.quantity !== null && p.quantity > 0 ? 'avg' : 'total');
  const [text, setText] = useState('');
  const hasQuantity = p.quantity !== null && p.quantity > 0;
  const mode: CostMode = fixed !== undefined && !canNew ? (fixed === 'avg' && !hasQuantity ? 'total' : fixed) : picked;
  const modes: CostMode[] = fixed !== undefined && !canNew ? [] : [...(p.quantity !== null && p.quantity > 0 ? ['avg' as const] : []), 'total', ...(canNew ? ['new' as const] : [])];
  const cost = text.trim() === '' ? null : costFromText(p, mode, text);
  const save = async () => {
    if (cost === null) return;
    await onCost(p.id, cost);
    onDone();
  };
  return (
    <div class="inline-edit">
      {modes.length > 1 && (
        <span class="seg" role="group" aria-label="Como informar o custo">
          {modes.map((m) => (
            <button key={m} class={m === mode ? 'tab on' : 'tab'} aria-pressed={m === mode} onClick={() => setMode(m)}>{modeLabel[m]}</button>
          ))}
        </span>
      )}
      <input class="search" type="text" inputMode="decimal" aria-label={`${modeLabel[mode]} de ${p.name}`} placeholder={mode === 'total' ? 'Custo total, ex.: 1.250,00' : 'Por unidade, ex.: 9,85'} value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
      {cost !== null && mode !== 'total' && <span class="muted">Custo total: {brl(cost, false)}</span>}
      <button class="primary small" disabled={busy || cost === null} onClick={() => void save()}>Salvar</button>
      {cancellable && <button class="icon small" onClick={onDone}>Cancelar</button>}
    </div>
  );
}

function Position({ p, hidden, busy, onHide, onCost }: { p: PositionRow; hidden: boolean; busy: boolean; onHide: (id: string) => void; onCost: (id: string, cost: number | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  return (
    <li>
      <div class="grow">
        <div>
          {p.name} {p.stale && <span class="badge warn" data-tip={`Dados de ${fullDay(p.referenceDay!)}`}>desatualizada</span>}
        </div>
        <div class="muted position-meta">
          {[
            p.kind,
            p.quantity !== null ? `${p.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} un.` : null,
            p.purchaseDay ? `comprada em ${fullDay(p.purchaseDay)}` : null,
            p.dueDay ? `vence em ${fullDay(p.dueDay)}` : null,
          ].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div class="right">
        <strong>{brl(p.value, hidden)}</strong>
        {p.result !== null && p.cost !== null && (
          <div class={`muted ${tone(p.result)}`}>
            {signed(p.result, hidden)} ({p.result >= 0 ? '+' : '−'}{Math.abs(p.result / p.cost * 100).toFixed(1).replace('.', ',')}%)
          </div>
        )}
        {editing ? (
          <CostForm p={p} busy={busy} onCost={onCost} onDone={() => setEditing(false)} />
        ) : p.costFrom !== 'source' ? (
          <button class="link" disabled={busy} onClick={() => setEditing(true)}>
            {p.costFrom === 'owner' ? 'Corrigir custo' : 'Informar custo'}
          </button>
        ) : null}
        {p.costStale && !editing && <div class="muted warn-text">A quantidade mudou depois do custo informado.</div>}
        <button class="link" disabled={busy} onClick={() => onHide(p.id)}>
          Ocultar
        </button>
      </div>
    </li>
  );
}

function Goal({ view, hidden, onGoal, busy }: { view: InvestmentsView; hidden: boolean; onGoal: (goal: number | null) => Promise<void>; busy: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const now = view.months.at(-1);
  const goal = view.monthlyGoal;
  const save = async () => {
    const cents = text.trim() === '' ? null : parseBrl(text);
    if (text.trim() !== '' && (cents === null || cents <= 0)) return;
    await onGoal(cents);
    setEditing(false);
  };
  if (editing) {
    return (
      <div class="inline-edit">
        <input class="search" type="text" inputMode="decimal" aria-label="Meta de aporte por mês" placeholder="Valor por mês, ex.: 1.000,00" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
        <button class="primary small" disabled={busy} onClick={() => void save()}>Salvar</button>
        <button class="icon small" onClick={() => setEditing(false)}>Cancelar</button>
      </div>
    );
  }
  const edit = () => { setText(goal !== null ? (goal / 100).toFixed(2).replace('.', ',') : ''); setEditing(true); };
  if (goal === null || !now) return <button class="link" onClick={edit}>Definir meta de aporte por mês</button>;
  const share = Math.min(1, now.applied / goal);
  return (
    <div>
      <div>Meta do mês: {brl(now.applied, hidden)} de {brl(goal, hidden)} ({percent(now.applied / goal)})</div>
      <div class="meter" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${share * 100}%`, background: share >= 1 ? 'var(--good)' : 'var(--accent)' }} /></div>
      <button class="link" onClick={edit}>Mudar meta</button>
    </div>
  );
}

function Months({ view, hidden, onGoal, busy }: { view: InvestmentsView; hidden: boolean; onGoal: (goal: number | null) => Promise<void>; busy: boolean }) {
  const total = view.months.reduce((s, m) => ({ applied: s.applied + m.applied, redeemed: s.redeemed + m.redeemed, yield: s.yield + m.yield }), { applied: 0, redeemed: 0, yield: 0 });
  const any = total.applied > 0 || total.redeemed > 0 || total.yield > 0;
  if (!any) return <><p class="muted">Nenhuma aplicação, resgate ou rendimento nos últimos 12 meses.</p><Goal view={view} hidden={hidden} onGoal={onGoal} busy={busy} /></>;
  return (
    <>
      <Bars
        hidden={hidden}
        height={130}
        data={view.months.flatMap((m) => {
          const label = monthName(m.month).slice(0, 3);
          const tip = `${monthName(m.month)}: aplicado ${brl(m.applied, hidden)}, resgatado ${brl(m.redeemed, hidden)}, rendimento ${brl(m.yield, hidden)}`;
          return [
            { key: `${m.month}:a`, group: m.month, label, value: m.applied, color: 'var(--accent)', tip },
            { key: `${m.month}:r`, group: m.month, label: '', value: m.redeemed, color: PALETTE[2], tip },
            { key: `${m.month}:y`, group: m.month, label: '', value: m.yield, color: 'var(--good)', tip },
          ];
        })}
      />
      <div class="muted chart-legend">
        <span class="dot" style={{ background: 'var(--accent)' }} />aplicado<span class="dot" style={{ background: PALETTE[2] }} /> resgatado <span class="dot" style={{ background: 'var(--good)' }} /> rendimento
      </div>
      <div class="muted">
        Em 12 meses: {brl(total.applied, hidden)} aplicados, {brl(total.redeemed, hidden)} resgatados (líquido {signed(total.applied - total.redeemed, hidden)}) e {brl(total.yield, hidden)} em rendimentos recebidos.
      </div>
      <Goal view={view} hidden={hidden} onGoal={onGoal} busy={busy} />
    </>
  );
}

/** What the owner holds in investments, where it is, what is due soon, and the money that went in and out each month. */
export function InvestmentsPage({ hidden, embedded = false }: { hidden: boolean; embedded?: boolean }) {
  const { data, error, loading, reload } = useLoad(() => api.investments(), []);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [costMode, setCostMode] = useState<'avg' | 'total'>('avg');
  const frame = (body: ComponentChildren) =>
    embedded ? <>{body}</> : (
      <div class="page-body">
        <h1 class="page-title">Investimentos</h1>
        {body}
      </div>
    );
  const toggleHidden = async (ids: string[], hide: boolean) => {
    setBusy(true);
    setActionError(null);
    try {
      await Promise.all(ids.map((id) => api.setInvestmentHidden(id, hide)));
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  const saveCost = async (id: string, cost: number | null) => {
    setBusy(true);
    setActionError(null);
    try {
      await api.setInvestmentCost(id, cost);
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  const saveGoal = async (goal: number | null) => {
    setBusy(true);
    setActionError(null);
    try {
      await api.setInvestmentGoal(goal);
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  if (error || (loading && !data)) return frame(<Loading error={error} />);
  if (!data) return null;
  const view = data;
  if (view.positions.length === 0 && view.hiddenPositions.length === 0 && view.cash === 0 && view.months.every((m) => m.applied === 0 && m.redeemed === 0 && m.yield === 0)) {
    return frame(
      <section class="panel">
        {embedded && <h2>Investimentos</h2>}
        <p class="muted">Nenhum investimento encontrado. As posições vêm do Meu Pluggy quando o banco ou a corretora as informa. Para uma conta de corretora, marque Investimento em Ajustes &gt; Contas.</p>
      </section>,
    );
  }
  const byInstitution = new Map<string, PositionRow[]>();
  for (const p of view.positions) byInstitution.set(p.institution, [...(byInstitution.get(p.institution) ?? []), p]);
  const { cost, value, result, positions: counted } = view.withCost;
  const ranked = view.positions.filter((p) => p.result !== null && p.cost !== null && p.cost > 0).sort((a, b) => b.result! / b.cost! - a.result! / a.cost!);
  const net = view.months.reduce<number[]>((acc, m) => [...acc, (acc.at(-1) ?? 0) + m.applied - m.redeemed], []);
  const pending = view.positions.filter((p) => p.costFrom === null || p.costStale);
  return frame(
    <>
      {actionError && <div class="error" role="alert">{actionError}</div>}
      <div class="panel">
        <div class="big">{brl(view.total, hidden)}</div>
        <div class="muted">
          em {view.positions.length} {view.positions.length === 1 ? 'posição' : 'posições'}
          {view.cash > 0 && <> · mais {brl(view.cash, hidden)} em conta de investimento, esperando aplicação</>}
        </div>
        {counted > 0 && (
          <div class={tone(result)}>
            Resultado: {signed(result, hidden)} ({cost > 0 ? `${result >= 0 ? '+' : '−'}${Math.abs(result / cost * 100).toFixed(1).replace('.', ',')}%` : '—'}) sobre {brl(cost, hidden)} aplicados, nas {counted} {counted === 1 ? 'posição' : 'posições'} com custo informado
          </div>
        )}
        {view.withoutCost > 0 && <div class="note">{view.withoutCost} {view.withoutCost === 1 ? 'posição não tem' : 'posições não têm'} o custo informado pela fonte (comum em ações e fundos), então ficam fora do resultado.</div>}
        {view.stale && <div class="note" role="status">Algumas posições têm dados de mais de 45 dias, porque o Meu Pluggy às vezes atrasa a leitura da corretora. Elas estão marcadas como desatualizadas.</div>}
      </div>

      {pending.length > 0 && (
        <section class="panel">
          <div class="panel-head">
            <h2>Custos para informar</h2>
            <span class="seg" role="group" aria-label="Como informar o custo">
              <button class={costMode === 'avg' ? 'tab on' : 'tab'} aria-pressed={costMode === 'avg'} onClick={() => setCostMode('avg')}>Preço médio</button>
              <button class={costMode === 'total' ? 'tab on' : 'tab'} aria-pressed={costMode === 'total'} onClick={() => setCostMode('total')}>Custo total</button>
            </span>
          </div>
          <div class="muted">A corretora não envia o custo de ações e fundos, nem avisa quando você compra mais. Informe o preço médio que o app dela mostra, e o resultado de cada posição passa a aparecer.</div>
          <ul class="rows cost-list">
            {pending.map((p) => (
              <li key={p.id} class="cost-row">
                <div class="grow">
                  <div>{p.name}</div>
                  <div class="muted position-meta">{[p.institution, p.quantity !== null ? `${p.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} un.` : null, p.costStale ? 'quantidade mudou desde o último custo' : null].filter(Boolean).join(' · ')}</div>
                </div>
                <div class="cost-form">
                  <CostForm p={p} busy={busy} onCost={saveCost} onDone={() => undefined} cancellable={false} fixed={costMode} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div class="chart-grid">
        {view.byKind.length > 0 && (
          <section class="panel">
            <h2>Alocação</h2>
            <div class="alloc">
              <Ring size={150} segments={view.byKind.map((k, i) => ({ key: k.kind, value: k.value, color: PALETTE[i % PALETTE.length]!, tip: `${k.kind}\n${hidden ? '••••' : brl(k.value)} · ${percent(view.total > 0 ? k.value / view.total : 0)}` }))}>
                <span class="muted">Total</span>
                <strong>{brlShort(view.total, hidden)}</strong>
              </Ring>
              <ul class="rows">
                {view.byKind.map((k, i) => (
                  <li key={k.kind}>
                    <span class="dot" style={{ background: PALETTE[i % PALETTE.length] }} />
                    <span class="grow clip">{k.kind}</span>
                    <span class="muted">{percent(view.total > 0 ? k.value / view.total : 0)}</span>
                    <strong>{brl(k.value, hidden)}</strong>
                  </li>
                ))}
              </ul>
            </div>
            {view.byInstitution.length > 1 && (
              <>
                <h3>Por instituição</h3>
                <div class="alloc">
                  <Ring size={110} segments={view.byInstitution.map((i, n) => ({ key: i.institution, value: i.value, color: PALETTE[(n + 3) % PALETTE.length]!, tip: `${i.institution}\n${hidden ? '••••' : brl(i.value)} · ${percent(view.total > 0 ? i.value / view.total : 0)}` }))}>
                    <span class="muted">{view.byInstitution.length} instituições</span>
                  </Ring>
                  <ul class="rows">
                    {view.byInstitution.map((i, n) => (
                      <li key={i.institution}>
                        <span class="dot" style={{ background: PALETTE[(n + 3) % PALETTE.length] }} />
                        <span class="grow clip">{i.institution}</span>
                        <span class="muted">{percent(view.total > 0 ? i.value / view.total : 0)}</span>
                        <strong>{brl(i.value, hidden)}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </section>
        )}

        {view.positions.length > 1 && (
          <section class="panel">
            <h2>Concentração</h2>
            <h3>Por indexador</h3>
            <HBars rows={view.byIndexer.map((i, n) => ({ key: i.indexer, label: i.indexer, value: i.value, color: PALETTE[n % PALETTE.length], display: `${percent(view.total > 0 ? i.value / view.total : 0)} · ${brlShort(i.value, hidden)}`, tip: `${i.indexer}\n${hidden ? '••••' : brl(i.value)}` }))} />
            <h3>Maiores posições</h3>
            <HBars rows={view.top.slice(0, 5).map((t) => ({ key: t.id, label: t.name, value: t.share, display: percent(t.share), tip: `${t.name}\n${hidden ? '••••' : brl(t.value)}` }))} />
          </section>
        )}
      </div>

      {view.history.length >= 2 && (
        <section class="panel">
          <h2>Evolução</h2>
          <LineChart points={view.history.map((h) => h.total)} days={view.history.map((h) => h.day)} hidden={hidden} label="Investido" axis scale="fit" />
          <div class="muted chart-range with-axis">
            <span>{fullDay(view.history[0]!.day)}</span>
            <span>{fullDay(view.history.at(-1)!.day)}</span>
          </div>
          <div class="note">Valor das posições em cada dia em que o app as leu. O histórico começa no primeiro dia em que o app guardou as posições, porque as fontes só informam o valor de hoje.</div>
        </section>
      )}

      <section class="panel">
        <h2>Aplicações por mês</h2>
        <Months view={view} hidden={hidden} onGoal={saveGoal} busy={busy} />
      </section>

      <div class="chart-grid">
        {net.length >= 3 && net.some((n) => n !== 0) && (
          <section class="panel">
            <h2>Aporte líquido acumulado</h2>
            <LineChart points={net} days={view.months.map((m) => `${m.month}-01`)} hidden={hidden} label="Aporte líquido" axis scale="fit" />
            <div class="note">Soma de aplicações menos resgates, mês a mês, nos últimos 12 meses. Quando a linha sobe, você coloca mais do que tira.</div>
          </section>
        )}
        {ranked.length > 0 && (
          <section class="panel">
            <h2>Resultado por posição</h2>
            <DivergingBars rows={ranked.map((p) => ({ key: p.id, label: p.name, value: p.result! / p.cost!, display: `${p.result! >= 0 ? '+' : '−'}${Math.abs((p.result! / p.cost!) * 100).toFixed(1).replace('.', ',')}%`, tip: `${p.name}\n${hidden ? '••••' : signed(p.result!, false)} sobre ${hidden ? '••••' : brl(p.cost!)}` }))} />
            <div class="note">Só posições com custo conhecido. Informe o custo das demais no painel de custos.</div>
          </section>
        )}
        {view.ladder.length > 0 && (
          <section class="panel">
            <h2>Escada de vencimentos</h2>
            <Bars hidden={hidden} height={110} data={view.ladder.map((l) => ({ key: l.year, label: l.year, value: l.value, color: 'var(--chart-2)', tip: `${l.year}: ${hidden ? '••••' : brl(l.value)} em ${l.count} ${l.count === 1 ? 'posição' : 'posições'}` }))} />
            <div class="note">O quanto vence em cada ano, pelo valor de hoje. Mostra se o dinheiro está concentrado em um prazo só.</div>
          </section>
        )}
      </div>

      {view.maturities.length > 0 && (
        <section class="panel">
          <h2>Próximos vencimentos</h2>
          <ul class="rows">
            {view.maturities.slice(0, 6).map((m) => (
              <li key={m.id}>
                <span class="grow clip">{m.name}</span>
                <span class="muted">{fullDay(m.dueDay)}</span>
                <strong>{brlShort(m.value, hidden)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      {[...byInstitution].map(([institution, list]) => {
        const staleIds = list.filter((p) => p.stale).map((p) => p.id);
        return (
          <section class="panel" key={institution}>
            <div class="row-head">
              <h2>{institution}</h2>
              {staleIds.length > 0 && (
                <button class="link" disabled={busy} onClick={() => void toggleHidden(staleIds, true)}>
                  Ocultar desatualizadas
                </button>
              )}
            </div>
            <ul class="rows">{list.map((p) => <Position key={p.id} p={p} hidden={hidden} busy={busy} onHide={(id) => void toggleHidden([id], true)} onCost={saveCost} />)}</ul>
          </section>
        );
      })}

      {view.hiddenPositions.length > 0 && (
        <details class="panel">
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Posições ocultas ({view.hiddenPositions.length})</summary>
          <p class="muted">Posições ocultas ficam fora dos totais, gráficos e patrimônio mesmo após novos syncs.</p>
          <ul class="rows">
            {view.hiddenPositions.map((p) => (
              <li key={p.id}>
                <div class="grow">
                  <div class="muted">
                    {p.institution} · {p.name}
                  </div>
                  <div class="muted position-meta">
                    {[p.kind, p.referenceDay ? `dados de ${fullDay(p.referenceDay)}` : null].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <div class="right">
                  <strong class="muted">{brl(p.value, hidden)}</strong>
                  <button class="link" disabled={busy} onClick={() => void toggleHidden([p.id], false)}>
                    Mostrar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>,
  );
}
