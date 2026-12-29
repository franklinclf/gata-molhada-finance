import { ResizeHandle, useChartHeight } from '../ResizeHandle.tsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { AllocationView, Plan, PositionAssignment } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl } from '../format.ts';
import { Select } from '../Select.tsx';
import { ScrollX } from '../ui.tsx';
import { Mark } from '../marks.tsx';
import { AlertIcon, BanIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon } from '../icons.tsx';
import { layoutTree, type Placed, type TreeNode } from '../treemap.ts';
import { dimensionNames, groupPositions, type ClassGroup } from './positions-tree.ts';

const num = (v: number): string => (Math.round(v * 10) / 10).toString().replace('.', ',');
const SHOWN = 40;

type Mode = 'table' | 'map';

interface TileData {
  kind: 'class' | 'sub' | 'position';
  group: ClassGroup;
  /** Position tiles only. */
  position?: PositionAssignment;
  subName?: string;
  /** Share of the parent. */
  pct: number;
  /** Colour slot of the class. */
  slot: number;
}

/** The tiles of the map: classes, then the values of one division when asked, then the positions. */
function treeOf(groups: ClassGroup[], withSubgroups: boolean): Array<TreeNode<TileData>> {
  return groups.map((g, slot): TreeNode<TileData> => {
    const positionNodes = (positions: PositionAssignment[], parent: number, subName?: string): Array<TreeNode<TileData>> =>
      positions.filter((p) => p.value > 0).map((p) => ({ id: p.key, label: p.name, value: p.value, data: { kind: 'position', group: g, position: p, subName, pct: parent > 0 ? (p.value / parent) * 100 : 0, slot } }));
    const split = withSubgroups && g.subgroups.length > 1;
    const children = split
      ? g.subgroups.filter((s) => s.value > 0).map((s): TreeNode<TileData> => ({ id: `${g.id}:${s.id}`, label: s.name, value: s.value, data: { kind: 'sub', group: g, subName: s.name, pct: s.pctOfClass, slot }, children: positionNodes(s.positions, s.value, s.name) }))
      : positionNodes(g.positions, g.value);
    return { id: g.id ?? 'none', label: g.name, value: children.reduce((s, c) => s + c.value, 0), data: { kind: 'class', group: g, pct: g.pctOfTotal, slot }, children };
  }).filter((n) => n.value > 0);
}

