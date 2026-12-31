// Looks things up at the source: MDN's own markdown for the web platform, npm for packages.
const cut = (s: string) => (s.length > 14_000 ? `${s.slice(0, 14_000)}\n\n[cut here]` : s);
const load = (url: string) => fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });

export async function mdn(name: string) {
  const slug = name.replace(/^https?:\/\/developer\.mozilla\.org\/[\w-]+\/docs\//, '').replace(/[#?].*$/, '').replace(/^\/|\/$/g, '');
  if (!/^[\w/.:@()*-]+$/.test(slug) || slug.includes('..')) throw new Error('Give an MDN path, like Web/CSS/gap or Web/API/IntersectionObserver.');
  const folder = slug.toLowerCase().replace(/^web\/html\/element\//, 'web/html/reference/elements/').replaceAll('::', '_doublecolon_').replaceAll(':', '_colon_').replaceAll('*', '_star_');
  // MDN has moved CSS and JavaScript pages between folders, so try the known homes.
  const css = folder.match(/^web\/css\/(?:reference\/(?:[\w-]+\/)?)?([^/]+)$/)?.[1];
  const homes = [folder, ...(css ? ['properties', 'selectors', 'at-rules', 'values'].map((h) => `web/css/reference/${h}/${css}`) : [])];
  for (const h of homes) {
    const r = await load(`https://raw.githubusercontent.com/mdn/content/main/files/en-us/${h}/index.md`);
    if (r.ok) {
      const body = (await r.text()).replace(/^---[\s\S]*?\n---\n/, '').replace(/\{\{\s*\w+\(\s*["']([^"']+)["'][^}]*\}\}/g, '$1').replace(/\{\{[^}]*\}\}/g, '');
      return cut(`MDN: ${slug}\n\n${body}`);
    }
  }
  throw new Error(`MDN has no page at ${slug}. Paths look like Web/API/Element/closest, Web/CSS/gap or Web/JavaScript/Reference/Global_Objects/Array/map.`);
}

export async function npm(name: string) {
  if (!/^(@[\w.-]+\/)?[\w.-]+$/.test(name)) throw new Error('Give a package name, like zod or @tanstack/react-query.');
  const r = await load(`https://registry.npmjs.org/${name.replace('/', '%2f')}`);
  if (!r.ok) throw new Error(`npm has no package called ${name}.`);
  const p: any = await r.json();
  const latest = p['dist-tags']?.latest;
  const v = p.versions?.[latest] ?? {};
  return cut([`${name} ${latest}`, p.description, v.deprecated && `DEPRECATED: ${v.deprecated}`,
    `Peer dependencies: ${JSON.stringify(v.peerDependencies ?? {})}`, `Types: ${v.types || v.typings || v.exports ? 'see package' : `none included, try @types/${name.replace('@', '').replace('/', '__')}`}`, '', p.readme || '(no readme)'].filter((x) => x !== undefined && x !== false).join('\n'));
}
