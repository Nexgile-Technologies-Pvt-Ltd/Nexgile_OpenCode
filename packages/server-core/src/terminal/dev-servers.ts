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
 *
 * Inbound sockets (RUN-17, the cloud runner only: `inbound: true`): each start asks its sandbox for an
 * inbound socket. A sandbox with a network of its own (`limited` on bubblewrap) makes one, in a folder only
 * that sandbox binds, and the host keeps it with the terminal; `inboundSockets()` lists those of running dev
 * servers for the runner's port router (`dev-servers/port-router.ts`). The desktop asks for none, so its
 * dev servers start as before.
 */

import { randomBytes } from 'node:crypto'
import { existsSync, rmSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { TerminalSummary } from '@nexgile/shared/protocol'
import type {
  DevServerHost,
  DevServerInfo,
  DevServerOutput,
  DevServerStartRequest,
  DevServerStartResult,
} from '@nexgile/shared/dev-servers'
import { commandSecrets, type SecretMask } from '@nexgile/shared/agent/secret-output'
import { SessionSandbox } from '@nexgile/shared/sandbox'
import type { InboundSocket } from '../dev-servers/port-router'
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
  /** RUN-17: ask each start's sandbox for an inbound socket (the cloud runner); off on the desktop */
  inbound?: boolean
  /** After so long without a running command a session's sandbox goes, with what its commands left in /tmp (default: 5 minutes) */
  idleSandboxMs?: number
}

const IDLE_SANDBOX_MS = 5 * 60_000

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

/** What `createDevServerHost` returns: the tool's host, plus what its owner calls. */
export interface DevServerHostControl extends DevServerHost {
  closeSession(sessionId: string): void
  closeAll(): void
  /** RUN-17: the inbound sockets of the dev servers that run now, for the port router. */
  inboundSockets(): InboundSocket[]
}

