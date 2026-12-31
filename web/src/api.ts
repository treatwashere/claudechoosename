export type Page = { id: string; url: string; title: string; fps: number; errors: number };
export type Project = { id: string; name: string; seen: number; connected: boolean; ms?: number; address?: string; uses?: string[]; scripts?: string[]; allowScripts?: boolean; pages: Page[] };
export type ChatRow = { id: string; title: string; project: string | null; updated: number };
export type Me = { user: { id: string; name: string } | null; chatReady: boolean; signups: boolean; url: string };
export type Change = { id: number; path: string; before: string | null; after: string | null; source: string; created: number; undone: number };
export type Script = { id: string; title: string; description: string; code: string; worked: number };
export type ToolCall = { id: string; name: string; input?: any; ok?: boolean; out?: string };
export type Shown = { role: 'user' | 'assistant'; text?: string; tool?: ToolCall; error?: string };
export type TreeNode = { id: string; label: string; text?: string; component?: string; count: number; children?: TreeNode[] };
export type Inspected = {
  id: string; label: string; tag: string; text: string; attributes: Record<string, string>; styles: Record<string, string>;
  box: { x: number; y: number; width: number; height: number }; react?: { component?: string; inside: string[]; file?: string; props?: unknown };
};

export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const r = await fetch(`/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Couldn’t reach patchbay. Try again.');
  return data;
}
export const live = <T = any>(project: string, cmd: string, args: object = {}) =>
  api<{ result: T }>(`/projects/${project}/live/${cmd}`, args).then((r) => r.result);

export async function streamChat(body: object, signal: AbortSignal, on: (e: any) => void) {
  const r = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Couldn’t send that. Try again.');
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let held = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    held += value;
    const parts = held.split('\n\n');
    held = parts.pop()!;
    for (const p of parts) if (p.startsWith('data: ')) on(JSON.parse(p.slice(6)));
  }
}
