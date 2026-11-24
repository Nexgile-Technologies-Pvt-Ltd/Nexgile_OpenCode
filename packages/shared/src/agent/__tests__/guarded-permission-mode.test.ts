import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  DEFAULT_NEW_SESSION_PERMISSION_MODE,
  DEFAULT_PERMISSION_MODES,
  PERMISSION_MODE_ORDER,
  availablePermissionModes,
  clampPermissionMode,
  isAutonomousPermissionMode,
  isPermissionMode,
  parsePermissionMode,
  toCanonicalPermissionMode,
} from '../mode-types.ts';
import { cleanupModeState, cyclePermissionMode, getPermissionMode, initializeModeState, shouldAllowToolInMode } from '../mode-manager.ts';
import { PermissionManager } from '../core/permission-manager.ts';

const SESSION = 'guarded-permission-mode-test';

describe('Guarded permission mode', () => {
  it('sits between Edit automatically and Bypass permissions in strictness, and clamps children of an Auto session', () => {
    expect(PERMISSION_MODE_ORDER).toEqual(['safe', 'ask', 'accept-edits', 'guarded', 'allow-all']);
    expect(clampPermissionMode('allow-all', 'guarded')).toBe('guarded');
    expect(clampPermissionMode(undefined, 'guarded')).toBe('guarded');
    expect(clampPermissionMode('ask', 'guarded')).toBe('ask');
    expect(clampPermissionMode('guarded', 'ask')).toBe('ask');
    expect(clampPermissionMode('guarded', 'allow-all')).toBe('guarded');
  });

  it('parses, names and validates the mode', () => {
    expect(parsePermissionMode('guarded')).toBe('guarded');
    expect(parsePermissionMode(' Guarded ')).toBe('guarded');
    expect(toCanonicalPermissionMode('guarded')).toBe('guarded');
    expect(isPermissionMode('guarded')).toBe(true);
    expect(isPermissionMode('auto')).toBe(false);
    expect(isPermissionMode(undefined)).toBe(false);
  });

  it("is Claude Code's Auto: always offered, in the default SHIFT+TAB cycle, and the default for new sessions", () => {
    expect(DEFAULT_PERMISSION_MODES).toEqual(['ask', 'accept-edits', 'safe', 'guarded']);
    expect(availablePermissionModes()).toEqual(['ask', 'accept-edits', 'safe', 'guarded', 'allow-all']);
    expect(DEFAULT_NEW_SESSION_PERMISSION_MODE).toBe('guarded');
  });

  it('runs tool calls like Execute: no Ask-mode prompts, no Explore blocks', () => {
    expect(isAutonomousPermissionMode('guarded')).toBe(true);
    expect(isAutonomousPermissionMode('allow-all')).toBe(true);
    expect(isAutonomousPermissionMode('ask')).toBe(false);
    expect(shouldAllowToolInMode('Write', { file_path: '/tmp/x', content: 'y' }, 'guarded')).toEqual({ allowed: true });
    expect(shouldAllowToolInMode('Bash', { command: 'rm -rf build' }, 'guarded')).toEqual({ allowed: true });
  });

  describe('with session state', () => {
    beforeEach(() => cleanupModeState(SESSION));
    afterEach(() => {
      cleanupModeState(SESSION);
    });

    it('never requires Ask-mode bash permission: its prompts come from its screen, with or without the AI model', () => {
      initializeModeState(SESSION, 'guarded');
      const manager = new PermissionManager({ workspaceId: 'test-workspace', sessionId: SESSION, workingDirectory: '/tmp/ws', plansFolderPath: '/tmp/ws/plans' });
      expect(manager.checkBashCommand('rm -rf build')).toBeNull();
      expect(manager.requiresBashPermission('rm -rf build')).toBe(false);
    });

    it("is part of the default SHIFT+TAB cycle (Claude Code's order), and of a custom one when listed", () => {
      initializeModeState(SESSION, 'ask');
      expect(cyclePermissionMode(SESSION)).toBe('accept-edits');
      expect(cyclePermissionMode(SESSION)).toBe('safe');
      expect(cyclePermissionMode(SESSION)).toBe('guarded');
      expect(cyclePermissionMode(SESSION)).toBe('ask');
      initializeModeState(SESSION, 'ask');
      expect(cyclePermissionMode(SESSION, ['ask', 'guarded'])).toBe('guarded');
      expect(getPermissionMode(SESSION)).toBe('guarded');
      expect(cyclePermissionMode(SESSION, ['ask', 'guarded'])).toBe('ask');
    });
  });
});
