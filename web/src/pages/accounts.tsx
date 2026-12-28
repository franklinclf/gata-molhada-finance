import { Info } from '../Info.tsx';
import { useEffect } from 'preact/hooks';
import { api } from '../api.ts';
import { PALETTE, StackBar } from '../charts.tsx';
import { ago, brl, dayMonth, isStale, percent } from '../format.ts';
import { accountName } from '../names.ts';
import { useLoad } from '../hooks.ts';
import { navigate, type Route } from '../router.ts';
import { IncomePanel } from '../IncomePanel.tsx';
import { LoansPanel } from '../LoansPanel.tsx';
import { Go, Loading } from '../ui.tsx';
import { OutlookCommitted, OutlookFacts, OutlookTimeline } from '../widgets/outlook.tsx';
import { CashflowPage } from './cashflow.tsx';
import { NetWorthPage } from './networth.tsx';

const VIEWS = [['balances', 'Saldos'], ['cashflow', 'Fluxo de caixa'], ['networth', 'Patrimônio']] as const;

/** Money in the accounts: today's balances, what came in and went out, and the net worth they are part of. */
export function AccountsPage({ route, now, hidden, view }: { route: Route; now: Date; hidden: boolean; view?: string }) {
  const chosen = view ?? route.params.get('view') ?? 'balances';
  // Investments have a page of their own now; an old link to this tab goes there.
  useEffect(() => {
    if (chosen === 'investments') navigate('investments', {});
  }, [chosen]);
  if (chosen === 'investments') return null;
  return (
    <div class="page-body">
      <h1 class="page-title">Contas</h1>
      <div class="tabs">
        {VIEWS.map(([id, label]) => (
          <button key={id} class={chosen === id ? 'tab on' : 'tab'} onClick={() => navigate('accounts', id === 'balances' ? {} : { view: id })}>
            {label}
          </button>
        ))}
      </div>
      {chosen === 'cashflow' ? <CashflowPage route={route} now={now} hidden={hidden} embedded /> : chosen === 'networth' ? <NetWorthPage now={now} hidden={hidden} embedded /> : <Balances now={now} hidden={hidden} focusIncome={route.params.get('renda') === '1'} prefill={incomePrefill(route.params)} />}
    </div>
  );
}

/** "Corrigir" on a detected income sends its name, value (cents) and day, so the form opens filled in. */
function incomePrefill(params: URLSearchParams): { name: string; amount: number; day: number } | null {
  const name = params.get('nome');
  const amount = Number(params.get('valor'));
  const day = Number(params.get('dia'));
  return name && Number.isInteger(amount) && amount > 0 && Number.isInteger(day) && day >= 1 && day <= 31 ? { name, amount, day } : null;
}

