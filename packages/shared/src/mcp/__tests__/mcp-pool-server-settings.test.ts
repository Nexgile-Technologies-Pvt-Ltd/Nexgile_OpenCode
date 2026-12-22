/**
 * MCP Servers page settings in the pool (MCP-05): a tool left out of the prompt is not offered
 * (Pi's proxy defs, Claude's proxy servers) and a call is refused; the Network Timeout fails a
 * slower call with "This server took too long to respond."
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { McpClientPool } from '../mcp-pool.ts';
import { proxyToolName } from '../proxy-tool-name.ts';
import { createSourceProxyServers } from '../../agent/claude-agent/source-proxy-servers.ts';
import { MCP_TIMEOUT_MESSAGE } from '../../mcp-config/servers.ts';
import type { McpServerSettings } from '../../sources/types.ts';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'mcp-server-tools.mjs');

let pool: McpClientPool;

afterEach(async () => {
  await pool?.disconnectAll();
});

async function connect(settings: McpServerSettings | null): Promise<{ set: (next: McpServerSettings | null) => void }> {
  let current = settings;
  pool = new McpClientPool();
  pool.serverSettings = () => current;
  await pool.connect('tools', { type: 'stdio', command: 'node', args: [FIXTURE] });
  return { set: (next) => { current = next; } };
}

describe('McpClientPool server settings (MCP-05)', () => {
  test('a tool left out of the prompt is not offered to either backend and a call is refused', async () => {
    const settings = await connect(null);
    expect(pool.getProxyToolDefs().map(d => d.name)).toEqual([proxyToolName('tools', 'fast'), proxyToolName('tools', 'sleep')]);

    settings.set({ disabledTools: ['sleep'] });
    expect(pool.getProxyToolDefs().map(d => d.name)).toEqual([proxyToolName('tools', 'fast')]);
    expect(pool.getOfferedTools('tools').map(t => t.name)).toEqual(['fast']);
    expect(pool.getTools('tools').map(t => t.name)).toEqual(['fast', 'sleep']);
    expect(pool.isToolOffered('tools', 'sleep')).toBe(false);
    expect(Object.keys(createSourceProxyServers(pool))).toEqual(['tools']);

    const refused = await pool.callTool(proxyToolName('tools', 'sleep'), { ms: 0 });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain('turned off');
    const allowed = await pool.callTool(proxyToolName('tools', 'fast'), { q: 'x' });
    expect(allowed).toMatchObject({ isError: false, content: 'fast done' });

    settings.set({ disabledTools: ['fast', 'sleep'] });
    expect(pool.getProxyToolDefs()).toEqual([]);
    expect(createSourceProxyServers(pool)).toEqual({});
  }, 20_000);

  test("a server the session is for: the pool says so, and Claude's proxy never puts its tools behind tool search", async () => {
    const settings = await connect(null);
    const loadedAlways = () => JSON.stringify(Object.values((createSourceProxyServers(pool).tools!.instance as unknown as { _registeredTools: Record<string, { _meta?: unknown }> })._registeredTools).map(t => t._meta ?? null));
    expect(pool.isAlwaysLoaded('tools')).toBe(false);
    expect(loadedAlways()).toBe('[null,null]');
    settings.set({ alwaysLoad: true });
    expect(pool.isAlwaysLoaded('tools')).toBe(true);
    expect(loadedAlways()).toBe('[{"anthropic/alwaysLoad":true},{"anthropic/alwaysLoad":true}]');
  }, 20_000);

  test('the Network Timeout fails a slower call with "This server took too long to respond."', async () => {
    await connect({ timeoutSeconds: 1 });
    const slow = await pool.callTool(proxyToolName('tools', 'sleep'), { ms: 3000 });
    expect(slow.isError).toBe(true);
    expect(slow.content.startsWith(MCP_TIMEOUT_MESSAGE)).toBe(true);
    expect(slow.content).toContain('within 1 second ');
    // Within the limit it answers
    const quick = await pool.callTool(proxyToolName('tools', 'sleep'), { ms: 100 });
    expect(quick).toMatchObject({ isError: false, content: 'sleep done' });
    // A caller's own timeout wins
    const own = await pool.callTool(proxyToolName('tools', 'sleep'), { ms: 1500 }, { timeoutMs: 3000 });
    expect(own.isError).toBe(false);
  }, 20_000);
});
