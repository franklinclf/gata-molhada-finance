import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { CalendarDay } from '../api.ts';
import { brl, brlShort, CHART_MASK, count, dayMonth, localDay, monthName, plural, signedBrl } from '../format.ts';
import { Badge, Button, Panel } from '../ds.tsx';
import { Info } from '../Info.tsx';
import { TxRow } from '../ui.tsx';
import { useLoad } from '../hooks.ts';
import { navigate, patchParams, type Route } from '../router.ts';
import { Loading } from '../ui.tsx';
import { cellMoney } from './page-logic.ts';
import { RecurringList } from '../RecurringList.tsx';
import { Commitments } from '../Commitments.tsx';

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const LEGEND = 'Os números em cor forte são o que passou pela conta no dia. Em cinza claro e itálico, o que se espera a partir de hoje: contas que se repetem todo mês, os compromissos que você cadastrou e as faturas de cartão no vencimento.\nUma fatura vencida e ainda não paga aparece em hoje, marcada como atrasada, e pode somar vários cartões. Só entram cobranças que saem da conta; o que vai no cartão já está na fatura.\nNo celular, cada dia mostra só o saldo do dia.';
const RECURRING_INFO = 'Achadas nas suas transações: pelo menos três, em três meses diferentes, com cerca de um mês entre elas e valor parecido. Cobranças a cada 2, 3, 6 ou 12 meses também entram (as de 6 e 12 meses com duas).\nDuas cobranças iguais, com um mês entre elas, aparecem como "parece recorrente" até você confirmar. As que você marcou como recorrentes ou assinatura aparecem desde a primeira cobrança.';
const addMonths = (month: string, n: number): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

/** A day total. On a phone the cell is about 48 px wide, so thousands are written as "3,8 mil" there and in full on a wide screen. */
function Amount({ sign, cents, hidden, class: className }: { sign: string; cents: number; hidden: boolean; class: string }) {
  const text = cellMoney(cents, hidden);
  return (
    <span class={className}>
      {sign}
      <span class="cal-long">{text.full}</span>
      <span class="cal-short">{text.short}</span>
    </span>
  );
}

/** One signed net for a phone cell: whole reais from 100 up ("−531", "+5,2 mil"), cents below that. */
function netText(cents: number, hidden: boolean): string {
  const sign = cents < 0 ? '−' : '+';
  if (hidden) return `${sign}${CHART_MASK}`;
  const abs = Math.abs(cents);
  return `${sign}${abs >= 10_000 ? brlShort(abs) : cellMoney(abs, false).full}`;
}

function Cell({ d, today, picked, onPick, hidden }: { d: CalendarDay; today: string; picked: boolean; onPick: () => void; hidden: boolean }) {
  const out = d.projected.filter((p) => p.direction === 'out').reduce((s, p) => s + p.amount, 0);
  const inn = d.projected.filter((p) => p.direction === 'in').reduce((s, p) => s + p.amount, 0);
  const bills = d.projected.filter((p) => p.kind === 'bill').length;
  const late = d.projected.some((p) => p.kind === 'bill' && p.late);
  const className = ['cal-cell', d.day === today ? 'today' : '', picked ? 'picked' : '', d.day < today ? 'past' : ''].filter(Boolean).join(' ');
  // A phone cell is about 40 px wide: it shows one net amount, the real one or else the expected one in the soft style.
  const real = d.inflow - d.outflow;
  const net = d.inflow > 0 || d.outflow > 0 ? { cents: real, soft: false } : inn > 0 || out > 0 ? { cents: inn - out, soft: true } : null;
  return (
    <button class={className} onClick={onPick} aria-label={`${dayMonth(d.day)}`} aria-pressed={picked}>
      <span class="cal-day">{Number(d.day.slice(8, 10))}</span>
      <span class="cal-detail">
        {d.inflow > 0 && <Amount sign="+" cents={d.inflow} hidden={hidden} class="cal-in" />}
        {d.outflow > 0 && <Amount sign="−" cents={d.outflow} hidden={hidden} class="cal-out" />}
        {inn > 0 && <Amount sign="+" cents={inn} hidden={hidden} class="cal-in soft" />}
        {out > 0 && <Amount sign="−" cents={out} hidden={hidden} class="cal-out soft" />}
      </span>
      {net && <span class={`cal-net ${net.cents < 0 ? 'cal-out' : 'cal-in'}${net.soft ? ' soft' : ''}`}>{netText(net.cents, hidden)}</span>}
      {d.maturities.length > 0 && <span class="cal-tag">{d.maturities.length === 1 ? 'vence' : `${d.maturities.length} vencem`}</span>}
      {bills > 0 && (
        <span class={late ? 'cal-tag bad-text' : 'cal-tag'}>
          {bills === 1 ? 'fatura' : (<><span class="cal-long">{bills} faturas</span><span class="cal-short">{bills} fat.</span></>)}
        </span>
      )}
    </button>
  );
}

