import type { ComponentChildren } from 'preact';
import { api, type OutlookView } from '../api.ts';
import { brl, dayMonth } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { hrefFor } from '../router.ts';
import { Info } from '../Info.tsx';
import { Go } from '../ui.tsx';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

type Event = OutlookView['timeline'][number];

const SOURCE_LABEL = { registered: 'renda cadastrada', recurring: 'entradas que se repetem todo mês nas contas', none: 'sem renda cadastrada nem entrada recorrente' } as const;

/** Items of a sum, one per line, the first few only: the rest is counted. */
function itemLines(items: Event[], hidden: boolean, cap = 6): string[] {
  const lines = items.slice(0, cap).map((e) => `    ${dayMonth(e.day)} ${e.name}: ${brl(e.amount, hidden)}`);
  const rest = items.slice(cap);
  if (rest.length > 0) lines.push(`    + ${rest.length} ${rest.length === 1 ? 'outro' : 'outros'}: ${brl(rest.reduce((sum, e) => sum + e.amount, 0), hidden)}`);
  return lines;
}

/** The end-of-month balance in words: where each part comes from and what it adds up to. */
export function finalBalanceTip(data: OutlookView, hidden: boolean): string {
  const end = dayMonth(data.monthEnd);
  const by = (kind: Event['kind']) => data.dueOut.items.filter((e) => e.kind === kind);
  const lines = [
    `Saldo em ${end}: o que sobra nas contas no fim do mês, depois de tudo que entra e de tudo que vence.`,
    '',
    `Saldo nas contas hoje: ${brl(data.balance, hidden)} (contas de banco visíveis, sem cartões)`,
  ];
  if (data.heldFree > 0) lines.push(`+ Cofrinhos de resgate imediato: ${brl(data.heldFree, hidden)} (dinheiro guardado no banco, fora do saldo)`);
  lines.push(`+ Entradas que ainda chegam: ${brl(data.expectedIn.total, hidden)} (${SOURCE_LABEL[data.expectedIn.source]})`, ...itemLines(data.expectedIn.items, hidden));
  lines.push(`− Faturas de cartão até ${end}: ${brl(data.dueOut.bills, hidden)} (as mesmas da tela Faturas, fechadas e abertas ainda não pagas)`, ...itemLines(by('bill'), hidden));
  if (data.dueOut.recurring > 0) lines.push(`− Contas fixas que faltam no mês: ${brl(data.dueOut.recurring, hidden)} (pagamentos recorrentes e parcelas de empréstimo)`, ...itemLines(by('recurring'), hidden));
  if (data.dueOut.commitments > 0) lines.push(`− Compromissos cadastrados: ${brl(data.dueOut.commitments, hidden)} (ainda não apareceram na conta)`, ...itemLines(by('commitment'), hidden));
  lines.push('', `= Saldo em ${end}: ${brl(data.free.value, hidden)}`);
  if (data.free.perDay !== null) lines.push(`Dá ${brl(data.free.perDay, hidden)} por dia nos ${data.daysLeft} ${data.daysLeft === 1 ? 'dia' : 'dias'} que faltam.`);
  lines.push('Não desconta compras novas no cartão nem o gasto do dia a dia.');
  return lines.join('\n');
}

/** The lowest balance along the way, in words: the day-by-day path that gives it and where it stops being positive. */
export function safeBalanceTip(data: OutlookView, hidden: boolean): string {
  const { safe } = data.free;
  const until = dayMonth(safe.until);
  const path = data.timeline.filter((e) => !e.afterMonth && e.day <= safe.until);
  const lowestIndex = path.findIndex((e) => e.day === safe.day && e.balanceAfter === safe.value);
  const line = (e: Event, i: number) => `${dayMonth(e.day)} ${e.direction === 'in' ? '+' : '−'} ${e.name} ${brl(e.amount, hidden)} → saldo ${brl(e.balanceAfter, hidden)}${i === lowestIndex ? '  ← menor saldo' : ''}`;
  const shown = path.map((e, i) => ({ e, i })).filter(({ i }) => i < 6 || i === lowestIndex);
  const lines = [
    `Saldo livre até ${until}: o menor saldo projetado nas contas entre hoje e ${until}, dia a dia. É o que dá para gastar agora sem deixar nenhum vencimento sem cobertura, porque um crédito que chega depois não paga o que vence antes dele.`,
    '',
    `Saldo hoje: ${brl(data.balance + data.heldFree, hidden)} (contas${data.heldFree > 0 ? ' e cofrinhos de resgate imediato' : ''})`,
  ];
  shown.forEach(({ e, i }, n) => {
    if (n > 0 && i - shown[n - 1]!.i > 1) lines.push('…');
    lines.push(line(e, i));
  });
  if (path.length > shown.length) lines.push(`(${path.length - shown.length} outros lançamentos entre eles)`);
  lines.push('', `= Menor saldo: ${brl(safe.value, hidden)}${lowestIndex === -1 ? ' (o saldo de hoje)' : ` em ${dayMonth(safe.day)}`}`);
  const short = data.timeline.find((e) => !e.covered && !e.afterMonth);
  if (short) lines.push(`${short.day <= data.today ? 'Hoje' : `Em ${dayMonth(short.day)}`} o saldo não cobre ${short.name}: faltam ${brl(short.shortfall, hidden)}.`);
  else lines.push(`O saldo não fica negativo até ${dayMonth(data.monthEnd)}.`);
  return lines.join('\n');
}

