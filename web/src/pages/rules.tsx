import { useRef, useState } from 'preact/hooks';
import { ChevronDownIcon, ChevronUpIcon, DownloadIcon, EyeIcon, EyeOffIcon, GripIcon, IconButton, PencilIcon, PlusIcon, TrashIcon, XIcon } from '../icons.tsx';
import { Button } from '../ds.tsx';
import { useDnd } from '../dnd.ts';
import { Info } from '../Info.tsx';
import { api, ApiError } from '../api.ts';
import type { CategoryRow, RuleConditions, RulePreview, RuleRow } from '../api.ts';
import { CategorySelect } from '../CategorySelect.tsx';
import { Select } from '../Select.tsx';
import { brl, count, dayMonth, parseBrl, plural } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';

type Leaf = { field: string; operator: string; value: string | number };
type Group = { match: 'all' | 'any'; leaves: Leaf[] };
type Item = Leaf | Group;

const isGroup = (item: Item): item is Group => 'leaves' in item;

const TEXT_OPS: Array<[string, string]> = [['contains', 'contém'], ['not_contains', 'não contém'], ['equals', 'é igual a'], ['not_equals', 'é diferente de'], ['starts_with', 'começa com'], ['ends_with', 'termina com'], ['regex', 'expressão regular']];
const NUMBER_OPS: Array<[string, string]> = [['equals', 'é igual a'], ['not_equals', 'é diferente de'], ['gt', 'maior que'], ['gte', 'maior ou igual a'], ['lt', 'menor que'], ['lte', 'menor ou igual a']];
const ENUM_OPS: Array<[string, string]> = [['equals', 'é'], ['not_equals', 'não é']];

const FIELDS: Array<{ id: string; label: string; kind: 'text' | 'number' | 'date' | 'enum'; options?: Array<[string, string]> }> = [
  { id: 'description', label: 'Descrição', kind: 'text' },
  { id: 'merchant', label: 'Estabelecimento (nome limpo)', kind: 'text' },
  { id: 'counterparty', label: 'Pessoa ou empresa do Pix', kind: 'text' },
  { id: 'sourceLabel', label: 'Categoria da fonte', kind: 'text' },
  { id: 'institution', label: 'Instituição', kind: 'text' },
  { id: 'operation', label: 'Operação (PIX, TED, BOLETO)', kind: 'text' },
  { id: 'mcc', label: 'Código MCC', kind: 'text' },
  { id: 'amount', label: 'Valor (saída é negativo)', kind: 'number' },
  { id: 'date', label: 'Data', kind: 'date' },
  { id: 'direction', label: 'Direção', kind: 'enum', options: [['out', 'Saída'], ['in', 'Entrada']] },
  { id: 'status', label: 'Status', kind: 'enum', options: [['posted', 'Lançada'], ['pending', 'Pendente']] },
  { id: 'role', label: 'Papel', kind: 'enum', options: [['none', 'Nenhum'], ['card_payment', 'Pagamento de fatura'], ['own_transfer', 'Entre contas suas'], ['investment', 'Investimento'], ['loan_payment', 'Pagamento de empréstimo']] },
];
const fieldOf = (id: string) => FIELDS.find((f) => f.id === id) ?? FIELDS[0]!;
const opsFor = (field: string) => (fieldOf(field).kind === 'text' ? TEXT_OPS : fieldOf(field).kind === 'enum' ? ENUM_OPS : NUMBER_OPS);
const opLabel = (field: string, op: string) => opsFor(field).find(([id]) => id === op)?.[1] ?? op;

const emptyLeaf = (): Leaf => ({ field: 'description', operator: 'contains', value: '' });

const UploadIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 15V3M7 8l5-5 5 5M4 20h16" />
  </svg>
);
const ExpandIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 4l5 5 5-5M7 14l5 5 5-5" />
  </svg>
);
const CollapseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 9l5-5 5 5M7 19l5-5 5 5" />
  </svg>
);

