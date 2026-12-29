import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.ts';
import { invalidateData } from './invalidate.ts';
import { BUNDLE_VERSION, isNewer, lastObserved, readingDone } from './version.ts';

const WATCH_EVERY_MS = 5 * 60_000;
const POLL_MS = 2_000;
const POLL_TRIES = 10;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The reload button. Pressing it first asks the server which build it runs: if it is not the one this page was made from, the page reloads
 * (the shell comes from the network, so it brings the new files). Otherwise it asks every source to be read now, waits for the reading to
 * finish (up to about 20 seconds), asks the server to look for a new version, and reloads the data on screen.
 * In the background the version is checked now and then and when the tab comes back, so the button can show that a new one is waiting.
 */
export function useRefresh(): { busy: boolean; stale: boolean; run: () => void } {
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const running = useRef(false);

  const serverVersion = async (): Promise<{ version: string; canDeploy: boolean } | null> => {
    try {
      return await api.version();
    } catch {
      return null;
    }
  };

  useEffect(() => {
    let alive = true;
    const look = async () => {
      const v = await serverVersion();
      if (alive && v) setStale(isNewer(BUNDLE_VERSION, v.version));
    };
    void look();
    const timer = setInterval(() => void look(), WATCH_EVERY_MS);
    const onShow = () => document.visibilityState === 'visible' && void look();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, []);

  const run = () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    void (async () => {
      try {
        const v = await serverVersion();
        if (v && isNewer(BUNDLE_VERSION, v.version)) {
          window.location.reload();
          return;
        }
        const before = await api.freshness().catch(() => null);
        const since = before ? lastObserved(before.sources) : 0;
        const ids = [...new Set((before?.sources ?? []).map((s) => s.sourceId))];
        // A source that was read a moment ago answers "too soon": that is fine, what it has is recent.
        const asked = (await Promise.allSettled(ids.map((id) => api.checkSource(id)))).filter((r) => r.status === 'fulfilled').length;
        if (v?.canDeploy) await api.checkForUpdate().catch(() => undefined);
        if (asked > 0) {
          for (let i = 0; i < POLL_TRIES; i++) {
            await wait(POLL_MS);
            const now = await api.freshness().catch(() => null);
            if (now && readingDone(since, now.sources)) break;
          }
        }
        invalidateData();
        // The deploy can have put a new version up while we waited.
        const after = await serverVersion();
        if (after) setStale(isNewer(BUNDLE_VERSION, after.version));
      } finally {
        running.current = false;
        setBusy(false);
      }
    })();
  };

  return { busy, stale, run };
}
