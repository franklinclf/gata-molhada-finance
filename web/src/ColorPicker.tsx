import { useEffect, useRef, useState } from 'preact/hooks';

const PRESETS = ['#c6f432', '#4ade80', '#2dd4bf', '#38bdf8', '#818cf8', '#a78bfa', '#f472b6', '#f87171', '#fb923c', '#fbbf24', '#e5e7eb', '#9ca3af'];
const HEX = /^#[0-9a-f]{6}$/i;

/** A round swatch that opens a small panel with suggested colors and a field for any hex value. Replaces the browser's own color input. */
export function ColorPicker({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const commit = (next: string) => {
    const hex = next.startsWith('#') ? next : `#${next}`;
    if (HEX.test(hex)) onChange(hex.toLowerCase());
  };
  return (
    <span class="cpick" ref={box}>
      <button type="button" class="cpick-swatch" aria-label={label} aria-expanded={open} data-tip={label} style={{ background: value }} onClick={() => setOpen(!open)} />
      {open && (
        <span class="cpick-pop" role="dialog" aria-label={label}>
          <span class="cpick-grid">
            {PRESETS.map((c) => (
              <button key={c} type="button" class={c.toLowerCase() === value.toLowerCase() ? 'cpick-dot on' : 'cpick-dot'} aria-label={c} style={{ background: c }} onClick={() => onChange(c)} />
            ))}
          </span>
          <input
            class="cpick-hex"
            aria-label="Valor em hexadecimal"
            value={text}
            maxLength={7}
            spellcheck={false}
            onInput={(e) => {
              const next = (e.currentTarget as HTMLInputElement).value;
              setText(next);
              commit(next);
            }}
          />
        </span>
      )}
    </span>
  );
}
