import { useCallback, useEffect, useRef, useState } from 'react';
import { api, streamChat, type ChatRow, type Me, type Project, type Shown, type ToolCall } from './api.ts';
import { Panel } from './Panel.tsx';
import { Brand, Copy, Icon, Link } from './ui.tsx';

export function Workspace({ me }: { me: Me }) {
  const [state, setState] = useState<{ projects: Project[]; chats: ChatRow[] }>();
  const [picked, setPicked] = useState<string>();
  const [chatId, setChatId] = useState<string>();
  const [dialog, setDialog] = useState<'connect' | 'access'>();
  const [side, setSide] = useState(false);
  const [tools, setTools] = useState(innerWidth > 1000);
  const [draft, setDraft] = useState('');
  const load = useCallback(() => api('/state').then(setState, () => {}), []);
  useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, 2000); return () => clearInterval(t); }, [load]);
  if (!state) return null;
  const project = state.projects.find((p) => p.id === picked) ?? state.projects.find((p) => p.connected) ?? state.projects[0];
  const page = project?.pages[0];
  const toChat = (text: string) => { setDraft((d) => (d ? `${d}\n${text}` : text)); if (innerWidth <= 1000) setTools(false); document.getElementById('say')?.focus(); };

  return (
    <div className="work">
      <aside className={`side ${side ? 'show' : ''}`}>
        <div className="sidetop"><Brand /><button className="icon only-small" aria-label="Close menu" onClick={() => setSide(false)}><Icon name="close" /></button></div>
        <button className="btn dim wide" onClick={() => { setChatId(undefined); setSide(false); }}><Icon name="plus" size={14} /> New chat</button>
        <h2>Projects</h2>
        {state.projects.map((p) => <button key={p.id} className={`item ${p.id === project?.id ? 'on' : ''}`} onClick={() => { setPicked(p.id); setSide(false); }}><span className={`dot ${p.connected ? 'live' : ''}`} />{p.name}</button>)}
        <button className="item add" onClick={() => setDialog('connect')}><Icon name="plus" size={14} /> Connect a project</button>
        <h2>Chats</h2>
        <div className="chats">{state.chats.map((c) => (
          <div key={c.id} className={`item ${c.id === chatId ? 'on' : ''}`}><button onClick={() => { setChatId(c.id); if (c.project) setPicked(c.project); setSide(false); }}>{c.title}</button>
            <button className="icon" aria-label={`Delete ${c.title}`} onClick={async () => { if (!confirm('Delete this chat?')) return; await api(`/chats/${c.id}`, undefined, 'DELETE'); if (c.id === chatId) setChatId(undefined); void load(); }}><Icon name="trash" size={14} /></button></div>))}</div>
        <div className="foot"><Link to="/mcp">MCP</Link><button onClick={() => setDialog('access')}>Access</button><button onClick={async () => { await api('/logout', {}); location.assign('/'); }}>Log out</button></div>
      </aside>
      <main className="mid">
        <div className="hud">
          <button className="icon only-small" aria-label="Menu" onClick={() => setSide(true)}><Icon name="menu" /></button>
          <div><b className={project?.connected ? '' : 'off'}>{project?.name ?? 'patchbay'}</b><span>{project?.connected ? (page ? page.title || page.url : 'Connected, no page open') : project ? 'Not connected' : 'No projects yet'}</span></div>
          {page && <span className="stat"><b>{page.fps}</b> fps</span>}{project?.connected && project.ms !== undefined && <span className="stat"><b>{project.ms}</b> ms</span>}
          {project?.connected && project.address && <a className="btn dim" href={project.address} target="_blank" rel="noreferrer"><Icon name="open" size={14} /> Open page</a>}
          {project && <button className="btn dim" aria-pressed={tools} onClick={() => setTools(!tools)}>{tools ? 'Hide' : 'Show'} tools</button>}
        </div>
        {project ? <Chat key={chatId ?? 'new'} me={me} project={project} chatId={chatId} setChatId={setChatId} draft={draft} setDraft={setDraft} reload={load} />
          : <div className="start"><h1>Connect your first project</h1><Connect /></div>}
      </main>
      {project && tools && <Panel project={project} toChat={toChat} close={() => setTools(false)} />}
      {dialog && <Modal title={dialog === 'connect' ? 'Connect a project' : 'Access'} close={() => setDialog(undefined)}>{dialog === 'connect' ? <Connect /> : <Access />}</Modal>}
    </div>
  );
}

