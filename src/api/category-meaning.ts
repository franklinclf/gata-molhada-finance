import type { Store } from '../store/store.ts';
import type { Role } from './roles.ts';

/**
 * A category is known by its name, and some names carry behavior (a role such as card payment, "Aluguel" as rent). When
 * the owner renames one, the new name is recorded as standing for the old one, so the behavior follows the category.
 * A merge records nothing: the category merged into keeps its own behavior.
 */
export const ROLE_CATEGORY: Record<Role, string> = { card_payment: 'Pagamento de fatura', own_transfer: 'Transferência entre minhas contas', investment: 'Investimentos', loan_payment: 'Pagamento de empréstimo' };

const ROLE_BY_NAME = new Map((Object.entries(ROLE_CATEGORY) as Array<[Role, string]>).map(([role, name]) => [name, role]));

const MEANINGS_KEY = 'category_meanings';

/** new name -> the system name it was renamed from. */
export function categoryMeanings(store: Store): Map<string, string> {
  try {
    return new Map(Object.entries(JSON.parse(store.getSetting(MEANINGS_KEY) ?? '{}') as Record<string, string>));
  } catch {
    return new Map();
  }
}

export const meaningOf = (meanings: Map<string, string>, name: string): string => meanings.get(name) ?? name;

/** Records that `to`, a name that did not exist, is `from` renamed. */
export function carryMeaning(store: Store, from: string, to: string, now: Date): void {
  const meanings = categoryMeanings(store);
  const meaning = meaningOf(meanings, from);
  if (meaning === to) meanings.delete(to);
  else meanings.set(to, meaning);
  store.setSetting(MEANINGS_KEY, JSON.stringify(Object.fromEntries(meanings)), now.toISOString());
}

/** The role of the category stored under `name`: its own, or the one of what it was renamed or merged into. */
export function roleOfCategory(aliases: Map<string, string>, meanings: Map<string, string>, name: string): Role | null {
  let current: string | undefined = name;
  for (let i = 0; i < 7 && current; i++) {
    const role = ROLE_BY_NAME.get(meaningOf(meanings, current));
    if (role) return role;
    current = aliases.get(current);
  }
  return null;
}
