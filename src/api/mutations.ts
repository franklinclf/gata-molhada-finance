import { parseTerms, saveTerms } from './fixed-income.ts';
import { CATEGORY_NAMES } from '../ai/taxonomy.ts';
import { runReconciliation } from '../reconcile/run.ts';
import type { Store } from '../store/store.ts';
import { isManualId, manualNumber } from './manual.ts';
import { categoryParents } from './category-groups.ts';
import { carryMeaning, categoryMeanings, meaningOf, ROLE_CATEGORY } from './category-meaning.ts';
import { overlapWith, removeGroupBudget, renameGroupBudget, rowsAfterGroupRename } from './budgets.ts';
import { effectiveTransactions, resolveAlias, ruleKey } from './scope.ts';
import { ESTIMATED_PREFIX, purchaseOfEstimated } from './installments.ts';
import { seriesMates } from './series.ts';
import { cyclesFor } from './cycles.ts';
import { localDay } from '../core/time.ts';

export type MutationResult = { ok: true } | { ok: false; status: number; error: string };

const MAX_NAME = 60;

export function cleanCategoryName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  // "Sem categoria" is how the screens name transactions without a category.
  return name.length >= 1 && name.length <= MAX_NAME && name.toLowerCase() !== 'sem categoria' ? name : null;
}

export const NAME_ERROR = `o nome precisa ter de 1 a ${MAX_NAME} caracteres e não pode ser "Sem categoria"`;
const GROUP_ERROR = 'esse nome é de um grupo que tem outras categorias';
const NOT_FOUND = 'categoria não encontrada';
const GONE_ERROR = 'essa categoria foi excluída; desfaça a exclusão em Renomeadas e excluídas';

/** A category that does not exist yet cannot take the name of a group that holds other categories. Every path that creates a category asks this. */
export function newCategoryError(store: Store, name: string, known: ReadonlySet<string | null>): string | null {
  if (known.has(name)) return null;
  return holdsOthers(categoryParents(store), name) ? GROUP_ERROR : null;
}

/** The name a category answers to now: a renamed or merged one goes to its new name. Empty when it was deleted. */
const resolveName = (store: Store, name: string): string => resolveAlias(store.listCategoryAliases(), name);

/** Sets or clears the category of one transaction. `applyToSimilar` also saves a rule for its description. */
export function setTransactionCategory(store: Store, transactionId: string, category: unknown, applyToSimilar: boolean, now: Date): MutationResult {
  const transaction = effectiveTransactions(store, { includeHidden: true, includeExcluded: true }).find((t) => t.id === transactionId);
  if (!transaction) return { ok: false, status: 404, error: 'not_found' };
  const at = now.toISOString();
  // A transaction typed in by hand has no source record to hang an override on: its category is part of the transaction.
  if (isManualId(transactionId)) {
    const manual = store.listManualTransactions().find((m) => m.id === manualNumber(transactionId));
    if (!manual) return { ok: false, status: 404, error: 'not_found' };
    const typed = category === null ? null : cleanCategoryName(category);
    if (category !== null && typed === null) return { ok: false, status: 400, error: NAME_ERROR };
    // A name the owner renamed goes to what it became, or the old category would come back.
    const name = typed === null ? null : resolveName(store, typed);
    if (name === '') return { ok: false, status: 400, error: GONE_ERROR };
    if (name !== null && !store.listCustomCategories().includes(name)) {
      const known = new Set([...effectiveTransactions(store, { includeHidden: true, includeExcluded: true }).map((t) => t.category), ...store.listCustomCategories()]);
      const refused = newCategoryError(store, name, known);
      if (refused) return { ok: false, status: 400, error: refused };
      store.addCustomCategory(name, at);
    }
    store.saveManualTransaction({ ...manual, category: name }, at);
    if (applyToSimilar) store.setCategoryRule(ruleKey(transaction.description), name, at);
    rebuild(store, now);
    return { ok: true };
  }
  if (category === null) {
    store.setCategoryOverride(transactionId, null, at);
    if (applyToSimilar) store.setCategoryRule(ruleKey(transaction.description), null, at);
    return { ok: true };
  }
  const typed = cleanCategoryName(category);
  if (typed === null) return { ok: false, status: 400, error: NAME_ERROR };
  const name = resolveName(store, typed);
  if (name === '') return { ok: false, status: 400, error: GONE_ERROR };
  const known = new Set([...effectiveTransactions(store, { includeHidden: true, includeExcluded: true }).map((t) => t.category), ...store.listCustomCategories()]);
  const refused = newCategoryError(store, name, known);
  if (refused) return { ok: false, status: 400, error: refused };
  if (!known.has(name)) store.addCustomCategory(name, at);
  store.setCategoryOverride(transactionId, name, at);
  if (applyToSimilar) store.setCategoryRule(ruleKey(transaction.description), name, at);
  return { ok: true };
}

