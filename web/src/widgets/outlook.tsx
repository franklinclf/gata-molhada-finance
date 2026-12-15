import { api, type OutlookView } from '../api.ts';
import { brl, dayMonth } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { hrefFor } from '../router.ts';
import { Go } from '../ui.tsx';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

type Event = OutlookView['timeline'][number];

/** The headline: what is left in the account at the end of the month, and what it means. */
function freeNote(data: OutlookView, hidden: boolean): string {
  if (data.free.value < 0) return 'Não cobre o que vence no mês';
  if (data.free.perDay !== null) return `${brl(data.free.perDay, hidden)} por dia, nos ${data.daysLeft} ${data.daysLeft === 1 ? 'dia' : 'dias'} que faltam`;
  return 'Nada sobra depois do que vence';
}

/** The sums behind the free amount, each one saying where it comes from. */
export function OutlookFacts({ data, hidden }: { data: OutlookView; hidden: boolean }) {
  return (
    <dl class="facts inline" title={data.free.explain}>
      <dt>Saldo nas contas hoje</dt>
      <dd>{brl(data.balance, hidden)}</dd>
      {data.heldFree > 0 && (
        <>
          <dt title="Dinheiro que o banco guarda fora do saldo (cofrinho) e que você pode resgatar na hora. Dá para tirar do cálculo em Ajustes > Contas e cartões.">Cofrinhos de resgate imediato</dt>
          <dd>+ {brl(data.heldFree, hidden)}</dd>
        </>
      )}
      <dt title={data.expectedIn.explain}>{data.expectedIn.source === 'none' ? 'Entradas esperadas (sem renda para estimar)' : 'Entradas que ainda chegam no mês'}</dt>
      <dd>{data.expectedIn.source === 'none' ? '—' : `+ ${brl(data.expectedIn.total, hidden)}`}</dd>
      <dt title={data.dueOut.explain}>Faturas que vencem até o fim do mês</dt>
      <dd>− {brl(data.dueOut.bills, hidden)}</dd>
      {data.dueOut.recurring > 0 && (
        <>
          <dt title={data.dueOut.explain}>Contas fixas que faltam no mês</dt>
          <dd>− {brl(data.dueOut.recurring, hidden)}</dd>
        </>
      )}
      {data.dueOut.commitments > 0 && (
        <>
          <dt title="Pagamentos que você cadastrou em Calendário > Compromissos e que ainda não apareceram na conta.">Compromissos que faltam no mês</dt>
          <dd>− {brl(data.dueOut.commitments, hidden)}</dd>
        </>
      )}
      <dt>
        <strong>Livre para gastar no fim do mês</strong>
      </dt>
      <dd>
        <strong class={data.free.value < 0 ? 'bad-text' : ''}>{brl(data.free.value, hidden)}</strong>
      </dd>
      <dt title={data.free.safe.explain}>Livre respeitando as datas (menor saldo do mês)</dt>
      <dd class={data.free.safe.value < 0 ? 'bad-text' : ''}>{brl(data.free.safe.value, hidden)}</dd>
    </dl>
  );
}

function rowLabel(e: Event): string {
  return e.direction === 'in' ? 'entrada' : e.kind === 'bill' ? 'fatura' : e.kind === 'commitment' ? 'compromisso' : 'conta';
}

