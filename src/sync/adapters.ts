import { AuvpAdapter } from '../adapters/auvp/adapter.ts';
import { PluggyAdapter } from '../adapters/pluggy/adapter.ts';
import type { SourceAdapter } from '../core/adapter.ts';
import type { HttpClient } from '../core/http.ts';
import { AUVP_ITEMS_KEY, AUVP_SOURCE, connectionIssuesKey, MANUAL_IMPORT_SOURCES } from '../core/sources.ts';
import type { Store } from '../store/store.ts';
import type { AdapterEnv } from './config.ts';
import { createSnapshotSink, registerAdapter } from './sync.ts';

export interface BuildDeps {
  store: Store;
  http: HttpClient;
  now?: () => Date;
}

/** The single place that knows which adapters exist. Removing a source means removing its lines here. */
export function buildAdapters(env: AdapterEnv, deps: BuildDeps): SourceAdapter[] {
  const now = deps.now ?? (() => new Date());
  const adapters: SourceAdapter[] = [];

  if (env.pluggy) {
    adapters.push(new PluggyAdapter(env.pluggy, { http: deps.http, sink: createSnapshotSink(deps.store, 'pluggy', now), now }));
  }
  if (env.auvp) {
    adapters.push(
      new AuvpAdapter(env.auvp, {
        http: deps.http,
        sink: createSnapshotSink(deps.store, AUVP_SOURCE, now),
        now,
        // Shown on the status page. A write that changes nothing is skipped, so a quiet connection does not touch the change count.
        report: (issues) => {
          const key = connectionIssuesKey(AUVP_SOURCE);
          const value = JSON.stringify(issues);
          if (deps.store.getSetting(key) !== value) deps.store.setSetting(key, value, now().toISOString());
        },
        reportItems: (items) => {
          const value = JSON.stringify(items);
          if (deps.store.getSetting(AUVP_ITEMS_KEY) !== value) deps.store.setSetting(AUVP_ITEMS_KEY, value, now().toISOString());
        },
      }),
    );
  }
  for (const adapter of adapters) registerAdapter(adapter, deps.store, now());
  return adapters;
}

/** The AUVP adapter, when AUVP is configured. It is the one that can write tags back. */
export function auvpAdapterOf(adapters: SourceAdapter[]): AuvpAdapter | undefined {
  return adapters.find((a): a is AuvpAdapter => a instanceof AuvpAdapter);
}

/** Sources that stay active: the ones with an adapter and the ones the owner feeds by hand (PDF statements). Every other registered source is retired. */
export function activeSourceIds(adapters: SourceAdapter[]): string[] {
  return [...adapters.map((a) => a.id), ...MANUAL_IMPORT_SOURCES];
}
