import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { brl, count, dayMonth, foreignMoney, localDay, signedBrl } from './format.ts';
import { NOT_SPENDING } from './category-options.ts';
import { sourceLabel, theSource } from './names.ts';
import { hrefFor } from './router.ts';
import { Checkbox } from './Checkbox.tsx';
import { Badge, Button } from './ds.tsx';
import { HOLD_MS, movedTooFar } from './row-selection.ts';
import { moreToRight, scrolledFromLeft } from './scroll-x.ts';

export function Loading({ error }: { error?: string | null }) {
  return error ? <div class="error">Não foi possível carregar: {error}</div> : <div class="empty loading">Carregando…</div>;
}

/** An on/off switch with its label. A button, so Space and Enter work; the state is announced through aria-checked. */
export function Switch({ label, checked, onChange, title, ariaLabel, class: cls }: { label: string; checked: boolean; onChange: (next: boolean) => void; /** Tooltip (data-tip). */ title?: string; /** Name for a screen reader when the label alone does not say which item it is. */ ariaLabel?: string; class?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={ariaLabel} class={cls ? `switch-btn ${cls}` : 'switch-btn'} data-tip={title} onClick={() => onChange(!checked)}>
      <span class="switch-track" aria-hidden="true">
        <span class="switch-thumb" />
      </span>
      {label}
    </button>
  );
}

/**
 * A slider drawn like the allocation bars: a round track, the accent fill up to the value and a thin white mark as the handle.
 * The native range sits on top, transparent, so the keyboard, touch and screen readers work as usual.
 */
export function RangeBar({ label, value, min = 0, max, step, valueText, onInput }: { label: string; value: number; min?: number; max: number; step?: number; valueText?: string; onInput: (next: number) => void }) {
  const span = max - min;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (value - min) / span)) : 0;
  return (
    <span class="range-bar" style={{ '--fill': String(fraction) }}>
      <i />
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} aria-valuetext={valueText} onInput={(e) => onInput(Number((e.currentTarget as HTMLInputElement).value))} />
    </span>
  );
}

/**
 * A wide table or toolbar that scrolls sideways inside its card on a phone, instead of clipping or stretching the page. A fade on the
 * right edge says there is more while it overflows, and `stickyFirst` keeps the first column of a table (or any `.sx-sticky` cell) in view.
 * `minWidth` (px) is the width a table needs before it starts to scroll; `row` lays loose children (chips, buttons) in one line.
 * `fade` names the color behind it when that is not the card color (for example `var(--card-2)`).
 */
export function ScrollX({ children, stickyFirst = false, row = false, minWidth, fade, class: cls }: { children: ComponentChildren; stickyFirst?: boolean; row?: boolean; minWidth?: number; fade?: string; class?: string }) {
  const body = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => {
      setMore(moreToRight(el.scrollLeft, el.clientWidth, el.scrollWidth));
      setMoved(scrolledFromLeft(el.scrollLeft));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    if (typeof ResizeObserver === 'undefined') return () => el.removeEventListener('scroll', measure);
    // The box changes with the window and the content with the data, so both are watched.
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    for (const child of Array.from(el.children)) watch.observe(child);
    return () => {
      el.removeEventListener('scroll', measure);
      watch.disconnect();
    };
  }, []);
  const classes = ['scroll-x', stickyFirst ? 'sticky-first' : '', row ? 'scroll-x-row' : '', more ? 'more' : '', moved ? 'moved' : '', cls ?? ''].filter(Boolean).join(' ');
  const style: Record<string, string> = {};
  if (minWidth) style['--sx-min'] = `${minWidth}px`;
  if (fade) style['--sx-bg'] = fade;
  return (
    <div class={classes} style={style}>
      <div class="scroll-x-body" ref={body}>
        {children}
      </div>
    </div>
  );
}

export function Money({ cents, hidden, signed }: { cents: number; hidden: boolean; signed?: boolean }) {
  const cls = signed ? (cents > 0 ? 'good-text' : cents < 0 ? 'bad-text' : '') : '';
  return <span class={cls}>{brl(cents, hidden)}</span>;
}

