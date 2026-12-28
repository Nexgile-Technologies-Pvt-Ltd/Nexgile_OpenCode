/**
 * `allowBypassPermissions: false`: nothing runs with Bypass permissions, whoever asked for it and
 * whenever the policy arrived. The mode manager is where every tool check reads the level.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { setManagedSettingsProvider } from '../runtime.ts';
import { parseManagedSettings } from '../parse.ts';
import { isPermissionModeAllowed, permissionModeNotAllowedMessage, permittedPermissionMode } from '../match.ts';
import type { ManagedSettings } from '../types.ts';
import {
  cleanupModeState,
  cyclePermissionMode,
  formatSessionState,
  getPermissionMode,
  getPermissionModeDiagnostics,
  initializeModeState,
  PERMISSION_MODE_ORDER,
  setPermissionMode,
  subscribeModeChanges,
} from '../../agent/mode-manager.ts';

const ID = 'permission-policy-session';
const FORBIDDEN: ManagedSettings = { allowBypassPermissions: false };
let managed: ManagedSettings = {};

beforeEach(() => {
  managed = {};
  setManagedSettingsProvider(() => managed);
});

afterEach(() => {
  setManagedSettingsProvider(() => ({}));
  cleanupModeState(ID);
});

describe('the policy value', () => {
  it('is a switch: a boolean, a REG_DWORD or the same as text', () => {
    const read = (value: unknown) => parseManagedSettings({ AllowBypassPermissions: value }, 't').settings.allowBypassPermissions;
    for (const off of [false, 0, '0', 'false', 'off']) expect(read(off)).toBe(false);
    for (const on of [true, 1, '1', 'True', 'on']) expect(read(on)).toBe(true);
  });

  it('names what is neither, and forbids nothing by it', () => {
    const { settings, problems } = parseManagedSettings({ allowBypassPermissions: 'never' }, 't');
    expect(settings).toEqual({});
    expect(problems).toEqual([{ location: 't', key: 'allowBypassPermissions', message: '"never" is neither true nor false.' }]);
  });

  it('takes only Bypass permissions away, and leaves Auto in its place', () => {
    expect(PERMISSION_MODE_ORDER.filter(mode => !isPermissionModeAllowed(FORBIDDEN, mode))).toEqual(['allow-all']);
    expect(PERMISSION_MODE_ORDER.map(mode => permittedPermissionMode(FORBIDDEN, mode))).toEqual(['safe', 'ask', 'accept-edits', 'guarded', 'guarded']);
    expect(permissionModeNotAllowedMessage(FORBIDDEN, 'allow-all')).toContain('Your organisation does not allow Bypass permissions');
    expect(permissionModeNotAllowedMessage(FORBIDDEN, 'guarded')).toBeNull();
    for (const settings of [{}, { allowBypassPermissions: true }]) {
      expect(permittedPermissionMode(settings, 'allow-all')).toBe('allow-all');
      expect(permissionModeNotAllowedMessage(settings, 'allow-all')).toBeNull();
    }
  });
});

describe('a session under the policy', () => {
  it('starts and is set to Auto where Bypass permissions was asked for', () => {
    managed = FORBIDDEN;
    initializeModeState(ID, 'allow-all');
    expect(getPermissionMode(ID)).toBe('guarded');
    setPermissionMode(ID, 'ask', { changedBy: 'user' });
    expect(setPermissionMode(ID, 'allow-all', { changedBy: 'user' })).toBe(true);
    expect(getPermissionModeDiagnostics(ID)).toMatchObject({ permissionMode: 'guarded', previousPermissionMode: 'ask', lastChangedBy: 'user' });
    // Asked again, nothing changes
    expect(setPermissionMode(ID, 'allow-all')).toBe(false);
  });

  it('never cycles to it, also with it in the cycle of the workspace', () => {
    managed = FORBIDDEN;
    initializeModeState(ID, 'safe');
    const seen = Array.from({ length: 6 }, () => cyclePermissionMode(ID, ['safe', 'ask', 'allow-all']));
    expect(seen).toEqual(['ask', 'safe', 'ask', 'safe', 'ask', 'safe']);
    expect(getPermissionMode(ID)).toBe('safe');
  });

  it('follows a policy that arrives while it runs with Bypass permissions, at the very next check', () => {
    initializeModeState(ID, 'allow-all');
    expect(getPermissionMode(ID)).toBe('allow-all');
    let told = 0;
    const stop = subscribeModeChanges(ID, () => { told++; });
    managed = FORBIDDEN;
    expect(getPermissionMode(ID)).toBe('guarded');
    expect(getPermissionModeDiagnostics(ID)).toMatchObject({ previousPermissionMode: 'allow-all', lastChangedBy: 'system', userModeSignalPending: false });
    expect(told).toBe(1);
    // The agent reads the level it has now in the turn's state
    expect(formatSessionState(ID, { plansFolderPath: '/tmp/plans' })).toContain('permissionMode: guarded');
    // The policy goes away again: the session stays where it is until someone chooses
    managed = {};
    expect(getPermissionMode(ID)).toBe('guarded');
    expect(setPermissionMode(ID, 'allow-all', { changedBy: 'user' })).toBe(true);
    expect(getPermissionMode(ID)).toBe('allow-all');
    stop();
  });

  it('is left alone by the policy at every other level', () => {
    managed = FORBIDDEN;
    for (const mode of ['safe', 'ask', 'accept-edits', 'guarded'] as const) {
      setPermissionMode(ID, mode);
      expect(getPermissionMode(ID)).toBe(mode);
    }
  });
});