function Modal({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return <dialog ref={ref} onClose={close} onClick={(e) => { if (e.target === ref.current) close(); }}><div className="sheet"><header><h1>{title}</h1><button className="icon" aria-label="Close" onClick={close}><Icon name="close" /></button></header>{children}</div></dialog>;
}

function Connect() {
  const [command, setCommand] = useState('');
  const [dev, setDev] = useState(true);
  const [port, setPort] = useState('5173');
  const [scripts, setScripts] = useState(false);
  const [error, setError] = useState('');
  const full = `${command}${dev && port ? ` --app ${port}` : ''}${scripts ? ' --allow-scripts' : ''}`;
  return (
    <div className="connect">
      <div className="picker two" role="group" aria-label="Kind of project"><button aria-pressed={dev} onClick={() => setDev(true)}>React, TypeScript or any dev server</button><button aria-pressed={!dev} onClick={() => setDev(false)}>Plain HTML, CSS and JS</button></div>
      {dev && <label className="inline">Start your dev server as usual. Its port is <input inputMode="numeric" aria-label="Dev server port" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} /></label>}
      <label className="inline"><input type="checkbox" checked={scripts} onChange={(e) => setScripts(e.target.checked)} /> Let the AI run package.json scripts, like typecheck and test</label>
      {command ? <><p>Run this in your project folder. It needs Node 22 or newer.</p><Copy text={full} /><p className="hint">It has your private token in it, so don’t share it. Leave it running, then open the address it prints.</p></>
        : <button className="btn solid big" onClick={() => api('/connect', {}).then((r) => setCommand(r.command), (e) => setError(e.message))}>Get my command</button>}
      {error && <p className="bad" role="alert">{error}</p>}
    </div>
  );
}

type Grant = { id: string; kind: string; label: string; created: number; used: number | null };
function Access() {
  const [list, setList] = useState<Grant[]>([]);
  const [token, setToken] = useState('');
  const load = () => api<Grant[]>('/access').then(setList, () => {});
  useEffect(() => { void load(); }, []);
  return (
    <div className="connect"><p>Connectors and AI apps that can reach your projects.</p>
      <ul className="grants">{list.map((g) => <li key={g.id}><div><b>{g.label}</b><small>{g.used ? `Last used ${new Date(g.used).toLocaleString()}` : `Made ${new Date(g.created).toLocaleString()}, never used`}</small></div><button className="btn dim" onClick={async () => { await api(`/access/${g.id}`, undefined, 'DELETE'); void load(); }}>Remove</button></li>)}{!list.length && <li>Nothing yet.</li>}</ul>
      <p className="hint">AI apps normally log in by themselves. For one that can’t, make a token and send it as “Authorization: Bearer”.</p>
      {token ? <Copy text={token} /> : <button className="btn dim" onClick={() => api('/app-token', {}).then((r) => { setToken(r.token); void load(); })}>Make a token</button>}
    </div>
  );
}

