import { AiOptionsCard } from './ai-options.tsx';
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, DownloadIcon, EyeIcon, EyeOffIcon, GripIcon, IconButton, MoreIcon, PencilIcon, PlusIcon, TrashIcon, UndoIcon, XIcon } from '../icons.tsx';
import { ColorPicker } from '../ColorPicker.tsx';
import { useDnd } from '../dnd.ts';
import { Info } from '../Info.tsx';
import { api, ApiError } from '../api.ts';
import { ago, count, dayMonth, plural, signedBrl } from '../format.ts';
import { createPasskey, guessDeviceName, passkeysSupported } from '../passkey.ts';
import { brl } from '../format.ts';
import { accountName, productName } from '../names.ts';
import { useLoad } from '../hooks.ts';
import { useNavOrder } from '../nav.ts';
import { hrefFor, patchParams, type Route } from '../router.ts';
import { CheckList, Go, Loading, Switch } from '../ui.tsx';
import { planLine, resultLine, skippedLine } from '../auvp-tags.ts';
import type { CategoryRow, TagPlanSummary } from '../api.ts';
import { CategorySelect } from '../CategorySelect.tsx';
import { categoryOptions } from '../category-options.ts';
import { Select } from '../Select.tsx';
import { Badge, Button, Field, Panel, Tabs } from '../ds.tsx';
import { ScrollX } from '../ui.tsx';
import { askConfirm } from '../confirm.ts';
import { offerUndo } from '../undo.ts';
import { allPalettes, chooseAccent, choosePalette, colorsOf, customPalettes, deleteCustomPalette, savedAccent, savedPalette, saveCustomPalette, type CustomColors, type CustomPalette } from '../theme.ts';
import { RulesTab } from './rules.tsx';
import { HiddenNotices, StatusPage } from './status.tsx';
import { BillImportPanel } from '../BillImport.tsx';
import { Popover } from '../Popover.tsx';
import { aiResultText, firstFilled, groupTotals, usd } from './settings-logic.ts';

const KIND: Record<string, string> = { checking: 'Conta corrente', savings: 'Poupança', credit_card: 'Cartão de crédito' };

