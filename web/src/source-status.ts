import type { SourceState } from './api.ts';
import { ago } from './format.ts';

export interface ConnectionState {
  tone: 'muted' | 'good' | 'warn' | 'bad';
  label: string;
  /** The reason, when something did not work. */
  message: string | null;
}

/** True while something is being read or imported, so the page asks again every few seconds. */
export function busy(states: SourceState[]): boolean {
  return states.some((s) => s.running || s.refresh?.phase === 'importing' || s.refresh?.phase === 'reading' || s.items.some((i) => i.state === 'loading'));
}

/**
 * How one connection is doing: still loading, failed and why, or when it last worked. `institution` is the name of the
 * connection, which is how a read names the accounts it could not get. Null when there is nothing to say yet.
 */
export function connectionState(state: SourceState | undefined, itemId: string, institution: string, now: Date): ConnectionState | null {
  if (!state) return null;
  const item = state.items.find((i) => i.itemId === itemId);
  if (item?.state === 'loading') return { tone: 'muted', label: 'Sincronizando…', message: item.message };
  if (state.running) return { tone: 'muted', label: 'Sincronizando…', message: null };
  if (state.error) return { tone: 'bad', label: state.finishedAt ? `Falhou ${ago(state.finishedAt, now)}` : 'Falhou', message: state.error };
  if (item?.state === 'failed') return { tone: 'bad', label: 'Falhou', message: item.message };
  const accounts = state.failedAccounts.filter((a) => a.startsWith(`${institution} / `)).map((a) => a.slice(institution.length + 3));
  if (accounts.length > 0) return { tone: 'bad', label: 'Falhou', message: `não foi possível ler ${accounts.join(', ')}` };
  const when = state.finishedAt ? ` ${ago(state.finishedAt, now)}` : '';
  if (item?.state === 'partial') return { tone: 'warn', label: `Sincronizado em parte${when}`, message: item.message };
  return state.finishedAt ? { tone: 'good', label: `Sincronizado${when}`, message: null } : null;
}

/** One line about the refresh asked at AUVP, or null when none was asked. */
export function refreshLine(state: SourceState | undefined, now: Date): string | null {
  const refresh = state?.refresh;
  if (!refresh) return null;
  if (refresh.phase === 'importing') return `Pedido aceito ${ago(refresh.requestedAt, now)}. O AUVP está importando: ${refresh.ready} de ${refresh.total} conexões prontas.`;
  if (refresh.phase === 'reading') return 'O AUVP terminou de importar. O app está lendo os dados.';
  if (refresh.phase === 'timeout') return `Falhou: depois de 10 minutos o AUVP tinha ${refresh.ready} de ${refresh.total} conexões prontas. O app lê os dados quando a importação terminar.`;
  return `Pronto: o AUVP importou e o app leu os dados ${ago(refresh.finishedAt ?? refresh.requestedAt, now)}. Se um número não mudou, o banco não tinha nada novo.`;
}
