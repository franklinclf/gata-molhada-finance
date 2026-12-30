import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { FillSuggestion, AllocationView, AssetStatus, AssetView, ClassView, DimensionView, Orientation, Plan, PlanClass, PlanDimension, PlanValue, PositionAssignment } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl, parseBrl, percent } from '../format.ts';
import { Button, Chip, Field, Panel } from '../ds.tsx';
import { Checkbox } from '../Checkbox.tsx';
import { askConfirm } from '../confirm.ts';
import { dismissUndo, offerUndo } from '../undo.ts';
import { useLoad } from '../hooks.ts';
import { invalidateData } from '../invalidate.ts';
import { Select } from '../Select.tsx';
import { Loading, Switch } from '../ui.tsx';
import { Mark, OrientationMark, type Tone } from '../marks.tsx';
import { AlertIcon, BanIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, IconButton, PauseIcon, PencilIcon, PlusIcon, StarIcon, TrashIcon } from '../icons.tsx';
import { ReportPanel } from './allocation-report.tsx';
import { BalancePanel } from './allocation-balance.tsx';
import { PositionsPanel } from './allocation-positions.tsx';
import { summarize } from './allocation-summary.ts';

const num = (v: number): string => (Math.round(v * 10) / 10).toString().replace('.', ',');
const FAMILY_OPTIONS = ['Renda fixa', 'Ações', 'Fundos imobiliários', 'BDRs', 'ETFs', 'Fundos', 'COE', 'Previdência', 'Outros'];

/** A bar for the current share with a mark at the target: where it is and where it should be, in one glance. */
function TargetBar({ pct, target, max }: { pct: number; target: number | null; max: number }) {
  const scale = Math.max(max, 1);
  return (
    <span class="target-bar" role="img" aria-label={`Atual ${percent(pct / 100)}${target === null ? '' : `, meta ${num(target)}%`}`}>
      <i style={{ width: `${Math.min(100, (pct / scale) * 100)}%` }} />
      {target !== null && <b style={{ left: `${Math.min(100, (target / scale) * 100)}%` }} />}
    </span>
  );
}

function DimensionTable({ dimension, hidden }: { dimension: DimensionView; hidden: boolean }) {
  const max = Math.max(...dimension.values.map((v) => Math.max(v.pct, v.targetPct ?? 0)), 1);
  return (
    <div class="alloc-dim">
      <h4>{dimension.name}</h4>
      <ul class="rows">
        {dimension.values.map((v) => (
          <li key={v.id ?? 'none'} class="alloc-row alloc-cols alloc-nested">
            <span class="c-name clip" data-tip={v.name}>{v.name}</span>
            <TargetBar pct={v.pct} target={v.targetPct} max={max} />
            <span class="alloc-figs">
              <span class="alloc-num">{percent(v.pct / 100)}{v.targetPct !== null && <span class="muted"> / {num(v.targetPct)}%</span>}</span>
              <span class="alloc-money">{brl(v.value, hidden)}</span>
            </span>
            <OrientationMark orientation={v.orientation} />
            <span aria-hidden="true" />
          </li>
        ))}
      </ul>
    </div>
  );
}

const STATUS: Record<AssetStatus, { label: string; tone: Tone; icon: () => preact.JSX.Element }> = {
  recommended: { label: 'Carteira recomendada', tone: 'good', icon: CheckIcon },
  approved: { label: 'Lista aprovada', tone: 'info', icon: StarIcon },
  avoid: { label: 'Não recomendada', tone: 'bad', icon: BanIcon },
};

