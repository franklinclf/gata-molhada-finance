import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { FillSuggestion, RebalanceView, AllocationView, AssetStatus, AssetView, ClassView, DimensionView, Orientation, Plan, PlanClass, PlanDimension, PlanValue, PositionAssignment } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl, parseBrl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { invalidateData } from '../invalidate.ts';
import { Select } from '../Select.tsx';
import { Loading } from '../ui.tsx';
import { Mark, OrientationMark, type Tone } from '../marks.tsx';
import { AlertIcon, ArrowDownIcon, ArrowUpIcon, BanIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, IconButton, PauseIcon, PencilIcon, PlusIcon, StarIcon, TrashIcon } from '../icons.tsx';
import { ReportPanel } from './allocation-report.tsx';

/** What to do with an amount: buy (up arrow) or sell (down arrow) with the amount beside it; the word is the tooltip. */
function Trade({ delta, hidden, onTarget = false }: { delta: number; hidden: boolean; onTarget?: boolean }) {
  if (onTarget) return <span class="trade good-text" data-tip="Na meta"><CheckIcon />na meta</span>;
  if (delta === 0) return <span class="trade muted">—</span>;
  const buy = delta > 0;
  return (
    <span class={`trade ${buy ? 'good-text' : 'bad-text'}`} data-tip={buy ? 'Comprar' : 'Vender'} aria-label={`${buy ? 'Comprar' : 'Vender'} ${brl(Math.abs(delta), hidden)}`}>
      {buy ? <ArrowUpIcon /> : <ArrowDownIcon />}
      <strong>{brl(Math.abs(delta), hidden)}</strong>
    </span>
  );
}

const num = (v: number): string => (Math.round(v * 10) / 10).toString().replace('.', ',');
const FAMILY_OPTIONS = ['Renda fixa', 'Ações', 'Fundos imobiliários', 'BDRs', 'ETFs', 'Fundos', 'COE', 'Previdência', 'Outros'];

/** A bar for the current share with a mark at the target: where it is and where it should be, in one glance. */
function TargetBar({ pct, target, max }: { pct: number; target: number | null; max: number }) {
  const scale = Math.max(max, 1);
  return (
    <span class="target-bar" role="img" aria-label={`Atual ${num(pct)}%${target === null ? '' : `, meta ${num(target)}%`}`}>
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
          <li key={v.id ?? 'none'} class="alloc-row alloc-cols">
            <span class="c-name clip" data-tip={v.name}>{v.name}</span>
            <TargetBar pct={v.pct} target={v.targetPct} max={max} />
            <span class="alloc-num">{num(v.pct)}%{v.targetPct !== null && <span class="muted"> / {num(v.targetPct)}%</span>}</span>
            <span class="alloc-money muted">{brl(v.value, hidden)}</span>
            <OrientationMark orientation={v.orientation} />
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
            <span class="alloc-num">{a.held ? `${num(a.pct)}%` : '—'}{a.weightPct !== null && <span class="muted"> / {num(a.weightPct)}%</span>}</span>
            <span class="alloc-money muted">{a.held ? brl(a.value, hidden) : a.targetValue !== null ? `falta ${brl(a.targetValue, hidden)}` : '—'}</span>
            <OrientationMark orientation={a.orientation} />
            <IconButton label={`Tirar ${a.code} da lista`} onClick={() => onRemove(a.id)}><TrashIcon /></IconButton>
          </li>
        ))}
      </ul>
      {missing.length > 0 && <div class="muted">{missing.length} {missing.length === 1 ? 'ativo recomendado ainda não está' : 'ativos recomendados ainda não estão'} na carteira: {missing.map((a) => a.code).join(', ')}.</div>}
      {c.unlisted.length > 0 && <div class="muted">Fora da lista: {c.unlisted.map((u) => u.name).join(', ')}.</div>}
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
      <label class="field">
        <span class="muted">Cole a tabela do consultor: um ativo por linha, com o código primeiro. O resto é reconhecido (peso em %, situação, setor).</span>
        <textarea aria-label="Lista de ativos" rows={5} placeholder={'WEGE3; Motores e Compressores; 7,5%; Carteira recomendada\nPETR4; Petróleo e Gás; Não recomendada'} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} />
      </label>
      {c.dimensions.length > 0 && (
        <div class="field">
          <span class="muted">O texto livre de cada linha é o valor de</span>
          <Select ariaLabel="Divisão do texto" value={dimensionId} onChange={setDimensionId} options={[{ value: '', label: 'Nenhuma (ignorar)' }, ...c.dimensions.map((d) => ({ value: d.id, label: d.name }))]} />
        </div>
      )}
      <button class="primary small" disabled={busy || text.trim() === ''} onClick={() => void go()}>Importar</button>
    </div>
  );
}

