import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { ReportComparison, ReportReview, ReportSummary, TimelinePoint } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Select } from '../Select.tsx';
import { invalidateData } from '../invalidate.ts';

const num = (v: number): string => (Math.round(v * 100) / 100).toString().replace('.', ',');
const pct = (v: number | null): string => (v === null ? '—' : `${num(v)}%`);
const shift = (before: number | null, after: number | null): string => (before === null ? `novo, ${pct(after)}` : before === after ? pct(after) : `${pct(before)} → ${pct(after)}`);
const monthOf = (month: string | null): string => (month === null ? 'sem mês' : `${month.slice(5)}/${month.slice(0, 4)}`);
const dayOf = (day: string | null): string => (day === null ? '' : `${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}`);

const STATUS = { recommended: 'Carteira recomendada', approved: 'Lista aprovada', avoid: 'Não recomendado' } as const;
const KIND = { indexer: 'indexador', issuer: 'emissor', segment: 'setor ou segmento' } as const;
const SECTIONS = [
  ['classes', 'Classes', 'Meta-base, teto e patrimônio mínimo de cada classe. O app ajusta a meta-base pelo patrimônio e chega à coluna Meta da tabela acima.'],
  ['values', 'Metas por divisão', 'Meta de cada indexador, emissor, setor e segmento dentro da classe.'],
  ['assets', 'Ativos', 'Situação, peso-alvo e setor ou segmento de cada ativo.'],
] as const;
type Section = (typeof SECTIONS)[number][0];

const PRIORITY = { high: ['Prioridade alta', 'badge bad'], medium: ['Prioridade média', 'badge warn'], low: ['Prioridade baixa', 'badge'] } as const;

function Notes({ title, items }: { title: string; items: Array<{ title: string; text: string }> }) {
  if (items.length === 0) return null;
  return (
    <details>
      <summary><strong>{title}</strong> <span class="muted">{items.length}</span></summary>
      <ul class="rows tall">
        {items.map((n) => (
          <li key={n.title + n.text}><span class="grow"><strong>{n.title}</strong><div class="muted">{n.text}</div></span></li>
        ))}
      </ul>
    </details>
  );
}

