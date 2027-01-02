import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { TradeAsset } from '../../../src/api/tax-trades.ts';
import { dayMonth } from '../format.ts';

/** What the tabs of Impostos share. */
export const ASSET_LABEL: Record<TradeAsset, string> = { stock: 'Ação', fii: 'FII', etf: 'ETF', bdr: 'BDR', crypto: 'Cripto' };
export const DEDUCTION_LABEL = { saude: 'Saúde', educacao: 'Educação', previdencia: 'PGBL' };
export const KIND_LABEL = { adiantamento: 'adiantamento', mensal: 'mensal', decimo: '13º', outro: 'outro' };

export const fullDay = (day: string) => `${dayMonth(day)}/${day.slice(0, 4)}`;
export const valueOf = (e: Event) => (e.currentTarget as HTMLInputElement).value;

/** Runs a change and keeps its error, so a failed save is never silent. */
export function useSave() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      setError(null);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível salvar.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run, setError };
}

export const ErrorLine = ({ text }: { text: string | null }) => (text ? <div class="error">{text}</div> : null);
export const Empty = ({ children }: { children: ComponentChildren }) => <div class="muted">{children}</div>;

/** The forms show what is typed, so they stay closed while the values are hidden. */
export const HiddenForm = () => <Empty>Mostre os valores para editar.</Empty>;