export interface CategoryRow {
  name: string;
  count: number;
  custom: boolean;
  /** Part of the standard list the AI and the screens share. */
  builtin: boolean;
  /** A label a source sent that is neither ours nor yours. It has no equivalent yet; mapping it with a rule gives it one. */
  fromSource: boolean;
  /** Spending in the category (money out minus money in), over all time. */
  amount: number;
  /** The group it sits in, or null when it stands alone. */
  parent: string | null;
}

export function listCategories(store: Store): CategoryRow[] {
  const custom = new Set(store.listCustomCategories());
  const rows = new Map<string, CategoryRow>();
  const parents = categoryParents(store);
  const meanings = categoryMeanings(store);
  const systemNames = new Set(Object.values(ROLE_CATEGORY));
  for (const t of effectiveTransactions(store, { includeHidden: true })) {
    if (t.category === null) continue;
    const row = rows.get(t.category) ?? { name: t.category, count: 0, custom: custom.has(t.category), builtin: CATEGORY_NAMES.includes(t.category), fromSource: !custom.has(t.category) && !CATEGORY_NAMES.includes(t.category) && !systemNames.has(meaningOf(meanings, t.category)), amount: 0, parent: parents.get(t.category) ?? null };
    row.count += 1;
    row.amount += -t.amount;
    rows.set(t.category, row);
  }
  for (const name of custom) if (!rows.has(name)) rows.set(name, { name, count: 0, custom: true, builtin: false, fromSource: false, amount: 0, parent: parents.get(name) ?? null });
  for (const name of CATEGORY_NAMES) if (!rows.has(name)) rows.set(name, { name, count: 0, custom: false, builtin: true, fromSource: false, amount: 0, parent: parents.get(name) ?? null });
  // A category renamed or merged into another no longer exists under its old name.
  const aliases = store.listCategoryAliases();
  return [...rows.values()].filter((r) => !aliases.has(r.name)).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Renames a category, or merges it into another one when the new name already exists. Every category can be: the old name
 * is replaced by the new one on every transaction, rule, budget and group, and "Desfazer" brings it back. A renamed
 * category keeps its behavior (category-meaning.ts); a merged one takes the behavior of the category it joined.
 */
export function renameCategory(store: Store, from: unknown, to: unknown, now: Date): MutationResult {
  const oldName = cleanCategoryName(from);
  const newName = cleanCategoryName(to);
  if (oldName === null || newName === null) return { ok: false, status: 400, error: NAME_ERROR };
  if (oldName === newName) return { ok: false, status: 400, error: 'o nome novo é igual ao atual' };
  const listed = listCategories(store);
  if (!listed.some((c) => c.name === oldName)) return { ok: false, status: 404, error: NOT_FOUND };
  const parents = categoryParents(store);
  // A category that sits in a group of its own name (the group Compras holds the category Compras) is a category like any other; a name that is only a group is not.
  if (isOnlyGroup(parents, oldName) || isOnlyGroup(parents, newName)) return { ok: false, status: 400, error: GROUP_ERROR };
  const target = resolveName(store, newName);
  if (target === '') return { ok: false, status: 400, error: GONE_ERROR };
  if (target === oldName) return { ok: false, status: 400, error: 'esse nome já foi trocado por este; desfaça a troca em Renomeadas e excluídas' };
  const at = now.toISOString();
  if (!listed.some((c) => c.name === target)) {
    store.addCustomCategory(target, at);
    carryMeaning(store, oldName, target, now);
  }
  store.setCategoryAlias(oldName, target, at);
  // The new name keeps the group the old one was in, unless it already has its own.
  const parent = parents.get(oldName);
  if (parent && !parents.has(target)) store.setCategoryParent(target, parent, at);
  store.renameBudgetCategory(oldName, target);
  if (store.listCustomCategories().includes(oldName)) store.deleteCustomCategory(oldName);
  return { ok: true };
}

/** Brings back a category that was renamed or merged: its old name shows again. */
export function undoRename(store: Store, from: unknown): MutationResult {
  const name = cleanCategoryName(from);
  if (name === null || !store.listCategoryAliases().has(name)) return { ok: false, status: 404, error: NOT_FOUND };
  store.setCategoryAlias(name, null, new Date().toISOString());
  return { ok: true };
}

export function addCategory(store: Store, name: unknown, now: Date): MutationResult {
  const clean = cleanCategoryName(name);
  if (clean === null) return { ok: false, status: 400, error: NAME_ERROR };
  if (store.listCategoryAliases().has(clean)) return { ok: false, status: 409, error: 'esse nome foi renomeado ou excluído; desfaça a troca em Renomeadas e excluídas' };
  const refused = newCategoryError(store, clean, new Set(listCategories(store).map((c) => c.name)));
  if (refused) return { ok: false, status: 400, error: refused };
  store.addCustomCategory(clean, now.toISOString());
  return { ok: true };
}

/** True when the name is a group that holds other categories and is not also a category inside itself. */
function isOnlyGroup(parents: Map<string, string>, name: string): boolean {
  return holdsOthers(parents, name) && parents.get(name) !== name;
}

/** True when another category than the one named sits in the group of that name. */
function holdsOthers(parents: Map<string, string>, group: string): boolean {
  return [...parents].some(([category, parent]) => parent === group && category !== group);
}

/** Puts a category in a group, or takes it out (`parent` null). Groups are one level deep: a group cannot sit in another group. */
export function setCategoryParent(store: Store, category: string, parent: unknown, now: Date): MutationResult {
  if (!listCategories(store).some((c) => c.name === category)) return { ok: false, status: 404, error: NOT_FOUND };
  if (parent === null) {
    // Built-in categories need an explicit "no group", or the default would come back.
    store.setCategoryParent(category, '', now.toISOString());
    return { ok: true };
  }
  const name = cleanCategoryName(parent);
  if (name === null) return { ok: false, status: 400, error: NAME_ERROR };
  const parents = categoryParents(store);
  // A category may sit in a group of the same name (the group Compras holds the category Compras).
  if (name !== category && parents.has(name) && parents.get(name) !== name) return { ok: false, status: 400, error: 'um grupo não pode ficar dentro de outro grupo' };
  if (name !== category && holdsOthers(parents, category)) return { ok: false, status: 400, error: GROUP_ERROR };
  // Moving a category into a group that has a budget would count its spending in both lines.
  if (parents.get(category) !== name) {
    const rows = store.listBudgets();
    const clash = rows.some((r) => r.scope === 'category' && r.name === category) ? overlapWith(rows, new Map(parents).set(category, name), 'category', category) : null;
    if (clash) return { ok: false, status: 409, error: clash };
  }
  store.setCategoryParent(category, name, now.toISOString());
  return { ok: true };
}

/** Creates a group or changes it: its name and the exact list of categories in it. Categories left out of the list leave the group. */
export function saveGroup(store: Store, current: string | null, input: { name?: unknown; members?: unknown }, now: Date): MutationResult {
  const name = cleanCategoryName(input.name ?? current);
  if (name === null) return { ok: false, status: 400, error: NAME_ERROR };
  if (!Array.isArray(input.members) || input.members.some((m) => typeof m !== 'string')) return { ok: false, status: 400, error: 'a lista de categorias do grupo é inválida' };
  const members = new Set(input.members as string[]);
  const known = new Set(listCategories(store).map((c) => c.name));
  const parents = categoryParents(store);
  const groupNames = new Set(parents.values());
  if (current === null && parents.has(name) && !groupNames.has(name)) return { ok: false, status: 400, error: 'já existe uma categoria em um grupo com esse nome' };
  // Renaming onto another group would merge the two silently, and there is no undo for groups.
  if (name !== current && groupNames.has(name)) return { ok: false, status: 409, error: 'já existe um grupo com esse nome; escolha outro nome ou use a edição desse grupo para incluir as categorias' };
  // A standalone category of that name would show twice in the lists, unless it joins the group (the group Compras holds the category Compras).
  if (name !== current && known.has(name) && !members.has(name)) return { ok: false, status: 400, error: 'já existe uma categoria com esse nome; inclua-a no grupo ou escolha outro nome' };
  if ([...members].some((m) => !known.has(m))) return { ok: false, status: 404, error: NOT_FOUND };
  const at = now.toISOString();
  // A group cannot be a member of a group.
  if ([...members].some((m) => m !== name && groupNames.has(m) && m !== current)) return { ok: false, status: 400, error: 'um grupo não pode ficar dentro de outro grupo' };
  // A member that comes in with a budget of its own must not land in a group that has one (the group keeps its budget when renamed).
  const after = new Map(parents);
  for (const [category, parent] of parents) if (parent === (current ?? name) && !members.has(category)) after.delete(category);
  const moved = [...members].filter((m) => parents.get(m) !== (current ?? name));
  for (const m of members) after.set(m, name);
  const budgets = rowsAfterGroupRename(store.listBudgets(), current, name);
  for (const m of moved) {
    const clash = budgets.some((r) => r.scope === 'category' && r.name === m) ? overlapWith(budgets, after, 'category', m) : null;
    if (clash) return { ok: false, status: 409, error: clash };
  }
  store.transaction(() => {
    for (const [category, parent] of parents) if (parent === (current ?? name) && !members.has(category)) store.setCategoryParent(category, '', at);
    for (const m of members) store.setCategoryParent(m, name, at);
    if (current !== null && current !== name) renameGroupBudget(store, current, name, now);
  });
  return { ok: true };
}

/** Dissolves a group: its categories stay, without a group. */
export function removeGroup(store: Store, name: string, now: Date): MutationResult {
  const members = [...categoryParents(store)].filter(([, parent]) => parent === name).map(([category]) => category);
  if (members.length === 0) return { ok: false, status: 404, error: 'grupo não encontrado' };
  store.transaction(() => {
    for (const category of members) store.setCategoryParent(category, '', now.toISOString());
    removeGroupBudget(store, name, now);
  });
  return { ok: true };
}

/**
 * Deletes any category. Its transactions go to `to`, or stay uncategorized when there is none: the old name becomes an
 * alias of that answer, so it also holds for what arrives later, and "Desfazer" brings the category back. A role found
 * from the transaction itself (a card payment) stays.
 */
export function removeCategory(store: Store, name: string, to: unknown, now: Date): MutationResult {
  const listed = listCategories(store);
  if (!listed.some((c) => c.name === name)) return { ok: false, status: 404, error: NOT_FOUND };
  const target = to === null || to === undefined || to === '' ? '' : cleanCategoryName(to);
  if (target === null || (target !== '' && (target === name || !listed.some((c) => c.name === target)))) return { ok: false, status: 400, error: 'escolha outra categoria que exista para receber as transações' };
  const at = now.toISOString();
  store.transaction(() => {
    store.setCategoryAlias(name, target, at);
    if (target === '') {
      for (const row of store.listBudgets()) if (row.scope === 'category' && row.name === name) store.setBudget(row.scope, row.name, row.month, null, false, at);
    } else store.renameBudgetCategory(name, target);
    store.setCategoryParent(name, null, at);
    if (store.listCustomCategories().includes(name)) store.deleteCustomCategory(name);
  });
  return { ok: true };
}

export function setAccountInvestment(store: Store, accountId: string, investment: unknown, now: Date): MutationResult {
  if (typeof investment !== 'boolean') return { ok: false, status: 400, error: 'investment must be true or false' };
  const account = store.listCanonicalAccounts().find((a) => a.id === accountId);
  if (!account) return { ok: false, status: 404, error: 'not_found' };
  if (account.kind === 'credit_card') return { ok: false, status: 400, error: 'a card cannot be an investment account' };
  store.setAccountInvestment(accountId, investment, now.toISOString());
  return { ok: true };
}

export function setAccountHidden(store: Store, accountId: string, hidden: unknown, now: Date): MutationResult {
  if (typeof hidden !== 'boolean') return { ok: false, status: 400, error: 'hidden must be true or false' };
  if (!store.listCanonicalAccounts().some((a) => a.id === accountId)) return { ok: false, status: 404, error: 'not_found' };
  store.setAccountHidden(accountId, hidden, now.toISOString());
  return { ok: true };
}

/** Leaves a source investment position out of totals and charts (or restores it). Kept across syncs. */
const MAX_COST = 100_000_000_000;

/** The owner's own figure for what a position cost, in cents. Null takes it away and goes back to what the source says. */
export function setInvestmentTerms(store: Store, id: string, input: unknown, now: Date): MutationResult {
  const terms = input === null ? null : parseTerms(input);
  if (input !== null && terms === null) return { ok: false, status: 400, error: 'terms must be { kind: pre|ipca|cdi|selic, rate } or { finalValue } in cents, or null' };
  if (!store.listSourceInvestments().some((p) => `${p.sourceId}:${p.externalId}` === id)) return { ok: false, status: 404, error: 'not_found' };
  saveTerms(store, id, terms, now);
  return { ok: true };
}

export function setInvestmentCost(store: Store, id: string, cost: unknown, now: Date): MutationResult {
  if (cost !== null && (typeof cost !== 'number' || !Number.isInteger(cost) || cost <= 0 || cost > MAX_COST)) return { ok: false, status: 400, error: 'cost must be a whole number of cents above zero, or null' };
  const sep = id.indexOf(':');
  if (sep <= 0) return { ok: false, status: 404, error: 'not_found' };
  const sourceId = id.slice(0, sep);
  const externalId = id.slice(sep + 1);
  const position = store.listSourceInvestments().find((p) => p.sourceId === sourceId && p.externalId === externalId);
  if (!position) return { ok: false, status: 404, error: 'not_found' };
  store.setInvestmentCost(sourceId, externalId, cost, position.quantity, now.toISOString());
  return { ok: true };
}

export function setInvestmentHidden(store: Store, id: string, hidden: unknown, now: Date): MutationResult {
  if (typeof hidden !== 'boolean') return { ok: false, status: 400, error: 'hidden must be true or false' };
  const sep = id.indexOf(':');
  if (sep <= 0) return { ok: false, status: 404, error: 'not_found' };
  const sourceId = id.slice(0, sep);
  const externalId = id.slice(sep + 1);
  if (!store.listSourceInvestments().some((p) => p.sourceId === sourceId && p.externalId === externalId)) return { ok: false, status: 404, error: 'not_found' };
  store.setInvestmentHidden(sourceId, externalId, hidden, now.toISOString());
  return { ok: true };
}

// ---------- mapping between sources ----------

const rebuild = (store: Store, now: Date) => void runReconciliation(store, { now: () => now });

const knownTransaction = (store: Store, id: string) => store.listCanonicalTransactions({ includeExcluded: true }).find((t) => t.id === id);

/** Says that two canonical transactions from different sources are the same one. */
export function joinTransactions(store: Store, id: unknown, otherId: unknown, now: Date): MutationResult {
  if (typeof id !== 'string' || typeof otherId !== 'string' || id === otherId) return { ok: false, status: 400, error: 'otherId must be another transaction' };
  const a = knownTransaction(store, id);
  const b = knownTransaction(store, otherId);
  if (!a || !b) return { ok: false, status: 404, error: 'not_found' };
  if (a.accountId !== b.accountId) return { ok: false, status: 400, error: 'both transactions must be on the same account' };
  if (!store.addManualLink(id, otherId, now.toISOString())) return { ok: false, status: 400, error: 'they come from the same source, so they cannot be the same transaction' };
  rebuild(store, now);
  return { ok: true };
}

export function separateTransaction(store: Store, id: string, now: Date): MutationResult {
  if (!knownTransaction(store, id)) return { ok: false, status: 404, error: 'not_found' };
  // A join the AI made and the user undoes is remembered, so the AI does not make it again.
  if (store.manualLinkMadeBy(id) === 'ai') {
    for (const m of store.listAiMatches().values()) {
      if (m.action === 'joined' && store.transactionOfRecord(m.sourceA, m.externalA) === id) store.saveAiMatch({ ...m, action: 'undone', decidedAt: now.toISOString() });
    }
  }
  store.removeManualLinks(id);
  rebuild(store, now);
  return { ok: true };
}

/** Leaves a transaction out of every total (or brings it back). */
export function setIgnored(store: Store, id: string, ignored: unknown, now: Date): MutationResult {
  if (typeof ignored !== 'boolean') return { ok: false, status: 400, error: 'ignored must be true or false' };
  if (!knownTransaction(store, id)) return { ok: false, status: 404, error: 'not_found' };
  if (isManualId(id)) return { ok: false, status: 400, error: 'a transaction you typed in is removed by deleting it' };
  store.setTransactionIgnored(id, ignored, now.toISOString());
  rebuild(store, now);
  return { ok: true };
}

/** The owner says a transaction is pending or posted, over what the source says. `null` goes back to the source. */
export function setTransactionStatus(store: Store, id: string, status: unknown, now: Date): MutationResult {
  if (status !== 'pending' && status !== 'posted' && status !== null) return { ok: false, status: 400, error: 'status must be pending, posted or null' };
  if (!knownTransaction(store, id)) return { ok: false, status: 404, error: 'not_found' };
  if (isManualId(id)) return { ok: false, status: 400, error: 'a transaction you typed in is edited directly' };
  store.setTransactionOverride(id, { status }, now.toISOString());
  rebuild(store, now);
  return { ok: true };
}

/** The owner moves a card charge to another bill (named by its due month, YYYY-MM). `null` goes back to following its date. */
export function setTransactionCycle(store: Store, id: string, cycleKey: unknown, now: Date): MutationResult {
  if (cycleKey !== null && (typeof cycleKey !== 'string' || !/^\d{4}-\d{2}$/.test(cycleKey))) return { ok: false, status: 400, error: 'cycleKey must be YYYY-MM or null' };
  const transaction = effectiveTransactions(store, { includeHidden: true, includeExcluded: true }).find((t) => t.id === id);
  if (!transaction) return { ok: false, status: 404, error: 'not_found' };
  if (isManualId(id)) return { ok: false, status: 400, error: 'a transaction you typed in is edited directly' };
  if (!store.listCanonicalAccounts().some((a) => a.id === transaction.accountId && a.kind === 'credit_card')) return { ok: false, status: 400, error: 'only card charges belong to a bill' };
  store.setTransactionOverride(id, { cycleKey }, now.toISOString());
  return { ok: true };
}

export interface BulkChange {
  category?: unknown;
  ignored?: unknown;
  status?: unknown;
  cycleKey?: unknown;
}

export interface BulkOptions {
  /** With a category: also save a rule so every transaction with the same description (and the ones that arrive later) gets it. */
  applyToSimilar?: unknown;
}

/**
 * Applies one change to many transactions at once. The reads are done once, not once per transaction, and the writes
 * are one commit: a failure in the middle leaves nothing half applied. The rebuild runs after the commit because it opens its own.
 */
export function bulkEdit(store: Store, ids: unknown, change: BulkChange, now: Date, options: BulkOptions = {}): MutationResult & { changed?: number; skipped?: number; ruled?: number } {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || ids.some((i) => typeof i !== 'string')) return { ok: false, status: 400, error: 'ids must be a list of 1 to 500 transaction ids' };
  const keys = (['category', 'ignored', 'status', 'cycleKey'] as const).filter((k) => k in change);
  if (keys.length !== 1) return { ok: false, status: 400, error: 'send exactly one of category, ignored, status or cycleKey' };
  if (options.applyToSimilar !== undefined && typeof options.applyToSimilar !== 'boolean') return { ok: false, status: 400, error: 'applyToSimilar must be true or false' };
  if (options.applyToSimilar === true && !('category' in change)) return { ok: false, status: 400, error: 'applyToSimilar only goes with category' };
  const wanted = new Set(ids as string[]);
  const all = effectiveTransactions(store, { includeHidden: true, includeExcluded: true });
  const picked = all.filter((t) => wanted.has(t.id));
  if (picked.length === 0) return { ok: false, status: 404, error: 'not_found' };
  const at = now.toISOString();
  const cards = new Set(store.listCanonicalAccounts().filter((a) => a.kind === 'credit_card').map((a) => a.id));
  let changed = 0;
  let ruled = 0;
  let rebuilds = false;
  if ('category' in change) {
    const typed = change.category === null ? null : cleanCategoryName(change.category);
    if (change.category !== null && typed === null) return { ok: false, status: 400, error: NAME_ERROR };
    // A renamed name goes to what it became, or the old category would be created again.
    const name = typed === null ? null : resolveName(store, typed);
    if (name === '') return { ok: false, status: 400, error: GONE_ERROR };
    const known = new Set([...all.map((t) => t.category), ...store.listCustomCategories()]);
    if (name !== null) {
      const refused = newCategoryError(store, name, known);
      if (refused) return { ok: false, status: 400, error: refused };
    }
    const manuals = new Map(store.listManualTransactions().map((m) => [m.id, m]));
    store.transaction(() => {
      if (name !== null && !known.has(name)) store.addCustomCategory(name, at);
      const ruleKeys = new Set<string>();
      for (const t of picked) {
        if (isManualId(t.id)) {
          const manual = manuals.get(manualNumber(t.id));
          if (!manual) continue;
          store.saveManualTransaction({ ...manual, category: name }, at);
          rebuilds = true;
        } else store.setCategoryOverride(t.id, name, at);
        if (options.applyToSimilar === true) ruleKeys.add(ruleKey(t.description));
        changed++;
      }
      for (const key of ruleKeys) store.setCategoryRule(key, name, at);
      ruled = ruleKeys.size;
    });
  } else if ('ignored' in change) {
    if (typeof change.ignored !== 'boolean') return { ok: false, status: 400, error: 'ignored must be true or false' };
    const ignored = change.ignored;
    store.transaction(() => {
      for (const t of picked) if (!isManualId(t.id)) { store.setTransactionIgnored(t.id, ignored, at); changed++; rebuilds = true; }
    });
  } else if ('status' in change) {
    if (change.status !== 'pending' && change.status !== 'posted' && change.status !== null) return { ok: false, status: 400, error: 'status must be pending, posted or null' };
    const status = change.status;
    store.transaction(() => {
      for (const t of picked) if (!isManualId(t.id)) { store.setTransactionOverride(t.id, { status }, at); changed++; rebuilds = true; }
    });
  } else {
    if (change.cycleKey !== null && (typeof change.cycleKey !== 'string' || !/^\d{4}-\d{2}$/.test(change.cycleKey))) return { ok: false, status: 400, error: 'cycleKey must be YYYY-MM or null' };
    const cycleKey = change.cycleKey;
    store.transaction(() => {
      for (const t of picked) if (!isManualId(t.id) && cards.has(t.accountId)) { store.setTransactionOverride(t.id, { cycleKey }, at); changed++; }
    });
  }
  if (rebuilds) rebuild(store, now);
  return { ok: true, changed, skipped: wanted.size - changed, ...(options.applyToSimilar === true ? { ruled } : {}) };
}

