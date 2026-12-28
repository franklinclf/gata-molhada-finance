import { Info } from '../Info.tsx';
import { CheckIcon, EyeIcon, EyeOffIcon, IconButton, IconLink, LinkIcon, RefreshIcon, XIcon } from '../icons.tsx';
import { useEffect, useState } from 'preact/hooks';
import { Button, ButtonLink } from '../ds.tsx';
import { api, type FreshnessView } from '../api.ts';
import { Meter, usageColor } from '../charts.tsx';
import { ago, localDay, maskMoney } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { invalidateData } from '../invalidate.ts';
import { patchParams } from '../router.ts';
import { Loading } from '../ui.tsx';
import { availableAgain, whenAhead } from './page-logic.ts';
import { AddItem, ConnectionsCard, type ReadParts } from './connections.tsx';

type Source = FreshnessView['sources'][number];

/** How long the page follows Meu Pluggy after the owner opens it to refresh. */
const WATCH_MS = 10 * 60_000;

/** A refresh the owner started at Meu Pluggy: which banks, and when each was last read before it. */
type Watch = { institutions: string[]; before: Record<string, string>; until: number; popups: Array<{ institutions: string[]; window: Window }>; /** Windows the browser would not open together with the first one: each needs a click of its own. */ queue: Target[] };

/** A refresh asked through a source's API (AUVP): which rows to follow, and when each was last read before it. */
type ApiWatch = { sources: string[]; before: Record<string, string>; until: number };

const rowKey = (src: Source): string => `${src.sourceId}|${src.institution}`;

/**
 * The rows the Meu Pluggy flow follows. When Pluggy itself is read, its rows (an AUVP row of the same bank would otherwise
 * have to move too); when only another source is, all of them, since the Meu Pluggy connections are what feeds them.
 */
function meuPluggyRows(sources: Source[]): Source[] {
  return sources.some((s) => s.sourceId === 'pluggy') ? sources.filter((s) => s.sourceId === 'pluggy') : sources;
}

/** One connection to open: its link and the banks it covers. */
type Target = { link: string; institutions: string[] };

/**
 * Opens Meu Pluggy in a small window. It must happen in the click itself, or the browser blocks it. The window gets no
 * handle back to the app, but the app keeps one to close it when the data arrives. Null when the browser refused.
 * Each one has its own name and place, so several can be open at once without covering each other.
 */
function openMeuPluggy(link: string, index: number): Window | null {
  const popup = window.open('about:blank', `meupluggy-${index}`, `popup,width=520,height=820,left=${40 + index * 70},top=${40 + index * 30}`);
  if (!popup) return null;
  popup.opener = null;
  popup.location.href = link;
  return popup;
}

/** The connections behind these sources, one entry per link (several banks can share one). */
function targetsOf(sources: Source[]): Target[] {
  const byLink = new Map<string, string[]>();
  // The general list of connections is not a bank's page: a bank without its own link is asked for it instead of being opened there.
  for (const src of sources.filter((x) => x.hasLink)) byLink.set(src.link, [...(byLink.get(src.link) ?? []), src.institution]);
  return [...byLink].map(([link, institutions]) => ({ link, institutions }));
}

function alertText(event: string, code: string | null, message: string | null): string {
  // The message of this alert is the id of the new item.
  if (event === 'item/created') return 'há uma conexão nova no Meu Pluggy que o app ainda não lê. Dê um nome a ela para começar a ler.';
  if (event === 'item/deleted') return 'a conexão foi apagada no Meu Pluggy e os dados dela pararam de chegar. Conecte de novo e adicione o novo item em Conexões.';
  if (event === 'item/waiting_user_input') return 'o banco pede um código ou uma confirmação.';
  if (event === 'item/waiting_user_action') return 'autorize o acesso no app do banco.';
  if (code === 'USER_AUTHORIZATION_PENDING' || code === 'USER_AUTHORIZATION_NOT_GRANTED') return 'a autorização no banco está pendente ou foi negada.';
  if (code === 'INVALID_CREDENTIALS' || code === 'ACCOUNT_LOCKED') return 'o banco recusou o acesso, reconecte.';
  return 'a última leitura deu erro' + (code ? ` (${code})` : '') + '.';
}

