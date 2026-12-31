import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from './config.ts';
import { get, hash, newId, newToken, run, type User } from './db.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }, (e, k) => (e ? no(e) : ok(k))));

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}
async function checkPassword(password: string, stored: string) {
  const [salt, key] = stored.split(':').map((s) => Buffer.from(s, 'base64'));
  return timingSafeEqual(await derive(password, salt), key);
}
// Compared against when the username is unknown, so both cases take the same time.
const nobody = await hashPassword(randomBytes(16).toString('hex'));

const tries = new Map<string, { n: number; until: number }>();
setInterval(() => { for (const [k, t] of tries) if (t.until < Date.now()) tries.delete(k); }, 60_000).unref();
export function limit(key: string, max: number, windowMs: number) {
  const t = tries.get(key);
  if (!t || t.until < Date.now()) return void tries.set(key, { n: 1, until: Date.now() + windowMs });
  if (++t.n > max) throw new HttpError(429, 'Too many tries. Wait a few minutes.');
}

const COOKIE = config.secure ? '__Host-patchbay' : 'patchbay';
const MONTH = 30 * 86400_000;

function startSession(res: Response, userId: string) {
  const token = newToken('s');
  run('insert into sessions values (?, ?, ?)', hash(token), userId, Date.now() + MONTH);
  run('delete from sessions where expires < ?', Date.now());
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.secure, path: '/', maxAge: MONTH });
}
const sessionToken = (req: Request) =>
  req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

export function currentUser(req: Request): User | undefined {
  const token = sessionToken(req);
  if (!token) return undefined;
  return get<User>('select u.id, u.name from sessions s join users u on u.id = s.user_id where s.hash = ? and s.expires > ?', hash(token), Date.now());
}

export async function signUp(req: Request, res: Response) {
  if (!config.signups) throw new HttpError(403, 'Sign-ups are closed on this server.');
  limit(`signup ${req.ip}`, 10, 3600_000);
  const { name, password } = credentials(req);
  if (!/^[a-z0-9_]{3,20}$/i.test(name)) throw new HttpError(400, 'Usernames are 3 to 20 letters, numbers or underscores.');
  if (password.length < 10) throw new HttpError(400, 'Use at least 10 characters for your password.');
  const pass = await hashPassword(password);
  if (get('select 1 from users where name = ?', name)) throw new HttpError(409, 'That username is taken.');
  const id = newId();
  run('insert into users values (?, ?, ?, ?)', id, name, pass, Date.now());
  startSession(res, id);
  return { id, name };
}

export async function logIn(req: Request, res: Response) {
  const { name, password } = credentials(req);
  limit(`login ${req.ip}`, 50, 900_000);
  limit(`login ${name.toLowerCase()}`, 15, 900_000);
  const user = get<User & { pass: string }>('select id, name, pass from users where name = ?', name);
  if (!(await checkPassword(password, user?.pass ?? nobody)) || !user) throw new HttpError(401, 'That username and password don’t match.');
  startSession(res, user.id);
  return { id: user.id, name: user.name };
}

export function logOut(req: Request, res: Response) {
  const token = sessionToken(req);
  if (token) run('delete from sessions where hash = ?', hash(token));
  res.clearCookie(COOKIE, { path: '/', secure: config.secure });
}

function credentials(req: Request) {
  const { name, password } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || typeof password !== 'string' || password.length > 200) throw new HttpError(400, 'Enter a username and password.');
  return { name: name.trim(), password };
}

export type Token = { id: string; user_id: string; kind: string; label: string; client_id: string | null; grant_id: string | null; expires: number | null };
export function makeToken(userId: string, kind: string, label: string, more: { clientId?: string; grantId?: string; ttl?: number } = {}) {
  const token = newToken(`pb_${kind}`);
  const id = newId();
  const now = Date.now();
  run('insert into tokens values (?, ?, ?, ?, ?, ?, ?, ?, ?, null)', id, hash(token), userId, kind, label, more.clientId ?? null, more.grantId ?? null, more.ttl ? now + more.ttl : null, now);
  return { id, token };
}
export function findToken(token: string, ...kinds: string[]) {
  const t = get<Token>('select * from tokens where hash = ? and (expires is null or expires > ?)', hash(token), Date.now());
  if (!t || !kinds.includes(t.kind)) return undefined;
  run('update tokens set used = ? where id = ?', Date.now(), t.id);
  return t;
}
