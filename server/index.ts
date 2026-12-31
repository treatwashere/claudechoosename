import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { currentUser, HttpError, limit, logIn, logOut, makeToken, signUp } from './auth.ts';
import { dropToken, listen, pick, projectsOf } from './bridge.ts';
import { chat, chatReady, readChat } from './chat.ts';
import { config } from './config.ts';
import { all, get, run, type User } from './db.ts';
import { handleMcp } from './mcp.ts';
import { decideRequest, describeRequest, provider } from './oauth.ts';
import { connectorPath, connectorTar } from './package.ts';
import { undo } from './tools.ts';

const app = express();
app.disable('x-powered-by');
if (config.secure) app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.set({
    'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  });
  next();
});

// ---- MCP, with OAuth so AI apps can log people in
const resource = new URL(`${config.publicUrl}/mcp`);
app.use(mcpAuthRouter({ provider, issuerUrl: new URL(config.publicUrl), resourceServerUrl: resource, resourceName: 'patchbay', scopesSupported: ['patchbay'] }));
const bearer = requireBearerAuth({ verifier: provider, resourceMetadataUrl: `${config.publicUrl}/.well-known/oauth-protected-resource/mcp` });
app.get('/mcp', (req, res, next) => (req.headers.accept?.includes('text/html') ? sendApp(res) : next()));
app.post('/mcp', bearer, express.json({ limit: '4mb' }), handleMcp);
app.all('/mcp', bearer, (_req, res) => void res.status(405).set('allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Use POST.' }, id: null }));

app.get(connectorPath, (_req, res) => void res.type('application/gzip').send(connectorTar));

// ---- the web app's API
const api = express.Router();
api.use((req, _res, next) => {
  // Only our own pages may change things with someone's cookie.
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) throw new HttpError(403, 'Wrong origin.');
  next();
});
api.use(express.json({ limit: '1mb' }));
type Handler = (user: User, req: Request, res: Response) => unknown;
const mine = (h: Handler) => async (req: Request, res: Response) => {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, 'Log in first.');
  const out = await h(user, req, res);
  if (!res.headersSent) res.json(out ?? { ok: true });
};
const param = (req: Request, name: string) => String(req.params[name]);

api.post('/signup', async (req, res) => void res.json(await signUp(req, res)));
api.post('/login', async (req, res) => void res.json(await logIn(req, res)));
api.post('/logout', (req, res) => { logOut(req, res); res.json({ ok: true }); });
api.get('/me', (req, res) => void res.json({ user: currentUser(req) ?? null, chatReady, signups: config.signups, url: config.publicUrl }));

api.get('/state', mine((u) => ({
  projects: projectsOf(u.id),
  chats: all('select id, title, project_id as project, updated from chats where user_id = ? order by updated desc limit 60', u.id),
})));
api.post('/connect', mine((u) => {
  limit(`connect ${u.id}`, 30, 3600_000);
  const { token } = makeToken(u.id, 'connector', 'Connector');
  return { command: `npx -y ${config.publicUrl}${connectorPath} --token ${token}` };
}));
api.post('/app-token', mine((u) => { limit(`app ${u.id}`, 30, 3600_000); return { token: makeToken(u.id, 'app', 'AI app (token)').token }; }));
api.get('/access', mine((u) => all(`select id, kind, label, created, used from tokens where user_id = ? and kind != 'refresh' order by created desc`, u.id)));
api.delete('/access/:id', mine((u, req) => {
  const t = get<{ id: string; grant_id: string | null }>('select id, grant_id from tokens where id = ? and user_id = ?', param(req, 'id'), u.id);
  if (!t) return;
  if (t.grant_id) run('delete from tokens where grant_id = ?', t.grant_id); else run('delete from tokens where id = ?', t.id);
  dropToken(t.id);
}));

const LIVE = new Set(['tree', 'inspect', 'set', 'highlight', 'console', 'network', 'run']);
api.post('/projects/:id/live/:cmd', mine((u, req) => {
  if (!LIVE.has(param(req, 'cmd'))) throw new HttpError(404, 'No such command.');
  return pick(u.id, param(req, 'id')).call(param(req, 'cmd'), req.body ?? {}).then((result) => ({ result }));
}));
api.get('/projects/:id/changes', mine((u, req) => all(
  'select c.id, c.path, c.before, c.after, c.source, c.created, c.undone from changes c join projects p on p.id = c.project_id where p.id = ? and p.user_id = ? order by c.id desc limit 40', param(req, 'id'), u.id)));
api.post('/changes/:id/undo', mine((u, req) => undo(u.id, Number(req.params.id)).then((message) => ({ message }))));
api.get('/projects/:id/memories', mine((u, req) => all('select m.id, m.text from memories m join projects p on p.id = m.project_id where p.id = ? and p.user_id = ? order by m.created', param(req, 'id'), u.id)));
api.delete('/memories/:id', mine((u, req) => void run('delete from memories where id = ? and project_id in (select id from projects where user_id = ?)', param(req, 'id'), u.id)));
api.get('/scripts', mine((u) => all('select id, title, description, code, worked, created from scripts where user_id = ? order by created desc limit 200', u.id)));
api.delete('/scripts/:id', mine((u, req) => void run('delete from scripts where id = ? and user_id = ?', param(req, 'id'), u.id)));

api.get('/chats/:id', mine((u, req) => readChat(u.id, param(req, 'id'))));
api.delete('/chats/:id', mine((u, req) => void run('delete from chats where id = ? and user_id = ?', param(req, 'id'), u.id)));
api.post('/chat', mine((u, req, res) => { limit(`chat ${u.id}`, 60, 3600_000); return chat(u.id, req.body ?? {}, res); }));

api.get('/allow/:id', mine((_u, req) => describeRequest(param(req, 'id'))));
api.post('/allow/:id', mine((u, req) => ({ to: decideRequest(param(req, 'id'), u.id, req.body?.allow === true) })));
api.use(() => { throw new HttpError(404, 'Not found.'); });
app.use('/api', api);

// ---- pages
const dist = path.resolve(import.meta.dirname, '../dist');
const sendApp = (res: Response) => void res.set('cache-control', 'no-cache').sendFile(path.join(dist, 'index.html'));
app.use(express.static(dist, { index: false, maxAge: '1h' }));
app.get(['/', '/login', '/signup', '/app', '/allow', '/privacy'], (_req, res) => sendApp(res));
app.use((_req, res) => void res.status(404).type('text').send('Not found'));

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  const status = err instanceof HttpError ? err.status : (err as { status?: number }).status ?? 400;
  res.status(status >= 400 && status < 600 ? status : 500).json({ error: err instanceof Error ? err.message : 'Something went wrong.' });
});

if (!fs.existsSync(path.join(dist, 'index.html'))) console.warn('The web app isn’t built yet. Run: npm run build');
const server = app.listen(config.port, config.host, () => console.log(`patchbay is on ${config.publicUrl}${chatReady ? '' : ' (built-in chat is off: no ANTHROPIC_API_KEY)'}`));
listen(server);
