import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { ReportReview, ReportSummary } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { invalidateData } from '../invalidate.ts';

const num = (v: number): string => (Math.round(v * 100) / 100).toString().replace('.', ',');
const pct = (v: number | null): string => (v === null ? '—' : `${num(v)}%`);
const shift = (before: number | null, after: number | null): string => (before === null ? `novo, ${pct(after)}` : before === after ? pct(after) : `${pct(before)} → ${pct(after)}`);
const monthOf = (month: string | null): string => (month === null ? 'sem mês' : `${month.slice(5)}/${month.slice(0, 4)}`);
const dayOf = (day: string | null): string => (day === null ? '' : `${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}`);

const STATUS = { recommended: 'Carteira recomendada', approved: 'Lista aprovada', avoid: 'Não recomendado' } as const;
const KIND = { indexer: 'indexador', issuer: 'emissor', segment: 'setor ou segmento' } as const;
const SECTIONS = [
  ['classes', 'Classes', 'Meta, teto e patrimônio mínimo de cada classe.'],
  ['values', 'Metas por divisão', 'Meta de cada indexador, emissor, setor e segmento dentro da classe.'],
  ['assets', 'Ativos', 'Situação, peso-alvo e setor ou segmento de cada ativo.'],
] as const;
type Section = (typeof SECTIONS)[number][0];

function ReviewView({ review, hidden, busy, onApply }: { review: ReportReview; hidden: boolean; busy: boolean; onApply: (sections: Section[], removeAssetIds: string[]) => void }) {
  const changed = {
    classes: review.classes.filter((c) => c.change !== 'same'),
    values: review.values.filter((v) => v.change !== 'same'),
    assets: review.assets.filter((a) => a.change !== 'same'),
  };
  const [chosen, setChosen] = useState<Set<Section>>(new Set(SECTIONS.map(([key]) => key).filter((key) => changed[key].length > 0)));
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const toggle = <T,>(set: Set<T>, item: T, write: (next: Set<T>) => void) => {
    const next = new Set(set);
    if (next.has(item)) next.delete(item);
    else next.add(item);
    write(next);
  };
  const failed = review.checks.filter((c) => !c.ok).length;
  const nothing = changed.classes.length + changed.values.length + changed.assets.length === 0 && review.missing.length === 0;
  return (
    <div class="alloc-report">
      <div class="muted">
        {[review.profile, monthOf(review.month), review.baseDay ? `posição de ${dayOf(review.baseDay)}` : null, review.wealth !== null ? `patrimônio analisado ${brl(review.wealth, hidden)}` : null].filter(Boolean).join(' · ')}
      </div>
      {review.warnings.length > 0 && <div class="note">{review.warnings.join(' ')}</div>}
      <ul class="rows">
        {review.checks.map((c) => (
          <li key={c.label}>
            <span class={c.ok ? 'badge good' : 'badge bad'}>{c.ok ? 'Confere' : 'Não confere'}</span>
            <span class="grow clip">{c.label}</span>
            {!c.ok && <span class="muted">{c.detail}</span>}
          </li>
        ))}
      </ul>
      {failed > 0 && <div class="note">Há conferências que não passaram: a leitura de alguma tabela pode estar errada. Confira os números antes de aplicar.</div>}
      {nothing && <div class="muted">O plano já está igual a este relatório.</div>}
      {SECTIONS.map(([key, label, help]) => {
        const items = changed[key];
        if (items.length === 0 && !(key === 'assets' && review.missing.length > 0)) return null;
        return (
          <details key={key} open={key === 'classes'}>
            <summary>
              <label class="check">
                <input type="checkbox" checked={chosen.has(key)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(chosen, key, setChosen)} />
                <strong>{label}</strong> <span class="muted">{items.length} {items.length === 1 ? 'mudança' : 'mudanças'}. {help}</span>
              </label>
            </summary>
            <ul class="rows tall">
              {key === 'classes' && review.classes.filter((c) => c.change !== 'same').map((c) => (
                <li key={c.name}>
                  <span class="grow clip">{c.name} <span class="muted">{c.change === 'new' ? 'nova' : 'alterada'}</span></span>
                  <span>meta {shift(c.current?.targetPct ?? null, c.proposed.targetPct)}</span>
                  {(c.proposed.capPct !== null || (c.current?.capPct ?? null) !== null) && <span class="muted">teto {shift(c.current?.capPct ?? null, c.proposed.capPct)}</span>}
                  {(c.proposed.minWealth !== null || (c.current?.minWealth ?? null) !== null) && <span class="muted">a partir de {c.proposed.minWealth === null ? '—' : brl(c.proposed.minWealth, hidden)}</span>}
                </li>
              ))}
              {key === 'values' && changed.values.map((v) => (
                <li key={`${v.className}${v.kind}${v.name}`}>
                  <span class="grow clip">{v.name} <span class="muted">{v.className}, {KIND[v.kind]}{v.known ? '' : ', novo'}</span></span>
                  <span>{shift(v.current, v.proposed)}</span>
                </li>
              ))}
              {key === 'assets' && changed.assets.map((a) => (
                <li key={`${a.className}${a.code}`}>
                  <span class="grow clip"><strong>{a.code}</strong> <span class="muted">{a.className}{a.segment ? `, ${a.segment}` : ''}</span></span>
                  <span class="muted">{a.current && a.current.status !== a.status ? `${STATUS[a.current.status]} → ` : ''}{STATUS[a.status]}</span>
                  {a.status === 'recommended' && <span>{shift(a.current?.weightPct ?? null, a.weightPct)}</span>}
                </li>
              ))}
              {key === 'assets' && review.missing.length > 0 && (
                <>
                  <li class="muted">No plano, mas fora do relatório. Marque os que devem sair do plano:</li>
                  {review.missing.map((m) => (
                    <li key={m.assetId}>
                      <label class="check grow">
                        <input type="checkbox" checked={removed.has(m.assetId)} onChange={() => toggle(removed, m.assetId, setRemoved)} />
                        <strong>{m.code}</strong> <span class="muted">{m.className}</span>
                      </label>
                    </li>
                  ))}
                </>
              )}
            </ul>
          </details>
        );
      })}
      {!nothing && (
        <div class="loan-actions">
          <span class="grow" />
          <button class="primary" disabled={busy || chosen.size === 0} onClick={() => onApply([...chosen], chosen.has('assets') ? [...removed] : [])}>Aplicar as seções marcadas</button>
        </div>
      )}
    </div>
  );
}

