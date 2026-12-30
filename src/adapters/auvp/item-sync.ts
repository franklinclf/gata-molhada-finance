import type { ItemSync } from '../../core/item-sync.ts';

/** An import that says it is running for longer than this is stuck: a real one takes under a minute. */
const STUCK_MS = 15 * 60_000;
const DONE_STAGES = new Set(['DONE', 'PARTIAL', 'FAILED', 'ERROR']);
const PRODUCT_NAMES: Record<string, string> = { accounts: 'contas', creditCards: 'cartões', transactions: 'lançamentos', investments: 'investimentos', loans: 'empréstimos' };
const STATUS_TEXT: Record<string, string> = {
  LOGIN_ERROR: 'o banco recusou o acesso: reconecte este banco no AUVP',
  WAITING_USER_INPUT: 'o banco pede uma confirmação: resolva no AUVP',
  WAITING_USER_ACTION: 'o banco pede uma autorização no app dele',
};

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const instant = (value: unknown): string | null => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);

/** The products Open Finance stopped answering for this month, from `status_detail`. A product the owner gave no permission for is not listed. */
function limited(detail: unknown): string[] {
  if (typeof detail !== 'object' || detail === null) return [];
  return Object.entries(detail as Record<string, unknown>).flatMap(([product, value]) => {
    const warnings = (value as { warnings?: unknown } | null)?.warnings;
    const hit = Array.isArray(warnings) && warnings.some((w) => /rate limit/i.test(String((w as { message?: unknown } | null)?.message ?? '')));
    return hit ? [PRODUCT_NAMES[product] ?? product] : [];
  });
}

/** One entry of `GET /items` as the state of its import. Null for an entry with no item id. */
export function itemSyncOf(raw: Record<string, unknown>, now: Date): ItemSync | null {
  const itemId = text(raw.item_id);
  if (itemId === null) return null;
  const startedAt = instant(raw.sync_started_at);
  const finishedAt = instant(raw.sync_finished_at);
  const out = (state: ItemSync['state'], message: string | null): ItemSync => ({ itemId, state, message, startedAt, finishedAt });
  const stage = text(raw.sync_stage);
  const status = text(raw.pluggy_status);
  if (status !== null && STATUS_TEXT[status]) return out('failed', STATUS_TEXT[status]!);
  if (stage === 'FAILED' || stage === 'ERROR') return out('failed', `a importação no AUVP falhou${text(raw.sync_failure_reason) ? ` (${text(raw.sync_failure_reason)})` : ''}`);
  if (stage !== null && !DONE_STAGES.has(stage)) {
    if (startedAt !== null && now.getTime() - Date.parse(startedAt) > STUCK_MS) return out('failed', 'a importação no AUVP está parada há mais de 15 minutos');
    return out('loading', 'o AUVP está importando');
  }
  const code = text(raw.error_code);
  if (code !== null) return out('failed', `o banco devolveu um erro (${code})`);
  const products = limited(raw.status_detail);
  if (products.length > 0) return out('partial', `o limite mensal do Open Finance acabou para ${products.join(', ')}, então ${products.length === 1 ? 'esse dado ficou' : 'esses dados ficaram'} como estava`);
  if (stage === 'PARTIAL') return out('partial', 'o AUVP importou só uma parte');
  return out('ok', null);
}