/** What a branch of the rule tree holds, short: the transactions it moves, and the number of rules only when there is more than one. */
function treeSummary(rules: number, transactions: number): string {
  const moved = transactions === 0 ? 'sem transações' : `${count(transactions)} ${plural(transactions, 'transação', 'transações')}`;
  return rules > 1 ? `${rules} regras · ${moved}` : moved;
}

/** Reais typed by the owner ("-12,50") to cents. */
function toCents(text: string): number | null {
  return parseBrl(text, { allowZero: true, allowNegative: true });
}

function valueText(leaf: Leaf): string {
  if (leaf.field === 'amount') return brl(Number(leaf.value));
  if (leaf.field === 'date') return dayMonth(String(leaf.value)) + '/' + String(leaf.value).slice(0, 4);
  const options = fieldOf(leaf.field).options;
  return options?.find(([id]) => id === leaf.value)?.[1] ?? `“${leaf.value}”`;
}

function describe(conditions: RuleConditions): string {
  const leafText = (l: Leaf) => `${fieldOf(l.field).label.split(' (')[0]} ${opLabel(l.field, l.operator)} ${valueText(l)}`;
  const joiner = conditions.match === 'all' ? ' e ' : ' ou ';
  return (conditions.items as Item[]).map((i) => (isGroup(i) ? `(${i.leaves.map(leafText).join(i.match === 'all' ? ' e ' : ' ou ')})` : leafText(i))).join(joiner);
}