export function createDevServerHost(options: DevServerHostOptions): DevServerHostControl {
  const platform = options.platform ?? process.platform
  const sandboxes = new Map<string, Pick<SessionSandbox, 'wrapSpawn' | 'dispose'>>()
  /** RUN-17: each dev server's inbound socket, by terminal id, with the owner it was started for. */
  const inbound = new Map<string, { owner: string; socket: string }>()
  /** What keeps the values of a dev server's secrets out of the output the agent and a project's page read. */
  const masks = new Map<string, SecretMask>()
  const removeInboundFolder = (socket: string) => {
    try {
      rmSync(dirname(socket), { recursive: true, force: true })
    } catch {
      // the sandbox's folder may be gone already
    }
  }
  const findTerminal = (owner: string, terminalId: string): TerminalSummary | null => {
    try {
      return options.manager().list(owner).find(t => t.terminalId === terminalId) ?? null
    } catch {
      return null
    }
  }
  /** Lets go of the sockets of terminals that are gone (closed, or replaced by a new start of the same command). */
  const pruneInbound = () => {
    for (const [terminalId, entry] of inbound) {
      if (findTerminal(entry.owner, terminalId)) continue
      inbound.delete(terminalId)
      removeInboundFolder(entry.socket)
    }
  }

  /** When a command of each session was last seen running in its sandbox. */
  const usedAt = new Map<string, number>()
  const idleMs = options.idleSandboxMs ?? IDLE_SANDBOX_MS
  let watch: ReturnType<typeof setInterval> | null = null
  /**
   * Builds and tests run here too, and leave databases and compilers' files in the sandbox's /tmp. In a cloud workspace
   * that is memory: a thread that was finished kept 60 to 100 MB of it until the workspace stopped.
   */
  const releaseIdleSandboxes = () => {
    const now = Date.now()
    for (const [sessionId, sandbox] of sandboxes) {
      let runs = true
      try {
        runs = options.manager().list(sessionId).some(t => t.kind === 'task' && t.running)
      } catch { /* not known: it stays */ }
      if (runs) usedAt.set(sessionId, now)
      else if (now - (usedAt.get(sessionId) ?? now) >= idleMs) dropSandbox(sessionId, sandbox)
    }
    if (sandboxes.size === 0) stopWatch()
  }
  const dropSandbox = (sessionId: string, sandbox: Pick<SessionSandbox, 'dispose'>) => {
    sandboxes.delete(sessionId)
    usedAt.delete(sessionId)
    void sandbox.dispose()
  }
  const stopWatch = () => {
    if (watch) clearInterval(watch)
    watch = null
  }

  const sandboxFor = (sessionId: string) => {
    usedAt.set(sessionId, Date.now())
    if (!watch) {
      watch = setInterval(releaseIdleSandboxes, Math.max(10, Math.min(60_000, idleMs / 5)))
      watch.unref?.()
    }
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

  const buildSpawn = async (sessionId: string, command: string, cwd: string, extraEnv: Record<string, string> = {}): Promise<{ spawn: TaskSpawn; inboundSocket?: string }> => {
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
    // RUN-17: an inbound socket of its own, made only where the sandbox has its own network
    const wrapped = await sandboxFor(sessionId).wrapSpawn(posixShell, ['-c', command], cwd, options.inbound ? { inbound: { id: randomBytes(6).toString('hex') } } : {})
    if (wrapped.sandboxed) {
      return {
        spawn: { file: wrapped.file, args: wrapped.args, env: { ...env, ...wrapped.env }, sandboxed: true },
        ...(wrapped.inboundSocket ? { inboundSocket: wrapped.inboundSocket } : {}),
      }
    }
    const shell = profileCommand(command, profile, platform, baseEnv)
    return { spawn: { file: shell.file, args: shell.args, env: { ...env, ...shell.env }, sandboxed: false } }
  }

  const findTask = (sessionId: string, id: string): TerminalSummary | null => {
    const tasks = options.manager().list(sessionId).filter(t => t.kind === 'task')
    return tasks.find(t => t.terminalId === id) ?? null
  }

  const outputOf = async (summary: TerminalSummary, maxLines: number): Promise<DevServerOutput | null> => {
    const output = await options.manager().getOutput(summary.terminalId, { maxLines })
    if (!output) return null
    const latest = options.manager().list(summary.sessionId).find(t => t.terminalId === summary.terminalId) ?? summary
    return { server: toDevServerInfo(latest), text: masks.get(summary.terminalId)?.(output.text) ?? output.text, lineCount: output.lineCount, truncated: output.truncated }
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
      const { env, mask } = commandSecrets(request.env ?? {})
      const { spawn, inboundSocket } = await buildSpawn(sessionId, command, cwd, env)
      let started: TerminalSummary
      try {
        started = manager.startTask(sessionId, command, cwd, spawn)
      } catch (error) {
        if (inboundSocket) removeInboundFolder(inboundSocket)
        throw error
      }
      if (inboundSocket) inbound.set(started.terminalId, { owner: sessionId, socket: inboundSocket })
      if (mask) masks.set(started.terminalId, mask)
      pruneInbound()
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
      for (const [terminalId, entry] of inbound) {
        if (entry.owner !== sessionId) continue
        inbound.delete(terminalId)
        removeInboundFolder(entry.socket)
      }
      for (const terminalId of masks.keys()) if (!findTerminal(sessionId, terminalId)) masks.delete(terminalId)
      const sandbox = sandboxes.get(sessionId)
      if (sandbox) dropSandbox(sessionId, sandbox)
    },

    closeAll(): void {
      for (const entry of inbound.values()) removeInboundFolder(entry.socket)
      inbound.clear()
      masks.clear()
      for (const [sessionId, sandbox] of sandboxes) dropSandbox(sessionId, sandbox)
      stopWatch()
    },

    inboundSockets(): InboundSocket[] {
      pruneInbound()
      const live: InboundSocket[] = []
      for (const [terminalId, entry] of inbound) {
        const terminal = findTerminal(entry.owner, terminalId)
        if (terminal?.running) live.push({ owner: entry.owner, terminalId, socket: entry.socket, startedAt: terminal.startedAt })
      }
      return live
    },
  }
}
