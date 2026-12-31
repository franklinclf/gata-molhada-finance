import { refreshEvents } from './api/b3.ts';
import { refreshFundamentals } from './api/fundamentals.ts';
import { refreshDocuments } from './api/documents.ts';
import { refreshFocus } from './api/focus.ts';
import { refreshTreasury } from './api/treasury.ts';
import { refreshBenchmarks } from './api/benchmarks.ts';
import { refreshHistory, refreshProfiles, refreshQuotes } from './api/quotes.ts';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Debounce } from './http/deploy-hook.ts';
import { effectOf, pruneAlerts, recordAlert, type PluggyEvent } from './http/pluggy-hook.ts';
import { encryptBackupAsync } from './backup/backup.ts';
import { assertCopyWritten, pruneCopies } from './backup/retention.ts';
import { ask } from './ai/analyst.ts';
import { suggestFill } from './ai/classify-positions.ts';
import type { ReportAi } from './ai/report-reading.ts';
import type { AiRunScope } from './ai/job.ts';
import { loadAiConfig, runCategorizerNow, runCategorizerOnce, startAiLoop, type AiConfig } from './ai/job.ts';
import { aiOptionsView, liveAiConfig, saveAiOptions } from './ai/settings.ts';
import { openRouterClient } from './ai/openrouter.ts';
import { refreshKeyUsage } from './ai/spend.ts';
import { AuthService, loadAuthConfig } from './auth/service.ts';
import { relyingPartyFor } from './auth/webauthn.ts';
import { runReconciliation } from './reconcile/run.ts';
import { backfillForeignAmounts } from './sync/backfill-foreign.ts';
import { backfillParties } from './sync/backfill-parties.ts';
import { loadConfig } from './config.ts';
import { createHttpServer } from './http/server.ts';
import { fetchHttpClient, retryingClient } from './core/http.ts';
import { observedSources } from './scheduler/defaults.ts';
import { formatObserverEvent } from './scheduler/events.ts';
import { Observer } from './scheduler/observer.ts';
import { createSourceRefresher } from './scheduler/refresh-sources.ts';
import { SourceStatus } from './scheduler/source-status.ts';
import { createResetter } from './sync/reset.ts';
import { reconcileAfterSync } from './scheduler/reconcile-after-sync.ts';
import { openSqliteStore } from './store/sqlite-store.ts';
import { activeSourceIds, auvpAdapterOf, buildAdapters } from './sync/adapters.ts';
import { autoApplyAfterSync } from './api/auvp-tags.ts';
import { loadAdapterEnv } from './sync/config.ts';
import { liveAdapterEnv, pluggyLabelsOf, seedConnections } from './sync/connections.ts';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const config = loadConfig(process.env);
// The database, its journal files and the backups hold everything about the owner's money: readable by the app's user only.
process.umask(0o077);
const store = openSqliteStore(config.dbPath, migrationsDir);
for (const suffix of ['', '-wal', '-shm']) {
  try {
    chmodSync(`${config.dbPath}${suffix}`, 0o600);
  } catch {
    // The journal files exist only while the database is in use.
  }
}
try {
  chmodSync(join(dirname(config.dbPath), 'backups'), 0o700);
} catch {
  // No backups folder yet.
}
const backfilled = backfillParties(store, new Date());
const corrected = backfillForeignAmounts(store, new Date());
if (backfilled > 0 || corrected > 0) {
  runReconciliation(store);
  if (backfilled > 0) console.log(`read who paid and who received on ${backfilled} saved records`);
  if (corrected > 0) console.log(`corrected the amount of ${corrected} purchases made in another currency`);
}
const authConfig = loadAuthConfig(process.env);
if (!authConfig) console.warn('AUTH_PASSWORD_HASH or AUTH_TOTP_SECRET is not set, so login is disabled and the API stays closed');
const relyingParty = relyingPartyFor(process.env.PUBLIC_ORIGIN);
if (authConfig && !relyingParty) console.warn('PUBLIC_ORIGIN is not set to an https address, so passkeys are off (password and code still work)');
const auth = new AuthService(store, authConfig, () => new Date(), {}, relyingParty);
// The items to read and their names live in the database (Fontes > Conexões). The environment fills it once, the first time.
const seeded = seedConnections(store, process.env, new Date());
if (seeded) console.log(`connections: imported ${seeded.pluggy} Pluggy and ${seeded.auvp} AUVP from the environment${seeded.problems.length > 0 ? ` (not read: ${seeded.problems.join('; ')})` : ''}`);
const adapters = buildAdapters(liveAdapterEnv(loadAdapterEnv(process.env), store), { store, http: retryingClient(fetchHttpClient()) });
// A source with no adapter any more (the Pierre integration was removed) keeps its saved records but stops reporting freshness.
// PDF statements have no adapter either, and stay active (`activeSourceIds`).
const retired = store.retireSourcesExcept(activeSourceIds(adapters));
if (retired.length > 0) console.log(`retired sources, kept as saved history: ${retired.join(', ')}`);
/** How many before-reset copies stay in the backups folder. */
const KEEP_RESET_COPIES = 3;
const refreshAdapter = adapters.find((a) => a.capabilities.refreshOnDemand);
/** The AI options in force now: the screen's choices over the environment's values, read at each use. */
const liveAi = (): AiConfig => liveAiConfig(store, process.env);
const aiOn = (): boolean => liveAi().enabled && liveAi().apiKey !== null;
const resetter = refreshAdapter
  ? createResetter({
      store,
      adapter: refreshAdapter,
      backup: () => {
        const dir = join(dirname(config.dbPath), 'backups');
        mkdirSync(dir, { recursive: true });
        const file = join(dir, `before-reset-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
        store.copyTo(file);
        // A copy that is missing or empty protects nothing, so the reset stops here. Only the newest few copies are kept.
        assertCopyWritten(file);
        pruneCopies(dir, 'before-reset-', KEEP_RESET_COPIES);
        return file;
      },
      categorize: async () => {
        if (!aiOn()) return null;
        const result = await runCategorizerOnce(store, liveAi(), () => new Date());
        return result ? `IA: ${result.asked} descrições perguntadas, ${result.applied} aplicadas, ${result.suggested} para você decidir` : null;
      },
    })
  : undefined;
const backup = async (passphrase: string): Promise<Buffer> => {
  // A consistent copy next to the database (same disk), read once and removed.
  const copy = join(dirname(config.dbPath), `.backup-${randomBytes(6).toString('hex')}.sqlite`);
  try {
    store.copyTo(copy);
    return await encryptBackupAsync(await readFile(copy), passphrase);
  } finally {
    rmSync(copy, { force: true });
  }
};
const aiKey = loadAiConfig(process.env).apiKey;
const analyst = aiKey ? (input: { conversationId?: number; question: string }) => { const ai = liveAi(); return ask(store, { client: openRouterClient(aiKey), models: ai.analystModels, now: () => new Date(), monthlyBudgetUsd: ai.monthlyBudgetUsd }, input).finally(() => void refreshKeyUsage(store, aiKey, new Date())); } : undefined;
// The host watches this file (gmf-deploy.path): writing it starts a deploy. Without a secret the route does not exist.
const deploySecret = process.env.DEPLOY_WEBHOOK_SECRET?.trim();
const hookDebounce = new Debounce(10_000);
const deployHook = deploySecret ? { secret: deploySecret, trigger: () => hookDebounce.allow() && writeFileSync(join(dirname(config.dbPath), '.deploy-requested'), `${new Date().toISOString()}\n`) } : undefined;
// The deploy service watches this file; the webhook and the "check for a new version" button both write it.
const deployFile = join(dirname(config.dbPath), '.deploy-requested');
const deployDebounce = new Debounce(30_000);
const deployNow = () => deployDebounce.allow() && (writeFileSync(deployFile, `${new Date().toISOString()}\n`), true);
// Pluggy tells the app when an item changed. Its dashboard sends no headers, so the secret is the last part of the URL.
const pluggySecret = process.env.PLUGGY_WEBHOOK_SECRET?.trim();
pruneAlerts(store, new Set(pluggyLabelsOf(store).keys()), new Date());
// The CDI, Ibovespa and S&P 500 the investments page compares the portfolio with, and the last price of each ticker: never required.
const readPublic = async (url: string): Promise<string> => {
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
};
const readBenchmarks = () => void refreshBenchmarks(store, new Date(), readPublic).catch(() => false);
readBenchmarks();
setInterval(readBenchmarks, 12 * 3_600_000).unref();
const readExpectations = () => void refreshFocus(store, new Date(), readPublic).catch(() => false);
readExpectations();
setInterval(readExpectations, 3_600_000).unref();
// Each ticker is asked at most once an hour; the shorter timer picks up one that was just added.
const readPrices = () => void refreshQuotes(store, new Date(), readPublic).then(() => refreshHistory(store, new Date(), readPublic)).then(() => refreshProfiles(store, new Date(), readPublic)).catch(() => 0);
readPrices();
setInterval(readPrices, 10 * 60_000).unref();
// Indicators and other large files, read as bytes because some are not UTF-8.
const readBytes = async (url: string): Promise<Uint8Array> => {
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};
const web = { bytes: readBytes, text: async (url: string, encoding = 'utf-8') => new TextDecoder(encoding).decode(await readBytes(url)) };
const readIndicators = () => void refreshFundamentals(store, new Date(), web).catch(() => 0);
readIndicators();
setInterval(readIndicators, 3_600_000).unref();
const readTitles = () => void refreshTreasury(store, new Date(), (url) => web.text(url)).catch(() => false);
readTitles();
setInterval(readTitles, 3_600_000).unref();
const readFiled = () => void refreshDocuments(store, new Date(), web).catch(() => 0);
readFiled();
setInterval(readFiled, 3_600_000).unref();
// Announced payouts, apart from the prices so that one source being down does not hold the other.
const readAnnounced = () => void refreshEvents(store, new Date(), readPublic).catch(() => 0);
readAnnounced();
setInterval(readAnnounced, 10 * 60_000).unref();
let observer: Observer | undefined;
let wakeTimer: NodeJS.Timeout | undefined;
/** What the events of one burst asked for, merged: a forced read wins over a check, and the oldest start wins. */
let pendingWake: { sync: boolean; readFrom: Date | undefined } = { sync: false, readFrom: undefined };
// Pluggy sends a burst per item (item/updated plus one transactions event per account), so the read waits a moment and runs once.
const wakeObserver = (sync: boolean, readFrom: Date | undefined): void => {
  if (!observer) return;
  pendingWake = { sync: pendingWake.sync || sync, readFrom: readFrom && (!pendingWake.readFrom || readFrom < pendingWake.readFrom) ? readFrom : pendingWake.readFrom };
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(() => {
    const wake = pendingWake;
    pendingWake = { sync: false, readFrom: undefined };
    observer?.wake('pluggy', wake.sync, wake.readFrom);
  }, 3_000);
};
/** Margin before the oldest changed record, so the read and its clean-up (which skips the first day) both cover it. */
const READ_MARGIN_MS = 2 * 86_400_000;
/** How far back the next read must go to see what a transactions event named: new records can be months old, and an updated or deleted one is looked up. */
const readFromOf = (event: PluggyEvent): Date | undefined => {
  const oldest = event.transactionsMinDate ?? (event.transactionIds.length > 0 ? store.earliestSourceTransactionAt('pluggy', event.transactionIds) : null);
  return oldest === null ? undefined : new Date(Date.parse(oldest) - READ_MARGIN_MS);
};
const pluggyHook = pluggySecret
  ? {
      secret: pluggySecret,
      onEvent: (event: PluggyEvent): void => {
        const label = pluggyLabelsOf(store).get(event.itemId);
        const now = new Date();
        if (label === undefined) {
          // A connection added or renewed at Meu Pluggy can arrive under a new item id, which is not read until it is added in Fontes > Conexões.
          if (event.event === 'item/created') recordAlert(store, event.itemId, { institution: 'Meu Pluggy', event: event.event, code: null, message: event.itemId, at: now.toISOString() }, now);
          console.log(`pluggy webhook: ${event.event} for an item that is not in the connections`);
          return;
        }
        const effect = effectOf(event.event);
        if (effect.alert === 'raise') recordAlert(store, event.itemId, { institution: label, event: event.event, code: event.errorCode, message: event.errorMessage, at: now.toISOString() }, now);
        if (effect.alert === 'clear') recordAlert(store, event.itemId, null, now);
        if (effect.wake) wakeObserver(effect.wake === 'sync', effect.wake === 'sync' ? readFromOf(event) : undefined);
        console.log(`pluggy webhook: ${event.event} for ${label}${event.errorCode ? ` (${event.errorCode})` : ''}`);
      },
    }
  : undefined;
const classifyPositions = () => {
  const ai = liveAi();
  const useAi = aiKey !== null && aiOn();
  return suggestFill(store, { client: useAi ? openRouterClient(aiKey!) : null, models: ai.models, now: () => new Date(), monthlyBudgetUsd: ai.monthlyBudgetUsd }).finally(() => void (useAi ? refreshKeyUsage(store, aiKey!, new Date()) : undefined));
};
const reportAi = aiKey ? (): ReportAi => { const ai = liveAi(); return { client: openRouterClient(aiKey), models: ai.models, monthlyBudgetUsd: ai.monthlyBudgetUsd }; } : undefined;
const categorize = aiKey ? (scope: AiRunScope) => runCategorizerNow(store, liveAi(), () => new Date(), scope).finally(() => void refreshKeyUsage(store, aiKey, new Date())) : undefined;
/** The owner asked for a refresh at Meu Pluggy: check its items often for a while, so the new data shows up even if a webhook is late. */
const WATCH_MS = 10 * 60_000;
const watchSources = (): { until: string } | null => {
  if (!observer) return null;
  const until = Date.now() + WATCH_MS;
  observer.boost('pluggy', until);
  return { until: new Date(until).toISOString() };
};
const sourceStatus = new SourceStatus(adapters.map((a) => a.id), (id) => adapters.find((a) => a.id === id)?.itemSyncs?.() ?? []);
/** The owner asked a source to list its connections again and read them: one forced check, at most one every 30 seconds per source. */
const lastChecks = new Map<string, number>();
const checkSource = (sourceId: string): boolean => {
  if (!observer) return false;
  const last = lastChecks.get(sourceId) ?? 0;
  if (Date.now() - last < 30_000) return false;
  lastChecks.set(sourceId, Date.now());
  sourceStatus.asked(sourceId);
  observer.wake(sourceId, true);
  return true;
};
// Sources that take a refresh through their API (AUVP): once one accepts, it is checked every 15 seconds until the new data shows.
const refreshSources = createSourceRefresher(adapters, (ids) => {
  const until = Date.now() + WATCH_MS;
  for (const id of ids) {
    sourceStatus.refreshAsked(id);
    observer?.boost(id, until);
  }
});
const auvpTags = auvpAdapterOf(adapters);
const server = createHttpServer({ store, version: config.version, auth, secureCookies: config.secureCookies, resetter, backup, deployHook, pluggyHook, watchSources, checkSource, refreshSources, sourceStatus: () => (observer ? sourceStatus.view() : []), auvpTags, analyst, categorize, classifyPositions, reportAi, aiEnabled: aiOn, aiOptions: { view: () => aiOptionsView(store, process.env), save: (input) => saveAiOptions(store, input, new Date()) }, deployNow: config.version === 'dev' ? undefined : deployNow, startedAt: new Date().toISOString() }, config.webDir);

const observerStop = new AbortController();
if (config.observer) {
  const sources = observedSources(adapters, new Set(pluggyHook ? ['pluggy'] : []));
  if (sources.length === 0) {
    console.warn('OBSERVER is on but no source is configured, so nothing will be watched');
  } else {
    observer = new Observer({
      store,
      sources,
      reconcile: () => reconcileAfterSync(store),
      // Writes the categories to AUVP as tags when the owner turned that on. It runs on its own and never fails the sync.
      afterSync: auvpTags ? (sourceId, result) => autoApplyAfterSync(store, auvpTags, sourceId, result, new Date()) : undefined,
      onCheckStart: (sourceId) => sourceStatus.started(sourceId),
      onEvent: (event) => {
        sourceStatus.record(event);
        const line = formatObserverEvent(event);
        if (line) console.log(line);
      },
    });
    void observer.run(observerStop.signal);
    console.log(`observer on: ${sources.map((s) => `${s.adapter.id} every ${Math.round(s.intervalMs / 60_000)} min`).join(', ')}${pluggyHook ? ' (Pluggy webhook on)' : ''}`);
  }
}

if (aiKey) {
  startAiLoop(store, liveAi, observerStop.signal, (line) => console.log(line));
  const ai = liveAi();
  console.log(`ai ${ai.enabled ? 'on' : 'off'}: ${ai.models[0]} (fallback ${ai.models[1]}), budget US$ ${ai.monthlyBudgetUsd}/month`);
} else if (liveAi().enabled) {
  console.warn('AI is on but OPENROUTER_API_KEY is not set, so the categorizer is off');
}

server.on('error', (error) => {
  console.error(`server error: ${error.message}`);
  process.exit(1);
});

server.listen(config.port, () => {
  console.log(`listening on :${config.port} (version ${config.version}, schema ${store.schemaVersion()})`);
});

function shutdown(signal: string): void {
  console.log(`${signal} received, shutting down`);
  observerStop.abort();
  clearTimeout(wakeTimer);
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
