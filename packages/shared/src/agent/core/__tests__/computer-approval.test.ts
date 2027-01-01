/** CLI-7: what a chat in the cloud asks before it changes something on the person's own computer, and which rules of the chat hold there. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import type { PermissionMode, PermissionRule } from '../../mode-types.ts';
import { COMPUTER_WRITE_KEY } from '../computer-approval.ts';
import { getGuardedModeCall } from '../guarded-mode.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

const SESSION = 'computer-approval-test';
const MODES: PermissionMode[] = ['safe', 'ask', 'accept-edits', 'guarded', 'allow-all'];
const READS = ['computer_folders', 'computer_list', 'computer_read', 'computer_search'];
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;

function rules(...list: PermissionRule[]) {
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [], rules: list }));
  permissionsConfigCache.clear();
}
beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'computer-approval-'));
  workspaceRootPath = join(configDir, 'workspaces', 'ws');
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  mkdirSync(workspaceRootPath, { recursive: true });
  process.env.NEXGILE_CONFIG_DIR = configDir;
  rules();
  cleanupModeState(SESSION);
});
afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  rmSync(configDir, { recursive: true, force: true });
});

function check(tool: string, input: Record<string, unknown>, mode: PermissionMode, more: { whitelisted?: string[] } & Partial<PreToolUseInput> = {}) {
  initializeModeState(SESSION, mode);
  const { whitelisted = [], ...rest } = more;
  return runPreToolUseChecks({
    toolName: `mcp__session__${tool}`, input, sessionId: SESSION, permissionMode: mode, workspaceRootPath, workspaceId: 'ws', workingDirectory: workspaceRootPath,
    activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: (key: string) => whitelisted.includes(key), getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
    ...rest,
  });
}
const WRITE = { path: '/Users/ana/Reports/budget.csv', content: 'a;1300', computer: 'Laptop' };

describe('the own computer in each permission mode', () => {
  it('looking asks nothing', () => {
    for (const mode of MODES) for (const tool of READS) expect(check(tool, { path: '/Users/ana', words: 'x' }, mode).type, `${tool} ${mode}`).toBe('allow');
  });
  it('a change asks in every mode but Bypass permissions, and shows the file and what goes into it', () => {
    for (const mode of MODES) {
      const result = check('computer_write', WRITE, mode);
      expect(result.type, mode).toBe(mode === 'allow-all' ? 'allow' : 'prompt');
      if (result.type !== 'prompt') continue;
      expect(result.description).toBe('Write a file on your computer (Laptop): /Users/ana/Reports/budget.csv');
      expect(result.command).toBe('/Users/ana/Reports/budget.csv\na;1300');
    }
  });
  it('after "Always allow" it does not ask again in this chat, and that opens nothing else', () => {
    const result = check('computer_write', WRITE, 'ask');
    expect(result).toMatchObject({ remember: { kind: 'command', key: COMPUTER_WRITE_KEY } });
    expect(check('computer_write', WRITE, 'ask', { whitelisted: [COMPUTER_WRITE_KEY] }).type).toBe('allow');
    expect(check('computer_write', WRITE, 'safe', { whitelisted: [COMPUTER_WRITE_KEY] }).type).toBe('prompt');
    expect(check('Write', { file_path: '/etc/hosts', content: 'x' }, 'ask', { whitelisted: [COMPUTER_WRITE_KEY] }).type).toBe('prompt');
  });
  it('a long content is cut in the question, and a file of the workspace is named', () => {
    expect((check('computer_write', { ...WRITE, content: 'x'.repeat(50_000) }, 'ask') as { command: string }).command.length).toBeLessThan(2_200);
    expect((check('computer_write', { path: 'C:\\a.xlsx', from_file: 'out/a.xlsx' }, 'ask') as { command: string }).command).toBe('C:\\a.xlsx\nfrom the workspace: out/a.xlsx');
  });
  it('a command is asked at the computer and not here too', () => {
    for (const mode of MODES) expect(check('computer_run', { command: 'npm test' }, mode).type, mode).toBe('allow');
  });
  it('no reviewer is asked in the place of the person', () => {
    for (const tool of ['computer_write', 'computer_run']) expect(getGuardedModeCall(`mcp__session__${tool}`, { ...WRITE, command: 'npm test' }, { workspaceRootPath, activeSourceSlugs: [] })).toBeNull();
  });
  it('the path is one of the computer: ~ stays as it is', () => {
    expect(check('computer_read', { path: '~/Reports' }, 'allow-all')).toEqual({ type: 'allow' });
  });
});

describe('the rules of the chat', () => {
  it('a command that is forbidden in the workspace is forbidden on the computer too', () => {
    rules({ capability: 'shell', match: 'git push *', effect: 'deny' });
    for (const mode of MODES) expect(check('computer_run', { command: 'cd shop && git push' }, mode).type, mode).toBe('block');
    expect(check('computer_run', { command: 'git status' }, 'ask').type).toBe('allow');
  });
  it('a rule that allows commands allows no change without a question', () => {
    rules({ capability: 'shell', match: '*', effect: 'allow' }, { capability: 'file_write', match: '**', effect: 'allow' });
    expect(check('computer_write', WRITE, 'ask').type).toBe('prompt');
  });
  it('the tools can be forbidden by their name', () => {
    rules({ capability: 'tool', match: 'mcp__session__computer_*', effect: 'deny' });
    for (const tool of [...READS, 'computer_write', 'computer_run']) expect(check(tool, { ...WRITE, command: 'ls' }, 'allow-all').type, tool).toBe('block');
  });
});
