import { useEffect, useRef, useState } from 'react';
import { Brand, Icon, Link } from './ui.tsx';

type Row = { key: string; depth: number; tag: string; kids?: boolean; props: [string, string][] };
// The panel on this page is real: it edits this page.
const ROWS: Row[] = [
  { key: 'hero', depth: 0, tag: 'main', kids: true, props: [['--sky', '#1f5fd0'], ['--floor', '#e8eefc']] },
  { key: 'nav', depth: 1, tag: 'nav', props: [['gap', ''], ['opacity', '']] },
  { key: 'title', depth: 1, tag: 'h1', props: [['text', ''], ['color', ''], ['font-size', ''], ['font-weight', ''], ['letter-spacing', '']] },
  { key: 'lead', depth: 1, tag: 'p', props: [['text', ''], ['color', ''], ['font-size', '']] },
  { key: 'cta', depth: 1, tag: 'a.btn', props: [['text', ''], ['background-color', ''], ['color', ''], ['border-radius', '']] },
];
const HEX = /^rgb\((\d+), (\d+), (\d+)\)$/;
const hex = (v: string) => { const m = v.match(HEX); return m ? `#${m.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : v; };

export function Landing({ loggedIn }: { loggedIn: boolean }) {
  const root = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState('title');
  const [values, setValues] = useState<Record<string, string>>({});
  const [panel, setPanel] = useState(true);
  const [fps, setFps] = useState(60);
  const el = (key: string) => (key === 'hero' ? root.current! : root.current!.querySelector<HTMLElement>(`[data-el="${key}"]`)!);
  const row = ROWS.find((r) => r.key === picked)!;

  useEffect(() => {
    const css = getComputedStyle(el(picked));
    setValues(Object.fromEntries(row.props.map(([p, d]) => [p, p === 'text' ? el(picked).innerText.replace(/\s+/g, ' ') : hex(css.getPropertyValue(p).trim()) || d])));
  }, [picked]);
  useEffect(() => {
    let n = 0, id = requestAnimationFrame(function f() { n++; id = requestAnimationFrame(f); });
    const t = setInterval(() => { setFps(n); n = 0; }, 1000);
    return () => { cancelAnimationFrame(id); clearInterval(t); };
  }, []);
  const change = (p: string, v: string) => {
    setValues((s) => ({ ...s, [p]: v }));
    if (p === 'text') el(picked).textContent = v; else el(picked).style.setProperty(p, v);
  };

  return (
    <main className="hero" ref={root}>
      <div className="floor" aria-hidden="true" />
      <header className="top">
        <Brand />
        <nav data-el="nav"><Link to="/mcp">MCP</Link><Link to="/privacy">Privacy</Link>{loggedIn ? <Link to="/app" className="btn solid">Open patchbay</Link> : <><Link to="/login">Log in</Link><Link to="/signup" className="btn solid">Sign up</Link></>}</nav>
      </header>
      <div className="hud tilt"><div><b>patchbay</b><span>This page · Connected</span></div><span className="stat"><b>{fps}</b> fps</span><button className="btn dim" onClick={() => setPanel(!panel)}>{panel ? 'Hide' : 'Show'} explorer</button></div>
      <section className="pitch">
        <h1 data-el="title" className={picked === 'title' && panel ? 'sel' : ''}>The AI coder that’s actually in your page.</h1>
        <p data-el="lead" className={picked === 'lead' && panel ? 'sel' : ''}>Run one connector. patchbay reads your live page and your files, and writes HTML, CSS, React and TypeScript that work in them.</p>
        <span className={picked === 'cta' && panel ? 'sel' : ''}><Link to={loggedIn ? '/app' : '/signup'} className="btn solid big" el="cta">Connect a project</Link></span>
      </section>
      {panel && (
        <aside className="panel float" aria-label="Explorer for this page">
          <div className="tabs"><span className="tab on"><Icon name="tree" /> Explorer</span><button className="icon" aria-label="Close explorer" onClick={() => setPanel(false)}><Icon name="close" /></button></div>
          <div className="rows">
            {ROWS.map((r) => (
              <button key={r.key} className={`row ${picked === r.key ? 'on' : ''}`} style={{ paddingLeft: 10 + r.depth * 18 }} onClick={() => setPicked(r.key)}>
                <span className={`tw ${r.kids ? 'open' : 'none'}`}><Icon name="chevron" size={13} /></span><span className="tag">{r.tag}</span>
              </button>
            ))}
          </div>
          <div className="props">
            <h2>Properties <span>- {row.tag}</span></h2>
            {row.props.map(([p]) => <label key={p}><span>{p}</span><input value={values[p] ?? ''} spellCheck={false} onChange={(e) => change(p, e.target.value)} /></label>)}
            <p className="hint">Go on, change something. It’s this page.</p>
          </div>
        </aside>
      )}
    </main>
  );
}
