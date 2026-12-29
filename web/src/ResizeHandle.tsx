import { useState } from 'preact/hooks';
import { isPhone } from './breakpoint.ts';
import { KEY_STEP, STORAGE_KEY, clampHeight, savedHeight, withHeight, type Device } from './chart-size.ts';

const device = (): Device => (isPhone() ? 'phone' : 'desktop');

const read = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

export interface ChartHeight {
  /** The height the owner chose, or null to keep the chart's own. */
  height: number | null;
  set: (height: number | null, keep: boolean) => void;
}

export function useChartHeight(chart: string | undefined): ChartHeight {
  const [height, setHeight] = useState(() => (chart ? savedHeight(read(), device(), chart) : null));
  return {
    height,
    set: (next, keep) => {
      setHeight(next);
      if (!keep || !chart) return;
      try {
        localStorage.setItem(STORAGE_KEY, withHeight(read(), device(), chart, next));
      } catch {
        // Storage can be off (private window): the size then lasts for the visit.
      }
    },
  };
}

/**
 * The grip under a chart. It goes right after the element whose height it changes. Drag it, or focus it and use the up and down arrows;
 * a double click goes back to the chart's own height. Only the chart changes: a widget keeps the size it has in the grid.
 */
export function ResizeHandle({ size }: { size: ChartHeight }) {
  const measure = (handle: HTMLElement): number => handle.previousElementSibling?.getBoundingClientRect().height ?? 0;
  const drag = (e: PointerEvent) => {
    if (e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    const from = e.clientY;
    const start = measure(handle);
    let last: number | null = null;
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('dragging');
    const move = (m: PointerEvent) => {
      last = clampHeight(start + m.clientY - from);
      size.set(last, false);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.classList.remove('dragging');
      if (last !== null) size.set(last, true);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end, { once: true });
    handle.addEventListener('pointercancel', end, { once: true });
  };
  return (
    <div
      class="chart-resize"
      data-no-nav
      role="separator"
      aria-orientation="horizontal"
      aria-label="Altura do gráfico"
      tabIndex={0}
      data-tip="Arraste para mudar a altura; duplo clique volta ao padrão"
      onPointerDown={drag}
      onClick={(e) => e.stopPropagation()}
      onDblClick={(e) => {
        e.stopPropagation();
        size.set(null, true);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        e.stopPropagation();
        size.set(clampHeight(measure(e.currentTarget as HTMLElement) + (e.key === 'ArrowDown' ? KEY_STEP : -KEY_STEP)), true);
      }}
    />
  );
}
