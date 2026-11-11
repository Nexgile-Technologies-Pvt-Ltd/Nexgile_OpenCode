/**
 * Withdrawn project MCP approval (MCP-03): the pool's call guard refuses the next call and
 * stops the server.
 */
import { describe, expect, test } from 'bun:test';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { McpClientPool } from '../mcp-pool.ts';
import { proxyToolName } from '../proxy-tool-name.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

describe('McpClientPool.callGuard', () => {
  test('a refused call stops the server; an allowed one runs', async () => {
    const pool = new McpClientPool();
    let refuse: string | null = null;
    pool.callGuard = () => refuse;
    let toolsChanged = 0;
    pool.onToolsChanged = () => { toolsChanged++; };
    try {
      await pool.connect('team-db', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-good.mjs')] });
      const tool = proxyToolName('team-db', 'echo');
      // Allowed: the call reaches the server (this fixture has no tools/call, so it answers with an error of its own).
      const allowed = await pool.callTool(tool, { text: 'hi' });
      expect(allowed.content).not.toContain('not approved');
      expect(pool.isConnected('team-db')).toBe(true);

      refuse = 'The MCP servers of /repo are not approved';
      const refused = await pool.callTool(tool, { text: 'hi' });
      expect(refused).toMatchObject({ isError: true, content: refuse, sourceSlug: 'team-db' });
      expect(pool.isConnected('team-db')).toBe(false);
      expect(pool.isProxyTool(tool)).toBe(false);
      expect(toolsChanged).toBeGreaterThan(0);
    } finally {
      await pool.disconnectAll();
    }
  }, 20_000);
});