function AccountsTab({ hidden }: { hidden: boolean }) {
  const { data, error, reload } = useLoad(() => api.accounts(), []);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [toggled, setToggled] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const byInstitution = new Map<string, typeof data.items>();
  for (const a of data.items) byInstitution.set(a.institution, [...(byInstitution.get(a.institution) ?? []), a]);
  const markHeldFree = async (id: string, value: boolean, label: string) => {
    setToggleError(null);
    setToggled(null);
    try {
      await api.setHeldFree(id, value);
      setToggled(`${label}: o dinheiro guardado ${value ? 'conta como saldo livre' : 'fica só como investimento'}.`);
      reload();
    } catch (e) {
      setToggleError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  const toggle = async (id: string, value: boolean, label: string) => {
    setToggleError(null);
    setToggled(null);
    try {
      await api.setHidden(id, value);
      reload();
      // Hiding can be reverted, so it is offered back in the undo notice.
      if (value) offerUndo({ message: `${label}: oculta, fora dos totais e das listas.`, undo: () => api.setHidden(id, false).then(reload) });
      else setToggled(`${label}: visível de novo.`);
    } catch (e) {
      setToggleError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  const markInvestment = async (id: string, value: boolean, label: string) => {
    setToggleError(null);
    setToggled(null);
    try {
      await api.setInvestment(id, value);
      setToggled(`${label}: ${value ? 'conta de investimento, as transferências de e para ela contam como aporte e resgate' : 'conta comum de novo'}.`);
      reload();
    } catch (e) {
      setToggleError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  return (
    <>
      <div class="cat-toolbar">
        <h2 class="section-title">Contas e cartões</h2>
        <Info label="Sobre ocultar contas" tip={'O olho de cada linha mostra ou oculta a conta ou o cartão. Os ocultos saem de todos os totais, gráficos e listas.\nOs dados continuam sendo lidos e você pode voltar a mostrá-los aqui.'} />
      </div>
      {toggleError && <div class="error" role="alert">{toggleError}</div>}
      {toggled && <div class="note" role="status">{toggled}</div>}
      <div class="chart-grid">
      {[...byInstitution].map(([institution, list]) => (
        <Panel key={institution} title={productName('', institution) || institution}>
          <ul class="rows acc-rows">
            {list.map((a) => {
              const full = `${a.name}${a.last4 ? ` •••• ${a.last4}` : ''}`;
              return (
                <li key={a.id}>
                  <div class="grow">
                    <div class={a.hidden ? 'muted clip' : 'clip'}>
                      {a.kind === 'credit_card' ? productName(institution, a.name) || 'Cartão' : accountName(institution, a.name, a.kind)}
                      {a.last4 ? ` •••• ${a.last4}` : ''}
                    </div>
                    <div class="muted">
                      {a.investment ? 'Conta de investimento · ' : a.kind === 'credit_card' || accountName(institution, a.name, a.kind) !== (KIND[a.kind] ?? a.kind) ? `${KIND[a.kind] ?? a.kind} · ` : ''}{a.kind === 'credit_card' ? `limite ${brl(a.creditLimit ?? 0, hidden)}` : `saldo ${brl(a.balance, hidden)}`}{a.held > 0 && ` · guardado ${brl(a.held, hidden)}`}
                    </div>
                    {((a.held > 0 && !a.investment) || a.kind !== 'credit_card') && (
                      <div class="acc-options">
                        {a.held > 0 && !a.investment && (
                          <Switch label="Cofrinho livre" ariaLabel={`Cofrinho de ${institution} ${a.name} conta como saldo livre`} title="O dinheiro que o banco guarda fora do saldo (cofrinho) conta como saldo livre além de investimento. Desligue se o resgate não for imediato." checked={a.heldFree} onChange={(next) => void markHeldFree(a.id, next, full)} />
                        )}
                        {a.kind !== 'credit_card' && (
                          <Switch label="Investimento" ariaLabel={`Conta de investimento ${institution} ${a.name}`} title="Transferências de e para uma conta de investimento contam como aporte e resgate." checked={a.investment} onChange={(next) => void markInvestment(a.id, next, full)} />
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    class="icon-btn sm acc-eye"
                    aria-label={`Mostrar ${institution} ${a.name}${a.last4 ? ` final ${a.last4}` : ''} nos totais e nas listas`}
                    aria-pressed={!a.hidden}
                    data-tip={a.hidden ? 'Oculta dos totais e das listas. Toque para mostrar.' : 'Visível nos totais e nas listas. Toque para ocultar.'}
                    onClick={() => void toggle(a.id, !a.hidden, full)}
                  >
                    {a.hidden ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>
      ))}
      </div>
    </>
  );
}

/** How much a category took in: spending as it is, and a category that received more than it spent in green with a plus. */
function CategoryAmount({ cents, hidden }: { cents: number; hidden: boolean }) {
  return cents < 0 ? <span class="amount good-text">{signedBrl(-cents, hidden)}</span> : <span class="amount">{brl(cents, hidden)}</span>;
}


/** One group of categories: a drop target for categories, with its own rename and dissolve buttons. */
function GroupCard({ group, items, hidden, dnd, run, row }: { group: string; items: CategoryRow[]; hidden: boolean; dnd: ReturnType<typeof useDnd<string>>; run: (work: () => Promise<unknown>) => Promise<void>; row: (c: CategoryRow) => ComponentChildren }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const label = group === '' ? 'Sem grupo' : group;
  const { spent, earned } = groupTotals(items);
  return (
    <Panel
      class={dnd.over === group ? 'cat-group drop-over' : 'cat-group'}
      {...dnd.drop(group)}
      head={
        renaming === null ? <h2 class="clip">{label}</h2> : (
          <form
            class="recat"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api.saveGroup(group, renaming.trim(), items.map((c) => c.name));
                setRenaming(null);
              });
            }}
          >
            <input aria-label="Novo nome do grupo" value={renaming} maxLength={60} onInput={(e) => setRenaming((e.currentTarget as HTMLInputElement).value)} />
            <IconButton label="Salvar" onClick={() => void run(async () => { await api.saveGroup(group, renaming.trim(), items.map((c) => c.name)); setRenaming(null); })} disabled={renaming.trim() === ''}>
              <CheckIcon />
            </IconButton>
            <IconButton label="Cancelar" onClick={() => setRenaming(null)}>
              <XIcon />
            </IconButton>
          </form>
        )
      }
      actions={
        <span class="icon-row">
          <span class="cat-total muted" data-tip="Gasto líquido do grupo: o que saiu menos o que entrou nas categorias que gastaram mais do que receberam.">{brl(spent, hidden)}</span>
          {earned > 0 && <span class="cat-total good-text" data-tip="Entrou mais do que saiu nestas categorias, como a renda.">{signedBrl(earned, hidden)}</span>}
          {group !== '' && renaming === null && (
            <>
              <IconButton label="Renomear grupo" onClick={() => setRenaming(group)}>
                <PencilIcon />
              </IconButton>
              <IconButton label="Excluir grupo" onClick={() => void askConfirm({ message: `Excluir o grupo “${group}”? As categorias dele ficam sem grupo e o orçamento do grupo sai de todos os meses.`, action: 'Excluir', danger: true }).then((ok) => { if (ok) void run(() => api.deleteGroup(group)); })}>
                <TrashIcon />
              </IconButton>
            </>
          )}
        </span>
      }
    >
      {items.length === 0 ? <div class="muted cat-empty">Arraste categorias para cá.</div> : <ul class="rows cat-list">{items.map(row)}</ul>}
    </Panel>
  );
}

function CategoriesTab({ hidden }: { hidden: boolean }) {
  const { data, error, reload } = useLoad(() => api.categories(), []);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  // A category dropped on the "new group" card waits here for the group's name.
  const [grouping, setGrouping] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setMessage(null);
    try {
      await work();
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  // The rule covers the next transactions that come with the source name. Joining the name covers the ones already here, even when a choice of yours or a shortcut on a description beats the rule.
  const mapOrphan = async (from: string, to: string) => {
    await api.saveRule({ name: `Fonte: ${from}`, autoName: true, active: true, conditions: { match: 'all', items: [{ field: 'sourceLabel', operator: 'equals', value: from }] }, actions: { category: to } });
    try {
      await api.renameCategory(from, to);
    } catch (e) {
      throw new Error(`A regra foi criada, mas "${from}" não pôde ser juntada a "${to}": ${e instanceof Error ? e.message : 'erro'}`);
    }
  };
  const dnd = useDnd<string>((category, target) => {
    if (target === '@new') {
      setGrouping(category);
      setGroupName('');
      return;
    }
    const current = data?.items.find((c) => c.name === category)?.parent ?? '';
    if (current !== target) void run(() => api.setCategoryParent(category, target === '' ? null : target));
  });
  // Where the transactions of a deleted category go is picked in the confirmation; empty leaves them uncategorized.
  const remove = async (c: CategoryRow) => {
    let to = '';
    const ok = await askConfirm({
      message: `Excluir a categoria “${c.name}”? Escolha para onde vão as transações dela. Dá para desfazer em Renomeadas e excluídas.`,
      action: 'Excluir',
      danger: true,
      choice: { label: 'Para onde vão as transações', emptyLabel: 'Ficam sem categoria', options: categoryOptions((data?.items ?? []).filter((x) => x.name !== c.name && !x.fromSource)), onChange: (value) => { to = value; } },
    });
    if (ok) await run(() => api.deleteCategory(c.name, to));
  };
  const propose = async () => {
    setAsking(true);
    setAsked(null);
    await run(async () => {
      const reply = await api.runAi({ scope: 'categories' });
      setAsked(reply.stoppedBy === 'budget' ? 'O orçamento da IA deste mês acabou.' : reply.stoppedBy === 'error' ? 'A IA não respondeu. Tente de novo.' : reply.suggested === 0 ? 'Nenhuma categoria nova a propor.' : null);
    });
    setAsking(false);
  };
  if (!data) return <Loading error={error} />;
  const groups = [...new Set(data.items.map((c) => c.parent).filter((g): g is string => g !== null))];
  const orphans = data.items.filter((c) => c.fromSource);
  const placed = data.items.filter((c) => !c.fromSource);
  const byGroup = new Map<string, CategoryRow[]>(groups.map((g) => [g, []]));
  byGroup.set('', []);
  for (const c of placed) byGroup.get(c.parent ?? '')!.push(c);
  // Used categories first, biggest first; the ones with no transactions go last.
  const sorted = (list: CategoryRow[]) => [...list].sort((a, b) => (b.count > 0 ? 1 : 0) - (a.count > 0 ? 1 : 0) || b.amount - a.amount || a.name.localeCompare(b.name));
  const weight = (g: string) => byGroup.get(g)!.reduce((sum, c) => sum + c.amount, 0);
  const order = groups.sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
  const row = (c: CategoryRow) => (
    <li key={c.name} class={c.count === 0 ? 'cat-item unused' : 'cat-item'} {...dnd.drag(c.name)}>
      <span class="cat-grip" aria-hidden="true">
        <GripIcon />
      </span>
      <div class="grow cat-main">
        <div class="cat-name">
          <Go class="clip" page="transactions" params={{ category: c.name }}>
            {c.name}
          </Go>
          {c.custom && <span class="cat-dot" role="img" aria-label="Categoria sua" data-tip="Categoria sua" />}
        </div>
        {c.count > 0 && <div class="muted cat-count">{count(c.count)} {plural(c.count, 'transação', 'transações')}</div>}
      </div>
      {c.count > 0 && <CategoryAmount cents={c.amount} hidden={hidden} />}
      <Popover menu align="right" class="icon-btn sm" label={`Ações de ${c.name}`} tip="Renomear, mover ou excluir" trigger={<MoreIcon />}>
        {(close) => (
          <div class="menu" role="menu" aria-label={`Ações de ${c.name}`}>
            <button type="button" role="menuitem" class="menu-item" onClick={() => { close(); setEditing(editing === c.name ? null : c.name); setNewName(c.name); }}>
              Renomear ou mover
            </button>
            <button type="button" role="menuitem" class="menu-item" onClick={() => { close(); void remove(c); }}>
              Excluir categoria
            </button>
          </div>
        )}
      </Popover>
      {editing === c.name && (
        <div class="cat-edit">
          <form
            class="recat"
            onSubmit={async (e) => {
              e.preventDefault();
              const target = newName.trim();
              if (data.items.some((x) => x.name === target) && !(await askConfirm({ message: `Juntar “${c.name}” em “${target}”? As transações passam para “${target}”. Dá para desfazer em Renomeadas e excluídas.`, action: 'Juntar', danger: true }))) return;
              void run(async () => {
                await api.renameCategory(c.name, newName);
                setEditing(null);
              });
            }}
          >
            <input list="category-names" aria-label={`Novo nome de ${c.name}`} value={newName} maxLength={60} onInput={(e) => setNewName((e.currentTarget as HTMLInputElement).value)} />
            <Button type="submit" variant="primary" size="sm" disabled={newName.trim() === '' || newName.trim() === c.name}>
              {data.items.some((x) => x.name === newName.trim()) ? 'Juntar' : 'Renomear'}
            </Button>
          </form>
          <Select
            ariaLabel={`Grupo de ${c.name}`}
            value={c.parent ?? ''}
            emptyLabel="Sem grupo"
            creatable
            placeholder="Sem grupo"
            options={groups.map((g) => ({ value: g, label: g }))}
            onChange={(value) => void run(() => api.setCategoryParent(c.name, value === '' ? null : value))}
          />
        </div>
      )}
    </li>
  );
  return (
    <>
      <div class="cat-toolbar">
        <form
          class="recat"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.addCategory(name);
              setName('');
            });
          }}
        >
          <input placeholder="Nova categoria" value={name} maxLength={60} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          <Button type="submit" variant="primary" size="sm" disabled={name.trim() === ''}>
            Criar
          </Button>
        </form>
        <Info label="Como a categoria é definida" tip={'A categoria de uma transação vem, nesta ordem, de: sua escolha na transação, uma regra (aba Regras), o que a fonte diz (traduzido para as categorias abaixo) e a IA.\nOs grupos só servem para somar nos gráficos e no orçamento.\nArraste uma categoria para outro grupo para movê-la.\nOs valores são o gasto líquido (o que saiu menos o que entrou). Em verde, com +, ficam as categorias que receberam mais do que gastaram, como a renda; o total de cada grupo mostra o gasto e, à parte, o que entrou.'} />
      </div>
      {message && <div class="error" role="alert">{message}</div>}
      <Panel
        title="Categorias novas sugeridas pela IA"
        actions={
          <span class="icon-row">
            <Info label="Sobre as sugestões de categoria" tip={'A IA olha as transações recentes sem categoria ou em "Outros" e propõe categorias novas. Nada é criado sem você aceitar. Ao aceitar, as transações de exemplo e as de mesma descrição passam para a categoria.\nUsa o orçamento da IA.'} />
            <Button size="sm" disabled={asking} onClick={() => void propose()}>
              {asking ? 'Pedindo...' : 'Pedir sugestões'}
            </Button>
          </span>
        }
      >
        {asked && <div class="note" role="status">{asked}</div>}
        {data.proposals.length === 0 ? (
          <div class="muted">Nenhuma sugestão esperando.</div>
        ) : (
          <ul class="rows tall">
            {data.proposals.map((p) => (
              <li key={p.name}>
                <div class="grow">
                  <div class="clip">
                    {p.name} <span class="muted">· {count(p.count)} {plural(p.count, 'transação', 'transações')}</span>
                  </div>
                  {p.examples.map((t) => (
                    <div key={t.id} class="muted clip">
                      {dayMonth(t.occurredAt)} · {t.description} · {signedBrl(t.amount, hidden)}
                    </div>
                  ))}
                </div>
                <IconButton label={`Aceitar ${p.name}`} onClick={() => void run(() => api.decideProposal(p.name, true))}>
                  <CheckIcon />
                </IconButton>
                <IconButton label={`Recusar ${p.name}`} onClick={() => void run(() => api.decideProposal(p.name, false))}>
                  <XIcon />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {orphans.length > 0 && (
        <Panel title={`Sem equivalente (${orphans.length})`} actions={<Info label="Sobre os nomes sem equivalente" tip={'Nomes que o banco ou o Meu Pluggy mandou e que não são uma categoria nossa nem sua.\nEscolha para onde cada um vai: o app cria uma regra "categoria da fonte é X" e todas as transações com esse nome mudam de uma vez.'} />}>
          <ul class="mini-grid wide cat-orphans">
            {orphans.map((c) => (
              <li key={c.name}>
                <Go class="grow clip" page="transactions" params={{ category: c.name }}>
                  {c.name}
                </Go>
                <span class="muted nowrap">{c.count}</span>
                <span>{brl(c.amount, hidden)}</span>
                <IconButton label={`Excluir ${c.name}`} onClick={() => void remove(c)}>
                  <TrashIcon />
                </IconButton>
                <CategorySelect
                  ariaLabel={`Mapear ${c.name} para`}
                  placeholder="Mapear para..."
                  value=""
                  categories={placed}
                  onChange={(category) => category !== '' && void run(() => mapOrphan(c.name, category))}
                />
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div class="cat-groups masonry">
        {order.map((g) => (
          <GroupCard key={g} group={g} items={sorted(byGroup.get(g)!)} hidden={hidden} dnd={dnd} run={run} row={row} />
        ))}
        <GroupCard group="" items={sorted(byGroup.get('')!)} hidden={hidden} dnd={dnd} run={run} row={row} />
        <Panel class={dnd.over === '@new' ? 'cat-group cat-new drop-over' : 'cat-group cat-new'} {...dnd.drop('@new')}>
          {grouping === null ? (
            <div class="muted cat-empty">Solte uma categoria aqui para criar um grupo novo.</div>
          ) : (
            <form
              class="recat"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await api.saveGroup(null, groupName.trim(), [grouping]);
                  setGrouping(null);
                });
              }}
            >
              <input aria-label={`Nome do grupo para ${grouping}`} placeholder={`Nome do grupo de ${grouping}`} value={groupName} maxLength={60} onInput={(e) => setGroupName((e.currentTarget as HTMLInputElement).value)} />
              <Button type="submit" variant="primary" size="sm" disabled={groupName.trim() === ''}>
                Criar
              </Button>
              <IconButton label="Cancelar" onClick={() => setGrouping(null)}>
                <XIcon />
              </IconButton>
            </form>
          )}
        </Panel>
      </div>
      <datalist id="category-names">
        {data.items.map((x) => (
          <option key={x.name} value={x.name} />
        ))}
      </datalist>
      {data.aliases.length > 0 && (
        <Panel>
          <details class="alias-details">
            <summary>
              <h2>Renomeadas e excluídas ({data.aliases.length})</h2>
            </summary>
            <ul class="rows alias-list">
              {data.aliases.map((a) => (
                <li key={a.from}>
                  <span class="grow clip">
                    {a.from} → {a.to || 'excluída'}
                  </span>
                  <IconButton label={`Desfazer a troca de ${a.from}`} onClick={() => void run(() => api.undoRenameCategory(a.from))}>
                    <UndoIcon />
                  </IconButton>
                </li>
              ))}
            </ul>
          </details>
        </Panel>
      )}
    </>
  );
}

function SecurityTab({ now }: { now: Date }) {
  const { data, error, reload } = useLoad(() => api.security(), []);
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState(guessDeviceName());
  if (!data) return <Loading error={error} />;
  const full = data.strength !== 'device';
  const run = async (work: () => Promise<unknown>, done?: string) => {
    setMessage(null);
    try {
      await work();
      reload();
      if (done) setMessage(done);
    } catch (e) {
      if (e instanceof ApiError && e.message === 'reauth_required') setMessage('Para mexer nisso, entre de novo com a senha e o código ou com uma passkey (use "Sair" e entre).');
      else if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')) setMessage('A criação da passkey foi cancelada.');
      else if (e instanceof DOMException && e.name === 'InvalidStateError') setMessage('Este aparelho já tem uma passkey para este site.');
      else setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  const addPasskey = () =>
    run(async () => {
      const credential = await createPasskey(await api.passkeyRegisterOptions());
      await api.registerPasskey(credential, name);
    }, 'Passkey criada. Na próxima vez, use "Entrar com passkey".');
  const here = data.devices.find((d) => d.current);
  return (
    <>
      {!full && (
        <div class="note">
          Você entrou por um aparelho confiável. <Info label="Como liberar as mudanças" tip="Para criar ou excluir passkeys e aparelhos, saia e entre de novo com a senha e o código ou com uma passkey." />
        </div>
      )}
      <div class="data-grid">
      <Panel title="Passkeys" actions={<Info label="Sobre as passkeys" tip={'Entrar com a biometria do aparelho (Touch ID, impressão digital do celular, Windows Hello) ou PIN, sem digitar senha.\nFicam no gerenciador do navegador ou do sistema (iCloud, Google), então uma passkey criada no Mac pode valer no Chrome do celular logado na mesma conta.\nExcluir aqui tira só o registro do servidor. Exclua também a passkey no gerenciador do aparelho, se quiser.'} />}>
        {!data.passkeysAvailable || !passkeysSupported() ? (
          <div class="note">{data.passkeysAvailable ? 'Este navegador não oferece passkeys.' : 'Passkeys ainda não foram ligadas no servidor (falta PUBLIC_ORIGIN com https).'}</div>
        ) : (
          <div class="recat">
            <input value={name} maxLength={40} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} aria-label="Nome do aparelho" />
            <Button variant="primary" disabled={!full} onClick={() => void addPasskey()}>
              Criar passkey neste aparelho
            </Button>
          </div>
        )}
        <ul class="rows tall">
          {data.passkeys.length === 0 && <li class="muted">Nenhuma passkey criada.</li>}
          {data.passkeys.map((p) => (
            <li key={p.id}>
              <div class="grow">
                <div>{p.name}</div>
                <div class="muted">criada {ago(p.createdAt, now)} · {p.lastUsedAt ? `usada ${ago(p.lastUsedAt, now)}` : 'nunca usada'}</div>
              </div>
              <IconButton label="Excluir passkey" disabled={!full} onClick={() => void askConfirm({ message: `Excluir a passkey “${p.name}”? Ela deixa de entrar no app.`, action: 'Excluir', danger: true }).then((ok) => { if (ok) void run(() => api.deletePasskey(p.id)); })}>
                <TrashIcon />
              </IconButton>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Aparelhos confiáveis" actions={<Info label="Sobre os aparelhos confiáveis" tip={'Um aparelho confiável fica conectado por até 30 dias sem uso (e no máximo 90 dias desde que foi marcado), sem pedir senha de novo.\nMarque só aparelhos seus. "Sair" tira o aparelho da lista.'} />}>
        {!here && (
          <div class="recat">
            <Button disabled={!full} onClick={() => void run(() => api.trustDevice(guessDeviceName()), 'Este aparelho agora é confiável.')}>
              Confiar neste aparelho ({guessDeviceName()})
            </Button>
          </div>
        )}
        <ul class="rows tall">
          {data.devices.length === 0 && <li class="muted">Nenhum aparelho confiável.</li>}
          {data.devices.map((d) => (
            <li key={d.id}>
              <div class="grow">
                <div>
                  {d.name} {d.current && <Badge tone="info">este aparelho</Badge>}
                </div>
                <div class="muted">usado {ago(d.lastUsedAt, now)} · vale até {d.expiresAt.slice(0, 10).split('-').reverse().join('/')}</div>
              </div>
              <IconButton label="Remover este aparelho" disabled={!full} onClick={() => void askConfirm({ message: `Remover “${d.name}” dos aparelhos confiáveis? Nele, o app volta a pedir a senha.`, action: 'Remover', danger: true }).then((ok) => { if (ok) void run(() => api.forgetDevice(d.id)); })}>
                <TrashIcon />
              </IconButton>
            </li>
          ))}
        </ul>
      </Panel>
      </div>
      {message && <div class="note" role="status">{message}</div>}
    </>
  );
}

const CONFIDENCE: Record<string, string> = { high: 'alta', medium: 'média', low: 'baixa' };

const DECISION_ORDER = ['applied', 'accepted', 'rejected', 'skipped'] as const;

const DECISION_LABEL: Record<string, string> = { applied: 'Aplicadas pela IA', accepted: 'Aceitas por você', rejected: 'Recusadas', skipped: 'Sem palpite' };

function DecisionsPanel() {
  // Opens on the first list that has something; until the counts arrive it asks for the first one.
  const [chosen, setChosen] = useState<string | null>(null);
  const status = chosen ?? 'applied';
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useLoad(() => api.decisions(status, q), [status, q]);
  const categories = useLoad(() => api.categories(), []);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (chosen === null && data) setChosen(firstFilled(data.counts, DECISION_ORDER, 'applied'));
  }, [data, chosen]);
  useEffect(() => {
    const timer = setTimeout(() => setQ(text), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const run = async (work: () => Promise<unknown>, done?: string) => {
    setMessage(null);
    try {
      await work();
      reload();
      if (done) setMessage(done);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  const reset = (statuses: string[] | 'all', message: string) =>
    void askConfirm({ message, action: 'Esquecer', danger: true }).then((ok) => { if (ok) void run(() => api.resetDecisions(statuses).then((r) => setMessage(`${r.reset} decisões esquecidas.`))); });
  return (
    <Panel title="Decisões anteriores" actions={<Info label="Sobre as decisões" tip="O que a IA aplicou sozinha e o que você aceitou ou recusou. Dá para mudar de ideia em cada uma ou limpar em massa. O que for esquecido volta a ser perguntado na próxima rodada." />}>
      <Tabs value={status} onChange={setChosen} items={DECISION_ORDER.map((s) => ({ id: s as string, label: `${DECISION_LABEL[s]}${data ? ` (${data.counts[s]})` : ''}` }))} />
      <input class="search" placeholder="Buscar por descrição ou categoria" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
      {!data || loading ? (
        <Loading error={error} />
      ) : data.items.length === 0 ? (
        <div class="empty">Nada nesta lista.</div>
      ) : (
        <ul class="rows tall">
          {data.items.map((d) => (
            <li key={d.key} class="suggestion">
              <div class="grow">
                <div class="clip">{d.sample}</div>
                <div class="muted">
                  {count(d.count)} {plural(d.count, 'transação', 'transações')} · {d.status === 'accepted' && d.rule ? `sua regra: ${d.rule}` : `IA: ${d.category}`}
                  {d.sourceCategory ? ` · a fonte diz: ${d.sourceCategory}` : ''}
                </div>
              </div>
              {d.status !== 'skipped' && d.status !== 'rejected' && (
                <CategorySelect value={choice[d.key] ?? d.rule ?? d.category} categories={categories.data?.items} onChange={(value) => setChoice({ ...choice, [d.key]: value })} />
              )}
              <div class="links" data-no-nav>
                {d.status === 'applied' && (
                  <>
                    <IconButton label="Confirmar" onClick={() => void run(() => api.decide(d.key, 'accept', choice[d.key] ?? d.category))}>
                      <CheckIcon />
                    </IconButton>
                    <IconButton label="Voltar à fonte" onClick={() => void run(() => api.decide(d.key, 'reject'))}>
                      <UndoIcon />
                    </IconButton>
                  </>
                )}
                {d.status === 'accepted' && (
                  <>
                    <IconButton label="Trocar a categoria" onClick={() => void run(() => api.decide(d.key, 'accept', choice[d.key] ?? d.rule ?? d.category))}>
                      <CheckIcon />
                    </IconButton>
                    <IconButton label="Desfazer" onClick={() => void run(() => api.decide(d.key, 'reset'))}>
                      <UndoIcon />
                    </IconButton>
                  </>
                )}
                {(d.status === 'rejected' || d.status === 'skipped') && (
                  <IconButton label="Perguntar de novo" onClick={() => void run(() => api.decide(d.key, 'reset'))}>
                    <UndoIcon />
                  </IconButton>
                )}
                {d.sampleTransactionId && (
                  <IconButton label="Ver a transação" onClick={() => patchParams({ tx: d.sampleTransactionId })}>
                    <ArrowRightIcon />
                  </IconButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div class="actions danger-row">
        <Button variant="danger" size="sm" onClick={() => reset(['applied', 'skipped', 'suggested'], 'Esquecer tudo o que a IA aplicou, sugeriu ou deixou sem palpite?')}>
          Esquecer o que a IA decidiu
        </Button>
        <Button variant="danger" size="sm" onClick={() => reset(['accepted', 'rejected'], 'Esquecer as suas respostas e excluir as regras criadas ao aceitar sugestões?')}>
          Esquecer minhas respostas
        </Button>
        <Button variant="danger" size="sm" onClick={() => reset('all', 'Esquecer todas as decisões da IA e excluir as regras criadas ao aceitar sugestões?')}>
          Resetar tudo
        </Button>
      </div>
      {message && <div class="note" role="status">{message}</div>}
    </Panel>
  );
}

function AiTab({ now }: { now: Date }) {
  const { data, error, reload } = useLoad(() => api.ai(), []);
  const categories = useLoad(() => api.categories(), []);
  const [message, setMessage] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const run = async (work: () => Promise<unknown>) => {
    setMessage(null);
    try {
      await work();
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  const { job } = data;
  // A change in bulk by the AI waits for a confirmation above 20 items.
  const acceptAll = async () => {
    const many = data.suggestions.filter((s) => s.confidence === 'medium').length;
    if (many > 20 && !(await askConfirm({ message: `Aceitar as ${count(many)} sugestões de confiança média da IA?`, action: 'Aplicar' }))) return;
    await run(() => api.acceptAllAi());
  };
  const runAi = async (scope: 'pending' | 'all') => {
    if (scope === 'all' && !(await askConfirm({ message: 'Esquecer as respostas da IA e perguntar tudo de novo, gastando do orçamento do mês? O que você aceitou ou rejeitou fica.', action: 'Reanalisar', danger: true }))) return;
    setBusy(true);
    setRunning('A IA está trabalhando…');
    try {
      const r = await api.runAi({ scope });
      setRunning(r.asked === 0 && !r.stoppedBy ? 'Nada novo para perguntar.' : `${count(r.asked)} perguntadas, ${count(r.applied)} aplicadas, ${count(r.suggested)} para você decidir, custo ${usd(r.costUsd)}${r.stoppedBy === 'budget' ? ' (parou: orçamento do mês)' : r.stoppedBy === 'error' ? ' (parou: erro do modelo)' : ''}.`);
      reload();
    } catch (e) {
      setRunning(e instanceof Error ? e.message : 'Não foi possível concluir.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Panel
        title="Categorização automática"
        actions={
          <Info
            label="O que o modelo recebe"
            tip={'O modelo recebe o texto da descrição, o sentido (entrou ou saiu), o banco e o tipo da conta, os rótulos da fonte, o código do estabelecimento (MCC), quantas vezes e em quantos meses o texto aparece, uma faixa de valor (nunca o valor), a parcela e a forma (Pix, TED, boleto).\nTambém recebe como você categorizou textos parecidos (até 40) e as respostas que você rejeitou (até 15).\nCategorias que você escolher ou regras que você criar sempre valem mais que a IA, e sugestões de confiança média ou baixa só valem depois que você aceita.'}
          />
        }
      >
        <div class="tile-grid">
          <div class="tile">
            <span class="muted">Situação</span>
            <strong>{job.enabled ? 'ligada' : 'desligada'}</strong>
            <span class="muted clip">{job.enabled ? job.model : 'ligue em Opções da IA; precisa da chave da OpenRouter no servidor'}</span>
          </div>
          <div class="tile">
            <span class="muted">Última execução</span>
            <strong data-tip={job.lastRunAt ? new Date(job.lastRunAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : undefined}>{job.lastRunAt ? ago(job.lastRunAt, now) : 'nunca'}</strong>
            <span class="muted clip" data-tip={aiResultText(job.lastResult) ?? undefined}>{aiResultText(job.lastResult) ?? ''}</span>
          </div>
          <div class="tile">
            <span class="muted">
              Gasto no mês{' '}
              <Info
                label="De onde vem o gasto"
                tip={`O app registrou ${usd(data.recordedThisMonth)} em respostas.\n${data.keyThisMonth ? `A chave soma ${usd(data.keyThisMonth.usd)} no OpenRouter (lido às ${data.keyThisMonth.at.slice(11, 16)} UTC), o que inclui testes e avaliações feitos com a mesma chave. O limite vale para o maior dos dois.` : 'A leitura do total da chave no OpenRouter ainda não aconteceu; ela roda a cada 10 minutos.'}`}
              />
            </span>
            <strong>{usd(data.spentThisMonth)}</strong>
            <span class="muted">{data.monthlyBudget !== null ? `de ${usd(data.monthlyBudget)}` : 'sem limite'}</span>
          </div>
          <div class="tile">
            <span class="muted">
              Descrições decididas{' '}
              <Info
                label="Quem decidiu cada descrição"
                tip={`Das ${data.coverage.descriptions} descrições diferentes: ${data.coverage.byRule} por sua escolha ou regra, ${data.coverage.bySource} pela tradução do que o banco diz, ${data.coverage.byAi} pela IA, ${data.coverage.waiting} esperando você, ${data.coverage.rejected} que você ou a IA recusou e ${data.coverage.open} ainda sem decisão.\nA IA decide por descrição, não por transação; por isso as sugestões diminuem quando as descrições já têm resposta. Só as ${data.coverage.open} sem decisão entram numa nova rodada.`}
              />
            </span>
            <strong>{count(data.coverage.descriptions - data.coverage.open)} de {count(data.coverage.descriptions)}</strong>
            <span class="muted">{count(data.coverage.byAi)} pela IA</span>
          </div>
        </div>
        <div class="row-head">
          <span class="muted">{running ?? 'Roda sob demanda, além da rodada automática a cada 10 minutos.'}</span>
          <span class="actions">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void runAi('pending')}>
              Rodar agora
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void runAi('all')} data-tip="Esquece as respostas da IA e pergunta tudo de novo. O que você aceitou ou rejeitou fica.">
              Reanalisar tudo
            </Button>
          </span>
        </div>
      </Panel>
      <AiOptionsCard onSaved={reload} />
      {data.suggestions.length === 0 ? (
        <>
          <Panel class="slim" title="Para você decidir (0)">
            <span class="muted">Nenhuma sugestão esperando.</span>
            {message && <span class="error">{message}</span>}
          </Panel>
          <DecisionsPanel />
        </>
      ) : (
      <div class="settings-pair even">
      <Panel>
        <div class="row-head">
          <h2>Para você decidir ({count(data.suggestions.length)})</h2>
          {data.suggestions.some((s) => s.confidence === 'medium') && (
            <Button variant="primary" size="sm" onClick={() => void acceptAll()}>
              Aceitar todas as de confiança média
            </Button>
          )}
        </div>
        <ul class="rows tall">
            {data.suggestions.map((s) => (
              <li key={s.key} class="suggestion">
                <div class="grow">
                  <div class="clip">{s.sample}</div>
                  <div class="muted">
                    {count(s.count)} {plural(s.count, 'transação', 'transações')}{s.sourceCategory ? ` · a fonte diz: ${s.sourceCategory}` : ''} · confiança {CONFIDENCE[s.confidence]}
                  </div>
                </div>
                <CategorySelect value={choice[s.key] ?? s.category} categories={categories.data?.items} onChange={(value) => setChoice({ ...choice, [s.key]: value })} />
                <div class="links" data-no-nav>
                  <IconButton label="Aceitar" onClick={() => void run(() => api.acceptAi(s.key, choice[s.key] ?? s.category))}>
                    <CheckIcon />
                  </IconButton>
                  <IconButton label="Recusar" onClick={() => void run(() => api.rejectAi(s.key))}>
                    <XIcon />
                  </IconButton>
                  {s.sampleTransactionId && (
                    <IconButton label="Ver a transação" onClick={() => patchParams({ tx: s.sampleTransactionId })}>
                      <ArrowRightIcon />
                    </IconButton>
                  )}
                </div>
              </li>
            ))}
        </ul>
        {message && <div class="error">{message}</div>}
      </Panel>
      <DecisionsPanel />
      </div>
      )}
    </>
  );
}

/** Reads everything the source has again and runs it through categorization and conferência, in the background. */
function ResetPanel() {
  const state = useLoad(() => api.resetState(), [], 3_000);
  const [message, setMessage] = useState<string | null>(null);
  const running = state.data?.running === true;
  const start = async (mode: 'soft' | 'hard') => {
    const ok = await askConfirm(
      mode === 'hard'
        ? { message: 'Recomeçar do zero apaga o que o Meu Pluggy não tem mais, depois de uma cópia do banco, e mantém as suas escolhas.', action: 'Recomeçar', danger: true }
        : { message: 'Reler tudo refaz as contas, as conferências e as decisões da IA, e exclui o que a fonte não devolve mais.', action: 'Reler', danger: true },
    );
    if (!ok) return;
    setMessage(null);
    try {
      await api.startReset(mode);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível começar.');
    }
    state.reload();
  };
  if (state.data && !state.data.available) return null;
  return (
    <Panel title="Reler tudo" actions={<Info label="Sobre a releitura" tip={'Lê de novo todas as transações, contas e faturas desde o início dos dados e refaz a reconciliação, a conferência de duplicatas e a categorização.\nReler: a IA refaz o que decidiu sozinha e some o que a fonte não devolve mais, a não ser que sumisse mais da metade de uma vez (parece leitura ruim, e fica um aviso).\nRecomeço completo: depois de uma cópia do banco, some tudo o que a fonte não devolve, sem essa trava.\nSuas escolhas e regras ficam nos dois.'} />}>
      <div class="links">
        <Button size="sm" disabled={running} data-tip="Lê tudo de novo e refaz a categorização" onClick={() => void start('soft')}>
          Reler
        </Button>
        <Button size="sm" disabled={running} data-tip="Reler e remover o que a fonte não devolve, depois de uma cópia do banco" onClick={() => void start('hard')}>
          Recomeço completo
        </Button>
      </div>
      {message && <div class="error">{message}</div>}
      {running && <div class="note" role="status">{state.data?.mode === 'hard' ? 'Recomeço completo' : 'Releitura'}: {state.data?.step ?? 'trabalhando'}…</div>}
      {!running && state.data?.result === 'completed' && <div class="note">Concluído ({state.data.mode === 'hard' ? 'recomeço completo' : 'releitura'}): {state.data.summary}</div>}
      {!running && state.data?.result === 'failed' && <div class="error">Falhou: {state.data.error}{state.data.summary ? ` (antes disso: ${state.data.summary})` : ''}</div>}
    </Panel>
  );
}

/** Writes the app's categories to AUVP as tags, never over a tag the owner put. Shown only when AUVP is configured. */
function AuvpTagsPanel({ hidden, now }: { hidden: boolean; now: Date }) {
  const state = useLoad(() => api.auvpTagsState(), []);
  const [plan, setPlan] = useState<TagPlanSummary | null>(null);
  const [busy, setBusy] = useState<'plan' | 'apply' | 'auto' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const run = async (kind: 'plan' | 'apply' | 'auto', work: () => Promise<void>) => {
    setBusy(kind);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    } finally {
      setBusy(null);
    }
  };
  if (!state.data) return null;
  const total = plan ? plan.tag + plan.retag : 0;
  const preview = () =>
    run('plan', async () => {
      setPlan((await api.auvpTagsPlan()).plan);
    });
  const apply = async () => {
    if (!plan || total === 0) return;
    const ok = await askConfirm({ message: `Aplicar ${total} ${total === 1 ? 'tag' : 'tags'} no AUVP (${plan.tag} em transações sem tag, ${plan.retag} ${plan.retag === 1 ? 'troca' : 'trocas'})? O app não desfaz isso no AUVP.`, action: 'Aplicar' });
    if (!ok) return;
    void run('apply', async () => {
      await api.applyAuvpTags();
      // The plan was made before the writes, so it no longer says what is left.
      setPlan(null);
      state.reload();
    });
  };
  const last = state.data.lastRun;
  return (
    <Panel title="Tags no AUVP" actions={<Info label="Sobre as tags" tip="O app escreve a categoria de cada transação como tag no AUVP, sem mexer em nenhuma tag que você mesmo pôs." />}>
      <div class="links">
        <Button size="sm" disabled={busy !== null} onClick={() => void preview()}>
          {busy === 'plan' ? 'Lendo o AUVP…' : 'Ver o que seria aplicado'}
        </Button>
        <Button variant="primary" size="sm" disabled={busy !== null || !plan || total === 0} onClick={() => void apply()}>
          {busy === 'apply' ? 'Aplicando…' : 'Aplicar agora'}
        </Button>
      </div>
      {plan && (
        <>
          <div class="note" role="status">{planLine(plan)}</div>
          {plan.perTag.length > 0 && (
            <ScrollX stickyFirst>
            <table class="table">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th class="num">Transações</th>
                </tr>
              </thead>
              <tbody>
                {plan.perTag.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}{plan.toCreate.includes(p.name) ? ' (nova)' : ''}</td>
                    <td class="num">{p.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </ScrollX>
          )}
          {plan.sample.length > 0 && (
            <>
              <h3>Exemplos</h3>
              <ul class="rows">
                {plan.sample.map((c, i) => (
                  <li key={i}>
                    <div class="grow">
                      <div>{c.description}</div>
                      <div class="muted">
                        {dayMonth(c.day)} · {brl(c.amount, hidden)} · {c.from ? `${c.from} → ` : 'sem tag → '}{c.to}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {skippedLine(plan.skipped) && <div class="note">{skippedLine(plan.skipped)}</div>}
        </>
      )}
      <Switch
        label="Aplicar sozinho depois de cada leitura"
        checked={state.data.auto}
        onChange={(next) =>
          void run('auto', async () => {
            await api.setAuvpTagsAuto(next);
            state.reload();
          })
        }
      />
      {last && <div class={last.error || last.failedCount > 0 ? 'error' : 'note'}>{resultLine(last, now)}</div>}
      {message && <div class="error" role="alert">{message}</div>}
    </Panel>
  );
}

function DataTab({ hidden, now }: { hidden: boolean; now: Date }) {
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const valid = passphrase.length >= 12 && passphrase === again;
  const download = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const blob = await api.backup(passphrase);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gmf-backup-${new Date().toISOString().slice(0, 10)}.gmfbak`;
      a.click();
      URL.revokeObjectURL(url);
      setPassphrase('');
      setAgain('');
      setMessage('Backup baixado. Guarde a frase-senha: sem ela o arquivo não abre.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível gerar o backup.');
    } finally {
      setBusy(false);
    }
  };
  const version = useLoad(() => api.version(), []);
  const [updating, setUpdating] = useState<string | null>(null);
  const checkForUpdate = async () => {
    const before = version.data?.version;
    setUpdating('Pedindo ao servidor para procurar uma versão nova…');
    try {
      await api.checkForUpdate();
      // A new version restarts the app, so the answer changes (or the request fails for a few seconds) when it arrives.
      for (let i = 0; i < 24; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const now = await api.version().catch(() => null);
        if (now && now.version !== before) {
          version.reload();
          setUpdating(`Atualizado para a versão ${now.version.slice(0, 7)}. Recarregue a página para usar a tela nova.`);
          return;
        }
      }
      setUpdating('Já está na versão mais recente.');
    } catch (e) {
      setUpdating(e instanceof ApiError && e.status === 429 ? 'Pedido recente demais; espere meio minuto.' : e instanceof Error ? e.message : 'Não foi possível pedir a atualização.');
    }
  };
  return (
    <div class="contents">
      <Panel title="Versão" actions={<Info label="Como as versões chegam" tip={'Cada alteração que passa nos testes é publicada sozinha em segundos (aviso do GitHub); a cada 30 minutos o servidor também confere por conta própria.\nSe algo não chegar, o botão manda o servidor procurar uma versão nova agora.'} />}>
        {version.data ? (
          <>
            <div>
              {version.data.version === 'dev' ? (
                'em desenvolvimento'
              ) : (
                <a class="go" href={`https://github.com/franklinclf/gata-molhada-finance/commit/${version.data.version}`} target="_blank" rel="noreferrer noopener">
                  {version.data.version.slice(0, 7)}
                </a>
              )}
              {version.data.startedAt && <span class="muted"> · no ar desde {new Date(version.data.startedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>}
            </div>
            {version.data.canDeploy && (
              <div class="links">
                <Button size="sm" disabled={updating !== null && !updating.startsWith('Atualizado') && !updating.startsWith('Já está')} onClick={() => void checkForUpdate()}>
                  Procurar versão nova agora
                </Button>
              </div>
            )}
            {updating && <div class="note" role="status">{updating}</div>}
          </>
        ) : (
          <Loading error={version.error} />
        )}
      </Panel>
      <ResetPanel />
      <AuvpTagsPanel hidden={hidden} now={now} />
      <BillImportPanel hidden={hidden} />
      <MarketSourcesPanel />
      <Panel
        title="Backup e exportação"
        actions={
          <span class="icon-row">
            <a class="icon-btn sm" href={hrefFor('transactions')} aria-label="Exportar transações em CSV (abre Transações)" data-tip="Exportar transações em CSV (abre Transações)">
              <DownloadIcon />
            </a>
            <Info label="Sobre o backup" tip={'Baixa uma cópia de todo o banco (transações, regras, orçamentos, escolhas suas, login), cifrada com uma frase-senha que só você sabe (AES-256, chave derivada com scrypt).\nPara abrir: pare o app e rode GMF_BACKUP_PASSPHRASE=… npm run restore:backup -- arquivo.gmfbak novo.sqlite. O comando cria um arquivo novo e nunca sobrescreve o banco.\nO botão de seta abre Transações; lá, "Exportar CSV" baixa as transações do filtro da tela, num arquivo que abre no Excel com acentos (separador ; e vírgula decimal).'} />
          </span>
        }
      >
        <div class="pass-pair">
          <input class="search" type="password" autocomplete="new-password" aria-label="Frase-senha do backup" placeholder="Frase-senha (12 ou mais caracteres)" value={passphrase} onInput={(e) => setPassphrase((e.currentTarget as HTMLInputElement).value)} />
          <input class="search" type="password" autocomplete="new-password" aria-label="Repita a frase-senha" placeholder="Repita a frase-senha" value={again} onInput={(e) => setAgain((e.currentTarget as HTMLInputElement).value)} />
        </div>
        {passphrase !== '' && again !== '' && passphrase !== again && <div class="error">As duas frases são diferentes.</div>}
        {message && <div class="note">{message}</div>}
        <div class="links">
          <span data-tip={valid || busy ? undefined : 'Escolha uma frase-senha de 12 ou mais caracteres e repita nos dois campos.'}>
            <Button variant="primary" size="sm" disabled={!valid || busy} onClick={() => void download()}>
              {busy ? 'Gerando…' : 'Baixar backup'}
            </Button>
          </span>
        </div>
      </Panel>
    </div>
  );
}

const SOURCE_NAMES: Record<string, string> = {
  yahoo: 'Cotações: Yahoo Finance', 'b3-cotacao': 'Cotações: B3 (reserva)', 'yahoo-historico': 'Histórico: Yahoo Finance', 'b3-proventos': 'Proventos: B3',
  fundamentus: 'Indicadores: Fundamentus', 'fiis.com.br': 'Indicadores: fiis.com.br (reserva)', cvm: 'Indicadores: CVM (reserva)', tesouro: 'Títulos: Tesouro Transparente',
  'cvm-cadastro': 'Cadastro dos fundos: CVM', fnet: 'Documentos: Fundos.NET', focus: 'Projeções: Focus (Banco Central)',
};
const when = (iso: string): string => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** How each public source of market data has been answering; absent until one was asked. */
function MarketSourcesPanel() {
  const { data } = useLoad(() => api.marketStatus(), []);
  if (!data || data.sources.length === 0) return null;
  return (
    <Panel title="Dados de mercado" actions={<Info label="Sobre os dados de mercado" tip={'Fontes públicas, consultadas só com o código de cada ativo. Uma fonte que falha três vezes seguidas fica de lado por 6 horas; o app usa a reserva e mantém o último valor lido.'} />}>
      <ul class="rows">
        {data.sources.map((s) => (
          <li key={s.source}>
            <span class="grow">{SOURCE_NAMES[s.source] ?? s.source}</span>
            {s.fails > 0 && <Badge tone="warn" tip={`${s.error ?? 'falhou'}${s.failAt ? `, em ${when(s.failAt)}` : ''}`}>falhando</Badge>}
            <span class="muted">{s.okAt ? `lido em ${when(s.okAt)}` : 'nunca lido'}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const COLOR_LABELS: Array<[keyof CustomColors, string]> = [
  ['bg', 'Fundo'],
  ['card', 'Cartões'],
  ['text', 'Texto'],
  ['accent', 'Destaque'],
  ['good', 'Positivo'],
  ['bad', 'Negativo'],
  ['warn', 'Alerta'],
];

/** Color palette of the app, kept in this browser: suggested ones, and ones the owner builds color by color. */
/** The order of the menu sections, by buttons that work on touch and keyboard (the side menu also accepts a drag on a mouse). */
function MenuOrderSection() {
  const order = useNavOrder();
  const dnd = useDnd<string>(order.move);
  return (
    <Panel title="Ordem do menu" actions={<Info label="Sobre a ordem do menu" tip={'Arraste uma seção para mudar a ordem, ou use as setas (úteis no celular).\nVale para o menu lateral e o "Mais" do celular, só neste navegador.'} />}>
      <ol class="menu-order">
        {order.items.map(([id, label], index) => (
          <li key={id} class={dnd.over === id ? 'drop-over' : ''} {...dnd.drag(id)} {...dnd.drop(id)}>
            <span class="cat-grip" aria-hidden="true">
              <GripIcon />
            </span>
            <span class="muted order-n">{index + 1}</span>
            <span class="grow clip">{label}</span>
            <span class="order-moves">
              <IconButton label={`Subir ${label}`} disabled={index === 0} onClick={() => order.shift(id, -1)}>
                <ChevronUpIcon />
              </IconButton>
              <IconButton label={`Descer ${label}`} disabled={index === order.items.length - 1} onClick={() => order.shift(id, 1)}>
                <ChevronDownIcon />
              </IconButton>
            </span>
          </li>
        ))}
      </ol>
      {order.custom && (
        <div class="actions">
          <Button size="sm" onClick={() => order.reset()}>
            Voltar à ordem original
          </Button>
        </div>
      )}
    </Panel>
  );
}

function AppearanceTab() {
  const [palette, setPalette] = useState(savedPalette());
  const [accent, setAccent] = useState(savedAccent());
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState<CustomPalette | null>(null);
  const all = allPalettes();
  void version;
  const pick = (id: string) => {
    choosePalette(id);
    setPalette(id);
    setAccent(null);
  };
  // Every change is painted at once, so the owner sees the result while choosing.
  const edit = (next: CustomPalette) => {
    setDraft(next);
    saveCustomPalette(next);
    pick(next.id);
    setVersion((n) => n + 1);
  };
  // A palette lives in this browser, so it can be put back: no confirmation, an undo notice.
  const removeDraft = (gone: CustomPalette) => {
    const wasAccent = accent;
    deleteCustomPalette(gone.id);
    setPalette(savedPalette());
    setDraft(null);
    setVersion((n) => n + 1);
    offerUndo({
      message: `Paleta “${gone.name}” excluída.`,
      undo: () => {
        saveCustomPalette(gone);
        pick(gone.id);
        if (wasAccent !== null) {
          chooseAccent(wasAccent);
          setAccent(wasAccent);
        }
        setVersion((n) => n + 1);
      },
    });
  };
  const accentNow = accent ?? all.find((p) => p.id === palette)?.vars['--accent'] ?? '#c6f432';
  return (
    <>
      <div class="settings-pair">
      <Panel title="Paleta de cores" actions={<Info label="Sobre as cores" tip={'A escolha vale só neste navegador.\nO destaque troca só a cor de destaque da paleta escolhida.'} />}>
        <div class="palette-grid">
          {all.map((p) => (
            <button key={p.id} class="palette-card" aria-pressed={palette === p.id && accent === null} onClick={() => pick(p.id)}>
              <span class="palette-swatches">
                {['--bg', '--card', '--accent', '--good', '--bad'].map((v) => (
                  <i key={v} style={{ background: p.vars[v] }} />
                ))}
              </span>
              {p.name}
            </button>
          ))}
          <button class="palette-card palette-add" onClick={() => edit({ id: `custom-${Date.now().toString(36)}`, name: 'Minha paleta', colors: colorsOf(all.find((p) => p.id === palette) ?? all[0]!) })}>
            <PlusIcon />
            Criar minha paleta
          </button>
        </div>
        <div class="row-head accent-row">
          <span class="icon-row">
            <span class="muted">Cor de destaque da paleta</span>
            <ColorPicker label="Cor de destaque" value={accentNow} onChange={(hex) => { chooseAccent(hex); setAccent(hex); }} />
            {accent !== null && (
              <IconButton label="Voltar à cor da paleta" onClick={() => { chooseAccent(null); setAccent(null); }}>
                <UndoIcon />
              </IconButton>
            )}
          </span>
          {palette.startsWith('custom-') && !draft && (
            <Button size="sm" onClick={() => setDraft(customPalettes().find((c) => c.id === palette) ?? null)}>
              Editar a escolhida
            </Button>
          )}
        </div>
      </Panel>
      <MenuOrderSection />
      </div>
      {draft && (
        <Panel title="Minha paleta" actions={<Info label="Sobre as cores da paleta" tip="Os tons intermediários (cartão elevado, linhas, texto apagado) saem dessas sete cores." />}>
          <Field label="Nome">
            <input value={draft.name} maxLength={30} onInput={(e) => edit({ ...draft, name: (e.currentTarget as HTMLInputElement).value || 'Minha paleta' })} />
          </Field>
          <div class="palette-grid">
            {COLOR_LABELS.map(([key, label]) => (
              <Field key={key} label={label}>
                <ColorPicker label={label} value={draft.colors[key]} onChange={(hex) => edit({ ...draft, colors: { ...draft.colors, [key]: hex } })} />
              </Field>
            ))}
          </div>
          <div class="actions">
            <Button variant="primary" size="sm" onClick={() => setDraft(null)}>
              Pronto
            </Button>
            <Button variant="danger" size="sm" onClick={() => removeDraft(draft)}>
              Excluir esta paleta
            </Button>
          </div>
        </Panel>
      )}
    </>
  );
}

/** Dados: what the app reads and checks first, then the cards that keep it up to date and safe. */
function DataSections({ hidden, now }: { hidden: boolean; now: Date }) {
  return (
    <>
      <div class="masonry two">
        <StatusPage now={now} hidden={hidden} embedded />
      </div>
      <h2 class="section-title">Manutenção</h2>
      <div class="masonry">
        <DataTab hidden={hidden} now={now} />
      </div>
    </>
  );
}

export function SettingsPage({ route, hidden, now }: { route: Route; hidden: boolean; now: Date }) {
  const tab = route.params.get('tab') ?? 'accounts';
  return (
    <div class="page-body">
      <h1 class="page-title">Ajustes</h1>
      <div class="tab-row">
      <Tabs
        value={tab}
        onChange={(id) => patchParams({ tab: id === 'accounts' ? null : id })}
        items={[
          { id: 'accounts', label: 'Contas e cartões' },
          { id: 'categories', label: 'Categorias' },
          { id: 'rules', label: 'Regras' },
          { id: 'ai', label: 'IA' },
          { id: 'data', label: 'Dados' },
          { id: 'appearance', label: 'Aparência' },
          { id: 'security', label: 'Segurança' },
        ]}
      />
      {tab === 'data' && <HiddenNotices />}
      </div>
      {tab === 'categories' ? <CategoriesTab hidden={hidden} /> : tab === 'rules' ? <RulesTab hidden={hidden} /> : tab === 'data' ? <DataSections hidden={hidden} now={now} /> : tab === 'ai' ? <AiTab now={now} /> : tab === 'security' ? <SecurityTab now={now} /> : tab === 'appearance' ? <AppearanceTab /> : <AccountsTab hidden={hidden} />}
    </div>
  );
}
