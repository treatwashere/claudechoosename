import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium, type Browser, type Page } from 'playwright-core';

const REPO = path.resolve(import.meta.dirname, '..');
const [PORT, VITE, LINK, AI] = [4710, 4711, 4712, 4713];
const URL_ = `http://localhost:${PORT}`;
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'patchbay-')));
const app = path.join(dir, 'shop');
const shots = process.env.SHOTS;
const procs: ChildProcess[] = [];
let browser: Browser, page: Page, live: Page, cookie = '', mcp: Client;
const asked: any[] = [];

const start = (cmd: string, args: string[], cwd: string, env = {}) => {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout!.on('data', (d) => { out += d; });
  p.stderr!.on('data', (d) => { out += d; });
  procs.push(p);
  return { p, out: () => out };
};
async function until<T>(what: string, f: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try { const v = await f(); if (v) return v as NonNullable<T>; } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what} ${last ?? ''}`);
}
const api = async (p: string, body?: unknown, headers = {}) => {
  const r = await fetch(`${URL_}/api${p}`, { method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() as any, r };
};
const call = async (name: string, args = {}) => {
  const r = await mcp.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
  return { ok: !r.isError, text: r.content[0].text };
};
const source = () => fs.readFileSync(path.join(app, 'src/App.tsx'), 'utf8');

// A stand-in for the Anthropic API: first turn edits a file, second turn answers.
const fakeAi = http.createServer(async (req, res) => {
  if (req.url!.startsWith('/v1/models')) return res.setHeader('content-type', 'application/json').end(JSON.stringify({ data: [{ id: 'claude-sonnet-test', type: 'model' }, { id: 'claude-opus-test', type: 'model' }], has_more: false }));
  let raw = '';
  for await (const d of req) raw += d;
  const body = JSON.parse(raw);
  asked.push(body);
  const second = body.messages.length > 1;
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id: `msg_${asked.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  if (second) {
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Done. The button now says **Add to bag**, in `src/App.tsx`.' } });
  } else {
    ev('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'edit_file', input: {} } });
    ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ path: 'src/App.tsx', old_text: 'Add to cart', new_text: 'Add to bag' }) } });
  }
  ev('content_block_stop', { index: 0 });
  ev('message_delta', { delta: { stop_reason: second ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } });
  ev('message_stop', {});
  res.end();
});