/** "This is not the same transaction": the suggestion does not come back. */
export function dismissSuggestion(store: Store, findingId: string, now: Date): MutationResult {
  if (!store.listFindings().some((f) => f.id === findingId)) return { ok: false, status: 404, error: 'not_found' };
  store.dismissFinding(findingId, now.toISOString());
  rebuild(store, now);
  return { ok: true };
}

export interface Candidate {
  id: string;
  /** The standard name shown on screen. */
  title: string;
  occurredAt: string;
  amount: number;
  description: string;
  status: string;
  category: string | null;
  sourceIds: string[];
  /** Days apart from the transaction being mapped. */
  daysApart: number;
}

/** Transactions on the same account that only other sources report, closest first: what this one could be joined with. */
export function joinCandidates(store: Store, id: string): Candidate[] | null {
  const all = effectiveTransactions(store, { includeHidden: true, includeExcluded: true });
  const target = all.find((t) => t.id === id);
  if (!target) return null;
  const day = 86_400_000;
  return all
    .filter((t) => t.id !== id && t.accountId === target.accountId && t.state !== 'ignored' && !t.sourceIds.some((s) => target.sourceIds.includes(s)))
    .map((t) => ({
      id: t.id,
      title: t.title,
      occurredAt: t.occurredAt,
      amount: t.amount,
      description: t.description,
      status: t.status,
      category: t.category,
      sourceIds: t.sourceIds,
      daysApart: Math.round(Math.abs(new Date(t.occurredAt).getTime() - new Date(target.occurredAt).getTime()) / day),
    }))
    .filter((c) => c.daysApart <= 10)
    .sort((a, b) => (a.amount === target.amount ? 0 : 1) - (b.amount === target.amount ? 0 : 1) || a.daysApart - b.daysApart || Math.abs(a.amount - target.amount) - Math.abs(b.amount - target.amount))
    .slice(0, 12);
}