/** Dated list of what comes next, with the balance projected after each one. A payment the balance does not cover is marked. */
export function OutlookTimeline({ data, hidden, limit, detail = false, linkMore = false }: { data: OutlookView; hidden: boolean; limit: number; detail?: boolean; linkMore?: boolean }) {
  const items = data.timeline.slice(0, limit);
  if (items.length === 0) return <div class="empty">Nenhum vencimento esperado nos próximos dias.</div>;
  // What is cut from the list still counts in the free amount when it is an outflow inside the month: say so, with the sum.
  const cut = data.timeline.slice(limit).filter((e) => e.direction === 'out' && !e.afterMonth);
  const cutTotal = cut.reduce((s, e) => s + e.amount, 0);
  return (
    <>
      <ul class="rows outlook-rows">
        {items.map((e, i) => (
          <li key={`${e.day}-${e.name}-${i}`} class={e.covered ? 'outlook-row' : 'outlook-row short'}>
            <span class="muted outlook-day">{dayMonth(e.day)}</span>
            <span class="grow clip outlook-name">
              {e.name}
              {e.late && <span class="badge bad">{e.direction === 'out' ? 'vencida' : 'atrasada'}</span>}
              {!e.covered && <span class="badge bad">não cobre</span>}
              {e.estimate && <span class="badge">estimado</span>}
              {e.afterMonth && <span class="badge">próximo mês</span>}
              {e.note && <small class="muted outlook-origin outlook-note">{e.note}</small>}
              {detail && <small class="muted outlook-origin">{e.origin}</small>}
              {/* A detected income only knows the day the bank posted it; the owner can say the real payment day. */}
              {e.direction === 'in' && data.expectedIn.source === 'recurring' && (
                <small class="outlook-origin">
                  <Go page="accounts" params={{ renda: '1', nome: e.name, valor: String(e.amount), dia: /dia (\d+)/.exec(e.origin)?.[1] ?? String(Number(e.day.slice(8, 10))) }}>
                    Corrigir dia ou valor
                  </Go>
                </small>
              )}
            </span>
            <span class="outlook-amount">
              <strong class={e.direction === 'in' ? 'good-text' : ''}>
                {e.direction === 'in' ? '+' : '−'}
                {brl(e.amount, hidden)}
              </strong>
              <small class={e.covered ? 'muted' : 'bad-text'} title={`Saldo projetado depois de ${rowLabel(e)}`}>
                {e.covered ? `saldo ${brl(e.balanceAfter, hidden)}` : `faltam ${brl(e.shortfall, hidden)}`}
              </small>
            </span>
          </li>
        ))}
      </ul>
      {cut.length > 0 && (
        <div class="muted outlook-more">
          + {cut.length} {cut.length === 1 ? 'vencimento' : 'vencimentos'} ({brl(cutTotal, hidden)}){' · '}
          {linkMore && <a href={hrefFor('accounts')}>Ver em Contas</a>}
        </div>
      )}
    </>
  );
}

/** How much of the monthly income is already taken by installments, subscriptions and fixed bills. */
export function OutlookCommitted({ data, hidden }: { data: OutlookView; hidden: boolean }) {
  const c = data.committed;
  return (
    <div class="outlook-committed">
      <h3 class="outlook-sub">Renda comprometida</h3>
      {c.share === null ? (
        <div class="muted" data-tip={c.income.explain}>Compromissos: {brl(c.total, hidden)} por mês</div>
      ) : (
        <div class="muted">
          {Math.round(c.share * 100)}% de {brl(c.income.amount ?? 0, hidden)} {c.income.source === 'registered' ? '(renda cadastrada)' : '(estimada pelas suas entradas)'}
        </div>
      )}
      <dl class="facts inline" title={c.explain}>
        <dt>Parcelas do mês ({c.installmentCount})</dt>
        <dd>{brl(c.installments, hidden)}</dd>
        <dt>Assinaturas ({c.subscriptionCount})</dt>
        <dd>{brl(c.subscriptions, hidden)}</dd>
        <dt>Fixos que se repetem ({c.fixedCount})</dt>
        <dd>{brl(c.fixed, hidden)}</dd>
      </dl>
    </div>
  );
}

/** The month so far: how much can be spent until it ends, what falls due next, and the balance along the way. */
export function OutlookWidget({ now, hidden, size }: WidgetProps) {
  const { data, error, loading } = useLoad(() => api.outlook(), [], 120_000);
  return (
    <Widget
      title="Mês em curso"
      to={{ page: 'accounts' }}
      asOf={data?.oldestDataAt}
      now={now}
      loading={loading && !data}
      error={error}
      head={
        data && (
          <>
            <div class="muted">Livre para gastar até {dayMonth(data.monthEnd)}</div>
            <div class={data.free.value < 0 ? 'big bad-text' : 'big'} data-tip={freeNote(data, hidden)}>
              {brl(data.free.value, hidden)}
            </div>
            <div class="muted" data-tip={data.free.safe.explain}>
              Sem faltar em nenhum vencimento: <strong class={data.free.safe.value < 0 ? 'bad-text' : ''}>{brl(data.free.safe.value, hidden)}</strong>
              {data.free.safe.value < data.free.value && data.free.safe.day > data.today ? ` (mínimo em ${dayMonth(data.free.safe.day)})` : ''}
            </div>
          </>
        )
      }
    >
      {data && size !== 'sm' && (
        <>
          {size === 'lg' && <OutlookFacts data={data} hidden={hidden} />}
          {data.afterMonth.count > 0 && (
            <div class="note">
              Depois do mês: {brl(data.afterMonth.total, hidden)} em {data.afterMonth.count} {data.afterMonth.count === 1 ? 'fatura' : 'faturas'} (desde {dayMonth(data.afterMonth.firstDay ?? data.monthEnd)})
            </div>
          )}
          <h3 class="outlook-sub">Próximos vencimentos e entradas</h3>
          <OutlookTimeline data={{ ...data, timeline: data.timeline }} hidden={hidden} limit={40} detail={size === 'lg'} linkMore />
          {size === 'lg' && <OutlookCommitted data={data} hidden={hidden} />}
        </>
      )}
    </Widget>
  );
}
