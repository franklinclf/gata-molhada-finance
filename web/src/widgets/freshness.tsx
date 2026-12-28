import { api } from '../api.ts';
import { Meter, usageColor } from '../charts.tsx';
import { ago, plural } from '../format.ts';
import { oldestFirst } from '../freshness-order.ts';
import { useLoad } from '../hooks.ts';
import { COLUMN_HEIGHT } from '../grid.ts';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

export function FreshnessWidget({ now, size, pixels }: WidgetProps) {
  const column = size === 'sm' && pixels !== undefined && pixels.height >= COLUMN_HEIGHT;
  const { data, error, loading } = useLoad(() => api.freshness(), [], 60_000);
  const stale = data?.sources.filter((s) => s.late).length ?? 0;
  // A narrow column lists the oldest sources that fit under the figure; the rest is one line that counts them.
  const total = data?.sources.length ?? 0;
  const fit = column && pixels ? Math.floor((pixels.height - 150) / 36) : total;
  const shown = fit >= total ? total : fit < 2 ? 0 : fit - 1;
  return (
    <Widget
      title="Atualização das fontes"
      column={column}
      to={{ page: 'status' }}
      now={now}
      loading={loading && !data}
      error={error}
      head={
        data && (
          <>
            <div class="big">{stale === 0 ? 'Em dia' : `${stale} ${stale === 1 ? 'atrasada' : 'atrasadas'}`}</div>
            <div class="muted">{total} {plural(total, 'fonte', 'fontes')}</div>
          </>
        )
      }
    >
      {data && (size !== 'sm' || column) && (
        <>
          {/* The one place where the age of the data is listed: each source with its last reading, the oldest first. The list scrolls with the widget. */}
          <ul class="rows tall">
            {oldestFirst(data.sources).slice(0, shown).map((s) => (
              <li key={`${s.sourceId}${s.institution}`} class={column ? 'stack' : undefined}>
                <span class="grow clip" data-tip={`${s.institution} (${s.sourceId})`}>
                  {s.institution} {!column && <span class="muted">({s.sourceId})</span>}
                </span>
                {!column && s.late && <span class="badge bad">atrasada</span>}
                <span class={s.late ? 'bad-text' : 'muted'} data-tip={s.lastUpdatedAt ?? undefined}>
                  {ago(s.lastUpdatedAt, now)}
                </span>
              </li>
            ))}
            {shown < total && shown > 0 && <li class="muted">+ {total - shown} {plural(total - shown, 'fonte', 'fontes')}</li>}
          </ul>
          {!column && data.quota.length > 0 && (
            <ul class="rows tall">
              <li class="list-title">Leituras do mês por banco</li>
              {data.quota.map((q) => (
                <li key={q.institutionKey}>
                  <div class="grow">
                    <div class="clip">{q.institution}</div>
                    <Meter fraction={q.used / q.limit} color={usageColor(q.used / q.limit)} tip={`${q.used} de ${q.limit} leituras`} />
                  </div>
                  <span class={q.level === 'ok' ? 'muted' : 'bad-text'} data-tip={`${q.used} de ${q.limit} leituras usadas neste mês`}>
                    {q.used} de {q.limit}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Widget>
  );
}
