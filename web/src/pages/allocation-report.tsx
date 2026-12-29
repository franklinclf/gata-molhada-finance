import { useRef, useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { ReportComparison, ReportReview, ReportSummary, TimelinePoint } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl, parseBrl } from '../format.ts';
import { Badge, Button, Chip, Panel } from '../ds.tsx';
import { Checkbox } from '../Checkbox.tsx';
import { askConfirm } from '../confirm.ts';
import { ScrollX } from '../ui.tsx';
import { useLoad } from '../hooks.ts';
import { Select } from '../Select.tsx';
import { invalidateData } from '../invalidate.ts';
import { CheckIcon, IconButton, TrashIcon, UploadIcon, XIcon } from '../icons.tsx';
import { Mark, OrientationMark } from '../marks.tsx';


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

const PRIORITY = { high: ['Prioridade alta', 'bad'], medium: ['Prioridade média', 'warn'], low: ['Prioridade baixa', 'muted'] } as const;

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
                {r.priority && <Badge tone={PRIORITY[r.priority][1]}>{PRIORITY[r.priority][0]}</Badge>}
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


/** The report's own table of classes, as printed, with the official target next to the adjusted one. */
function ClassTable({ review, hidden }: { review: ReportReview; hidden: boolean }) {
  const rows = review.classes.filter((c) => c.reported !== null);
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, c) => ({ value: sum.value + c.reported!.value, pct: sum.pct + c.reported!.pct, target: sum.target + c.reported!.adjustedTargetPct }), { value: 0, pct: 0, target: 0 });
  return (
    <div>
      <h4>Alocação por classe de ativo, como no relatório <Info label="Meta hoje e meta oficial" tip="Meta hoje é a meta ajustada ao patrimônio de agora. Meta oficial é a que vale quando todas as classes estão ativas, e é a que o plano guarda." /></h4>
      <ScrollX stickyFirst>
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
                <td><OrientationMark orientation={c.reported!.orientation ?? null} /></td>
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
      </ScrollX>
    </div>
  );
}

const asText = (n: number | null): string => (n === null ? '' : String(n).replace('.', ','));
const asNumber = (t: string): number | null | undefined => {
  if (t.trim() === '') return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined;
};

type EditBody = Parameters<typeof api.editAllocationReport>[1];

