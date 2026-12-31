#!/usr/bin/env node
// The one thing you run. It sits in your project folder and in front of your
// dev server, so patchbay can read your files and your live page.
// No dependencies. Needs Node 22 or newer.
import { spawn, execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const PAGE_JS = /*@page*/ fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8') /*@end*/;
const DEFAULT_SERVER = /*@server*/ 'http://localhost:4000' /*@end*/;

const { values: opt } = parseArgs({
  options: {
    token: { type: 'string', default: process.env.PATCHBAY_TOKEN },
    server: { type: 'string', default: DEFAULT_SERVER },
    app: { type: 'string' },
    port: { type: 'string', default: '7331' },
    dir: { type: 'string', default: '.' },
    'allow-scripts': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
if (opt.help || !opt.token) {
  console.log(`patchbay connector

  --token <token>    from "Connect a project" in patchbay (or PATCHBAY_TOKEN)
  --app <port>       the port your dev server runs on, e.g. 5173.
                     Leave it out for plain HTML/CSS/JS and patchbay serves the folder.
  --port <port>      where to open the connected page (default 7331)
  --dir <folder>     project folder (default: this one)
  --allow-scripts    let the AI run scripts from your package.json (typecheck, lint, test...)`);
  process.exit(opt.help ? 0 : 1);
}
const root = fs.realpathSync(path.resolve(opt.dir));
const appPort = opt.app ? Number(opt.app) : null;
const port = Number(opt.port);
if ((opt.app && !(appPort > 0 && appPort < 65536)) || !(port > 0 && port < 65536)) {
  console.error('--app and --port must be port numbers, like 5173.');
  process.exit(1);
}
if (root === fs.realpathSync(os.homedir()) || root === path.parse(root).root) {
  console.error('Run this inside a project folder, not your home folder or the whole disk.');
  process.exit(1);
}
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')); } catch { return null; } };
const secret = randomBytes(18).toString('base64url');

// ------------------------------------------------------------------ files
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache', 'coverage', '.vercel']);
const SECRET = [/^\.env(?!\.(example|sample|template)$)/i, /\.(pem|key|p12|pfx|keystore)$/i, /^id_(rsa|dsa|ecdsa|ed25519)/i,
  /^\.(npmrc|netrc|pypirc|ssh|aws|gnupg)$/i, /^(credentials|service-account.*)\.json$/i];
const isSecret = (rel) => rel.split(/[\\/]/).some((s) => SECRET.some((r) => r.test(s)));

function locate(rel, writing = false) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw new Error('A file path is needed.');
  const full = path.resolve(root, rel);
  // Follow links on the part that exists, so a link can't lead out of the project.
  let there = full;
  while (!fs.lstatSync(there, { throwIfNoEntry: false })) there = path.dirname(there);
  let real;
  try { real = path.join(fs.realpathSync(there), path.relative(there, full)); }
  catch { throw new Error(`${rel} is a broken link.`); }
  const inside = path.relative(root, real);
  if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`${rel} is outside the project.`);
  if (isSecret(inside) || isSecret(path.relative(root, full))) throw new Error(`${rel} looks like it holds secrets, so patchbay never opens it.`);
  const parts = inside.toLowerCase().split(path.sep);
  if (parts.includes('.git') || (writing && parts.includes('node_modules'))) throw new Error(`patchbay doesn't touch ${rel}.`);
  if (writing && !inside) throw new Error('That is the project folder itself.');
  return { full: real, rel: inside.split(path.sep).join('/') };
}
const MAX_FILE = 2_000_000;
function readText(full, rel) {
  const stat = fs.statSync(full, { throwIfNoEntry: false });
  if (!stat) throw new Error(`${rel} doesn't exist.`);
  if (!stat.isFile()) throw new Error(`${rel} is a folder.`);
  if (stat.size > MAX_FILE) throw new Error(`${rel} is too big (${stat.size} bytes).`);
  const buf = fs.readFileSync(full);
  if (buf.includes(0)) throw new Error(`${rel} isn't a text file.`);
  return buf.toString('utf8');
}
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP.has(e.name) || SECRET.some((r) => r.test(e.name))) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile()) yield full;
  }
}
const relOf = (full) => path.relative(root, full).split(path.sep).join('/');
const save = (full, content) => {
  if (Buffer.byteLength(content) > MAX_FILE) throw new Error('That file is too big to write.');
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
};

