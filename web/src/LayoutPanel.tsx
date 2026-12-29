import { useEffect, useRef } from 'preact/hooks';
import { Checkbox } from './Checkbox.tsx';
import { Button } from './ds.tsx';
import { ChevronDownIcon, ChevronUpIcon } from './icons.tsx';
import { useControls } from './layout-controls.ts';
import { hrefFor } from './router.ts';
import { Select } from './Select.tsx';
import { Switch } from './ui.tsx';

/**
 * Dashboard customization inside the menu: "Largura total", the widgets of the environment in use (show or hide, size,
 * order) and "Restaurar padrão". Changes reach the dashboard behind the menu at once and are saved by it.
 * Away from the dashboard it only links there.
 */
export function LayoutPanel({ onDashboard, onClose, focus = true }: { onDashboard: boolean; onClose: () => void; focus?: boolean }) {
  const controls = useControls();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) root.current?.focus({ preventScroll: true });
  }, []);

  if (!onDashboard || !controls) {
    return (
      <div class="layout-panel" ref={root} tabIndex={-1}>
        <a class="navlink" href={hrefFor('')} onClick={onClose}>
          Ir ao dashboard para personalizar
        </a>
      </div>
    );
  }
  return (
    <div class="layout-panel" ref={root} tabIndex={-1}>
      <div class="dash-env" role="status">
        Editando: {controls.deviceName}
      </div>
      {controls.canWiden && (
        <span data-tip="Usar toda a largura da tela">
          <Switch label="Largura total" checked={controls.wide} onChange={controls.setWide} />
        </span>
      )}
      <ul class="layout-list" aria-label="Widgets do painel">
        {controls.rows.map((row) => (
          <li key={row.widget} class={row.id ? 'layout-row' : 'layout-row off'}>
            <label class="layout-show">
              <Checkbox state={row.id !== null} onChange={() => controls.toggle(row)} label={`Mostrar ${row.title}`} />
              <span class="clip">{row.title}</span>
            </label>
            {row.id && (
              <>
                <Select class="size-pick" ariaLabel={`Tamanho de ${row.title}`} value={row.size} placeholder={row.sizeLabel} options={row.sizes.map(([value, label]) => ({ value, label }))} onChange={(value) => controls.setSize(row, value)} />
                <button type="button" class="icon-btn sm" disabled={!row.canUp} onClick={() => controls.shift(row, -1)} aria-label={`Subir ${row.title}`} data-tip="Subir">
                  <ChevronUpIcon />
                </button>
                <button type="button" class="icon-btn sm" disabled={!row.canDown} onClick={() => controls.shift(row, 1)} aria-label={`Descer ${row.title}`} data-tip="Descer">
                  <ChevronDownIcon />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div class="layout-actions">
        {controls.spread && (
          <Button onClick={controls.spread} data-tip="Reparte os widgets pelas colunas da tela">
            Distribuir na largura
          </Button>
        )}
        <Button onClick={controls.restore} data-tip={`Volta o painel do ${controls.deviceName} ao padrão dele; o do outro ambiente não muda`}>
          Restaurar padrão do {controls.deviceName}
        </Button>
      </div>
    </div>
  );
}
