// Runs inside the user's page (injected by the connector, dev only).
// Talks to the connector over SSE + POST on the page's own origin.
(() => {
  if (window.__patchbay || window.top !== window) return;
  const key = new URL(document.currentScript.src).searchParams.get('k');
  const pageId = Math.random().toString(36).slice(2, 10);
  const nativeFetch = window.fetch.bind(window);
  const post = (msg) =>
    nativeFetch(`/__patchbay/msg?k=${key}&page=${pageId}`, { method: 'POST', body: JSON.stringify(msg) }).catch(() => {});

  // ---- element handles: "@12" stays valid while the element is alive
  const ids = new WeakMap();
  const refs = new Map();
  let nextId = 1;
  const idOf = (el) => {
    let id = ids.get(el);
    if (!id) {
      id = `@${nextId++}`;
      ids.set(el, id);
      refs.set(id, new WeakRef(el));
    }
    return id;
  };
  const find = (target) => {
    if (!target) return document.documentElement;
    const el = /^@\d+$/.test(target) ? refs.get(target)?.deref() : document.querySelector(target);
    if (!el || !el.isConnected) throw new Error(`No element matches ${target}. Read the page tree again for current ids.`);
    return el;
  };
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
  const label = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
    return el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + cls.map((c) => `.${c}`).join('');
  };
  const ownText = (el) =>
    clip([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).filter(Boolean).join(' '), 80);

  // ---- safe serialisation of anything a script returns or logs
  const show = (v, depth = 3, seen = new Set()) => {
    if (typeof v === 'string') return v;
    if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return v ?? String(v);
    if (typeof v === 'bigint' || typeof v === 'symbol') return String(v);
    if (typeof v === 'function') return `[function ${v.name || 'anonymous'}]`;
    if (v instanceof Element) return `<${label(v)}> ${idOf(v)}`;
    if (v instanceof Node) return `[${v.nodeName}]`;
    if (v instanceof Error) return v.stack || String(v);
    if (v instanceof Date) return v.toISOString();
    if (seen.has(v)) return '[circular]';
    if (depth <= 0) return Array.isArray(v) ? `[array of ${v.length}]` : '[object]';
    seen.add(v);
    try {
      if (v instanceof Map) return show(Object.fromEntries([...v].map(([k, x]) => [String(k), x])), depth, seen);
      if (Array.isArray(v) || v instanceof Set || v instanceof NodeList || v instanceof HTMLCollection)
        return [...v].slice(0, 100).map((x) => show(x, depth - 1, seen));
      const out = {};
      for (const k of Object.keys(v).slice(0, 60)) {
        try { out[k] = show(v[k], depth - 1, seen); } catch (e) { out[k] = `[threw ${e}]`; }
      }
      return out;
    } finally {
      seen.delete(v);
    }
  };
  const line = (args) => clip(args.map((a) => { const s = show(a); return typeof s === 'string' ? s : JSON.stringify(s); }).join(' '), 4000);

  // ---- console + errors
  const logs = [];
  const log = (level, text) => {
    logs.push({ at: Date.now(), level, text });
    if (logs.length > 500) logs.shift();
  };
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const native = console[level].bind(console);
    console[level] = (...args) => { try { log(level, line(args)); } catch {} native(...args); };
  }
  addEventListener('error', (e) => {
    if (e.target instanceof Element) log('error', `Failed to load ${e.target.src || e.target.href || label(e.target)}`);
    else log('error', e.error?.stack || e.message);
  }, true);
  addEventListener('unhandledrejection', (e) => log('error', `Unhandled rejection: ${line([e.reason])}`));

  // ---- network
  const calls = [];
  const track = (method, url) => {
    const entry = { at: Date.now(), method, url: clip(String(url), 500), status: 'pending' };
    calls.push(entry);
    if (calls.length > 200) calls.shift();
    return (status) => { entry.status = status; entry.ms = Date.now() - entry.at; };
  };
  window.fetch = async (input, init) => {
    const isReq = input instanceof Request;
    const end = track((init?.method || (isReq ? input.method : 'GET')).toUpperCase(), isReq ? input.url : input);
    try { const r = await nativeFetch(input, init); end(r.status); return r; }
    catch (e) { end(`failed: ${e.message}`); throw e; }
  };
  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    const x = this;
    x.addEventListener('loadstart', () => {
      const end = track(String(method).toUpperCase(), url);
      x.addEventListener('loadend', () => end(x.status || 'failed'), { once: true });
    }, { once: true });
    return xhrOpen.call(this, method, url, ...rest);
  };

  // ---- React: component names, props and the file that rendered an element
  const fiberOf = (el) => { const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$')); return k && el[k]; };
  const nameOf = (type) => typeof type === 'function' ? type.displayName || type.name
    : type?.displayName || type?.render?.name || type?.type?.name;
  const reactInfo = (el) => {
    let fiber = fiberOf(el);
    if (!fiber) return undefined;
    const frames = String(fiber._debugStack?.stack || '').split('\n');
    const frame = frames.find((f) => f.includes(location.host) && !/node_modules|\.vite\/|\/deps\/|@vite|@react-refresh|@fs\//.test(f));
    const file = fiber._debugSource?.fileName || frame?.match(/https?:\/\/[^/]+\/([^?:)]+)/)?.[1];
    const components = [];
    let props;
    for (; fiber && components.length < 8; fiber = fiber.return) {
      const name = nameOf(fiber.type);
      if (!name) continue;
      if (!props) props = show(fiber.memoizedProps, 2);
      components.push(name);
    }
    return { component: components[0], inside: components.slice(1), file, props };
  };

  const node = (el, depth) => {
    const kids = [...el.children].filter((c) => !/^(SCRIPT|STYLE|LINK|META|NOSCRIPT)$/.test(c.tagName));
    const f = fiberOf(el);
    const owner = f?.return && nameOf(f.return.type);
    return {
      id: idOf(el), label: label(el), text: ownText(el) || undefined, component: owner || undefined,
      count: kids.length, children: depth > 0 ? kids.slice(0, 150).map((c) => node(c, depth - 1)) : undefined,
    };
  };

  const STYLES = ['display', 'position', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height',
    'margin', 'padding', 'border', 'border-radius', 'gap', 'flex-direction', 'align-items', 'justify-content',
    'grid-template-columns', 'width', 'height', 'overflow', 'opacity', 'z-index', 'box-shadow', 'transform'];
  const NOISE = new Set(['none', 'normal', 'auto', 'visible', 'static', '0px', '1', 'rgba(0, 0, 0, 0)']);

  const commands = {
    tree: ({ target, depth = 3 }) => node(target ? find(target) : document.body, Math.min(depth, 12)),
    inspect: ({ target }) => {
      const el = find(target);
      const css = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const styles = {};
      for (const s of STYLES) { const v = css.getPropertyValue(s); if (v && !NOISE.has(v)) styles[s] = v; }
      return {
        id: idOf(el), label: label(el), tag: el.tagName.toLowerCase(), text: ownText(el),
        attributes: Object.fromEntries([...el.attributes].map((a) => [a.name, clip(a.value, 300)])),
        box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
        styles, react: reactInfo(el), html: clip(el.outerHTML, 1500),
      };
    },
    set: ({ target, kind, name, value }) => {
      const el = find(target);
      if (kind === 'text') {
        const t = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
        if (t) t.data = value; else el.append(value);
      } else if (kind === 'style') el.style.setProperty(name, value);
      else el.setAttribute(name, value);
      return commands.inspect({ target });
    },
    highlight: ({ target }) => {
      document.getElementById('__patchbay_hl')?.remove();
      if (!target) return true;
      const b = find(target).getBoundingClientRect();
      const o = document.createElement('div');
      o.id = '__patchbay_hl';
      o.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid #2f8cff;background:#2f8cff22;left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px`;
      document.documentElement.append(o);
      setTimeout(() => o.remove(), 1500);
      return true;
    },
    console: ({ limit = 50, level }) => logs.filter((l) => !level || l.level === level).slice(-limit),
    network: ({ limit = 50 }) => calls.slice(-limit),
    run: async ({ code }) => {
      const from = Date.now();
      const changes = [];
      const seen = (list) => {
        for (const m of list) {
          if (m.target.id === '__patchbay_hl') continue;
          const at = m.target instanceof Element ? m.target : m.target.parentElement;
          if (!at) continue;
          changes.push(m.type === 'attributes' ? `${label(at)} ${idOf(at)}: ${m.attributeName} is now ${JSON.stringify(clip(at.getAttribute(m.attributeName) ?? 'removed', 120))}`
            : m.type === 'characterData' ? `${label(at)} ${idOf(at)}: text is now ${JSON.stringify(clip(m.target.data, 120))}`
            : `${label(at)} ${idOf(at)}: ${m.addedNodes.length} added, ${m.removedNodes.length} removed`);
        }
      };
      const watch = new MutationObserver(seen);
      watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      const url = location.href;
      let value, error;
      try {
        // An expression gives its value back; anything else runs as a function body and can `return`.
        const Async = Object.getPrototypeOf(async () => {}).constructor;
        let fn;
        try { fn = new Async(`return (${code.trim().replace(/;$/, '')}\n)`); } catch { fn = new Async(code); }
        value = show(await fn());
      } catch (e) { error = e?.stack || String(e); }
      await new Promise((r) => setTimeout(r, 250));
      seen(watch.takeRecords());
      watch.disconnect();
      const unique = [...new Set(changes)];
      return { value, error, changes: unique.slice(0, 30), moreChanges: Math.max(0, unique.length - 30) || undefined,
        console: logs.filter((l) => l.at >= from).slice(-40), navigatedTo: location.href !== url ? location.href : undefined };
    },
  };

  const events = new EventSource(`/__patchbay/events?k=${key}&page=${pageId}`);
  events.onmessage = async (e) => {
    const { id, cmd, args } = JSON.parse(e.data);
    if (cmd === 'reload') return location.reload();
    try { post({ id, ok: true, result: await commands[cmd](args || {}) }); }
    catch (err) { post({ id, ok: false, error: err.message }); }
  };

  let frames = 0;
  const tick = () => { frames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const report = () => {
    post({ stats: { url: location.href, title: document.title, fps: Math.round(frames / 2), focused: document.hasFocus(), errors: logs.filter((l) => l.level === 'error').length } });
    frames = 0;
  };
  events.onopen = report;
  setInterval(report, 2000);
  window.__patchbay = { page: pageId };
})();