function ClassRow({ c, hidden, max, open, onToggle, config, onSave, onImported, onError }: { c: ClassView; hidden: boolean; max: number; open: boolean; onToggle: () => void; config: Plan; onSave: (next: Plan) => Promise<void>; onImported: (text: string) => void; onError: (m: string) => void }) {
  const [importing, setImporting] = useState(false);
  const note = c.inactive ? `Meta zerada até o patrimônio analisado passar de ${brl(c.minWealth ?? 0, hidden)}; a parte dela foi para as outras classes.` : c.capped ? `Meta travada no limite de ${num(c.capPct ?? 0)}%.` : null;
  return (
    <li class="alloc-class">
      <button class="alloc-head alloc-cols" onClick={onToggle} aria-expanded={open}>
        <span class="c-name clip">{c.name}</span>
        <TargetBar pct={c.pct} target={c.adjustedPct} max={max} />
        <span class="alloc-num">
          {num(c.pct)}%<span class="muted"> / {num(c.adjustedPct)}%</span>
        </span>
        <span class="alloc-money">{brl(c.value, hidden)}</span>
        <OrientationMark orientation={c.orientation} />
        <span class="c-chevron" aria-hidden="true">{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</span>
      </button>
      {open && (
        <div class="alloc-body">
          <div class="muted">
            Meta {num(c.targetPct)}%{c.adjustedPct !== c.targetPct ? `, ajustada para ${num(c.adjustedPct)}%` : ''} · {c.gap > 0 ? `faltam ${brl(c.gap, hidden)} para a meta` : c.gap < 0 ? `${brl(-c.gap, hidden)} acima da meta` : 'na meta'} · {c.positionCount} {c.positionCount === 1 ? 'posição' : 'posições'}
          </div>
          {note && <div class="muted">{note}</div>}
          {c.dimensions.length === 0 && <div class="muted">Sem divisões. Em Editar, acrescente setor, indexador, emissor ou o que fizer sentido para esta classe.</div>}
          {c.dimensions.map((d) => (
            <DimensionTable key={d.id} dimension={d} hidden={hidden} />
          ))}
          {c.assets.length > 0 && <AssetsTable c={c} hidden={hidden} onRemove={(id) => void onSave({ ...config, assets: (config.assets ?? []).filter((a) => a.id !== id) })} />}
          <div class="links">
            <button class="chip with-icon" aria-expanded={importing} onClick={() => setImporting(!importing)}><PlusIcon />{c.assets.length > 0 ? 'Colar mais ativos' : 'Colar lista de ativos do consultor'}</button>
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
        <label class="field grow">
          <span class="muted">Classe</span>
          <input aria-label="Nome da classe" value={cls.name} maxLength={60} onInput={(e) => set({ name: (e.currentTarget as HTMLInputElement).value })} />
        </label>
        <label class="field">
          <span class="muted">Meta (%)</span>
          <input aria-label={`Meta de ${cls.name}`} inputMode="decimal" value={String(cls.targetPct).replace('.', ',')} disabled={cls.outside} onInput={(e) => set({ targetPct: pctValue((e.currentTarget as HTMLInputElement).value) ?? 0 })} />
        </label>
        <label class="field">
          <span class="muted">Limite (%)</span>
          <input aria-label={`Limite de ${cls.name}`} inputMode="decimal" placeholder="sem" value={cls.capPct === null ? '' : String(cls.capPct).replace('.', ',')} disabled={cls.outside} onInput={(e) => set({ capPct: pctValue((e.currentTarget as HTMLInputElement).value) })} />
        </label>
        <label class="field">
          <span class="muted">Só vale a partir de (R$)</span>
          <input aria-label={`Patrimônio mínimo de ${cls.name}`} inputMode="decimal" placeholder="sempre" value={cls.minWealth === null ? '' : String(cls.minWealth / 100).replace('.', ',')} disabled={cls.outside} onInput={(e) => set({ minWealth: parseBrl((e.currentTarget as HTMLInputElement).value, { allowZero: true }) })} />
        </label>
        <div class="field">
          <span class="muted">Entram aqui por padrão</span>
          <Select ariaLabel={`Tipo padrão de ${cls.name}`} value={cls.autoKind ?? ''} onChange={(v) => set({ autoKind: v === '' ? null : v })} options={[{ value: '', label: 'Nenhum (escolho à mão)' }, ...FAMILY_OPTIONS.map((k) => ({ value: k, label: k }))]} />
        </div>
      </div>
      <div class="alloc-edit-flags">
        <label class="check">
          <input type="checkbox" checked={cls.outside} onChange={(e) => set({ outside: (e.currentTarget as HTMLInputElement).checked })} /> Fora da análise (reserva de emergência)
        </label>
        <button class="link" onClick={onRemove}>Remover classe</button>
      </div>
      {cls.dimensions.map((d) => (
        <div key={d.id} class="alloc-edit-dim">
          <div class="alloc-edit-head">
            <label class="field grow">
              <span class="muted">Divisão (setor, indexador, emissor...)</span>
              <input aria-label="Nome da divisão" value={d.name} maxLength={60} onInput={(e) => setDim(d.id, { name: (e.currentTarget as HTMLInputElement).value })} />
            </label>
            <div class="field">
              <span class="muted">Preencher sozinho por</span>
              <Select ariaLabel={`Preenchimento de ${d.name}`} value={d.auto ?? ''} onChange={(v) => setDim(d.id, { auto: v === 'indexer' || v === 'issuer' ? v : null })} options={[{ value: '', label: 'Nada (escolho à mão)' }, { value: 'indexer', label: 'Indexador do título' }, { value: 'issuer', label: 'Emissor (público, bancário, privado)' }]} />
            </div>
            <button class="link" onClick={() => set({ dimensions: cls.dimensions.filter((x) => x.id !== d.id) })}>Remover divisão</button>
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
          <button class="chip" onClick={() => setDim(d.id, { values: [...d.values, { id: newId(), name: '', targetPct: null, aliases: [] }] })}>+ Valor</button>
        </div>
      ))}
      <button class="chip" onClick={() => set({ dimensions: [...cls.dimensions, { id: newId(), name: '', auto: null, values: [] }] })}>+ Divisão</button>
    </li>
  );
}

function PositionsPanel({ view, config, hidden, onSave }: { view: AllocationView; config: Plan; hidden: boolean; onSave: (next: Plan) => Promise<void> }) {
  const [all, setAll] = useState(false);
  const SHOWN = 12;
  // A position the plan still has to place comes first: that is what the owner is here to fix.
  const ordered = [...view.positions].sort((x, y) => Number(x.classId !== null) - Number(y.classId !== null));
  const listed = all ? ordered : ordered.slice(0, SHOWN);
  const classOptions = [{ value: '', label: 'Automático' }, { value: '__none', label: 'Fora da análise' }, ...view.classes.map((c) => ({ value: c.id, label: c.name }))];
  const classById = new Map(view.classes.map((c) => [c.id, c]));
  const choose = (a: PositionAssignment, patch: { classId?: string | null | undefined; dim?: { id: string; value: string | null | undefined } }) => {
    const prev = config.positions[a.key] ?? {};
    const next = { ...prev, values: { ...(prev.values ?? {}) } };
    if ('classId' in patch) {
      if (patch.classId === undefined) delete next.classId;
      else next.classId = patch.classId;
      // A new class has other divisions: the old choices no longer apply.
      next.values = {};
    }
    if (patch.dim) {
      if (patch.dim.value === undefined) delete next.values![patch.dim.id];
      else next.values![patch.dim.id] = patch.dim.value;
    }
    const positions = { ...config.positions, [a.key]: next };
    if (next.classId === undefined && Object.keys(next.values ?? {}).length === 0) delete positions[a.key];
    return onSave({ ...config, positions });
  };
  return (
    <div class="panel">
      <div class="panel-head">
        <h3>Posições: classe e divisões de cada uma</h3>
        <Info label="Sobre as posições" tip={'Cada posição entra na classe que combina com o tipo dela (Automático). Escolha outra classe, ou "Fora da análise", quando a regra errar.\nAs divisões (setor, indexador, emissor) também são preenchidas sozinhas quando dá, e você pode escolher o valor à mão.'} />
      </div>
      {view.unassigned.count > 0 && <div class="note">{view.unassigned.count} {view.unassigned.count === 1 ? 'posição está' : 'posições estão'} sem classe ({brl(view.unassigned.value, hidden)}) e fora da análise. Escolha uma classe para elas.</div>}
      <ul class="alloc-positions">
        {listed.map((a) => {
          const cls = a.classId === null ? null : classById.get(a.classId);
          const planClass = cls ? config.classes.find((c) => c.id === cls.id) : undefined;
          const owner = config.positions[a.key];
          return (
            <li key={a.key} class="alloc-pos">
              <div class="alloc-pos-head">
                <div class="grow">
                  <div class="clip" data-tip={a.name}><strong>{a.name}</strong></div>
                  <div class="muted fine">{a.institution}</div>
                </div>
                <strong class="alloc-pos-value">{brl(a.value, hidden)}</strong>
              </div>
              <div class="alloc-selects">
                <label class="alloc-field">
                  <span class="muted fine">Classe</span>
                  <Select
                    ariaLabel={`Classe de ${a.name}`}
                    value={owner?.classId === null ? '__none' : (owner?.classId ?? '')}
                    onChange={(v) => void choose(a, { classId: v === '' ? undefined : v === '__none' ? null : v })}
                    options={classOptions.map((o) => (o.value === '' ? { ...o, label: a.classFrom === 'auto' && cls ? `Automático (${cls.name})` : 'Automático (sem classe)', short: a.classFrom === 'auto' && cls ? cls.name : 'Sem classe', auto: true } : o))}
                  />
                </label>
                {planClass?.dimensions.map((d) => {
                  const chosen = owner?.values?.[d.id];
                  const effective = a.values.find((x) => x.dimensionId === d.id);
                  const autoName = effective && (effective.from === 'auto' || effective.from === 'asset') ? d.values.find((v) => v.id === effective.valueId)?.name : undefined;
                  return (
                    <label key={d.id} class="alloc-field">
                      <span class="muted fine">{d.name}</span>
                      <Select
                        ariaLabel={`${d.name} de ${a.name}`}
                        value={chosen === null ? '__none' : (chosen ?? '')}
                        onChange={(v) => void choose(a, { dim: { id: d.id, value: v === '' ? undefined : v === '__none' ? null : v } })}
                        options={[{ value: '', label: autoName ? `${d.name}: ${autoName} (${effective?.from === 'asset' ? 'da lista' : 'auto'})` : `${d.name}: automático`, short: autoName ?? 'Automático', auto: true }, { value: '__none', label: `${d.name}: nenhum`, short: 'Nenhum' }, ...d.values.map((v) => ({ value: v.id, label: `${d.name}: ${v.name}`, short: v.name }))]}
                      />
                    </label>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
      {view.positions.length > SHOWN && <button class="link" onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Mostrar todas (${view.positions.length})`}</button>}
    </div>
  );
}

const monthLabel = (months: number, now: Date): string => {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1));
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};

const cents = (text: string): number | null => (text.trim() === '' ? null : parseBrl(text, { allowZero: true }));

/** Rebalancing: the trades that bring each class to its target, what it takes to get there by buying only, and how the weights move month by month. */
function RebalancePanel({ hidden, now }: { hidden: boolean; now: Date }) {
  const [amountText, setAmountText] = useState('');
  const [monthlyText, setMonthlyText] = useState('');
  const [months, setMonths] = useState('36');
  const [returnText, setReturnText] = useState('0');
  const [toleranceText, setToleranceText] = useState('2');
  const [wealthText, setWealthText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const query = new URLSearchParams();
  const put = (name: string, value: number | null) => value !== null && query.set(name, String(value));
  put('amount', cents(amountText));
  put('monthly', cents(monthlyText));
  put('wealth', cents(wealthText));
  const monthsNumber = Number(months);
  if (Number.isInteger(monthsNumber) && monthsNumber > 0 && monthsNumber <= 240) query.set('months', String(monthsNumber));
  const returnNumber = Number(returnText.replace(',', '.'));
  if (Number.isFinite(returnNumber) && returnNumber !== 0) query.set('return', String(returnNumber));
  const toleranceNumber = Number(toleranceText.replace(',', '.'));
  if (Number.isFinite(toleranceNumber) && toleranceNumber >= 0) query.set('tolerance', String(toleranceNumber));
  const qs = query.toString();
  const loaded = useLoad(() => api.rebalance(qs === '' ? '' : `?${qs}`), [qs]);
  const v: RebalanceView | null = loaded.data;
  if (!v) return <div class="panel"><Loading error={loaded.error} /></div>;
  const projection = v.projection;
  const shown = projection ? projection.points.filter((p) => p.month === 1 || p.month % (projection.points.length > 48 ? 12 : 6) === 0 || p.month === projection.reachedAt || p.month === projection.points.length) : [];
  const pctOf = (id: string, point: { pct: Record<string, number> }) => num(point.pct[id] ?? 0);
  const field = (label: string, value: string, set: (t: string) => void, placeholder: string, aria: string) => (
    <label class="field">
      <span class="muted">{label}</span>
      <input aria-label={aria} inputMode="decimal" placeholder={placeholder} value={value} onInput={(e) => set((e.currentTarget as HTMLInputElement).value)} />
    </label>
  );
  return (
    <div class="panel">
      <div class="panel-head">
        <h3>Rebalancear e projetar</h3>
        <Info label="Sobre o rebalanceamento" tip={'Rebalancear traz cada classe para a meta, vendendo o que passou e comprando o que falta. A meta usa o tamanho do patrimônio depois do aporte de agora.\n"Só comprando" mostra quanto o patrimônio precisa crescer para nenhuma classe ficar acima da meta, sem vender nada.\nA projeção soma o aporte mensal a cada mês, dividido pelo que falta a cada classe, e refaz as metas para o novo tamanho do patrimônio. Todas as posições rendem o mesmo: ela mostra como os pesos se movem, não quanto você vai ganhar.'} />
      </div>
      <div class="alloc-params">
        {field('Aporte agora (R$)', amountText, setAmountText, '0,00', 'Aporte agora')}
        {field('Aporte por mês (R$)', monthlyText, setMonthlyText, v.params.monthly ? String(v.params.monthly / 100).replace('.', ',') : 'meta mensal', 'Aporte por mês')}
        {field('Meses', months, setMonths, '36', 'Meses de projeção')}
        {field('Retorno ao ano (%)', returnText, setReturnText, '0', 'Retorno ao ano')}
        {field('Tolerância (p.p.)', toleranceText, setToleranceText, '2', 'Tolerância')}
      </div>

      <div class="alloc-split">
        <div class="alloc-half">
        <h4 class="alloc-sub">Para chegar nas metas vendendo e comprando</h4>
        <div class="muted">Patrimônio analisado {brl(v.afterWealth, hidden)} depois do aporte · comprar {brl(v.buyTotal, hidden)} · vender {brl(v.sellTotal, hidden)}</div>
        <ul class="rows tall">
          {v.trades.map((t) => (
            <li key={t.classId} class="expandable">
              <button class="row-btn trade-cols" onClick={() => setOpen(open === t.classId ? null : t.classId)} aria-expanded={open === t.classId}>
                <span class="c-name clip">{t.name}</span>
                <span class="muted trade-pct">{num(t.pct)}% → {num(t.adjustedPct)}%</span>
                <Trade delta={t.delta} hidden={hidden} onTarget={t.onTarget} />
                <span class="c-chevron" aria-hidden="true">{open === t.classId ? <ChevronDownIcon /> : <ChevronRightIcon />}</span>
              </button>
              {open === t.classId && (t.values.length > 0 || t.assets.length > 0) && (
                <ul class="rows sub-rows">
                  {t.values.map((l) => (
                    <li key={`${l.dimension}${l.id}`} class="trade-sub">
                      <span class="c-name clip muted">{l.dimension}: {l.name}</span>
                      <Trade delta={l.delta} hidden={hidden} />
                    </li>
                  ))}
                  {t.assets.map((l) => (
                    <li key={l.id} class="trade-sub">
                      <span class="c-name clip muted">Ativo: {l.name}</span>
                      <Trade delta={l.delta} hidden={hidden} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>

        <h4 class="alloc-sub">Só comprando, sem vender nada</h4>
        {v.buyOnly.blockers.length > 0 ? (
          <div class="note">Só vendendo dá para zerar {v.buyOnly.blockers.map((b) => `${b.name} (${brl(b.value, hidden)})`).join(', ')}: a meta {v.buyOnly.blockers.length === 1 ? 'dela é' : 'delas é'} 0%. Em aportes, o peso só cai com o patrimônio crescendo.</div>
        ) : v.buyOnly.contribution === 0 ? (
          <div class="muted">Nenhuma classe está acima da meta.</div>
        ) : (
          <div class="muted">
            É preciso aportar {brl(v.buyOnly.contribution ?? 0, hidden)} para nenhuma classe ficar acima da meta
            {v.buyOnly.months !== null && v.params.monthly ? `, ou ${v.buyOnly.months} ${v.buyOnly.months === 1 ? 'mês' : 'meses'} de ${brl(v.params.monthly, hidden)}` : ''}.
          </div>
        )}

        </div>
        <div class="alloc-half">
        {projection && (
          <>
            <h4 class="alloc-sub">Projeção mês a mês</h4>
            <div class="muted">
              {projection.reachedAt !== null ? `Todas as classes ficam a até ${num(v.params.tolerancePp)} p.p. da meta em ${projection.reachedAt} ${projection.reachedAt === 1 ? 'mês' : 'meses'} (${monthLabel(projection.reachedAt, now)}).` : `As classes não chegam a ${num(v.params.tolerancePp)} p.p. da meta em ${projection.points.length} meses.`}
              {projection.activations.map((a) => ` ${a.name} passa a valer em ${monthLabel(a.month, now)} (mês ${a.month}).`).join('')}
              {projection.monthly <= 0 ? ' Sem aporte mensal: os pesos só mudam pelo retorno.' : ''}
            </div>
            <div class="table-scroll">
              <table class="table">
                <thead>
                  <tr>
                    <th>Mês</th>
                    <th>Patrimônio</th>
                    {projection.classes.map((c) => <th key={c.id}>{c.name}</th>)}
                    <th>Maior desvio</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.month}>
                      <td class="num">{monthLabel(p.month, now)}</td>
                      <td class="num">{brl(p.wealth, hidden)}</td>
                      {projection.classes.map((c) => <td key={c.id} class="num">{pctOf(c.id, p)}%</td>)}
                      <td class={p.worst <= v.params.tolerancePp ? 'num good-text' : 'num'}>{num(p.worst)} p.p.</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <h4 class="alloc-sub">As metas em outro patrimônio</h4>
        <div class="alloc-params">{field('Patrimônio (R$)', wealthText, setWealthText, 'o de hoje', 'Patrimônio para as metas')}</div>
        <ul class="rows">
          {v.scenario.classes.map((c) => (
            <li key={c.classId}>
              <span class="grow clip">{c.name}</span>
              <span class="muted">{c.inactive ? 'ainda não vale' : c.capped ? 'no limite' : ''}</span>
              <span>{num(c.adjustedPct)}%{c.adjustedPct !== c.targetPct && <span class="muted"> (meta {num(c.targetPct)}%)</span>}</span>
            </li>
          ))}
        </ul>
        <div class="muted">Metas para um patrimônio de {brl(v.scenario.wealth, hidden)}.</div>
        </div>
      </div>
    </div>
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
      setNote(reply.suggestions.length === 0 ? 'O modelo não teve certeza de nenhuma.' : reply.stoppedBy === 'budget' ? 'O limite de gasto com IA do mês foi atingido, então só uma parte foi perguntada.' : reply.stoppedBy === 'error' ? 'O modelo falhou antes de terminar, então só uma parte foi perguntada.' : null);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Não foi possível consultar o modelo.');
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!suggestions) return;
    setBusy(true);
    try {
      const chosen = suggestions.filter((s) => !skipped.has(s.key));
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
    <div class="panel">
      <div class="panel-head">
        <h3>Lacunas a preencher</h3>
        <Info label="Sobre as lacunas" tip={'O Pluggy não informa setor, segmento nem a classe de alguns ativos (um ETF de CDI, por exemplo). A IA propõe o valor de cada lacuna, preferindo os valores que você já tem, e nada é salvo até você aceitar. Ela devolve vazio quando não conhece o ativo.\nDepois de aceitar uma classe, peça de novo para preencher os setores das posições que entraram nela.'} />
      </div>
      <div class="muted">
        {classes > 0 ? `${classes} ${classes === 1 ? 'posição sem classe' : 'posições sem classe'}` : ''}
        {classes > 0 && divisions > 0 ? ' · ' : ''}
        {divisions > 0 ? `${divisions} ${divisions === 1 ? 'posição sem' : 'posições sem'} valor em alguma divisão (setor, segmento...)` : ''}
      </div>
      {suggestions === null ? (
        <div class="links">
          <button class="primary" disabled={busy || status.data?.available === false} onClick={() => void ask()}>{busy ? 'Consultando…' : 'Sugerir com IA'}</button>
          {status.data?.available === false && <span class="muted">A IA não está ligada. Escolha à mão na lista de posições, mais abaixo.</span>}
        </div>
      ) : (
        <>
          {suggestions.length > 0 && (
            <ul class="rows tall">
              {suggestions.map((s) => (
                <li key={s.key}>
                  <label class="check grow">
                    <input type="checkbox" checked={!skipped.has(s.key)} onChange={() => setSkipped((prev) => { const next = new Set(prev); if (next.has(s.key)) next.delete(s.key); else next.add(s.key); return next; })} />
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
            <button class="link" onClick={() => setSuggestions(null)}>Descartar</button>
            <span class="grow" />
            {suggestions.length > 0 && <button class="primary" disabled={busy || skipped.size === suggestions.length} onClick={() => void apply()}>Aplicar as marcadas</button>}
          </div>
        </>
      )}
      {note && <div class="muted">{note}</div>}
    </div>
  );
}

function ContributionPanel({ view, amountText, setAmountText, hidden }: { view: AllocationView; amountText: string; setAmountText: (v: string) => void; hidden: boolean }) {
  const plan = view.plan;
  return (
    <div class="panel">
      <div class="panel-head">
        <h3>Simular um aporte</h3>
        <Info label="Sobre o aporte" tip={'O valor se divide entre as classes que estão abaixo da meta, na proporção do que falta a cada uma. Dentro de cada classe, a divisão segue o que falta a cada valor (setor, indexador...).\nÉ uma foto do momento: depois do aporte, os pesos mudam e a divisão ideal também.'} />
      </div>
      <label class="field">
        <span class="muted">Valor a aportar (R$)</span>
        <input aria-label="Valor a aportar" inputMode="decimal" placeholder="1000,00" value={amountText} onInput={(e) => setAmountText((e.currentTarget as HTMLInputElement).value)} />
      </label>
      {plan && plan.classes.length === 0 && <div class="empty">Nenhuma classe precisa de aporte.</div>}
      {plan && plan.classes.length > 0 && (
        <>
          {plan.bySize && <div class="muted">Todas as classes já estão na meta: o valor segue o tamanho das metas.</div>}
          <ul class="rows tall">
            {plan.classes.map((c) => (
              <li key={c.classId} class="expandable">
                <div class="row-line">
                  <span class="grow clip">{c.name}</span>
                  <span class="muted">{num(c.share * 100)}% do aporte · fica em {num(c.afterPct)}% (meta {num(c.adjustedPct)}%)</span>
                  <strong>{brl(c.amount, hidden)}</strong>
                </div>
                {c.assets.length > 0 && (
                  <ul class="rows sub-rows">
                    {c.assets.map((a) => (
                      <li key={a.id}>
                        <span class="grow clip muted">Ativo: {a.code}{a.held ? '' : ' (ainda não tem)'}</span>
                        <span>{brl(a.amount, hidden)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {c.dimensions.map((d) => (
                  <ul key={d.id} class="rows sub-rows">
                    {d.lines.map((l) => (
                      <li key={l.id}>
                        <span class="grow clip muted">{d.name}: {l.name}</span>
                        <span>{brl(l.amount, hidden)}</span>
                      </li>
                    ))}
                  </ul>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** How the owner divides the portfolio (classes, targets, sectors, indexers...), how it stands against those targets, and what a contribution would do. */
export function AllocationPage({ hidden, now }: { hidden: boolean; now: Date }) {
  const [amountText, setAmountText] = useState('');
  const amount = amountText.trim() === '' ? null : parseBrl(amountText);
  const loaded = useLoad(() => api.allocation(amount ?? undefined), [amount]);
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

  if (!view) return <div class="page-body"><h1 class="page-title">Alocação e metas</h1><Loading error={loaded.error} /></div>;
  const max = Math.max(1, ...view.classes.filter((c) => !c.outside).map((c) => Math.max(c.pct, c.adjustedPct)));
  const analysed = view.classes.filter((c) => !c.outside);

  return (
    <div class="page-body">
      <h1 class="page-title">Alocação e metas</h1>
      <div class="muted">Divida a carteira em classes com metas, divida cada classe em setores, indexadores, emissores ou o que fizer sentido, e veja onde ela está em relação ao que você planejou.</div>
      {message && <div class="error">{message}</div>}
      {notice && <div class="note">{notice}</div>}
      {!view.configured ? (
        <div class="panel">
          <h3>Nenhuma divisão criada</h3>
          <div class="muted">Comece pelas classes de costume (reserva de emergência, renda fixa, ações, internacional, fundos imobiliários e criptoativos) e ajuste: metas, divisões e o que entra em cada uma.</div>
          <div class="links">
            <button class="primary" disabled={busy} onClick={() => void run(() => api.allocationStarter())}>Criar as classes de costume</button>
          </div>
        </div>
      ) : (
        <>
          <div class="summary">
            <div>
              <span class="muted">Patrimônio analisado</span>
              <strong>{brl(view.wealth, hidden)}</strong>
            </div>
            <div>
              <span class="muted">Fora da análise (reserva)</span>
              <strong>{brl(view.outside, hidden)}</strong>
            </div>
            <div>
              <span class="muted">Soma das metas</span>
              <strong class={Math.abs(view.targetSum - 100) > 0.01 ? 'bad-text' : ''}>{num(view.targetSum)}%</strong>
            </div>
            <div>
              <span class="muted">Sem classe</span>
              <strong>{view.unassigned.count}</strong>
            </div>
          </div>
          {Math.abs(view.targetSum - 100) > 0.01 && <div class="note">As metas das classes somam {num(view.targetSum)}%, e deveriam somar 100%. Ajuste em Editar.</div>}
          <div class="alloc-grid">
            <div class="alloc-col">
              <div class="panel">
                <div class="panel-head">
                  <h3>Alocação por classe (atual / meta)</h3>
                  <span class="icon-row">
                    <Info label="Sobre a alocação" tip={'A barra mostra o peso atual da classe no patrimônio analisado, e o traço mostra a meta. A meta pode ser ajustada para o tamanho do patrimônio: uma classe com patrimônio mínimo fica em 0% abaixo dele, e a parte dela se divide entre as outras na proporção das metas, sem passar do limite de cada uma.\n"Parar de aportar": já está na meta ou acima. "Continuar aportando": falta para a meta.'} />
                    {draft === null && <button class="chip with-icon" onClick={() => setDraft(structuredClone(view.config))}><PencilIcon />Editar metas e divisões</button>}
                  </span>
                </div>
                <ul class="rows alloc-classes">
                  {analysed.map((c) => (
                    <ClassRow key={c.id} c={c} hidden={hidden} max={max} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} config={view.config} onSave={save} onError={setMessage} onImported={(text) => { setNotice(text); loaded.reload(); invalidateData(); }} />
                  ))}
                </ul>
              </div>
            </div>
            <div class="alloc-col">
              <ContributionPanel view={view} amountText={amountText} setAmountText={setAmountText} hidden={hidden} />
              {view.gaps.length > 0 && <GapsPanel view={view} onError={setMessage} onApplied={(text) => { setNotice(text); loaded.reload(); invalidateData(); }} />}
              {view.attention.length > 0 && (
                <div class="panel">
                  <h3>Ativos que pedem atenção</h3>
                  <ul class="rows tall">
                    {view.attention.map((a) => (
                      <li key={`${a.classId}${a.name}`}>
                        <span class="grow clip">{a.name} <span class="muted">{a.className}</span></span>
                        <Mark tone={a.reason === 'avoid' ? 'bad' : 'warn'} label={a.reason === 'avoid' ? 'Não recomendada' : 'Fora da lista'}>{a.reason === 'avoid' ? <BanIcon /> : <AlertIcon />}</Mark>
                        <strong>{brl(a.value, hidden)}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
          {draft !== null && (
            <div class="panel">
              <div class="panel-head">
                <h3>Editar metas e divisões</h3>
              </div>
              <ul class="alloc-editor">
                {draft.classes.map((c) => (
                  <ClassEditor key={c.id} cls={c} onChange={(next) => setDraft({ ...draft, classes: draft.classes.map((x) => (x.id === c.id ? next : x)) })} onRemove={() => window.confirm(`Remover a classe “${c.name}” e as divisões dela?`) && setDraft({ ...draft, classes: draft.classes.filter((x) => x.id !== c.id) })} />
                ))}
              </ul>
              <div class="loan-actions">
                <button class="chip" onClick={() => setDraft({ ...draft, classes: [...draft.classes, { id: newId(), name: '', targetPct: 0, capPct: null, minWealth: null, outside: false, autoKind: null, dimensions: [] }] })}>+ Classe</button>
                <span class="grow" />
                <button class="link" onClick={() => setDraft(null)}>Cancelar</button>
                <button class="primary" disabled={busy} onClick={() => void save(draft).then(() => setDraft(null))}>Salvar</button>
              </div>
            </div>
          )}
          <RebalancePanel hidden={hidden} now={now} />
          <PositionsPanel view={view} config={view.config} hidden={hidden} onSave={save} />
        </>
      )}
      <ReportPanel hidden={hidden} onError={setMessage} onApplied={(text) => { setNotice(text); loaded.reload(); invalidateData(); }} />
    </div>
  );
}