/** What the adviser says, read by the model from the text of the report. */
function Qualitative({ q }: { q: NonNullable<ReportReview['qualitative']> }) {
  return (
    <div class="alloc-says">
      <h4>O que o consultor diz</h4>
      {q.summary !== '' && <div>{q.summary}</div>}
      <Notes title="Metas" items={q.goals.map((g) => ({ title: g.targetPct !== null ? `${g.title} (${pct(g.targetPct)})` : g.title, text: `${g.className ? `${g.className}. ` : ''}${g.text}` }))} />
      {q.recommendations.length > 0 && (
        <details open>
          <summary><strong>Recomendações</strong> <span class="muted">{q.recommendations.length}</span></summary>
          <ul class="rows tall">
            {q.recommendations.map((r) => (
              <li key={r.title + r.text}>
                <span class="grow">
                  <strong>{r.title}</strong>
                  <div class="muted">{[r.className, r.assets.length > 0 ? r.assets.join(', ') : null].filter(Boolean).join(' · ')}</div>
                  <div class="muted">{r.text}</div>
                </span>
                {r.priority && <span class={PRIORITY[r.priority][1]}>{PRIORITY[r.priority][0]}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <Notes title="Insights" items={q.insights} />
      <Notes title="Dicas" items={q.tips} />
      <Notes title="Riscos e atenção" items={q.risks} />
      <Notes title="Por classe" items={q.classes.map((c) => ({ title: `${c.name}${c.orientation === 'continue' ? ' · continuar aportando' : c.orientation === 'stop' ? ' · parar de aportar' : ''}`, text: c.analysis }))} />
    </div>
  );
}

const ORIENTATION = { continue: ['Continuar aportando', 'badge good'], stop: ['Parar de aportar', 'badge warn'] } as const;

/** The report's own table of classes, as printed, with the official target next to the adjusted one. */
function ClassTable({ review, hidden }: { review: ReportReview; hidden: boolean }) {
  const rows = review.classes.filter((c) => c.reported !== null);
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, c) => ({ value: sum.value + c.reported!.value, pct: sum.pct + c.reported!.pct, target: sum.target + c.reported!.adjustedTargetPct }), { value: 0, pct: 0, target: 0 });
  return (
    <div>
      <h4>Alocação por classe de ativo, como no relatório</h4>
      <div class="table-scroll">
        <table class="table">
          <thead>
            <tr><th>Classe</th><th class="num">Valor atual</th><th class="num">Atual</th><th class="num">Meta hoje</th><th class="num">Meta oficial</th><th>Orientação</th></tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.name}>
                <td>{c.name}</td>
                <td class="num">{brl(c.reported!.value, hidden)}</td>
                <td class="num">{pct(c.reported!.pct)}</td>
                <td class="num">{pct(c.reported!.adjustedTargetPct)}</td>
                <td class="num">
                  {pct(c.proposed.targetPct)}
                  {c.proposed.minWealth !== null && <div class="muted">0% até {brl(c.proposed.minWealth, hidden)}</div>}
                  {c.proposed.capPct !== null && <div class="muted">teto {pct(c.proposed.capPct)}</div>}
                </td>
                <td>{c.reported!.orientation ? <span class={ORIENTATION[c.reported!.orientation][1]}>{ORIENTATION[c.reported!.orientation][0]}</span> : ''}</td>
              </tr>
            ))}
            <tr>
              <td><strong>Total</strong></td>
              <td class="num"><strong>{brl(total.value, hidden)}</strong></td>
              <td class="num">{pct(Math.round(total.pct * 10) / 10)}</td>
              <td class="num">{pct(Math.round(total.target * 10) / 10)}</td>
              <td />
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div class="muted">Meta hoje é a meta ajustada ao patrimônio de agora. Meta oficial é a que vale quando todas as classes estão ativas, e é a que o plano guarda.</div>
    </div>
  );
}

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
      <ClassTable review={review} hidden={hidden} />
      <details open={failed > 0}>
        <summary>
          <span class={failed === 0 ? 'badge good' : 'badge bad'}>{failed === 0 ? 'Confere' : `${failed} não ${failed === 1 ? 'confere' : 'conferem'}`}</span>
          <strong>Conferências</strong> <span class="muted">{review.checks.length - failed} de {review.checks.length} passam</span>
        </summary>
        <ul class="rows">
          {review.checks.map((c) => (
            <li key={c.label}>
              <span class={c.ok ? 'badge good' : 'badge bad'}>{c.ok ? 'Confere' : 'Não confere'}</span>
              <span class="grow">{c.label}{!c.ok && <div class="muted">{c.detail}</div>}</span>
            </li>
          ))}
        </ul>
      </details>
      {failed > 0 && <div class="note">Há conferências que não passaram: a leitura de alguma tabela pode estar errada. Confira os números antes de aplicar.</div>}
      {review.qualitative && <Qualitative q={review.qualitative} />}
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
                  <span>meta-base {shift(c.current?.targetPct ?? null, c.proposed.targetPct)}</span>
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

