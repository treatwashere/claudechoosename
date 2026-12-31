import { useCallback, useEffect, useState } from 'react';
import { api, live, type Change, type Inspected, type Project, type Script, type TreeNode } from './api.ts';
import { Icon } from './ui.tsx';

const TABS = ['Explorer', 'Script', 'Console', 'Changes', 'Saved'] as const;
type Props = { project: Project; toChat: (text: string) => void; close: () => void };

export function Panel(p: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Explorer');
  const page = p.project.pages[0];
  const needsPage = tab === 'Explorer' || tab === 'Script' || tab === 'Console';
  const key = `${p.project.id} ${page?.id}`;
  return (
    <aside className="panel" aria-label="Project tools">
      <div className="tabs">{TABS.map((t) => <button key={t} className={`tab ${t === tab ? 'on' : ''}`} aria-pressed={t === tab} onClick={() => setTab(t)}>{t}</button>)}<button className="icon only-small" aria-label="Close tools" onClick={p.close}><Icon name="close" /></button></div>
      {needsPage && !page ? <div className="empty">{p.project.connected ? <><p>No page is open.</p><a className="btn solid" href={p.project.address} target="_blank" rel="noreferrer">Open your page</a></> : <p>{p.project.name} isn’t connected. Run its connector again.</p>}</div>
        : tab === 'Explorer' ? <Explorer key={key} {...p} /> : tab === 'Script' ? <Runner key={key} {...p} /> : tab === 'Console' ? <Console key={key} {...p} />
        : tab === 'Changes' ? <Changes key={p.project.id} {...p} /> : <Saved {...p} />}
    </aside>
  );
}

function Explorer({ project, toChat }: Props) {
  const [root, setRoot] = useState<TreeNode>();
  const [open, setOpen] = useState<Record<string, TreeNode[]>>({});
  const [picked, setPicked] = useState<Inspected>();
  const [find, setFind] = useState('');
  const [error, setError] = useState('');
  const fail = (e: Error) => setError(e.message);
  const load = useCallback(async () => {
    setError('');
    try {
      const t = await live<TreeNode>(project.id, 'tree', { depth: 4 });
      setRoot(t);
      const o: Record<string, TreeNode[]> = {};
      const seen = (n: TreeNode) => { if (n.children?.length) { o[n.id] = n.children; n.children.forEach(seen); } };
      seen(t);
      setOpen(o);
    } catch (e) { fail(e as Error); }
  }, [project.id]);
  useEffect(() => { void load(); }, [load]);

  const toggle = async (n: TreeNode) => {
    if (open[n.id]) return setOpen(({ [n.id]: _, ...rest }) => rest);
    try { const t = await live<TreeNode>(project.id, 'tree', { target: n.id, depth: 1 }); setOpen((o) => ({ ...o, [n.id]: t.children ?? [] })); } catch (e) { fail(e as Error); }
  };
  const pick = async (id: string) => {
    setError('');
    try { setPicked(await live<Inspected>(project.id, 'inspect', { target: id })); void live(project.id, 'highlight', { target: id }); } catch (e) { fail(e as Error); }
  };
  const set = async (kind: string, name: string, value: string) => {
    try { setPicked(await live<Inspected>(project.id, 'set', { target: picked!.id, kind, name, value })); } catch (e) { fail(e as Error); }
  };
  const q = find.toLowerCase();
  const hit = (n: TreeNode) => `${n.label} ${n.component ?? ''} ${n.text ?? ''}`.toLowerCase().includes(q);
  const rows = (n: TreeNode, d: number): React.ReactNode[] => {
    const kids = open[n.id];
    const below = kids?.flatMap((c) => rows(c, d + 1)) ?? [];
    if (q && !hit(n) && !below.length) return [];
    return [
      <div key={n.id} className={`row ${picked?.id === n.id ? 'on' : ''}`} style={{ paddingLeft: 6 + d * 14 }}>
        <button className={`tw ${kids ? 'open' : ''} ${n.count ? '' : 'none'}`} aria-label={kids ? 'Close' : 'Open'} aria-expanded={!!kids} disabled={!n.count} onClick={() => toggle(n)}><Icon name="chevron" size={13} /></button>
        <button className="name" onClick={() => pick(n.id)}>{n.component && <b>{n.component}</b>}<span className="tag">{n.label}</span>{n.text && <i>{n.text}</i>}</button>
      </div>, ...below];
  };
  return (
    <>
      <div className="search"><input placeholder="Search open elements, or type a selector and press Enter" aria-label="Search the page" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && find.trim()) void pick(find.trim()); }} /><button className="icon" aria-label="Read the page again" onClick={load}><Icon name="refresh" /></button></div>
      {error && <p className="bad pad" role="alert">{error}</p>}
      <div className="rows">{root && rows(root, 0)}</div>
      {picked && (
        <div className="props">
          <h2>Properties <span>- {picked.label}</span><button className="link" onClick={() => toChat(describe(picked))}>Add to chat</button></h2>
          <div className="scroll" key={picked.id}>
            {picked.react?.component && <Fixed name="component" value={[picked.react.component, ...picked.react.inside.slice(0, 2)].join(' in ')} />}
            {picked.react?.file && <Fixed name="file" value={picked.react.file} />}
            <Fixed name="size" value={`${picked.box.width} × ${picked.box.height}`} />
            {picked.text && <Prop name="text" value={picked.text} save={(v) => set('text', '', v)} />}
            {Object.entries(picked.attributes).map(([k, v]) => <Prop key={`a${k}`} name={k} value={v} save={(x) => set('attr', k, x)} />)}
            {Object.entries(picked.styles).map(([k, v]) => <Prop key={`s${k}`} name={k} value={v} save={(x) => set('style', k, x)} />)}
            <p className="hint">Edits here try things out in the page. Reloading clears them. Add it to the chat to change the code.</p>
          </div>
        </div>
      )}
    </>
  );
}
const describe = (e: Inspected) => `About ${e.react?.component ? `<${e.react.component}> ` : ''}${e.label} (${e.id}${e.react?.file ? `, ${e.react.file}` : ''}): `;
const Fixed = ({ name, value }: { name: string; value: string }) => <div className="prop"><span>{name}</span><em>{value}</em></div>;
function Prop({ name, value, save }: { name: string; value: string; save: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const done = () => { if (v !== value) save(v); };
  return <label className="prop"><span>{name}</span><input value={v} spellCheck={false} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); }} /></label>;
}