const sectionNames = (sections: string[]): string => sections.map((s) => SECTIONS.find(([key]) => key === s)?.[1] ?? s).join(', ');

export function ReportPanel({ hidden, onApplied, onError }: { hidden: boolean; onApplied: (text: string) => void; onError: (m: string) => void }) {
  const history = useLoad(() => api.allocationReports(), []);
  const [current, setCurrent] = useState<{ id: string; review: ReportReview } | null>(null);
  const [busy, setBusy] = useState(false);
  const reports: ReportSummary[] = history.data?.reports ?? [];

  const guard = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      onError(e instanceof Error ? e.message : fallback);
    } finally {
      setBusy(false);
    }
  };
  const upload = (file: File | undefined) => {
    if (!file) return;
    void guard(async () => {
      setCurrent(await api.uploadAllocationReport(file));
      history.reload();
    }, 'Não foi possível ler o PDF.');
  };
  const open = (id: string) => guard(async () => setCurrent({ id, review: (await api.allocationReport(id)).review }), 'Não foi possível abrir o relatório.');
  const apply = (sections: Section[], removeAssetIds: string[]) =>
    guard(async () => {
      if (!current) return;
      const done = await api.applyAllocationReport(current.id, { sections, removeAssetIds });
      const a = done.applied;
      onApplied(`Relatório aplicado: ${a.classes} ${a.classes === 1 ? 'classe' : 'classes'}, ${a.values} ${a.values === 1 ? 'meta por divisão' : 'metas por divisão'}, ${a.assets} ${a.assets === 1 ? 'ativo' : 'ativos'}${a.removed > 0 ? `, ${a.removed} removido${a.removed === 1 ? '' : 's'}` : ''}.`);
      setCurrent({ id: current.id, review: (await api.allocationReport(current.id)).review });
      history.reload();
      invalidateData();
    }, 'Não foi possível aplicar.');
  const remove = (id: string) =>
    guard(async () => {
      await api.deleteAllocationReport(id);
      if (current?.id === id) setCurrent(null);
      history.reload();
    }, 'Não foi possível excluir.');

  return (
    <div class="panel">
      <div class="panel-head">
        <h3>Análise do consultor</h3>
        <Info label="Sobre a análise do consultor" tip={'Envie o PDF da análise de carteira. O app lê as tabelas sem IA e mostra o que mudaria no plano, com conferências (as metas somam 100%, a meta ajustada recalculada bate com a coluna Meta do relatório). Nada muda no plano até você aplicar, seção por seção.\nSó os números lidos ficam guardados: o PDF e o nome do cliente não.'} />
      </div>
      <div class="links">
        <label class="primary small file-pick">
          {busy ? 'Lendo…' : 'Enviar PDF da análise'}
          <input type="file" accept="application/pdf" hidden disabled={busy} onChange={(e) => { const input = e.currentTarget as HTMLInputElement; upload(input.files?.[0]); input.value = ''; }} />
        </label>
      </div>
      {current && (
        <>
          <ReviewView key={current.id + current.review.checks.length + current.review.assets.map((a) => a.change).join('')} review={current.review} hidden={hidden} busy={busy} onApply={(sections, removeAssetIds) => void apply(sections, removeAssetIds)} />
          <div class="loan-actions"><button class="link" onClick={() => setCurrent(null)}>Fechar</button></div>
        </>
      )}
      {reports.length > 0 && (
        <>
          <h4>Relatórios enviados</h4>
          <ul class="rows tall">
            {reports.map((r) => (
              <li key={r.id}>
                <span class="grow clip">{monthOf(r.month)} <span class="muted">{r.profile ?? ''}{r.baseDay ? `, posição de ${dayOf(r.baseDay)}` : ''}</span></span>
                <span class="muted">{r.appliedSections.length > 0 ? `aplicado: ${sectionNames(r.appliedSections)}` : 'não aplicado'}</span>
                <button class="link" disabled={busy} onClick={() => void open(r.id)}>Abrir</button>
                <button class="link" disabled={busy} onClick={() => window.confirm('Excluir este relatório do histórico? O plano não muda.') && void remove(r.id)}>Excluir</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