/** A link that opens a screen with a scope, so a number can lead to what is behind it. */
export function Go({ page, params, children, class: cls, tip, label }: { page: string; params?: Record<string, string | undefined>; children: ComponentChildren; class?: string; /** Tooltip text (data-tip). */ tip?: string | undefined; /** Name for screen readers, for a link that shows only an icon. */ label?: string | undefined }) {
  return (
    <a class={cls ? `go ${cls}` : 'go'} href={hrefFor(page, params)} data-tip={tip} aria-label={label}>
      {children}
    </a>
  );
}

export interface Option {
  value: string;
  label: string;
  count?: number;
}

/** A list of checkboxes with optional search, used inline in the filter panel and inside the popover select. */
export function CheckList({ options, selected, onChange, searchable = true, maxHeight = 240, clearable = true }: { options: Option[]; selected: string[]; onChange: (value: string[]) => void; searchable?: boolean; maxHeight?: number; /** Shows a "Limpar" link under the list; a filter section that has its own in the header turns it off. */ clearable?: boolean }) {
  const [filter, setFilter] = useState('');
  const visible = options.filter((o) => o.label.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (value: string) => onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  return (
    <div class="checklist">
      {searchable && options.length > 6 && <input class="search" placeholder="Buscar" value={filter} onInput={(e) => setFilter((e.currentTarget as HTMLInputElement).value)} />}
      <div class="options" style={{ maxHeight: `${maxHeight}px` }}>
        {visible.length === 0 && <div class="muted">Nada encontrado</div>}
        {visible.map((o) => (
          <label key={o.value} class="option">
            <Checkbox state={selected.includes(o.value)} label={o.label || 'Sem categoria'} onChange={() => toggle(o.value)} />
            <span class="grow clip">{o.label || 'Sem categoria'}</span>
            {o.count !== undefined && <span class="muted">{count(o.count)}</span>}
          </label>
        ))}
      </div>
      {clearable && selected.length > 0 && (
        <Button variant="link" onClick={() => onChange([])}>
          Limpar
        </Button>
      )}
    </div>
  );
}

/** A button that opens a checklist. */
export function MultiSelect({ label, options, selected, onChange, searchable = true }: { label: string; options: Option[]; selected: string[]; onChange: (value: string[]) => void; searchable?: boolean }) {
  return (
    <details class="multi">
      <summary class={selected.length > 0 ? 'chip on' : 'chip'}>
        {label}
        {selected.length > 0 ? ` (${selected.length})` : ''}
      </summary>
      <div class="popover">
        <CheckList options={options} selected={selected} onChange={onChange} searchable={searchable} />
      </div>
    </details>
  );
}

/**
 * A filter section that can be folded away. It starts folded, unless it has a filter on; a "Limpar" in the header shows only while it
 * does.
 */
export function Section({ title, active, onClear, children }: { title: string; active?: number; onClear?: () => void; children: ComponentChildren }) {
  const count = active ?? 0;
  const [open, setOpen] = useState(count > 0);
  // A filter that arrives later (a link, another control) opens its section; clearing it leaves the section as it is.
  useEffect(() => {
    if (count > 0) setOpen(true);
  }, [count > 0]);
  return (
    <details class="fsection" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span>{title}</span>
        {count > 0 && <Badge tone="info">{count}</Badge>}
        {count > 0 && onClear && (
          <Button
            variant="link"
            class="fclear"
            onClick={(e) => {
              // Inside the summary: without this the click would also fold the section.
              e.preventDefault();
              e.stopPropagation();
              onClear();
            }}
          >
            Limpar
          </Button>
        )}
      </summary>
      <div class="fbody">{children}</div>
    </details>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const labels: Record<string, [string, string]> = {
    open: ['Em aberto', 'info'],
    paid: ['Paga', 'good'],
    rolled: ['Sobra rolou', 'warn'],
    partial: ['Paga em parte', 'warn'],
    // Closed and not paid yet, before its due date.
    unpaid: ['Fechada', 'warn'],
    overdue: ['Vencida', 'bad'],
    empty: ['Sem gastos', 'muted'],
    unknown: ['Pagamento não conferido', 'muted'],
  };
  const [text, tone] = labels[status] ?? [status, 'muted'];
  return <Badge tone={tone as 'info' | 'good' | 'warn' | 'bad' | 'muted'}>{text}</Badge>;
}

/** Short chip texts. The first two and `billed` have no control anymore: they stay for old links. */
export const STATE_LABEL: Record<string, string> = {
  confirmed: 'Confirmadas',
  single_source: 'Em uma fonte',
  conflict: 'Fontes divergem',
  stale_pending: 'Pendentes sumidas',
  billed: 'Pendentes na fatura',
  ignored: 'Ignoradas',
};

/** What a row needs to take part in a selection: its state, a toggle (with Shift held for a range) and the press-and-hold that starts selecting. */
export interface RowPick {
  on: boolean;
  /** Selection mode is on: the row shows a checkbox and a click toggles it instead of opening the drawer. */
  active: boolean;
  toggle: (shift: boolean) => void;
  hold: () => void;
}

/** A row that stands for several transactions (a sale and its taxes, the two sides of a move, a category of one day); a click shows them. */
export function TxGroupRow({ title, meta, amount, tone, day, count: size, open, sub, onToggle }: { title: string; meta: Array<string | null>; amount: string; tone: 'good' | 'muted' | 'plain'; day: string | null; count?: number; open: boolean; sub?: boolean; onToggle: () => void }) {
  const parts = [day, ...meta].filter((part): part is string => part !== null);
  return (
    <li
      class={`tx tx-fold${sub ? ' tx-sub' : ''}${size !== undefined ? ' compact' : ''}`}
      data-no-nav
      tabIndex={0}
      aria-expanded={open}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onToggle();
      }}
    >
      <span class={open ? 'tx-caret open' : 'tx-caret'} aria-hidden="true">›</span>
      <div class="grow">
        <div class="clip" data-tip={title}>
          {title}
          {size !== undefined && <Badge>{count(size)}</Badge>}
        </div>
        {parts.length > 0 && <div class="muted clip tx-fold-meta">{parts.join(' · ')}</div>}
      </div>
      <strong class={tone === 'good' ? 'good-text' : tone === 'muted' ? 'muted' : ''}>{amount}</strong>
    </li>
  );
}

