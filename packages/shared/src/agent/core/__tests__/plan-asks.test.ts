/**
 * Plan asks instead of refusing, as Claude Code's plan mode does (code.claude.com/docs/en/permission-modes:
 * "commands outside the built-in read-only set prompt for approval"; "edits stay blocked until you approve
 * the plan"; "Plan mode keeps its blocks wherever Claude Code runs without an interactive terminal").
 * Found in the app: "do the tests pass?" in Plan ended at "`npm test` is not in the read-only allowlist".
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { ensureDefaultPermissions, permissionsConfigCache } from '../../permissions-config.ts';
import { setBundledAssetsRoot } from '../../../utils/paths.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

const SESSION = 'plan-asks-test';
let workspace: string;
let plans: string;
let remembered: Set<string>;

// Safe mode's read-only commands (git log, …) come from the app's default rules
// (permissions/default.json in packages/agent-resources), which the app installs at start:
// do the same here, so the file passes when it runs alone. The process-wide cache may hold the
// rules an earlier test file read before they were installed (none at all): drop it (DSK-13)
beforeAll(() => {
  setBundledAssetsRoot(AGENT_RESOURCES_ROOT);
  ensureDefaultPermissions();
  permissionsConfigCache.clear();
});

afterAll(() => {
  setBundledAssetsRoot('');
  permissionsConfigCache.clear();
});

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), 'plan-asks-'));
  plans = join(workspace, 'plans');
  mkdirSync(plans);
  remembered = new Set();
  initializeModeState(SESSION, 'safe');
});

afterEach(() => {
  cleanupModeState(SESSION);
  rmSync(workspace, { recursive: true, force: true });
});

function check(toolName: string, input: Record<string, unknown>, extra: Partial<PreToolUseInput> = {}) {
  return runPreToolUseChecks({
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: 'safe',
    workspaceRootPath: workspace,
    workspaceId: 'ws',
    workingDirectory: workspace,
    plansFolderPath: plans,
    activeSourceSlugs: ['linear'],
    allSourceSlugs: ['linear'],
    hasSourceActivation: false,
    permissionManager: {
      isCommandWhitelisted: (key: string) => remembered.has(key),
      getBaseCommand: (c: string) => c.split(' ')[0] ?? c,
      isDomainWhitelisted: () => false,
    },
    ...extra,
  });
}

describe('Plan asks instead of refusing (as Claude Code)', () => {
  it('asks before a command off the read-only list, offering no mode switch', () => {
    const result = check('Bash', { command: 'npm test' });
    expect(result).toMatchObject({ type: 'prompt', promptType: 'bash', description: 'Execute: npm test', command: 'npm test' });
    // A chat leaves Plan by approving its plan, not from a command's card
    expect(result).not.toHaveProperty('offerAutoMode');
    expect(result).not.toHaveProperty('offerAcceptEdits');
    // "Always allow" for the session is offered, and once given the command runs
    expect(result).toHaveProperty('remember');
    if (result.type === 'prompt' && result.remember?.kind === 'command') remembered.add(result.remember.key);
    expect(check('Bash', { command: 'npm test' }).type).toBe('allow');
    // The same card in Manual does offer the switch (so the check above means something)
    remembered.clear();
    initializeModeState(SESSION, 'ask');
    expect(check('Bash', { command: 'npm test' }, { permissionMode: 'ask' })).toMatchObject({ type: 'prompt', offerAutoMode: true });
  });

  it('asks before a connector change and before a tool Manual has no prompt for', () => {
    expect(check('mcp__linear__create_issue', { title: 'x' })).toMatchObject({ type: 'prompt', promptType: 'mcp_mutation' });
    // An Agent with isolation sets up another copy of the repository: Plan asks (it used to refuse)
    expect(check('Agent', { prompt: 'x', isolation: 'worktree' })).toMatchObject({ type: 'prompt', remember: { kind: 'command', key: 'Agent' } });
    remembered.add('Agent');
    expect(check('Agent', { prompt: 'x', isolation: 'worktree' }).type).toBe('allow');
  });

  it('runs what it ran before without asking: reads, read-only commands, web searches, the plan file', () => {
    expect(check('Bash', { command: 'git log --oneline -5' }).type).toBe('allow');
    expect(check('Read', { file_path: join(workspace, 'a.ts') }).type).toBe('allow');
    expect(check('WebSearch', { query: 'node lts' }).type).toBe('allow');
    expect(check('Write', { file_path: join(plans, 'plan.md'), content: '# Plan' }).type).toBe('allow');
  });

  it('keeps source edits refused until the plan is approved', () => {
    expect(check('Write', { file_path: join(workspace, 'a.ts'), content: 'x' }).type).toBe('block');
    expect(check('Edit', { file_path: join(workspace, 'a.ts'), old_string: 'a', new_string: 'b' }).type).toBe('block');
  });

  it('keeps every refusal where nobody can answer (automations, task runs)', () => {
    const unwatched = { canAsk: () => false };
    const command = check('Bash', { command: 'npm test' }, unwatched);
    expect(command.type).toBe('block');
    if (command.type === 'block') expect(command.reason).toContain('npm test');
    expect(check('mcp__linear__create_issue', { title: 'x' }, unwatched).type).toBe('block');
    expect(check('Agent', { prompt: 'x', isolation: 'worktree' }, unwatched).type).toBe('block');
    // What runs without asking still runs
    expect(check('Bash', { command: 'git log --oneline -5' }, unwatched).type).toBe('allow');
  });
});
