/**
 * The Pi `bash` tool run in the user's default terminal profile (#32, KR-43).
 *
 * The tool keeps its name (`bash`), so permissions, hooks and the UI treat it as
 * before; its description names the profile's shell and the system prompt says
 * which syntax to use (terminal/profiles.ts `shellProfileNote`).
 *
 * - POSIX profiles (bash, zsh, sh, Git Bash) use Pi's own local shell backend
 *   with the profile's executable.
 * - PowerShell, Command Prompt and WSL start the profile's executable with the
 *   arguments from `buildShellInvocation` (the command travels base64-encoded or
 *   in an environment variable, so nothing needs quoting).
 *
 * With the session sandbox on (issue #11), POSIX profiles run inside it with the
 * profile's shell (on macOS and Linux). The sandbox only runs POSIX commands, so
 * other profiles fall back to its bash there and the output says so.
 */

import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { constants as osConstants } from 'node:os';
import {
  createBashToolDefinition,
  createLocalBashOperations,
  type BashOperations,
} from '@earendil-works/pi-coding-agent';
import type { SessionSandbox } from '../../shared/src/sandbox/session-sandbox.ts';
import {
  appendWslEnv,
  buildShellInvocation,
  type TerminalProfile,
} from '../../shared/src/terminal/profiles.ts';

type ExecOptions = Parameters<BashOperations['exec']>[2];

function killProcessTree(pid: number, platform: NodeJS.Platform): void {
  if (platform === 'win32') {
    try {
      const killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/F', '/T', '/PID', String(pid)], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      });
      killer.once('error', () => {});
    } catch {
      // taskkill missing: nothing else to try
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/**
 * Runs each command with `buildShellInvocation(profile, command)`: streams stdout and stderr,
 * stops the whole process tree on timeout or abort, and reports errors the way Pi's own shell
 * backend does (`aborted`, `timeout:<seconds>`), so the bash tool formats them the same.
 */
export function createProfileShellOperations(profile: TerminalProfile, platform: NodeJS.Platform = process.platform): BashOperations {
  return {
    exec: async (command, cwd, { onData, signal, timeout, env }: ExecOptions) => {
      if (signal?.aborted) throw new Error('aborted');
      try {
        await access(cwd);
      } catch {
        throw new Error(`Working directory does not exist: ${cwd}\nCannot execute ${profile.label} commands.`);
      }
      // A stop that came meanwhile is not heard again
      if (signal?.aborted) throw new Error('aborted');
      const invocation = buildShellInvocation(profile, command, platform);
      const baseEnv = env ?? process.env;
      const childEnv: NodeJS.ProcessEnv = { ...baseEnv, ...invocation.env };
      if (invocation.wslEnv.length > 0) childEnv.WSLENV = appendWslEnv(baseEnv.WSLENV, invocation.wslEnv);

      // Expanding a command from %NEXGILE_SHELL_COMMAND% does not recursively
      // expand variables inside that command. Pass the original text to cmd's
      // own parser, with Node's C-runtime argument quoting disabled for cmd.
      const nativeCmd = platform === 'win32' && profile.family === 'cmd';
      const args = nativeCmd ? ['/d', '/s', '/c', `"${command}"`] : invocation.args;
      const child = spawn(invocation.file, args, {
        cwd,
        env: childEnv,
        ...(nativeCmd ? { windowsVerbatimArguments: true } : {}),
        detached: platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const kill = () => {
        if (child.pid) killProcessTree(child.pid, platform);
      };
      if (timeout !== undefined && timeout > 0) {
        timer = setTimeout(() => {
          timedOut = true;
          kill();
        }, timeout * 1000);
      }
      signal?.addEventListener('abort', kill, { once: true });
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);

      try {
        const exitCode = await new Promise<number | null>((resolve, reject) => {
          child.once('error', reject);
          child.once('close', (code) => resolve(code));
        });
        if (signal?.aborted) throw new Error('aborted');
        if (timedOut) throw new Error(`timeout:${timeout}`);
        const signalCode = child.signalCode;
        return { exitCode: exitCode ?? (signalCode ? 128 + (osConstants.signals[signalCode] ?? 0) : 1) };
      } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', kill);
      }
    },
  };
}

/** The bash tool's operations for `profile`, through the session sandbox when it is on. */
export function createProfileBashOperations(
  profile: TerminalProfile,
  sandbox: Pick<SessionSandbox, 'wrapShellCommand'>,
  options: { platform?: NodeJS.Platform; local?: BashOperations; profileOps?: BashOperations } = {},
): BashOperations {
  const platform = options.platform ?? process.platform;
  const local = options.local ?? createLocalBashOperations();
  const direct = options.profileOps ?? (profile.family === 'posix'
    ? createLocalBashOperations({ shellPath: profile.path })
    : createProfileShellOperations(profile, platform));
  // The sandbox runs a POSIX shell inside Linux (bubblewrap, WSL2) or macOS: the profile's own
  // shell where it is a Unix POSIX shell, its default bash otherwise.
  const sandboxShell = profile.family === 'posix' && platform !== 'win32' ? profile.path : undefined;

  return {
    exec: async (command, cwd, execOptions) => {
      const wrapped = sandboxShell
        ? await sandbox.wrapShellCommand(command, cwd, sandboxShell)
        : await sandbox.wrapShellCommand(command, cwd);
      if (!wrapped.sandboxed) return direct.exec(command, cwd, execOptions);
      if (!sandboxShell && profile.family !== 'posix') {
        execOptions.onData(Buffer.from(`[The sandbox runs commands in bash, not ${profile.label}: this command ran in bash.]\n`));
      }
      return local.exec(wrapped.command, cwd, {
        ...execOptions,
        env: { ...(execOptions.env ?? process.env), ...wrapped.env },
      });
    },
  };
}

/** Pi's bash tool, running in `profile` and described as that shell. */
export function createProfileBashToolDefinition(
  cwd: string,
  profile: TerminalProfile,
  sandbox: Pick<SessionSandbox, 'wrapShellCommand'>,
  wrapOperations: (operations: BashOperations) => BashOperations = operations => operations,
): ReturnType<typeof createBashToolDefinition> {
  const definition = createBashToolDefinition(cwd, { operations: wrapOperations(createProfileBashOperations(profile, sandbox)) });
  return {
    ...definition,
    description: definition.description.replace(/\bbash command\b/, `${profile.label} command (the user's default terminal profile)`),
    promptSnippet: `Execute ${profile.label} commands (the user's default terminal profile)`,
  };
}
