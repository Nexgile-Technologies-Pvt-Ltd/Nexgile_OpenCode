/**
 * KB-1.2: a tool that declares an output schema and answers a refusal as the Specs MCP server does (`isError`, its
 * words as text, `{ code, message }` as structured content) reaches the agent with its words, not as the SDK's
 * "Structured content does not match the tool's output schema"; a result that is not an error is still checked.
 * #805: a caller of the client itself (the desktop's work items client) still gets the refusal's structured content.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { CraftMcpClient, withErrorStructuredContent, withoutErrorStructuredContent } from '../client.ts';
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

describe('CraftMcpClient and tools with an output schema (#805)', () => {
  let client: CraftMcpClient;

  beforeAll(async () => {
    client = new CraftMcpClient({ transport: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-structured.mjs')] });
    // Listing the tools is what makes the SDK check results against their output schemas
    expect((await client.listTools()).map((t) => t.name)).toContain('refused');
  }, 20_000);

  afterAll(async () => {
    await client.close();
  });

  test("a refusal keeps its words and its structured content, so a caller can read the server's code", async () => {
    const r = await client.callTool('refused', {}) as { isError?: boolean; content?: unknown; structuredContent?: unknown };
    expect(r.isError).toBe(true);
    expect(r.content).toEqual([{ type: 'text', text: 'not_found: Not found, or you cannot open it.' }]);
    expect(r.structuredContent).toEqual({ code: 'not_found', message: 'Not found, or you cannot open it.' });
  });

  test('a refusal with no text keeps its structured content, and gets it as text too', async () => {
    const r = await client.callTool('refusedQuietly', {}) as { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: unknown };
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({ code: 'rate_limited', message: 'Too many calls.' });
    expect(JSON.parse(r.content?.[0]?.text ?? '')).toEqual({ code: 'rate_limited', message: 'Too many calls.' });
  });

  test('a result that fits the schema is unchanged', async () => {
    const r = await client.callTool('found', {}) as { isError?: boolean; structuredContent?: unknown };
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ fileId: 'f1', text: 'Section 72: Lockout' });
  });

  test('a result that is not an error and does not fit the schema is still refused', async () => {
    await expect(client.callTool('wrong', {})).rejects.toThrow("Structured content does not match the tool's output schema");
  });

  test('a call after a refusal is not given that refusal\'s structured content', async () => {
    await client.callTool('refused', {});
    const r = await client.callTool('found', {}) as { structuredContent?: unknown };
    expect(r.structuredContent).toEqual({ fileId: 'f1', text: 'Section 72: Lockout' });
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

  test('withErrorStructuredContent gives back what was taken off, and nothing to any other value', () => {
    const taken = withoutErrorStructuredContent({ isError: true, content: [{ type: 'text', text: 'no' }], structuredContent: { code: 'x', details: { assignee: 'Mia' } } });
    expect(withErrorStructuredContent(taken)).toEqual({ isError: true, content: [{ type: 'text', text: 'no' }], structuredContent: { code: 'x', details: { assignee: 'Mia' } } });
    const quiet = withoutErrorStructuredContent({ isError: true, structuredContent: { code: 'y' } });
    expect(withErrorStructuredContent(quiet)).toEqual({ isError: true, content: [{ type: 'text', text: '{"code":"y"}' }], structuredContent: { code: 'y' } });
    // A look-alike that withoutErrorStructuredContent did not give is not changed
    const lookAlike = { isError: true, content: [{ type: 'text', text: 'no' }] };
    expect(withErrorStructuredContent(lookAlike)).toBe(lookAlike);
    const ok = { content: [{ type: 'text', text: 'x' }], structuredContent: { a: 1 } };
    expect(withErrorStructuredContent(ok)).toBe(ok);
    for (const odd of [null, undefined, 'text', 42]) expect(withErrorStructuredContent(odd)).toBe(odd);
  });
});
