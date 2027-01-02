import { useEffect, useRef, useState } from 'preact/hooks';
import { IconButton, ResetIcon } from './icons.tsx';
import type { useNavOrder } from './nav.ts';
import { hrefFor, type Route } from './router.ts';
import { offerUndo } from './undo.ts';

/** The pages inside each section, as the address writes them. The first one is the section itself. */
export const SUBSECTIONS: Record<string, Array<{ label: string; params: Record<string, string> }>> = {
  spending: [{ label: 'Grupos', params: {} }, { label: 'Categorias', params: { by: 'category' } }, { label: 'Estabelecimentos', params: { by: 'merchant' } }, { label: 'Tendência', params: { by: 'trend' } }],
  cards: [{ label: 'Faturas', params: {} }, { label: 'Conferir', params: { tab: 'check' } }, { label: 'Futuras e parcelas', params: { tab: 'forecast' } }],
  accounts: [{ label: 'Saldos', params: {} }, { label: 'Fluxo de caixa', params: { view: 'cashflow' } }, { label: 'Patrimônio', params: { view: 'networth' } }],
  taxes: [{ label: 'Resumo', params: {} }, { label: 'Documentos', params: { tab: 'documentos' } }, { label: 'Declaração', params: { tab: 'declaracao' } }, { label: 'Imposto do mês', params: { tab: 'mensal' } }, { label: 'Regras', params: { tab: 'regras' } }],
  settings: [['', 'Contas e cartões'], ['categories', 'Categorias'], ['rules', 'Regras'], ['ai', 'IA'], ['data', 'Dados'], ['appearance', 'Aparência'], ['security', 'Segurança']].map(([tab, label]) => ({ label: label!, params: tab ? { tab } : ({} as Record<string, string>) })),
};

/** Whether the address is on this subsection: each parameter it names matches, and one with none means no other was chosen. */
function isOn(route: Route, section: string, params: Record<string, string>): boolean {
  const keys = new Set((SUBSECTIONS[section] ?? []).flatMap((s) => Object.keys(s.params)));
  return [...keys].every((k) => (route.params.get(k) ?? '') === (params[k] ?? ''));
}

/** The sections down the left side of a wide screen; the open one, and the ones the mouse rests on, show their pages under them. */
export function SideNav({ nav, section, route }: { nav: ReturnType<typeof useNavOrder>; section: string; route: Route }) {
  // Hovered sections stay open until the mouse leaves the menu: folding one would move the rows under the cursor and open another.
  const [hovered, setHovered] = useState<ReadonlySet<string>>(new Set());
  const intent = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(intent.current), []);
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  // Where the drop line goes: below the target when dragging down, above it when dragging up.
  const after = (id: string) => dragging !== null && nav.ids.indexOf(dragging) < nav.ids.indexOf(id);
  const stopDrag = () => {
    setDragging(null);
    setTarget(null);
  };
  return (
    <nav
      class="sidenav"
      aria-label="Seções"
      onMouseLeave={() => {
        clearTimeout(intent.current);
        setHovered(new Set());
      }}
    >
      {nav.items.map(([id, label]) => {
        const on = section === id;
        const open = on || hovered.has(id);
        const subs = SUBSECTIONS[id];
        return (
          <div
            key={id}
            class={target === id && dragging !== id ? (after(id) ? 'sidenav-item drop-after' : 'sidenav-item drop-before') : 'sidenav-item'}
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              setTarget(id);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging !== null) nav.move(dragging, id);
              stopDrag();
            }}
            // A short wait, so crossing the menu does not open everything on the way.
            onMouseEnter={() => {
              clearTimeout(intent.current);
              if (subs) intent.current = setTimeout(() => setHovered((now) => new Set(now).add(id)), 120);
            }}
          >
            <a
              class={`sidenav-link${on ? ' on' : ''}${dragging === id ? ' dragging' : ''}`}
              href={hrefFor(id)}
              aria-expanded={subs ? open : undefined}
              draggable
              onDragStart={() => {
                clearTimeout(intent.current);
                setDragging(id);
              }}
              onDragEnd={stopDrag}
            >
              {label}
              {subs && <span aria-hidden="true">{open ? '▾' : '▸'}</span>}
            </a>
            {open && subs && (
              <div class="sidenav-fold">
                <div>
                  <div class="sidenav-subs">
                    {subs.map((s) => (
                      <a key={s.label} class={on && isOn(route, id, s.params) ? 'sidenav-sub on' : 'sidenav-sub'} href={hrefFor(id, s.params)}>{s.label}</a>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {nav.custom && (
        <div class="sidenav-reset">
          <IconButton
            label="Ordem original"
            onClick={() => {
              const before = nav.ids;
              nav.reset();
              offerUndo({ message: 'O menu voltou à ordem original.', undo: () => nav.set(before) });
            }}
          >
            <ResetIcon />
          </IconButton>
        </div>
      )}
    </nav>
  );
}