function Comparison({ reports, hidden, onError }: { reports: ReportSummary[]; hidden: boolean; onError: (m: string) => void }) {
  const ordered = [...reports].sort((a, b) => (a.baseDay ?? a.importedAt).localeCompare(b.baseDay ?? b.importedAt));
  const [from, setFrom] = useState(ordered[ordered.length - 2]!.id);
  const [to, setTo] = useState(ordered[ordered.length - 1]!.id);
  const [result, setResult] = useState<ReportComparison | null>(null);
  const timeline = useLoad(() => api.allocationReportTimeline(), [reports.length]);
  const label = (r: ReportSummary) => `${monthOf(r.month)}${r.baseDay ? ` (${dayOf(r.baseDay)})` : ''}`;
  const options = ordered.map((r) => ({ value: r.id, label: label(r) }));
  const go = async () => {
    try {
      setResult(await api.compareAllocationReports(from, to));
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível comparar.');
    }
  };
  const points: TimelinePoint[] = timeline.data?.points ?? [];
  const names = [...new Set(points.flatMap((p) => p.classes.map((c) => c.name)))];
  return (
    <>
      <h4>Comparar dois relatórios</h4>
      <div class="loan-actions">
        <Select ariaLabel="Relatório anterior" value={from} onChange={setFrom} options={options} />
        <span class="muted">para</span>
        <Select ariaLabel="Relatório novo" value={to} onChange={setTo} options={options} />
        <button class="primary small" disabled={from === to} onClick={() => void go()}>Comparar</button>
      </div>
      {result && (
        <>
          <table class="table">
            <thead><tr><th>Classe</th><th class="num">Atual antes</th><th class="num">Atual depois</th><th class="num">Meta antes</th><th class="num">Meta depois</th></tr></thead>
            <tbody>
              {result.classes.map((c) => (
                <tr key={c.name}>
                  <td>{c.name}</td>
                  <td class="num">{pct(c.from?.pct ?? null)}</td>
                  <td class="num">{pct(c.to?.pct ?? null)}</td>
                  <td class="num">{pct(c.from?.targetPct ?? null)}</td>
                  <td class="num">{pct(c.to?.targetPct ?? null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.from.wealth !== null && result.to.wealth !== null && <div class="muted">Patrimônio analisado: {brl(result.from.wealth, hidden)} → {brl(result.to.wealth, hidden)}.</div>}
          {result.assets.length === 0 ? (
            <div class="muted">Nenhum ativo mudou ({result.unchangedAssets} iguais).</div>
          ) : (
            <ul class="rows tall">
              {result.assets.map((a) => (
                <li key={`${a.className}${a.code}`}>
                  <span class="grow clip"><strong>{a.code}</strong> <span class="muted">{a.className}</span></span>
                  <span>{a.change === 'added' ? `entrou: ${STATUS[a.to!.status]}` : a.change === 'removed' ? `saiu: era ${STATUS[a.from!.status]}` : a.change === 'status' ? `${STATUS[a.from!.status]} → ${STATUS[a.to!.status]}` : `peso ${shift(a.from!.weightPct, a.to!.weightPct)}`}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {points.length >= 2 && (
        <>
          <h4>Atual e meta de cada classe, relatório a relatório</h4>
          <div class="table-scroll">
            <table class="table">
              <thead><tr><th>Classe</th>{points.map((p) => <th key={p.id} class="num">{monthOf(p.month)}</th>)}</tr></thead>
              <tbody>
                {names.map((name) => (
                  <tr key={name}>
                    <td>{name}</td>
                    {points.map((p) => {
                      const c = p.classes.find((x) => x.name === name);
                      return <td key={p.id} class="num">{c ? `${pct(c.pct)} / ${pct(c.targetPct)}` : '—'}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div class="muted">Cada célula mostra o peso na carteira e a meta, os dois como o relatório trazia na data dele.</div>
        </>
      )}
    </>
  );
}

const sectionNames = (sections: string[]): string => sections.map((s) => SECTIONS.find(([key]) => key === s)?.[1] ?? s).join(', ');

export function ReportPanel({ hidden, onApplied, onError }: { hidden: boolean; onApplied: (text: string) => void; onError: (m: string) => void }) {
  const history = useLoad(() => api.allocationReports(), []);
  const [current, setCurrent] = useState<{ id: string; review: ReportReview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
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
      const read = await api.uploadAllocationReport(file);
      setCurrent(read);
      setAiNote(read.ai.asked ? read.ai.note : 'A IA não está ligada, então só as tabelas foram lidas, sem as recomendações e os comentários do consultor.');
      history.reload();
    }, 'Não foi possível ler o PDF.');
  };
  const open = (id: string) => guard(async () => { setAiNote(null); setCurrent({ id, review: (await api.allocationReport(id)).review }); }, 'Não foi possível abrir o relatório.');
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
        <Info label="Sobre a análise do consultor" tip={'Envie o PDF da análise de carteira. O app lê as tabelas que conhece e mostra o que mudaria no plano, com conferências (as metas somam 100%, a meta ajustada recalculada bate com a coluna Meta do relatório). Nada muda no plano até você aplicar, seção por seção.\nA IA lê o que o consultor diz (metas, recomendações, dicas, insights, riscos) e, se as tabelas não fecharem ou o formato for outro, lê as tabelas também. O texto vai ao modelo sem o nome do cliente, CPF, e-mail e telefone.\nSó o que foi lido fica guardado: o PDF e o nome do cliente não.'} />
      </div>
      <div class="links">
        <label class="primary small file-pick">
          {busy ? 'Lendo…' : 'Enviar PDF da análise'}
          <input type="file" accept="application/pdf" hidden disabled={busy} onChange={(e) => { const input = e.currentTarget as HTMLInputElement; upload(input.files?.[0]); input.value = ''; }} />
        </label>
      </div>
      {current && aiNote && <div class="note">{aiNote}</div>}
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
          {reports.length >= 2 && <Comparison reports={reports} hidden={hidden} onError={onError} />}
        </>
      )}
    </div>
  );
}