function AssetsTable({ c, hidden, onRemove }: { c: ClassView; hidden: boolean; onRemove: (id: string) => void }) {
  const missing = c.assets.filter((a) => a.status === 'recommended' && !a.held);
  return (
    <div class="alloc-dim">
      <h4>Ativos da lista do consultor</h4>
      <ul class="rows">
        {c.assets.map((a: AssetView) => (
          <li key={a.id} class="alloc-row alloc-asset">
            <span class="c-name clip" data-tip={a.values.map((v) => `${v.dimension}: ${v.value}`).join('\n') || a.code}>
              <strong>{a.code}</strong>
              {a.values.length > 0 && <span class="muted"> {a.values.map((v) => v.value).join(' · ')}</span>}
            </span>
            <Mark tone={STATUS[a.status].tone} label={STATUS[a.status].label}>
              {(() => { const Icon = STATUS[a.status].icon; return <Icon />; })()}
            </Mark>
            <span class="alloc-num">{a.held ? percent(a.pct / 100) : '—'}{a.weightPct !== null && <span class="muted"> / {num(a.weightPct)}%</span>}</span>
            <span class="alloc-money muted">{a.held ? brl(a.value, hidden) : a.targetValue !== null ? `falta ${brl(a.targetValue, hidden)}` : '—'}</span>
            <OrientationMark orientation={a.orientation} />
            <IconButton label={`Remover ${a.code} da lista`} onClick={() => onRemove(a.id)}><TrashIcon /></IconButton>
          </li>
        ))}
      </ul>
      {missing.length > 0 && <div class="muted alloc-note">{missing.length} {missing.length === 1 ? 'ativo recomendado ainda não está' : 'ativos recomendados ainda não estão'} na carteira: {missing.map((a) => a.code).join(', ')}.</div>}
      {c.unlisted.length > 0 && <div class="muted alloc-note">Fora da lista: {c.unlisted.map((u) => u.name).join(', ')}.</div>}
    </div>
  );
}

