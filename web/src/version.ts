import type { FreshnessView } from '../../src/api/views.ts';

/** Replaced by the commit at build time (`define` in vite.config.ts); it does not exist outside a build. */
declare const __APP_VERSION__: string;

/** The commit this bundle was made from; 'dev' on a development server, where no version is ever "newer". */
export const BUNDLE_VERSION: string = typeof __APP_VERSION__ === 'undefined' ? 'dev' : __APP_VERSION__;

/** The server runs another build than this page: a deploy happened since the page was loaded. Never in development, where both sides are 'dev'. */
export function isNewer(bundle: string, server: string): boolean {
  const known = (v: string) => v !== '' && v !== 'dev';
  return known(bundle) && known(server) && bundle !== server;
}

/** The latest time the app looked at any of its sources, in ms (0 when there is none). */
export function lastObserved(sources: ReadonlyArray<Pick<FreshnessView['sources'][number], 'observedAt'>>): number {
  return sources.reduce((latest, s) => Math.max(latest, Date.parse(s.observedAt) || 0), 0);
}

/** The reading asked for is done: the app looked again after the request and no source is still reading a change. */
export function readingDone(before: number, sources: ReadonlyArray<Pick<FreshnessView['sources'][number], 'observedAt' | 'syncing'>>): boolean {
  return lastObserved(sources) > before && !sources.some((s) => s.syncing);
}
