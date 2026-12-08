import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { InvestmentsView, PositionRow } from '../api.ts';
import { Bars, LineChart, PALETTE, StackBar } from '../charts.tsx';
import { brl, brlShort, monthName, parseBrl, percent } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';

/** "01/03/2031" from YYYY-MM-DD. */
const fullDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

const signed = (cents: number, hidden: boolean): string => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${brl(Math.abs(cents), hidden)}`;
const tone = (cents: number): string => (cents > 0 ? 'good-text' : cents < 0 ? 'bad-text' : '');

function Position({ p, hidden, busy, onHide, onCost }: { p: PositionRow; hidden: boolean; busy: boolean; onHide: (id: string) => void; onCost: (id: string, cost: number | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const save = async () => {
    const cents = text.trim() === '' ? null : parseBrl(text);
    if (text.trim() !== '' && cents === null) return;
    await onCost(p.id, cents);
    setEditing(false);
  };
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
          <div class="inline-edit">
            <input type="text" inputMode="decimal" aria-label={`Quanto você pagou em ${p.name}`} placeholder="Custo total, ex.: 1.250,00" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
            <button class="link" disabled={busy} onClick={() => void save()}>Salvar</button>
            <button class="link" onClick={() => setEditing(false)}>Cancelar</button>
          </div>
        ) : p.costFrom !== 'source' ? (
          <button class="link" disabled={busy} onClick={() => { setText(p.cost !== null ? (p.cost / 100).toFixed(2).replace('.', ',') : ''); setEditing(true); }}>
            {p.costFrom === 'owner' ? 'Corrigir custo' : 'Informar custo'}
          </button>
        ) : null}
        <button class="link" disabled={busy} onClick={() => onHide(p.id)}>
          Ocultar
        </button>
      </div>
    </li>
  );
}

function Months({ view, hidden }: { view: InvestmentsView; hidden: boolean }) {
  const total = view.months.reduce((s, m) => ({ applied: s.applied + m.applied, redeemed: s.redeemed + m.redeemed, yield: s.yield + m.yield }), { applied: 0, redeemed: 0, yield: 0 });
  const any = total.applied > 0 || total.redeemed > 0 || total.yield > 0;
  if (!any) return <p class="muted">Nenhuma aplicação, resgate ou rendimento nos últimos 12 meses.</p>;
  return (
    <>
      <Bars
        hidden={hidden}
        height={120}
        valueOnSelected
        data={view.months.map((m) => ({ key: m.month, label: monthName(m.month).slice(0, 3), value: m.applied, tip: `${monthName(m.month)}: aplicado ${brl(m.applied, hidden)}, resgatado ${brl(m.redeemed, hidden)}, rendimento ${brl(m.yield, hidden)}` }))}
      />
      <div class="muted">
        Em 12 meses: {brl(total.applied, hidden)} aplicados, {brl(total.redeemed, hidden)} resgatados (líquido {signed(total.applied - total.redeemed, hidden)}) e {brl(total.yield, hidden)} em rendimentos recebidos.
      </div>
    </>
  );
}

/** What the owner holds in investments, where it is, what is due soon, and the money that went in and out each month. */
export function InvestmentsPage({ hidden, embedded = false }: { hidden: boolean; embedded?: boolean }) {
  const { data, error, loading, reload } = useLoad(() => api.investments(), []);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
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

      {view.byKind.length > 0 && (
        <section class="panel">
          <h2>Divisão</h2>
          <StackBar parts={view.byKind.map((k, i) => ({ value: k.value, color: PALETTE[i % PALETTE.length]!, label: `${k.kind}: ${brl(k.value, hidden)}` }))} />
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
        </section>
      )}

      {view.positions.length > 1 && (
        <section class="panel">
          <h2>Concentração</h2>
          <ul class="rows">
            {view.byIndexer.map((i) => (
              <li key={i.indexer}>
                <span class="grow clip">{i.indexer}</span>
                <span class="muted">{percent(view.total > 0 ? i.value / view.total : 0)}</span>
                <strong>{brl(i.value, hidden)}</strong>
              </li>
            ))}
          </ul>
          <div class="muted">Maiores posições: {view.top.slice(0, 3).map((t) => `${t.name} (${percent(t.share)})`).join(', ')}.</div>
        </section>
      )}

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
        <Months view={view} hidden={hidden} />
      </section>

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
