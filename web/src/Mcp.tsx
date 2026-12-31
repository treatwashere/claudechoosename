import { useState } from 'react';
import type { Me } from './api.ts';
import { Brand, Copy, Icon, Link } from './ui.tsx';

type App = { name: string; steps: (url: string) => { text: string; copy?: string }[]; note?: string };
const cfg = (key: string, entry: object) => JSON.stringify({ [key]: { patchbay: entry } }, null, 2);
const APPS: App[] = [
  { name: 'Claude Code', steps: (u) => [{ text: 'Run this in your terminal', copy: `claude mcp add --transport http patchbay ${u}` }, { text: 'Start claude, type /mcp and pick patchbay' }, { text: 'Log in and press Allow' }] },
  { name: 'Claude app', steps: (u) => [{ text: 'Open Customize > Connectors and add a custom connector' }, { text: 'Name it patchbay and paste this address', copy: u }, { text: 'Log in and press Allow' }, { text: 'Turn it on in your chat' }], note: 'The Claude app connects from the internet, so patchbay has to run on a public https address. On localhost, use Claude Code, Codex, Cursor or VS Code.' },
  { name: 'Codex', steps: (u) => [{ text: 'Run this in your terminal', copy: `codex mcp add patchbay --url ${u}` }, { text: 'Log in and press Allow', copy: 'codex mcp login patchbay' }] },
  { name: 'Cursor', steps: (u) => [{ text: 'Add this to ~/.cursor/mcp.json', copy: cfg('mcpServers', { url: u }) }, { text: 'Open Cursor’s MCP settings and press Connect' }, { text: 'Log in and press Allow' }] },
  { name: 'VS Code', steps: (u) => [{ text: 'Run this in your terminal', copy: `code --add-mcp '${JSON.stringify({ name: 'patchbay', type: 'http', url: u })}'` }, { text: 'Start the server when VS Code asks' }, { text: 'Log in and press Allow' }] },
  { name: 'Gemini CLI', steps: (u) => [{ text: 'Run this in your terminal', copy: `gemini mcp add --transport http patchbay ${u}` }, { text: 'Start gemini and type this', copy: '/mcp auth patchbay' }, { text: 'Log in and press Allow' }] },
];
const GET: [Parameters<typeof Icon>[0]['name'], string, string][] = [
  ['play', '#3ddc84', 'Run code in your page and see what changed'], ['tree', '#38d5e8', 'Read the element tree, React components, console and requests'],
  ['code', '#ffd23f', 'Edit your files, with undo for every change'], ['clock', '#ff9a3d', 'Reuse scripts that already worked in your project'], ['book', '#5aa8ff', 'Look up MDN and npm docs as they are today'],
];

export function McpPage({ me }: { me: Me }) {
  const [app, setApp] = useState(APPS[0]);
  return (
    <div className="plain">
      <header className="top"><Brand /><nav>{me.user ? <Link to="/app">Open patchbay</Link> : <Link to="/login">Log in</Link>}</nav></header>
      <main className="mcp">
        <section><h1>Connect your AI app to patchbay</h1>
          <p>Use Claude, Codex, Cursor or any MCP app. Run the connector in your project and your AI can read your live page, edit your files and check that it worked.</p>
          {!me.user && me.signups && <Link to="/signup" className="btn solid big">Create your account</Link>}
          {me.user && <Link to="/app" className="btn solid big">Connect a project</Link>}
        </section>
        <section className="card"><h2>Set it up</h2><p>Pick your app. You’ll log in to patchbay when it asks.</p>
          <div className="picker" role="group" aria-label="Your AI app">{APPS.map((a) => <button key={a.name} aria-pressed={a === app} onClick={() => setApp(a)}>{a.name}</button>)}</div>
          <ol>{app.steps(`${me.url}/mcp`).map((s) => <li key={s.text}><div>{s.text}{s.copy && <Copy text={s.copy} />}</div></li>)}</ol>
          {app.note && <p className="note">{app.note}</p>}
        </section>
        <section className="card"><h2>What you get</h2><p>Your AI app, your live page.</p>
          <ul className="gets">{GET.map(([icon, color, text]) => <li key={text}><span style={{ color }}><Icon name={icon} /></span>{text}</li>)}</ul>
        </section>
      </main>
    </div>
  );
}
