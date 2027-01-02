import { along, spaced, yearTicks } from './timeline.ts';
import { ResizeHandle, useChartHeight } from './ResizeHandle.tsx';
import { CHART_SLOTS, chartColor } from './theme.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isPhone } from './breakpoint.ts';
import { barFigure, columnsThatFit, pageWindow } from './bar-pages.ts';
import { labelPlan, lineExtent } from './chart-scale.ts';
import { ChevronLeftIcon, ChevronRightIcon, IconButton } from './icons.tsx';
import { brl, brlCompact, dayMonth, numCompact } from './format.ts';
import { soloSeries, toggleSeries } from './legend.ts';

/** A list of strings saved on this device; anything else reads as empty. */
function storedList(key: string | null): string[] {
  try {
    const parsed = JSON.parse((key && localStorage.getItem(key)) || '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Chart colors come from the palette (--chart-1 is the accent), so slices stay visible on light and dark cards. */
/** The chart colors of the theme, in order (the same slots as chartColor in theme.ts). */
export const PALETTE = Array.from({ length: CHART_SLOTS }, (_, i) => chartColor(i));

interface Segment {
  value: number;
  color: string;
  /** Text shown on hover, for example the category name and amount. */
  tip?: string;
  key?: string;
}

/** Donut chart. Segments highlight on hover and can be clicked; the centre shows what is under the pointer. */
export function Ring({ segments, size = 140, children, onSelect, selected }: { segments: Segment[]; size?: number; children?: preact.ComponentChildren; onSelect?: (key: string) => void; selected?: string | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = segments.reduce((s, x) => s + x.value, 0);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div class="ring" style={{ width: `${size}px`, height: `${size}px` }}>
      <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-hidden="true">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="var(--track)" stroke-width="12" />
        {total > 0 &&
          segments.map((segment, i) => {
            const length = (segment.value / total) * circumference;
            const active = hover === i || (segment.key !== undefined && segment.key === selected);
            const circle = (
              <circle
                key={i}
                class={onSelect && segment.key !== undefined ? 'seg-ring clickable' : 'seg-ring'}
                data-tip={segment.tip}
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke={segment.color}
                stroke-width={active ? 16 : 12}
                opacity={hover !== null && !active ? 0.45 : 1}
                stroke-dasharray={`${Math.max(length - 1.5, 0)} ${circumference}`}
                stroke-dashoffset={-offset}
                transform="rotate(-90 60 60)"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => segment.key !== undefined && onSelect?.(segment.key)}
              />
            );
            offset += length;
            return circle;
          })}
      </svg>
      <div class="ring-center">{children}</div>
    </div>
  );
}

/** One horizontal bar split into parts, like the balance-by-institution bar. */
export function StackBar({ parts }: { parts: Array<{ value: number; color: string; label: string; tip?: string }> }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div class="stackbar" role="img" aria-label="Divisão por instituição">
      {parts.map((p, i) => (
        <span key={i} data-tip={p.tip ?? p.label} style={{ width: `${total > 0 ? (p.value / total) * 100 : 0}%`, background: p.color }} />
      ))}
    </div>
  );
}

/** The color for a meter that fills up toward a limit (a card limit, a quota): the alert color from 85%, the default before. The caller passes it as `color`; Meter itself never changes it. */
export function usageColor(fraction: number): string | undefined {
  return fraction > 0.85 ? 'var(--bad)' : undefined;
}

export function Meter({ fraction, color = 'var(--accent)', tip }: { fraction: number; color?: string; tip?: string }) {
  const clamped = Math.min(1, Math.max(0, fraction));
  return (
    <div class="meter" data-tip={tip}>
      <span style={{ width: `${clamped * 100}%`, background: color }} />
    </div>
  );
}

export interface BarDatum {
  key: string;
  /** Bars with the same group are selected together (for example the in and out bars of one month). */
  group?: string;
  label: string;
  value: number;
  color?: string;
  /** Text under the cursor. */
  tip?: string;
}

/** The width of an element, kept current while its widget is resized. */
function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [box, width] as const;
}

/** The narrowest a column can be so that the figure above it and the name under it are written whole. */
function columnWidth(values: number[], labels: string[], hidden: boolean): number {
  const figure = Math.max(0, ...values.map((v) => barFigure(v, hidden).length)) * 6.4;
  const label = Math.max(0, ...labels.map((l) => l.length)) * 6.4;
  return Math.ceil(Math.max(28, figure, label)) + 4;
}