function ImportBox({ c, onDone, onError }: { c: ClassView; onDone: (text: string) => void; onError: (m: string) => void }) {
  const [text, setText] = useState('');
  const [dimensionId, setDimensionId] = useState(c.dimensions[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const { report } = await api.importAllocationAssets({ classId: c.id, text, ...(dimensionId !== '' ? { dimensionId } : {}) });
      setText('');
      onDone(`${report.added} ${report.added === 1 ? 'ativo novo' : 'ativos novos'}, ${report.updated} ${report.updated === 1 ? 'atualizado' : 'atualizados'}${report.createdValues.length > 0 ? `, valores criados: ${report.createdValues.join(', ')}` : ''}${report.skipped.length > 0 ? `. Ignorado: ${report.skipped.join('; ')}` : ''}.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível importar.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="alloc-import">
      <Field label="Tabela do consultor" info="Um ativo por linha, com o código primeiro. O resto é reconhecido (peso em %, situação, setor).">
        <textarea aria-label="Lista de ativos" rows={5} placeholder={'WEGE3; Motores e Compressores; 7,5%; Carteira recomendada\nPETR4; Petróleo e Gás; Não recomendada'} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} />
      </Field>
      {c.dimensions.length > 0 && (
        <Field group label="O texto livre de cada linha é o valor de">
          <Select ariaLabel="Divisão do texto" value={dimensionId} onChange={setDimensionId} options={[{ value: '', label: 'Nenhuma (ignorar)' }, ...c.dimensions.map((d) => ({ value: d.id, label: d.name }))]} />
        </Field>
      )}
      <Button variant="primary" size="sm" disabled={busy || text.trim() === ''} onClick={() => void go()}>Importar</Button>
    </div>
  );
}

function ClassRow({ c, hidden, max, open, onToggle, config, onRemoveAsset, onImported, onError }: { c: ClassView; hidden: boolean; max: number; open: boolean; onToggle: () => void; config: Plan; onRemoveAsset: (config: Plan, id: string) => void; onImported: (text: string) => void; onError: (m: string) => void }) {
  const [importing, setImporting] = useState(false);
  const note = c.inactive ? `Meta zerada até o patrimônio analisado passar de ${brl(c.minWealth ?? 0, hidden)}; a parte dela foi para as outras classes.` : c.capped ? `Meta travada no limite de ${num(c.capPct ?? 0)}%.` : null;
  return (
    <li class="alloc-class">
      <button class="alloc-head alloc-cols" onClick={onToggle} aria-expanded={open}>
        <span class="c-name clip">{c.name}</span>
        <TargetBar pct={c.pct} target={c.adjustedPct} max={max} />
        <span class="alloc-figs">
          <span class="alloc-num">
            {percent(c.pct / 100)}<span class="muted"> / {num(c.adjustedPct)}%</span>
          </span>
          <span class="alloc-money">{brl(c.value, hidden)}</span>
        </span>
        <OrientationMark orientation={c.orientation} />
        <span class="c-chevron" aria-hidden="true">{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</span>
      </button>
      {open && (
        <div class="alloc-body">
          <div class="muted alloc-note">
            {c.adjustedPct !== c.targetPct ? <Info label={`Sobre a meta de ${c.name}`} tip={`A meta-base é ${num(c.targetPct)}%. Ela é ajustada ao tamanho do patrimônio, e a meta que vale hoje é ${num(c.adjustedPct)}%.`}>Meta {num(c.adjustedPct)}%</Info> : `Meta ${num(c.adjustedPct)}%`} · {c.gap > 0 ? `faltam ${brl(c.gap, hidden)} para a meta` : c.gap < 0 ? `${brl(-c.gap, hidden)} acima da meta` : 'na meta'} · {c.positionCount} {c.positionCount === 1 ? 'posição' : 'posições'}
          </div>
          {note && <div class="muted alloc-note">{note}</div>}
          {c.dimensions.length === 0 && <div class="muted alloc-note">Sem divisões. <Info label="Como dividir a classe" tip="Em Editar, acrescente setor, indexador, emissor ou o que fizer sentido para esta classe." /></div>}
          {c.dimensions.map((d) => (
            <DimensionTable key={d.id} dimension={d} hidden={hidden} />
          ))}
          {c.assets.length > 0 && <AssetsTable c={c} hidden={hidden} onRemove={(id) => onRemoveAsset(config, id)} />}
          <div class="links">
            <Chip icon={<PlusIcon />} aria-expanded={importing} aria-label={c.assets.length > 0 ? 'Colar mais ativos do consultor' : 'Colar lista de ativos do consultor'} data-tip={c.assets.length > 0 ? 'Colar mais ativos do consultor' : 'Colar lista de ativos do consultor'} onClick={() => setImporting(!importing)}>{c.assets.length > 0 ? 'Colar mais' : 'Colar lista'}</Chip>
          </div>
          {importing && <ImportBox c={c} onError={onError} onDone={(text) => { onImported(text); setImporting(false); }} />}
        </div>
      )}
    </li>
  );
}

const newId = () => Math.random().toString(36).slice(2, 10);

function ClassEditor({ cls, onChange, onRemove }: { cls: PlanClass; onChange: (next: PlanClass) => void; onRemove: () => void }) {
  const set = (patch: Partial<PlanClass>) => onChange({ ...cls, ...patch });
  const setDim = (id: string, patch: Partial<PlanDimension>) => set({ dimensions: cls.dimensions.map((d) => (d.id === id ? { ...d, ...patch } : d)) });
  const setValue = (dimId: string, id: string, patch: Partial<PlanValue>) => setDim(dimId, { values: cls.dimensions.find((d) => d.id === dimId)!.values.map((v) => (v.id === id ? { ...v, ...patch } : v)) });
  const pctValue = (text: string): number | null => {
    const n = Number(text.replace(',', '.'));
    return text.trim() === '' || !Number.isFinite(n) ? null : n;
  };
  return (
    <li class="alloc-edit">
      <div class="alloc-edit-head">
        <Field class="grow" label="Classe">
          <input aria-label="Nome da classe" value={cls.name} maxLength={60} onInput={(e) => set({ name: (e.currentTarget as HTMLInputElement).value })} />
        </Field>
        <Field label="Meta (%)">
          <input aria-label={`Meta de ${cls.name}`} inputMode="decimal" value={String(cls.targetPct).replace('.', ',')} disabled={cls.outside} onInput={(e) => set({ targetPct: pctValue((e.currentTarget as HTMLInputElement).value) ?? 0 })} />
        </Field>
        <Field label="Limite (%)">
          <input aria-label={`Limite de ${cls.name}`} inputMode="decimal" placeholder="sem" value={cls.capPct === null ? '' : String(cls.capPct).replace('.', ',')} disabled={cls.outside} onInput={(e) => set({ capPct: pctValue((e.currentTarget as HTMLInputElement).value) })} />
        </Field>
        <Field label="Só vale a partir de (R$)">
          <input aria-label={`Patrimônio mínimo de ${cls.name}`} inputMode="decimal" placeholder="sempre" value={cls.minWealth === null ? '' : String(cls.minWealth / 100).replace('.', ',')} disabled={cls.outside} onInput={(e) => set({ minWealth: parseBrl((e.currentTarget as HTMLInputElement).value, { allowZero: true }) })} />
        </Field>
        <Field group label="Entram aqui por padrão">
          <Select ariaLabel={`Tipo padrão de ${cls.name}`} value={cls.autoKind ?? ''} onChange={(v) => set({ autoKind: v === '' ? null : v })} options={[{ value: '', label: 'Nenhum (escolho à mão)' }, ...FAMILY_OPTIONS.map((k) => ({ value: k, label: k }))]} />
        </Field>
      </div>
      <div class="alloc-edit-flags">
        <Switch label="Fora da análise (reserva de emergência)" checked={cls.outside} onChange={(outside) => set({ outside })} />
        <Button variant="link" onClick={onRemove}>Remover classe</Button>
      </div>
      {cls.dimensions.map((d) => (
        <div key={d.id} class="alloc-edit-dim">
          <div class="alloc-edit-head">
            <Field class="grow" label="Divisão (setor, indexador, emissor…)">
              <input aria-label="Nome da divisão" value={d.name} maxLength={60} onInput={(e) => setDim(d.id, { name: (e.currentTarget as HTMLInputElement).value })} />
            </Field>
            <Field group label="Preencher sozinho por">
              <Select ariaLabel={`Preenchimento de ${d.name}`} value={d.auto ?? ''} onChange={(v) => setDim(d.id, { auto: v === 'indexer' || v === 'issuer' ? v : null })} options={[{ value: '', label: 'Nada (escolho à mão)' }, { value: 'indexer', label: 'Indexador do título' }, { value: 'issuer', label: 'Emissor (público, bancário, privado)' }]} />
            </Field>
            <Button variant="link" onClick={() => set({ dimensions: cls.dimensions.filter((x) => x.id !== d.id) })}>Remover divisão</Button>
          </div>
          <ul class="alloc-edit-values">
            {d.values.map((v) => (
              <li key={v.id}>
                <input aria-label="Nome do valor" class="grow" value={v.name} maxLength={60} onInput={(e) => setValue(d.id, v.id, { name: (e.currentTarget as HTMLInputElement).value })} />
                <input aria-label={`Meta de ${v.name} (% da classe)`} class="short" inputMode="decimal" placeholder="meta %" value={v.targetPct === null ? '' : String(v.targetPct).replace('.', ',')} onInput={(e) => setValue(d.id, v.id, { targetPct: pctValue((e.currentTarget as HTMLInputElement).value) })} />
                <input aria-label={`Outros nomes de ${v.name}`} class="aliases" placeholder="outros nomes (CDI, Selic)" value={v.aliases.join(', ')} onInput={(e) => setValue(d.id, v.id, { aliases: (e.currentTarget as HTMLInputElement).value.split(',').map((a) => a.trim()).filter((a) => a !== '') })} />
                <IconButton label={`Remover ${v.name || 'valor'}`} onClick={() => setDim(d.id, { values: d.values.filter((x) => x.id !== v.id) })}><TrashIcon /></IconButton>
              </li>
            ))}
          </ul>
          <Chip onClick={() => setDim(d.id, { values: [...d.values, { id: newId(), name: '', targetPct: null, aliases: [] }] })}>+ Valor</Chip>
        </div>
      ))}
      <Chip onClick={() => set({ dimensions: [...cls.dimensions, { id: newId(), name: '', auto: null, values: [] }] })}>+ Divisão</Chip>
    </li>
  );
}

/** What the portfolio still lacks (a class, a sector, a segment), with a model's proposals to accept or not. */
function GapsPanel({ view, onApplied, onError }: { view: AllocationView; onApplied: (text: string) => void; onError: (m: string) => void }) {
  const status = useLoad(() => api.chatStatus(), []);
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<FillSuggestion[] | null>(null);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const classes = view.gaps.filter((g) => g.needsClass).length;
  const divisions = view.gaps.filter((g) => g.dimensions.length > 0).length;
  const ask = async () => {
    setBusy(true);
    setNote(null);
    try {
      const reply = await api.suggestAllocationFill();
      setSuggestions(reply.suggestions);
      setSkipped(new Set());
      setNote(reply.suggestions.length === 0 ? 'Nenhuma sugestão desta vez.' : reply.stoppedBy === 'budget' ? 'O limite de gasto com IA do mês foi atingido, então só uma parte foi perguntada.' : reply.stoppedBy === 'error' ? 'O modelo falhou antes de terminar, então só uma parte foi perguntada.' : null);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível consultar o modelo.');
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!suggestions) return;
    const chosen = suggestions.filter((s) => !skipped.has(s.key));
    // A change in bulk proposed by the AI waits for a confirmation above 20 items.
    if (chosen.length > 20 && !(await askConfirm({ message: `Preencher ${chosen.length} posições com o que a IA propôs?`, action: 'Aplicar' }))) return;
    setBusy(true);
    try {
      const reply = await api.applyAllocationFill(chosen.map((s) => ({ key: s.key, ...(s.classId !== null ? { classId: s.classId } : {}), ...(s.values.length > 0 ? { values: s.values.map((v) => ({ dimensionId: v.dimensionId, ...(v.valueId !== null ? { valueId: v.valueId } : { valueName: v.valueName }) })) } : {}) })));
      setSuggestions(null);
      onApplied(`${reply.applied} ${reply.applied === 1 ? 'posição preenchida' : 'posições preenchidas'}${reply.created.length > 0 ? `; valores novos: ${reply.created.join(', ')}` : ''}.${chosen.some((s) => s.classId !== null) ? ' Peça as sugestões de novo para preencher setores e segmentos das posições que entraram em uma classe.' : ''}`);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível aplicar.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel level={3} title="Lacunas a preencher" actions={<Info label="Sobre as lacunas" tip={'O Pluggy não informa setor, segmento nem a classe de alguns ativos (um ETF de CDI, por exemplo). Setor e segmento de ativos da B3 vêm do Yahoo Finance quando ele conhece; a IA, se ligada, propõe o resto, preferindo os valores que você já tem. Nada é salvo até você aceitar. Ela devolve vazio quando não conhece o ativo.\nDepois de aceitar uma classe, peça de novo para preencher os setores das posições que entraram nela.'} />}>
      <div class="muted">
        {classes > 0 ? `${classes} ${classes === 1 ? 'posição sem classe' : 'posições sem classe'}` : ''}
        {classes > 0 && divisions > 0 ? ' · ' : ''}
        {divisions > 0 ? `${divisions} ${divisions === 1 ? 'posição sem' : 'posições sem'} valor em alguma divisão (setor, segmento...)` : ''}
      </div>
      {suggestions === null ? (
        <div class="links">
          <Button variant="primary" disabled={busy} onClick={() => void ask()}>{busy ? 'Consultando…' : 'Sugerir'}</Button>
          {status.data?.available === false && <span class="muted">IA desligada: só o que o mercado informa.</span>}
        </div>
      ) : (
        <>
          {suggestions.length > 0 && (
            <ul class="rows tall">
              {suggestions.map((s) => (
                <li key={s.key}>
                  <label class="check grow">
                    <Checkbox label={`Aplicar em ${s.name}`} state={!skipped.has(s.key)} onChange={() => setSkipped((prev) => { const next = new Set(prev); if (next.has(s.key)) next.delete(s.key); else next.add(s.key); return next; })} />
                    <span class="grow clip"><strong>{s.name}</strong></span>
                  </label>
                  <span class="muted">
                    {[s.className !== null ? `classe: ${s.className}` : null, ...s.values.map((v) => `${v.dimensionName}: ${v.valueName}${v.isNew ? ' (novo)' : ''}`)].filter(Boolean).join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div class="loan-actions">
            <span class="grow" />
            <Button variant="link" onClick={() => setSuggestions(null)}>Descartar</Button>
            {suggestions.length > 0 && <Button variant="primary" disabled={busy || skipped.size === suggestions.length} onClick={() => void apply()}>Aplicar as marcadas</Button>}
          </div>
        </>
      )}
      {note && <div class="muted">{note}</div>}
    </Panel>
  );
}

/** Where the portfolio stands: its size, how far the classes are from their targets, and what needs the owner's hand. */
function SummaryPanel({ view, hidden }: { view: AllocationView; hidden: boolean }) {
  const s = summarize(view);
  const sumOff = Math.abs(view.targetSum - 100) > 0.01;
  const sign = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v))}`;
  return (
    <Panel level={3} title="Resumo" actions={<Info label="Sobre o resumo" tip={'A distância é a parte da carteira que teria de mudar de mãos para tudo ficar na meta: metade da soma dos desvios das classes, em pontos percentuais. Uma classe está na meta quando fica a até 2 p.p. dela.\nO patrimônio analisado deixa de fora a reserva e as posições sem classe.'} />}>
      <ul class="rows alloc-summary">
        <li><span class="grow muted">Patrimônio analisado</span><strong>{brl(view.wealth, hidden)}</strong></li>
        {view.outside > 0 && <li><span class="grow muted">Fora da análise (reserva)</span><strong>{brl(view.outside, hidden)}</strong></li>}
        <li><span class="grow muted">Distância das metas</span><strong>{num(s.distance)} p.p.</strong></li>
        <li data-tip="Classes a até 2 p.p. da meta"><span class="grow muted">Classes na meta</span><strong>{s.onTarget} de {s.total}</strong></li>
        {s.worst && (
          <li>
            <span class="grow muted">Maior desvio</span>
            <span class="clip">{s.worst.name}</span>
            <strong class={s.worst.delta > 0 ? 'warn-text' : ''} data-tip={s.worst.delta > 0 ? 'Acima da meta' : 'Abaixo da meta'}>{sign(s.worst.delta)} p.p.</strong>
          </li>
        )}
        {sumOff && (
          <li data-tip="As metas das classes deveriam somar 100%. Ajuste em Editar metas e divisões.">
            <span class="grow muted">Metas somam</span>
            <Mark tone="bad" label="As metas deveriam somar 100%"><AlertIcon /></Mark>
            <strong class="bad-text">{num(view.targetSum)}%</strong>
          </li>
        )}
        {view.unassigned.count > 0 && (
          <li data-tip="Posições sem classe ficam fora da análise. Escolha uma classe para elas em Posições.">
            <span class="grow muted">Sem classe</span>
            <Mark tone="warn" label="Fora da análise"><AlertIcon /></Mark>
            <strong>{view.unassigned.count} · {brl(view.unassigned.value, hidden)}</strong>
          </li>
        )}
      </ul>
    </Panel>
  );
}

/** How the owner divides the portfolio (classes, targets, sectors, indexers...), how it stands against those targets, and what a contribution would do. */
export function AllocationPage({ hidden, now }: { hidden: boolean; now: Date }) {
  const loaded = useLoad(() => api.allocation(), []);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Plan | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const view = loaded.data;

  const run = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      loaded.reload();
      invalidateData();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível salvar.');
      throw e;
    } finally {
      setBusy(false);
    }
  };
  const save = (next: Plan) => run(() => api.saveAllocation(next)).catch(() => undefined);
  // Taking an asset out of the list or a class out of the draft can be put back, so neither asks first.
  const removeAsset = (config: Plan, id: string) => {
    const gone = (config.assets ?? []).find((a) => a.id === id);
    void save({ ...config, assets: (config.assets ?? []).filter((a) => a.id !== id) });
    if (gone) offerUndo({ message: `${gone.code} saiu da lista.`, undo: () => run(() => api.saveAllocation(config)) });
  };
  const removeClass = (plan: Plan, cls: PlanClass) => {
    const at = plan.classes.findIndex((x) => x.id === cls.id);
    setDraft({ ...plan, classes: plan.classes.filter((x) => x.id !== cls.id) });
    offerUndo({ message: `Classe “${cls.name}” removida.`, undo: () => setDraft((now) => (now ? { ...now, classes: [...now.classes.slice(0, at), cls, ...now.classes.slice(at)] } : now)) });
  };
  // Leaving the editor drops the draft, and with it what "Desfazer" would put back.
  const closeEditor = () => {
    dismissUndo();
    setDraft(null);
  };

  if (!view) return <div class="page-body"><h1 class="page-title">Alocação e metas</h1><Loading error={loaded.error} /></div>;
  const max = Math.max(1, ...view.classes.filter((c) => !c.outside).map((c) => Math.max(c.pct, c.adjustedPct)));
  const analysed = view.classes.filter((c) => !c.outside);

  return (
    <div class="page-body">
      <h1 class="page-title">Alocação e metas</h1>
      {message && <div class="error">{message}</div>}
      {notice && <div class="note">{notice}</div>}
      {!view.configured ? (
        <Panel level={3} title="Nenhuma divisão criada" actions={<Info label="O que são as classes de costume" tip="Reserva de emergência, renda fixa, ações, internacional, fundos imobiliários e criptoativos. Depois de criar, ajuste as metas, as divisões e o que entra em cada uma." />}>
          <div class="links">
            <Button variant="primary" disabled={busy} onClick={() => void run(() => api.allocationStarter())}>Criar as classes de costume</Button>
          </div>
        </Panel>
      ) : (
        <>
          <div class={open !== null ? 'alloc-grid open' : 'alloc-grid'}>
            <div class="alloc-col">
              <Panel
                level={3}
                title="Alocação por classe"
                actions={
                  <span class="icon-row">
                    <Info label="Sobre a alocação" tip={'Divida a carteira em classes com metas, e cada classe em setores, indexadores, emissores ou o que fizer sentido, para ver onde ela está em relação ao plano.\nA barra mostra o peso atual da classe no patrimônio analisado, e o traço mostra a meta. Os números são atual / meta. A meta pode ser ajustada para o tamanho do patrimônio: uma classe com patrimônio mínimo fica em 0% abaixo dele, e a parte dela se divide entre as outras na proporção das metas, sem passar do limite de cada uma.\nO símbolo redondo vem da análise do consultor: seta para cima é continuar aportando, pausa é parar de aportar.'} />
                    {draft === null && <IconButton label="Editar metas e divisões" onClick={() => setDraft(structuredClone(view.config))}><PencilIcon /></IconButton>}
                  </span>
                }
              >
                <ul class="rows alloc-classes">
                  {analysed.map((c) => (
                    <ClassRow key={c.id} c={c} hidden={hidden} max={max} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} config={view.config} onRemoveAsset={removeAsset} onError={setMessage} onImported={(text) => { setNotice(text); loaded.reload(); invalidateData(); }} />
                  ))}
                </ul>
              </Panel>
            </div>
            <div class="alloc-col">
              <SummaryPanel view={view} hidden={hidden} />
              {view.gaps.length > 0 && <GapsPanel view={view} onError={setMessage} onApplied={(text) => { setNotice(text); loaded.reload(); invalidateData(); }} />}
              {view.attention.length > 0 && (
                <Panel level={3} title="Ativos que pedem atenção">
                  <ul class="rows tall">
                    {view.attention.map((a) => (
                      <li key={`${a.classId}${a.name}`}>
                        <span class="grow clip">{a.name} <span class="muted">{a.className}</span></span>
                        <Mark tone={a.reason === 'avoid' ? 'bad' : 'warn'} label={a.reason === 'avoid' ? 'Não recomendada pelo consultor' : 'Fora da lista do consultor'}>{a.reason === 'avoid' ? <BanIcon /> : <AlertIcon />}</Mark>
                        <strong>{brl(a.value, hidden)}</strong>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          </div>
          {draft !== null && (
            <Panel level={3} title="Editar metas e divisões">
              <ul class="alloc-editor">
                {draft.classes.map((c) => (
                  <ClassEditor key={c.id} cls={c} onChange={(next) => setDraft({ ...draft, classes: draft.classes.map((x) => (x.id === c.id ? next : x)) })} onRemove={() => removeClass(draft, c)} />
                ))}
              </ul>
              <div class="loan-actions">
                <Chip onClick={() => setDraft({ ...draft, classes: [...draft.classes, { id: newId(), name: '', targetPct: 0, capPct: null, minWealth: null, outside: false, autoKind: null, dimensions: [] }] })}>+ Classe</Chip>
                <span class="grow" />
                <Button variant="link" onClick={closeEditor}>Cancelar</Button>
                <Button variant="primary" disabled={busy} onClick={() => void save(draft).then(closeEditor)}>Salvar</Button>
              </div>
            </Panel>
          )}
          <BalancePanel hidden={hidden} now={now} />
          <PositionsPanel view={view} config={view.config} hidden={hidden} onSave={save} />
        </>
      )}
      <ReportPanel hidden={hidden} onError={setMessage} onApplied={(text) => { setNotice(text); loaded.reload(); invalidateData(); }} />
    </div>
  );
}
