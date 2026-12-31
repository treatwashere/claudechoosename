import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { config } from './config.ts';

fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
const sql = new DatabaseSync(path.join(config.dataDir, 'patchbay.db'));
sql.exec(`
pragma journal_mode = wal;
pragma foreign_keys = on;
create table if not exists users (id text primary key, name text not null unique collate nocase, pass text not null, created integer not null);
create table if not exists sessions (hash text primary key, user_id text not null references users on delete cascade, expires integer not null);
-- kind: connector (runs next to a project), app (pasted into an AI app), access/refresh (OAuth)
create table if not exists tokens (id text primary key, hash text not null unique, user_id text not null references users on delete cascade,
  kind text not null, label text not null, client_id text, grant_id text, expires integer, created integer not null, used integer);
create table if not exists oauth_clients (id text primary key, info text not null, created integer not null);
create table if not exists projects (id text primary key, user_id text not null references users on delete cascade, key text not null,
  name text not null, seen integer not null, unique (user_id, key));
create table if not exists changes (id integer primary key, project_id text not null references projects on delete cascade, path text not null,
  before text, after text, source text not null, created integer not null, undone integer not null default 0);
create table if not exists scripts (id text primary key, user_id text not null references users on delete cascade, project_id text references projects on delete set null,
  title text not null, description text not null, code text not null, worked integer not null default 0, created integer not null);
create table if not exists memories (id text primary key, project_id text not null references projects on delete cascade, text text not null, created integer not null);
create table if not exists chats (id text primary key, user_id text not null references users on delete cascade, project_id text references projects on delete set null,
  title text not null, messages text not null, updated integer not null);
create index if not exists changes_project on changes (project_id, id);
create index if not exists chats_user on chats (user_id, updated);
`);

export const all = <T>(q: string, ...args: SQLInputValue[]) => sql.prepare(q).all(...args) as T[];
export const get = <T>(q: string, ...args: SQLInputValue[]) => sql.prepare(q).get(...args) as T | undefined;
export const run = (q: string, ...args: SQLInputValue[]) => sql.prepare(q).run(...args);

export const newId = () => randomUUID();
export const newToken = (prefix: string) => `${prefix}_${randomBytes(32).toString('base64url')}`;
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export type User = { id: string; name: string };
export type Project = { id: string; user_id: string; key: string; name: string; seen: number };
export type Change = { id: number; project_id: string; path: string; before: string | null; after: string | null; source: string; created: number; undone: number };
export type Script = { id: string; user_id: string; project_id: string | null; title: string; description: string; code: string; worked: number; created: number };
export type Memory = { id: string; project_id: string; text: string; created: number };
