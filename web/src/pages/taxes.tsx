import { api } from '../api.ts';
import { Tabs } from '../ds.tsx';
import { useLoad } from '../hooks.ts';
import { patchParams, type Route } from '../router.ts';
import { Select } from '../Select.tsx';
import { Loading } from '../ui.tsx';
import { Declaration } from './taxes-declaration.tsx';
import { Documents } from './taxes-documents.tsx';
import { taxYearLabel } from './taxes-logic.ts';
import { Monthly } from './taxes-monthly.tsx';
import { Rules } from './taxes-rules.tsx';
import { Summary } from './taxes-summary.tsx';
import { usePayslipUpload } from './taxes-upload.tsx';

type Tab = 'resumo' | 'documentos' | 'declaracao' | 'mensal' | 'regras';
const TABS: Array<{ id: Tab; label: string }> = [{ id: 'resumo', label: 'Resumo' }, { id: 'documentos', label: 'Documentos' }, { id: 'declaracao', label: 'Declaração' }, { id: 'mensal', label: 'Imposto do mês' }, { id: 'regras', label: 'Regras' }];

export function TaxesPage({ route, now, hidden }: { route: Route; now: Date; hidden: boolean }) {
  const year = Number(route.params.get('year')) || undefined;
  const taxes = useLoad(() => api.taxes(year), [year]);
  const upload = usePayslipUpload();
  const tab = TABS.find((t) => t.id === route.params.get('tab'))?.id ?? 'resumo';
  const data = taxes.data;
  const content = () => {
    if (!data) return <Loading error={taxes.error} />;
    if (tab === 'documentos') return <Documents key={data.year} data={data} hidden={hidden} upload={upload} />;
    if (tab === 'declaracao') return <Declaration key={data.year} data={data} hidden={hidden} />;
    if (tab === 'mensal') return <Monthly key={data.year} data={data} hidden={hidden} now={now} day={route.params.get('lancar')} />;
    if (tab === 'regras') return <Rules key={data.year} data={data} />;
    return <Summary key={data.year} data={data} hidden={hidden} upload={upload} />;
  };
  return (
    <div class="page-body">
      <div class="page-title-row">
        <h1 class="page-title">Impostos</h1>
        {data && <Select ariaLabel="Ano" value={String(data.year)} onChange={(v) => patchParams({ year: v }, false)} options={data.years.map((y) => ({ value: String(y), label: taxYearLabel(y) }))} />}
      </div>
      <div class="tab-row">
        <Tabs label="Seções de impostos" items={TABS} value={tab} onChange={(id) => patchParams({ tab: id === 'resumo' ? null : id, lancar: null }, false)} />
      </div>
      {content()}
    </div>
  );
}
