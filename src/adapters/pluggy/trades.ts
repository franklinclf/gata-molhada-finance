import { toCents } from '../../core/money.ts';
import { asRecord, optNumber, optString } from '../shape.ts';

/** One purchase or sale of a position, as the broker reports it. Fees and taxes are not part of it. */
export interface Trade {
  id: string;
  day: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  /** Cents: the price paid or received times the quantity. */
  amount: number;
}

/** A purchase or sale from the transactions of a position. Transfers, income and taxes are left out, and so is anything incomplete. */
export function normalizeTrade(raw: unknown): Trade | null {
  const r = asRecord(raw, 'pluggy.investment.transaction');
  const side = optString(r, 'type');
  if (side !== 'BUY' && side !== 'SELL') return null;
  const quantity = optNumber(r, 'quantity');
  const amount = optNumber(r, 'amount');
  const day = (optString(r, 'tradeDate') ?? optString(r, 'date'))?.slice(0, 10) ?? null;
  const id = optString(r, 'id');
  if (quantity === null || quantity <= 0 || amount === null || amount <= 0 || day === null || id === null) return null;
  return { id, day, side, quantity, amount: toCents(amount) };
}

/**
 * What the quantity still held cost, by the average price: a purchase adds its amount, a sale takes out the average price of what it
 * sold. Only trusted when the trades add up to the quantity the position has now; a history that starts late, or a transfer in, does not,
 * and then the cost is unknown (null).
 */
export function costFromTrades(trades: Trade[], heldQuantity: number | null): number | null {
  if (heldQuantity === null || heldQuantity <= 0 || trades.length === 0) return null;
  let quantity = 0;
  let cost = 0;
  for (const t of [...trades].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))) {
    if (t.side === 'BUY') {
      quantity += t.quantity;
      cost += t.amount;
    } else {
      if (quantity <= 0) return null;
      const sold = Math.min(t.quantity, quantity);
      cost -= (cost * sold) / quantity;
      quantity -= t.quantity;
    }
  }
  if (Math.abs(quantity - heldQuantity) > Math.max(1e-6, heldQuantity * 1e-6)) return null;
  const rounded = Math.round(cost);
  return rounded > 0 ? rounded : null;
}
