import { useEffect, useRef, useState } from 'preact/hooks';
import { addDays, addMonths, allowedDay, clampDayTo, dayLimits, monthCells } from './date-field.ts';
import { localDay, monthName } from './format.ts';
import { CalendarIcon } from './icons.tsx';
import { MonthGrid } from './MonthGrid.tsx';
import { formatDay } from './month-range.ts';
import { Popover } from './Popover.tsx';

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const spoken = (day: string) => `${Number(day.slice(8, 10))} de ${MONTHS[Number(day.slice(5, 7)) - 1]} de ${day.slice(0, 4)}`;

interface PanelProps {
  value: string;
  limits: { min: string; max: string | undefined };
  onPick: (day: string) => void;
  onClear: (() => void) | undefined;
}

/** The open calendar: one month of days, or the twelve months of a year to jump far. Arrows walk the days, PageUp/PageDown the months. */
function DayPanel({ value, limits, onPick, onClear }: PanelProps) {
  const today = localDay(new Date().toISOString());
  // The day the keyboard is on; the month shown is its month.
  const [at, setAt] = useState(() => clampDayTo(value || today, limits));
  const [jump, setJump] = useState<number | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(true);
  const month = at.slice(0, 7);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    // After the panel is placed: a hidden element does not take focus.
    const timer = setTimeout(() => grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(timer);
  }, [at, jump]);

  const go = (day: string, focus: boolean) => {
    moveFocus.current = focus;
    setAt(clampDayTo(day, limits));
  };

  if (jump !== null) {
    return (
      <div class="date-panel">
        <MonthGrid
          year={jump}
          onNavigate={setJump}
          maxYear={limits.max ? Number(limits.max.slice(0, 4)) : Math.max(Number(today.slice(0, 4)), Number(at.slice(0, 4))) + 10}
          cell={(key) => ({ state: key === month ? 'full' : 'none', disabled: key < limits.min.slice(0, 7) || (limits.max !== undefined && key > limits.max.slice(0, 7)) })}
          onPick={(key) => {
            setJump(null);
            go(`${key}-01`, true);
          }}
        />
      </div>
    );
  }

  return (
    <div class="date-panel">
      <div class="mgrid-head">
        <button type="button" class="chip" aria-label="Mês anterior" disabled={month <= limits.min.slice(0, 7)} onClick={() => go(addMonths(at, -1), false)}>
          ‹
        </button>
        <button type="button" class="chip" data-tip="Escolher outro mês ou ano" onClick={() => setJump(Number(at.slice(0, 4)))}>
          {monthName(month)}
        </button>
        <button type="button" class="chip" aria-label="Próximo mês" disabled={limits.max !== undefined && month >= limits.max.slice(0, 7)} onClick={() => go(addMonths(at, 1), false)}>
          ›
        </button>
      </div>
      <div
        ref={grid}
        class="day-grid date-days"
        role="group"
        aria-label={`Dias de ${monthName(month)}`}
        onKeyDown={(e) => {
          const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[e.key];
          if (step !== undefined) go(addDays(at, step), true);
          else if (e.key === 'PageDown') go(addMonths(at, 1), true);
          else if (e.key === 'PageUp') go(addMonths(at, -1), true);
          else return;
          e.preventDefault();
        }}
      >
        {WEEKDAYS.map((w) => (
          <span key={w} class="weekday" aria-hidden="true">
            {w}
          </span>
        ))}
        {monthCells(month).map((day, i) =>
          day === null ? (
            <span key={`b${i}`} />
          ) : (
            <button key={day} type="button" class={`dcell${day === value ? ' on' : ''}${day === today ? ' today' : ''}`} tabIndex={day === at ? 0 : -1} aria-pressed={day === value} aria-current={day === today ? 'date' : undefined} aria-label={spoken(day)} disabled={!allowedDay(day, limits)} onClick={() => onPick(day)}>
              {Number(day.slice(8, 10))}
            </button>
          ),
        )}
      </div>
      {onClear && (
        <button type="button" class="link date-clear" onClick={onClear}>
          Limpar
        </button>
      )}
    </div>
  );
}

interface Props {
  /** YYYY-MM-DD, or '' for no date yet. */
  value: string;
  onChange: (day: string) => void;
  /** Name of the field for a screen reader and for the calendar: "Data limite". */
  label: string;
  /** Limits (YYYY-MM-DD). `min` is never before 2026-01-01. */
  min?: string | undefined;
  max?: string | undefined;
  placeholder?: string;
  /** Adds "Limpar" to the calendar, for an optional date; `onChange` then gets ''. */
  clearable?: boolean;
  disabled?: boolean;
  class?: string;
}

/** The date field of the app, in place of `<input type="date">`: the button shows dd/mm/aaaa and opens a calendar (a sheet on a phone). */
export function DateField({ value, onChange, label, min, max, placeholder = 'Escolher data', clearable = false, disabled = false, class: cls }: Props) {
  const limits = dayLimits(min, max);
  return (
    <Popover
      portal
      disabled={disabled}
      label={`${label}: ${value ? formatDay(value) : 'sem data'}`}
      panelLabel={label}
      class={`date-field${cls ? ` ${cls}` : ''}`}
      trigger={
        <>
          <span class={value ? 'clip' : 'clip muted'}>{value ? formatDay(value) : placeholder}</span>
          <CalendarIcon />
        </>
      }
    >
      {(close) => (
        <DayPanel
          value={value}
          limits={limits}
          onPick={(day) => {
            onChange(day);
            close();
          }}
          onClear={
            clearable && value
              ? () => {
                  onChange('');
                  close();
                }
              : undefined
          }
        />
      )}
    </Popover>
  );
}