function LeafEditor({ leaf, onChange, onRemove, accounts }: { leaf: Leaf; onChange: (leaf: Leaf) => void; onRemove: () => void; accounts: Array<{ id: string; label: string }> }) {
  const field = fieldOf(leaf.field);
  const [amountText, setAmountText] = useState(leaf.field === 'amount' && leaf.value !== '' ? String(Number(leaf.value) / 100).replace('.', ',') : '');
  return (
    <div class="rule-leaf">
      <Select
        ariaLabel="Campo"
        value={leaf.field}
        options={FIELDS.map((f) => ({ value: f.id, label: f.label }))}
        onChange={(next) => {
          const kind = fieldOf(next).kind;
          onChange({ field: next, operator: kind === 'text' ? 'contains' : 'equals', value: kind === 'enum' ? (fieldOf(next).options?.[0]?.[0] ?? '') : '' });
          setAmountText('');
        }}
      />
      <Select ariaLabel="Condição" value={leaf.operator} options={opsFor(leaf.field).map(([id, label]) => ({ value: id, label }))} onChange={(operator) => onChange({ ...leaf, operator })} />
      {field.kind === 'enum' ? (
        <Select ariaLabel="Valor" value={String(leaf.value)} options={field.options!.map(([id, label]) => ({ value: id, label }))} onChange={(value) => onChange({ ...leaf, value })} />
      ) : field.kind === 'date' ? (
        <input type="date" aria-label="Valor" value={String(leaf.value)} onInput={(e) => onChange({ ...leaf, value: (e.currentTarget as HTMLInputElement).value })} />
      ) : field.kind === 'number' ? (
        <input
          inputMode="decimal"
          aria-label="Valor em reais"
          placeholder="-50,00"
          value={amountText}
          onInput={(e) => {
            const text = (e.currentTarget as HTMLInputElement).value;
            setAmountText(text);
            onChange({ ...leaf, value: toCents(text) ?? '' });
          }}
        />
      ) : (
        <input aria-label="Valor" list={leaf.field === 'account' ? 'rule-accounts' : undefined} placeholder={leaf.operator === 'regex' ? 'ex.: ^uber( eats)?' : 'texto'} value={String(leaf.value)} maxLength={200} onInput={(e) => onChange({ ...leaf, value: (e.currentTarget as HTMLInputElement).value })} />
      )}
      <button class="link" type="button" onClick={onRemove} aria-label="Remover condição">
        Remover
      </button>
      {accounts.length > 0 && <datalist id="rule-accounts">{accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</datalist>}
    </div>
  );
}

interface Draft {
  id?: number;
  name: string;
  active: boolean;
  match: 'all' | 'any';
  items: Item[];
  category: string;
}

const newDraft = (): Draft => ({ name: '', active: true, match: 'all', items: [emptyLeaf()], category: '' });

function RuleEditor({ draft, setDraft, categories, onSaved, onCancel, hidden }: { draft: Draft; setDraft: (d: Draft) => void; categories: CategoryRow[]; onSaved: () => void; onCancel: () => void; hidden: boolean }) {
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const conditions = (): RuleConditions => ({ match: draft.match, items: draft.items as RuleConditions['items'] });
  const setItem = (i: number, item: Item) => setDraft({ ...draft, items: draft.items.map((x, at) => (at === i ? item : x)) });
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage(e instanceof ApiError || e instanceof Error ? e.message : 'Não foi possível concluir.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="panel rule-editor">
      <h2>{draft.id === undefined ? 'Nova regra' : 'Editar regra'}</h2>
      <input class="search" aria-label="Nome da regra" placeholder="Nome da regra" maxLength={80} value={draft.name} onInput={(e) => setDraft({ ...draft, name: (e.currentTarget as HTMLInputElement).value })} />
      <div class="rule-match">
        Quando
        <Select ariaLabel="Combinar" value={draft.match} options={[{ value: 'all', label: 'todas as condições' }, { value: 'any', label: 'qualquer condição' }]} onChange={(match) => setDraft({ ...draft, match: match as 'all' | 'any' })} />
        for verdadeira:
      </div>
      {draft.items.map((item, i) =>
        isGroup(item) ? (
          <div class="rule-group" key={i}>
            <div class="rule-match">
              Grupo: <Select ariaLabel="Combinar grupo" value={item.match} options={[{ value: 'any', label: 'qualquer uma destas' }, { value: 'all', label: 'todas estas' }]} onChange={(match) => setItem(i, { ...item, match: match as 'all' | 'any' })} />
              <button class="link" type="button" onClick={() => setDraft({ ...draft, items: draft.items.filter((_, at) => at !== i) })}>
                Remover grupo
              </button>
            </div>
            {item.leaves.map((leaf, j) => (
              <LeafEditor key={j} leaf={leaf} accounts={[]} onChange={(l) => setItem(i, { ...item, leaves: item.leaves.map((x, at) => (at === j ? l : x)) })} onRemove={() => (item.leaves.length > 1 ? setItem(i, { ...item, leaves: item.leaves.filter((_, at) => at !== j) }) : setDraft({ ...draft, items: draft.items.filter((_, at) => at !== i) }))} />
            ))}
            <button class="link" type="button" onClick={() => setItem(i, { ...item, leaves: [...item.leaves, emptyLeaf()] })}>
              + condição no grupo
            </button>
          </div>
        ) : (
          <LeafEditor key={i} leaf={item} accounts={[]} onChange={(l) => setItem(i, l)} onRemove={() => setDraft({ ...draft, items: draft.items.length > 1 ? draft.items.filter((_, at) => at !== i) : [emptyLeaf()] })} />
        ),
      )}
      <div class="links">
        <button class="link" type="button" onClick={() => setDraft({ ...draft, items: [...draft.items, emptyLeaf()] })}>
          + condição
        </button>
        <button class="link" type="button" onClick={() => setDraft({ ...draft, items: [...draft.items, { match: 'any', leaves: [emptyLeaf(), emptyLeaf()] }] })}>
          + grupo (ou)
        </button>
      </div>
      <div class="rule-match">
        Então a categoria é
        <CategorySelect value={draft.category} categories={categories} onChange={(category) => setDraft({ ...draft, category })} placeholder="Escolher categoria" />
      </div>
      <label class="switch">
        <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: (e.currentTarget as HTMLInputElement).checked })} /> Regra ativa
      </label>
      {message && <div class="error">{message}</div>}
      <div class="links">
        <button class="icon small" type="button" disabled={busy} onClick={() => void run(async () => setPreview(await api.previewRule(conditions(), draft.category)))}>
          Ver o que mudaria
        </button>
        <button class="primary small" type="button" disabled={busy || draft.name.trim() === '' || draft.category.trim() === ''} onClick={() => void run(async () => { await api.saveRule({ id: draft.id, name: draft.name, active: draft.active, conditions: conditions(), actions: { category: draft.category } }); onSaved(); })}>
          Salvar
        </button>
        <button class="link" type="button" onClick={onCancel}>
          Cancelar
        </button>
      </div>
      {preview && (
        <div class="rule-preview">
          <div>
            {count(preview.matched)} {plural(preview.matched, 'transação combina', 'transações combinam')}; {count(preview.willChange)} {plural(preview.willChange, 'mudaria', 'mudariam')} de categoria.
          </div>
          <ul class="rows">
            {preview.sample.map((t) => (
              <li key={t.id}>
                <span class="grow clip">{t.description}</span>
                <span class="muted">{dayMonth(t.date)}</span>
                <span>{brl(t.amount, hidden)}</span>
                <span class="muted">{t.category ?? 'Sem categoria'} → {t.newCategory || '?'}</span>
              </li>
            ))}
          </ul>
          {preview.matched > preview.sample.length && <div class="note">Mostrando as {preview.sample.length} mais recentes.</div>}
        </div>
      )}
    </section>
  );
}