function Balances({ now, hidden, focusIncome, prefill }: { now: Date; hidden: boolean; focusIncome: boolean; prefill: { name: string; amount: number; day: number } | null }) {
  const { data, error, loading } = useLoad(() => api.balances(), []);
  const outlook = useLoad(() => api.outlook(), [], 120_000);
  const holders = (data?.institutions ?? []).filter((i) => i.balance > 0);
  const negative = (data?.institutions ?? []).filter((i) => i.balance < 0);
  return (
    <>
      {error || (loading && !data) ? (
        <Loading error={error} />
      ) : data ? (
        <>
          <div class="panel">
            <span class="muted tile-label">
              Saldo nas contas
              {negative.length > 0 && <Info label="Sobre o saldo negativo" tip={`Saldo negativo fica fora da barra, mas entra no total: ${negative.map((i) => i.institution).join(', ')}.`} />}
            </span>
            <div class="big">{brl(data.total, hidden)}</div>
            {data.held > 0 && (
              <div class="muted">
                + {brl(data.held, hidden)} em cofrinhos{' '}
                <Info label="Sobre os cofrinhos" tip={data.heldFree < data.held ? `${brl(data.heldFree, hidden)} dos cofrinhos contam como saldo livre.` : 'Todo o valor dos cofrinhos conta como saldo livre.'} />
              </div>
            )}
            {/* A bar with one color says nothing: it shows only when at least two banks hold money. */}
            {holders.length > 1 && <StackBar parts={data.institutions.map((i, n) => ({ value: Math.max(i.balance, 0), color: PALETTE[n % PALETTE.length]!, label: i.institution }))} />}
          </div>
          {outlook.data && (
            <section class="panel">
              <div class="panel-head">
                <h2 class="card-title">Próximos compromissos</h2>
                <Info
                  label="Sobre a previsão"
                  tip={`Entradas e contas fixas vêm do que se repete todo mês nas suas contas.${outlook.data.expectedIn.source !== 'registered' ? '\nCadastre sua renda logo abaixo para a previsão contar com os dias certos.' : ''}`}
                />
              </div>
              {outlook.data.firstUncovered && <div class="error">O saldo não cobre {outlook.data.firstUncovered.name} em {dayMonth(outlook.data.firstUncovered.day)}: faltam {brl(outlook.data.firstUncovered.shortfall, hidden)}.</div>}
              <div class="outlook-split">
                <div class="outlook-side">
                  <OutlookFacts data={outlook.data} hidden={hidden} />
                  <OutlookCommitted data={outlook.data} hidden={hidden} />
                </div>
                <OutlookTimeline data={outlook.data} hidden={hidden} limit={12} detail />
              </div>
            </section>
          )}
          <div class="settings-pair even">
            <IncomePanel hidden={hidden} focus={focusIncome} prefill={prefill} />
            <LoansPanel hidden={hidden} now={now} />
          </div>
          <div class="inst-grid stretch">
          {data.institutions.map((inst, n) => (
            <section class="panel" key={inst.institution}>
              <div class="row-head">
                <h2 class="card-title">
                  <span class="swatch" style={{ background: PALETTE[n % PALETTE.length] }} /> {inst.institution}
                </h2>
                <div>
                  <strong class={inst.balance < 0 ? 'bad-text' : undefined}>{brl(inst.balance, hidden)}</strong> {inst.balance > 0 && inst.share > 0 && <span class="muted">{percent(inst.share)}</span>}
                </div>
              </div>
              {/* The age is news only when the data is old. */}
              {isStale(inst.asOf, now) && <div class="asof stale">Atualizado {ago(inst.asOf, now)}</div>}
              <ul class="rows">
                {data.accounts
                  .filter((a) => a.institution === inst.institution)
                  .map((a) => (
                    <li key={a.id}>
                      <Go class="grow" page="transactions" params={{ accountId: a.id }}>
                        {accountName(a.institution, a.name, a.kind)}
                        {a.last4 ? ` •••• ${a.last4}` : ''}
                      </Go>
                      <strong>{brl(a.balance, hidden)}</strong>
                    </li>
                  ))}
                {data.accounts.filter((a) => a.institution === inst.institution && a.held > 0).map((a) => (
                  <li key={`held-${a.id}`}>
                    <span class="grow muted">Cofrinho</span>
                    <span class="muted">{brl(a.held, hidden)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {data.accounts.some((a) => a.investment) && (
            <section class="panel">
              <div class="row-head">
                <h2 class="card-title">
                  Em corretora <Info label="Sobre o dinheiro em corretora" tip="Dinheiro esperando aplicação. Fica fora do saldo e da projeção do mês." />
                </h2>
                <strong>{brl(data.investmentCash, hidden)}</strong>
              </div>
              <ul class="rows">
                {data.accounts.filter((a) => a.investment).map((a) => (
                  <li key={a.id}>
                    <Go class="grow" page="transactions" params={{ accountId: a.id }}>
                      {accountName(a.institution, a.name, a.kind)}
                    </Go>
                    <strong>{brl(a.balance, hidden)}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}
          </div>
          <div class="note">
            Contas e cartões que você não usa podem ser ocultados em <Go page="settings">Ajustes</Go>.
          </div>
        </>
      ) : null}
    </>
  );
}
