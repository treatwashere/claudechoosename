import { useState, type ReactNode } from 'react';

const paths = {
  code: 'M9 7l-5 5 5 5M15 7l5 5-5 5', tree: 'M5 4v13a2 2 0 0 0 2 2h4M5 10h6M14 7h6v6h-6zM14 16h6v5h-6z', close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6', refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6', plus: 'M12 5v14M5 12h14', send: 'M12 19V6M6 11l6-6 6 6', stop: 'M7 7h10v10H7z',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', open: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', check: 'M5 12l5 5 9-11',
  play: 'M8 5l11 7-11 7z', book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z', menu: 'M4 7h16M4 12h16M4 17h16', clock: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
};
export const Icon = ({ name, size = 16 }: { name: keyof typeof paths; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
);

export const go = (to: string) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')); scrollTo(0, 0); };
export const Link = ({ to, className, el, children }: { to: string; className?: string; el?: string; children: ReactNode }) => (
  <a href={to} className={className} data-el={el} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(to); }}>{children}</a>
);

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy">
      <code tabIndex={0}>{text}</code>
      <button className="btn dim" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
export const Brand = () => <Link to="/" className="brand">patchbay</Link>;
