import { useState } from 'preact/hooks';
import { DateField } from '../DateField.tsx';
import { Button, Field } from '../ds.tsx';
import { api } from '../api.ts';
import type { ProceedKind } from '../api.ts';
import { parseBrl } from '../format.ts';
import { Info } from '../Info.tsx';
import { invalidateData } from '../invalidate.ts';
import { Select } from '../Select.tsx';

const KINDS: Array<[ProceedKind, string]> = [['dividend', 'Dividendo'], ['jcp', 'JCP'], ['fund', 'Rendimento de fundo'], ['coupon', 'Cupom'], ['other', 'Outro']];

/** The day `days` after (or before) a YYYY-MM-DD day. */
const shifted = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * A provento the owner knows is coming, typed by hand: it counts in the forecast until the real payout shows up in an account the app reads,
 * and then it goes away on its own. The ticker is how the real one is recognized, so it is picked from the assets in the portfolio or typed.
 */
export function ManualProceedForm({ held, today, onDone, entry }: { held: Array<{ code: string; name: string }>; today: string; onDone: () => void; entry?: { id: string; kind?: ProceedKind; code: string; amount: number; day: string } | undefined }) {
  const [kind, setKind] = useState<ProceedKind>(entry?.kind ?? 'dividend');
  const [code, setCode] = useState(entry?.code ?? '');
  const [amount, setAmount] = useState(entry ? (entry.amount / 100).toFixed(2).replace('.', ',') : '');
  const [day, setDay] = useState(entry?.day ?? shifted(today, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = parseBrl(amount);
  const ready = cents !== null && cents > 0 && code.trim().length >= 3 && (day === entry?.day || (day >= shifted(today, -45) && day <= shifted(today, 730)));
  const save = async () => {
    if (!ready || cents === null) return;
    setBusy(true);
    setError(null);
    try {
      const fields = { kind, code: code.trim(), amount: cents, day };
      await (entry ? api.updateManualProceed(entry.id, fields) : api.addManualProceed(fields));
      invalidateData();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="manual-form">
      <div class="manual-fields">
        <Field label="Tipo" group>
          <Select ariaLabel="Tipo do provento" value={kind} onChange={(next) => setKind(next as ProceedKind)} options={KINDS.map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Ativo" group>
          <Select ariaLabel="Código do ativo" placeholder="Ex.: XPTO11" creatable createNoun="o ativo" value={code} onChange={(next) => setCode(next.toUpperCase())} options={held.map((h) => ({ value: h.code, label: h.code, hint: h.name }))} />
        </Field>
        <Field label="Valor (R$)">
          <input aria-label="Valor do provento" inputMode="decimal" placeholder="0,00" value={amount} onInput={(e) => setAmount((e.currentTarget as HTMLInputElement).value)} />
        </Field>
        <Field label="Data estimada" group>
          <DateField label="Data estimada do pagamento" min={shifted(today, -45)} max={shifted(today, 730)} value={day} onChange={setDay} />
        </Field>
      </div>
      {error && <div class="error">{error}</div>}
      <div class="loan-actions">
        <Info tip="Conta nas previsões até o provento de verdade cair numa conta que o app lê (mesmo ativo e tipo, de 10 dias antes a 45 dias depois da data), e depois sai sozinho. O valor não precisa bater." />
        <span class="grow" />
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button variant="primary" disabled={!ready || busy} onClick={() => void save()}>{entry ? 'Salvar' : 'Lançar'}</Button>
      </div>
    </div>
  );
}
