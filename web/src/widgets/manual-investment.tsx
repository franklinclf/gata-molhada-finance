import { useState } from 'preact/hooks';
import { api, MANUAL_KINDS } from '../api.ts';
import { parseBrl } from '../format.ts';
import { Info } from '../Info.tsx';
import { invalidateData } from '../invalidate.ts';
import { Select } from '../Select.tsx';

const RATES = [['', 'Indexador'], ['SELIC', 'Selic'], ['CDI', 'CDI'], ['IPCA', 'IPCA+'], ['PRE', 'Prefixado']] as const;

/**
 * A contribution typed by hand: it counts in the portfolio until a source shows the real position. Stocks, real estate funds, ETFs and
 * BDRs need the ticker and the quantity, which is how the real one is recognized.
 */
export function ManualInvestmentForm({ institutions, today, onDone }: { institutions: string[]; today: string; onDone: () => void }) {
  const [kind, setKind] = useState('STOCK');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(today);
  const [institution, setInstitution] = useState('');
  const [rate, setRate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const coded = MANUAL_KINDS[kind]?.coded ?? false;
  const cents = parseBrl(amount);
  const qty = quantity.trim() === '' ? null : Number(quantity.replace(/\./g, '').replace(',', '.'));
  const ready = cents !== null && cents > 0 && (coded ? code.trim().length >= 3 && qty !== null && qty > 0 : name.trim().length > 0) && day <= today;
  const save = async () => {
    if (!ready || cents === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.addManualInvestment({ kind, code: coded ? code.trim() : undefined, name: name.trim() || undefined, quantity: qty, amount: cents, day, institution: institution || null, rateType: coded ? null : rate || null });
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
          <Select ariaLabel="Tipo do aporte" value={kind} onChange={setKind} options={Object.entries(MANUAL_KINDS).map(([value, k]) => ({ value, label: k.label }))} />
        </label>
        {coded ? (
          <label class="field">
            <span class="muted fine">Código</span>
            <input aria-label="Código do ativo" placeholder="Ex.: ABCD3" value={code} onInput={(e) => setCode((e.currentTarget as HTMLInputElement).value.toUpperCase())} />
          </label>
        ) : (
          <label class="field">
            <span class="muted fine">Nome</span>
            <input aria-label="Nome do título" placeholder="Ex.: Tesouro IPCA+ 2035" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </label>
        )}
        <label class="field">
          <span class="muted fine">{coded ? 'Quantidade' : 'Quantidade (opcional)'}</span>
          <input aria-label="Quantidade" inputMode="decimal" placeholder={coded ? 'Ex.: 10' : '—'} value={quantity} onInput={(e) => setQuantity((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">
          <span class="muted fine">Valor total (R$)</span>
          <input aria-label="Valor total" inputMode="decimal" placeholder="0,00" value={amount} onInput={(e) => setAmount((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">
          <span class="muted fine">Data da compra</span>
          <input aria-label="Data da compra" type="date" max={today} value={day} onInput={(e) => setDay((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">
          <span class="muted fine">Instituição</span>
          <Select ariaLabel="Instituição" value={institution} onChange={setInstitution} options={[{ value: '', label: 'Qualquer uma' }, ...institutions.map((i) => ({ value: i, label: i }))]} />
        </label>
        {!coded && (
          <label class="field">
            <span class="muted fine">Indexador</span>
            <Select ariaLabel="Indexador" value={rate} onChange={setRate} options={RATES.map(([value, label]) => ({ value, label: value === '' ? 'Não sei' : label }))} />
          </label>
        )}
      </div>
      {error && <div class="error">{error}</div>}
      <div class="loan-actions">
        <Info tip="Conta na carteira até a fonte mostrar a posição de verdade, depois sai sozinho." />
        <span class="grow" />
        <button class="link" onClick={onDone}>Cancelar</button>
        <button class="primary" disabled={!ready || busy} onClick={() => void save()}>Lançar</button>
      </div>
    </div>
  );
}
