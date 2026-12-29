import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { FixedTerms, PositionRow } from '../api.ts';
import { Button, Field } from '../ds.tsx';
import { parseBrl } from '../format.ts';
import { invalidateData } from '../invalidate.ts';
import { Select } from '../Select.tsx';

const KINDS = [['finalValue', 'Valor no vencimento (R$)'], ['pre', 'Prefixado (% ao ano)'], ['ipca', 'IPCA + (% ao ano)'], ['cdi', '% do CDI'], ['selic', 'Selic + (% ao ano)']] as const;
const decimal = (v: number): string => String(v).replace('.', ',');

/** The contracted rate of a title, or the value the owner already knows it will pay, so the maturity can be estimated. */
export function TermsForm({ position, onDone }: { position: PositionRow; onDone: () => void }) {
  const saved = position.terms ?? null;
  const [kind, setKind] = useState<string>(saved === null ? 'finalValue' : 'finalValue' in saved ? 'finalValue' : saved.kind);
  const [text, setText] = useState(saved === null ? '' : 'finalValue' in saved ? decimal(saved.finalValue / 100) : decimal(saved.rate));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = parseBrl(text);
  const rate = Number(text.trim().replace(',', '.'));
  const terms: FixedTerms | null = kind === 'finalValue' ? (cents !== null && cents > 0 ? { finalValue: cents } : null) : text.trim() !== '' && Number.isFinite(rate) && rate >= 0 && rate <= 400 ? { kind: kind as 'pre', rate } : null;
  const save = async (next: FixedTerms | null) => {
    setBusy(true);
    setError(null);
    try {
      await api.setInvestmentTerms(position.id, next);
      invalidateData();
      onDone();
    } catch {
      setError('Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="manual-form terms-form">
      <div class="manual-fields">
        <Field group label="O que você sabe">
          <Select ariaLabel="O que você sabe do título" value={kind} onChange={(next) => { setKind(next); setText(''); }} options={KINDS.map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label={kind === 'finalValue' ? 'Valor' : 'Taxa'}>
          <input aria-label={kind === 'finalValue' ? 'Valor no vencimento' : 'Taxa contratada'} inputMode="decimal" placeholder={kind === 'finalValue' ? '0,00' : kind === 'cdi' ? '110' : '6,5'} value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
        </Field>
      </div>
      {error && <div class="error">{error}</div>}
      <div class="loan-actions">
        {saved !== null && <Button variant="link" disabled={busy} onClick={() => void save(null)}>Remover</Button>}
        <span class="grow" />
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button variant="primary" disabled={terms === null || busy} onClick={() => void save(terms)}>Salvar</Button>
      </div>
    </div>
  );
}
