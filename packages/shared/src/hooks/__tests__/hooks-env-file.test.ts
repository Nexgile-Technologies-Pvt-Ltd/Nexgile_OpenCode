/**
 * Variables hooks keep for the agent's commands (Claude Code's CLAUDE_ENV_FILE,
 * reference docs/HOOKS.md "Variables for the agent's commands"): a TaskStart,
 * CwdChanged or FileChanged command hook gets NEXGILE_ENV_FILE and
 * CLAUDE_ENV_FILE, and what it writes there reaches the agent's later commands.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookCommandResult, HookCommandSpec } from '../engine.ts';
import {
  applyHookCommandEnv,
  forgetHookCommandEnvForTests,
  hookCommandEnv,
  hookEnvDir,
  hookEnvShellPrefix,
  plainAssignments,
  withHookEnv,
} from '../env-file.ts';
import { parseHooksJsonHook, type LoadedHooksJsonHook } from '../hooks-file.ts';
import { HookSession } from '../session.ts';
import { cleanupModeState, initializeModeState } from '../../agent/mode-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../../agent/core/pre-tool-use.ts';

const posix = process.platform !== 'win32';
let root: string;
let dir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hooks-env-file-'));
  dir = hookEnvDir(join(root, 'session'));
  forgetHookCommandEnvForTests();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function hook(id: string, event: string, script: string): LoadedHooksJsonHook {
  const parsed = parseHooksJsonHook({ id, event, command: 'bash', args: ['-c', script] }, 'global');
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return { scope: 'global', filePath: join(root, 'hooks.json'), hook: parsed.hook, origin: { format: 'nexgile' } };
}

function session(hooks: LoadedHooksJsonHook[], extra: Partial<ConstructorParameters<typeof HookSession>[0]> = {}) {
  return new HookSession({
    sessionId: 'env-file-session',
    projectRoot: root,
    loadSnapshot: () => ({ hooks, issues: [], takenAt: Date.now() }),
    isProjectTrusted: () => true,
    isHookApproved: () => true,
    onRun: () => {},
    envFileDir: dir,
    ...extra,
  });
}

const read = (kind: string) => readFileSync(join(dir, `${kind}.sh`), 'utf8');

describe.if(posix)('CLAUDE_ENV_FILE / NEXGILE_ENV_FILE for hooks', () => {
  it('a TaskStart hook writes variables that the next commands get, and each start empties the file first', async () => {
    const s = session([
      hook('claude', 'TaskStart', 'echo "export FROM_CLAUDE=yes" >> "$CLAUDE_ENV_FILE"'),
      hook('nexgile', 'TaskStart', 'echo "DEPS_DIR=$NEXGILE_WORKSPACE_ROOT/vendor" >> "$NEXGILE_ENV_FILE"'),
    ]);
    await s.emit('TaskStart', { fields: { start: { reason: 'new' } } });
    expect(read('session')).toBe(`export FROM_CLAUDE=yes\nDEPS_DIR=${root}/vendor\n`);

    const env = await hookCommandEnv(dir, root, { baseEnv: { PATH: process.env.PATH } });
    expect(env?.set).toEqual({ FROM_CLAUDE: 'yes', DEPS_DIR: `${root}/vendor` });

    // Resumed: written afresh, not once more on top
    await s.emit('TaskStart', { fields: { start: { reason: 'resume' } } });
    expect(read('session').split('\n').filter(Boolean)).toHaveLength(2);
  });

  it('CwdChanged empties the directory file before its hooks run; FileChanged adds to it; the session file is kept', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'session.sh'), 'export KEPT=1\n');
    writeFileSync(join(dir, 'cwd.sh'), 'export STALE=1\n');
    const s = session([
      hook('cwd', 'CwdChanged', 'echo "export SERVICE=api" >> "$CLAUDE_ENV_FILE"'),
      hook('file', 'FileChanged', 'echo "export LAST_EVENT=file" >> "$CLAUDE_ENV_FILE"'),
    ]);
    await s.emit('CwdChanged', { fields: { cwdChange: { oldCwd: root, newCwd: join(root, 'api') } } });
    expect(read('cwd')).toBe('export SERVICE=api\n');
    await s.emit('FileChanged', { filePath: join(root, '.envrc'), fields: { file: { path: '.envrc', change: 'change' } } });
    expect(read('cwd')).toBe('export SERVICE=api\nexport LAST_EVENT=file\n');
    expect(read('session')).toBe('export KEPT=1\n');

    const env = await hookCommandEnv(dir, root, { baseEnv: { PATH: process.env.PATH } });
    expect(env?.set).toEqual({ KEPT: '1', SERVICE: 'api', LAST_EVENT: 'file' });
  });

  it('a CwdChanged with no hooks still empties the directory file (what was kept stops reaching commands)', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'cwd.sh'), 'export STALE=1\n');
    await session([]).emit('CwdChanged', { fields: { cwdChange: { oldCwd: root, newCwd: '/tmp' } } });
    expect(read('cwd')).toBe('');
  });

  it('only TaskStart, Setup, CwdChanged and FileChanged hooks get a file', async () => {
    const envs: Array<Record<string, string> | undefined> = [];
    const s = session([hook('pre', 'PreToolUse', 'true'), hook('start', 'TaskStart', 'true')], {
      runCommand: async (spec: HookCommandSpec): Promise<HookCommandResult> => {
        envs.push(spec.env);
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 };
      },
    });
    await s.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    await s.emit('TaskStart', { fields: { start: { reason: 'new' } } });
    expect(envs[0]?.CLAUDE_ENV_FILE).toBeUndefined();
    expect(envs[0]?.NEXGILE_ENV_FILE).toBeUndefined();
    expect(envs[1]?.CLAUDE_ENV_FILE).toBe(join(dir, 'session.sh'));
    expect(envs[1]?.NEXGILE_ENV_FILE).toBe(join(dir, 'session.sh'));
  });

  it('without a session folder, hooks get no file and nothing is written', async () => {
    const envs: Array<Record<string, string> | undefined> = [];
    const s = session([hook('start', 'TaskStart', 'true')], {
      envFileDir: undefined,
      runCommand: async (spec: HookCommandSpec): Promise<HookCommandResult> => {
        envs.push(spec.env);
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 };
      },
    });
    await s.emit('TaskStart', {});
    expect(envs[0]?.CLAUDE_ENV_FILE).toBeUndefined();
    expect(existsSync(dir)).toBe(false);
  });

  it('a Claude Bash command runs the files first (Claude Code sources them), quoting paths', () => {
    mkdirSync(dir, { recursive: true });
    expect(hookEnvShellPrefix(dir)).toBeNull();
    expect(withHookEnv('echo hi', dir)).toBe('echo hi');
    writeFileSync(join(dir, 'session.sh'), 'export GREETING="hello there"\nPLAIN=1\n');
    writeFileSync(join(dir, 'cwd.sh'), 'export GREETING="$GREETING again"\n');
    const command = withHookEnv('printf "%s|%s" "$GREETING" "$PLAIN"', dir);
    expect(command.startsWith('{ set -a;')).toBe(true);
    const out = execFileSync('bash', ['-c', command], { cwd: root, encoding: 'utf8' });
    expect(out).toBe('hello there again|1');
    // A command a shell profile wraps (pwsh -c …) inherits them: they are exported
    const child = execFileSync('bash', ['-c', withHookEnv('bash -c \'printf %s "$PLAIN"\'', dir)], { encoding: 'utf8' });
    expect(child).toBe('1');
  });

  it('a Pi command gets set and unset variables, worked out once per change of the files', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'session.sh'), 'export A=1\nunset GONE\n');
    const base = { PATH: process.env.PATH, GONE: 'x', KEEP: 'k' };
    const first = await hookCommandEnv(dir, root, { baseEnv: base });
    expect(first).toEqual({ set: { A: '1' }, unset: ['GONE'] });
    expect(applyHookCommandEnv(base, first)).toEqual({ PATH: process.env.PATH, KEEP: 'k', A: '1' });
    expect(await hookCommandEnv(dir, root, { baseEnv: base })).toBe(first!);
    writeFileSync(join(dir, 'session.sh'), 'export A=22\n');
    expect((await hookCommandEnv(dir, root, { baseEnv: base }))?.set).toEqual({ A: '22' });
    writeFileSync(join(dir, 'session.sh'), '');
    expect(await hookCommandEnv(dir, root, { baseEnv: base })).toBeUndefined();
  });
});

describe('CLAUDE_ENV_FILE on Windows: plain assignments only, as Claude Code reads them for PowerShell', () => {
  it('reads export, declare -x and bare assignments with quoted values', () => {
    expect(plainAssignments(`# comment\nexport A=1\ndeclare -x B='two words'\nC="say \\"hi\\""\n\nD=/usr/local/bin:x`)).toEqual({
      A: '1', B: 'two words', C: 'say "hi"', D: '/usr/local/bin:x',
    });
  });

  it('gives nothing when a line needs a shell', () => {
    expect(plainAssignments('export A=$HOME/x')).toBeUndefined();
    expect(plainAssignments('source other.sh')).toBeUndefined();
    expect(plainAssignments('A="$(date)"')).toBeUndefined();
  });

  it('applies the files without running them', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'session.sh'), 'export A=1\r\n');
    writeFileSync(join(dir, 'cwd.sh'), 'export B=2\n');
    expect(await hookCommandEnv(dir, root, { platform: 'win32' })).toEqual({ set: { A: '1', B: '2' }, unset: [] });
    forgetHookCommandEnvForTests();
    writeFileSync(join(dir, 'cwd.sh'), 'export B=$(whoami)\n');
    expect(await hookCommandEnv(dir, root, { platform: 'win32' })).toBeUndefined();
  });

  it('a Git Bash command sources the files by forward-slash paths', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'session.sh'), 'export A=1\n');
    const prefix = hookEnvShellPrefix(dir, 'win32')!;
    expect(prefix).not.toContain('\\');
  });
});

describe('PreToolUse: Claude Bash and Monitor calls run the hook files first', () => {
  const SESSION = 'hooks-env-file-pretool';

  function input(toolName: string, command: string, hookEnv: string | undefined): PreToolUseInput {
    initializeModeState(SESSION, 'allow-all');
    return {
      toolName,
      input: { command },
      sessionId: SESSION,
      permissionMode: 'allow-all',
      workspaceRootPath: root,
      workspaceId: 'ws',
      workingDirectory: root,
      activeSourceSlugs: [],
      allSourceSlugs: [],
      hasSourceActivation: false,
      permissionManager: { isCommandWhitelisted: () => true, getBaseCommand: (c: string) => c.split(' ')[0] ?? c, isDomainWhitelisted: () => true },
      ...(hookEnv ? { hookEnvDir: hookEnv } : {}),
    };
  }

  afterEach(() => cleanupModeState(SESSION));

  it('rewrites the command when a file holds something, and leaves it alone otherwise', () => {
    mkdirSync(dir, { recursive: true });
    expect(runPreToolUseChecks(input('Bash', 'echo hi', dir)).type).toBe('allow');
    writeFileSync(join(dir, 'session.sh'), 'export A=1\n');
    for (const tool of ['Bash', 'Monitor']) {
      const result = runPreToolUseChecks(input(tool, 'echo hi', dir));
      expect(result.type).toBe('modify');
      if (result.type === 'modify') expect(result.input.command).toBe(withHookEnv('echo hi', dir));
    }
    expect(runPreToolUseChecks(input('Bash', 'echo hi', undefined)).type).toBe('allow');
  });
});