const local = {
  ping: () => true,
  list: ({ folder }) => {
    const at = folder ? locate(folder) : { full: root };
    if (!fs.statSync(at.full, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${folder} isn't a folder.`);
    const files = [];
    for (const f of walk(at.full)) { if (files.length >= 1500) return { files, truncated: true }; files.push(relOf(f)); }
    return { files };
  },
  read: ({ path: p }) => { const { full, rel } = locate(p); return { path: rel, content: readText(full, rel) }; },
  search: ({ text, regex, folder }) => {
    const re = regex ? new RegExp(text, 'i') : null;
    const needle = text.toLowerCase();
    const hits = [];
    for (const f of walk(folder ? locate(folder).full : root)) {
      if (fs.statSync(f).size > 500_000) continue;
      const buf = fs.readFileSync(f);
      if (buf.includes(0)) continue;
      const lines = buf.toString('utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].length > 2000 || !(re ? re.test(lines[i]) : lines[i].toLowerCase().includes(needle))) continue;
        hits.push({ path: relOf(f), line: i + 1, text: lines[i].trim().slice(0, 240) });
        if (hits.length >= 150) return { hits, truncated: true };
      }
    }
    return { hits };
  },
  write: ({ path: p, content }) => {
    const { full, rel } = locate(p, true);
    const before = fs.existsSync(full) ? readText(full, rel) : null;
    save(full, content);
    return { path: rel, before, after: content };
  },
  edit: ({ path: p, old_text, new_text, replace_all }) => {
    const { full, rel } = locate(p, true);
    const before = readText(full, rel);
    const count = old_text ? before.split(old_text).length - 1 : 0;
    if (!count) throw new Error(`old_text isn't in ${rel}. Read the file again and copy it exactly.`);
    if (count > 1 && !replace_all) throw new Error(`old_text is in ${rel} ${count} times. Add nearby lines so it matches once, or set replace_all.`);
    const after = before.split(old_text).join(new_text);
    save(full, after);
    return { path: rel, before, after };
  },
  remove: ({ path: p }) => {
    const { full, rel } = locate(p, true);
    const before = readText(full, rel);
    fs.unlinkSync(full);
    return { path: rel, before, after: null };
  },
  // Puts a file back, but only if nobody has touched it since.
  restore: ({ path: p, expect, content }) => {
    const { full, rel } = locate(p, true);
    const now = fs.existsSync(full) ? readText(full, rel) : null;
    if (now !== expect) throw new Error(`${rel} has changed since, so undoing would lose newer work.`);
    if (content === null) fs.unlinkSync(full); else save(full, content);
    return { path: rel };
  },
  script: ({ name }) => new Promise((resolve, reject) => {
    if (!opt['allow-scripts']) return reject(new Error('Running package.json scripts is off. Restart the connector with --allow-scripts to turn it on.'));
    const scripts = readJson('package.json')?.scripts || {};
    if (!Object.hasOwn(scripts, name) || !/^[\w:.-]+$/.test(name)) return reject(new Error(`No script called ${name}. There is: ${Object.keys(scripts).join(', ') || 'none'}.`));
    const pm = ['pnpm-lock.yaml:pnpm', 'yarn.lock:yarn', 'bun.lock:bun', 'bun.lockb:bun'].find((x) => fs.existsSync(path.join(root, x.split(':')[0])))?.split(':')[1] || 'npm';
    const win = process.platform === 'win32';
    const child = spawn(pm, ['run', name], { cwd: root, shell: win, detached: !win, env: { ...process.env, CI: '1', PATCHBAY_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const add = (d) => { out = (out + d).slice(-20_000); };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (win) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
      else try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }, 120_000);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ exitCode: code, timedOut, output: out }); });
  }),
};

// ------------------------------------------------------------------ pages
const pages = new Map(); // page id -> { res, stats, seen }
const waiting = new Map(); // command id -> { resolve, reject, page, timer }
let nextCommand = 1;
const pageList = () => [...pages].filter(([, p]) => p.stats).sort((a, b) => b[1].seen - a[1].seen).map(([id, p]) => ({ id, ...p.stats }));
const address = `http://localhost:${port}`;

