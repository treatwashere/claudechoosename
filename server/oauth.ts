import type { OAuthServerProvider, AuthorizationParams } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import { InvalidGrantError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';
import { findToken, HttpError, makeToken } from './auth.ts';
import { config } from './config.ts';
import { get, hash, newId, newToken, run } from './db.ts';

const HOUR = 3600_000;
type Pending = { client: OAuthClientInformationFull; params: AuthorizationParams; expires: number };
type Code = { userId: string; clientId: string; params: AuthorizationParams; expires: number };
// Short-lived, so memory is enough: a restart just means pressing connect again.
const pending = new Map<string, Pending>();
const codes = new Map<string, Code>();
setInterval(() => {
  for (const m of [pending, codes]) for (const [k, v] of m) if (v.expires < Date.now()) m.delete(k);
}, 60_000).unref();

const appName = (c: OAuthClientInformationFull) => (c.client_name || 'An app').slice(0, 60);

export function describeRequest(id: string) {
  const p = pending.get(id);
  if (!p || p.expires < Date.now()) throw new HttpError(404, 'This request has expired. Start again from your AI app.');
  return { app: appName(p.client), returnsTo: new URL(p.params.redirectUri).host || new URL(p.params.redirectUri).protocol };
}
export function decideRequest(id: string, userId: string, allow: boolean) {
  describeRequest(id);
  const { client, params } = pending.get(id)!;
  pending.delete(id);
  const back = new URL(params.redirectUri);
  if (params.state) back.searchParams.set('state', params.state);
  if (allow) {
    const code = newToken('code');
    codes.set(hash(code), { userId, clientId: client.client_id, params, expires: Date.now() + 5 * 60_000 });
    back.searchParams.set('code', code);
  } else back.searchParams.set('error', 'access_denied');
  return back.href;
}

function issue(userId: string, client: OAuthClientInformationFull, grantId: string) {
  const more = { clientId: client.client_id, grantId };
  const access = makeToken(userId, 'access', appName(client), { ...more, ttl: HOUR });
  const refresh = makeToken(userId, 'refresh', appName(client), { ...more, ttl: 60 * 24 * HOUR });
  run('delete from tokens where expires < ?', Date.now());
  return { access_token: access.token, token_type: 'bearer', expires_in: HOUR / 1000, refresh_token: refresh.token, scope: 'patchbay' };
}
const checkResource = (resource?: URL) => {
  if (resource && resource.href.replace(/\/$/, '') !== `${config.publicUrl}/mcp`) throw new InvalidGrantError('That is not this server.');
};

export const provider: OAuthServerProvider = {
  clientsStore: {
    getClient: (id) => {
      const row = get<{ info: string }>('select info from oauth_clients where id = ?', id);
      return row && JSON.parse(row.info);
    },
    registerClient: (client) => {
      // The SDK fills in the id before it calls this.
      const full = { client_id: newId(), client_id_issued_at: Math.floor(Date.now() / 1000), ...client } as OAuthClientInformationFull;
      run('insert into oauth_clients values (?, ?, ?)', full.client_id, JSON.stringify(full), Date.now());
      return full;
    },
  },
  async authorize(client, params, res) {
    checkResource(params.resource);
    const id = newToken('req');
    pending.set(id, { client, params, expires: Date.now() + 10 * 60_000 });
    res.redirect(302, `/allow?request=${id}`);
  },
  async challengeForAuthorizationCode(client, code) {
    const c = codes.get(hash(code));
    if (!c || c.clientId !== client.client_id || c.expires < Date.now()) throw new InvalidGrantError('That code has expired.');
    return c.params.codeChallenge;
  },
  async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
    const c = codes.get(hash(code));
    codes.delete(hash(code));
    if (!c || c.clientId !== client.client_id || c.expires < Date.now()) throw new InvalidGrantError('That code has expired.');
    if (redirectUri && redirectUri !== c.params.redirectUri) throw new InvalidGrantError('redirect_uri does not match.');
    checkResource(resource);
    return issue(c.userId, client, newId());
  },
  async exchangeRefreshToken(client, refreshToken, _scopes, resource) {
    checkResource(resource);
    const t = findToken(refreshToken, 'refresh');
    if (!t || t.client_id !== client.client_id || !t.grant_id) throw new InvalidGrantError('Log in again.');
    run('delete from tokens where grant_id = ?', t.grant_id);
    return issue(t.user_id, client, t.grant_id);
  },
  async verifyAccessToken(token) {
    const t = findToken(token, 'access', 'app');
    if (!t) throw new InvalidTokenError('Log in again.');
    return {
      token, clientId: t.client_id ?? t.id, scopes: ['patchbay'],
      expiresAt: Math.floor((t.expires ?? Date.now() + HOUR) / 1000), extra: { userId: t.user_id, label: t.label },
    };
  },
  async revokeToken(client, { token }) {
    const t = findToken(token, 'access', 'refresh');
    if (t?.grant_id && t.client_id === client.client_id) run('delete from tokens where grant_id = ?', t.grant_id);
  },
};
