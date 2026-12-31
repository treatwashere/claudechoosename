import type { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { GUIDE, tools, type Ctx } from './tools.ts';

function build(ctx: Ctx) {
  const server = new McpServer({ name: 'patchbay', title: 'patchbay', version: '0.1.0' }, { instructions: GUIDE });
  for (const t of tools) {
    server.registerTool(t.name, {
      title: t.title, description: t.description, inputSchema: t.shape,
      annotations: { readOnlyHint: t.readOnly, destructiveHint: !!t.destructive, openWorldHint: t.name === 'lookup_docs' },
    }, async (input: unknown) => {
      try { return { content: [{ type: 'text' as const, text: await t.run(ctx, input) }] }; }
      catch (e) { return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }; }
    });
  }
  return server;
}

// Stateless: every request stands alone, so any number of apps can connect.
export async function handleMcp(req: Request, res: Response) {
  const { userId, label } = (req as Request & { auth: { extra: { userId: string; label: string } } }).auth.extra;
  const server = build({ userId, source: label });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