/** The positions as areas: a box per class, boxes per value of a division inside it, and a tile per position. The area is what is held. */
function PositionsMap({ groups, groupBy, hidden, onPick }: { groups: ClassGroup[]; groupBy: string | null; hidden: boolean; onPick: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setWidth(Math.max(240, Math.round(el.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const size = useChartHeight('allocation-map');
  const height = size.height ?? (width < 560 ? Math.round(width * 1.25) : Math.max(320, Math.round(width * 0.42)));
  const placed: Array<Placed<TileData>> = layoutTree(treeOf(groups, groupBy !== null), { x: 0, y: 0, w: width, h: height }, 20, 3);
  const tip = (p: Placed<TileData>): string => {
    const d = p.node.data;
    if (d.kind === 'position' && d.position) {
      const a = d.position;
      const target = d.group.targetPct === null ? '' : `, classe com meta ${num(d.group.targetPct)}%`;
      return `${a.name} · ${brl(a.value, hidden)} · ${num(d.pct)}% de ${d.subName ?? d.group.name}${target}${a.asset?.status === 'avoid' ? ' · não recomendado' : ''}`;
    }
    if (d.kind === 'sub') return `${d.subName} · ${brl(p.node.value, hidden)} · ${num(d.pct)}% de ${d.group.name}`;
    const g = d.group;
    return `${g.name} · ${brl(g.value, hidden)} · ${num(g.pctOfTotal)}% do total${g.targetPct !== null && g.analysedPct !== null ? ` · hoje ${num(g.analysedPct)}%, meta ${num(g.targetPct)}%` : ''}`;
  };
  return (
    <div class="sizable">
    <div ref={box} class="pos-map" style={{ height: `${height}px` }}>
      {placed.map((p) => {
        const d = p.node.data;
        const b = p.box;
        const style = { left: `${b.x}px`, top: `${b.y}px`, width: `${Math.max(0, b.w - 1)}px`, height: `${Math.max(0, b.h - 1)}px`, '--slot': `var(--chart-${(d.slot % 8) + 1})` } as Record<string, string>;
        const roomy = b.w > 76 && b.h > 38;
        if (d.kind === 'position' && d.position) {
          const a = d.position;
          return (
            <button key={p.node.id} type="button" class={`pos-tile${a.asset?.status === 'avoid' ? ' avoid' : ''}`} style={style} data-tip={tip(p)} aria-label={tip(p)} onClick={() => onPick(a.key)}>
              {roomy && <span class="clip">{a.code ?? a.name}</span>}
              {roomy && b.h > 54 && <span class="muted fine">{num(d.pct)}%{b.w > 120 ? (d.subName ? ' da divisão' : ' da classe') : ''}</span>}
            </button>
          );
        }
        const over = d.kind === 'class' && d.group.targetPct !== null && d.group.analysedPct !== null ? d.group.analysedPct - d.group.targetPct : 0;
        const drift = Math.abs(over) <= 2 ? '' : over > 0 ? ' over' : ' under';
        return (
          <div key={p.node.id} class={`pos-group${d.kind === 'sub' ? ' sub' : ''}${drift}`} style={style} data-tip={tip(p)}>
            {b.w > 56 && (
              <span class="pos-group-title clip">
                {p.node.label}
                {b.w > 150 && <span class="muted"> {d.kind === 'class' ? `${num(d.group.pctOfTotal)}%${b.w > 230 && d.group.targetPct !== null ? ` · meta ${num(d.group.targetPct)}%` : ''}` : `${num(d.pct)}% da classe`}</span>}
              </span>
            )}
          </div>
        );
      })}
    </div>
    <ResizeHandle size={size} />
    </div>
  );
}

/** One class in the table: its totals, then (when asked) the values of a division with theirs, then the positions. */
function PositionsTable({ groups, groupBy, hidden, view, config, onChoose, focus }: {
  groups: ClassGroup[];
  groupBy: string | null;
  hidden: boolean;
  view: AllocationView;
  config: Plan;
  onChoose: (a: PositionAssignment, patch: { classId?: string | null | undefined; dim?: { id: string; value: string | null | undefined } }) => Promise<void>;
  focus: string | null;
}) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const classOptions = [{ value: '', label: 'Automático' }, { value: '__none', label: 'Fora da análise' }, ...view.classes.map((c) => ({ value: c.id, label: c.name }))];
  const classById = new Map(view.classes.map((c) => [c.id, c]));
  const count = groups.reduce((s, g) => s + g.positions.length, 0);
  let budget = all ? Infinity : SHOWN;
  useEffect(() => {
    if (focus !== null) {
      setOpen(focus);
      document.getElementById(`pos-${focus}`)?.scrollIntoView({ block: 'center' });
    }
  }, [focus]);

  const renderPosition = (a: PositionAssignment) => {
    const cls = a.classId === null ? null : classById.get(a.classId);
    const planClass = cls ? config.classes.find((c) => c.id === cls.id) : undefined;
    const owner = config.positions[a.key];
    // A position with no class shows its class choice at once: it is what the owner has to fix.
    const loose = a.classId === null;
    const isOpen = loose || open === a.key;
    return (
      <li key={a.key} id={`pos-${a.key}`} class={`pos-row-wrap${focus === a.key ? ' focus' : ''}`}>
        <div class="pos-cols pos-row">
          <span class="c-name" data-tip={a.name}>
            <span class="clip">{a.name}</span>
            <span class="muted fine clip">{a.institution}</span>
          </span>
          <span class="bal-money">{brl(a.value, hidden)}</span>
          <span class="bal-pct muted">{cls && cls.value > 0 ? `${num((a.value / cls.value) * 100)}%` : '—'}</span>
          <span class="pos-status">
            {a.asset?.status === 'avoid' ? <Mark tone="bad" label="Não recomendada pelo consultor"><BanIcon /></Mark> : a.asset?.status === 'recommended' ? <Mark tone="good" label="Na carteira recomendada pelo consultor"><CheckIcon /></Mark> : loose ? <Mark tone="warn" label="Sem classe"><AlertIcon /></Mark> : null}
          </span>
          {loose ? <span /> : (
            <button class="row-btn pos-open" aria-expanded={isOpen} aria-label={`Classe e divisões de ${a.name}`} data-tip="Classe e divisões" onClick={() => setOpen(isOpen ? null : a.key)}>
              {isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
            </button>
          )}
        </div>
        {isOpen && (
          <div class="alloc-selects pos-divisions">
            <label class="alloc-field">
              <span class="muted fine">Classe</span>
              <Select
                ariaLabel={`Classe de ${a.name}`}
                value={owner?.classId === null ? '__none' : (owner?.classId ?? '')}
                onChange={(v) => void onChoose(a, { classId: v === '' ? undefined : v === '__none' ? null : v })}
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
                    onChange={(v) => void onChoose(a, { dim: { id: d.id, value: v === '' ? undefined : v === '__none' ? null : v } })}
                    options={[{ value: '', label: autoName ? `${d.name}: ${autoName} (${effective?.from === 'asset' ? 'da lista' : 'auto'})` : `${d.name}: automático`, short: autoName ?? 'Automático', auto: true }, { value: '__none', label: `${d.name}: nenhum`, short: 'Nenhum' }, ...d.values.map((v) => ({ value: v.id, label: `${d.name}: ${v.name}`, short: v.name }))]}
                  />
                </label>
              );
            })}
          </div>
        )}
      </li>
    );
  };

  return (
    <div class="pos-table">
      <div class="pos-cols pos-head muted fine" aria-hidden="true">
        <span>Posição</span>
        <span class="bal-money">Valor</span>
        <span class="bal-pct">Da classe</span>
        <span />
        <span />
      </div>
      {groups.map((g) => (
        <section key={g.id ?? 'none'} class="pos-class">
          <div class="pos-cols pos-class-head">
            <span class="clip">
              <strong>{g.name}</strong>
              <span class="muted fine pos-class-note">
                {g.outside && g.id !== null ? <><span class="sep"> · </span>fora da análise</> : g.targetPct !== null && g.analysedPct !== null ? <><span class="sep"> · </span>hoje {num(g.analysedPct)}%, meta {num(g.targetPct)}%</> : g.id === null ? <><span class="sep"> · </span>escolha uma classe</> : null}
                <span class="pos-share"> · {num(g.pctOfTotal)}% do total</span>
              </span>
            </span>
            <strong class="bal-money">{brl(g.value, hidden)}</strong>
            <span class="bal-pct muted" data-tip="Parte do total das posições">{num(g.pctOfTotal)}%</span>
            <span class="pos-gap" />
            <span class="pos-gap" />
          </div>
          {g.subgroups.map((s) => {
            const rows = s.positions.filter(() => budget-- > 0);
            if (rows.length === 0) return null;
            return (
              <div key={s.id}>
                {groupBy !== null && g.subgroups.length > 1 && (
                  <div class="pos-cols pos-sub-head muted">
                    <span class="clip">{s.name}{s.targetPct !== null && <span class="fine"> · meta {num(s.targetPct)}%</span>}</span>
                    <span class="bal-money">{brl(s.value, hidden)}</span>
                    <span class="bal-pct">{num(s.pctOfClass)}%</span>
                    <span class="pos-gap" />
                    <span class="pos-gap" />
                  </div>
                )}
                <ul class="pos-list">{rows.map(renderPosition)}</ul>
              </div>
            );
          })}
        </section>
      ))}
      {count > SHOWN && <button class="link" onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Mostrar todas (${count})`}</button>}
    </div>
  );
}

/** The positions and the class and divisions each belongs to, as a dense table or as a map of areas. */
export function PositionsPanel({ view, config, hidden, onSave }: { view: AllocationView; config: Plan; hidden: boolean; onSave: (next: Plan) => Promise<void> }) {
  const [mode, setMode] = useState<Mode>('table');
  const [groupBy, setGroupBy] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const dimensions = dimensionNames(view);
  const groups = groupPositions(view, groupBy);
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
  const modes: Array<[Mode, string]> = [['table', 'Tabela'], ['map', 'Mapa']];
  return (
    <div class="panel">
      <div class="panel-head">
        <h3>Posições</h3>
        <Info label="Sobre as posições" tip={'Cada posição entra na classe que combina com o tipo dela (Automático). Abra a linha para escolher outra classe, ou "Fora da análise", quando a regra errar, e para escolher à mão o valor das divisões (setor, indexador, emissor), que também são preenchidas sozinhas quando dá.\nO selo verde marca o ativo da carteira recomendada pelo consultor, e o vermelho, o que ele não recomenda.\nNo mapa, a área é o valor: caixas grandes são as classes, e dentro delas ficam os valores da divisão escolhida e as posições. O percentual de cada posição é a parte da classe. A borda âmbar marca a classe acima da meta, a azul abaixo. Clique numa posição para abri-la na tabela.'} />
      </div>
      {view.unassigned.count > 0 && <div class="note">{view.unassigned.count} {view.unassigned.count === 1 ? 'posição está' : 'posições estão'} sem classe ({brl(view.unassigned.value, hidden)}) e fora da análise. Escolha uma classe para elas.</div>}
      <ScrollX row>
        <span class="chips" role="tablist" aria-label="Forma de ver as posições">
          {modes.map(([key, label]) => <button key={key} class={mode === key ? 'chip on' : 'chip'} role="tab" aria-selected={mode === key} aria-pressed={mode === key} onClick={() => { if (key === 'map') setFocus(null); setMode(key); }}>{label}</button>)}
        </span>
        {dimensions.length > 0 && (
          <>
            <span class="pos-sep" aria-hidden="true" />
            <span class="muted fine">Agrupar por</span>
            <button class={groupBy === null ? 'chip on' : 'chip'} aria-pressed={groupBy === null} onClick={() => setGroupBy(null)}>Classe</button>
            {dimensions.map((name) => <button key={name} class={groupBy === name ? 'chip on' : 'chip'} aria-pressed={groupBy === name} onClick={() => setGroupBy(groupBy === name ? null : name)}>{name}</button>)}
          </>
        )}
      </ScrollX>
      {mode === 'map' ? (
        <PositionsMap groups={groups} groupBy={groupBy} hidden={hidden} onPick={(key) => { setFocus(key); setMode('table'); }} />
      ) : (
        <PositionsTable groups={groups} groupBy={groupBy} hidden={hidden} view={view} config={config} onChoose={choose} focus={focus} />
      )}
    </div>
  );
}
