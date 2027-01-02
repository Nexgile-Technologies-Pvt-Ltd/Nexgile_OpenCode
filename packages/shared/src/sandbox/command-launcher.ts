/**
 * One hook for every command the engine starts on its own (RUN-16 step 2).
 *
 * The cloud runner sets a launcher at start (`apps/cloud-runner/src/sandbox-launcher.ts`): it wraps each command
 * in bubblewrap through `SessionSandbox` (the runner's own files hidden, the Git credential socket bound in) and in
 * RUN-09's `limit-run`, and builds the command's environment (no `NEXGILE_RUNNER_*` variable; the workspace's
 * secrets for every purpose but `lsp`, `script` and `engine`, the workspace's Docker). The desktop never sets one, so its spawns are unchanged.
 *
 * Spawn sites that ask for it: command hooks (`hooks/engine.ts`), thread setup commands
 * (`server-core/src/threads/worktrees.ts`), terminal shells (RUN-07), skill `!` commands
 * (`skills/skill-shell-process.ts`), stdio MCP servers that have no session sandbox (`mcp/stdio-launch.ts`: a
 * server's test, the Settings and pages pools), `run_journeys`' Playwright Test (`journeys/run.ts`, RUN-18), the
 * scripts of `transform_data` and `script_sandbox`, and those of automations and pages (`script-launch.ts`). Agent Bash commands and a session's stdio MCP servers are
 * sandboxed through their own `SessionSandbox` and the forced settings (`settings.ts`).
 */

import type { SandboxMount } from './backends.ts'
import { ownSystem } from './own-system.ts'

export type LaunchPurpose = 'hook' | 'setup' | 'mcp' | 'terminal' | 'lsp' | 'script' | 'engine' | 'other'

export interface LaunchRequest {
  /** The program, or with `shell` a command line for `/bin/sh -c`. */
  command: string
  args?: string[]
  /** `command` is a shell command line (thread setup commands). */
  shell?: boolean
  /** Where the command runs; writable inside the sandbox unless `cwdReadOnly`. */
  cwd: string
  /** The environment the command would get without a launcher; the launcher returns the one it gets. */
  env: Record<string, string>
  purpose: LaunchPurpose
  /** The session the command belongs to, when it has one: its sandbox is shared with the session's commands. */
  sessionId?: string
  /** Other folders the command may write (a thread's worktree, for example). */
  writable?: string[]
  /** A shell on its own PTY (RUN-07's terminal): job control stays on. */
  interactive?: boolean
  /** CTL-8: the shell is one person's own: its sandbox, its Git access, its sign-ins and its secrets are not those of the session's other shells. */
  terminalId?: string
  /** The caller puts RUN-09's process limits in front of the plan itself (the stdio MCP transports): left out. */
  limitsApplied?: boolean
  /** RUN-17: an inbound socket for the command (a dev server), as `SessionSandbox.wrapSpawn` makes it. */
  inbound?: { id: string }
  /**
   * The command's proxy also reaches the workspace's dev servers, at `localhost`, `127.0.0.1` and `[::1]` (`run_journeys`:
   * each command has a network of its own, so a dev server's `localhost` is not the command's).
   */
  devServers?: boolean
  /**
   * RUN-21: the working directory stays read-only (the runner's own Git runs where the runner was started, with
   * `-C` naming the checkout): only `writable` is writable. Without it the working directory is writable.
   */
  cwdReadOnly?: boolean
  /** RUN-21: paths bound read-only (a temporary index or a patch file the runner's Git reads), when they exist. */
  readable?: string[]
  /** RUN-21: `blocked` gives the command no network at all, whatever the settings say; it can only narrow them. */
  network?: 'blocked'
  /** MCH-8: devices that this command alone gets beside the usual ones, such as `/dev/kvm`; those that are there. */
  devices?: readonly string[]
  /** MCH-8: a folder of open ports as Docker's (`SANDBOX_DOCKER_PORTS_ENV`), for a command that has no way to Docker's. */
  ports?: string
  /** SHW-6: folders that the command sees, and writes, in place of others (`target` exists): what a program keeps in the home folder, for one person. */
  mounts?: readonly SandboxMount[]
}

export interface LaunchPlan {
  file: string
  args: string[]
  env: Record<string, string>
  /** RUN-17: the inbound socket's host path, when one was asked for and made. */
  inboundSocket?: string
  /** The plan's proxy reaches the workspace's dev servers (`LaunchRequest.devServers`). */
  devServers?: true
}

/** Turns a request into what to spawn. It throws when the command must not run (no sandbox where one is required). */
export interface CommandLauncher {
  (request: LaunchRequest): Promise<LaunchPlan>
  /**
   * Removes the sandbox of a chat's commands of one purpose, with its /tmp, once nothing runs in it. The next such
   * command gets a new one.
   */
  release?(of: Pick<LaunchRequest, 'purpose' | 'sessionId' | 'interactive' | 'terminalId'>): void
}

let current: CommandLauncher | null = null

/** Set the launcher (the cloud runner, once at start); null removes it. */
export function setCommandLauncher(launcher: CommandLauncher | null): void {
  current = launcher
}

/**
 * Whether what the host starts runs in a sandbox: not on a company's own Windows (MCH-11), where a launcher is there and the account alone is the wall.
 * What a command, an agent's script or a check is promised of a sandbox, it does not have there.
 */
export const hostHasSandbox = (): boolean => getCommandLauncher() !== null && ownSystem() !== 'windows';

export function getCommandLauncher(): CommandLauncher | null {
  return current
}

/** `/bin/sh -c <line>` as a launcher's inner program: how a shell request runs inside the sandbox. */
export function shellArgv(req: Pick<LaunchRequest, 'command' | 'args' | 'shell'>, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): { file: string; args: string[] } {
  // MCH-11: on Windows the shell of Git, which the agent's own commands run in, too
  if (req.shell) return { file: platform === 'win32' ? env.CLAUDE_CODE_GIT_BASH_PATH || 'bash.exe' : '/bin/sh', args: ['-c', [req.command, ...(req.args ?? [])].join(' ')] }
  return { file: req.command, args: [...(req.args ?? [])] }
}
