/** Servers of the app itself in a session's pool (CWK-1): each request signed by the caller's `fetch`, no source, no trace. */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { McpClientPool } from '../mcp-pool.ts';
import { proxyToolName } from '../proxy-tool-name.ts';
import { OutputLogStore, setOutputLogStore } from '../../output-logs/store.ts';

const GOOD = { type: 'stdio' as const, command: 'node', args: [join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'mcp-server-good.mjs')] };

const rpc = (id: unknown, result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json' } });

/** An MCP server over `fetch`, as the platform's: it answers in JSON and keeps no session. */
function server(name = 'Nexgile Specs') {
  const seen: Array<{ method: string; authorization: string | null }> = [];
  const answer = async (_url: unknown, init?: RequestInit): Promise<Response> => {
    if (init?.method === 'GET' || init?.method === 'DELETE') return new Response(null, { status: 405 });
    const body = JSON.parse(String(init?.body)) as { id?: unknown; method: string; params?: { name?: string; arguments?: unknown; protocolVersion?: string } };
    seen.push({ method: body.method, authorization: new Headers(init?.headers).get('authorization') });
    if (body.id === undefined) return new Response(null, { status: 202 });
    if (body.method === 'initialize') return rpc(body.id, { protocolVersion: body.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1' }, instructions: 'Read the item first.' });
    if (body.method === 'tools/list') return rpc(body.id, { tools: [{ name: 'get_work_item', inputSchema: { type: 'object' } }] });
    if (body.method === 'tools/call') return rpc(body.id, { content: [{ type: 'text', text: `SHOP-2 of ${name}` }] });
    return rpc(body.id, {});
  };
  return { seen, fetch: answer as unknown as typeof fetch };
}
const signed = (inner: typeof fetch, token: () => string) => ((url: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${token()}`);
  return inner(url, { ...init, headers });
}) as unknown as typeof fetch;

const url = 'https://specs.example.test/mcp';
const TOOL = proxyToolName('nexgile-specs', 'get_work_item');

describe('servers of the app itself', () => {
  const pools: McpClientPool[] = [];
  const pool = () => {
    const made = new McpClientPool();
    pools.push(made);
    return made;
  };
  afterEach(async () => {
    await Promise.all(pools.splice(0).map(p => p.disconnectAll()));
  });

  test('its tools are there, and each request is signed when it is sent', async () => {
    const specs = server();
    const p = pool();
    let now = 'one';
    let changed = 0;
    p.onToolsChanged = () => { changed++; };
    expect(await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: signed(specs.fetch, () => now) })).toBe(true);
    expect(changed).toBe(1);
    expect(p.isOwnServer('nexgile-specs')).toBe(true);
    now = 'two';
    expect(await p.callTool(TOOL, { key: 'SHOP-2' })).toMatchObject({ isError: false, content: expect.stringContaining('SHOP-2') });
    expect(specs.seen[0]!.authorization).toBe('Bearer one');
    expect(specs.seen.findLast(r => r.method === 'tools/call')!.authorization).toBe('Bearer two');
    await p.whenFeaturesProbed('nexgile-specs');
    expect(p.getSourceFeatures('nexgile-specs')?.instructions).toBe('Read the item first.');
  });

  test('a change of the sources keeps it, and adding it again changes nothing', async () => {
    const specs = server();
    const p = pool();
    await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: specs.fetch });
    await p.sync({}, {});
    expect(p.isConnected('nexgile-specs')).toBe(true);
    const handshakes = () => specs.seen.filter(r => r.method === 'initialize').length;
    const before = handshakes();
    expect(await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: specs.fetch })).toBe(true);
    expect(handshakes()).toBe(before);
  });

  test('taken away, its tools are gone; a source of the same name is not touched', async () => {
    const p = pool();
    await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: server().fetch });
    await p.removeOwnServer('nexgile-specs');
    expect(p.isConnected('nexgile-specs')).toBe(false);
    expect(p.isProxyTool(TOOL)).toBe(false);
    await p.removeOwnServer('nexgile-specs');

    await p.connect('nexgile-specs', GOOD);
    expect(await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: server().fetch })).toBe(false);
    expect(p.isOwnServer('nexgile-specs')).toBe(false);
    await p.removeOwnServer('nexgile-specs');
    expect(p.isConnected('nexgile-specs')).toBe(true);
    expect(p.isProxyTool(proxyToolName('nexgile-specs', 'echo'))).toBe(true);
  });

  test('a source of the same name that is switched on takes its place', async () => {
    const p = pool();
    await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: server().fetch });
    await p.sync({ 'nexgile-specs': GOOD }, {});
    expect(p.isOwnServer('nexgile-specs')).toBe(false);
    expect(p.isProxyTool(TOOL)).toBe(false);
    expect(p.isProxyTool(proxyToolName('nexgile-specs', 'echo'))).toBe(true);
  });

  test('the Output panel, which everybody of the workspace reads, says nothing of it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'own-servers-'));
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    const previous = setOutputLogStore(store);
    try {
      const p = pool();
      await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: server().fetch });
      await p.callTool(TOOL, { key: 'SHOP-2' });
      await p.removeOwnServer('nexgile-specs');
      expect(JSON.stringify(store.list('mcp'))).not.toContain('nexgile-specs');
      await p.connect('by-hand', GOOD);
      expect(JSON.stringify(store.list('mcp'))).toContain('by-hand');
    } finally {
      setOutputLogStore(previous);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('one that cannot be reached throws and leaves nothing behind', async () => {
    const p = pool();
    const refuse = (async () => new Response('no', { status: 403 })) as unknown as typeof fetch;
    await expect(p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: refuse })).rejects.toThrow();
    expect(p.isOwnServer('nexgile-specs')).toBe(false);
    expect(p.isConnected('nexgile-specs')).toBe(false);
    expect(await p.addOwnServer('nexgile-specs', { transport: 'http', url, fetch: server().fetch })).toBe(true);
  });
});