export function CalendarPage({ route, now, hidden }: { route: Route; now: Date; hidden: boolean }) {
  const current = localDay(now.toISOString()).slice(0, 7);
  const month = route.params.get('month') ?? current;
  const { data, error, loading, reload } = useLoad(() => api.calendar(month), [month]);
  // One tap selects a day; a second tap on another day selects the days between; a tap on a selected single day clears it.
  const [picked, setPicked] = useState<{ from: string; to: string } | null>(null);
  const tap = (day: string) => {
    if (!picked || picked.from !== picked.to) setPicked(picked && picked.from === picked.to && picked.from === day ? null : { from: day, to: day });
    else if (picked.from === day) setPicked(null);
    else setPicked(day < picked.from ? { from: day, to: picked.from } : { from: picked.from, to: day });
  };
  const go = (m: string) => {
    setPicked(null);
    patchParams({ month: m === current ? null : m });
  };
  if (error || (loading && !data)) return <div class="page-body"><h1 class="page-title">Calendário</h1><Loading error={error} /></div>;
  if (!data) return null;
  const first = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  const expected = data.days.filter((d) => d.day >= data.today).flatMap((d) => d.projected);
  const ahead = { out: expected.filter((p) => p.direction === 'out').reduce((s, p) => s + p.amount, 0), in: expected.filter((p) => p.direction === 'in').reduce((s, p) => s + p.amount, 0) };
  return (
    <div class="page-body">
      <h1 class="page-title">Calendário</h1>
      <div class="period">
        <button class="icon small" onClick={() => go(addMonths(month, -1))} aria-label="Mês anterior" data-tip="Mês anterior">
          ‹
        </button>
        <strong>{monthName(month)}</strong>
        <button class="icon small" onClick={() => go(addMonths(month, 1))} aria-label="Próximo mês" data-tip="Próximo mês">
          ›
        </button>
        <Info label="Como ler o calendário" tip={LEGEND} />
        {month !== current && (
          <Button variant="link" onClick={() => go(current)}>
            Mês atual
          </Button>
        )}
      </div>
      <Panel>
        <div class="cal-grid" role="grid">
          {WEEKDAYS.map((w) => (
            <div class="cal-head" key={w}>
              {w}
            </div>
          ))}
          {Array.from({ length: first }, (_, i) => (
            <div key={`b${i}`} class="cal-blank" />
          ))}
          {data.days.map((d) => (
            <Cell key={d.day} d={d} today={data.today} picked={picked !== null && d.day >= picked.from && d.day <= picked.to} hidden={hidden} onPick={() => tap(d.day)} />
          ))}
        </div>
        {ahead.out + ahead.in > 0 && (
          <div class="cal-ahead">
            Previsto de hoje até o fim do mês: saem {brl(ahead.out, hidden)} e entram {brl(ahead.in, hidden)}.
          </div>
        )}
      </Panel>
      {picked && <Selection from={picked.from} to={picked.to} days={data.days} hidden={hidden} onClear={() => setPicked(null)} />}
      <Commitments hidden={hidden} onChanged={reload} />
      <Panel title="Contas e entradas que se repetem" actions={<Info label="Sobre as contas que se repetem" tip={RECURRING_INFO} />}>
        <RecurringList items={data.recurring} today={data.today} hidden={hidden} onChanged={reload} />
      </Panel>
    </div>
  );
}

