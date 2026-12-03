import type { AuvpApplyResult, TagPlanSummary } from './api.ts';
import { ago } from './format.ts';

const SKIP_TEXT: Record<keyof TagPlanSummary['skipped'], [string, string]> = {
  owner_tag: ['já tem tag sua', 'já têm tag sua'],
  already: ['já está com a tag certa', 'já estão com a tag certa'],
  no_category: ['sem categoria', 'sem categoria'],
  role: ['não é gasto (fatura, transferência, investimento ou empréstimo)', 'não são gasto (fatura, transferência, investimento ou empréstimo)'],
  excluded: ['ignorada no app', 'ignoradas no app'],
  not_in_app: ['não está no app', 'não estão no app'],
};

const LEFT_TEXT: Record<NonNullable<AuvpApplyResult['leftReason']>, string> = {
  rate_limit: 'o AUVP pediu para esperar',
  cap: 'limite de 200 pedidos por vez',
  failures: 'erros seguidos',
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What stays out of the plan and why, or null when nothing does. */
export function skippedLine(skipped: TagPlanSummary['skipped']): string | null {
  const parts = (Object.keys(SKIP_TEXT) as Array<keyof typeof SKIP_TEXT>).filter((k) => skipped[k] > 0).map((k) => `${skipped[k]} ${SKIP_TEXT[k][skipped[k] === 1 ? 0 : 1]}`);
  return parts.length > 0 ? `Ficam de fora: ${parts.join('; ')}.` : null;
}

/** One line for the plan: how many records get a tag, how many are changed, and which tags are new. */
export function planLine(plan: TagPlanSummary): string {
  const total = plan.tag + plan.retag;
  if (total === 0) return 'Nada a aplicar: as tags do AUVP já refletem as categorias do app.';
  const made = plan.toCreate.length > 0 ? ` ${count(plan.toCreate.length, 'tag nova será criada', 'tags novas serão criadas')} (${plan.toCreate.join(', ')}).` : '';
  return `${count(total, 'transação recebe', 'transações recebem')} uma tag: ${plan.tag} sem tag e ${count(plan.retag, 'troca', 'trocas')} de uma tag que o app mesmo pôs.${made}`;
}

/** The last run in one line, with what was done, what failed and what waits for the next run. */
export function resultLine(result: AuvpApplyResult, now: Date): string {
  const when = `Última vez (${result.trigger === 'auto' ? 'automática' : 'manual'}), ${ago(result.at, now)}`;
  if (result.error) return `${when}: ${result.error}.`;
  const parts = [count(result.tagged, 'transação marcada', 'transações marcadas')];
  if (result.retagged > 0) parts.push(count(result.retagged, 'troca', 'trocas'));
  if (result.created.length > 0) parts.push(count(result.created.length, 'tag criada', 'tags criadas'));
  if (result.failedCount > 0) parts.push(`${result.failedCount} com erro`);
  if (result.left > 0) parts.push(`${result.left} ficam para a próxima vez${result.leftReason ? ` (${LEFT_TEXT[result.leftReason]})` : ''}`);
  return `${when}: ${parts.join(', ')}.`;
}