/**
 * Transactions on the same account with exactly the same amount within five days, from any source, that this one could be a
 * copy of (the bank's pending debit and its posted twin, two texts for one card payment). Saying "this is the copy" is
 * "ignore this one": it leaves the totals and the other one stays.
 */
export function duplicateCandidates(store: Store, id: string): Candidate[] | null {
  const all = effectiveTransactions(store, { includeHidden: true, includeExcluded: true });
  const target = all.find((t) => t.id === id);
  if (!target) return null;
  const day = 86_400_000;
  return all
    .filter((t) => t.id !== id && t.accountId === target.accountId && t.state !== 'ignored' && t.amount === target.amount)
    .map((t) => ({
      id: t.id,
      title: t.title,
      occurredAt: t.occurredAt,
      amount: t.amount,
      description: t.description,
      status: t.status,
      category: t.category,
      sourceIds: t.sourceIds,
      daysApart: Math.round(Math.abs(new Date(t.occurredAt).getTime() - new Date(target.occurredAt).getTime()) / day),
    }))
    .filter((c) => c.daysApart <= 5)
    .sort((a, b) => a.daysApart - b.daysApart)
    .slice(0, 12);
}

/** The user's word on a card bill: true writes off the leftover, false keeps it owed, null goes back to the automatic rule. */
export function setCycleSettled(store: Store, accountId: unknown, cycleKey: unknown, settled: unknown, now: Date): MutationResult {
  if (typeof accountId !== 'string' || typeof cycleKey !== 'string' || !/^\d{4}-\d{2}$/.test(cycleKey)) return { ok: false, status: 400, error: 'accountId and cycleKey (YYYY-MM) are required' };
  if (settled !== true && settled !== false && settled !== null) return { ok: false, status: 400, error: 'settled must be true, false or null' };
  if (!store.listCanonicalAccounts().some((a) => a.id === accountId && a.kind === 'credit_card')) return { ok: false, status: 404, error: 'not_found' };
  store.setCycleOverride(accountId, cycleKey, settled, now.toISOString());
  return { ok: true };
}