/** The two headline balances side by side, equal in size, each with the full account on hover. When they are the same amount, one figure carries both explanations. */
export function OutlookTotals({ data, hidden }: { data: OutlookView; hidden: boolean }) {
  const finalTip = finalBalanceTip(data, hidden);
  const safeTip = safeBalanceTip(data, hidden);
  const end = dayMonth(data.monthEnd);
  const until = dayMonth(data.free.safe.until);
  const same = data.free.value === data.free.safe.value;
  const figure = (value: number) => <div class={value < 0 ? 'big bad-text' : 'big'}>{brl(value, hidden)}</div>;
  if (same) {
    const tip = `${finalTip}\n\n${safeTip}`;
    return (
      <div class="outlook-totals one">
        <div class="outlook-total" data-tip={tip}>
          <div class="muted outlook-total-label">
            <span class="clip">Saldo em {end}</span>
            <Info tip={tip} label={`Como o saldo em ${end} e o saldo livre até ${until} são calculados`} />
          </div>
          {figure(data.free.value)}
        </div>
      </div>
    );
  }
  return (
    <div class="outlook-totals big-pair">
      <div class="outlook-total" data-tip={finalTip}>
        <div class="muted outlook-total-label">
          <span class="clip">Fim do mês</span>
          <Info tip={finalTip} label={`Como o saldo em ${end} é calculado`} />
        </div>
        {figure(data.free.value)}
      </div>
      <div class="outlook-total" data-tip={safeTip}>
        <div class="muted outlook-total-label">
          <span class="clip">Livre até {until}</span>
          <Info tip={safeTip} label={`Como o saldo livre até ${until} é calculado`} />
        </div>
        {figure(data.free.safe.value)}
      </div>
    </div>
  );
}

const flagIcon = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true } as const;

/** A small icon that says something about a line on hover, where a chip would take the room of the name. */
function Flag({ tip, children }: { tip: string; children: ComponentChildren }) {
  return (
    <span class="flag" role="img" aria-label={tip} data-tip={tip} tabIndex={0}>
      <svg {...flagIcon}>{children}</svg>
    </span>
  );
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
        <strong>Saldo em {dayMonth(data.monthEnd)}</strong>
      </dt>
      <dd>
        <strong class={data.free.value < 0 ? 'bad-text' : ''}>{brl(data.free.value, hidden)}</strong>
      </dd>
      <dt title={data.free.safe.explain}>Saldo livre até {dayMonth(data.free.safe.until)}</dt>
      <dd class={data.free.safe.value < 0 ? 'bad-text' : ''}>{brl(data.free.safe.value, hidden)}</dd>
    </dl>
  );
}

function rowLabel(e: Event): string {
  return e.direction === 'in' ? 'entrada' : e.kind === 'bill' ? 'fatura' : e.kind === 'commitment' ? 'compromisso' : 'conta';
}

/** Dated list of what comes next, with the balance projected after each one. A payment the balance does not cover is marked. */
/** Everything the icons of a row say, in one tip: where it comes from, whether the value is estimated, next month, and its note. */
function rowTip(e: OutlookView['timeline'][number]): string {
  const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  return [
    e.origin ? cap(e.origin) : '',
    e.estimate ? 'Valor estimado: a fatura ainda está aberta ou o valor da conta varia' : '',
    e.afterMonth ? 'Vence no mês seguinte: não entra nos saldos até o fim do mês' : '',
    e.note ? cap(e.note) : '',
  ].filter(Boolean).join('\n');
}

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
            <span class="grow outlook-name">
              <span class="outlook-line">
              <span class="outlook-text" title={[e.name, e.estimate && 'Valor estimado', e.afterMonth && 'Vence no mês seguinte', detail && e.origin ? e.origin.charAt(0).toUpperCase() + e.origin.slice(1) : '', e.note ? e.note.charAt(0).toUpperCase() + e.note.slice(1) : ''].filter(Boolean).join('\n')}>{e.name}</span>
              <span class="outlook-icons">
              {e.late && <span class="badge bad">{e.direction === 'out' ? 'vencida' : 'atrasada'}</span>}
              {!e.covered && <span class="badge bad">não cobre</span>}
              {!detail && e.estimate && (
                <Flag tip="Valor estimado: a fatura ainda está aberta e compras novas somam, ou o valor da conta varia (usado o último)">
                  <path d="M4 9c3-3 5 3 8 0s5 3 8 0M4 16c3-3 5 3 8 0s5 3 8 0" />
                </Flag>
              )}
              {!detail && e.afterMonth && (
                <Flag tip="Vence no mês seguinte: não entra nos saldos até o fim do mês">
                  <path d="M3 5h18v16H3zM3 10h18M8 3v4M16 3v4M10 15h4M12 13l2 2-2 2" />
                </Flag>
              )}
              {/* Where the item comes from (registered, repeats, open bill...): one icon with the phrase in its tip, instead of a line on every row. */}
              {detail && (e.origin || e.estimate || e.afterMonth || e.note) && (
                <Flag tip={rowTip(e)}>
                  <path d="M12 16v-4M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                </Flag>
              )}
              {!detail && e.note && (
                <Flag tip={e.note.charAt(0).toUpperCase() + e.note.slice(1)}>
                  <path d="M12 7v5l3 2M21 12a9 9 0 1 1-3-6.7M21 4v5h-5" />
                </Flag>
              )}
              </span>
              </span>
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
            <OutlookTotals data={data} hidden={hidden} />
          </>
        )
      }
    >
      {data && size !== 'sm' && (
        <>
          {size === 'lg' && <OutlookFacts data={data} hidden={hidden} />}
          <h3 class="outlook-sub">Próximos vencimentos e entradas</h3>
          <OutlookTimeline data={{ ...data, timeline: data.timeline }} hidden={hidden} limit={40} detail={size === 'lg'} linkMore />
          {size === 'lg' && <OutlookCommitted data={data} hidden={hidden} />}
        </>
      )}
    </Widget>
  );
}
