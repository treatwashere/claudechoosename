import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';
import { Account, Allow, Privacy } from './Account.tsx';
import { api, type Me } from './api.ts';
import { Landing } from './Landing.tsx';
import { McpPage } from './Mcp.tsx';
import { Workspace } from './Workspace.tsx';

function Root() {
  const [path, setPath] = useState(location.pathname);
  const [me, setMe] = useState<Me>();
  const [down, setDown] = useState('');
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener('popstate', on);
    api<Me>('/me').then(setMe, (e) => setDown(e.message));
    return () => removeEventListener('popstate', on);
  }, []);
  useEffect(() => {
    if (me && !me.user && path === '/app') location.replace('/login');
  }, [me, path]);
  if (down) return <div className="center"><p>{down}</p></div>;
  if (!me) return null;
  if (path === '/mcp') return <McpPage me={me} />;
  if (path === '/privacy') return <Privacy />;
  if (path === '/login' || path === '/signup') return <Account key={path} mode={path.slice(1) as 'login'} me={me} />;
  if (path === '/allow') return <Allow me={me} />;
  if (path === '/app') return me.user ? <Workspace me={me} /> : null;
  return <Landing loggedIn={!!me.user} />;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
