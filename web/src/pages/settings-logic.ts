/** Pure helpers of the Ajustes tabs: what the lists add up to, which decision list opens first, how the AI job's own words and dollars read. */

const USD = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 3 });

/** Dollars (a whole-number price or a fraction of a cent) in the pt-BR style, "US$ 0,115". */
export function usd(value: number): string {
  return USD.format(value);
}

/**
 * What a group of categories adds up to. A category's amount is spending minus income, so one signed sum of a group that mixes the two
 * says nothing: the spending (categories that spent more than they received) and the net income (the others) are kept apart.
 */
export function groupTotals(items: Array<{ amount: number }>): { spent: number; earned: number } {
  let spent = 0;
  let earned = 0;
  for (const c of items) {
    if (c.amount > 0) spent += c.amount;
    else earned -= c.amount;
  }
  return { spent, earned };
}

/** The first of `order` that has something in it, so a list opens on content and not on an empty tab. */
export function firstFilled<T extends string>(counts: Record<T, number>, order: readonly T[], fallback: T): T {
  return order.find((key) => counts[key] > 0) ?? fallback;
}

const STOPPED: Record<string, string> = { budget: 'orçamento do mês', error: 'erro do modelo' };

/** The text the AI job leaves as its last result, in Portuguese. A text it does not know is shown as it came. */
export function aiResultText(result: string | null): string | null {
  if (result === null) return null;
  if (result === 'nothing new to categorize') return 'nada novo para categorizar';
  if (result === 'no API key') return 'sem a chave da OpenRouter no servidor';
  if (result === 'off') return 'desligada';
  const m = /^asked (\d+), applied (\d+), suggested (\d+), dropped (\d+), cost US\$ ([\d.]+)(?:, stopped by (\w+))?$/.exec(result);
  if (!m) return result;
  const [, asked, applied, suggested, dropped, cost, stopped] = m;
  return `${asked} perguntadas, ${applied} aplicadas, ${suggested} sugeridas, ${dropped} descartadas, custo ${usd(Number(cost))}${stopped ? ` (parou: ${STOPPED[stopped] ?? stopped})` : ''}`;
}
