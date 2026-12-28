import type { ComponentChildren } from 'preact';
import type { Orientation } from './api.ts';
import { ArrowUpIcon, PauseIcon } from './icons.tsx';

const ORIENTATION: Record<Orientation, { label: string; tone: Tone; icon: () => ComponentChildren }> = {
  continue: { label: 'Consultor: continuar aportando', tone: 'good', icon: ArrowUpIcon },
  stop: { label: 'Consultor: parar de aportar', tone: 'warn', icon: PauseIcon },
};

export type Tone = 'good' | 'warn' | 'info' | 'bad';

/** A round mark with a symbol for a state, so a column of states reads at a glance; the words are the tooltip and the label for screen readers. */
export function Mark({ tone, label, children }: { tone: Tone; label: string; children: ComponentChildren }) {
  return (
    <span class={`mark ${tone}`} role="img" aria-label={label} data-tip={label}>
      {children}
    </span>
  );
}

export function OrientationMark({ orientation }: { orientation: Orientation | null }) {
  if (orientation === null) return <span class="mark-gap" aria-hidden="true" />;
  const { label, tone, icon: Icon } = ORIENTATION[orientation];
  return (
    <Mark tone={tone} label={label}>
      <Icon />
    </Mark>
  );
}
