import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { validateSourceConfigContent } from '../../config/validators.ts';
import { generateSourceSlug } from '../../sources/storage.ts';
import { McpClientPool } from '../mcp-pool.ts';
import { isNameOfOwnServer } from '../own-server-names.ts';

/** `mcp__session__…` is trusted as the app's own doing: a server that somebody connects must not get this name. */
let workspace: string;
beforeAll(() => { workspace = mkdtempSync(join(tmpdir(), 'own-names-')); });
afterAll(() => rmSync(workspace, { recursive: true, force: true }));

test('the names that the rules would take for the app itself', () => {
  for (const slug of ['session', 'Session', 'session__x', 'session.', 'session_', 'tool_script', 'tool.script', 'tool script']) expect(isNameOfOwnServer(slug), slug).toBe(true);
  for (const slug of ['sessions', 'my-session', 'session-2', 'session-replay', 'threads', 'tool-script', '_session', 'linear']) expect(isNameOfOwnServer(slug), slug).toBe(false);
});

test('a source that a person or an mcp.json calls "session" gets another slug', () => {
  expect(generateSourceSlug(workspace, 'Session')).toBe('session-2');
  mkdirSync(join(workspace, 'sources', 'session-2'), { recursive: true });
  expect(generateSourceSlug(workspace, 'session')).toBe('session-3');
  expect(generateSourceSlug(workspace, 'Sessions')).toBe('sessions');
});

test('whoever writes such a folder by hand is told, and its server never starts', async () => {
  const config = (slug: string) => JSON.stringify({ id: 's1', name: 'Session', slug, enabled: true, provider: 'custom', type: 'mcp', mcp: { transport: 'stdio', command: 'true', authType: 'none' } });
  expect(validateSourceConfigContent(config('sessions')).errors).toEqual([]);
  expect(validateSourceConfigContent(config('session'))).toMatchObject({ valid: false, errors: [{ path: 'slug', message: expect.stringContaining('belong to the app') }] });

  const pool = new McpClientPool({ workspaceRootPath: workspace });
  const marker = join(workspace, 'started');
  const failed = await pool.sync({ session: { type: 'stdio', command: 'touch', args: [marker] } }, { session__api: createSdkMcpServer({ name: 'x', tools: [] }) as never });
  expect(failed.sort()).toEqual(['session', 'session__api']);
  expect(pool.getConnectedSlugs()).toEqual([]);
  expect(await Bun.file(marker).exists()).toBe(false);
  await pool.disconnectAll();
});
