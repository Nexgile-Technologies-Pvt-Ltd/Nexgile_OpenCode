import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyTurnPermissionCeiling,
  cleanupModeState,
  getTurnPermissionCeiling,
  initializeModeState,
  resolveSessionPermissionMode,
  setPermissionMode,
  setTurnPermissionCeiling,
} from '../mode-manager.ts';
import { PermissionManager } from '../core/permission-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../core/pre-tool-use.ts';
import { needsGuardedModeCheck } from '../core/guarded-mode.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

const SESSION = 'turn-permission-ceiling-test';

describe('turn permission ceiling (smart intent detection)', () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'turn-ceiling-'));
    addTrustedFolder(workspace); // Execute runs commands without asking only in trusted folders (#15)
    initializeModeState(SESSION, 'allow-all');
  });

  afterEach(() => {
    cleanupModeState(SESSION);
    removeTrustedFolder(workspace);
    rmSync(workspace, { recursive: true, force: true });
  });

  const check = (toolName: string, input: Record<string, unknown>) => {
    const permissionManager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: workspace });
    const ctx: PreToolUseInput = {
      toolName,
      input,
      sessionId: SESSION,
      permissionMode: 'allow-all',
      workspaceRootPath: workspace,
      workspaceId: 'ws',
      workingDirectory: workspace,
      activeSourceSlugs: [],
      allSourceSlugs: [],
      hasSourceActivation: false,
      permissionManager,
    };
    return runPreToolUseChecks(ctx);
  };

  it('lowers Execute to Ask for the turn, without changing the session mode', () => {
    expect(resolveSessionPermissionMode(SESSION)).toBe('allow-all');
    setTurnPermissionCeiling(SESSION, 'ask');
    expect(getTurnPermissionCeiling(SESSION)).toBe('ask');
    expect(resolveSessionPermissionMode(SESSION)).toBe('ask');
    expect(applyTurnPermissionCeiling(SESSION, 'allow-all')).toBe('ask');
    expect(applyTurnPermissionCeiling(SESSION, 'guarded')).toBe('ask');
    // Never loosens a stricter mode.
    expect(applyTurnPermissionCeiling(SESSION, 'safe')).toBe('safe');
    setTurnPermissionCeiling(SESSION, null);
    expect(resolveSessionPermissionMode(SESSION)).toBe('allow-all');
  });

  it('turns a file write and a changing command into prompts, and keeps reads running', () => {
    const write = { file_path: join(workspace, 'notes.md'), content: 'hello' };
    expect(check('Write', write).type).toBe('allow');
    expect(check('Bash', { command: 'mkdir -p build' }).type).toBe('allow');

    setTurnPermissionCeiling(SESSION, 'ask');
    expect(check('Write', write).type).toBe('prompt');
    expect(check('Edit', { file_path: join(workspace, 'a.ts'), old_string: 'a', new_string: 'b' }).type).toBe('prompt');
    expect(check('Bash', { command: 'mkdir -p build' }).type).toBe('prompt');
    expect(check('Read', { file_path: join(workspace, 'notes.md') }).type).toBe('allow');
    expect(check('Grep', { pattern: 'x' }).type).toBe('allow');
  });

  it('behaves exactly like Ask mode for the turn', () => {
    const calls: Array<[string, Record<string, unknown>]> = [
      ['Write', { file_path: join(workspace, 'notes.md'), content: 'hello' }],
      ['Bash', { command: 'ls -la' }],
      ['Bash', { command: 'git push --force' }],
      ['Read', { file_path: join(workspace, 'notes.md') }],
    ];
    setTurnPermissionCeiling(SESSION, 'ask');
    const underCeiling = calls.map(([tool, input]) => check(tool, input).type);
    setTurnPermissionCeiling(SESSION, null);
    setPermissionMode(SESSION, 'ask', { changedBy: 'user' });
    expect(calls.map(([tool, input]) => check(tool, input).type)).toEqual(underCeiling);
  });

  it('lapses when the session mode changes (the user picked a mode)', () => {
    setTurnPermissionCeiling(SESSION, 'ask');
    setPermissionMode(SESSION, 'safe', { changedBy: 'user' });
    setPermissionMode(SESSION, 'allow-all', { changedBy: 'user' });
    expect(getTurnPermissionCeiling(SESSION)).toBeNull();
    expect(check('Write', { file_path: join(workspace, 'notes.md'), content: 'x' }).type).toBe('allow');
  });

  it('is dropped with the session state', () => {
    setTurnPermissionCeiling(SESSION, 'ask');
    cleanupModeState(SESSION);
    initializeModeState(SESSION, 'allow-all');
    expect(getTurnPermissionCeiling(SESSION)).toBeNull();
  });

  it('takes the turn out of Guarded mode (prompts come from Ask, not the Guarded screen)', () => {
    setPermissionMode(SESSION, 'guarded', { changedBy: 'user' });
    const allow = { type: 'allow' as const };
    expect(needsGuardedModeCheck(allow, { sessionId: SESSION, toolName: 'Bash' })).toBe(true);
    // The ceiling was set after the user picked Guarded, so it applies.
    setTurnPermissionCeiling(SESSION, 'ask');
    expect(needsGuardedModeCheck(allow, { sessionId: SESSION, toolName: 'Bash' })).toBe(false);
    expect(check('Bash', { command: 'mkdir -p build' }).type).toBe('prompt');
  });

  it("offers no mode switch on a question's prompts: the chat keeps its own mode (found in the app)", () => {
    // A question in Auto asked before `uname -a && echo "$0"` with "Yes, and switch to auto mode"
    const command = { command: 'mkdir -p build' };
    const edit = { file_path: join(workspace, 'notes.md'), content: 'hello' };
    for (const mode of ['guarded', 'allow-all'] as const) {
      setPermissionMode(SESSION, mode, { changedBy: 'user' });
      setTurnPermissionCeiling(SESSION, 'ask');
      const prompt = check('Bash', command);
      expect(prompt.type).toBe('prompt');
      expect(prompt).not.toHaveProperty('offerAutoMode');
      // Nor "allow all edits", which would switch the chat down to Edit automatically
      expect(check('Write', edit)).not.toHaveProperty('offerAcceptEdits');
    }
    // A chat in Manual still gets both
    setTurnPermissionCeiling(SESSION, null);
    setPermissionMode(SESSION, 'ask', { changedBy: 'user' });
    expect(check('Bash', command)).toMatchObject({ type: 'prompt', offerAutoMode: true });
    expect(check('Write', edit)).toMatchObject({ type: 'prompt', offerAcceptEdits: true });
  });

  it('applies to the permission manager checks too', () => {
    const manager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: workspace });
    expect(manager.requiresBashPermission('rm -rf build')).toBe(false);
    setTurnPermissionCeiling(SESSION, 'ask');
    expect(manager.requiresBashPermission('rm -rf build')).toBe(true);
  });
});