function askPage(cmd, args) {
  return new Promise((resolve, reject) => {
    const id = args.page || pageList()[0]?.id;
    const page = pages.get(id);
    if (!page) return reject(new Error(`No page is open. Open ${address} in a browser and try again.`));
    const command = nextCommand++;
    const timer = setTimeout(() => { waiting.delete(command); reject(new Error("The page didn't answer in 30 seconds. It may be in a background tab or stuck in a loop.")); }, 30_000);
    waiting.set(command, { resolve, reject, page: id, timer });
    page.res.write(`data: ${JSON.stringify({ id: command, cmd, args })}\n\n`);
  });
}
const PAGE_COMMANDS = new Set(['tree', 'inspect', 'set', 'highlight', 'console', 'network', 'run']);

function bridge(req, res, url) {
  if (url.searchParams.get('k') !== secret) return res.writeHead(403).end();
  const id = url.searchParams.get('page');
  if (url.pathname === '/__patchbay/page.js') {
    return res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(PAGE_JS);
  }
  if (url.pathname === '/__patchbay/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write(': hi\n\n');
    pages.set(id, { res, seen: Date.now() });
    res.on('close', () => {
      if (pages.get(id)?.res !== res) return;
      pages.delete(id);
      for (const [c, w] of waiting) if (w.page === id) { clearTimeout(w.timer); waiting.delete(c); w.reject(new Error('The page closed or reloaded before it answered.')); }
      sendPages();
    });
    return;
  }
  if (url.pathname === '/__patchbay/msg' && req.method === 'POST') {
    const chunks = [];
    let size = 0;
    req.on('data', (d) => { size += d.length; if (size > 6_000_000) req.destroy(); else chunks.push(d); });
    req.on('end', () => {
      res.writeHead(204).end();
      let msg;
      try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return; }
      if (msg.stats) {
        const page = pages.get(id);
        if (page) { page.stats = msg.stats; if (msg.stats.focused || !page.counted) page.seen = Date.now(); page.counted = true; sendPages(); }
        return;
      }
      const w = waiting.get(msg.id);
      if (!w || w.page !== id) return;
      clearTimeout(w.timer);
      waiting.delete(msg.id);
      if (msg.ok) w.resolve(msg.result); else w.reject(new Error(msg.error));
    });
    return;
  }
  res.writeHead(404).end();
}

// ------------------------------------------------------------------ the page's front door
const TAG = `<script src="/__patchbay/page.js?k=${secret}"></script>`;
const inject = (html) => /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + TAG)
  : /<html[^>]*>/i.test(html) ? html.replace(/<html[^>]*>/i, (m) => m + TAG) : html.replace(/^(\s*<!doctype[^>]*>)?/i, (m) => m + TAG);

function proxy(req, res) {
  const headers = { ...req.headers, host: `localhost:${appPort}`, 'accept-encoding': 'identity' };
  if (/text\/html/.test(req.headers.accept || '')) { delete headers['if-none-match']; delete headers['if-modified-since']; }
  if (headers.origin === address) headers.origin = `http://localhost:${appPort}`;
  const up = http.request({ host: 'localhost', port: appPort, path: req.url, method: req.method, headers }, (r) => {
    const h = { ...r.headers };
    if (h.location) h.location = h.location.replace(`http://localhost:${appPort}`, address);
    if (!/text\/html/.test(h['content-type'] || '') || h['content-encoding'] || req.method === 'HEAD') { res.writeHead(r.statusCode, h); return r.pipe(res); }
    delete h['content-length']; delete h['content-security-policy']; delete h['content-security-policy-report-only']; delete h.etag;
    res.writeHead(r.statusCode, h);
    // Hold back only until <head>, so streamed pages keep streaming.
    let held = [];
    const flush = () => { res.write(inject(Buffer.concat(held).toString('utf8'))); held = null; };
    r.on('data', (d) => {
      if (!held) return res.write(d);
      held.push(d);
      const all = Buffer.concat(held);
      const at = all.toString('latin1').search(/<head[^>]*>/i);
      if (at < 0 && all.length < 64_000) return;
      if (at < 0) return flush();
      const end = all.indexOf('>', at) + 1;
      res.write(all.subarray(0, end)); res.write(TAG); res.write(all.subarray(end));
      held = null;
    });
    r.on('end', () => { if (held) flush(); res.end(); });
    r.on('error', () => res.destroy());
  });
  up.on('error', () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { 'content-type': 'text/html' }).end(`<meta http-equiv="refresh" content="2"><body style="font:16px system-ui;padding:40px">Nothing is running on port ${appPort} yet. Start your dev server and this page will load by itself.`);
  });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff', txt: 'text/plain; charset=utf-8', wasm: 'application/wasm', mp4: 'video/mp4', mp3: 'audio/mpeg' };
