// Live connections to people's projects.
import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { findToken } from './auth.ts';
import { all, get, newId, run, type Project } from './db.ts';

export type Page = { id: string; url: string; title: string; fps: number; errors: number };
type Info = { key: string; name: string; address: string; scripts: string[]; allowScripts: boolean; uses: string[] };
type Wait = { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export class Connection {
  pages: Page[] = [];
  ms = 0;
  ws: WebSocket;
  project: Project;
  info: Info;
  tokenId: string;
  #next = 1;
  #waiting = new Map<number, Wait>();
  constructor(ws: WebSocket, project: Project, info: Info, tokenId: string) {
    this.ws = ws;
    this.project = project;
    this.info = info;
    this.tokenId = tokenId;
  }
  call<T = any>(cmd: string, args: unknown = {}, timeout = 40_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = this.#next++;
      const timer = setTimeout(() => { this.#waiting.delete(id); reject(new Error(`${this.project.name} didn't answer in time.`)); }, timeout);
      this.#waiting.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, cmd, args }));
    });
  }
  answer(msg: { id: number; ok: boolean; result?: unknown; error?: string }) {
    const w = this.#waiting.get(msg.id);
    if (!w) return;
    clearTimeout(w.timer);
    this.#waiting.delete(msg.id);
    if (msg.ok) w.resolve(msg.result);
    else w.reject(new Error(String(msg.error)));
  }
  close() {
    for (const w of this.#waiting.values()) { clearTimeout(w.timer); w.reject(new Error(`${this.project.name} disconnected.`)); }
    this.#waiting.clear();
  }
}

export const connections = new Map<string, Connection>(); // by project id

const HOWTO = 'Run the connector in the project folder: log in to patchbay on the web and press "Connect a project" for the command.';

export function pick(userId: string, wanted?: string): Connection {
  const mine = [...connections.values()].filter((c) => c.project.user_id === userId);
  if (wanted) {
    const hits = mine.filter((c) => c.project.id === wanted || c.project.name.toLowerCase() === wanted.toLowerCase());
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) throw new Error(`Several connected projects are called ${wanted}. Use an id: ${hits.map((c) => c.project.id).join(', ')}.`);
    throw new Error(`${wanted} isn't connected. Connected now: ${mine.map((c) => c.project.name).join(', ') || 'nothing'}. ${HOWTO}`);
  }
  if (!mine.length) throw new Error(`No project is connected. ${HOWTO}`);
  if (mine.length > 1) throw new Error(`More than one project is connected. Say which with "project": ${mine.map((c) => `${c.project.name} (${c.project.id})`).join(', ')}.`);
  return mine[0];
}

export function dropToken(tokenId: string) {
  for (const c of connections.values()) if (c.tokenId === tokenId) c.ws.close();
}

const text = (v: unknown, max: number) => String(v ?? '').slice(0, max);
const words = (v: unknown) => (Array.isArray(v) ? v.slice(0, 50).map((s) => text(s, 60)) : []);

export function listen(server: Server) {
  const wss = new WebSocketServer({ server, path: '/connector', maxPayload: 12_000_000 });
  wss.on('connection', (ws) => {
    let conn: Connection | undefined;
    let alive = true;
    ws.on('error', () => {});
    const hello = setTimeout(() => ws.close(), 5000);
    const beat = setInterval(async () => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
      if (!conn) return;
      const from = performance.now();
      try { await conn.call('ping', {}, 4000); conn.ms = Math.round(performance.now() - from); } catch { /* shown as offline when it closes */ }
    }, 5000);
    ws.on('pong', () => { alive = true; });
    ws.on('message', (raw) => {
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return ws.close(); }
      if (!conn) {
        clearTimeout(hello);
        const token = msg.event === 'hello' && findToken(text(msg.token, 200), 'connector');
        if (!token) { ws.send(JSON.stringify({ event: 'refused', reason: 'That token doesn’t work any more. Get a new command from "Connect a project".' })); return ws.close(); }
        const p = msg.project ?? {};
        const info: Info = {
          key: text(p.key, 64), name: text(p.name, 80) || 'project', address: /^http:\/\/localhost:\d+$/.test(p.address) ? p.address : '',
          scripts: words(p.scripts), allowScripts: p.allowScripts === true, uses: words(p.uses),
        };
        run('insert into projects values (?, ?, ?, ?, ?) on conflict (user_id, key) do update set name = excluded.name, seen = excluded.seen', newId(), token.user_id, info.key, info.name, Date.now());
        const project = get<Project>('select * from projects where user_id = ? and key = ?', token.user_id, info.key)!;
        const old = connections.get(project.id);
        if (old) { old.ws.send(JSON.stringify({ event: 'refused', reason: 'This project was connected again from another terminal.' })); old.ws.close(); }
        conn = new Connection(ws, project, info, token.id);
        connections.set(project.id, conn);
        ws.send(JSON.stringify({ event: 'ready', name: project.name }));
      } else if (msg.event === 'pages') {
        conn.pages = (Array.isArray(msg.pages) ? msg.pages : []).slice(0, 20).map((p: any) => ({ id: text(p.id, 20), url: text(p.url, 500), title: text(p.title, 200), fps: Number(p.fps) || 0, errors: Number(p.errors) || 0 }));
      } else if (typeof msg.id === 'number') conn.answer(msg);
    });
    ws.on('close', () => {
      clearTimeout(hello);
      clearInterval(beat);
      if (!conn) return;
      conn.close();
      run('update projects set seen = ? where id = ?', Date.now(), conn.project.id);
      if (connections.get(conn.project.id) === conn) connections.delete(conn.project.id);
    });
  });
}

export const projectsOf = (userId: string) =>
  all<Project>('select * from projects where user_id = ? order by seen desc', userId).map((p) => {
    const c = connections.get(p.id);
    return { id: p.id, name: p.name, seen: p.seen, connected: !!c, ms: c?.ms, address: c?.info.address, uses: c?.info.uses, scripts: c?.info.scripts, allowScripts: c?.info.allowScripts, pages: c?.pages ?? [] };
  });
