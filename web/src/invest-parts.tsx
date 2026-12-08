import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { api } from './api.ts';
import type { InvestmentsView, PositionRow } from './api.ts';
import { brl, parseBrl, percent } from './format.ts';
import { invalidateData } from './invalidate.ts';
import { useLoad } from './hooks.ts';

/** "01/03/2031" from YYYY-MM-DD. */
export const fullDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
export const signed = (cents: number, hidden: boolean): string => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${brl(Math.abs(cents), hidden)}`;
export const tone = (cents: number): string => (cents > 0 ? 'good-text' : cents < 0 ? 'bad-text' : '');
/** "+5,2%" from a result and its cost. */
export const resultPercent = (result: number, cost: number): string => `${result >= 0 ? '+' : '−'}${Math.abs((result / cost) * 100).toFixed(1).replace('.', ',')}%`;

/** The investments, shared by every widget of the page (one request, reloaded together after a change). */
export function useInvestments() {
  return useLoad(() => api.investments(), [], 300_000, 'investments-view');
}

/** What a widget can change on the investments: each saves, then reloads every widget that shows them. */
export function useInvestmentActions() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      invalidateData();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    saveCost: (id: string, cost: number | null) => run(() => api.setInvestmentCost(id, cost)),
    setHidden: (ids: string[], hide: boolean) => run(() => Promise.all(ids.map((id) => api.setInvestmentHidden(id, hide)))),
    saveGoal: (goal: number | null) => run(() => api.setInvestmentGoal(goal)),
  };
}

export type CostMode = 'avg' | 'total' | 'new';

/** The total cost in cents from what the owner typed, by the way they chose to say it. Null when the text is not a value. */
export function costFromText(p: PositionRow, mode: CostMode, text: string): number | null {
  const typed = parseBrl(text);
  if (typed === null || typed <= 0) return null;
  const quantity = p.quantity ?? 0;
  if (mode === 'total' || quantity <= 0) return typed;
  if (mode === 'avg') return Math.round(typed * quantity);
  const added = quantity - (p.costQuantity ?? quantity);
  return p.cost !== null && added > 0 ? p.cost + Math.round(typed * added) : null;
}

const modeLabel: Record<CostMode, string> = { avg: 'Preço médio', total: 'Custo total', new: 'Preço das novas' };

/** Asks for what a position cost: the average price (what the broker's app shows), the total, or only the price of units bought since the cost was typed. */
export function CostForm({ p, busy, onCost, onDone, cancellable = true, fixed }: { p: PositionRow; busy: boolean; onCost: (id: string, cost: number | null) => Promise<void>; onDone: () => void; cancellable?: boolean; fixed?: 'avg' | 'total' }) {
  const canNew = p.costStale && p.cost !== null && p.quantity !== null && p.costQuantity !== null && p.quantity > p.costQuantity;
  const [picked, setMode] = useState<CostMode>(canNew ? 'new' : p.quantity !== null && p.quantity > 0 ? 'avg' : 'total');
  const [text, setText] = useState('');
  const hasQuantity = p.quantity !== null && p.quantity > 0;
  const mode: CostMode = fixed !== undefined && !canNew ? (fixed === 'avg' && !hasQuantity ? 'total' : fixed) : picked;
  const modes: CostMode[] = fixed !== undefined && !canNew ? [] : [...(p.quantity !== null && p.quantity > 0 ? ['avg' as const] : []), 'total', ...(canNew ? ['new' as const] : [])];
  const cost = text.trim() === '' ? null : costFromText(p, mode, text);
  const save = async () => {
    if (cost === null) return;
    await onCost(p.id, cost);
    onDone();
  };
  return (
    <div class="inline-edit">
      {modes.length > 1 && (
        <span class="seg" role="group" aria-label="Como informar o custo">
          {modes.map((m) => (
            <button key={m} class={m === mode ? 'tab on' : 'tab'} aria-pressed={m === mode} onClick={() => setMode(m)}>{modeLabel[m]}</button>
          ))}
        </span>
      )}
      <input class="search" type="text" inputMode="decimal" aria-label={`${modeLabel[mode]} de ${p.name}`} placeholder={mode === 'total' ? 'Custo total, ex.: 1.250,00' : 'Por unidade, ex.: 9,85'} value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
      {cost !== null && mode !== 'total' && <span class="muted">Custo total: {brl(cost, false)}</span>}
      <button class="primary small" disabled={busy || cost === null} onClick={() => void save()}>Salvar</button>
      {cancellable && <button class="icon small" onClick={onDone}>Cancelar</button>}
    </div>
  );
}

export function Goal({ view, hidden, onGoal, busy }: { view: InvestmentsView; hidden: boolean; onGoal: (goal: number | null) => Promise<void>; busy: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const now = view.months.at(-1);
  const goal = view.monthlyGoal;
  const save = async () => {
    const cents = text.trim() === '' ? null : parseBrl(text);
    if (text.trim() !== '' && (cents === null || cents <= 0)) return;
    await onGoal(cents);
    setEditing(false);
  };
  if (editing) {
    return (
      <div class="inline-edit">
        <input class="search" type="text" inputMode="decimal" aria-label="Meta de aporte por mês" placeholder="Valor por mês, ex.: 1.000,00" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
        <button class="primary small" disabled={busy} onClick={() => void save()}>Salvar</button>
        <button class="icon small" onClick={() => setEditing(false)}>Cancelar</button>
      </div>
    );
  }
  const edit = () => { setText(goal !== null ? (goal / 100).toFixed(2).replace('.', ',') : ''); setEditing(true); };
  if (goal === null || !now) {
    return (
      <div class="goal-line">
        <span class="muted">Meta de aporte por mês: não definida</span>
        <IconButton label="Definir meta de aporte por mês" onClick={edit}>
          <PlusIcon />
        </IconButton>
      </div>
    );
  }
  const share = Math.min(1, now.applied / goal);
  return (
    <div>
      <div>Meta do mês: {brl(now.applied, hidden)} de {brl(goal, hidden)} ({percent(now.applied / goal)})</div>
      <div class="meter" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${share * 100}%`, background: share >= 1 ? 'var(--good)' : 'var(--accent)' }} /></div>
      <div class="goal-line">
        <span class="muted">Meta de {brl(goal, hidden)} por mês</span>
        <IconButton label="Mudar meta de aporte" onClick={edit}>
          <PencilIcon />
        </IconButton>
      </div>
    </div>
  );
}


const svg = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true } as const;
export const PencilIcon = () => (
  <svg {...svg}>
    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);
export const EyeOffIcon = () => (
  <svg {...svg}>
    <path d="M17.9 17.9A10 10 0 0 1 12 20C5 20 1 12 1 12a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22M14.1 14.1a3 3 0 0 1-4.2-4.2" />
  </svg>
);
export const EyeIcon = () => (
  <svg {...svg}>
    <path d="M1 12S5 4 12 4s11 8 11 8-4 8-11 8S1 12 1 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
export const PlusIcon = () => (
  <svg {...svg}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

/** A small round button that holds only a symbol; its name is the tooltip and the label for screen readers. */
export function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean | undefined; children: ComponentChildren }) {
  return (
    <button type="button" class="icon-btn sm" aria-label={label} data-tip={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** Height a chart can take inside a widget: what is left of the widget after the lines around it. */
export const chartHeight = (pixels: { height: number } | undefined, reserve: number, min = 90, max = 240, fallback = 120): number =>
  pixels ? Math.max(min, Math.min(max, pixels.height - reserve)) : fallback;
