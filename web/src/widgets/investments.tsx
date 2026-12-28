import { api } from '../api.ts';
import { PALETTE, StackBar } from '../charts.tsx';
import { brl, percent, plural, signedBrl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Go } from '../ui.tsx';
import { FitList, Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

export function InvestmentsWidget({ now, hidden, size }: WidgetProps) {
  const { data, error, loading } = useLoad(() => api.investments(), [], 300_000);
  const month = data?.months.at(-1);
  const net = month ? month.applied - month.redeemed : 0;
  return (
    <Widget
      title="Investimentos"
      to={{ page: 'investments' }}
      now={now}
      loading={loading && !data}
      error={error}
      head={
        data && (
          <>
            <div class="big">{brl(data.total, hidden)}</div>
            <div class="muted">
              {data.positions.length} {plural(data.positions.length, 'posição', 'posições')}
              {data.cash > 0 && <> · {brl(data.cash, hidden)} esperando aplicação</>}
            </div>
            {size !== 'sm' && data.withCost.positions > 0 && (
              <div class={data.withCost.result >= 0 ? 'good-text' : 'bad-text'} data-tip={`Resultado das ${data.withCost.positions} ${plural(data.withCost.positions, 'posição', 'posições')} com custo informado`}>
                {signedBrl(data.withCost.result, hidden)} de resultado
              </div>
            )}
            {size !== 'sm' && data.byKind.length > 0 && (
              <StackBar parts={data.byKind.map((k, i) => ({ value: k.value, color: PALETTE[i % PALETTE.length]!, label: `${k.kind}: ${brl(k.value, hidden)}` }))} />
            )}
            {data.stale && <div class="note">Há posições com dados de mais de 45 dias.</div>}
          </>
        )
      }
    >
      {data && size !== 'sm' && (
        <FitList
          rows={[
            ...data.byKind.map((k, i) => (
              <li key={k.kind}>
                <span class="dot" style={{ background: PALETTE[i % PALETTE.length] }} />
                <Go class="grow clip" page="investments">
                  {k.kind}
                </Go>
                <span class="muted">{percent(data.total > 0 ? k.value / data.total : 0)}</span>
                <strong>{brl(k.value, hidden)}</strong>
              </li>
            )),
            ...(month && (month.applied > 0 || month.redeemed > 0)
              ? [
                  <li key="month" class="muted">
                    <span class="grow clip">Neste mês: {brl(month.applied, hidden)} aplicados, {brl(month.redeemed, hidden)} resgatados</span>
                    <span>{signedBrl(net, hidden)}</span>
                  </li>,
                ]
              : []),
          ]}
        />
      )}
    </Widget>
  );
}