function Runner({ project }: Props) {
  const [code, setCode] = useState('document.title');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await live(project.id, 'run', { code });
      setOut([r.error ?? (r.value === undefined ? '' : typeof r.value === 'string' ? r.value : JSON.stringify(r.value, null, 2)), ...r.console.map((l: any) => `${l.level}: ${l.text}`), r.changes.length ? `\nChanged:\n${r.changes.join('\n')}` : ''].filter(Boolean).join('\n') || 'Done. Nothing changed.');
    } catch (e) { setOut((e as Error).message); }
    setBusy(false);
  };
  return <div className="runner"><textarea aria-label="JavaScript to run in the page" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void go(); }} /><button className="btn solid" disabled={busy || !code.trim()} onClick={go}><Icon name="play" size={14} /> Run in page</button><pre aria-live="polite">{out}</pre></div>;
}

function Console({ project }: Props) {
  const [lines, setLines] = useState<{ at: number; level: string; text: string }[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let on = true, t = 0;
    const load = async () => {
      try { const l = await live(project.id, 'console', { limit: 200 }); if (on) { setLines(l); setError(''); } } catch (e) { if (on) setError((e as Error).message); }
      if (on) t = window.setTimeout(load, 2000);
    };
    void load();
    return () => { on = false; clearTimeout(t); };
  }, [project.id]);
  return <div className="scroll logs">{error && <p className="bad">{error}</p>}{!lines.length && !error && <p className="hint">Nothing logged yet.</p>}{lines.map((l, i) => <pre key={`${l.at} ${i}`} className={l.level}>{l.text}</pre>)}</div>;
}

// Trims what both sides share, so only the changed lines show.
function diff(before: string | null, after: string | null) {
  const a = before?.split('\n') ?? [], b = after?.split('\n') ?? [];
  let top = 0, end = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const cut = (l: string[]) => (l.length > 80 ? [...l.slice(0, 80), `… ${l.length - 80} more lines`] : l);
  return { old: cut(a.slice(top, a.length - end)), now: cut(b.slice(top, b.length - end)), line: top + 1 };
}
function Changes({ project }: Props) {
  const [list, setList] = useState<Change[]>();
  const [note, setNote] = useState('');
  const load = useCallback(() => api<Change[]>(`/projects/${project.id}/changes`).then(setList, (e) => setNote(e.message)), [project.id]);
  useEffect(() => { void load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);
  const undo = async (id: number) => { try { setNote((await api(`/changes/${id}/undo`, {})).message); } catch (e) { setNote((e as Error).message); } void load(); };
  return (
    <div className="scroll changes">{note && <p className="note" role="status">{note}</p>}
      {list && !list.length && <p className="hint">Files changed through patchbay show up here, and you can undo each one.</p>}
      {list?.map((c) => { const d = diff(c.before, c.after); return (
        <details key={c.id} className={c.undone ? 'undone' : ''}><summary><span>{c.path}</span><small>{c.undone ? 'undone' : c.before === null ? 'new' : c.after === null ? 'deleted' : `line ${d.line}`} · {c.source}</small>{!c.undone && <button className="icon" title="Undo" aria-label={`Undo the change to ${c.path}`} onClick={(e) => { e.preventDefault(); void undo(c.id); }}><Icon name="undo" /></button>}</summary>
          <pre>{d.old.map((l, i) => <del key={`o${i}`}>{l || ' '}</del>)}{d.now.map((l, i) => <ins key={`n${i}`}>{l || ' '}</ins>)}</pre></details>); })}
    </div>
  );
}
function Saved({ toChat }: Props) {
  const [list, setList] = useState<Script[]>();
  const load = () => api<Script[]>('/scripts').then(setList, () => setList([]));
  useEffect(() => { void load(); }, []);
  return (
    <div className="scroll changes">{list && !list.length && <p className="hint">Ask for something to be saved and it stays here for your next project.</p>}
      {list?.map((s) => <details key={s.id}><summary><span>{s.title}</span><small>{s.worked ? 'worked' : 'not tried'}</small><button className="icon" aria-label={`Delete ${s.title}`} onClick={async (e) => { e.preventDefault(); if (confirm(`Delete "${s.title}"?`)) { await api(`/scripts/${s.id}`, undefined, 'DELETE'); void load(); } }}><Icon name="trash" /></button></summary>
        <p>{s.description}</p><pre>{s.code}</pre><button className="btn dim" onClick={() => toChat(`Use my saved script "${s.title}" here: `)}>Use in chat</button></details>)}
    </div>
  );
}
