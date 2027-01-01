/**
 * McpClientPool.ensureConnected: single-source connect/reconnect semantics —
 * connect once, no-op on unchanged config, reconnect on credential change,
 * and the local-MCP gate for stdio configs (same gate sync() applies).
 */

import { describe, test, expect } from 'bun:test';
import { McpClientPool } from '../mcp-pool.ts';
import { isReadOnlyMcpToolWithConfig } from '../../agent/mode-manager.ts';
import type { PoolClient } from '../client.ts';
import type { SdkMcpServerConfig } from '../../agent/backend/types.ts';

class TestPool extends McpClientPool {
  connectCalls: Array<{ slug: string; config: SdkMcpServerConfig }> = [];
  closedSlugs: string[] = [];

  override async connect(slug: string, config: SdkMcpServerConfig): Promise<void> {
    this.connectCalls.push({ slug, config });
    const self = this;
    const fake: PoolClient = {
      listTools: async () => [],
      callTool: async () => ({ content: [] }),
      close: async () => { self.closedSlugs.push(slug); },
    };
    await this.registerClient(slug, fake);
    this.activeConfigs.set(slug, config);
  }
}

function httpConfig(token: string): SdkMcpServerConfig {
  return { type: 'http', url: 'https://mcp.example.test/mcp', headers: { Authorization: `Bearer ${token}` } };
}

describe('McpClientPool.ensureConnected', () => {
  test('connects an absent source once', async () => {
    const pool = new TestPool();
    await pool.ensureConnected('craft', httpConfig('a'));
    expect(pool.connectCalls.length).toBe(1);
    expect(pool.isConnected('craft')).toBe(true);
  });

  test('is a no-op when already connected with an unchanged config', async () => {
    const pool = new TestPool();
    await pool.ensureConnected('craft', httpConfig('a'));
    await pool.ensureConnected('craft', httpConfig('a'));
    expect(pool.connectCalls.length).toBe(1);
    expect(pool.closedSlugs).toEqual([]);
  });

  test('reconnects when the auth header changed (token refresh)', async () => {
    const pool = new TestPool();
    await pool.ensureConnected('craft', httpConfig('a'));
    await pool.ensureConnected('craft', httpConfig('b'));
    expect(pool.connectCalls.length).toBe(2);
    expect(pool.closedSlugs).toEqual(['craft']);
    expect(pool.isConnected('craft')).toBe(true);
  });

  test('reconnects when another header, the command, an argument, a variable or the folder changed', async () => {
    const key = (value: string): SdkMcpServerConfig => ({ type: 'http', url: 'https://mcp.example.test/mcp', headers: { 'X-Api-Key': value } });
    const local = (change: Partial<Extract<SdkMcpServerConfig, { type: 'stdio' }>> = {}): SdkMcpServerConfig =>
      ({ type: 'stdio', command: 'node', args: ['server.mjs'], env: { TOKEN: '${DESK_TOKEN}' }, cwd: '/repo', ...change });
    const reconnects = async (before: SdkMcpServerConfig, after: SdkMcpServerConfig) => {
      const pool = new TestPool();
      await pool.sync({ desk: before });
      await pool.sync({ desk: after });
      return pool.closedSlugs.length === 1 && pool.connectCalls.length === 2;
    };
    expect(await reconnects(key('a'), key('b'))).toBe(true);
    expect(await reconnects(local(), local({ command: 'bun' }))).toBe(true);
    expect(await reconnects(local(), local({ args: ['server.mjs', '--verbose'] }))).toBe(true);
    expect(await reconnects(local(), local({ env: { TOKEN: 'approved-value' } }))).toBe(true);
    expect(await reconnects(local(), local({ env: undefined }))).toBe(true);
    expect(await reconnects(local(), local({ cwd: '/other' }))).toBe(true);
    expect(await reconnects(local(), local())).toBe(false);
    expect(await reconnects({ type: 'stdio', command: 'node' }, { type: 'stdio', command: 'node', args: [], env: {} })).toBe(false);
  });

  test('does not touch other pool members', async () => {
    const pool = new TestPool();
    await pool.ensureConnected('one', httpConfig('a'));
    await pool.ensureConnected('two', httpConfig('x'));
    await pool.ensureConnected('one', httpConfig('b')); // reconnect 'one' only
    expect(pool.isConnected('two')).toBe(true);
    expect(pool.closedSlugs).toEqual(['one']);
  });

  test('refuses stdio configs when local MCP is disabled for the workspace', async () => {
    const prev = process.env.NEXGILE_LOCAL_MCP_ENABLED;
    process.env.NEXGILE_LOCAL_MCP_ENABLED = 'false';
    try {
      const pool = new TestPool({ workspaceRootPath: '/tmp/ws-does-not-exist' });
      const stdio: SdkMcpServerConfig = { type: 'stdio', command: 'echo', args: [] };
      await expect(pool.ensureConnected('local', stdio)).rejects.toThrow(/Local MCP is disabled/);
      expect(pool.connectCalls.length).toBe(0);
    } finally {
      if (prev === undefined) delete process.env.NEXGILE_LOCAL_MCP_ENABLED;
      else process.env.NEXGILE_LOCAL_MCP_ENABLED = prev;
    }
  });
});

describe('what a server says about its tools', () => {
  class SayingPool extends McpClientPool {
    override async connect(slug: string): Promise<void> {
      const tool = (name: string, annotations?: Record<string, boolean>) => ({ name, inputSchema: { type: 'object' as const }, ...(annotations ? { annotations } : {}) });
      await this.registerClient(slug, {
        listTools: async () => [
          tool('get_plain'), tool('get_ticket', { readOnlyHint: false }), tool('fetch.and.keep', { destructiveHint: true }), tool('get_titled', { openWorldHint: true }), tool('drop_all', { readOnlyHint: true }),
        ],
        callTool: async () => ({ content: [] }),
        close: async () => {},
      });
    }
  }

  test('is believed when it says that one changes something, and not when it says that one only reads', async () => {
    const reads = (tool: string) => isReadOnlyMcpToolWithConfig(tool, { readOnlyMcpPatterns: [], readOnlyMcpVerbs: ['get', 'fetch'] });
    expect(reads('mcp__sayings__get_ticket')).toBe(true);
    await new SayingPool().connect('sayings');
    expect(['get_plain', 'get_ticket', 'fetch_and_keep', 'get_titled', 'drop_all'].map(tool => reads(`mcp__sayings__${tool}`))).toEqual([true, false, false, true, false]);
    // What a person wrote down for the tool holds
    expect(isReadOnlyMcpToolWithConfig('mcp__sayings__get_ticket', { readOnlyMcpPatterns: [/get_ticket$/], readOnlyMcpVerbs: [] })).toBe(true);
  });
});