before(async () => {
  fs.mkdirSync(path.join(app, 'src'), { recursive: true });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(app, 'node_modules'));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'shop', type: 'module', scripts: { hello: 'node -e "console.log(6*7)"' }, dependencies: { react: '*' }, devDependencies: { vite: '*', typescript: '*' } }));
  fs.writeFileSync(path.join(app, 'vite.config.js'), "import react from '@vitejs/plugin-react';\nexport default { plugins: [react()], cacheDir: '.vite' };\n");
  fs.writeFileSync(path.join(app, 'index.html'), '<!doctype html><html><head><title>Lamp shop</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>');
  fs.writeFileSync(path.join(app, 'src/main.tsx'), "import { createRoot } from 'react-dom/client';\nimport { App } from './App';\ncreateRoot(document.getElementById('root')!).render(<App />);\n");
  fs.writeFileSync(path.join(app, 'src/App.tsx'), `import { useState } from 'react';
import './app.css';

function BuyButton({ price }: { price: number }) {
  const [n, setN] = useState(0);
  return <button className="buy" onClick={() => { setN(n + 1); console.log('added', price); }}>Add to cart{n ? \` (\${n})\` : ''}</button>;
}
export function App() {
  return <main className="shop"><h1>Paper lamp</h1><p>Folded by hand from one sheet.</p><BuyButton price={48} /></main>;
}
`);
  fs.writeFileSync(path.join(app, 'src/app.css'), 'body { margin: 0; font-family: system-ui; background: #f4f1ea; }\n.shop { padding: 60px; }\n.buy { padding: 12px 20px; }\n');
  fs.writeFileSync(path.join(app, '.env'), 'SECRET=hunter2');
  fs.writeFileSync(path.join(dir, 'outside.txt'), 'outside');
  fs.symlinkSync(path.join(dir, 'outside.txt'), path.join(app, 'link.txt'));

  await new Promise<void>((r) => fakeAi.listen(AI, r));
  const server = start('node', ['--disable-warning=ExperimentalWarning', path.join(REPO, 'server/index.ts')], dir,
    { PORT: String(PORT), DATA_DIR: path.join(dir, 'data'), ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://localhost:${AI}`, PATCHBAY_MODEL: '', PUBLIC_URL: '' });
  start('node', [path.join(REPO, 'node_modules/vite/bin/vite.js'), '--port', String(VITE), '--strictPort'], app);
  await until('server', async () => (await fetch(`${URL_}/api/me`)).ok).catch((e) => { throw new Error(`${e}\n${server.out()}`); });
  await until('vite', async () => (await fetch(`http://localhost:${VITE}`)).ok);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined), channel: undefined });
});
after(async () => {
  await browser?.close();
  for (const p of procs) try { process.kill(-p.pid!, 'SIGKILL'); } catch {}
  fakeAi.closeAllConnections(); fakeAi.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sign up in the browser, run the connector with npx, page shows up', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
  ctx.setDefaultTimeout(10_000);
  page = await ctx.newPage();
  const bad: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); });
  page.on('pageerror', (e) => bad.push(String(e)));
  await page.goto(URL_);
  await page.getByRole('button', { name: 'h1', exact: true }).click();
  await page.waitForTimeout(400);
  if (shots) await page.screenshot({ path: `${shots}/landing.png` });
  // the landing panel edits the landing page for real
  await page.getByLabel('text', { exact: true }).fill('Changed by the panel');
  assert.equal(await page.locator('h1').innerText(), 'Changed by the panel');
  await page.goto(`${URL_}/signup`);
  await page.getByLabel('Username').fill('ada');
  await page.getByLabel(/Password/).fill('a long password');
  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.getByRole('button', { name: 'Get my command' }).click();
  await page.getByLabel('Dev server port').fill(String(VITE));
  const command = await page.locator('.copy code').innerText();
  assert.match(command, new RegExp(`^npx -y ${URL_}/connect-\\w+\\.tgz --token pb_connector_\\S+ --app ${VITE}$`));
  cookie = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');

  const link = start('sh', ['-c', `${command} --port ${LINK} --allow-scripts`], app, { npm_config_cache: path.join(dir, 'npm') });
  await until('connector', () => link.out().includes('is connected to shop')).catch((e) => { throw new Error(`${e}\n${link.out()}`); });
  live = await ctx.newPage();
  await live.goto(`http://localhost:${LINK}`);
  await live.getByRole('button', { name: 'Add to cart' }).waitFor();
  await until('page reported', async () => (await api('/state')).data.projects[0].pages[0]?.title === 'Lamp shop');
  assert.deepEqual(bad, []);
});