/**
 * Columns never scroll sideways: only as many as fit are drawn, with buttons to page back and forward. `focus` is the column that has to
 * be in view while the owner has not paged.
 */
export function usePages(count: number, column: number, gap: number, fromEnd: boolean, focus = -1, /** Width taken beside the columns. */ reserved = 0) {
  // The width is measured, so the number of columns follows the widget when it is resized.
  const [box, width] = useWidth();
  const [picked, setPicked] = useState<number | null>(null);
  const size = columnsThatFit(width > 0 ? Math.max(1, width - reserved) : 0, column, gap, count);
  const [from, to] = pageWindow(count, size, picked, fromEnd, focus);
  const pager = count > size && (
    <div class="bar-pager">
      <IconButton label="Colunas anteriores" disabled={from === 0} onClick={() => setPicked(Math.max(0, from - size))}>
        <ChevronLeftIcon />
      </IconButton>
      <IconButton label="Próximas colunas" disabled={to === count} onClick={() => setPicked(Math.min(count - size, from + size))}>
        <ChevronRightIcon />
      </IconButton>
    </div>
  );
  return { box, size, from, to, pager, width };
}

/**
 * Vertical bars. Hover shows the exact figure; when onSelect is given a bar can be clicked to choose that period,
 * and the selected bar stays highlighted while the others dim.
 */
/** Above this many grouped columns a chart drops the figures and shows them all. */
const DENSE_COLUMNS = 12;

export function Bars({ data, hidden, selected, onSelect, height: base = 130, compact = false, fromEnd = true, startAt, sizeKey }: { /** Name under which the dragged height is kept; without it the chart is not resizable. */ sizeKey?: string; data: BarDatum[]; hidden: boolean; selected?: string | null; onSelect?: (key: string) => void; height?: number; /** Opens on the last page (a history, the default) or on the first one. */ fromEnd?: boolean; /** Group or key of a column that has to be in view when the chart opens. */ startAt?: string | undefined; /** Bars stay slim and sit at the left instead of spreading over the whole width, so the chart can share a row with other panels. */ compact?: boolean }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const Tag = onSelect ? 'button' : 'div';
  const size = useChartHeight(sizeKey);
  const height = size.height ?? base;
  // Bars that share a group (the in and out bars of a month) sit side by side under one label, so the label stays centered under the pair.
  const columns: BarDatum[][] = [];
  for (const d of data) {
    const last = columns[columns.length - 1];
    if (d.group !== undefined && last && last[0]!.group === d.group) last.push(d);
    else columns.push([d]);
  }
  const gap = isPhone() ? 4 : 6;
  // Many grouped columns (the days of a month) are read as a shape: all of them show, thin and without figures, so nothing is paged.
  const dense = columns.length > DENSE_COLUMNS && columns.some((c) => c.length > 1);
  const barMin = dense ? 0 : columnWidth(data.map((d) => d.value), data.map((d) => d.label), hidden);
  const idOf = (c: BarDatum[]) => c[0]!.group ?? c[0]!.key;
  const wanted = startAt ?? selected ?? undefined;
  const pages = usePages(columns.length, barMin, gap, fromEnd, columns.findIndex((c) => idOf(c) === wanted));
  const shownLabel = dense && pages.width > 0 ? labelPlan(columns.length, pages.width, 18, 2) : [];
  const chart = (
    <div ref={pages.box} class={`bars${compact ? ' compact' : ''}${dense ? ' dense' : ''}`} style={{ height: `${height}px`, '--bar-min': `${barMin}px` }} role="group">
      {columns.slice(pages.from, pages.to).map((column, index) => {
        const first = column[0]!;
        const id = first.group ?? first.key;
        const on = selected === undefined || selected === null || selected === id;
        const paired = column.length > 1;
        const label = column.map((d) => d.label).find((l) => l !== '') ?? '';
        // Bars of one column may carry the same text (the in and out bars of a day); it is shown once.
        const tips = [...new Set(column.map((d) => d.tip ?? `${d.label}: ${brl(d.value)}`))];
        return (
          <Tag
            key={first.key}
            class={onSelect ? (on ? 'bar clickable on' : 'bar clickable') : 'bar'}
            data-tip={hidden ? label : tips.join('\n')}
            data-tip-at="side"
            onClick={() => onSelect?.(id)}
            aria-pressed={onSelect ? selected === id : undefined}
          >
            {/* One line for each bar of the column, in its color; a month with nothing keeps the line, so the bars stay level. */}
            {!dense && column.map((d) => (
              <span key={d.key} class="bar-value" style={paired ? { color: d.color ?? 'var(--accent)' } : undefined}>{d.value > 0 ? barFigure(d.value, hidden) : '\u00a0'}</span>
            ))}
            <span class="bar-track">
              {column.map((d) => (
                <span key={d.key} class="bar-fill" style={{ height: `${(d.value / max) * 100}%`, background: d.color ?? 'var(--accent)', opacity: on ? 1 : 0.35 }} />
              ))}
            </span>
            <span class="bar-label">{dense && shownLabel[index] === false ? '\u00a0' : label}</span>
          </Tag>
        );
      })}
    </div>
  );
  return <div class="sizable">{chart}{pages.pager}{sizeKey && <ResizeHandle size={size} />}</div>;
}

