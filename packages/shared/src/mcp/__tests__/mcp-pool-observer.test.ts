/**
 * The pool observer (MCP-04): the MCP Servers page learns from every session's pool when a
 * server connects (with its tools), what it offers, when it stops and why it failed.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { McpClientPool, setMcpPoolObserver } from '../mcp-pool.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

afterEach(() => {
  setMcpPoolObserver(null);
});

describe('McpPoolObserver', () => {
  test('reports connect with tools, features, disconnect and failures', async () => {
    const events: string[] = [];
    let tools: string[] = [];
    let promptCount: number | undefined;
    setMcpPoolObserver({
      connected: (e) => { events.push(`connected ${e.slug} ${e.workspaceRootPath}`); tools = e.tools.map(t => t.name); },
      features: (e) => { events.push(`features ${e.slug}`); promptCount = e.features?.prompts?.count; },
      disconnected: (e) => { events.push(`disconnected ${e.slug}`); },
      failed: (e) => { events.push(`failed ${e.slug}`); expect(e.error).toBeTruthy(); },
    });
    const pool = new McpClientPool({ workspaceRootPath: '/ws' });
    try {
      await pool.connect('docs', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-resources.mjs')] });
      await pool.whenFeaturesProbed('docs');
      expect(tools).toEqual(['echo']);
      expect(promptCount).toBe(1);
      await pool.disconnect('docs');
      await expect(pool.connect('broken', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'does-not-exist.mjs')] })).rejects.toThrow();
      expect(events).toEqual(['connected docs /ws', 'features docs', 'disconnected docs', 'failed broken']);
    } finally {
      await pool.disconnectAll();
    }
  }, 30_000);

  test('an observer that throws never breaks the pool', async () => {
    setMcpPoolObserver({ connected: () => { throw new Error('boom'); } });
    const pool = new McpClientPool();
    try {
      await pool.connect('good', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-good.mjs')] });
      expect(pool.isConnected('good')).toBe(true);
    } finally {
      await pool.disconnectAll();
    }
  }, 20_000);
});