test('an MCP app logs in with OAuth and gets the tools', async () => {
  const no = await fetch(`${URL_}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(no.status, 401);
  assert.match(no.headers.get('www-authenticate') ?? '', /resource_metadata=/);

  let to: URL | undefined, saved: any, tokens: any, verifier = '';
  const back = 'http://localhost:9/callback';
  const authProvider = {
    get redirectUrl() { return back; },
    get clientMetadata() { return { client_name: 'Test app', redirect_uris: [back], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }; },
    clientInformation: () => saved, saveClientInformation: (c: any) => { saved = c; }, tokens: () => tokens, saveTokens: (t: any) => { tokens = t; },
    redirectToAuthorization: (u: URL) => { to = u; }, saveCodeVerifier: (v: string) => { verifier = v; }, codeVerifier: () => verifier,
  };
  const first = new StreamableHTTPClientTransport(new URL(`${URL_}/mcp`), { authProvider });
  await assert.rejects(new Client({ name: 't', version: '1' }).connect(first));
  await page.goto(to!.href);
  await page.getByText('Let Test app use patchbay?').waitFor();
  if (shots) await page.screenshot({ path: `${shots}/allow.png` });
  const landed = page.waitForRequest((r) => r.url().startsWith(back));
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await first.finishAuth(new URL((await landed).url()).searchParams.get('code')!);
  mcp = new Client({ name: 't', version: '1' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${URL_}/mcp`), { authProvider }));
  assert.equal((await mcp.listTools()).tools.length, 19);
  // refresh tokens rotate
  const refresh = (t: string) => fetch(`${URL_}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t, client_id: saved.client_id }) });
  const old = tokens.refresh_token;
  const r = await refresh(old);
  assert.equal(r.status, 200);
  tokens = await r.json();
  assert.equal((await refresh(old)).status, 400);
});

test('MCP tools read and change the live page and the files', async () => {
  assert.match((await call('status')).text, /Lamp shop/);
  const tree = (await call('page_tree', { depth: 6 })).text;
  assert.match(tree, /button\.buy <BuyButton> "Add to cart"/);
  const el = JSON.parse((await call('inspect_element', { target: '.buy' })).text);
  assert.equal(el.react.component, 'BuyButton');
  assert.equal(el.react.props.price, 48);
  assert.equal(el.react.file, 'src/App.tsx');

  const ran = JSON.parse((await call('run_js', { code: "document.querySelector('.buy').click(); return 'ok'" })).text);
  assert.equal(ran.value, 'ok');
  assert.match(JSON.stringify(ran.changes), /button\.buy/);
  assert.equal(ran.console[0].text, 'added 48');
  assert.match((await call('read_console')).text, /added 48/);
  assert.match(JSON.parse((await call('run_js', { code: 'nope()' })).text).error, /nope is not defined/);

  assert.match((await call('search_files', { text: 'by hand' })).text, /^src\/App\.tsx:9:/);
  const edit = await call('edit_file', { path: 'src/App.tsx', old_text: 'Paper lamp', new_text: 'Moon lamp' });
  assert.ok(edit.ok, edit.text);
  await live.getByRole('heading', { name: 'Moon lamp' }).waitFor(); // hot reload came through the connector
  const id = Number(edit.text.match(/change (\d+)/)![1]);
  assert.ok((await call('undo_change', { change: id })).ok);
  assert.match(source(), /Paper lamp/);
  assert.match(JSON.parse((await call('run_check', { script: 'hello' })).text).output, /42/);
});

test('a plain HTML folder is served, connected and reloads by itself', async () => {
  const site = path.join(dir, 'site');
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Hello</h1></body></html>');
  fs.writeFileSync(path.join(site, 'style.css'), 'h1 { color: rgb(1, 2, 3); }');
  fs.writeFileSync(path.join(site, '.env'), 'SECRET=1');
  const { command } = (await api('/connect', {})).data;
  const link = start('sh', ['-c', `${command} --port ${LINK + 5}`], site, { npm_config_cache: path.join(dir, 'npm') });
  await until('second connector', () => link.out().includes('is connected to site'));
  const p = await live.context().newPage();
  await p.goto(`http://localhost:${LINK + 5}`);
  assert.equal((await fetch(`http://localhost:${LINK + 5}/.env`)).status, 404);
  assert.match((await call('status')).text, /"site"/);
  assert.match((await call('page_tree')).text, /More than one project/);
  await until('site page', async () => /h1 "Hello"/.test((await call('page_tree', { project: 'site' })).text));
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('h1')!).color), 'rgb(1, 2, 3)');
  assert.ok((await call('edit_file', { project: 'site', path: 'index.html', old_text: 'Hello', new_text: 'Hi there' })).ok);
  await p.getByRole('heading', { name: 'Hi there' }).waitFor();
  assert.match((await call('run_check', { project: 'site', script: 'test' })).text, /--allow-scripts/);
  await p.close();
  process.kill(-link.p.pid!, 'SIGKILL');
  await until('site gone', async () => !(await api('/state')).data.projects.find((x: any) => x.name === 'site').connected);
});

test('undo refuses when the file changed since', async () => {
  const edit = await call('edit_file', { path: 'src/app.css', old_text: '60px', new_text: '64px' });
  fs.appendFileSync(path.join(app, 'src/app.css'), '/* mine */\n');
  const r = await call('undo_change', { change: Number(edit.text.match(/change (\d+)/)![1]) });
  assert.equal(r.ok, false);
  assert.match(fs.readFileSync(path.join(app, 'src/app.css'), 'utf8'), /mine/);
});

