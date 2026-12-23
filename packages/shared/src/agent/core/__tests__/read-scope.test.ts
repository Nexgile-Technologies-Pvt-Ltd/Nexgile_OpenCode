/** RPO-7.2: the tool calls of a session that is kept to some places, alone and through the shared pipeline. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getAgentIgnoreChecker } from '../../../ignore/loader.ts';
import type { ClaudeAgent } from '../../claude-agent.ts';
import { filterIgnoredSearchOutput } from '../../claude-agent/turn-control.ts';
import type { SdkAutomationInput } from '../../../automations/index.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { getSessionReadScope, setSessionReadScope } from '../../session-scoped-tool-callback-registry.ts';
import { buildPiIgnoreResultFilter, filterClaudeSearchToolResponse } from '../ignore-guard.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { readScopeRefusal, searchedOwnFiles, type SessionReadScope } from '../read-scope.ts';

const SESSION = 'read-scope-test';
let top: string;
let cwd: string;
let repo: string;
let workspace: string;

beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-read-scope-')));
  cwd = join(top, 'checkouts');
  repo = join(cwd, 'acme', 'shop');
  workspace = join(top, 'workspace');
  for (const f of ['src/main.ts', 'src/orders/a.ts', 'src/billing/pay.ts']) {
    mkdirSync(join(repo, f, '..'), { recursive: true });
    writeFileSync(join(repo, f), f);
  }
  mkdirSync(join(workspace, 'sessions', SESSION), { recursive: true });
});
afterEach(() => setSessionReadScope(SESSION, null));
afterAll(() => {
  rmSync(top, { recursive: true, force: true });
  permissionsConfigCache.clear();
});

const scope = (places: string[], source: string | null = 'specs-chat-1'): SessionReadScope => ({ folder: repo, places, own: [join(workspace, 'sessions', SESSION)], source });
const refused = (tool: string, input: Record<string, unknown>, s = scope(['src/orders/'])) => readScopeRefusal(tool, input, s, cwd);

describe('readScopeRefusal', () => {
  it('reads and lists inside a place, relative, absolute and in Pi\'s form', () => {
    for (const path of ['acme/shop/src/orders/a.ts', join(repo, 'src/orders/a.ts'), '@acme/shop/src/orders/a.ts']) {
      expect(refused('Read', { file_path: path })).toBeNull();
      expect(refused('Read', { path })).toBeNull();
    }
    expect(refused('Read', { path: join(workspace, 'sessions', SESSION, 'long.txt') })).toBeNull();
    expect(refused('Ls', { path: 'acme/shop/src/orders' })).toBeNull();
  });

  it('refuses a file outside, also by a way round', () => {
    for (const path of ['acme/shop/src/billing/pay.ts', 'acme/shop/src/orders/../billing/pay.ts', 'acme/shop/src/main.ts', 'acme/other/a.ts', '~/.ssh/config', '/etc/hosts', join(workspace, 'sessions', 'other', 'x.txt')]) {
      expect(refused('Read', { file_path: path })).toContain('is outside the places this work may read. It may read only these places of');
    }
    expect(refused('Ls', { path: 'acme/shop/src/billing' })).toContain('outside');
  });

  it('lists a folder on the way to a place, and searches only inside one', () => {
    expect(refused('Ls', {})).toBeNull();
    expect(refused('Ls', { path: 'acme/shop' })).toBeNull();
    for (const [tool, input] of [['Grep', { pattern: 'x' }], ['Grep', { pattern: 'x', path: 'acme/shop' }], ['Glob', { pattern: '**/*.ts' }], ['Find', { pattern: '*.ts', path: 'acme/shop/src' }], ['Glob', { pattern: 'acme/shop/src/*.ts' }]] as const) {
      expect(refused(tool, input)).toContain('Search inside one of its places, with `path` set to it.');
    }
    expect(refused('Grep', { pattern: 'x', path: 'acme/shop/src/orders' })).toBeNull();
    expect(refused('Grep', { pattern: 'x', path: 'acme/shop/src/orders/a.ts' })).toBeNull();
    expect(refused('Glob', { pattern: 'acme/shop/src/orders/**/*.ts' })).toBeNull();
    expect(refused('Glob', { pattern: 'src/orders/**', path: 'acme/shop' })).toBeNull();
    expect(refused('Glob', { pattern: 'src/billing/**', path: 'acme/shop' })).toContain('outside');
    expect(refused('Glob', { pattern: '../billing/*', path: 'acme/shop/src/orders' })).toContain('outside');
    expect(refused('Grep', { pattern: 'x', path: 'acme/shop/src' }, scope(['src/*']))).toBeNull();
  });

  it('has the tools it can judge, its own source and no other', () => {
    for (const tool of ['mcp__specs-chat-1__propose_document', 'mcp__session__nxgraph_explore', 'mcp__session__code_history', 'nxgraph_callers', 'TodoWrite', 'ToolSearch', 'Agent']) expect(refused(tool, {})).toBeNull();
    for (const tool of ['Bash', 'WebFetch', 'WebSearch', 'Write', 'Edit', 'LSP', 'Monitor', 'NotebookRead', 'mcp__session__call_llm', 'mcp__session__new_task', 'mcp__session__spawn_session', 'mcp__session__security_scan', 'mcp__session__source_read_resource', 'mcp__specs-chat-12__read_document', 'mcp__other__read_document', 'browser_tool', 'SomethingNew']) {
      expect(refused(tool, {})).toBe(`${tool} is not available here. Use Read, Glob and Grep. It may read only these places of ${repo}: \`src/orders/\`.`);
    }
    expect(refused('mcp__specs-chat-1__propose_document', {}, scope(['/'], null))).toContain('not available here');
  });

  it('reads no code at all without a place', () => {
    const none: SessionReadScope = { folder: null, places: [], own: [], source: 'specs-chat-1' };
    for (const [tool, input] of [['Read', { path: 'acme/shop/src/orders/a.ts' }], ['Ls', {}], ['Grep', { pattern: 'x' }]] as const) expect(refused(tool, input, none)).toContain('This work reads no code at all.');
  });
});

