/**
 * The permission modes as Claude Code and Cowork define them: Manual, Edit automatically, Plan,
 * Auto, Bypass permissions; the permission prompt's options; and permanent deletion asking in
 * every mode (Cowork).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import {
  DEFAULT_NEW_SESSION_PERMISSION_MODE,
  PERMISSION_MODE_CONFIG,
  parsePermissionMode,
  permissionModeCycle,
  planExecutionMode,
  type PermissionMode,
} from '../../mode-types.ts';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

const SESSION = 'claude-code-modes-test';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;
let project: string;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'cc-modes-config-'));
  workspaceRootPath = mkdtempSync(join(tmpdir(), 'cc-modes-ws-'));
  project = mkdtempSync(join(tmpdir(), 'cc-modes-project-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
    version: '2026-09-27',
    allowedBashPatterns: [{ pattern: '^ls\\b', comment: 'list' }, { pattern: '^cat\\b', comment: 'read' }],
    allowedMcpPatterns: [],
    allowedApiEndpoints: [],
    allowedWritePaths: [],
  }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  addTrustedFolder(project);
  permissionsConfigCache.clear();
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  for (const dir of [configDir, workspaceRootPath, project]) rmSync(dir, { recursive: true, force: true });
});

function check(toolName: string, input: Record<string, unknown>, mode: PermissionMode) {
  initializeModeState(SESSION, mode);
  const ctx: PreToolUseInput = {
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: mode,
    workspaceRootPath,
    workspaceId: 'ws',
    workingDirectory: project,
    activeSourceSlugs: ['linear'],
    allSourceSlugs: ['linear'],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c.split(' ')[0] ?? c, isDomainWhitelisted: () => false },
  };
  return runPreToolUseChecks(ctx);
}

describe('the five modes', () => {
  it("are named as Claude Code names them, and new chats start in Auto", () => {
    expect(['ask', 'accept-edits', 'safe', 'guarded', 'allow-all'].map(mode => PERMISSION_MODE_CONFIG[mode as PermissionMode].displayName))
      .toEqual(['Manual', 'Edit automatically', 'Plan', 'Auto', 'Bypass permissions']);
    expect(DEFAULT_NEW_SESSION_PERMISSION_MODE).toBe('guarded');
  });

  it("cycle with Shift+Tab in Claude Code's order, Bypass only when the workspace adds it", () => {
    expect(permissionModeCycle()).toEqual(['ask', 'accept-edits', 'safe', 'guarded']);
    // A list saved before Edit automatically existed is read as the default cycle
    expect(permissionModeCycle(['safe', 'ask', 'guarded', 'allow-all'])).toEqual(['ask', 'accept-edits', 'safe', 'guarded']);
    expect(permissionModeCycle(['ask', 'accept-edits', 'safe', 'guarded', 'allow-all'])).toEqual(['ask', 'accept-edits', 'safe', 'allow-all', 'guarded']);
  });

  it("accept Claude Code's and Cowork's names", () => {
    expect(parsePermissionMode('default')).toBe('ask');
    expect(parsePermissionMode('acceptEdits')).toBe('accept-edits');
    expect(parsePermissionMode('plan')).toBe('safe');
    expect(parsePermissionMode('auto')).toBe('guarded');
    expect(parsePermissionMode('bypassPermissions')).toBe('allow-all');
    expect(parsePermissionMode('Skip all approvals')).toBe('allow-all');
    expect(parsePermissionMode('Manually approve')).toBe('ask');
  });

  it('leave Plan for Auto or Manual when a plan is approved', () => {
    expect(planExecutionMode('safe')).toBe('guarded');
    expect(planExecutionMode('safe', 'manual')).toBe('ask');
  });
});

describe('Manual', () => {
  it('runs reads and read-only commands, and asks before edits, other commands, web fetches and searches', () => {
    expect(check('Read', { file_path: join(project, 'a.ts') }, 'ask').type).toBe('allow');
    expect(check('Bash', { command: 'ls -la' }, 'ask').type).toBe('allow');
    expect(check('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'ask').type).toBe('prompt');
    expect(check('Bash', { command: 'npm test' }, 'ask').type).toBe('prompt');
    expect(check('WebFetch', { url: 'https://example.com/docs', prompt: 'x' }, 'ask').type).toBe('prompt');
    expect(check('WebSearch', { query: 'bun test' }, 'ask').type).toBe('prompt');
  });

  it("offers Claude Code's options: don't ask again for the command's prefix, switch to auto mode, or allow all edits this session", () => {
    const command = check('Bash', { command: 'npm test' }, 'ask');
    expect(command).toMatchObject({ type: 'prompt', allowRule: { capability: 'shell', match: 'npm test *', effect: 'allow' }, offerAutoMode: true });
    const edit = check('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'ask');
    expect(edit).toMatchObject({ type: 'prompt', offerAcceptEdits: true });
    expect(edit.type === 'prompt' && edit.remember).toBeUndefined();
    const fetch = check('WebFetch', { url: 'https://docs.example.com/a', prompt: 'x' }, 'ask');
    expect(fetch).toMatchObject({ type: 'prompt', allowRule: { capability: 'web', match: 'docs.example.com', effect: 'allow' } });
  });

  it('runs a command a saved "don\'t ask again" rule covers, and a web fetch to a saved domain', () => {
    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [
      { capability: 'shell', match: 'npm test *', effect: 'allow' },
      { capability: 'web', match: '*.example.com', effect: 'allow' },
    ] }));
    permissionsConfigCache.clear();
    expect(check('Bash', { command: 'npm test -- --watch=false' }, 'ask').type).toBe('allow');
    expect(check('Bash', { command: 'npm publish' }, 'ask').type).toBe('prompt');
    expect(check('WebFetch', { url: 'https://docs.example.com/a', prompt: 'x' }, 'ask').type).toBe('allow');
    expect(check('WebFetch', { url: 'https://other.org/a', prompt: 'x' }, 'ask').type).toBe('prompt');
  });
});

describe('Edit automatically', () => {
  it('runs file edits and file commands inside the session\'s folders; other commands still ask', () => {
    expect(check('Write', { file_path: join(project, 'src', 'a.ts'), content: 'x' }, 'accept-edits').type).toBe('allow');
    expect(check('Bash', { command: 'mkdir -p src/lib && touch src/lib/index.ts' }, 'accept-edits').type).toBe('allow');
    expect(check('Bash', { command: 'mv src/a.ts src/b.ts' }, 'accept-edits').type).toBe('allow');
    expect(check('Bash', { command: 'npm test' }, 'accept-edits').type).toBe('prompt');
    expect(check('Bash', { command: 'touch -t 2026 a.ts' }, 'accept-edits').type).toBe('prompt');
  });

  it('runs them with plain file names too (found in the app: `mv a.txt b.txt` asked)', () => {
    for (const command of ['mv a.txt b.txt', 'mkdir docs', 'cp a.txt c.txt', 'touch z.txt', "sed -i 's/one/two/g' a.txt", 'sed -i -e s/a/b/ -e s/c/d/ a.txt', 'mkdir -m 755 out', 'mv -- a.txt ./b.txt', 'mkdir docs > log.txt']) {
      expect(`${command}: ${check('Bash', { command }, 'accept-edits').type}`).toBe(`${command}: allow`);
    }
  });

  it('asks when a file command reaches outside the folders or the shell would change its words', () => {
    for (const command of [
      'mv a.txt ../outside.txt',
      // Forward slashes: unquoted backslashes are the shell's escapes
      `mkdir ${join(tmpdir(), 'cc-elsewhere').replaceAll('\\', '/')}`,
      'mv --target-directory=/etc a.txt',
      'mv -t/etc a.txt',
      'cp a.txt $HOME/a.txt',
      'cp a.txt {b,../c}.txt',
      'mkdir docs > ../log.txt',
      'sudo mkdir docs',
      'env X=1 mv a.txt b.txt',
      "sed -i 's/a/b/w ../out.txt' a.txt",
      "sed -i '1e touch x' a.txt",
      'sed -i -f script.sed a.txt',
      'mkdir docs && npm test',
    ]) {
      expect(`${command}: ${check('Bash', { command }, 'accept-edits').type}`).not.toBe(`${command}: allow`);
    }
  });

  it('still asks before deleting files (as Cowork does) and before writes outside the folders', () => {
    const rm = check('Bash', { command: 'rm src/a.ts' }, 'accept-edits');
    expect(rm).toMatchObject({ type: 'prompt', alwaysAsk: 'deletion' });
    expect(check('Write', { file_path: join(tmpdir(), '..', 'elsewhere-cc', 'x.ts'), content: 'x' }, 'accept-edits').type).toBe('prompt');
  });
});

describe('Bypass permissions', () => {
  it('runs everything without asking, writes to protected files too, but deleting files still asks', () => {
    expect(check('Bash', { command: 'npm publish' }, 'allow-all').type).toBe('allow');
    expect(check('Write', { file_path: join(project, '.git', 'config'), content: 'x' }, 'allow-all').type).toBe('allow');
    expect(check('Bash', { command: 'rm -rf build' }, 'allow-all')).toMatchObject({ type: 'prompt', alwaysAsk: 'deletion' });
  });
});

describe('connector tools (Cowork: Always allow, Needs approval, Always ask, Blocked)', () => {
  it('"Always ask" asks in every mode, Bypass permissions included, and offers only a one-time yes', () => {
    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'mcp', source: 'linear', match: 'create_issue', effect: 'ask' }] }));
    permissionsConfigCache.clear();
    for (const mode of ['ask', 'guarded', 'allow-all'] as const) {
      const result = check('mcp__linear__create_issue', { title: 't' }, mode);
      expect({ mode, type: result.type }).toEqual({ mode, type: 'prompt' });
      expect(result.type === 'prompt' && result.allowRule).toBeUndefined();
    }
  });

  it('"Needs approval" (no rule) follows the mode: Manual asks and offers to always allow the tool', () => {
    const result = check('mcp__linear__create_issue', { title: 't' }, 'ask');
    expect(result).toMatchObject({ type: 'prompt', allowRule: { capability: 'mcp', source: 'linear', match: 'create_issue', effect: 'allow' } });
    expect(check('mcp__linear__create_issue', { title: 't' }, 'allow-all').type).toBe('allow');
  });
});
