import { api } from '../api.ts';
import { Meter } from '../charts.tsx';
import { brl, localDay } from '../format.ts';
import { shareLabel } from '../grid.ts';
import { useLoad } from '../hooks.ts';
import { Go } from '../ui.tsx';
import { FitList, Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

export function BudgetWidget({ now, hidden, size, pixels }: WidgetProps) {
  const month = localDay(now.toISOString()).slice(0, 7);
  const { data, error, loading } = useLoad(() => api.budgets(month), [month], 120_000);
  // Most used first, so the lines that went over lead the list.
  const budgeted = (data?.lines.filter((l) => l.budget !== null) ?? []).sort((a, b) => (b.used ?? 0) - (a.used ?? 0));
  // The total can hide a line that went over behind others that have room, so the figure is summed per line.
  const overAmount = budgeted.reduce((sum, l) => sum + Math.max(0, l.actual - (l.budget ?? 0)), 0);
  const remaining = budgeted.reduce((sum, l) => sum + Math.max(0, (l.budget ?? 0) - l.actual), 0);
  const over = budgeted.filter((l) => l.actual > (l.budget ?? 0)).length;
  const detailed = size === 'lg' || (pixels !== undefined && budgeted.length * 48 <= pixels.height - 215);
  return (
    <Widget
      title="Orçamento"
      to={{ page: 'budgets', params: { month } }}
      now={now}
      loading={loading && !data}
      error={error}
      head={
        data &&
        (budgeted.length === 0 ? (
          <div class="muted">Sem orçamento neste mês</div>
        ) : (
          <>
            <div class={remaining === 0 ? 'big bad-text' : 'big'}>{brl(remaining, hidden)}</div>
            <div class="muted">
              restam este mês, de {brl(data.totals.budget, hidden)} orçados · gasto {brl(data.totals.actual, hidden)} ({shareLabel(data.totals.budget > 0 ? data.totals.actual / data.totals.budget : 0)})
            </div>
            {over > 0 && (
              <div class="bad-text" data-tip="Soma do que passou do orçamento em cada categoria que estourou. O que ainda resta nas outras categorias não cobre esse valor.">
                {over} {over === 1 ? 'categoria passou' : 'categorias passaram'} {brl(overAmount, hidden)} do orçado
              </div>
            )}
            <Meter fraction={data.totals.budget > 0 ? data.totals.actual / data.totals.budget : 0} color={data.totals.actual > data.totals.budget ? 'var(--bad)' : undefined} />
          </>
        ))
      }
    >
      {(size !== 'sm' || (pixels !== undefined && pixels.height >= 170)) && budgeted.length > 0 && (
        <FitList
          rows={budgeted.map((l) => {
            const passed = l.budget !== null && l.actual > l.budget;
            const figure = passed ? <span class="bad-text" data-tip={`Passou ${hidden ? '••••' : brl(l.actual - l.budget!)} do orçado`}>+{brl(l.actual - l.budget!, hidden)}</span> : <span class="muted">{shareLabel(l.used ?? 0)}</span>;
            return detailed ? (
              <li key={`${l.scope}${l.name}`} class="budget-line">
                <div class="budget-head">
                  <Go class="grow clip" page="budgets" params={{ month }}>
                    {l.name}
                  </Go>
                  {figure}
                  <strong>{brl(l.actual, hidden)}</strong>
                </div>
                <div class="budget-meter">
                  <Meter fraction={l.used ?? 0} color={(l.used ?? 0) > 1 ? 'var(--bad)' : undefined} />
                  <small class="muted">de {brl(l.budget ?? 0, hidden)}</small>
                </div>
              </li>
            ) : (
              <li key={`${l.scope}${l.name}`} data-tip={`${l.name}: ${hidden ? '••••' : brl(l.actual)} de ${hidden ? '••••' : brl(l.budget ?? 0)} orçados`}>
                <Go class="grow clip" page="budgets" params={{ month }}>
                  {l.name}
                </Go>
                {figure}
                <strong>{brl(l.actual, hidden)}</strong>
              </li>
            );
          })}
        />
      )}
    </Widget>
  );
}