export function TxRow({ t, hidden, onOpen, pick: wanted, sub, compact }: { t: { id: string; estimated?: true; sourceIds?: string[]; title?: string; customName?: string | null; description: string; amount: number; occurredAt: string; status: string; state: string; category: string | null; role?: string | null; foreign?: { currency: string; amount: number; converted: boolean } | null; reversal?: { side: 'charge' | 'refund'; otherDay: string; amount: number; partial: boolean } | null; account: { institution: string; last4: string | null } }; hidden: boolean; onOpen: (id: string) => void; pick?: RowPick; /** Shown under an open group. */ sub?: boolean; /** A fee or a tax: a shorter row. */ compact?: boolean }) {
  // An estimated installment is read-only (no category, status or bill to change), so it is never picked: a click opens its explanation.
  const pick = t.estimated ? undefined : wanted;
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const [pressing, setPressing] = useState(false);
  const cancel = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
    setPressing(false);
  };
  const press = (e: PointerEvent) => {
    // A press on the checkbox or a button inside the row is not a hold; one already selecting needs no hold.
    fired.current = false;
    if (!pick || pick.active || e.button > 0) return;
    const timer = setTimeout(() => {
      fired.current = true;
      hold.current = null;
      setPressing(false);
      navigator.vibrate?.(15);
      pick.hold();
    }, HOLD_MS);
    hold.current = { timer, x: e.clientX, y: e.clientY };
    setPressing(true);
  };
  const move = (e: PointerEvent) => {
    if (hold.current && movedTooFar(hold.current, { x: e.clientX, y: e.clientY })) cancel();
  };
  const act = (shift: boolean) => (pick?.active ? pick.toggle(shift) : onOpen(t.id));
  return (
    <li
      class={`tx${pick?.on ? ' picked' : ''}${pressing ? ' pressing' : ''}${pick ? ' holdable' : ''}${t.role || (t.category && NOT_SPENDING.has(t.category)) ? ' quiet' : ''}${sub ? ' tx-sub' : ''}${compact ? ' compact' : ''}`}
      data-no-nav
      data-id={t.id}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => fired.current && e.preventDefault()}
      onClick={(e) => {
        // The click that ends a press-and-hold must not also open the row.
        if (fired.current) {
          fired.current = false;
          return;
        }
        act(e.shiftKey);
      }}
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && act(e.shiftKey)}
    >
      {/* The gutter is there with selection off too (empty), so a row does not shift when the mode turns on. */}
      {wanted && (
        <span class="tx-gutter" data-tip={t.estimated && wanted.active ? 'Parcela estimada: não dá para selecionar' : undefined}>
          {pick?.active && <Checkbox class="tx-pick" state={pick.on} label="Selecionar" onChange={() => pick.toggle(false)} />}
        </span>
      )}
      <div class="grow">
        {/* A name the owner gave keeps the bank text at hand. */}
        <div class="clip" data-tip={t.customName ? `${t.title ?? t.customName}\nBanco: ${t.description}` : undefined}>
          {t.title ?? t.description}
        </div>
        {/* On a narrow screen the account moves to its own line, so the category is the part that keeps its room. */}
        <div class="muted tx-meta" data-tip={`${t.category ?? 'Sem categoria'} · ${t.account.institution}${t.account.last4 ? ` •••• ${t.account.last4}` : ''}`}>
          <span class="tx-day">{dayMonth(localDay(t.occurredAt))}</span>
          <span class="tx-acct">
            {t.account.institution}
            {t.account.last4 ? ` •••• ${t.account.last4}` : ''}
          </span>
          <span class="tx-cat">
            {t.category ?? 'Sem categoria'}
            {t.status === 'pending' ? ' · pendente' : ''}
            {t.state === 'ignored' ? ' · ignorada' : t.state === 'stale_pending' ? ' · fora dos totais' : ''}
          </span>
          {/* The badges sit in the meta line, not beside the text, so the title and the category keep the whole width of the row. */}
          <span class="tx-badges">
            {t.foreign && <Badge tone="info" tip={hidden ? 'Compra em outra moeda' : `Compra em ${foreignMoney(t.foreign.amount, t.foreign.currency)}, cobrada em reais pelo cartão`}>{t.foreign.currency}</Badge>}
            {/* With one live source, "only one source has it" says nothing, so only a retired source's leftovers are marked. */}
            {t.state === 'single_source' && t.sourceIds && t.sourceIds.length === 1 && t.sourceIds[0] !== 'pluggy' && <Badge tip={`Só ${theSource(t.sourceIds[0]!)} tem esta transação`}>só {sourceLabel(t.sourceIds[0]!)}</Badge>}
            {t.reversal?.side === 'charge' && (
              <Badge tone="good" tip={hidden ? 'Estornado' : `${t.reversal.partial ? 'Estorno parcial' : 'Estornado'} em ${dayMonth(t.reversal.otherDay)}: ${brl(t.reversal.amount)} de volta`}>
                {t.reversal.partial ? 'estorno parcial' : 'estornado'}
              </Badge>
            )}
            {t.reversal?.side === 'refund' && <Badge tone="good" tip={`Devolve a compra de ${dayMonth(t.reversal.otherDay)}`}>estorno</Badge>}
            {t.estimated && <Badge tone="info" tip="Parcela que o banco cobra na fatura, mas não listou">estimada</Badge>}
          </span>
        </div>
      </div>
      <strong class={`${t.amount >= 0 ? 'good-text' : ''}${t.reversal?.side === 'charge' && !t.reversal.partial ? ' struck' : ''}`}>{signedBrl(t.amount, hidden)}</strong>
    </li>
  );
}
