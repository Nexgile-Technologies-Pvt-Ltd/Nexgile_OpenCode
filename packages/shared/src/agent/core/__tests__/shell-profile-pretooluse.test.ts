import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeRtk, FAKE_RTK_SETUP_MS } from './fake-rtk.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { PermissionManager } from '../permission-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../../config/trusted-folders.ts';
import type { TerminalProfile } from '../../../terminal/profiles.ts';

const SESSION = 'shell-profile-pretooluse-test';
const zsh: TerminalProfile = { id: 'zsh', label: 'zsh', path: '/bin/zsh', family: 'posix', terminalArgs: [] };
const powershell: TerminalProfile = { id: 'powershell', label: 'Windows PowerShell', path: 'C:\\ps.exe', family: 'powershell', terminalArgs: [] };

describe('default terminal profile in the PreToolUse pipeline (#32)', () => {
  const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'shell-profile-'));
    // The read-only list as the app ships it
    process.env.NEXGILE_CONFIG_DIR = join(workspace, 'config');
    cpSync(join(import.meta.dir, '../../../../../agent-resources/resources/permissions/default.json'), join(workspace, 'config', 'permissions', 'default.json'));
    permissionsConfigCache.clear();
    addTrustedFolder(workspace);
    initializeModeState(SESSION, 'allow-all');
  });

  afterEach(() => {
    cleanupModeState(SESSION);
    removeTrustedFolder(workspace);
    if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
    else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
    permissionsConfigCache.clear();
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

  it('Plan reads the command as the shell that will run it', () => {
    initializeModeState(SESSION, 'safe');
    const cmd: TerminalProfile = { id: 'cmd', label: 'Command Prompt', path: 'C:\\cmd.exe', family: 'cmd', terminalArgs: [] };
    const plan = (command: string, profile?: TerminalProfile) => check(command, {
      permissionMode: 'safe', canAsk: () => false, ...(profile && { shellProfile: { profile, wrapBash: true, platform: 'win32' } }),
    }).type;
    // One text for bash; for PowerShell and the Command Prompt the text ends before `; rm x`, or at the `&`
    for (const command of ['echo "a\\"; rm x; \\"b"', "echo 'a & del x'"]) {
      expect(plan(command)).toBe('allow');
      expect(plan(command, zsh)).toBe('modify');
      expect(plan(command, cmd)).toBe('block');
    }
    expect(plan('echo "a\\"; rm x; \\"b"', powershell)).toBe('block');
    // What each shell reads alike runs in each of them
    for (const profile of [zsh, powershell, cmd]) expect(plan('git log --oneline -5', profile)).toBe('modify');
    for (const profile of [zsh, powershell, cmd]) expect(plan('git push origin main', profile)).toBe('block');
  });
});
