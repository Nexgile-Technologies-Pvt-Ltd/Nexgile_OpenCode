/**
 * Dev servers in named terminals (issue #30): the desktop app's host for the agent's `dev_server`
 * tool. Each long-running command runs in a terminal of its own, named "Nexgile: <command>", in the
 * session's terminal panel, where the user sees it, types into it, restarts or stops it. Starting a
 * command that already runs in the same folder reuses its terminal instead of a second copy.
 *
 * The command runs in the default terminal profile from Settings > AI (#32), like the agent's other
 * commands; "Automatic" uses the user's shell. When the sandbox is on (Settings > App > Sandbox,
 * issue #11) it runs in the session's sandbox, as the agent's Bash commands do: in the profile's
 * shell when that is a POSIX shell, else in bash.
 */

import { existsSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { TerminalSummary } from '@nexgile/shared/protocol'
import type {
  DevServerHost,
  DevServerInfo,
  DevServerOutput,
  DevServerStartRequest,
  DevServerStartResult,
} from '@nexgile/shared/dev-servers'
import { SessionSandbox } from '@nexgile/shared/sandbox'
import { appendWslEnv, buildShellInvocation, type TerminalProfile } from '@nexgile/shared/terminal/profiles'
import { buildShellEnv, resolveShell, type ShellCommand } from './shell'
import type { TaskSpawn, TerminalManager } from './terminal-manager'

export interface DevServerHostOptions {
  manager: () => TerminalManager
  /** Default folder for a command: the session's working directory (else the session folder) */
  resolveCwd: (sessionId: string) => string
  /** The session's folder (writable in the sandbox) */
  sessionPath?: (sessionId: string) => string | null
  /** The session's workspace folder (readable in the sandbox) */
  workspaceRootPath?: (sessionId: string) => string | null
  /** Builds the session's sandbox (tests pass a fake) */
  createSandbox?: (sessionId: string) => Pick<SessionSandbox, 'wrapSpawn' | 'dispose'>
  /** The default terminal profile (Settings > AI), read for every start; null = Automatic */
  profile?: () => TerminalProfile | null
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  appVersion?: string
  /** How long `start` waits for the first output before it answers */
  settle?: { maxMs?: number; quietMs?: number }
  log?: (message: string) => void
}

/** Lines of output `start` returns */
const START_OUTPUT_LINES = 40

/**
 * How a command line runs outside the sandbox, in the user's shell:
 * - Windows: Windows PowerShell `-Command` (cmd.exe `/d /s /c` when PowerShell is missing);
 * - macOS: the user's shell as a login shell (`-l -c`), so PATH matches Terminal.app;
 * - Linux: the user's shell (`-c`).
 */
export function commandShell(
  command: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): ShellCommand {
  const shell = resolveShell(platform, env, exists)
  if (platform === 'win32') {
    if (/powershell|pwsh/i.test(shell.file)) return { file: shell.file, args: ['-NoLogo', '-NoProfile', '-Command', command] }
    if (/(^|[\\/])cmd(\.exe)?$/i.test(shell.file)) return { file: shell.file, args: ['/d', '/s', '/c', command] }
    return { file: shell.file, args: ['-c', command] }
  }
  return { file: shell.file, args: [...shell.args.filter(a => a === '-l'), '-c', command] }
}

/**
 * How a command line runs outside the sandbox: through the default terminal profile when one is
 * chosen (and NEXGILE_TERMINAL_SHELL doesn't override the shell), else {@link commandShell}.
 */
export function profileCommand(
  command: string,
  profile: TerminalProfile | null,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): { file: string; args: string[]; env: Record<string, string> } {
  if (!profile || env.NEXGILE_TERMINAL_SHELL?.trim()) return { ...commandShell(command, platform, env, exists), env: {} }
  const invocation = buildShellInvocation(profile, command, platform)
  const extra = { ...invocation.env }
  if (invocation.wslEnv.length > 0) extra.WSLENV = appendWslEnv(env.WSLENV, invocation.wslEnv)
  return { file: invocation.file, args: invocation.args, env: extra }
}

/** A readable name for the shell a dev server's command runs in, from its executable */
export function shellLabel(file: string): string {
  const base = (file.split(/[\\/]/).pop() ?? file).toLowerCase().replace(/\.exe$/, '')
  if (base === 'powershell') return 'Windows PowerShell'
  if (base === 'pwsh') return 'PowerShell'
  if (base === 'cmd') return 'Command Prompt (cmd.exe)'
  if (base === 'wsl') return 'WSL (bash)'
  return base
}

export function toDevServerInfo(summary: TerminalSummary): DevServerInfo {
  return {
    id: summary.terminalId,
    sessionId: summary.sessionId,
    name: summary.name,
    command: summary.command ?? '',
    cwd: summary.cwd,
    running: summary.running,
    exitCode: summary.exitCode,
    pid: summary.pid,
    startedAt: summary.startedAt,
    sandboxed: summary.sandboxed,
  }
}

export function createDevServerHost(options: DevServerHostOptions): DevServerHost & { closeSession(sessionId: string): void; closeAll(): void } {
  const platform = options.platform ?? process.platform
  const sandboxes = new Map<string, Pick<SessionSandbox, 'wrapSpawn' | 'dispose'>>()

  const sandboxFor = (sessionId: string) => {
    let sandbox = sandboxes.get(sessionId)
    if (!sandbox) {
      sandbox = options.createSandbox?.(sessionId) ?? new SessionSandbox({
        sessionId,
        sessionPath: options.sessionPath?.(sessionId) ?? undefined,
        workspaceRootPath: options.workspaceRootPath?.(sessionId) ?? undefined,
        log: options.log,
      })
      sandboxes.set(sessionId, sandbox)
    }
    return sandbox
  }

  const resolveFolder = (sessionId: string, requested?: string): string => {
    const base = options.resolveCwd(sessionId)
    if (!requested?.trim()) return base
    const folder = isAbsolute(requested) ? requested : resolve(base, requested)
    let ok = false
    try {
      ok = existsSync(folder) && statSync(folder).isDirectory()
    } catch {
      ok = false
    }
    if (!ok) throw new Error(`The folder ${folder} does not exist`)
    return folder
  }

  const buildSpawn = async (sessionId: string, command: string, cwd: string, extraEnv: Record<string, string> = {}): Promise<TaskSpawn> => {
    const baseEnv = options.env ?? process.env
    // A project's variables and secrets (PRJ-07) win over the inherited ones; names the app
    // relies on (PATH, HOME, NEXGILE_*) can't be project variables
    const env = { ...buildShellEnv(baseEnv, { appVersion: options.appVersion, sessionId }), ...extraEnv }
    let profile: TerminalProfile | null = null
    try {
      profile = options.profile?.() ?? null
    } catch {
      profile = null
    }
    // The sandbox wraps a POSIX shell (the profile's when it is one; bash in WSL on Windows). With
    // the sandbox off, the profile (or the user's shell) runs the command. A required-but-missing
    // sandbox throws SandboxUnavailableError here.
    const posixShell = profile?.family === 'posix' && platform !== 'win32'
      ? profile.path
      : platform === 'darwin' ? '/bin/bash' : 'bash'
    const wrapped = await sandboxFor(sessionId).wrapSpawn(posixShell, ['-c', command], cwd)
    if (wrapped.sandboxed) {
      return { file: wrapped.file, args: wrapped.args, env: { ...env, ...wrapped.env }, sandboxed: true }
    }
    const shell = profileCommand(command, profile, platform, baseEnv)
    return { file: shell.file, args: shell.args, env: { ...env, ...shell.env }, sandboxed: false }
  }

  const findTask = (sessionId: string, id: string): TerminalSummary | null => {
    const tasks = options.manager().list(sessionId).filter(t => t.kind === 'task')
    return tasks.find(t => t.terminalId === id) ?? null
  }

  const outputOf = async (summary: TerminalSummary, maxLines: number): Promise<DevServerOutput | null> => {
    const output = await options.manager().getOutput(summary.terminalId, { maxLines })
    if (!output) return null
    const latest = options.manager().list(summary.sessionId).find(t => t.terminalId === summary.terminalId) ?? summary
    return { server: toDevServerInfo(latest), text: output.text, lineCount: output.lineCount, truncated: output.truncated }
  }

  return {
    async start(sessionId: string, request: DevServerStartRequest): Promise<DevServerStartResult> {
      const command = request.command?.trim()
      if (!command) throw new Error('A command is required')
      const cwd = resolveFolder(sessionId, request.cwd)
      const manager = options.manager()
      const existing = manager.findRunningTask(sessionId, command, cwd)
      if (existing) {
        return { server: toDevServerInfo(existing), reused: true, output: await outputOf(existing, START_OUTPUT_LINES) }
      }
      const spawn = await buildSpawn(sessionId, command, cwd, request.env)
      const started = manager.startTask(sessionId, command, cwd, spawn)
      await manager.waitForOutputToSettle(started.terminalId, options.settle)
      const output = await outputOf(started, START_OUTPUT_LINES)
      return {
        server: output?.server ?? toDevServerInfo(started),
        reused: false,
        output,
        // The sandbox runs its own POSIX shell; otherwise it is the user's terminal shell
        ...(spawn.sandboxed ? {} : { shell: shellLabel(spawn.file) }),
      }
    },

    async list(sessionId: string): Promise<DevServerInfo[]> {
      return options.manager().list(sessionId).filter(t => t.kind === 'task').map(toDevServerInfo)
    },

    async output(sessionId: string, id: string, opts?: { maxLines?: number }): Promise<DevServerOutput | null> {
      const task = findTask(sessionId, id)
      return task ? outputOf(task, opts?.maxLines ?? 60) : null
    },

    async stop(sessionId: string, id: string): Promise<DevServerInfo | null> {
      const task = findTask(sessionId, id)
      if (!task) return null
      const stopped = await options.manager().stop(task.terminalId)
      return stopped ? toDevServerInfo(stopped) : null
    },

    closeSession(sessionId: string): void {
      const sandbox = sandboxes.get(sessionId)
      sandboxes.delete(sessionId)
      void sandbox?.dispose()
    },

    closeAll(): void {
      for (const sandbox of sandboxes.values()) void sandbox.dispose()
      sandboxes.clear()
    },
  }
}
