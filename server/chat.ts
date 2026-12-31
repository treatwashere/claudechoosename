import Anthropic from '@anthropic-ai/sdk';
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { Response } from 'express';
import { z } from 'zod';
import { HttpError } from './auth.ts';
import { config } from './config.ts';
import { get, newId, run } from './db.ts';
import { GUIDE, tools } from './tools.ts';

type Message = Anthropic.Beta.Messages.BetaMessageParam;
type Row = { id: string; project_id: string | null; title: string; messages: string };

const client = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE ? new Anthropic() : null;
export const chatReady = !!client;

let model = config.model;
async function chooseModel() {
  if (model) return model;
  // The list comes newest first.
  for await (const m of client!.models.list()) if (m.id.startsWith('claude-opus-')) return (model = m.id);
  throw new HttpError(503, 'Set PATCHBAY_MODEL to a model your key can use.');
}

const SYSTEM = `You are the coder inside patchbay, a chat next to a person's live web page.
${GUIDE}
You are talking to the person who owns the project. Do what they ask, then stop. Keep replies short: what you changed, where, and what you saw when you checked it.`;

const busy = new Set<string>();

export async function chat(userId: string, body: { chat?: unknown; project?: unknown; text?: unknown }, res: Response) {
  if (!client) throw new HttpError(503, 'The built-in chat needs an API key. Start the server with ANTHROPIC_API_KEY set, or connect your own AI app over MCP.');
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > 50_000) throw new HttpError(400, 'Write a message first.');
  const row = typeof body.chat === 'string' ? get<Row>('select * from chats where id = ? and user_id = ?', body.chat, userId) : undefined;
  if (body.chat && !row) throw new HttpError(404, 'That chat is gone.');
  const id = row?.id ?? newId();
  if (busy.has(id)) throw new HttpError(409, 'Still working on your last message.');
  const wanted = typeof body.project === 'string' ? body.project : null;
  const projectId = wanted && get('select 1 from projects where id = ? and user_id = ?', wanted, userId) ? wanted : row?.project_id ?? null;
  const messages: Message[] = [...(row ? JSON.parse(row.messages) : []), { role: 'user', content: text }];

  busy.add(id);
  let chosen: string;
  try { chosen = await chooseModel(); }
  catch (e) { busy.delete(id); throw new HttpError(503, explain(e)); }
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  const send = (e: object) => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(e)}\n\n`); };
  const store = (list: Message[]) => run(
    'insert into chats values (?, ?, ?, ?, ?, ?) on conflict (id) do update set project_id = excluded.project_id, messages = excluded.messages, updated = excluded.updated',
    id, userId, projectId, row?.title ?? text.replace(/\s+/g, ' ').slice(0, 60), JSON.stringify(list), Date.now());
  store(messages);
  send({ t: 'chat', id });

  const runnable = tools.map((t) => betaZodTool({
    name: t.name, description: t.description, inputSchema: z.object(t.shape), eager_input_streaming: true,
    run: async (input, context) => {
      const call = context?.toolUse.id;
      send({ t: 'tool', id: call, name: t.name, input });
      try {
        const out = await t.run({ userId, source: 'chat', projectId: projectId ?? undefined }, input);
        send({ t: 'tool_done', id: call, ok: true, out: out.slice(0, 2000) });
        return out;
      } catch (e) {
        send({ t: 'tool_done', id: call, ok: false, out: (e as Error).message });
        throw e;
      }
    },
  }));
  const runner = client.beta.messages.toolRunner({
    model: chosen, max_tokens: 64_000, max_iterations: 60, stream: true, thread: false,
    system: SYSTEM, tools: runnable, messages, output_config: { effort: 'medium' }, cache_control: { type: 'ephemeral' },
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
  }, { signal: stop.signal });

  try {
    let last = '';
    for await (const stream of runner) {
      for await (const e of stream) {
        if (e.type === 'content_block_start' && e.content_block.type === 'text') send({ t: 'text', d: '\n\n' });
        else if (e.type === 'content_block_start' && e.content_block.type === 'tool_use') send({ t: 'tool', id: e.content_block.id, name: e.content_block.name });
        else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') send({ t: 'text', d: e.delta.text });
      }
      const message = await stream.finalMessage();
      last = message.stop_reason ?? '';
      // The runner stops by itself, and never runs tools from a cut-off turn. The one gap: after a
      // fallback, a finished turn can still hold the declined model's call.
      if (last === 'end_turn' && message.content.some((b) => b.type === 'tool_use')) break;
    }
    if (last === 'refusal') send({ t: 'error', d: 'The model declined this one. Try asking differently.' });
    else if (last === 'max_tokens') send({ t: 'error', d: 'That answer got too long and was cut off. Ask for a smaller step.' });
    else if (last === 'tool_use') send({ t: 'error', d: 'Stopped after 60 steps. Say "go on" to continue.' });
  } catch (e) {
    if (!stop.signal.aborted) {
      console.error('chat failed:', e instanceof Error ? e.message : e);
      send({ t: 'error', d: explain(e) });
    }
  } finally {
    store(settled(runner.params.messages));
    busy.delete(id);
    send({ t: 'done' });
    res.end();
  }
}

// Keeps history valid to send again: every tool call needs its answer.
function settled(list: Message[]) {
  const out = [...list];
  const lastOne = out.at(-1);
  if (lastOne?.role === 'assistant' && Array.isArray(lastOne.content) && (!lastOne.content.length || lastOne.content.some((b) => b.type === 'tool_use'))) out.pop();
  return out;
}

function explain(e: unknown) {
  if (e instanceof HttpError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return 'The server’s API key was refused. Check ANTHROPIC_API_KEY.';
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests right now. Wait a minute and try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Couldn’t reach the AI. Check the server’s connection and try again.';
  if (e instanceof Anthropic.APIError) return `The AI service answered with an error (${e.status ?? 'unknown'}). Try again.`;
  return 'Something went wrong. Try again.';
}

export type Shown = { role: 'user' | 'assistant'; text?: string; tool?: { id: string; name: string; input: unknown; ok?: boolean; out?: string } };
export function readChat(userId: string, id: string) {
  const row = get<Row>('select * from chats where id = ? and user_id = ?', id, userId);
  if (!row) throw new HttpError(404, 'That chat is gone.');
  const shown: Shown[] = [];
  for (const m of JSON.parse(row.messages) as Message[]) {
    if (m.role === 'system') continue;
    if (typeof m.content === 'string') { shown.push({ role: m.role, text: m.content }); continue; }
    for (const b of m.content) {
      if (b.type === 'text') shown.push({ role: m.role, text: b.text });
      else if (b.type === 'tool_use') shown.push({ role: 'assistant', tool: { id: b.id, name: b.name, input: b.input } });
      else if (b.type === 'tool_result') {
        const t = shown.find((s) => s.tool?.id === b.tool_use_id)?.tool;
        const out = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('');
        if (t) { t.ok = !b.is_error; t.out = out.slice(0, 2000); }
      }
    }
  }
  return { id: row.id, title: row.title, project: row.project_id, messages: shown };
}
