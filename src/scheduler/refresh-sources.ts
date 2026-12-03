import { RefreshQuotaExceededError, type RefreshQuota, type SourceAdapter } from '../core/adapter.ts';
import { SourceHttpError } from '../core/http.ts';

export interface RefreshReply {
  /** Sources that accepted the request. */
  requested: string[];
  /** Sources whose quota is used, with the time the next request is accepted. */
  blocked: Array<{ source: string; nextAvailableAt: string | null }>;
  /** Sources that failed for another reason. The text never holds the key. */
  failed: Array<{ source: string; message: string }>;
}

export interface QuotaState extends RefreshQuota {
  source: string;
}

/** What the refresh route needs: which sources can be asked, ask them, and tell whether they would accept it now. */
export interface SourceRefresher {
  sources: string[];
  request(): Promise<RefreshReply>;
  state(): Promise<{ sources: QuotaState[] }>;
}

/** Sources that take a refresh request through their API. Meu Pluggy is not one of them: only its own app can refresh its items. */
export function refreshableAdapters(adapters: SourceAdapter[]): SourceAdapter[] {
  return adapters.filter((a) => a.capabilities.refreshOnDemand && a.requestRefresh !== undefined && a.refreshQuota !== undefined);
}

/**
 * Asks every refreshable source for a refresh, once each. `onRequested` runs with the sources that accepted, so the caller
 * can watch them closely until the new data shows. Two clicks at once share one request, because a second one would only
 * spend the quota error.
 */
export function createSourceRefresher(adapters: SourceAdapter[], onRequested: (sourceIds: string[]) => void): SourceRefresher | undefined {
  const sources = refreshableAdapters(adapters);
  if (sources.length === 0) return undefined;
  let running: Promise<RefreshReply> | null = null;

  const run = async (): Promise<RefreshReply> => {
    const reply: RefreshReply = { requested: [], blocked: [], failed: [] };
    for (const adapter of sources) {
      try {
        await adapter.requestRefresh!();
        reply.requested.push(adapter.id);
      } catch (error) {
        if (error instanceof RefreshQuotaExceededError) reply.blocked.push({ source: adapter.id, nextAvailableAt: error.nextAvailableAt });
        else reply.failed.push({ source: adapter.id, message: error instanceof SourceHttpError ? `HTTP ${error.status}` : error instanceof Error ? error.message : String(error) });
      }
    }
    if (reply.requested.length > 0) onRequested(reply.requested);
    return reply;
  };

  return {
    sources: sources.map((a) => a.id),
    request() {
      running ??= run().finally(() => {
        running = null;
      });
      return running;
    },
    async state() {
      const states: QuotaState[] = [];
      for (const adapter of sources) {
        try {
          states.push({ source: adapter.id, ...(await adapter.refreshQuota!()) });
        } catch {
          // Unknown: let the owner try, since the request itself answers with the real quota.
          states.push({ source: adapter.id, available: true, lastRequestedAt: null, nextAvailableAt: null });
        }
      }
      return { sources: states };
    },
  };
}
