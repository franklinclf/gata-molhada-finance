import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { PositionRow } from '../api.ts';
import { DateField } from '../DateField.tsx';
import { Button, Field } from '../ds.tsx';
import { parseBrl } from '../format.ts';
import { Info } from '../Info.tsx';
import { invalidateData } from '../invalidate.ts';

/** A sale typed by hand: it takes from the position until a source shows the reduction. Starts as a sale of everything. */
export function ManualSaleForm({ position, today, onDone }: { position: PositionRow; today: string; onDone: () => void }) {
  const [quantity, setQuantity] = useState(position.quantity === null ? '' : String(position.quantity).replace('.', ','));
  const [amount, setAmount] = useState((position.value / 100).toFixed(2).replace('.', ','));
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = parseBrl(amount);
  const qty = quantity.trim() === '' ? null : Number(quantity.replace(/\./g, '').replace(',', '.'));
  const tooMany = qty !== null && position.quantity !== null && qty > position.quantity + 1e-6;
  const ready = cents !== null && cents > 0 && (qty === null || (qty > 0 && !tooMany)) && day <= today;
  // Selling part of it: the money follows the quantity at today's price until the owner types another.
  const onQuantity = (text: string) => {
    setQuantity(text);
    const next = Number(text.replace(/\./g, '').replace(',', '.'));
    if (position.quantity && next > 0 && next <= position.quantity) setAmount(((position.value * next) / position.quantity / 100).toFixed(2).replace('.', ','));
  };
  const save = async () => {
    if (!ready || cents === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.addManualSale({ positionId: position.id, quantity: qty, amount: cents, day });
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
        {position.quantity !== null && (
          <Field label="Quantidade vendida">
            <input aria-label="Quantidade vendida" inputMode="decimal" value={quantity} onInput={(e) => onQuantity((e.currentTarget as HTMLInputElement).value)} />
          </Field>
        )}
        <Field label="Valor recebido (R$)">
          <input aria-label="Valor recebido" inputMode="decimal" value={amount} onInput={(e) => setAmount((e.currentTarget as HTMLInputElement).value)} />
        </Field>
        <Field group label="Data da venda">
          <DateField value={day} onChange={setDay} label="Data da venda" max={today} />
        </Field>
      </div>
      {tooMany && <div class="error">Quantidade maior que a da posição.</div>}
      {error && <div class="error">{error}</div>}
      <div class="loan-actions">
        <Info tip="Sai da carteira agora, para você já rebalancear, e o lançamento some quando a fonte mostrar a venda. O dinheiro recebido não entra na carteira: informe-o como aporte no rebalanceamento." />
        <span class="grow" />
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button variant="primary" disabled={!ready || busy} onClick={() => void save()}>Lançar venda</Button>
      </div>
    </div>
  );
}