/** Longest name the owner can give a transaction. */
export const MAX_TRANSACTION_NAME = 60;

/**
 * Reads a name typed for a transaction: spaces are collapsed and the ends trimmed. Blank text (or null) means "no name". Text
 * longer than `MAX_TRANSACTION_NAME`, with control characters, or anything that is not text is refused rather than cut.
 */
export function cleanTransactionName(value: unknown): { ok: true; name: string | null } | { ok: false; error: string } {
  const error = `name must be text of up to ${MAX_TRANSACTION_NAME} characters, or null to remove it`;
  if (value === null) return { ok: true, name: null };
  if (typeof value !== 'string') return { ok: false, error };
  const name = value.replace(/\s+/g, ' ').trim();
  if (name.length > MAX_TRANSACTION_NAME || /[\u0000-\u001f\u007f]/.test(name)) return { ok: false, error };
  return { ok: true, name: name === '' ? null : name };
}

/**
 * The transactions a name given to this one goes on: an installment's name is the purchase's, so it goes on every installment of
 * it (grouped as the plan of installments groups them). An estimated installment names the purchase it belongs to. An error when
 * the transaction does not exist or was typed in by hand (its description is already the owner's own text).
 */
export function nameTargets(store: Store, id: string, now: Date): { ids: string[]; series: boolean } | { error: MutationResult & { ok: false } } {
  const all = effectiveTransactions(store, { includeHidden: true, includeExcluded: true });
  if (id.startsWith(ESTIMATED_PREFIX)) {
    const purchase = purchaseOfEstimated(store, id, now);
    const first = purchase?.memberIds[0];
    if (first === undefined) return { error: { ok: false, status: 404, error: 'not_found' } };
    return { ids: [...new Set([...purchase!.memberIds, ...seriesMates(all, first)])], series: true };
  }
  const transaction = all.find((t) => t.id === id);
  if (!transaction) return { error: { ok: false, status: 404, error: 'not_found' } };
  if (isManualId(id)) return { error: { ok: false, status: 400, error: 'a transaction you typed in is edited directly' } };
  return transaction.installment ? { ids: seriesMates(all, id), series: true } : { ids: [id], series: false };
}