/**
 * Running total as a line with a soft fill and a pointer that reads the value of the day under it.
 * `axis` adds the highest and lowest value of the scale on the left, with a light line at each; `scale="fit"` draws from the lowest
 * point instead of from zero.
 */
export function LineChart({ points, hidden, days, label: title = 'Gastos acumulados', height: base, axis = false, scale = 'zero', sizeKey }: { sizeKey?: string; points: number[]; hidden: boolean; days?: string[]; label?: string; /** Height of the chart in px; 90 when not given. */ height?: number; axis?: boolean; scale?: 'zero' | 'fit' }) {
  const [at, setAt] = useState<number | null>(null);
  const size = useChartHeight(sizeKey);
  const boxHeight = size.height ?? base;
  if (points.length < 2) return <div class="empty">Sem dados no período</div>;
  const width = 300;
  const height = 90;
  const { min, max } = lineExtent(points, scale);
  const x = (i: number) => (i / (points.length - 1)) * width;
  const y = (v: number) => height - ((v - min) / (max - min)) * (height - 6) - 3;
  const path = points.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const shown = at ?? points.length - 1;
  const label = `${days?.[shown] ? `${dayMonth(days[shown]!)}: ` : ''}${brl(points[shown] ?? 0, hidden)}`;
  const chart = (
    <div
      class="line-wrap"
      style={boxHeight && !axis ? { height: `${boxHeight}px` } : undefined}
      data-tip={at === null ? undefined : label}
      onMouseMove={(e) => {
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(Math.min(points.length - 1, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * (points.length - 1)))));
      }}
      onMouseLeave={() => setAt(null)}
    >
      <svg class="line" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={hidden ? title : `${title}, ${brl(points[points.length - 1] ?? 0)}`}>
        {axis && <line x1="0" x2={width} y1={y(max)} y2={y(max)} stroke="var(--track)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="2 4" />}
        {axis && <line x1="0" x2={width} y1={y(min)} y2={y(min)} stroke="var(--track)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="2 4" />}
        <path d={`${path} L${width} ${height} L0 ${height} Z`} fill="var(--accent)" opacity="0.12" />
        <path d={path} fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" />
        {at !== null && <line x1={x(at)} x2={x(at)} y1="0" y2={height} stroke="var(--muted)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="3 3" />}
        {/* A dot drawn as a round line cap: a <circle> would be stretched into an ellipse by preserveAspectRatio="none". */}
        {at !== null && <path d={`M${x(at)} ${y(points[at] ?? 0)}h0`} stroke="var(--accent)" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke" />}
      </svg>
    </div>
  );
  const sized = (plot: preact.ComponentChildren) => (sizeKey ? <div class="sizable">{plot}<ResizeHandle size={size} /></div> : plot);
  if (!axis) return <>{sized(chart)}</>;
  return <>{sized(
    <div class="line-axis" style={boxHeight ? { height: `${boxHeight}px` } : undefined}>
      <div class="axis-y" aria-hidden="true">
        <span>{brlCompact(max, hidden)}</span>
        <span>{brlCompact(min, hidden)}</span>
      </div>
      {chart}
    </div>
  )}</>;
}

/** One dot per day: green when more came in than went out, red otherwise, grey when nothing happened. */
export function DayDots({ days, from, to, hidden = false, onSelect }: { days: Array<{ day: string; inflow: number; outflow: number }>; from: string; to: string; hidden?: boolean; onSelect?: (day: string) => void }) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const cells: Array<{ day: string; inflow: number; outflow: number; has: boolean }> = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`) && cells.length < 400; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const entry = byDay.get(day);
    cells.push({ day, inflow: entry?.inflow ?? 0, outflow: entry?.outflow ?? 0, has: entry !== undefined });
  }
  return (
    <div class="dots">
      {cells.map((c) => {
        const net = c.inflow - c.outflow;
        const tone = !c.has ? 'dot' : net >= 0 ? 'dot good' : 'dot bad';
        const tip = c.has ? `${dayMonth(c.day)}\nEntrou ${brl(c.inflow, hidden)}\nSaiu ${brl(c.outflow, hidden)}` : `${dayMonth(c.day)}: sem movimento`;
        const Tag = onSelect ? 'button' : 'span';
        return <Tag key={c.day} class={onSelect ? `${tone} clickable` : tone} data-tip={tip} onClick={() => onSelect?.(c.day)} aria-label={tip} />;
      })}
    </div>
  );
}

export interface StackDatum {
  key: string;
  label: string;
  parts: Array<{ value: number; color: string; label: string }>;
  tip?: string;
}

/** Bars made of stacked parts, for a total whose makeup matters (installments, repeating charges, the usual spending). */
export function StackedBars({ data, hidden, height: base = 150, selected, onSelect, compact = false, fromEnd = false, zeros = false, pad, sizeKey }: { sizeKey?: string; data: StackDatum[]; hidden: boolean; height?: number; selected?: string | null; onSelect?: (key: string) => void; /** See `Bars`; the first page by default. */ fromEnd?: boolean; /** Writes "0" above a column with nothing. */ zeros?: boolean; /** The column after the last one, to fill a chart with fewer columns than fit. */ pad?: (last: StackDatum) => StackDatum; /** Slim bars at the left (see `Bars`). */ compact?: boolean }) {
  const Tag = onSelect ? 'button' : 'div';
  const totalOf = (d: StackDatum) => d.parts.reduce((s, p) => s + p.value, 0);
  const gap = isPhone() ? 4 : 6;
  const barMin = columnWidth(data.map(totalOf), data.map((d) => d.label), hidden);
  const pages = usePages(data.length, barMin, gap, fromEnd, data.findIndex((d) => d.key === selected));
  const columns = data.slice(pages.from, pages.to);
  // Before the width is measured `size` is the number of columns, so nothing is added.
  while (pad && columns.length > 0 && columns.length < pages.size) columns.push(pad(columns[columns.length - 1]!));
  const max = Math.max(1, ...data.map(totalOf));
  const size = useChartHeight(sizeKey);
  const height = size.height ?? base;
  const chart = (
    <div ref={pages.box} class={`bars${compact ? ' compact' : ''}`} style={{ height: `${height}px`, '--bar-min': `${barMin}px` }} role="group">
      {columns.map((d) => {
        const total = totalOf(d);
        const on = selected === undefined || selected === null || selected === d.key;
        return (
          <Tag
            key={d.key}
            class={onSelect ? (on ? 'bar clickable on' : 'bar clickable') : 'bar'}
            data-tip={hidden ? d.label : (d.tip ?? `${d.label}: ${brl(total)}\n${d.parts.filter((p) => p.value > 0).map((p) => `${p.label} ${brl(p.value)}`).join('\n')}`)}
            onClick={() => onSelect?.(d.key)}
            aria-pressed={onSelect ? selected === d.key : undefined}
          >
            <span class="bar-value">{total > 0 ? barFigure(total, hidden) : zeros ? '0' : '\u00a0'}</span>
            <span class="bar-track">
              <span class="stacked" style={{ height: `${(total / max) * 100}%`, opacity: on ? 1 : 0.35 }}>
                {d.parts.map((p, i) => (
                  <span key={i} style={{ flex: p.value, background: p.color }} />
                ))}
              </span>
            </span>
            <span class="bar-label">{d.label}</span>
          </Tag>
        );
      })}
    </div>
  );
  return <div class="sizable">{chart}{pages.pager}{sizeKey && <ResizeHandle size={size} />}</div>;
}

/** A small line for one series, with the last point marked. Needs no axes: it is for comparing shapes. */
export function Sparkline({ points, color = 'var(--accent)', tip }: { points: number[]; color?: string; tip?: string }) {
  if (points.length < 2) return null;
  const width = 80;
  const height = 24;
  const max = Math.max(1, ...points);
  const x = (i: number) => (i / (points.length - 1)) * width;
  const y = (v: number) => height - (v / max) * (height - 4) - 2;
  const path = points.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  return (
    <svg class="spark" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-hidden="true" data-tip={tip}>
      <path d={path} fill="none" stroke={color} stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      <circle cx={x(points.length - 1)} cy={y(points.at(-1) ?? 0)} r="2.2" fill={color} />
    </svg>
  );
}

export interface RankRow {
  key: string;
  label: string;
  /** The size of the bar. In `DivergingBars` it carries the sign. */
  value: number;
  /** The figure written at the end of the row. */
  display: string;
  color?: string;
  tip?: string;
}

/** The rows of a ranking can be picked: the one chosen stays at full strength while the others dim, and the page shows its detail. */
interface Pickable {
  selected?: string | null | undefined;
  onSelect?: ((key: string | null) => void) | undefined;
}

function rowProps(r: RankRow, { selected, onSelect }: Pickable): Record<string, unknown> {
  const tip = r.tip !== undefined ? { 'data-tip': r.tip } : {};
  if (!onSelect) return tip;
  return {
    ...tip,
    class: `clickable${selected === r.key ? ' on' : selected ? ' dim' : ''}`,
    role: 'button',
    tabIndex: 0,
    'aria-pressed': selected === r.key,
    onClick: () => onSelect(selected === r.key ? null : r.key),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect(selected === r.key ? null : r.key);
      }
    },
  };
}

/** Horizontal bars, one row each: a ranking (what weighs most) read at a glance, with the label first and the figure last. */
export function HBars({ rows, selected, onSelect }: { rows: RankRow[] } & Pickable) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <ul class="hbars">
      {rows.map((r) => (
        <li key={r.key} {...rowProps(r, { selected, onSelect })}>
          <span class="hbar-label clip">{r.label}</span>
          <span class="hbar-track"><i style={{ width: `${Math.max(2, (Math.abs(r.value) / max) * 100)}%`, background: r.color ?? 'var(--accent)' }} /></span>
          <span class="hbar-value">{r.display}</span>
        </li>
      ))}
    </ul>
  );
}

/** Horizontal bars around a zero line: a gain grows to the right (green) and a loss to the left (red). */
export function DivergingBars({ rows, selected, onSelect }: { rows: RankRow[] } & Pickable) {
  const max = Math.max(1e-9, ...rows.map((r) => Math.abs(r.value)));
  return (
    <ul class="hbars diverging">
      {rows.map((r) => {
        const width = `${Math.max(2, (Math.abs(r.value) / max) * 100)}%`;
        return (
          <li key={r.key} {...rowProps(r, { selected, onSelect })}>
            <span class="hbar-label clip">{r.label}</span>
            <span class="hbar-track">
              <span class="neg">{r.value < 0 && <i style={{ width, background: 'var(--bad)' }} />}</span>
              <span class="pos">{r.value >= 0 && <i style={{ width, background: 'var(--good)' }} />}</span>
            </span>
            <span class={r.value < 0 ? 'hbar-value bad-text' : 'hbar-value good-text'}>{r.display}</span>
          </li>
        );
      })}
    </ul>
  );
}

export interface CompareSeries {
  key: string;
  label: string;
  color: string;
  points: Array<{ day: string; value: number }>;
  /** A series that is a single figure is drawn as a dot, not a line. */
  step?: boolean;
}

const dayNo = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/**
 * Several lines on one time axis. Moving over the chart (or touching it) puts a marker on the nearest day and lists the value of every
 * line on that day, each at its last known value up to there.
 */
/** Distinguishes the gradients of two charts on one page. */
let compareCount = 0;

export function CompareChart({ series, format, height: base = 150, showRange = false, area = false, sizeKey }: { sizeKey?: string; series: CompareSeries[]; format: (value: number) => string; height?: number; /** Adds the highest and the lowest value to the legend, for a chart whose own axis text is hidden. */ showRange?: boolean; /** Fills the space under each line with a soft gradient, so the overlap of the series shows. The first series is drawn first, at the back. */ area?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const uid = useRef(`cmp${++compareCount}`);
  const [at, setAt] = useState<number | null>(null);
  const size = useChartHeight(sizeKey);
  const height = size.height ?? base;
  const legendKey = sizeKey ? `gmf.legend.${sizeKey}` : null;
  const [hidden, setHidden] = useState<string[]>(() => storedList(legendKey));
  const [focused, setFocused] = useState<string | null>(null);
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; long: boolean }>({ long: false });
  const keys = series.map((s) => s.key);
  const change = (next: string[]) => {
    setHidden(next);
    if (legendKey) localStorage.setItem(legendKey, JSON.stringify(next));
  };
  // A saved choice may name series that are gone; never let it hide everything.
  const visible = series.filter((s) => !hidden.includes(s.key));
  const shown = visible.length > 0 ? visible : series;
  const dim = (key: string) => (focused !== null && focused !== key && shown.some((s) => s.key === focused) ? 0.25 : 1);
  const all = shown.flatMap((s) => s.points);
  if (all.length === 0) return null;
  const days = all.map((p) => dayNo(p.day));
  const x0 = Math.min(...days);
  const x1 = Math.max(...days, x0 + 1);
  const values = all.map((p) => p.value);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.08;
  lo -= pad;
  hi += pad;
  const W = 600;
  const H = height;
  const X = (d: number) => ((d - x0) / (x1 - x0)) * W;
  const Y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const valueAt = (s: CompareSeries, d: number): number | null => {
    let found: number | null = null;
    for (const p of s.points) if (dayNo(p.day) <= d) found = p.value;
    return found;
  };
  const shownDay = at !== null ? Math.round(x0 + at * (x1 - x0)) : null;
  const move = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (r && r.width > 0) setAt(Math.min(1, Math.max(0, (clientX - r.left) / r.width)));
  };
  return (
    <div class="compare" ref={box} onPointerMove={(e) => move(e.clientX)} onPointerDown={(e) => move(e.clientX)} onPointerLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} role="img" aria-hidden="true">
        {lo < 0 && hi > 0 && <line x1="0" x2={W} y1={Y(0)} y2={Y(0)} stroke="var(--track)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />}
        {area && (
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`${uid.current}-${s.key}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" style={{ stopColor: s.color, stopOpacity: 0.34 }} />
                <stop offset="1" style={{ stopColor: s.color, stopOpacity: 0.03 }} />
              </linearGradient>
            ))}
          </defs>
        )}
        {shown.map((s) => {
          if (s.points.length === 1) return null;
          const path = s.points
            .map((p, i) => {
              const x = X(dayNo(p.day));
              const y = Y(p.value);
              const prev = s.points[i - 1];
              return i === 0 ? `M${x},${y}` : s.step && prev ? `L${x},${Y(prev.value)} L${x},${y}` : `L${x},${y}`;
            })
            .join(' ');
          const first = s.points[0]!;
          const last = s.points.at(-1)!;
          return (
            <g key={s.key} opacity={dim(s.key)}>
              {area && <path d={`${path} L${X(dayNo(last.day))},${H} L${X(dayNo(first.day))},${H} Z`} fill={`url(#${uid.current}-${s.key})`} stroke="none" />}
              <path d={path} fill="none" stroke={s.color} stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
            </g>
          );
        })}
        {shownDay !== null && <line x1={X(shownDay)} x2={X(shownDay)} y1="0" y2={H} stroke="var(--muted)" stroke-width="1" vector-effect="non-scaling-stroke" />}
      </svg>
      {sizeKey && <ResizeHandle size={size} />}
      {shown.map((s) => {
        const last = s.points.length === 1 ? s.points[0]! : null;
        return last ? <span key={`${s.key}-dot`} class="compare-dot" style={{ left: `${(X(dayNo(last.day)) / W) * 100}%`, top: `${(Y(last.value) / H) * 100}%`, background: s.color }} /> : null;
      })}
      <div class="compare-legend" onPointerMove={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
        {series.map((s) => {
          const last = s.points.at(-1);
          const off = !shown.includes(s);
          const release = () => clearTimeout(press.current.timer);
          return (
            <button
              type="button"
              key={s.key}
              class={off ? 'off' : undefined}
              aria-pressed={!off}
              data-tip="Clique oculta; duplo clique ou toque longo deixa só esta"
              onClick={() => { if (!press.current.long) change(toggleSeries(hidden, s.key, keys)); press.current.long = false; }}
              onDblClick={() => change(soloSeries(hidden, s.key, keys))}
              onPointerDown={(e) => { press.current.long = false; if (e.pointerType === 'touch') press.current.timer = setTimeout(() => { press.current.long = true; change(soloSeries(hidden, s.key, keys)); }, 500); }}
              onPointerEnter={(e) => { if (e.pointerType === 'mouse') setFocused(s.key); }}
              onPointerLeave={() => { release(); setFocused(null); }}
              onPointerUp={release}
              onPointerCancel={release}
              onContextMenu={(e) => e.preventDefault()}
            >
              <i style={{ background: s.color }} /> {s.label}
              {last && <strong> {format(last.value)}</strong>}
            </button>
          );
        })}
        {showRange && <span class="muted compare-range">máx. {format(hi - pad)} · mín. {format(lo + pad)}</span>}
      </div>
      <div class="compare-axis muted">
        <span>{dayMonth(new Date(x0 * 86_400_000).toISOString().slice(0, 10))}</span>
        <span>{format(hi - pad)} / {format(lo + pad)}</span>
        <span>{dayMonth(new Date(x1 * 86_400_000).toISOString().slice(0, 10))}</span>
      </div>
      {shownDay !== null && at !== null && (
        <div class="compare-tip" style={at > 0.6 ? { right: `${(1 - at) * 100}%` } : { left: `${at * 100}%` }}>
          <strong>{dayMonth(new Date(shownDay * 86_400_000).toISOString().slice(0, 10))}</strong>
          {shown.map((s) => {
            const v = valueAt(s, shownDay);
            return v === null ? null : (
              <span key={s.key}>
                <i style={{ background: s.color }} /> {s.label}: {format(v)}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface Maturity {
  id: string;
  day: string;
  value: number;
  tip: string;
}

/** Maturities on a time axis to scale: a mark for each, bigger for more money, and the total of each year above its marks. */
export function MaturityLine({ items, years, from, hidden, selected, onSelect }: { items: Maturity[]; years: Array<{ year: string; value: number }>; from: string; hidden: boolean; selected: string | null; onSelect: (year: string) => void }) {
  const [box, width] = useWidth();
  if (items.length === 0) return null;
  const to = items.reduce((last, i) => (i.day > last ? i.day : last), from);
  const max = Math.max(1, ...items.map((i) => i.value));
  const w = width || 600;
  // Margins keep the first and the last mark, and their labels, inside the box.
  const x = (at: number) => 32 + at * (w - 64);
  const ticks = yearTicks(from, to);
  const shownTicks = spaced(ticks.map((t) => x(t.at)), 40);
  const totals = years.map((y) => {
    const own = items.filter((i) => i.day.startsWith(y.year));
    return { ...y, x: own.length ? x(own.reduce((s, i) => s + along(i.day, from, to), 0) / own.length) : -100 };
  }).filter((y) => y.x >= 0);
  const shownTotals = spaced(totals.map((t) => t.x), 62);
  return (
    <div ref={box} class="maturity" role="group" aria-label="Vencimentos no tempo">
      {totals.map((t, i) => shownTotals.has(i) && <span key={t.year} class="maturity-total" style={{ left: `${t.x}px` }}>{brlCompact(t.value, hidden)}</span>)}
      <span class="maturity-axis" />
      <span class="maturity-today muted">hoje</span>
      {ticks.map((t, i) => (
        <span key={t.year} class="maturity-tick muted" style={{ left: `${x(t.at)}px` }}>{shownTicks.has(i) && x(t.at) > 58 ? t.year : ''}</span>
      ))}
      {items.map((item) => {
        const year = item.day.slice(0, 4);
        const size = 8 + 12 * Math.sqrt(item.value / max);
        return (
          <button key={item.id} type="button" class="maturity-mark" style={{ left: `${x(along(item.day, from, to))}px`, opacity: selected === null || selected === year ? 1 : 0.35 }} data-tip={item.tip} aria-label={item.tip} aria-pressed={selected === year} onClick={() => onSelect(year)}>
            <i style={{ width: `${size}px`, height: `${size}px` }} />
          </button>
        );
      })}
    </div>
  );
}
