import { api } from '../api.ts';
import { Info } from '../Info.tsx';
import { fullDay } from '../invest-parts.tsx';
import { useLoad } from '../hooks.ts';
import { Widget } from '../Widget.tsx';
import type { WidgetProps } from './index.ts';

/** What the owner's real estate funds filed, newest first. A fund with nothing read yet still links to its page. */
export function InvDocsWidget({ now }: WidgetProps) {
  const { data, error, loading } = useLoad(() => api.fundDocuments(), []);
  const funds = data?.funds ?? [];
  const docs = funds.flatMap((f) => f.docs.map((d) => ({ ...d, code: f.code }))).sort((a, b) => b.on.localeCompare(a.on) || b.id - a.id);
  const unread = funds.filter((f) => f.docs.length === 0);
  return (
    <Widget
      title="Documentos dos fundos"
      now={now}
      loading={loading && !data}
      error={error}
      empty={data && funds.length === 0 ? 'Nenhum fundo imobiliário' : undefined}
      actions={<Info tip="Relatórios, avisos, fatos relevantes e assembleias que os seus fundos imobiliários publicam no Fundos.NET. Cada linha abre o documento." />}
    >
      <ul class="rows">
        {unread.map((f) => (
          <li key={f.code}>
            <a class="grow" href={f.page} target="_blank" rel="noopener noreferrer">{f.code}: abrir no Fundos.NET</a>
          </li>
        ))}
        {docs.map((d) => (
          <li key={d.id}>
            <a class="grow" href={d.url} target="_blank" rel="noopener noreferrer">
              <div>{d.title}</div>
              <div class="muted fine">{d.code} · {fullDay(d.on)}{d.ref ? ` · referência ${d.ref}` : ''}</div>
            </a>
          </li>
        ))}
      </ul>
    </Widget>
  );
}