/**
 * The owner names a transaction ("Nome personalizado"). The screens show the name, with the counter "2/5" on an installment, and
 * keep the bank text next to it; rules, the AI and the merchant grouping go on reading the bank text. On an installment the name
 * is the purchase's: it goes on every installment, and the ones planned or still to arrive show it too. Blank or null removes it.
 */
export function setTransactionName(store: Store, id: string, value: unknown, now: Date): MutationResult & { changed?: number } {
  const clean = cleanTransactionName(value);
  if (!clean.ok) return { ok: false, status: 400, error: clean.error };
  const targets = nameTargets(store, id, now);
  if ('error' in targets) return targets.error;
  const at = now.toISOString();
  store.transaction(() => {
    for (const target of targets.ids) store.setTransactionName(target, clean.name, at);
  });
  return { ok: true, changed: targets.ids.length };
}

/** The user says which installment a charge is, for charges the sources deliver without it. `null` clears what was set. */
export function setTransactionInstallment(store: Store, transactionId: string, number: unknown, total: unknown, now: Date): MutationResult {
  const transaction = effectiveTransactions(store, { includeHidden: true, includeExcluded: true }).find((t) => t.id === transactionId);
  if (!transaction) return { ok: false, status: 404, error: 'not_found' };
  if (isManualId(transactionId)) return { ok: false, status: 400, error: 'a transaction you typed in is edited directly' };
  if (number === null && total === null) {
    store.setInstallmentOverride(transactionId, null, now.toISOString());
    return { ok: true };
  }
  if (!Number.isInteger(number) || !Number.isInteger(total) || (number as number) < 1 || (total as number) < 2 || (total as number) > 120 || (number as number) > (total as number)) {
    return { ok: false, status: 400, error: 'number must be from 1 to total, and total from 2 to 120' };
  }
  store.setInstallmentOverride(transactionId, { number: number as number, total: total as number }, now.toISOString());
  return { ok: true };
}