function serveFolder(req, res, url) {
  try {
    let { full } = locate(`.${decodeURIComponent(url.pathname)}`);
    if (fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) {
      if (!url.pathname.endsWith('/')) return res.writeHead(302, { location: `${url.pathname}/` }).end();
      full = path.join(full, 'index.html');
    }
    const type = TYPES[path.extname(full).slice(1).toLowerCase()] || 'application/octet-stream';
    const body = fs.readFileSync(full);
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(type.startsWith('text/html') ? inject(body.toString('utf8')) : body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/html' }).end(inject('<!doctype html><title>Not found</title><body style="font:16px system-ui;padding:40px">There is no file here yet.'));
  }
}

const isLocal = (host) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host || '');
const web = http.createServer((req, res) => {
  if (!isLocal(req.headers.host)) return res.writeHead(403).end();
  const url = new URL(req.url, address);
  if (url.pathname.startsWith('/__patchbay/')) return bridge(req, res, url);
  return appPort ? proxy(req, res) : serveFolder(req, res, url);
});
// Hot reload sockets go straight through to the dev server.
web.on('upgrade', (req, socket, head) => {
  const origin = req.headers.origin;
  if (!appPort || !isLocal(req.headers.host) || (origin && !isLocal(new URL(origin).host))) return socket.destroy();
  const up = net.connect(appPort, 'localhost', () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = /^host$/i.test(k) ? `localhost:${appPort}` : /^origin$/i.test(k) ? `http://localhost:${appPort}` : req.rawHeaders[i + 1];
      lines.push(`${k}: ${v}`);
    }
    up.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head.length) up.write(head);
    up.pipe(socket).pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});

if (!appPort) {
  let timer;
  try {
    fs.watch(root, { recursive: true }, (_, file) => {
      if (!file || file.split(path.sep).some((s) => SKIP.has(s))) return;
      clearTimeout(timer);
      timer = setTimeout(() => { for (const p of pages.values()) p.res.write('data: {"cmd":"reload"}\n\n'); }, 120);
    }).on('error', () => {});
  } catch { /* no live reload on this system */ }
}

// ------------------------------------------------------------------ patchbay
let ws;
let online = false;
let retry = 1000;
const send = (msg) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };
const sendPages = () => { if (online) send({ event: 'pages', pages: pageList() }); };

function connect() {
  ws = new WebSocket(`${opt.server.replace(/^http/, 'ws').replace(/\/$/, '')}/connector`);
  ws.onopen = () => {
    const pkg = readJson('package.json');
    send({
      event: 'hello', token: opt.token,
      project: {
        key: createHash('sha256').update(`${os.hostname()}\0${root}`).digest('hex'), name: pkg?.name || path.basename(root), address,
        scripts: Object.keys(pkg?.scripts || {}), allowScripts: opt['allow-scripts'],
        uses: ['react', 'next', 'vue', 'svelte', 'vite', 'typescript', 'tailwindcss'].filter((d) => pkg?.dependencies?.[d] || pkg?.devDependencies?.[d]),
      },
    });
  };
  ws.onmessage = async ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.event === 'ready') {
      online = true; retry = 1000;
      console.log(`\n  patchbay is connected to ${msg.name}\n\n  Open your page here:  ${address}\n`);
      return sendPages();
    }
    if (msg.event === 'refused') { console.error(`\n  ${msg.reason}`); process.exit(1); }
    try {
      const handler = PAGE_COMMANDS.has(msg.cmd) ? (a) => askPage(msg.cmd, a) : Object.hasOwn(local, msg.cmd) ? local[msg.cmd] : null;
      if (!handler) throw new Error(`This connector is too old for "${msg.cmd}". Start it again to update.`);
      send({ id: msg.id, ok: true, result: await handler(msg.args || {}) });
    } catch (e) { send({ id: msg.id, ok: false, error: e.message }); }
  };
  ws.onerror = () => {};
  ws.onclose = () => {
    if (online) console.log('  Lost patchbay, trying again...');
    online = false;
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 15_000);
  };
}

web.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `  Port ${port} is taken. Pick another with --port.` : e.message);
  process.exit(1);
});
web.listen(port, '127.0.0.1', () => {
  console.log(`  Reaching ${opt.server} ...`);
  if (!appPort && readJson('package.json')?.scripts?.dev) console.log('  This project has a dev server. Start it, then add --app <its port> so React and TypeScript load.');
  connect();
});