/** The transactions of the chosen day or days, what is expected in them, and the totals. */
function Selection({ from, to, days, hidden, onClear }: { from: string; to: string; days: CalendarDay[]; hidden: boolean; onClear: () => void }) {
  const list = useLoad(() => api.explore(new URLSearchParams({ from, to, limit: '200', sort: 'date_desc', includeExcluded: 'false' })), [from, to]);
  const inside = days.filter((d) => d.day >= from && d.day <= to);
  const expected = inside.flatMap((d) => d.projected.map((p) => ({ ...p, day: d.day })));
  const onCard = inside.flatMap((d) => d.onCard.map((c) => ({ ...c, day: d.day })));
  const maturing = inside.flatMap((d) => d.maturities.map((m) => ({ ...m, day: d.day })));
  const last = inside.at(-1);
  const title = from === to ? `${dayMonth(from)}/${from.slice(0, 4)}` : `${dayMonth(from)} a ${dayMonth(to)}/${to.slice(0, 4)}`;
  return (
    <Panel
      title={title}
      actions={
        <Button variant="link" onClick={onClear}>
          Limpar seleção
        </Button>
      }
    >
      {list.data && (
        <div class="muted">
          {count(list.data.total)} {plural(list.data.total, 'transação', 'transações')} · entrou {brl(list.data.sums.income, hidden)} · saiu {brl(list.data.sums.expense, hidden)}
          {' · '}
          <Button variant="link" onClick={() => navigate('transactions', { from, to })}>
            Abrir em Transações
          </Button>
        </div>
      )}
      {!list.data ? (
        <Loading error={list.error} />
      ) : list.data.items.length === 0 ? (
        <div class="empty">Nenhuma transação {from === to ? 'neste dia' : 'neste período'}.</div>
      ) : (
        <ul class="rows tall tx-list">
          {list.data.items.map((t) => (
            <TxRow key={t.id} t={t} hidden={hidden} onOpen={(id) => patchParams({ tx: id })} />
          ))}
        </ul>
      )}
      {list.data && list.data.total > list.data.items.length && <div class="note">Mostrando as {list.data.items.length} mais recentes.</div>}
      {expected.length > 0 && (
        <>
          <h3>Esperado</h3>
          <ul class="rows">
            {expected.map((p, i) => (
              <li key={i}>
                <span class="muted">{dayMonth(p.day)}</span>
                <span class="grow clip">
                  {p.name} {p.late && <Badge tone="bad">atrasado</Badge>}
                  {p.note && <small class="muted"> · {p.note}</small>}
                </span>
                <span class="muted">{p.kind === 'bill' ? 'fatura' : p.kind === 'commitment' ? 'compromisso' : 'esperado'}</span>
                <strong class={p.direction === 'in' ? 'money good-text' : 'money'}>{signedBrl(p.direction === 'in' ? p.amount : -p.amount, hidden)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {onCard.length > 0 && (
        <>
          <h3>No cartão</h3>
          <ul class="rows">
            {onCard.map((c, i) => (
              <li key={i}>
                <span class="muted">{dayMonth(c.day)}</span>
                <span class="grow clip">{c.name}</span>
                <span class="muted">já na fatura</span>
                <strong class="money">{signedBrl(-c.amount, hidden)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {maturing.length > 0 && (
        <>
          <h3>
            Vencimentos de investimentos <Info label="Sobre os vencimentos" tip="O valor é o da posição hoje. O dinheiro volta para a conta de onde saiu e não entra na projeção de saldo." />
          </h3>
          <ul class="rows">
            {maturing.map((m, i) => (
              <li key={i}>
                <span class="muted">{dayMonth(m.day)}</span>
                <span class="grow clip">{m.name} <small class="muted">· {m.institution}</small></span>
                <span class="muted">vence</span>
                <strong class="money">{brl(m.amount, hidden)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {last?.balance != null && <div class="muted">Saldo projetado nas contas ao fim de {dayMonth(last.day)}: {brl(last.balance, hidden)}</div>}
    </Panel>
  );
}
