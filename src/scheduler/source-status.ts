import type { ItemSync } from '../core/item-sync.ts';
import type { ObserverEvent } from './observer.ts';

/** A check that did not end in this long is reported as failed, so nothing on the screen waits forever. */
export const CHECK_TIMEOUT_MS = 5 * 60_000;
/** How long a refresh asked at the source is followed. */
export const REFRESH_TIMEOUT_MS = 10 * 60_000;
/** Clocks of the source and of the app can differ by this much. */
const SKEW_MS = 60_000;

export interface RefreshProgress {
  requestedAt: string;
  /** `importing` at the source, then `reading` by the app. */
  phase: 'importing' | 'reading' | 'done' | 'timeout';
  finishedAt: string | null;
  /** Connections the source finished importing since the request, out of all it lists. */
  ready: number;
  total: number;
}

export interface SourceState {
  source: string;
  running: boolean;
  /** When the last read that finished, well or not, ended. Null since the app started without one. */
  finishedAt: string | null;
  /** Why the last read failed, in Portuguese. */
  error: string | null;
  /** "Institution / account" of the accounts the last read could not get. */
  failedAccounts: string[];
  refresh: RefreshProgress | null;
  items: ItemSync[];
}

interface Entry {
  queuedAt: number | null;
  startedAt: number | null;
  finishedAt: string | null;
  error: string | null;
  failedAccounts: string[];
  refresh: { requestedAt: number; phase: RefreshProgress['phase']; finishedAt: string | null } | null;
}

/** An error message of a read, in words the owner can act on. */
export function explainError(message: string): string {
  const http = /HTTP (\d{3})/.exec(message)?.[1];
  if (http === '401' || http === '403') return `a chave de acesso foi recusada (HTTP ${http})`;
  if (http === '429') return 'o serviço pediu para esperar (HTTP 429)';
  if (http) return `o serviço respondeu com erro (HTTP ${http})`;
  if (/timeout|timed out|aborted/i.test(message)) return 'o serviço não respondeu a tempo';
  if (/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN/i.test(message)) return 'não foi possível conectar ao serviço';
  return message.replace(/^(accounts|transactions|bills): /, '');
}

/**
 * What each source is doing and how its last read went, kept in memory from the observer's events. A restart forgets it,
 * and the saved freshness still says when each bank was last read.
 */
export class SourceStatus {
  private readonly entries = new Map<string, Entry>();
  private readonly items: (sourceId: string) => ItemSync[];
  private readonly now: () => Date;

  constructor(sourceIds: string[], items: (sourceId: string) => ItemSync[], now: () => Date = () => new Date()) {
    this.items = items;
    this.now = now;
    for (const id of sourceIds) this.entries.set(id, { queuedAt: null, startedAt: null, finishedAt: null, error: null, failedAccounts: [], refresh: null });
  }

  /** The owner asked for a read, which may wait for another source to finish. */
  asked(sourceId: string): void {
    const entry = this.entries.get(sourceId);
    if (entry) entry.queuedAt = this.now().getTime();
  }

  /** The source accepted a request to refresh the banks. */
  refreshAsked(sourceId: string): void {
    const entry = this.entries.get(sourceId);
    if (entry) entry.refresh = { requestedAt: this.now().getTime(), phase: 'importing', finishedAt: null };
  }

  started(sourceId: string): void {
    const entry = this.entries.get(sourceId);
    if (!entry) return;
    entry.queuedAt = null;
    entry.startedAt = this.now().getTime();
  }

  record(event: ObserverEvent): void {
    const entry = this.entries.get(event.sourceId);
    // `changed` is followed by the read itself, which ends in `synced` or `error`.
    if (!entry || event.type === 'changed') return;
    entry.startedAt = null;
    entry.finishedAt = this.now().toISOString();
    if (event.type === 'error') {
      entry.error = explainError(event.message);
      return;
    }
    if (event.type === 'checked') {
      // A check that only lists the connections does not clear the failure of the last full read.
      if (entry.failedAccounts.length === 0) entry.error = null;
      return;
    }
    entry.error = event.result.errors.length > 0 ? explainError(event.result.errors[0]!) : null;
    entry.failedAccounts = event.result.failedAccounts;
    if (entry.refresh && entry.refresh.phase !== 'done' && entry.error === null && this.imported(event.sourceId, entry.refresh.requestedAt).done) {
      entry.refresh = { ...entry.refresh, phase: 'done', finishedAt: entry.finishedAt };
    }
  }

  /** A source without per-connection imports is ready as soon as it was asked. */
  private imported(sourceId: string, since: number): { ready: number; total: number; done: boolean } {
    const all = this.items(sourceId);
    const ready = all.filter((i) => i.startedAt !== null && Date.parse(i.startedAt) >= since - SKEW_MS && i.state !== 'loading').length;
    return { ready, total: all.length, done: ready === all.length };
  }

  view(): SourceState[] {
    const now = this.now().getTime();
    return [...this.entries].map(([source, entry]) => {
      const since = entry.startedAt ?? entry.queuedAt;
      const stuck = since !== null && now - since > CHECK_TIMEOUT_MS;
      let refresh: RefreshProgress | null = null;
      if (entry.refresh) {
        const { ready, total, done } = this.imported(source, entry.refresh.requestedAt);
        let phase = entry.refresh.phase;
        if (phase !== 'done') phase = now - entry.refresh.requestedAt > REFRESH_TIMEOUT_MS ? 'timeout' : done ? 'reading' : 'importing';
        refresh = { requestedAt: new Date(entry.refresh.requestedAt).toISOString(), phase, finishedAt: entry.refresh.finishedAt, ready, total };
      }
      return {
        source,
        running: since !== null && !stuck,
        finishedAt: entry.finishedAt,
        error: stuck ? 'a leitura passou de 5 minutos sem terminar' : entry.error,
        failedAccounts: entry.failedAccounts,
        refresh,
        items: this.items(source),
      };
    });
  }
}
