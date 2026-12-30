import { useEffect, useState } from 'preact/hooks';

export interface Route {
  /** First segment, for example "transactions". Empty for the dashboard. */
  page: string;
  params: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const text = hash.replace(/^#\/?/, '');
  const [path = '', query = ''] = text.split('?');
  return { page: path.split('/')[0] ?? '', params: new URLSearchParams(query) };
}

export function hrefFor(page: string, params?: Record<string, string | undefined> | URLSearchParams): string {
  const search = new URLSearchParams();
  if (params instanceof URLSearchParams) params.forEach((v, k) => search.append(k, v));
  else for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') search.set(k, v);
  const query = search.toString();
  return `#/${page}${query ? `?${query}` : ''}`;
}

export function navigate(page: string, params?: Record<string, string | undefined> | URLSearchParams): void {
  location.hash = hrefFor(page, params);
}

/** Changes some parameters of the current route (a null value removes it) without adding a history entry. */
export function patchParams(updates: Record<string, string | string[] | null | undefined>, replace = true): void {
  const route = parseHash(location.hash);
  const params = new URLSearchParams(route.params);
  for (const [key, value] of Object.entries(updates)) {
    params.delete(key);
    if (Array.isArray(value)) for (const v of value) params.append(key, v);
    else if (value !== null && value !== undefined && value !== '') params.set(key, value);
  }
  const next = hrefFor(route.page, params);
  if (replace) history.replaceState(null, '', next);
  else location.hash = next;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** What counts as another screen: the page and its sub-view. Filters and search do not, so they change in place. */
function screenOf(route: Route): string {
  return [route.page, ...['tab', 'view', 'by'].map((key) => route.params.get(key) ?? '')].join('/');
}

const subscribers = new Set<(route: Route) => void>();

// One listener for the whole app, so the scroll and the new screen land inside the same view transition.
if (typeof window !== 'undefined') {
  let shown = parseHash(location.hash);
  window.addEventListener('hashchange', () => {
    const next = parseHash(location.hash);
    const newPage = next.page !== shown.page;
    const newScreen = screenOf(next) !== screenOf(shown);
    shown = next;
    const show = () => {
      for (const update of subscribers) update(next);
      // A new page opens at its top: without this the scroll of the page left behind carries over (Orçamento opened half way down).
      // Only a change of page counts, so a filter or tab on the same page keeps the place.
      if (newPage) window.scrollTo(0, 0);
    };
    if (!newScreen || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return show();
    const transition = document.startViewTransition(async () => {
      show();
      // Preact renders in a microtask; the browser takes the new picture after this resolves. No animation frames run meanwhile.
      await new Promise((done) => setTimeout(done));
    });
    // A click during the fade skips it, which rejects `ready`. The screen still changes.
    transition.ready.catch(() => {});
  });
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    subscribers.add(setRoute);
    return () => void subscribers.delete(setRoute);
  }, []);
  return route;
}
