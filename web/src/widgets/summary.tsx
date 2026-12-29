import { api } from '../api.ts';
import { brl, dayMonth, localDay } from '../format.ts';
import { Info } from '../Info.tsx';
import { useLoad } from '../hooks.ts';
import { Go } from '../ui.tsx';
import { COLUMN_HEIGHT } from '../grid.ts';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

/**
 * The month in a few numbers. The top figure is what came in minus what went out, and only what moved through the bank accounts (card purchases are not in it),
 * so the card side comes from the outlook: bills due by the end of the month and what is left after them.
 */
export function SummaryWidget({ now, hidden, size, pixels }: WidgetProps) {
  const column = size === 'sm' && pixels !== undefined && pixels.height >= COLUMN_HEIGHT;
  const today = localDay(now.toISOString());
  const from = `${today.slice(0, 7)}-01`;
  const flow = useLoad(() => api.cashflow(from, today), [from, today], 120_000);
  const spend = useLoad(() => api.spending(from, today, 'category'), [from, today], 120_000);
  const worth = useLoad(() => api.netWorth(), [], 300_000);
  const outlook = useLoad(() => api.outlook(), [], 120_000);
  return (
    <Widget
      title="Entrou menos saiu"
      column={column}
      to={{ page: 'cashflow' }}
      now={now}
      loading={!flow.data && flow.loading}
      error={flow.error ?? spend.error ?? worth.error ?? outlook.error}
      head={
        flow.data && (
          <>
            <div class="big">{brl(flow.data.net, hidden)}</div>
            {/* A small widget keeps the short reading; the numbers behind it are in the tooltip. */}
            <div class="muted" data-tip={`Entrou ${brl(flow.data.inflow, hidden)}, saiu ${brl(flow.data.outflow, hidden)}`}>
              {column ? 'no mês' : size === 'sm' ? 'no mês, só contas' : `no mês, só contas (${brl(flow.data.inflow, hidden)} − ${brl(flow.data.outflow, hidden)})`}
              {!column && <> <Info tip="Só o que passou pelas contas bancárias, sem as compras no cartão." label="Sobre Entrou menos saiu" /></>}
            </div>
          </>
        )
      }
    >
      {size !== 'sm' && (
        <dl class="facts inline">
          <dt data-tip="Contas e cartão, por data da compra">Gastos do mês</dt>
          <dd>{spend.data ? brl(spend.data.total, hidden) : '…'}</dd>
          <dt>Faturas que vencem até {outlook.data ? dayMonth(outlook.data.monthEnd) : 'o fim do mês'}</dt>
          <dd>{outlook.data ? brl(outlook.data.dueOut.bills, hidden) : '…'}</dd>
          <dt>{outlook.data ? `Saldo em ${dayMonth(outlook.data.monthEnd)}` : 'Saldo no fim do mês'}</dt>
          <dd>{outlook.data ? <Go page="accounts">{brl(outlook.data.free.value, hidden)}</Go> : '…'}</dd>
          <dt>{outlook.data ? `Saldo livre até ${dayMonth(outlook.data.free.safe.until)}` : 'Saldo livre'}</dt>
          <dd>{outlook.data ? <Go page="accounts">{brl(outlook.data.free.safe.value, hidden)}</Go> : '…'}</dd>
          <dt>Patrimônio</dt>
          <dd>{worth.data ? <Go page="networth">{brl(worth.data.net, hidden)}</Go> : '…'}</dd>
        </dl>
      )}
    </Widget>
  );
}