const DOING: Record<string, [string, (i: any) => string]> = {
  status: ['Looked at what’s connected', () => ''], list_files: ['Listed files', (i) => i.folder ?? ''], read_file: ['Read', (i) => i.path], search_files: ['Searched for', (i) => i.text], edit_file: ['Edited', (i) => i.path],
  write_file: ['Wrote', (i) => i.path], delete_file: ['Deleted', (i) => i.path], recent_changes: ['Looked at recent changes', () => ''], undo_change: ['Undid change', (i) => String(i.change)], page_tree: ['Read the page', (i) => i.target ?? ''],
  inspect_element: ['Inspected', (i) => i.target], run_js: ['Ran code in the page', () => ''], read_console: ['Read the console', () => ''], read_network: ['Read network requests', () => ''], run_check: ['Ran', (i) => i.script],
  save_script: ['Saved', (i) => i.title], find_scripts: ['Looked through saved scripts', (i) => i.text ?? ''], remember: ['Remembered', (i) => i.text], lookup_docs: ['Looked up', (i) => i.name],
};
function Step({ tool }: { tool: ToolCall }) {
  const [verb, what] = DOING[tool.name] ?? [tool.name, () => ''];
  return <details className={`step ${tool.ok === undefined ? 'busy' : tool.ok ? '' : 'failed'}`}><summary>{verb} <code>{tool.input ? what(tool.input) : ''}</code>{tool.ok === false && ' (didn’t work)'}</summary>
    {tool.input?.code && <pre>{tool.input.code}</pre>}{tool.input?.old_text !== undefined && <pre><del>{tool.input.old_text}</del><ins>{tool.input.new_text}</ins></pre>}{tool.out && <pre>{tool.out}</pre>}</details>;
}
// Just what chat answers use: code blocks, inline code, bold and bullets.
function Text({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((p, i) => (p.startsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith('**') && p.length > 4 ? <b key={i}>{p.slice(2, -2)}</b> : p));
  return <>{text.trim().split(/(```[\s\S]*?(?:```|$))/).map((part, i) => part.startsWith('```') ? <pre key={i}>{part.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')}</pre>
    : part.split(/\n{2,}/).filter((p) => p.trim()).map((p, j) => /^\s*[-*] /.test(p) ? <ul key={`${i}.${j}`}>{p.split(/\n(?=\s*[-*] )/).map((l, k) => <li key={k}>{inline(l.replace(/^\s*[-*] /, ''))}</li>)}</ul> : <p key={`${i}.${j}`}>{inline(p.replace(/^#+ /, ''))}</p>))}</>;
}

const IDEAS = ['Look at my page and tell me what you’d fix first', 'Find what’s breaking in the console and fix it', 'Make this page work well on a phone'];
type ChatProps = { me: Me; project: Project; chatId?: string; setChatId: (id: string) => void; draft: string; setDraft: React.Dispatch<React.SetStateAction<string>>; reload: () => void };
function Chat({ me, project, chatId, setChatId, draft, setDraft, reload }: ChatProps) {
  const [list, setList] = useState<Shown[]>([]);
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController>(null);
  const end = useRef<HTMLDivElement>(null);
  const id = useRef(chatId);
  useEffect(() => {
    if (chatId) api(`/chats/${chatId}`).then((c) => setList(c.messages), (e) => setList([{ role: 'assistant', error: e.message }]));
    return () => stop.current?.abort();
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [list]);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    setDraft(''); setBusy(true);
    setList((l) => [...l, { role: 'user', text }]);
    stop.current = new AbortController();
    const patch = (tid: string, more: Partial<ToolCall>) => setList((l) => l.map((s) => (s.tool?.id === tid ? { ...s, tool: { ...s.tool, ...more } } : s)));
    try {
      await streamChat({ chat: id.current, project: project.id, text }, stop.current.signal, (e) => {
        if (e.t === 'chat') id.current = e.id;
        else if (e.t === 'text') setList((l) => { const last = l.at(-1); return last?.role === 'assistant' && last.text !== undefined ? [...l.slice(0, -1), { ...last, text: last.text + e.d }] : [...l, { role: 'assistant', text: e.d }]; });
        else if (e.t === 'tool') setList((l) => (l.some((s) => s.tool?.id === e.id) ? l.map((s) => (s.tool?.id === e.id ? { ...s, tool: { ...s.tool!, input: e.input } } : s)) : [...l, { role: 'assistant', tool: { id: e.id, name: e.name, input: e.input } }]));
        else if (e.t === 'tool_done') patch(e.id, { ok: e.ok, out: e.out });
        else if (e.t === 'error') setList((l) => [...l, { role: 'assistant', error: e.d }]);
      });
    } catch (e) { if (!stop.current.signal.aborted) { setList((l) => [...l, { role: 'assistant', error: (e as Error).message }]); if (!id.current) setDraft(text); } }
    setBusy(false);
    reload();
  };
  // A finished first message gives the chat its id; keep this view, just mark it in the list.
  useEffect(() => { if (!busy && !chatId && id.current) setChatId(id.current); }, [busy]);

  return (
    <>
      <div className="talk">
        {!list.length && !chatId && <div className="start"><h1>What should we change in {project.name}?</h1>
          {me.chatReady ? <div className="ideas">{IDEAS.map((i) => <button key={i} onClick={() => send(i)}>{i}</button>)}</div>
            : <div className="card"><p>The built-in chat needs an API key on this server. Your own AI app works without one.</p><Link to="/mcp" className="btn solid">Connect Claude, Codex or Cursor</Link></div>}</div>}
        {list.map((s, i) => s.tool ? <Step key={s.tool.id} tool={s.tool} /> : s.error ? <p key={i} className="bad" role="alert">{s.error}</p> : s.text?.trim() ? <div key={i} className={`msg ${s.role}`}>{s.role === 'user' ? s.text : <Text text={s.text} />}</div> : null)}
        {busy && <p className="working" role="status">Working…</p>}<div ref={end} />
      </div>
      <form className="say" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        <textarea id="say" rows={2} placeholder={me.chatReady ? `Ask for a change in ${project.name}` : 'Built-in chat is off'} disabled={!me.chatReady} aria-label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }} />
        {busy ? <button type="button" className="btn solid" aria-label="Stop" onClick={() => stop.current?.abort()}><Icon name="stop" /></button> : <button className="btn solid" aria-label="Send" disabled={!draft.trim() || !me.chatReady}><Icon name="send" /></button>}
      </form>
    </>
  );
}
