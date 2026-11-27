import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeRtk, FAKE_RTK_SETUP_MS } from './fake-rtk.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { PermissionManager } from '../permission-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../../config/trusted-folders.ts';
import type { TerminalProfile } from '../../../terminal/profiles.ts';

const SESSION = 'shell-profile-pretooluse-test';
const zsh: TerminalProfile = { id: 'zsh', label: 'zsh', path: '/bin/zsh', family: 'posix', terminalArgs: [] };
const powershell: TerminalProfile = { id: 'powershell', label: 'Windows PowerShell', path: 'C:\\ps.exe', family: 'powershell', terminalArgs: [] };

describe('default terminal profile in the PreToolUse pipeline (#32)', () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'shell-profile-'));
    addTrustedFolder(workspace);
    initializeModeState(SESSION, 'allow-all');
  });

  afterEach(() => {
    cleanupModeState(SESSION);
    removeTrustedFolder(workspace);
    rmSync(workspace, { recursive: true, force: true });
  });

  const check = (command: string, extra: Partial<PreToolUseInput>) => runPreToolUseChecks({
    toolName: 'Bash',
    input: { command },
    sessionId: SESSION,
    permissionMode: 'allow-all',
    workspaceRootPath: workspace,
    workspaceId: 'ws',
    workingDirectory: workspace,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: workspace }),
    ...extra,
  });

  it('Claude: wraps the Bash command so the profile\'s shell runs it', () => {
    const result = check('git status', { shellProfile: { profile: zsh, wrapBash: true, platform: 'linux' } });
    expect(result).toEqual({ type: 'modify', input: { command: `/bin/zsh -c 'git status'` } });
  });

  it('Pi: leaves the command to the profile-aware bash tool', () => {
    expect(check('git status', { shellProfile: { profile: zsh, wrapBash: false } }).type).toBe('allow');
  });

  it('rtk rewrites only for POSIX profiles', () => {
    // A stand-in rtk: `rtk rewrite <command>` prints `rtk <command>`.
    const rtkPath = createFakeRtk(workspace);
    // A stand-in can take longer than rtk's 200 ms budget under test load (a Windows .exe often does)
    const rtkContext = { enabled: true, path: rtkPath, exclude: [], timeoutMs: 5_000 };
    const posix = check('git status', { rtkContext, shellProfile: { profile: zsh, wrapBash: true, platform: 'linux' } });
    expect(posix.type).toBe('modify');
    expect((posix as unknown as { input: { command: string } }).input.command).toBe(`/bin/zsh -c 'rtk git status'`);
    const ps = check('git status', { rtkContext, shellProfile: { profile: powershell, wrapBash: true, platform: 'win32' } });
    expect(ps.type).toBe('modify');
    const command = (ps as unknown as { input: { command: string } }).input.command;
    expect(command).not.toContain('rtk');
    expect(command).toContain(`MSYS2_ARG_CONV_EXCL='*'`);
    expect(command).toContain('-EncodedCommand');
  }, FAKE_RTK_SETUP_MS);

  it('is judged on the agent\'s own command: a blocked command stays blocked, an asked one shows that command', () => {
    initializeModeState(SESSION, 'safe');
    const profile = { profile: zsh, wrapBash: true, platform: 'linux' as const };
    // Plan where nobody can answer refuses it
    expect(check('rm -rf build', { permissionMode: 'safe', canAsk: () => false, shellProfile: profile }).type).toBe('block');
    // Plan where someone can asks, about the command the agent wrote (not the profile's wrapper)
    expect(check('rm -rf build', { permissionMode: 'safe', shellProfile: profile })).toMatchObject({ type: 'prompt', command: 'rm -rf build' });
  });
});