describe('a session of runPreToolUseChecks', () => {
  const run = (toolName: string, input: Record<string, unknown>, o: Partial<PreToolUseInput> = {}) =>
    runPreToolUseChecks({
      toolName, input, sessionId: SESSION, permissionMode: 'safe', workspaceRootPath: workspace, workspaceId: 'ws', workingDirectory: cwd,
      activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false,
      permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c.split(' ')[0] ?? '', extractDomainFromNetworkCommand: () => null, isDomainWhitelisted: () => false } as unknown as PreToolUseInput['permissionManager'],
      ...o,
    } as PreToolUseInput);

  it('is kept to its places in every permission mode, and only while they are set', () => {
    setSessionReadScope(SESSION, scope(['src/orders/']));
    for (const permissionMode of ['safe', 'allow-all'] as const) {
      expect(run('Read', { file_path: 'acme/shop/src/billing/pay.ts' }, { permissionMode })).toMatchObject({ type: 'block', reason: expect.stringContaining('outside the places') });
      expect(run('Bash', { command: 'cat acme/shop/src/billing/pay.ts' }, { permissionMode })).toMatchObject({ type: 'block', reason: expect.stringContaining('Bash is not available here') });
      expect(run('Read', { file_path: 'acme/shop/src/orders/a.ts' }, { permissionMode }).type).not.toBe('block');
    }
    // another session is not touched by it
    expect(run('Read', { file_path: 'acme/shop/src/billing/pay.ts' }, { sessionId: 'another' }).type).not.toBe('block');
    setSessionReadScope(SESSION, null);
    expect(getSessionReadScope(SESSION)).toBeUndefined();
    expect(run('Read', { file_path: 'acme/shop/src/billing/pay.ts' }).type).not.toBe('block');
  });
});

describe('results of a search', () => {
  it('leave out what is outside a folder\'s own files, in both backends', () => {
    const s = scope(['src/*']);
    expect(searchedOwnFiles(s, { path: 'acme/shop/src' }, cwd)).toBe(true);
    expect(searchedOwnFiles(s, { path: 'acme/shop/src/main.ts' }, cwd)).toBe(false);
    expect(searchedOwnFiles(s, {}, cwd)).toBe(false);
    const filter = buildPiIgnoreResultFilter('Grep', { pattern: 'x', path: 'acme/shop/src' }, { workspaceRootPath: workspace, workingDirectory: cwd, only: s });
    expect(filter).toMatchObject({ kind: 'grep', snapshot: { only: s } });
    const checker = getAgentIgnoreChecker({ workspaceRootPath: workspace, workingDirectory: cwd, only: s });
    expect(filterClaudeSearchToolResponse('Glob', { filenames: ['acme/shop/src/main.ts', 'acme/shop/src/orders/a.ts'], numFiles: 2 }, checker, cwd)).toEqual({ filenames: ['acme/shop/src/main.ts'], numFiles: 1 });
    expect(filterClaudeSearchToolResponse('Grep', { content: 'acme/shop/src/main.ts:1:a\nacme/shop/src/orders/a.ts:b', numLines: 2 }, checker, cwd, true)).toEqual({ content: 'acme/shop/src/main.ts:1:a', numLines: 1 });
  });

  it('of the Claude agent leave it out as long as the session is kept to its places, and all of it when nothing can be checked', async () => {
    const agent = (workingDirectory: unknown = cwd) => ({ workspaceRootPath: workspace, config: { session: { id: SESSION, workingDirectory } } }) as unknown as ClaudeAgent;
    const found = async (of: ClaudeAgent, response: unknown = { filenames: ['acme/shop/src/main.ts', 'acme/shop/src/orders/a.ts'], numFiles: 2 }) =>
      (await filterIgnoredSearchOutput.call(of, { hook_event_name: 'PostToolUse', tool_name: 'Glob', tool_input: { pattern: '**', path: 'acme/shop/src' }, tool_response: response } as unknown as SdkAutomationInput)).hookSpecificOutput?.updatedToolOutput;
    expect(await found(agent())).toBeUndefined();
    setSessionReadScope(SESSION, scope(['src/*']));
    expect(await found(agent())).toEqual({ filenames: ['acme/shop/src/main.ts'], numFiles: 1 });
    expect(await found(agent(7))).toEqual({ filenames: [], numFiles: 0, content: '' });
    setSessionReadScope(SESSION, null);
    expect(await found(agent(7))).toBeUndefined();
  });
});
