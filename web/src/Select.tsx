import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { CheckIcon, ChevronDownIcon, SparkIcon, XIcon } from './icons.tsx';
import { canCreate, enterChoice, filterOptions, step, toRows, type Option } from './select-model.ts';

export type { Option } from './select-model.ts';

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  placeholder?: string;
  ariaLabel?: string;
  /** Show a search box. By default it appears when there are more than 8 options. */
  searchable?: boolean;
  /** Lets the person type a name that is not in the list; `onChange` then gets that text. */
  creatable?: boolean;
  /** What a created option is, for its row: "Criar categoria “x”". */
  createNoun?: string;
  /** Adds an option with an empty value at the top, for example "Sem grupo". */
  emptyLabel?: string;
  disabled?: boolean;
  class?: string;
  /** A symbol before the value, for a control that works as a toolbar button; with it, `tip` names the button on hover and long press. */
  icon?: ComponentChildren;
  tip?: string;
  /** The value to mark with a check in the list when the button itself shows something else (a placeholder). */
  current?: string;
  /** For a control on a bar that drags: stop the event here so the press opens the list instead of starting a drag. */
  onPointerDown?: (event: PointerEvent) => void;
}

const PANEL_MAX = 340;

/**
 * A dropdown that replaces the browser's own: the same list on every system, with headings for groups, a search box,
 * keyboard use (arrows, Enter, Esc, type to search) and, when asked, a way to create a new option. On a phone it opens
 * as a sheet from the bottom. The compact look of a toolbar is `class="size-pick"`. Clicks in the list stay in the list, so
 * a menu that closes on an outside click stays open.
 */
export function Select({ value, onChange, options, placeholder = 'Escolher', ariaLabel, searchable, creatable = false, createNoun, emptyLabel, disabled = false, class: className, icon, tip, current: marked, onPointerDown }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  // The highlight shows only once the pointer or the keys have moved it, so the first row does not look chosen.
  const [moved, setMoved] = useState(false);
  const [place, setPlace] = useState<{ top?: number; bottom?: number; left: number; width: number }>({ left: 0, width: 240 });
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const all: Option[] = emptyLabel !== undefined ? [{ value: '', label: emptyLabel }, ...options] : [...options];
  const showSearch = searchable ?? (options.length > 8 || creatable);
  const shown = filterOptions(all, query);
  const make = creatable && canCreate(all, query);
  const rows = toRows(shown);
  const count = shown.length + (make ? 1 : 0);
  const current = all.find((o) => o.value === value);
  const mark = marked ?? value;
  const hasMark = all.some((o) => o.value === mark);

  const close = (refocus = true) => {
    setOpen(false);
    setQuery('');
    if (refocus) trigger.current?.focus();
  };
  const choose = (next: string) => {
    onChange(next);
    close();
  };
  const pick = (index: number) => {
    // Nothing looks chosen yet (no key pressed, no letter typed), so Enter has nothing to take.
    if (!moved && !hasMark && query === '' && (search.current?.value ?? '') === '') return;
    // A key can arrive before the list has redrawn for the last letter typed, so the text in the search box counts, not the old highlight.
    const choice = enterChoice(all, query, search.current?.value ?? query, index, creatable);
    if (choice !== null) choose(choice);
  };

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const measure = () => {
      if (!trigger.current) return;
      const box = trigger.current.getBoundingClientRect();
      const below = window.innerHeight - box.bottom;
      const width = Math.max(box.width, 240);
      const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
      setPlace(below < PANEL_MAX && box.top > below ? { bottom: window.innerHeight - box.top + 4, left, width } : { top: box.bottom + 4, left, width });
    };
    measure();
    setAt(Math.max(0, shown.findIndex((o) => o.value === mark)));
    setMoved(false);
    setTimeout(() => (showSearch ? search.current?.focus() : list.current?.focus()), 0);
    // A drawer that is still sliding in moves the field, so the place is measured again once the slide (0.22 s at most) is over.
    const settle = setTimeout(measure, 260);
    return () => clearTimeout(settle);
  }, [open]);
  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at, open, query]);
  useEffect(() => {
    if (!open) return;
    const onResize = () => close(false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') setMoved(true);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAt((a) => step(a, 1, count));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAt((a) => step(a, -1, count));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setAt(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setAt(Math.max(0, count - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(at);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') close(false);
    else if (!showSearch && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      // Without a search box, typing jumps to the next option that starts with that letter.
      const letter = e.key.toLowerCase();
      const from = shown.findIndex((o, i) => i > at && o.label.toLowerCase().startsWith(letter));
      const index = from >= 0 ? from : shown.findIndex((o) => o.label.toLowerCase().startsWith(letter));
      if (index >= 0) setAt(index);
    }
  };

  let optionIndex = -1;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        class={`select select-btn${className ? ` ${className}` : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        data-tip={tip}
        onPointerDown={onPointerDown}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {icon && <span class="select-icon" aria-hidden="true">{icon}</span>}
        {current?.auto && <span class="select-auto" role="img" aria-label="Escolhido pelo app" data-tip="Escolhido pelo app"><SparkIcon /></span>}
        <span class={current ? 'select-value clip' : 'select-value clip muted'}>{current ? (current.short ?? current.label) : value !== '' ? value : placeholder}</span>
        <span aria-hidden="true" class="select-chevron"><ChevronDownIcon /></span>
      </button>
      {open &&
        createPortal(
          <>
            <div class="select-backdrop" data-float onClick={(e) => (e.stopPropagation(), close())} />
            <div class="select-panel" data-float style={{ top: place.top, bottom: place.bottom, left: place.left, width: place.width }} onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}>
              <div class="select-sheet-head">
                <span class="clip">{ariaLabel ?? placeholder}</span>
                <button type="button" class="icon-btn sm" aria-label="Fechar" onClick={() => close()}>
                  <XIcon />
                </button>
              </div>
              {showSearch && (
                <input ref={search} class="select-search" aria-label="Buscar" placeholder={creatable ? 'Buscar ou criar…' : 'Buscar…'} value={query} onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} />
              )}
              <ul ref={list} class="select-list" role="listbox" tabIndex={-1} aria-label={ariaLabel}>
                {rows.map((row, i) => {
                  if (row.kind === 'group') {
                    return (
                      <li key={`g${i}`} class="select-group" role="presentation">
                        {row.label}
                      </li>
                    );
                  }
                  optionIndex++;
                  const index = optionIndex;
                  const selected = hasMark && row.option.value === mark;
                  return (
                    <li key={`o${row.option.group ?? ''}|${row.option.value}`} role="option" aria-selected={selected} data-active={index === at} class={`select-option${index === at && (moved || hasMark || query !== '') ? ' active' : ''}${row.option.group ? ' nested' : ''}`} onMouseEnter={() => (setMoved(true), setAt(index))} onClick={() => choose(row.option.value)}>
                      {hasMark && <span class="select-check" aria-hidden="true">{selected && <CheckIcon />}</span>}
                      <span class="grow clip">{row.option.label}</span>
                      {row.option.hint && <span class="muted">{row.option.hint}</span>}
                    </li>
                  );
                })}
                {make && (
                  <li role="option" aria-selected={false} data-active={at === shown.length} class={`select-option create${at === shown.length ? ' active' : ''}`} onMouseEnter={() => setAt(shown.length)} onClick={() => choose(query.trim())}>
                    <span class="select-check" aria-hidden="true">+</span>
                    <span class="grow clip">Criar {createNoun ? `${createNoun} ` : ''}“{query.trim()}”</span>
                  </li>
                )}
                {count === 0 && <li class="select-empty">Nada encontrado.</li>}
              </ul>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