export function RulesTab({ hidden }: { hidden: boolean }) {
  const rules = useLoad(() => api.rules(), []);
  const suggestions = useLoad(() => api.ruleSuggestions(), []);
  const categories = useLoad(() => api.categories(), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const run = async (work: () => Promise<unknown>) => {
    setMessage(null);
    try {
      await work();
      rules.reload();
      suggestions.reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  // Which branches of the tree are open; null is the starting point, with the groups open and the categories closed.
  const [opened, setOpened] = useState<Set<string> | null>(null);
  const moveTo = (id: number, targetId: number) => {
    const ids = (rules.data?.items ?? []).map((r) => r.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    void run(() => api.reorderRules(ids));
  };
  const dnd = useDnd<number>((id, target) => moveTo(id, Number(target)));
  if (!rules.data) return <Loading error={rules.error} />;
  const items = rules.data.items;
  const parentOf = new Map((categories.data?.items ?? []).map((c) => [c.name, c.parent] as const));
  const groups = new Map<string, Map<string, RuleRow[]>>();
  for (const r of items) {
    const category = r.actions.category;
    const group = parentOf.get(category) ?? 'Sem grupo';
    const cats = groups.get(group) ?? new Map<string, RuleRow[]>();
    cats.set(category, [...(cats.get(category) ?? []), r]);
    groups.set(group, cats);
  }
  const tree = [...groups].map(([name, cats]) => ({ name, cats: [...cats].map(([category, list]) => ({ category, list })).sort((x, y) => x.category.localeCompare(y.category, 'pt-BR')), count: [...cats.values()].reduce((n, l) => n + l.length, 0), matches: [...cats.values()].reduce((n, l) => n + l.reduce((m, r) => m + r.matches, 0), 0) })).sort((x, y) => (x.name === 'Sem grupo' ? 1 : y.name === 'Sem grupo' ? -1 : x.name.localeCompare(y.name, 'pt-BR')));
  const allKeys = tree.flatMap((g) => [`g:${g.name}`, ...g.cats.map((c) => `c:${c.category}`)]);
  const isOpen = (key: string) => (opened === null ? key.startsWith('g:') : opened.has(key));
  const toggle = (key: string) => {
    const next = new Set(opened ?? allKeys.filter((k) => k.startsWith('g:')));
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpened(next);
  };
  const position = new Map(items.map((r, i) => [r.id, i + 1] as const));
  const download = async () => {
    const file = await api.exportRules();
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'regras.json';
    a.click();
    URL.revokeObjectURL(url);
  };
  const upload = async (file: File) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      setMessage('Esse arquivo não é um JSON válido.');
      return;
    }
    const send = async (overwrite: boolean) => {
      const report = await api.importRules(parsed, overwrite);
      setMessage(`${report.imported} regras importadas${report.skipped.length > 0 ? `; ${report.skipped.length} ignoradas (${report.skipped.map((s) => `${s.name}: ${s.reason}`).join('; ')})` : ''}.`);
      rules.reload();
    };
    try {
      await send(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && window.confirm('Já existem regras. Substituir todas pelas do arquivo?')) await run(() => send(true));
      else if (!(e instanceof ApiError && e.status === 409)) setMessage(e instanceof Error ? e.message : 'Não foi possível importar.');
    }
  };
  return (
    <>
      <div class="cat-toolbar">
        <Button variant="primary" size="sm" onClick={() => setDraft(newDraft())}>
          <PlusIcon />Nova regra
        </Button>
        <IconButton label="Exportar regras (arquivo JSON)" onClick={() => void run(download)} disabled={items.length === 0}>
          <DownloadIcon />
        </IconButton>
        <IconButton label="Importar regras (arquivo JSON)" onClick={() => fileInput.current?.click()}>
          <UploadIcon />
        </IconButton>
        <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; (e.currentTarget as HTMLInputElement).value = ''; if (f) void upload(f); }} />
        <Info
          label="Como as regras funcionam"
          tip={'Uma regra define a categoria de todas as transações que combinam com as condições.\nA que está mais acima vale primeiro, e a primeira que combina ganha. Arraste para mudar a ordem.\nSua escolha numa transação e o atalho "aplicar a todas com a mesma descrição" valem mais que as regras.\nPagamentos de fatura e transferências entre contas suas continuam fora dos gastos, a não ser que a regra use uma dessas categorias.'}
        />
      </div>
      {message && <div class="note">{message}</div>}
      {suggestions.data && suggestions.data.items.length > 0 && !draft && (
        <section class="panel">
          <div class="panel-head">
            <h2>Regras sugeridas</h2>
            <Info label="Sobre as regras sugeridas" tip={'Estabelecimentos em que quase todas as transações têm a mesma categoria.\nUma regra mantém assim, acerta as que destoam e já cobre o próximo texto que o banco inventar para o mesmo lugar. Achadas contando, sem usar IA.'} />
          </div>
          <ul class="mini-grid wide">
            {suggestions.data.items.map((s) => (
              <li key={s.merchant} class="suggestion">
                <div class="grow">
                  <div class="clip">
                    {s.merchant} → {s.category}
                  </div>
                  <div class="muted">
                    {count(s.count)} {plural(s.count, 'transação', 'transações')}, {s.descriptions} {s.descriptions === 1 ? 'texto' : 'textos'} diferentes
                    {s.differing > 0 ? ` · ${s.differing} em outra categoria` : ''}
                  </div>
                </div>
                <div class="links" data-no-nav>
                  <button class="primary small" onClick={() => void run(() => api.acceptRuleSuggestion(s.merchant, s.category))}>
                    Criar regra
                  </button>
                  <IconButton label="Dispensar sugestão" onClick={() => void run(() => api.dismissRuleSuggestion(s.merchant))}>
                    <XIcon />
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {draft && <RuleEditor draft={draft} setDraft={setDraft} categories={categories.data?.items ?? []} hidden={hidden} onCancel={() => setDraft(null)} onSaved={() => { setDraft(null); rules.reload(); }} />}
      <section class="panel">
        <div class="panel-head">
          <h2>Regras ({items.length})</h2>
          {items.length > 0 && (
            <span class="icon-row">
              <IconButton label="Expandir tudo" onClick={() => setOpened(new Set(allKeys))}>
                <ExpandIcon />
              </IconButton>
              <IconButton label="Recolher tudo" onClick={() => setOpened(new Set())}>
                <CollapseIcon />
              </IconButton>
            </span>
          )}
        </div>
        {items.length === 0 ? (
          <div class="empty">Nenhuma regra ainda. Crie uma, por exemplo “descrição contém uber” vai para Transporte por aplicativo.</div>
        ) : (
          <>
            <ul class="rule-tree">
              {tree.map((g) => (
                <li key={g.name} class="tree-node">
                  <button class="tree-head" aria-expanded={isOpen(`g:${g.name}`)} onClick={() => toggle(`g:${g.name}`)}>
                    <span class={isOpen(`g:${g.name}`) ? 'tree-caret' : 'tree-caret closed'}><ChevronDownIcon /></span>
                    <strong class="grow clip">{g.name}</strong>
                    <span class="muted tree-meta">{treeSummary(g.count, g.matches)}</span>
                  </button>
                  {isOpen(`g:${g.name}`) && (
                    <ul class="tree-children">
                      {g.cats.map((c) => (
                        <li key={c.category} class="tree-node">
                          <button class="tree-head" aria-expanded={isOpen(`c:${c.category}`)} onClick={() => toggle(`c:${c.category}`)}>
                            <span class={isOpen(`c:${c.category}`) ? 'tree-caret' : 'tree-caret closed'}><ChevronDownIcon /></span>
                            <span class="grow clip">{c.category}</span>
                            <span class="muted tree-meta">{treeSummary(c.list.length, c.list.reduce((n, r) => n + r.matches, 0))}</span>
                          </button>
                          {isOpen(`c:${c.category}`) && (
                            <ul class="rule-list">
                              {c.list.map((r, k) => (
                                <li key={r.id} class={`${r.active ? 'rule' : 'rule off'}${dnd.over === String(r.id) ? ' drop-over' : ''}`} {...dnd.drag(r.id)} {...dnd.drop(String(r.id))}>
                                  <span class="cat-grip" aria-hidden="true">
                                    <GripIcon />
                                  </span>
                                  <span class="rule-n muted" data-tip="Ordem entre todas as regras: a menor vale primeiro">{position.get(r.id)}</span>
                                  <div class="grow">
                                    <div class="clip">
                                      <strong>{r.name}</strong> {!r.active && <span class="badge muted">desligada</span>}
                                    </div>
                                    <div class="muted rule-desc">
                                      {describe(r.conditions)} · {count(r.matches)} {plural(r.matches, 'transação', 'transações')}
                                    </div>
                                  </div>
                                  <div class="icon-row" data-no-nav>
                                    <span class="rule-move">
                                      <IconButton label="Subir" onClick={() => moveTo(r.id, c.list[k - 1]!.id)} disabled={k === 0}>
                                        <ChevronUpIcon />
                                      </IconButton>
                                      <IconButton label="Descer" onClick={() => moveTo(r.id, c.list[k + 1]!.id)} disabled={k === c.list.length - 1}>
                                        <ChevronDownIcon />
                                      </IconButton>
                                    </span>
                                    <IconButton label={r.active ? 'Desligar' : 'Ligar'} onClick={() => void run(() => api.setRuleActive(r.id, !r.active))}>
                                      {r.active ? <EyeIcon /> : <EyeOffIcon />}
                                    </IconButton>
                                    <IconButton label="Editar" onClick={() => setDraft({ id: r.id, name: r.name, active: r.active, match: r.conditions.match, items: structuredClone(r.conditions.items) as Item[], category: r.actions.category })}>
                                      <PencilIcon />
                                    </IconButton>
                                    <IconButton label="Excluir" onClick={() => window.confirm(`Excluir a regra “${r.name}”?`) && void run(() => api.deleteRuleById(r.id))}>
                                      <TrashIcon />
                                    </IconButton>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {categories.data && categories.data.rules.length > 0 && (
        <section class="panel">
          <div class="panel-head">
            <h2>Atalhos por descrição ({categories.data.rules.length})</h2>
            <Info label="Sobre os atalhos" tip={'Criados ao marcar "Aplicar a todas com a mesma descrição" numa transação.\nCada um vale para um texto exato e passa na frente das regras acima.'} />
          </div>
          <ul class="mini-grid wide">
            {categories.data.rules.map((r) => (
              <li key={r.match}>
                <span class="grow clip">“{r.match}” → {r.category}</span>
                <IconButton label="Remover atalho" onClick={() => void run(async () => { await api.deleteRule(r.match); categories.reload(); })}>
                  <TrashIcon />
                </IconButton>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
