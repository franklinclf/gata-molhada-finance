// Answers the app's /api requests from invented data, so a page can be opened straight from disk and photographed.
(() => {
  const data = window.__FIXTURES__;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const path = url.pathname;
    if ((init && init.method && init.method !== 'GET') || (init && init.method === 'DELETE')) return json({ ok: true });
    // A response saved for the exact query wins over the one for the path alone (a past bill, say).
    if (path + url.search in data.responses) return json(data.responses[path + url.search]);
    // A range that starts where a saved response starts (the 12-month charts) takes that response, whatever its end.
    const from = url.searchParams.get('from');
    if (from && `${path}?from=${from}` in data.responses) return json(data.responses[`${path}?from=${from}`]);
    if (/^\/api\/transactions\/[^/]+\/(candidates|duplicates)$/.test(path)) return json(data.responses.candidates);
    if (/^\/api\/transactions\/[^/]+$/.test(path)) return json(data.responses.detail);
    if (path in data.responses) return json(data.responses[path]);
    return json({ error: 'not_found' }, 404);
  };
})();

// A route can ask for a click after the page has drawn (`__click=<selector>` in the hash), to photograph an open dropdown.
window.addEventListener('load', () => {
  setTimeout(() => {
    const m = /__click=([^&]+)/.exec(location.hash);
    if (m) document.querySelector(decodeURIComponent(m[1]))?.click();
    // `__clickText=<text>` clicks the first button or link whose text is exactly that.
    const t = /__clickText=([^&]+)/.exec(location.hash);
    // It waits a moment, so a click on a menu button can draw the menu first.
    // `__clicks=<selector>|<selector>...` clicks each one in turn, to photograph a state that takes several steps.
    const c = /__clicks=([^&]+)/.exec(location.hash);
    if (c) decodeURIComponent(c[1]).split('|').forEach((sel, i) => setTimeout(() => document.querySelector(sel)?.click(), i * 350));
    // `__scroll=<selector>` scrolls that element into the middle of the screen (and of any panel that scrolls around it).
    const sc = /__scroll=([^&]+)/.exec(location.hash);
    if (sc) document.querySelector(decodeURIComponent(sc[1]))?.scrollIntoView({ block: 'center' });
    // `__range=<selector>~<fraction>` moves a slider to that fraction of its range, to photograph a value set by hand.
    const r = /__range=([^&]+)/.exec(location.hash);
    if (r) {
      const [sel, frac] = decodeURIComponent(r[1]).split('~');
      const input = document.querySelector(sel);
      if (input) {
        input.value = String(Number(input.min) + (Number(input.max) - Number(input.min)) * Number(frac));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    if (t) setTimeout(() => [...document.querySelectorAll('button, a')].find((el) => el.textContent.trim().replace(/\s*[›▾]$/, '') === decodeURIComponent(t[1]))?.click(), m ? 400 : 0);
  }, 1800);
});

