/**
 * KB-1.2: a tool that declares an output schema and answers a refusal as the Specs MCP server does (`isError`, its
 * words as text, `{ code, message }` as structured content) reaches the agent with its words, not as the SDK's
 * "Structured content does not match the tool's output schema"; a result that is not an error is still checked.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { withoutErrorStructuredContent } from '../client.ts';
import { McpClientPool } from '../mcp-pool.ts';
import { proxyToolName } from '../proxy-tool-name.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

describe('McpClientPool and tools with an output schema', () => {
  let session: string;
  let pool: McpClientPool;
  const tool = (name: string) => proxyToolName('specs', name);

  beforeAll(async () => {
    session = mkdtempSync(join(tmpdir(), 'mcp-pool-structured-'));
    pool = new McpClientPool({ sessionPath: session });
    await pool.connect('specs', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-structured.mjs')] });
  }, 20_000);

  afterAll(async () => {
    await pool.disconnectAll();
    rmSync(session, { recursive: true, force: true });
  });

  test('a result that fits the schema comes back as before', async () => {
    const r = await pool.callTool(tool('found'), {});
    expect(r).toMatchObject({ isError: false, content: 'Section 72: Lockout' });
  });

  test("a refusal reaches the agent in the server's words, as an error", async () => {
    const r = await pool.callTool(tool('refused'), {});
    expect(r.isError).toBe(true);
    expect(r.content).toBe('not_found: Not found, or you cannot open it.');
    expect(r.content).not.toContain('-32602');
  });

  test('a refusal with no text gives its structured content as the text', async () => {
    const r = await pool.callTool(tool('refusedQuietly'), {});
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.content)).toEqual({ code: 'rate_limited', message: 'Too many calls.' });
  });

  test('a result that is not an error and does not fit the schema is still refused', async () => {
    const r = await pool.callTool(tool('wrong'), {});
    expect(r.isError).toBe(true);
    expect(r.content).toContain("Structured content does not match the tool's output schema");
  });
});

describe('withoutErrorStructuredContent', () => {
  test('changes an error with structured content only', () => {
    const ok = { content: [{ type: 'text', text: 'x' }], structuredContent: { a: 1 } };
    expect(withoutErrorStructuredContent(ok)).toBe(ok);
    const plainError = { isError: true, content: [{ type: 'text', text: 'boom' }] };
    expect(withoutErrorStructuredContent(plainError)).toBe(plainError);
    expect(withoutErrorStructuredContent({ isError: true, content: [{ type: 'text', text: 'no' }], structuredContent: { code: 'x' } })).toEqual({ isError: true, content: [{ type: 'text', text: 'no' }] });
    expect(withoutErrorStructuredContent({ isError: true, structuredContent: { code: 'x' } })).toEqual({ isError: true, content: [{ type: 'text', text: '{"code":"x"}' }] });
    for (const odd of [null, undefined, 'text', 42]) expect(withoutErrorStructuredContent(odd)).toBe(odd);
  });
});
