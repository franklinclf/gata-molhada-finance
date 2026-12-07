import type { ComponentChildren } from 'preact';
import { api } from '../api.ts';
import type { InvestmentsView, PositionRow } from '../api.ts';
import { Bars, PALETTE, StackBar } from '../charts.tsx';
import { brl, brlShort, monthName, percent } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';

/** "01/03/2031" from YYYY-MM-DD. */
const fullDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

const signed = (cents: number, hidden: boolean): string => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${brl(Math.abs(cents), hidden)}`;
const tone = (cents: number): string => (cents > 0 ? 'good-text' : cents < 0 ? 'bad-text' : '');

function Position({ p, hidden }: { p: PositionRow; hidden: boolean }) {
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
  const { data, error, loading } = useLoad(() => api.investments(), []);
  const frame = (body: ComponentChildren) =>
    embedded ? <>{body}</> : (
      <div class="page-body">
        <h1 class="page-title">Investimentos</h1>
        {body}
      </div>
    );
  if (error || (loading && !data)) return frame(<Loading error={error} />);
  if (!data) return null;
  const view = data;
  if (view.positions.length === 0 && view.cash === 0 && view.months.every((m) => m.applied === 0 && m.redeemed === 0 && m.yield === 0)) {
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

      {[...byInstitution].map(([institution, list]) => (
        <section class="panel" key={institution}>
          <h2>{institution}</h2>
          <ul class="rows">{list.map((p) => <Position key={p.id} p={p} hidden={hidden} />)}</ul>
        </section>
      ))}
    </>,
  );
}
