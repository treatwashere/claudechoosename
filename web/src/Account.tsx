import { useEffect, useState, type FormEvent } from 'react';
import { api, type Me } from './api.ts';
import { Brand, Link } from './ui.tsx';

// Only ever go back to one of our own pages.
const nextPage = () => { const n = new URLSearchParams(location.search).get('next') || ''; return /^\/(app|allow\?request=[\w-]+)$/.test(n) ? n : '/app'; };

export function Account({ mode, me }: { mode: 'login' | 'signup'; me: Me }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const join = mode === 'signup';
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api(`/${mode}`, Object.fromEntries(new FormData(e.currentTarget))); location.assign(nextPage()); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  };
  if (join && !me.signups) return <div className="center"><Brand /><div className="card small"><h1>Sign-ups are closed</h1><p>Ask whoever runs this server for an account.</p><Link to="/login">Log in</Link></div></div>;
  return (
    <div className="center"><Brand />
      <form className="card small" onSubmit={submit}>
        <h1>{join ? 'Create your account' : 'Log in'}</h1>
        <label>Username<input name="name" autoComplete="username" autoCapitalize="none" required maxLength={20} autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete={join ? 'new-password' : 'current-password'} required maxLength={200} minLength={join ? 10 : undefined} />{join && <small>At least 10 characters.</small>}</label>
        {error && <p className="bad" role="alert">{error}</p>}
        <button className="btn solid big" disabled={busy}>{join ? 'Sign up' : 'Log in'}</button>
        <p>{join ? 'Already have an account? ' : 'New here? '}<Link to={(join ? '/login' : '/signup') + location.search}>{join ? 'Log in' : 'Sign up'}</Link></p>
      </form>
    </div>
  );
}

export function Allow({ me }: { me: Me }) {
  const id = new URLSearchParams(location.search).get('request') || '';
  const [ask, setAsk] = useState<{ app: string; returnsTo: string }>();
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!me.user) return location.replace(`/login?next=${encodeURIComponent(`/allow?request=${id}`)}`);
    api(`/allow/${encodeURIComponent(id)}`).then(setAsk, (e) => setError(e.message));
  }, []);
  const decide = async (allow: boolean) => {
    try { const { to } = await api(`/allow/${encodeURIComponent(id)}`, { allow }); setDone(true); location.assign(to); } catch (e) { setError((e as Error).message); }
  };
  if (!me.user) return null;
  return (
    <div className="center"><Brand />
      <div className="card small">
        {error ? <><h1>That didn’t work</h1><p>{error}</p></> : done ? <><h1>Done</h1><p>You can close this and go back to your AI app.</p></> : ask && <>
          <h1>Let {ask.app} use patchbay?</h1>
          <p>In the projects you connect, it can read and change files and run code in your open page. It never sees your password. You can remove it any time under Access.</p>
          <p className="note">Logged in as {me.user.name}. The app gave its own name, and you’ll be sent back to <b>{ask.returnsTo}</b>. Only allow this if you just started it.</p>
          <div className="pair"><button className="btn dim big" onClick={() => decide(false)}>Don’t allow</button><button className="btn solid big" onClick={() => decide(true)}>Allow</button></div>
        </>}
      </div>
    </div>
  );
}

export const Privacy = () => (
  <div className="plain"><header className="top"><Brand /></header>
    <main className="prose"><h1>Privacy</h1>
      <p>patchbay runs on the server you’re looking at. No analytics, no outside scripts.</p>
      <h2>What it keeps</h2><p>Your username and a scrambled password. Chats, saved scripts and things it was asked to remember. For each file change made through patchbay, the file before and after, so it can be undone.</p>
      <h2>What it reads</h2><p>Files in the folder where you run the connector, and the page you open through it, when you or your AI app ask. The connector never opens .env files, private keys or anything outside that folder.</p>
      <h2>Where it goes</h2><p>The built-in chat sends your messages, and the files and page content it reads, to Anthropic. An AI app you connect gets what it asks for. Looking up docs asks GitHub and npm for the page’s name.</p>
    </main>
  </div>
);
