import { api } from '../api.ts';
import { brl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { PayoffChart } from '../installments.tsx';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

export function InstallmentsWidget({ now, hidden }: WidgetProps) {
  const { data, error, loading } = useLoad(() => api.installments(), [], 300_000);
  const active = data?.purchases.filter((p) => !p.finished) ?? [];
  // Every month that still has something to pay; a narrow widget scrolls sideways to the later ones.
  const months = data?.months.filter((m) => m.future + m.open + m.billed > 0) ?? [];
  return (
    <Widget
      title="Parcelas"
      to={{ page: 'cards', params: { tab: 'installments' } }}
      asOf={data?.oldestDataAt}
      now={now}
      loading={loading && !data}
      error={error}
      head={
        data && (
          <>
            <div class="big">{brl(data.thisCycle, hidden)}</div>
            <div class="pair three">
              <div>
                <span class="muted">nesta fatura</span>
                <strong>{brl(data.thisCycle, hidden)}</strong>
              </div>
              <div>
                <span class="muted">na próxima</span>
                <strong>{brl(data.nextCycle, hidden)}</strong>
              </div>
              <div>
                <span class="muted">no total</span>
                <strong>{brl(data.remainingTotal, hidden)}</strong>
              </div>
            </div>
          </>
        )
      }
    >
      {/* Hidden on a small tile by CSS, not by `size`, so the expanded view of a small tile shows it too. */}
      {data && (
        <div class="not-sm">
        {active.length === 0 ? (
          <div class="empty">Nenhuma compra parcelada em andamento</div>
        ) : (
          <PayoffChart purchases={active} months={months} hidden={hidden} />
        )}
        </div>
      )}
    </Widget>
  );
}
