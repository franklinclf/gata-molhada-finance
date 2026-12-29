import type { ComponentChildren, JSX } from 'preact';
import { Info } from './Info.tsx';

/**
 * The few building blocks every screen uses, so a button or a label looks the same everywhere.
 * Styles live in styles.css under "design system e cores"; colors come from the palette variables.
 *
 * Which control to use:
 * - Button variant="primary": the one main action of a form or card. Same look as the older `.primary` class.
 * - Button variant="secondary" (default): any other action. `size="sm"` matches the older `.small` class.
 * - Button variant="ghost" or "link": a quiet text action inside a row or a sentence. "link" is the older `.link` class.
 * - Button variant="danger": delete or discard.
 * - Chip: a toggle that filters or selects, like a period or "Selecionar", or a small outlined action ("+ Nova renda").
 * - Tabs: one choice among a few (tabs, segments or chips), all with the same selected look.
 * - `.icon` and `.icon-btn` stay for the top bar and icon-only actions (icons.tsx has IconButton).
 * Other shared pieces: Dialog and ConfirmHost (Dialog.tsx, ask with `askConfirm` from confirm.ts), `offerUndo` (undo.ts), DateField,
 * Select, Popover, Info, Checkbox, DateRangePicker.
 * The older classes (`.primary`, `.small`, `.link`, `.chip`, `.icon`) share the same radius, padding and hover as these in styles.css,
 * so a screen that still uses them looks the same; new code should use the components.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
export type ButtonSize = 'sm' | 'md';

const join = (...parts: Array<string | false | undefined>): string => parts.filter(Boolean).join(' ');

const buttonClass = (variant: ButtonVariant, size: ButtonSize, extra?: string) => (variant === 'link' ? join('link', extra) : join('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', extra));

type ButtonProps = Omit<JSX.IntrinsicElements['button'], 'size'> & { variant?: ButtonVariant; size?: ButtonSize };

/** `ref` and every other button attribute reach the `<button>`. */
export function Button({ variant = 'secondary', size = 'md', class: extra, type = 'button', ...rest }: ButtonProps & { type?: 'button' | 'submit' }) {
  return <button {...rest} type={type} class={buttonClass(variant, size, extra as string | undefined)} />;
}

/** A link that looks like a button, for things that open another page or tab. */
export function ButtonLink({ variant = 'secondary', size = 'md', class: extra, href, target, rel, title, onClick, children }: { variant?: ButtonVariant; size?: ButtonSize; class?: string; href: string; target?: string; rel?: string; title?: string; onClick?: (event: MouseEvent) => void; children: ComponentChildren }) {
  return (
    <a class={buttonClass(variant, size, extra)} href={href} target={target} rel={rel} title={title} onClick={onClick}>
      {children}
    </a>
  );
}

/**
 * A toggle that filters or selects, like "Selecionar" or a period. Without `on` it is a plain outlined action and is not announced
 * as pressed or not. `icon` goes before the text.
 */
export function Chip({ on, icon, class: extra, type = 'button', children, ...rest }: JSX.IntrinsicElements['button'] & { on?: boolean; icon?: ComponentChildren; type?: 'button' | 'submit' }) {
  return (
    <button {...rest} type={type} aria-pressed={on} class={join('chip', icon !== undefined && 'with-icon', on && 'on', extra as string | undefined)}>
      {icon}
      {children}
    </button>
  );
}

export interface TabItem<T> {
  id: T;
  label: ComponentChildren;
  disabled?: boolean | undefined;
  /** Tooltip (data-tip). */
  tip?: string | undefined;
  /** Name for a screen reader when the label is not text. */
  ariaLabel?: string | undefined;
}

/**
 * One choice among a few. `kind="tabs"` is a row of pills (`.tabs`), `"seg"` the tighter segmented control (`.seg`) and `"chips"`
 * outlined chips that wrap (`.chips`). `class` goes on the row. A choice that lives in the URL is written by `onChange`.
 */
export function Tabs<T extends string | number>({ items, value, onChange, label, kind = 'tabs', class: extra }: { items: ReadonlyArray<TabItem<T>>; value: T; onChange: (id: T) => void; /** Name of the group for a screen reader. */ label?: string; kind?: 'tabs' | 'seg' | 'chips'; class?: string }) {
  const item = kind === 'chips' ? 'chip' : 'tab';
  return (
    <div class={join(kind, extra)} role="group" aria-label={label}>
      {items.map((t) => (
        <button key={t.id} type="button" class={join(item, t.id === value && 'on')} aria-pressed={t.id === value} aria-label={t.ariaLabel} data-tip={t.tip} disabled={t.disabled} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** A one-word state. Extra classes (`flag`, `src-pluggy`) go in `class`; `tip` is the reason, on hover. */
export function Badge({ tone = 'muted', children, tip, class: extra }: { tone?: 'muted' | 'good' | 'warn' | 'bad' | 'info'; children: ComponentChildren; tip?: string | undefined; class?: string }) {
  return (
    <span class={join('badge', tone, extra)} data-tip={tip}>
      {children}
    </span>
  );
}

/**
 * A labeled control. It is a `<label>`, so a click on the text reaches the input. Set `group` when the content is not one input
 * (a Select, a segmented control, several fields): it is then a `<div>`. `info` is an "i" beside the label (and also makes a `<div>`,
 * or the click on the label would open the explanation); `hint` is a short line under the control; `error` goes under it in red.
 */
export function Field({ label, hint, info, error, group = false, class: extra, children }: { label: ComponentChildren; hint?: ComponentChildren; info?: string | undefined; error?: ComponentChildren; group?: boolean; class?: string; children: ComponentChildren }) {
  const Tag = group || info !== undefined ? 'div' : 'label';
  return (
    <Tag class={join('field', extra)}>
      <span class="muted">
        {label}
        {info !== undefined && <Info tip={info} label={typeof label === 'string' ? `Sobre ${label}` : undefined} />}
      </span>
      {children}
      {hint && <span class="hint">{hint}</span>}
      {error && <span class="error">{error}</span>}
    </Tag>
  );
}

type PanelProps = Omit<JSX.IntrinsicElements['section'], 'title' | 'class'> & {
  title?: ComponentChildren;
  /** Heading level of the title. */
  level?: 2 | 3;
  /** Class of the title, usually "card-title" or "clip". */
  titleClass?: string;
  /** What sits beside the title: an Info, buttons (wrap several in `<div class="actions">` or `<span class="icon-row">`). */
  actions?: ComponentChildren;
  /** Replaces the title when the head is not a heading, for example a rename form. */
  head?: ComponentChildren;
  class?: string;
};

/** A card of a page. `ref`, `onDragOver`, `onDrop` and every other attribute reach the `<section>`. */
export function Panel({ title, level = 2, titleClass, actions, head, children, class: extra, ...rest }: PanelProps) {
  const Heading = level === 3 ? 'h3' : 'h2';
  const heading = head ?? (title !== undefined && <Heading class={titleClass}>{title}</Heading>);
  return (
    <section {...rest} class={join('panel', extra)}>
      {(heading || actions) && (
        <div class="panel-head">
          {heading}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
