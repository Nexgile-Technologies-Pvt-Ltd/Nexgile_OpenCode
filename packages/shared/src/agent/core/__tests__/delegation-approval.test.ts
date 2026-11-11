import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import type { PermissionMode } from '../../mode-types.ts';
import { DELEGATION_REMEMBER_KEY, delegationApprovalPrompt, MODE_SWITCH_REMEMBER_KEY } from '../delegation-approval.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

// MSH-07: the person approves switch_mode and new_task / new_parallel_tasks per permission level.
const SESSION = 'delegation-approval-test';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'delegation-approval-'));
  workspaceRootPath = join(configDir, 'workspaces', 'ws');
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  mkdirSync(workspaceRootPath, { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [] }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  rmSync(configDir, { recursive: true, force: true });
});

function check(toolName: string, input: Record<string, unknown>, mode: PermissionMode, whitelisted: string[] = []) {
  initializeModeState(SESSION, mode);
  const ctx: PreToolUseInput = {
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: mode,
    workspaceRootPath,
    workspaceId: 'ws',
    workingDirectory: workspaceRootPath,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: (key: string) => whitelisted.includes(key), getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
  };
  return runPreToolUseChecks(ctx);
}

describe('mode switch and delegation approval (MSH-07)', () => {
  it('asks before switch_mode in Explore and Ask, naming the mode and the reason', () => {
    for (const mode of ['safe', 'ask'] as const) {
      const result = check('mcp__session__switch_mode', { mode_slug: 'code', reason: 'The user asked to edit app.ts' }, mode);
      expect(result.type).toBe('prompt');
      if (result.type !== 'prompt') continue;
      expect(result.description).toBe('Switch to Code mode: The user asked to edit app.ts');
      expect(result.remember).toEqual({ kind: 'command', key: MODE_SWITCH_REMEMBER_KEY });
    }
  });

  it('switches at once in Guarded and Execute', () => {
    for (const mode of ['guarded', 'allow-all'] as const) {
      expect(check('mcp__session__switch_mode', { mode_slug: 'code' }, mode).type).toBe('allow');
    }
  });

  it('asks before a delegation in Ask, once per call until Always Allow', () => {
    const one = check('mcp__session__new_task', { mode: 'tester', message: 'Test the login form\nmore' }, 'ask');
    expect(one.type === 'prompt' && one.description).toBe('Start a sub-task in Tester mode: Test the login form');
    const batch = check('mcp__session__new_parallel_tasks', { tasks: [{ mode: 'tester', message: 'a' }, { mode: 'reviewer', message: 'b' }] }, 'ask');
    expect(batch.type === 'prompt' && batch.description).toBe('Start 2 sub-tasks at once: Tester, Reviewer');
    expect(check('mcp__session__new_task', { mode: 'code', message: 'x' }, 'ask', [DELEGATION_REMEMBER_KEY]).type).toBe('allow');
    expect(check('mcp__session__new_task', { mode: 'code', message: 'x' }, 'allow-all').type).toBe('allow');
  });

  it('leaves other tools alone and attempt_completion never asks', () => {
    expect(delegationApprovalPrompt('mcp__session__attempt_completion', { result: 'x' }, 'ask', () => false)).toBeNull();
    expect(delegationApprovalPrompt('Bash', { command: 'ls' }, 'ask', () => false)).toBeNull();
    expect(check('mcp__session__attempt_completion', { result: 'done' }, 'safe').type).toBe('allow');
  });

  it('names a custom mode by its slug', () => {
    expect(delegationApprovalPrompt('switch_mode', { mode_slug: 'my-docs' }, 'ask', () => false)?.description).toBe('Switch to my-docs mode');
  });
});