test('files outside the project and secrets stay closed', async () => {
  for (const p of ['../outside.txt', 'link.txt', '.env', 'src/../.env', '/etc/passwd', '.git/config']) assert.equal((await call('read_file', { path: p })).ok, false, p);
  for (const p of ['../new.txt', '.git/hooks/x', 'node_modules/x.js', '.env.local', 'link.txt']) assert.equal((await call('write_file', { path: p, content: 'x' })).ok, false, p);
  assert.equal(fs.readFileSync(path.join(dir, 'outside.txt'), 'utf8'), 'outside');
  assert.doesNotMatch((await call('list_files')).text, /\.env/);
  assert.equal((await fetch(`http://localhost:${LINK}/__patchbay/events?page=x`)).status, 403);
  const rebound = await new Promise((ok) => http.get({ port: LINK, host: '127.0.0.1', headers: { host: 'evil.test' } }, (r) => ok(r.statusCode)));
  assert.equal(rebound, 403);
});

test('people only reach their own things', async () => {
  const mine = (await api('/state')).data.projects.find((p: any) => p.name === 'shop').id;
  const change = (await api(`/projects/${mine}/changes`)).data[0].id;
  const r = await fetch(`${URL_}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'eve', password: 'another password' }) });
  const eve = r.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await api('/state', undefined, { cookie: eve })).data.projects.length, 0);
  assert.equal((await api(`/projects/${mine}/live/tree`, {}, { cookie: eve })).status, 400);
  assert.deepEqual((await api(`/projects/${mine}/changes`, undefined, { cookie: eve })).data, []);
  assert.equal((await api(`/changes/${change}/undo`, {}, { cookie: eve })).status, 400);
  assert.equal((await api('/connect', {}, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await api('/login', { name: 'ada', password: 'wrong password' })).status, 401);
});

test('the built-in chat edits code and the workspace shows it', async () => {
  await page.goto(`${URL_}/app`);
  await page.locator('.rows').getByText('main.shop').waitFor();
  await page.getByRole('button', { name: /BuyButton/ }).click();
  await page.getByText('src/App.tsx').first().waitFor();
  await page.getByRole('button', { name: 'Add to chat' }).click();
  await page.getByLabel('Message').press('End');
  await page.getByLabel('Message').pressSequentially('make this say Add to bag');
  await page.keyboard.press('Enter');
  await page.getByText('Done. The button now says').waitFor();
  await live.getByRole('button', { name: 'Add to bag' }).waitFor();
  assert.match(source(), /Add to bag/);
  assert.equal(asked[0].model, 'claude-opus-test');
  assert.equal(asked[1].messages.at(-1).content[0].type, 'tool_result');
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: `${shots}/app.png` });

  // the stored chat opens again and can go on: history has to be complete
  await page.reload();
  await page.locator('.chats .item button').first().click();
  await page.getByText('Done. The button now says').waitFor();
  await page.getByLabel('Message').fill('thanks');
  await page.keyboard.press('Enter');
  await until('third request', () => asked.length >= 3);
  assert.deepEqual(asked[2].messages.map((m: any) => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);

  await page.getByRole('button', { name: 'Changes', exact: true }).click();
  await page.getByText('src/App.tsx').first().click();
  if (shots) await page.screenshot({ path: `${shots}/changes.png` });
});

test('nothing overflows on a phone', async () => {
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
  await phone.context().addCookies([{ name: cookie.split('=')[0], value: cookie.split('=')[1], url: URL_ }]);
  for (const p of ['/', '/mcp', '/app', '/privacy']) {
    await phone.goto(URL_ + p);
    await phone.waitForTimeout(500);
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, p);
    if (shots) await phone.screenshot({ path: `${shots}/phone${p.replace('/', '-')}.png` });
  }
  if (shots) { await page.goto(`${URL_}/mcp`); await page.screenshot({ path: `${shots}/mcp.png` }); }
});

test('removing access cuts it off', async () => {
  for (const g of (await api('/access')).data) await fetch(`${URL_}/api/access/${g.id}`, { method: 'DELETE', headers: { cookie } });
  await assert.rejects(mcp.listTools());
  await until('connector dropped', async () => !(await api('/state')).data.projects.some((p: any) => p.connected));
});