/** Corrections to what was read from the PDF: class targets, assets and the targets of indexers and issuers. */
function EditData({ review, busy, hidden, onSave, onCancel }: { review: ReportReview; busy: boolean; hidden: boolean; onSave: (body: EditBody) => void; onCancel: () => void }) {
  const [classes, setClasses] = useState(() => review.classes.map((c) => ({ name: c.name, target: asText(c.proposed.targetPct), cap: asText(c.proposed.capPct), min: c.proposed.minWealth === null ? '' : asText(c.proposed.minWealth / 100) })));
  const [assets, setAssets] = useState(() => review.assets.map((a) => ({ className: a.className, code: a.code, segment: a.segment ?? '', status: a.status as string, weight: asText(a.weightPct) })));
  const [slices, setSlices] = useState(() => review.values.filter((v) => v.kind !== 'segment').map((v) => ({ kind: v.kind as 'indexer' | 'issuer', name: v.name, className: v.className, target: asText(v.proposed) })));
  const [message, setMessage] = useState<string | null>(null);
  const patch = <T,>(list: T[], at: number, change: Partial<T>): T[] => list.map((x, i) => (i === at ? { ...x, ...change } : x));
  const sums = new Map<string, number>();
  for (const a of assets) if (a.status === 'recommended') sums.set(a.className, (sums.get(a.className) ?? 0) + (asNumber(a.weight) ?? 0));
  const save = () => {
    const body: EditBody = { classes: [], assets: [], slices: [] };
    for (const c of classes) {
      const [target, cap] = [asNumber(c.target), asNumber(c.cap)];
      const min = c.min.trim() === '' ? null : parseBrl(c.min, { allowZero: true });
      if (target === undefined || target === null || cap === undefined || (c.min.trim() !== '' && min === null)) return setMessage(`Confira a meta, o teto e o valor mínimo de ${c.name}.`);
      body.classes!.push({ name: c.name, targetPct: target, capPct: cap, minWealth: min });
    }
    for (const a of assets) {
      const weight = asNumber(a.weight);
      if (weight === undefined || !/^[A-Za-z0-9.\-]{1,20}$/.test(a.code.trim())) return setMessage(`Confira o código e o peso de ${a.code || 'um ativo'}.`);
      body.assets!.push({ className: a.className, code: a.code.trim().toUpperCase(), segment: a.segment.trim() === '' ? null : a.segment, status: a.status, weightPct: a.status === 'recommended' ? weight : null });
    }
    for (const x of slices) {
      const target = asNumber(x.target);
      if (target === undefined) return setMessage(`Confira a meta de ${x.name}.`);
      body.slices!.push({ kind: x.kind, name: x.name, targetPct: target });
    }
    setMessage(null);
    onSave(body);
  };
  return (
    <div class="alloc-edit-data">
      <div class="alloc-split">
        <div class="alloc-half">
          <h4>Classes</h4>
          <ScrollX stickyFirst>
            <table class="table">
              <thead><tr><th>Classe</th><th>Meta oficial (%)</th><th>Teto (%)</th><th>Zera até (R$)</th></tr></thead>
              <tbody>
                {classes.map((c, i) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td><input class="short" aria-label={`Meta de ${c.name}`} inputMode="decimal" value={c.target} onInput={(e) => setClasses(patch(classes, i, { target: (e.currentTarget as HTMLInputElement).value }))} /></td>
                    <td><input class="short" aria-label={`Teto de ${c.name}`} inputMode="decimal" value={c.cap} onInput={(e) => setClasses(patch(classes, i, { cap: (e.currentTarget as HTMLInputElement).value }))} /></td>
                    <td><input class="short" aria-label={`Valor mínimo de ${c.name}`} inputMode="decimal" value={c.min} placeholder={hidden ? '' : ''} onInput={(e) => setClasses(patch(classes, i, { min: (e.currentTarget as HTMLInputElement).value }))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </div>
        {slices.length > 0 && (
          <div class="alloc-half">
            <h4>Indexadores e emissores da renda fixa (% da classe)</h4>
            <ScrollX stickyFirst>
              <table class="table">
                <tbody>
                  {slices.map((x, i) => (
                    <tr key={x.kind + x.name}>
                      <td>{x.name} <span class="muted">{x.kind === 'indexer' ? 'indexador' : 'emissor'}</span></td>
                      <td><input class="short" aria-label={`Meta de ${x.name}`} inputMode="decimal" value={x.target} onInput={(e) => setSlices(patch(slices, i, { target: (e.currentTarget as HTMLInputElement).value }))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollX>
          </div>
        )}
      </div>
      <h4>Ativos ({assets.length})</h4>
      <div class="alloc-assets-edit">
        <ScrollX stickyFirst>
        <table class="table">
          <thead><tr><th>Código</th><th>Classe</th><th>Setor ou segmento</th><th>Situação</th><th>Peso (%)</th><th /></tr></thead>
          <tbody>
            {assets.map((a, i) => (
              <tr key={a.className + a.code + i}>
                <td><input class="short" aria-label="Código" value={a.code} onInput={(e) => setAssets(patch(assets, i, { code: (e.currentTarget as HTMLInputElement).value }))} /></td>
                <td>{a.className}</td>
                <td><input aria-label={`Setor de ${a.code}`} value={a.segment} onInput={(e) => setAssets(patch(assets, i, { segment: (e.currentTarget as HTMLInputElement).value }))} /></td>
                <td>
                  <Select ariaLabel={`Situação de ${a.code}`} value={a.status} onChange={(v) => setAssets(patch(assets, i, { status: v }))} options={[{ value: 'recommended', label: STATUS.recommended }, { value: 'approved', label: STATUS.approved }, { value: 'avoid', label: STATUS.avoid }]} />
                </td>
                <td><input class="short" aria-label={`Peso de ${a.code}`} inputMode="decimal" disabled={a.status !== 'recommended'} value={a.status === 'recommended' ? a.weight : ''} onInput={(e) => setAssets(patch(assets, i, { weight: (e.currentTarget as HTMLInputElement).value }))} /></td>
                <td><IconButton label={`Remover ${a.code}`} onClick={() => setAssets(assets.filter((_, at) => at !== i))}><TrashIcon /></IconButton></td>
              </tr>
            ))}
          </tbody>
        </table>
        </ScrollX>
      </div>
      <div class="muted">
        Soma dos pesos recomendados: {[...sums].map(([name, sum]) => `${name} ${num(Math.round(sum * 100) / 100)}%`).join(' · ') || 'nenhum'}. <Info label="Sobre a soma dos pesos" tip="Uma soma até 0,5 ponto acima de 100% é ajustada ao aplicar." />
      </div>
      {message && <div class="error">{message}</div>}
      <div class="loan-actions">
        <span class="grow" />
        <Button variant="link" onClick={onCancel}>Cancelar</Button>
        <Button variant="primary" disabled={busy} onClick={save}>Salvar correções</Button>
      </div>
    </div>
  );
}

function ReviewView({ review, hidden, busy, onApply, onEdit }: { review: ReportReview; hidden: boolean; busy: boolean; onApply: (sections: Section[], removeAssetIds: string[]) => void; onEdit: (body: EditBody) => void }) {
  const [editing, setEditing] = useState(false);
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
      <div class="alloc-meta">
        <span class="muted">{[review.profile, monthOf(review.month), review.baseDay ? `posição de ${dayOf(review.baseDay)}` : null, review.wealth !== null ? `patrimônio analisado ${brl(review.wealth, hidden)}` : null].filter(Boolean).join(' · ')}</span>
        {review.edited && <Badge tone="warn">Corrigido por você</Badge>}
        {!editing && <Chip onClick={() => setEditing(true)}>Corrigir dados lidos</Chip>}
      </div>
      {editing && <EditData review={review} busy={busy} hidden={hidden} onCancel={() => setEditing(false)} onSave={(body) => { setEditing(false); onEdit(body); }} />}
      {review.warnings.length > 0 && <div class="note">{review.warnings.join(' ')}</div>}
      <ClassTable review={review} hidden={hidden} />
      <details open={failed > 0}>
        <summary>
          <Mark tone={failed === 0 ? 'good' : 'bad'} label={failed === 0 ? 'Confere' : `${failed} não ${failed === 1 ? 'confere' : 'conferem'}`}>{failed === 0 ? <CheckIcon /> : <XIcon />}</Mark>
          <strong>Conferências</strong> <span class="muted">{review.checks.length - failed} de {review.checks.length} passam</span>
        </summary>
        <ul class="rows">
          {review.checks.map((c) => (
            <li key={c.label}>
              <Mark tone={c.ok ? 'good' : 'bad'} label={c.ok ? 'Confere' : 'Não confere'}>{c.ok ? <CheckIcon /> : <XIcon />}</Mark>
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
                <Checkbox label={`Aplicar ${label}`} state={chosen.has(key)} onChange={() => toggle(chosen, key, setChosen)} />
                <strong>{label}</strong> <span class="muted">{items.length} {items.length === 1 ? 'mudança' : 'mudanças'}</span> <Info label={`Sobre ${label}`} tip={help} />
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
                  <li class="muted">No plano, fora do relatório. Marque os que devem sair:</li>
                  {review.missing.map((m) => (
                    <li key={m.assetId}>
                      <label class="check grow">
                        <Checkbox label={`Remover ${m.code} do plano`} state={removed.has(m.assetId)} onChange={() => toggle(removed, m.assetId, setRemoved)} />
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
          <Button variant="primary" disabled={busy || chosen.size === 0} onClick={() => onApply([...chosen], chosen.has('assets') ? [...removed] : [])}>Aplicar as seções marcadas</Button>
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
        <Button variant="primary" size="sm" disabled={from === to} onClick={() => void go()}>Comparar</Button>
      </div>
      {result && (
        <>
          <ScrollX stickyFirst>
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
          </ScrollX>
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
          <h4>Atual e meta de cada classe, relatório a relatório <Info label="Como ler a tabela" tip="Cada célula mostra o peso na carteira e a meta, os dois como o relatório trazia na data dele." /></h4>
          <ScrollX stickyFirst>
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
          </ScrollX>
        </>
      )}
    </>
  );
}

const sectionNames = (sections: string[]): string => sections.map((s) => SECTIONS.find(([key]) => key === s)?.[1] ?? s).join(', ');

export function ReportPanel({ hidden, onApplied, onError }: { hidden: boolean; onApplied: (text: string) => void; onError: (m: string) => void }) {
  const history = useLoad(() => api.allocationReports(), []);
  const [current, setCurrent] = useState<{ id: string; review: ReportReview; rev: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const reports: ReportSummary[] = history.data?.reports ?? [];

  const picker = useRef<HTMLInputElement>(null);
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
      setCurrent({ id: read.id, review: read.review, rev: 0 });
      setAiNote(read.ai.asked ? read.ai.note : 'A IA não está ligada, então só as tabelas foram lidas, sem as recomendações e os comentários do consultor.');
      history.reload();
    }, 'Não foi possível ler o PDF.');
  };
  const open = (id: string) => guard(async () => { setAiNote(null); setCurrent({ id, review: (await api.allocationReport(id)).review, rev: 0 }); }, 'Não foi possível abrir o relatório.');
  const apply = (sections: Section[], removeAssetIds: string[]) =>
    guard(async () => {
      if (!current) return;
      const done = await api.applyAllocationReport(current.id, { sections, removeAssetIds });
      const a = done.applied;
      onApplied(`${done.adjustments.length > 0 ? `${done.adjustments.join(' ')} ` : ''}Relatório aplicado: ${a.classes} ${a.classes === 1 ? 'classe' : 'classes'}, ${a.values} ${a.values === 1 ? 'meta por divisão' : 'metas por divisão'}, ${a.assets} ${a.assets === 1 ? 'ativo' : 'ativos'}${a.removed > 0 ? `, ${a.removed} removido${a.removed === 1 ? '' : 's'}` : ''}.`);
      setCurrent({ id: current.id, review: (await api.allocationReport(current.id)).review, rev: current.rev + 1 });
      history.reload();
      invalidateData();
    }, 'Não foi possível aplicar.');
  const edit = (body: EditBody) =>
    guard(async () => {
      if (!current) return;
      const saved = await api.editAllocationReport(current.id, body);
      setCurrent({ id: current.id, review: saved.review, rev: current.rev + 1 });
    }, 'Não foi possível salvar as correções.');
  const remove = (id: string) =>
    guard(async () => {
      await api.deleteAllocationReport(id);
      if (current?.id === id) setCurrent(null);
      history.reload();
    }, 'Não foi possível excluir.');

  return (
    <Panel
      level={3}
      title="Análise do consultor"
      actions={
        <span class="icon-row">
          <Info label="Sobre a análise do consultor" tip={'Envie o PDF da análise de carteira. O app lê as tabelas que conhece e mostra o que mudaria no plano, com conferências (as metas somam 100%, a meta ajustada recalculada bate com a coluna Meta do relatório). Nada muda no plano até você aplicar, seção por seção.\nA IA lê o que o consultor diz (metas, recomendações, dicas, insights, riscos) e, se as tabelas não fecharem ou o formato for outro, lê as tabelas também. O texto vai ao modelo sem o nome do cliente, CPF, e-mail e telefone.\nSó o que foi lido fica guardado: o PDF e o nome do cliente não.'} />
          <IconButton label={busy ? 'Lendo o PDF…' : 'Enviar PDF da análise'} disabled={busy} onClick={() => picker.current?.click()}><UploadIcon /></IconButton>
          <input ref={picker} type="file" accept="application/pdf" hidden disabled={busy} onChange={(e) => { const input = e.currentTarget as HTMLInputElement; upload(input.files?.[0]); input.value = ''; }} />
        </span>
      }
    >
      {current && aiNote && <div class="note">{aiNote}</div>}
      {current && (
        <>
          <ReviewView key={`${current.id}:${current.rev}`} review={current.review} hidden={hidden} busy={busy} onApply={(sections, removeAssetIds) => void apply(sections, removeAssetIds)} onEdit={(body) => void edit(body)} />
          <div class="loan-actions"><Button variant="link" onClick={() => setCurrent(null)}>Fechar</Button></div>
        </>
      )}
      {reports.length > 0 && (
        <div class="alloc-split">
         <div class="alloc-half">
          <h4>Relatórios enviados</h4>
          <ul class="rows tall">
            {reports.map((r) => (
              <li key={r.id}>
                <span class="grow clip">{monthOf(r.month)} <span class="muted">{r.profile ?? ''}{r.baseDay ? `, posição de ${dayOf(r.baseDay)}` : ''}</span></span>
                <span class="muted">{r.appliedSections.length > 0 ? `aplicado: ${sectionNames(r.appliedSections)}` : 'não aplicado'}</span>
                <Button variant="link" disabled={busy} onClick={() => void open(r.id)}>Abrir</Button>
                <IconButton label="Excluir este relatório" disabled={busy} onClick={() => void askConfirm({ message: `Excluir o relatório de ${monthOf(r.month)} do histórico? O plano não muda.`, action: 'Excluir', danger: true }).then((ok) => { if (ok) void remove(r.id); })}><TrashIcon /></IconButton>
              </li>
            ))}
          </ul>
         </div>
         {reports.length >= 2 && <div class="alloc-half"><Comparison reports={reports} hidden={hidden} onError={onError} /></div>}
        </div>
      )}
    </Panel>
  );
}
