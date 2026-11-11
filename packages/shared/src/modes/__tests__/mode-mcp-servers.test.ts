/**
 * MCP-10 (#175): per-mode MCP restriction. A mode's `allowedMcpServers` (the Tester's
 * `["playwright"]`) names servers as the Coding Agent does, by their mcp.json name; here a source's
 * slug can differ from it, so a server matches by slug, mcp.json name or display name. Other
 * servers' tools are not offered (Claude: no proxy server; Pi: no proxy tool) and a forced call is
 * refused by the permission pipeline, as are their resources and prompts. The built-in browser
 * counts as `playwright`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  claudeDisallowedToolsForMode,
  getModeBySlug,
  getModePromptSection,
  isMcpServerAllowedInMode,
  isToolOfferedInMode,
  modeAllowsBrowserTools,
  type ModeConfig,
} from '../index.ts';
import { evaluateModeToolUse, setSessionMode } from '../policy.ts';
import { cleanupModeState, initializeModeState } from '../../agent/mode-manager.ts';
import { permissionsConfigCache } from '../../agent/permissions-config.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../../agent/core/pre-tool-use.ts';
import { addTrustedFolder } from '../../config/trusted-folders.ts';
import { mcpServerNamesLookup, mcpServerNamesOf } from '../../sources/server-names.ts';

const tester = (): ModeConfig => getModeBySlug('tester')!;
const limitedTo = (allowedMcpServers: string[]): ModeConfig => ({ ...getModeBySlug('code')!, slug: 'limited', name: 'Limited', allowedMcpServers });

describe('allowedMcpServers matching (MCP-10)', () => {
  it('matches a server by slug, or by the names it has besides its slug', () => {
    const mode = tester();
    expect(isMcpServerAllowedInMode(mode, 'playwright')).toBe(true);
    expect(isMcpServerAllowedInMode(mode, 'PlayWright')).toBe(true);
    // `playwright-2` beside another source, but named playwright in its mcp.json
    expect(isMcpServerAllowedInMode(mode, 'playwright-2')).toBe(false);
    expect(isMcpServerAllowedInMode(mode, 'playwright-2', ['Browser automation', 'playwright'])).toBe(true);
    expect(isMcpServerAllowedInMode(mode, 'team-db', ['Team DB'])).toBe(false);
    // No mcp group: no server at all
    expect(isMcpServerAllowedInMode({ ...mode, groups: ['read'] }, 'playwright')).toBe(false);
    // No list: every server
    expect(isMcpServerAllowedInMode(getModeBySlug('code')!, 'team-db')).toBe(true);
  });

  it('offers only the allowed servers\' tools, through the names lookup', () => {
    const names = (slug: string) => (slug === 'pw' ? ['playwright'] : [])
    expect(isToolOfferedInMode(tester(), 'mcp__pw__browser_click', names)).toBe(true);
    expect(isToolOfferedInMode(tester(), 'mcp__pw__browser_click')).toBe(false);
    expect(isToolOfferedInMode(tester(), 'mcp__team-db__query', names)).toBe(false);
    // API sources are servers too
    expect(isToolOfferedInMode(tester(), 'api_github', names)).toBe(false);
  });

  it('keeps the built-in browser only when the list has playwright', () => {
    expect(modeAllowsBrowserTools(tester())).toBe(true);
    expect(isToolOfferedInMode(tester(), 'mcp__session__browser_tool')).toBe(true);
    expect(isToolOfferedInMode(tester(), 'browser_tool')).toBe(true);

    const github = limitedTo(['github']);
    expect(modeAllowsBrowserTools(github)).toBe(false);
    expect(isToolOfferedInMode(github, 'mcp__session__browser_tool')).toBe(false);
    expect(isToolOfferedInMode(github, 'mcp__session__browser_handle_dialog')).toBe(false);
    expect(isToolOfferedInMode(github, 'mcp__github__create_issue')).toBe(true);
    expect(claudeDisallowedToolsForMode(github)).toContain('mcp__session__browser_tool');
    expect(claudeDisallowedToolsForMode(tester())).not.toContain('mcp__session__browser_tool');
    // No list: the browser as before
    expect(isToolOfferedInMode(getModeBySlug('code')!, 'mcp__session__browser_tool')).toBe(true);
  });

  it('refuses a forced call to another server, and its resources and prompts', () => {
    const call = evaluateModeToolUse(tester(), 'mcp__team-db__query', { sql: 'select 1' });
    expect(call.type).toBe('block');
    expect(call.type === 'block' && call.reason).toContain('belongs to the MCP server "team-db", which Tester mode does not use');
    expect(call.type === 'block' && call.reason).toContain('only these MCP servers: playwright');

    const resource = evaluateModeToolUse(tester(), 'mcp__session__source_read_resource', { sourceSlug: 'team-db', uri: 'db://tables/users' });
    expect(resource.type === 'block' && resource.reason).toContain('The MCP server "team-db" is not used in Tester mode');
    expect(evaluateModeToolUse(tester(), 'source_get_prompt', { sourceSlug: 'team-db', name: 'report' }).type).toBe('block');
    expect(evaluateModeToolUse(tester(), 'mcp__session__source_list_resources', { sourceSlug: 'playwright' }).type).toBe('allow');

    // The same calls in Code (no list) go through
    expect(evaluateModeToolUse(getModeBySlug('code')!, 'mcp__team-db__query', { sql: 'select 1' }).type).toBe('allow');
    expect(evaluateModeToolUse(getModeBySlug('code')!, 'mcp__session__source_read_resource', { sourceSlug: 'team-db', uri: 'x' }).type).toBe('allow');
  });

  it('names the allowed servers in the mode prompt', () => {
    expect(getModePromptSection(tester())).toContain('MCP sources only from the servers playwright (playwright is also the built-in browser)');
    expect(getModePromptSection(limitedTo(['github']))).toContain('MCP sources only from the servers github, not the browser');
    expect(getModePromptSection(limitedTo([]))).toContain('no MCP sources or browser');
    expect(getModePromptSection(getModeBySlug('code')!)).toContain('use MCP sources and the browser');
  });
});

describe('the permission pipeline applies allowedMcpServers by server name (MCP-10)', () => {
  const SESSION = 'mode-mcp-servers-test';
  const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
  let configDir: string;
  let workspaceRootPath: string;
  let project: string;

  const writeSource = (slug: string, config: Record<string, unknown>) => {
    mkdirSync(join(workspaceRootPath, 'sources', slug), { recursive: true });
    writeFileSync(join(workspaceRootPath, 'sources', slug, 'config.json'), JSON.stringify({
      id: `${slug}_1`, slug, type: 'mcp', provider: 'mcp.json', enabled: true, mcp: { transport: 'stdio', command: 'node' }, ...config,
    }));
  };

  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'mode-mcp-config-'));
    workspaceRootPath = join(configDir, 'workspaces', 'my-ws');
    project = mkdtempSync(join(tmpdir(), 'mode-mcp-project-'));
    mkdirSync(join(configDir, 'permissions'), { recursive: true });
    mkdirSync(workspaceRootPath, { recursive: true });
    writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
      allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [],
    }));
    process.env.NEXGILE_CONFIG_DIR = configDir;
    addTrustedFolder(project);
    permissionsConfigCache.clear();
    // `playwright` in mcp.json became `browser-automation` (an older source took the name's slug)
    writeSource('browser-automation', { name: 'Browser automation', mcpJson: { scope: 'workspace', name: 'playwright' } });
    writeSource('team-db', { name: 'Team DB', mcpJson: { scope: 'workspace', name: 'team-db' } });
  });

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
    else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
    permissionsConfigCache.clear();
    cleanupModeState(SESSION);
    setSessionMode(SESSION, null);
    rmSync(configDir, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  });

  function input(toolName: string, toolInput: Record<string, unknown>): PreToolUseInput {
    initializeModeState(SESSION, 'allow-all');
    return {
      toolName,
      input: toolInput,
      sessionId: SESSION,
      permissionMode: 'allow-all',
      workspaceRootPath,
      workspaceId: 'ws',
      workingDirectory: project,
      activeSourceSlugs: ['browser-automation', 'team-db'],
      allSourceSlugs: ['browser-automation', 'team-db'],
      hasSourceActivation: false,
      permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c.split(' ')[0] ?? c, isDomainWhitelisted: () => false },
    };
  }

  it('reads a source\'s names from its config', () => {
    expect(mcpServerNamesOf(workspaceRootPath, 'browser-automation')).toEqual(['Browser automation', 'playwright']);
    expect(mcpServerNamesOf(workspaceRootPath, 'missing')).toEqual([]);
    const lookup = mcpServerNamesLookup(workspaceRootPath);
    expect(lookup('team-db')).toEqual(['Team DB', 'team-db']);
  });

  it('lets the Tester call its playwright server under another slug and refuses a forced call to another server, even in Execute', () => {
    setSessionMode(SESSION, tester());
    const allowed = runPreToolUseChecks(input('mcp__browser-automation__browser_click', { element: 'Buy' }));
    expect(allowed.type).not.toBe('block');
    const forced = runPreToolUseChecks(input('mcp__team-db__query', { sql: 'select 1' }));
    expect(forced.type).toBe('block');
    expect(forced.type === 'block' && forced.reason).toContain('which Tester mode does not use');
    const resource = runPreToolUseChecks(input('mcp__session__source_read_resource', { sourceSlug: 'team-db', uri: 'db://tables/users' }));
    expect(resource.type).toBe('block');
  });
});