const INFO_READ = 'As horas são de quando o Meu Pluggy leu cada banco, o que ele faz sozinho uma vez por dia.\nO Pluggy não deixa outro app pedir essa leitura, só o próprio Meu Pluggy. Por isso Atualizar abre a conexão no Meu Pluggy numa janela pequena: toque em Atualizar lá, e o app acompanha, lê os dados assim que o banco responder e fecha a janela. Fora disso, o aviso do Meu Pluggy (webhook) traz os dados novos em segundos, e o app confere por garantia a cada 30 minutos.';

export function StatusPage({ now, hidden, embedded = false }: { now: Date; hidden: boolean; embedded?: boolean }) {
  const [watch, setWatch] = useState<Watch | null>(null);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const [apiWatch, setApiWatch] = useState<ApiWatch | null>(null);
  const [apiBusy, setApiBusy] = useState(false);
  // When the owner can ask again, from the last answer or the quota read at load.
  const [blockedUntil, setBlockedUntil] = useState<string | null>(null);
  // Which bank's link is being typed, and the text.
  const [linking, setLinking] = useState<{ institution: string; text: string } | null>(null);
  // While a refresh is followed, the read is checked every few seconds instead of every minute.
  const fresh = useLoad(() => api.freshness(), [], watch || apiWatch ? 4_000 : 60_000);
  const onDemand = fresh.data?.refreshOnDemand ?? [];
  const mpRows = meuPluggyRows(fresh.data?.sources ?? []);
  // A limit that already renewed no longer blocks the button.
  const blocked = blockedUntil !== null && Date.parse(blockedUntil) > now.getTime() ? blockedUntil : null;
  const onDemandKey = onDemand.join(',');
  // The quota is read once when the page learns that a source takes refresh requests, so the button already says when it is blocked.
  useEffect(() => {
    if (onDemandKey === '') return;
    api.refreshQuota().then((q) => setBlockedUntil(q.sources.find((x) => !x.available && x.nextAvailableAt)?.nextAvailableAt ?? null)).catch(() => {});
  }, [onDemandKey]);
  const findings = useLoad(() => api.findings(), []);
  const ai = useLoad(() => api.ai(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const act = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    setMessage(null);
    try {
      await work();
      findings.reload();
      ai.reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    } finally {
      setBusy(null);
    }
  };
  const refreshed = (src: Source): boolean => watch !== null && Date.parse(src.lastUpdatedAt) > Date.parse(watch.before[src.institution] ?? '') && !src.syncing;
  const apiRefreshed = (src: Source): boolean => apiWatch !== null && Date.parse(src.lastUpdatedAt) > Date.parse(apiWatch.before[rowKey(src)] ?? '') && !src.syncing;
  /** Asks the source to read its banks now, then follows the rows with the same polling the Meu Pluggy flow uses. */
  const refreshNow = async () => {
    setApiBusy(true);
    setRefreshNote(null);
    try {
      const reply = await api.refreshSources();
      const blocked = reply.blocked.find((b) => b.nextAvailableAt)?.nextAvailableAt ?? null;
      setBlockedUntil(blocked);
      if (reply.requested.length > 0) {
        const rows = (fresh.data?.sources ?? []).filter((src) => reply.requested.includes(src.sourceId));
        setApiWatch({ sources: reply.requested, before: Object.fromEntries(rows.map((src) => [rowKey(src), src.lastUpdatedAt])), until: Date.now() + WATCH_MS });
        setRefreshNote('Pedido enviado. O app confere os bancos a cada poucos segundos e atualiza os números quando o AUVP terminar.');
      } else if (blocked) {
        setRefreshNote('O AUVP já atendeu o limite de uma atualização por dia.');
      }
    } catch (e) {
      setRefreshNote(e instanceof Error ? e.message : 'Não foi possível pedir a atualização.');
    } finally {
      setApiBusy(false);
    }
  };
  useEffect(() => {
    if (!apiWatch || !fresh.data) return;
    const watched = fresh.data.sources.filter((src) => apiWatch.sources.includes(src.sourceId));
    const done = watched.filter(apiRefreshed);
    const finished = watched.length > 0 && done.length === watched.length;
    if (!finished && Date.now() < apiWatch.until) return;
    setApiWatch(null);
    if (done.length > 0) invalidateData();
    setRefreshNote(
      finished
        ? `Pronto: ${done.map((src) => src.institution).join(', ')} ${done.length === 1 ? 'foi lido' : 'foram lidos'} agora, e os números já estão atualizados.`
        : `${done.length > 0 ? `Lido agora: ${done.map((src) => src.institution).join(', ')}. ` : ''}O AUVP não terminou ${done.length > 0 ? 'os outros ' : ''}em 10 minutos. O app continua conferindo a cada 5 minutos e traz os dados quando chegarem.`,
    );
  }, [fresh.data, apiWatch]);
  /** Opens the connections at Meu Pluggy, where the owner taps Atualizar, and follows them until the new data is in. */
  const startRefresh = (event: MouseEvent, targets: Target[]) => {
    if (targets.length === 0) {
      event.preventDefault();
      setRefreshNote('Nenhum banco tem o link do Meu Pluggy cadastrado. Use o lápis ao lado do banco para informar.');
      return;
    }
    // Every connection opens at once, in windows side by side. A browser that lets a click open only one window leaves the others as buttons below the list.
    const popups = targets.flatMap((t, i) => {
      const w = openMeuPluggy(t.link, i);
      return w ? [{ institutions: t.institutions, window: w }] : [];
    });
    // Without a window of its own, the link opens as a normal tab and the page still follows.
    if (popups.length > 0) event.preventDefault();
    const institutions = targets.flatMap((t) => t.institutions);
    const opened = new Set(popups.map((p) => p.institutions.join('|')));
    const waiting = popups.length > 0 ? targets.filter((t) => !opened.has(t.institutions.join('|'))) : [];
    setWatch({ institutions, before: Object.fromEntries(meuPluggyRows(fresh.data?.sources ?? []).map((src) => [src.institution, src.lastUpdatedAt])), until: Date.now() + WATCH_MS, popups, queue: waiting });
    setRefreshNote(waiting.length > 0 ? 'O navegador abre uma janela por clique. Abra as outras nos botões abaixo, ou permita pop-ups para este site.' : null);
    api.watchSources().catch(() => setRefreshNote('O app não conseguiu conferir com mais frequência agora. Os dados novos entram pelo aviso do Meu Pluggy ou na conferência seguinte.'));
  };
  /** Opens one of the windows the browser held back, and adds it to the ones that are followed and closed. */
  const openWaiting = (target: Target) => {
    const window = openMeuPluggy(target.link, watch?.popups.length ?? 0);
    if (!window) return;
    setWatch((w) => (w ? { ...w, queue: w.queue.filter((t) => t !== target), popups: [...w.popups, { institutions: target.institutions, window }] } : w));
  };
  useEffect(() => {
    if (!watch || !fresh.data) return;
    const watched = meuPluggyRows(fresh.data.sources).filter((src) => watch.institutions.includes(src.institution));
    const done = watched.filter(refreshed).map((src) => src.institution);
    const finished = watched.length > 0 && done.length === watched.length;
    // Each window closes as soon as the banks it covers are read; the rest close when all are, or when the time is up.
    for (const p of watch.popups) if (finished || p.institutions.every((i) => done.includes(i))) p.window.close();
    if (!finished && Date.now() < watch.until) return;
    for (const p of watch.popups) p.window.close();
    // A window the browser refuses to close from here (Meu Pluggy can cut the link between the two) stays for the owner to close.
    const stuck = watch.popups.some((p) => !p.window.closed);
    setWatch(null);
    if (done.length > 0) invalidateData();
    setRefreshNote(
      finished
        ? `Pronto: ${done.join(', ')} ${done.length === 1 ? 'foi lido' : 'foram lidos'} agora, e os números já estão atualizados.${stuck ? ' O navegador não deixou fechar a janela do Meu Pluggy: feche você.' : ''}`
        : `${done.length > 0 ? `Lido agora: ${done.join(', ')}. ` : ''}O Meu Pluggy não terminou ${done.length > 0 ? 'os outros ' : ''}em 10 minutos. Quando terminar, o aviso dele traz os dados, e o app confere de novo a cada 30 minutos.`,
    );
  }, [fresh.data, watch]);
  const saveLink = () => {
    if (!linking) return;
    api.setConnectionLink(linking.institution, linking.text.trim() === '' ? null : linking.text.trim()).then(() => {
      setLinking(null);
      fresh.reload();
    }).catch((err) => setRefreshNote(err instanceof Error ? err.message : 'Não foi possível salvar o link.'));
  };
  const [showHidden, setShowHidden] = useState(false);
  const toggleHealth = async (id: string, hide: boolean) => {
    try {
      await api.hideHealth(id, hide);
      invalidateData();
      fresh.reload();
    } catch (e) {
      setRefreshNote(e instanceof Error ? e.message : 'Não foi possível mudar o aviso.');
    }
  };
  const rowState = (src: Source): string | null => {
    if (apiWatch?.sources.includes(src.sourceId)) return src.syncing ? 'lendo os dados' : apiRefreshed(src) ? 'lido agora' : 'esperando o AUVP';
    if (!mpRows.includes(src) || !watch?.institutions.includes(src.institution)) return null;
    return src.syncing ? 'lendo os dados' : refreshed(src) ? 'lido agora' : 'esperando o Meu Pluggy';
  };
  const readParts = (s: Source): ReadParts => ({
    text: (
      <>
        {s.quotaExhausted && <span class="badge bad">limite do banco</span>}
        {rowState(s) && <span class={rowState(s) === 'lido agora' ? 'badge good' : 'badge'}>{rowState(s)}</span>}
        <span class={s.late ? 'bad-text' : 'muted'}>Lido {ago(s.lastUpdatedAt, now)}</span>
        {s.nextSyncAt && (
          <span class="muted" data-tip={s.consentExpiresAt ? `Consentimento até ${localDay(s.consentExpiresAt).split('-').reverse().join('/')}` : undefined}>
            · próxima {whenAhead(s.nextSyncAt, now)}
          </span>
        )}
      </>
    ),
    actions: mpRows.includes(s) ? (
      <>
        {s.hasLink && (
          <IconLink label="Atualizar no Meu Pluggy (abre a conexão numa janela pequena; toque em Atualizar lá e o app acompanha)" href={s.link} onClick={(e) => startRefresh(e, [{ link: s.link, institutions: [s.institution] }])}>
            <RefreshIcon />
          </IconLink>
        )}
        <IconButton label={s.hasLink ? 'Corrigir o link do Meu Pluggy' : 'Informar o link do Meu Pluggy (sem ele, Atualizar não abre a conexão)'} onClick={() => setLinking(linking?.institution === s.institution ? null : { institution: s.institution, text: s.hasLink ? s.link : '' })}>
          <LinkIcon />
        </IconButton>
      </>
    ) : null,
    extra:
      mpRows.includes(s) && linking?.institution === s.institution ? (
        <form
          class="recat link-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveLink();
          }}
        >
          <input aria-label={`Link de ${s.institution} no Meu Pluggy`} placeholder="Link ou id da conexão no Meu Pluggy" value={linking.text} onInput={(e) => setLinking({ institution: s.institution, text: (e.currentTarget as HTMLInputElement).value })} />
          <IconButton label="Salvar o link" onClick={saveLink}>
            <CheckIcon />
          </IconButton>
          <IconButton label="Cancelar" onClick={() => setLinking(null)}>
            <XIcon />
          </IconButton>
        </form>
      ) : null,
  });
  return (
    <div class={embedded ? 'contents' : 'page-body'}>
      {!embedded && <h1 class="page-title">Fontes e conferência</h1>}
      {fresh.data && fresh.data.health.length > 0 && (
        <section class="panel health" role="alert">
          <div class="panel-head">
            <h2>Algo nos dados não fecha</h2>
          </div>
          <ul class="rows">
            {fresh.data.health.map((h) => (
              <li key={h.id}>
                <span class="grow">{h.message}</span>
                <IconButton label="Ocultar este aviso" onClick={() => void toggleHealth(h.id, true)}><EyeOffIcon /></IconButton>
              </li>
            ))}
          </ul>
        </section>
      )}
      {fresh.data && fresh.data.healthHidden.length > 0 && (
        <div class="hidden-health">
          <button class="chip" aria-pressed={showHidden} onClick={() => setShowHidden(!showHidden)}>
            <EyeOffIcon />{fresh.data.healthHidden.length} {fresh.data.healthHidden.length === 1 ? 'aviso oculto' : 'avisos ocultos'}
          </button>
          {showHidden && (
            <ul class="rows">
              {fresh.data.healthHidden.map((h) => (
                <li key={h.id} class="muted">
                  <span class="grow">{h.message}</span>
                  <IconButton label="Mostrar este aviso de novo" onClick={() => void toggleHealth(h.id, false)}><EyeIcon /></IconButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {fresh.data && fresh.data.connectionAlerts.length > 0 && (
        <section class="panel health" role="alert">
          <h2>Uma conexão precisa de você</h2>
          <ul class="rows">
            {fresh.data.connectionAlerts.map((a) => (
              <li key={`${a.institution}${a.at}`}>
                <span class="grow">
                  {a.institution}: {alertText(a.event, a.code, a.message)} <span class="muted">({ago(a.at, now)})</span>
                </span>
                {a.event === 'item/created' && a.message ? (
                  <AddItem source="pluggy" itemId={a.message} onDone={fresh.reload} />
                ) : (
                  <ButtonLink size="sm" href="https://meu.pluggy.ai" target="_blank" rel="noreferrer noopener">
                    Abrir o Meu Pluggy
                  </ButtonLink>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div class="contents">
      <ConnectionsCard
        reads={fresh.data?.sources ?? []}
        readParts={readParts}
        info={INFO_READ}
        actions={
          <>
            {onDemand.length > 0 && (
              <Button size="sm" disabled={apiBusy || apiWatch !== null || blocked !== null} title="Pede ao AUVP que leia todos os bancos agora. O AUVP aceita um pedido por dia." onClick={() => void refreshNow()}>
                <RefreshIcon />Atualizar bancos (AUVP)
              </Button>
            )}
            <ButtonLink size="sm" href="https://meu.pluggy.ai/connections" target="_blank" rel="noreferrer noopener" title="Abre cada conexão no Meu Pluggy; toque em Atualizar lá e o app acompanha" onClick={(e) => startRefresh(e, targetsOf(meuPluggyRows(fresh.data?.sources ?? [])))}>
              <RefreshIcon />Atualizar bancos (Meu Pluggy)
            </ButtonLink>
          </>
        }
        footer={
          <>
        {blocked && <div class="note" role="status">{availableAgain(blocked, now)}</div>}
        {refreshNote && <div class="note" role="status">{refreshNote}</div>}
        {watch && watch.queue.length > 0 && (
          <div class="actions">
            {watch.queue.map((t) => (
              <Button key={t.link + t.institutions.join()} size="sm" onClick={() => openWaiting(t)}>
                Abrir {t.institutions.length > 2 ? `${t.institutions.slice(0, 2).join(', ')}…` : t.institutions.join(', ')}
              </Button>
            ))}
          </div>
        )}
          </>
        }
      />
      <section class="panel">
        <div class="panel-head">
          <h2>Leituras do mês por banco</h2>
          <Info label="Sobre as leituras do mês" tip="Conta cada horário de sincronização distinto visto em qualquer fonte; o uso real nos bancos pode ser maior. A barra fica vermelha perto do limite." />
        </div>
        {fresh.data && (
          <>
            <ul class="rows quota-rows">
              {fresh.data.quota.map((q) => (
                <li key={q.institutionKey}>
                  <div class="grow">
                    <div class="quota-line">
                      <span class="clip">{q.institution}</span>
                      <span class={q.level === 'ok' ? 'muted' : 'bad-text'} data-tip={`${q.used} de ${q.limit} leituras usadas neste mês`}>
                        {q.used}/{q.limit}
                      </span>
                    </div>
                    <Meter fraction={q.used / q.limit} color={usageColor(q.used / q.limit)} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      </div>
      <section class="panel">
        <div class="panel-head">
          <h2>Para conferir ({findings.data?.items.length ?? 0})</h2>
          <Info label="Sobre a conferência" tip="Pares que parecem ser a mesma transação, com data ou descrição diferente entre as fontes. Se for a mesma, junte; se não for, descarte. Uma fonte não ter uma transação é normal e não aparece aqui." />
        </div>
        {!findings.data ? (
          <Loading error={findings.error} />
        ) : findings.data.items.length === 0 ? (
          <div class="empty">Nada para conferir.</div>
        ) : (
          <ul class="rows tall">
            {findings.data.items.map((f) => (
              <li key={f.id} class="suggestion">
                <div class="grow">
                  <div>{maskMoney(f.summary, hidden)}</div>
                  <div class="muted">
                    aberta {ago(f.openedAt, now)}
                    {ai.data?.matches.opinions[f.id] && (
                      <span class={`badge ${ai.data.matches.opinions[f.id]!.verdict === 'yes' ? 'info' : 'muted'}`} data-tip="Opinião do modelo; ele só junta sozinho quando tem certeza e o código confirma os fatos">
                        {' '}
                        IA: {ai.data.matches.opinions[f.id]!.verdict === 'yes' ? 'parece a mesma' : 'parece diferente'} ({ai.data.matches.opinions[f.id]!.confidence === 'high' ? 'certeza' : ai.data.matches.opinions[f.id]!.confidence === 'medium' ? 'provável' : 'incerta'})
                      </span>
                    )}
                  </div>
                </div>
                <div class="links" data-no-nav>
                  <button class="link" onClick={() => patchParams({ tx: f.transactionId })}>
                    Ver
                  </button>
                  <button class="primary small" disabled={busy === f.id} onClick={() => void act(f.id, () => api.join(f.transactionId, String(f.details.otherTransactionId)))}>
                    É a mesma
                  </button>
                  <button class="icon small" disabled={busy === f.id} onClick={() => void act(f.id, () => api.dismiss(f.id))}>
                    Não é
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {message && <div class="error">{message}</div>}
      </section>
      {ai.data && ai.data.matches.counts.joined > 0 && (
        <section class="panel">
          <div class="panel-head">
            <h2>Juntadas pela IA ({ai.data.matches.counts.joined})</h2>
            <Info label="Sobre as juntadas pela IA" tip="A IA só junta dois registros quando tem certeza e o código confirma que são da mesma conta, de fontes diferentes, com o mesmo valor e a poucos dias de distância. Se ela errou, separe: o par não é juntado de novo." />
          </div>
          <ul class="rows tall">
            {ai.data.matches.joined.map((m) => (
              <li key={m.findingId}>
                <div class="grow">
                  <div class="clip">
                    {m.a} <span class="muted">+</span> {m.b}
                  </div>
                  <div class="muted">{ago(m.decidedAt, now)} · {m.model}</div>
                </div>
                {m.transactionId && (
                  <div class="links" data-no-nav>
                    <button class="link" onClick={() => patchParams({ tx: m.transactionId })}>
                      Ver
                    </button>
                    <button class="icon small" disabled={busy === m.findingId} onClick={() => void act(m.findingId, () => api.separate(m.transactionId!))}>
                      Separar
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
