/**
 * The MCP channel of the Output panel (#87, KR-117): connection lifecycle and a
 * stdio server's stderr end up in the output log store, attributed to the source.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { McpClientPool } from '../mcp-pool.ts';
import { OutputLogStore, setOutputLogStore } from '../../output-logs/store.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let dir: string;
let store: OutputLogStore;
let previous: OutputLogStore | null;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mcp-output-'));
  store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
  previous = setOutputLogStore(store);
});
afterEach(() => {
  setOutputLogStore(previous);
  rmSync(dir, { recursive: true, force: true });
});

async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 20));
  }
}

describe('McpClientPool → Output panel MCP channel', () => {
  test('logs connect, stderr lines (redacted) and disconnect for a stdio source', async () => {
    const pool = new McpClientPool();
    try {
      await pool.connect('noisy', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-stderr.mjs')] });
      await waitFor(() => store.list('mcp').some(e => e.message.includes('api_key')));
    } finally {
      await pool.disconnectAll();
    }
    const lines = store.list('mcp');
    expect(lines.every(e => e.source === 'noisy')).toBe(true);
    const messages = lines.map(e => e.message);
    expect(messages[0]).toBe('Connecting (stdio: node)');
    expect(messages).toContain('[stderr] stderr-fixture: starting up');
    expect(messages.some(m => /^Connected in \d+ ms: \d+ tools$/.test(m))).toBe(true);
    expect(messages.at(-1)).toBe('Disconnected');
    expect(messages.join('\n')).not.toContain('fixture-secret-123');
  }, 20_000);

  // The page said "Could not connect to this server" with "Connection closed" as all its details
  test('a server that stops before it is ready: its error ends with what it said, without secrets', async () => {
    const pool = new McpClientPool();
    const script = 'console.error("starting"); console.error("api_key=fixture-secret-123 refused"); process.exit(3)'; // gitleaks:allow: a test value, not a secret (OPS-05)
    const error = await pool.connect('stops', { type: 'stdio', command: 'node', args: ['-e', script] }).then(() => null, (e: Error) => e);
    expect(error?.message).toContain('Connection closed\nstarting\n');
    expect(error?.message).toContain('refused');
    expect(error?.message).not.toContain('fixture-secret-123');
  }, 20_000);

  test('logs a failed connection as an error', async () => {
    const pool = new McpClientPool();
    await expect(
      pool.connect('broken', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'does-not-exist.mjs')] }),
    ).rejects.toThrow();
    const last = store.list('mcp').at(-1)!;
    expect(last.source).toBe('broken');
    expect(last.level).toBe('error');
    expect(last.message).toStartWith('Connection failed:');
  }, 20_000);
});