/**
 * Says which purchase a refund returned. `otherId` links this transaction with it (the credit is the refund, the debit is the
 * purchase). `null` says this transaction is not a reversal: the pair the app guessed, or the one the owner made, is undone and
 * the guess does not come back.
 */
export function setReversal(store: Store, id: string, otherId: unknown, now: Date): MutationResult {
  if (otherId !== null && typeof otherId !== 'string') return { ok: false, status: 400, error: 'otherId must be a transaction id or null' };
  const all = effectiveTransactions(store, { includeHidden: true, includeExcluded: true });
  const me = all.find((t) => t.id === id);
  if (!me) return { ok: false, status: 404, error: 'not_found' };
  const iso = now.toISOString();
  if (otherId === null) {
    if (!me.reversal) return { ok: true };
    const [chargeId, refundId] = me.reversal.side === 'charge' ? [me.id, me.reversal.otherId] : [me.reversal.otherId, me.id];
    return store.setReversalLink(chargeId, refundId, false, iso) ? { ok: true } : { ok: false, status: 400, error: 'a transaction you typed in cannot be paired' };
  }
  const other = all.find((t) => t.id === otherId);
  if (!other) return { ok: false, status: 404, error: 'not_found' };
  if (other.id === me.id || other.amount === 0 || me.amount === 0 || other.amount > 0 === me.amount > 0) return { ok: false, status: 400, error: 'a purchase pairs with a credit, not with another purchase' };
  const [charge, refund] = me.amount < 0 ? [me, other] : [other, me];
  return store.setReversalLink(charge.id, refund.id, true, iso) ? { ok: true } : { ok: false, status: 400, error: 'a transaction you typed in cannot be paired' };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The owner changes a card bill: its total, closing day, due day, or whether it is paid. A field left out keeps what it had, `null`
 * clears that field, and `reset: true` forgets every edit of the bill. Only bills that have closed can be edited.
 */
export function editBill(store: Store, input: Record<string, unknown>, now: Date): MutationResult {
  const { accountId, cycleKey } = input;
  if (typeof accountId !== 'string' || typeof cycleKey !== 'string' || !/^\d{4}-\d{2}$/.test(cycleKey)) return { ok: false, status: 400, error: 'accountId and cycleKey (YYYY-MM) are required' };
  const account = store.listCanonicalAccounts().find((a) => a.id === accountId && a.kind === 'credit_card');
  if (!account) return { ok: false, status: 404, error: 'not_found' };
  const iso = now.toISOString();
  if (input.reset === true) {
    store.setBillEdit(accountId, cycleKey, null, iso);
    return { ok: true };
  }
  const before = store.listBillEdits().get(`${accountId}|${cycleKey}`) ?? { total: null, closingDate: null, dueDate: null, status: null };
  const next = { ...before };
  if ('total' in input) {
    if (input.total !== null && (!Number.isInteger(input.total) || (input.total as number) < 0 || (input.total as number) > 100_000_000)) return { ok: false, status: 400, error: 'total must be a whole number of cents, 0 or more' };
    next.total = input.total as number | null;
  }
  for (const [field, column] of [['closingDate', 'closingDate'], ['dueDate', 'dueDate']] as const) {
    if (!(field in input)) continue;
    const value = input[field];
    if (value !== null && (typeof value !== 'string' || !DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))) return { ok: false, status: 400, error: `${field} must be YYYY-MM-DD or null` };
    next[column] = value as string | null;
  }
  if ('status' in input) {
    if (input.status !== null && input.status !== 'paid' && input.status !== 'unpaid') return { ok: false, status: 400, error: 'status must be paid, unpaid or null' };
    next.status = input.status as 'paid' | 'unpaid' | null;
  }
  const cycle = cyclesFor(store, account, effectiveTransactions(store, { includeHidden: true }), localDay(now.toISOString())).find((c) => c.key === cycleKey);
  if (!cycle) return { ok: false, status: 404, error: 'not_found' };
  if (cycle.status === 'open') return { ok: false, status: 400, error: 'a bill that has not closed cannot be edited' };
  if (next.closingDate !== null && next.dueDate !== null && next.dueDate < next.closingDate) return { ok: false, status: 400, error: 'the due day cannot come before the closing day' };
  store.setBillEdit(accountId, cycleKey, next, iso);
  return { ok: true };
}
