import { useState } from 'preact/hooks';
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
export function ManualProceedForm({ held, today, onDone }: { held: Array<{ code: string; name: string }>; today: string; onDone: () => void }) {
  const [kind, setKind] = useState<ProceedKind>('dividend');
  const [code, setCode] = useState('');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(shifted(today, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = parseBrl(amount);
  const ready = cents !== null && cents > 0 && code.trim().length >= 3 && day >= shifted(today, -45) && day <= shifted(today, 730);
  const save = async () => {
    if (!ready || cents === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.addManualProceed({ kind, code: code.trim(), amount: cents, day });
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
        <label class="field">
          <span class="muted fine">Tipo</span>
          <Select ariaLabel="Tipo do provento" value={kind} onChange={(next) => setKind(next as ProceedKind)} options={KINDS.map(([value, label]) => ({ value, label }))} />
        </label>
        <label class="field">
          <span class="muted fine">Ativo</span>
          <input aria-label="Código do ativo" list="proceed-codes" placeholder="Ex.: XPTO11" value={code} onInput={(e) => setCode((e.currentTarget as HTMLInputElement).value.toUpperCase())} />
          <datalist id="proceed-codes">
            {held.map((h) => <option key={h.code} value={h.code}>{h.name}</option>)}
          </datalist>
        </label>
        <label class="field">
          <span class="muted fine">Valor (R$)</span>
          <input aria-label="Valor do provento" inputMode="decimal" placeholder="0,00" value={amount} onInput={(e) => setAmount((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">
          <span class="muted fine">Data estimada</span>
          <input aria-label="Data estimada do pagamento" type="date" min={shifted(today, -45)} value={day} onInput={(e) => setDay((e.currentTarget as HTMLInputElement).value)} />
        </label>
      </div>
      {error && <div class="error">{error}</div>}
      <div class="loan-actions">
        <Info tip="Conta nas previsões até o provento de verdade cair numa conta que o app lê (mesmo ativo e tipo, de 10 dias antes a 45 dias depois da data), e depois sai sozinho. O valor não precisa bater." />
        <span class="grow" />
        <button class="link" onClick={onDone}>Cancelar</button>
        <button class="primary" disabled={!ready || busy} onClick={() => void save()}>Lançar</button>
      </div>
    </div>
  );
}
