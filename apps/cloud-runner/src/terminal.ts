/**
 * The runner's terminals and dev servers (RUN-07 steps 4, 6 and 7).
 *
 * One `TerminalManager` (server-core, the desktop's) holds every session's shell and the dev servers that the
 * agent's `dev_server` tool, thread apps and a project's Run start. Its PTYs live in the Node.js pty host
 * (`terminal/pty-host-client.ts`, step 1), and every process it starts goes through RUN-16's command launcher
 * (purpose `terminal`): `limit-run --nproc=<n> bwrap ... -- <command>` with the runner's files hidden. A shell is
 * `interactive` (bubblewrap keeps it on its PTY, so job control works); a dev server is not.
 *
 * - **Where a shell starts:** the session's working directory, else the session folder, else the workspace root.
 * - **Its environment:** the one the agent's commands get (the runner's, without any `NEXGILE_RUNNER_*` variable, a
 *   GitHub token or an AI connection's credentials) with `HOME` (read-only in the sandbox but for its caches),
 *   `TERM=xterm-256color` and the history in `<home>/.terminal/bash_history` (5,000 lines; the one folder of `HOME`
 *   the shell may write), plus what the launcher adds: the workspace's secrets and the sandbox's variables.
 * - **Output** goes only to the clients that opened or restarted the terminal (`push: 'attached'`).
 * - **Ports (RUN-22):** a shell's sandbox gets an inbound socket of its own, as a dev server's does (RUN-17), so a
 *   server the member starts in the shell (`npm run dev &`) opens in the workspace's browser through the port router.
 *   Nothing else reaches it: the socket is in a folder only that sandbox binds, and the router reaches sandboxes only,
 *   never an address. The socket goes when the shell exits, is restarted or closed, its session is deleted, the kill
 *   switch stops it and when the runner stops; whatever the shell started ends with it (its PID namespace goes).
 * - **Limits:** server-core's `CLOUD_TERMINAL_LIMITS` (16 terminals, 4 dev servers a session, 64 KiB a write, 1 MB/s
 *   of output a terminal); a session has one shell, which every client that opens it shares.
 * - **Shared terminals:** a terminal belongs to the workspace, so any editor may type into it. A write from a member
 *   other than the one who opened it is logged as `terminal.shared_write` with both `sub` values, at most once a
 *   minute for each terminal and writer, never the input.
 * - **Own terminals (CTL-8):** where people have secrets of their own, each of them has a shell of their own in a session, which nobody else can open, read or write
 *   into. The app names both by the id of the session; here the own one has an id of its own ({@link ownShellId}), which never leaves the runner. A shell that was
 *   everybody's before stays so until it ends, and has nobody's secrets; so do dev servers, which everybody sees.
 * - **Kill switch:** while OPS-16 switches `cloud.terminal` off (RUN-08's heartbeat), `terminal:open`,
 *   `terminal:restart` and every dev-server start are refused with {@link TERMINAL_SWITCHED_OFF}, and every running
 *   shell and dev server is stopped as soon as the heartbeat's answer says so.
 * - **Activity (RUN-08):** a shell with input in the last 15 minutes keeps the runner busy, and a dev server for two
 *   hours after somebody used the workspace; a program that still writes or computes does for a day (`activity.ts`). An
 *   open shell in which nothing goes on does not.
 * - **Stop:** the runner's stop ends every terminal and the pty host; after a wake none is started again.
 *
 * A development runner without the forced sandbox (no launcher) runs `/bin/bash -l` and its dev servers as the
 * sandbox settings say, as the desktop does.
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import type { DevServerHost, DevServerStartRequest } from '@nexgile/shared/dev-servers'
import { CodedError, type PushTarget, RPC_CHANNELS, type TerminalInfo, type TerminalOutput, type TerminalSummary } from '@nexgile/shared/protocol'
import { getCommandLauncher, type CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { withoutDeniedEnv } from '@nexgile/shared/sandbox/command-env'
import { OWN_SECRETS_ENV, OWN_SECRETS_FILES, type WrapSpawnExtra } from '@nexgile/shared/sandbox'
import type { InboundSocket } from '@nexgile/server-core/dev-servers/port-router'
import { registerTerminalHandlers, type TerminalHandlerManager, type TerminalHandlers } from '@nexgile/server-core/handlers/rpc/terminal'
import {
  buildShellEnv,
  CLOUD_TERMINAL_LIMITS,
  createDevServerHost,
  isTaskTerminalId,
  TerminalLimitError,
  TerminalManager,
  type ShellCommand,
  type ShellContext,
  type SpawnPty,
  type TerminalLimits,
  type TerminalManagerEvents,
} from '@nexgile/server-core/terminal'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { ChatPorts, ChatServer } from './chat-ports.ts'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent, type LogLevel, type RunnerLogEvent } from './log.ts'
import type { OwnSecrets } from './own-secrets/index.ts'
import type { PersonGitSessions } from './person-git/index.ts'
import { inRealFolder, putFile, textIn } from './real-folder.ts'
import { ownHistoryFolder } from './sandbox-launcher.ts'
import type { MetricsRegistry } from './telemetry/metrics.ts'
import { redactText } from './telemetry/redact.ts'

/** OPS-16's key that switches the terminal and dev servers off for a workspace (RUN-08's heartbeat). */
export const TERMINAL_FEATURE = 'cloud.terminal'
/** The answer of `terminal:open`, `terminal:restart` and a dev-server start while the kill switch is on. */
export const TERMINAL_SWITCHED_OFF = 'The terminal is switched off for this workspace right now.'
/** The answer of every terminal channel on a runner that has no terminals (tests that register the handlers only). */
export const TERMINAL_NOT_SET_UP = 'The terminal is not set up on this runner.'
/** How long a shell's input keeps the runner busy (RUN-08). */
export const SHELL_INPUT_KEEPS_BUSY_MS = 15 * 60_000
/** A member's writes into another member's terminal are logged at most this often, per terminal and writer. */
export const SHARED_WRITE_LOG_MS = 60_000
/** Lines of shell history kept (`HISTSIZE`, `HISTFILESIZE`). */
export const HISTORY_LINES = 5000
const HISTORY_FILE = 'bash_history'
/** Of what a person's own terminal begins with. */
const HISTORY_BYTES = 4 << 20
/** The shell every terminal runs (`-l`: a login shell, as the issue names it). */
export const TERMINAL_SHELL: ShellCommand = Object.freeze({ file: '/bin/bash', args: ['-l'] })

/** The folder of `HOME` that holds the shell history; the only one of `HOME` a shell may write besides its caches. */
export function historyFolder(homeDir: string): string {
  return join(homeDir, '.terminal')
}

const OWN = ':own:'
/** The terminal of one person in a session (CTL-8). */
export const ownShellId = (sessionId: string, personId: string): string => `${sessionId}${OWN}${personId}`
/** The session of a shell, whether it is one person's own or everybody's. */
export const sessionOfShell = (terminalId: string): string => terminalId.split(OWN)[0]!
/** Whose own it is; null: everybody's. */
export const personOfShell = (terminalId: string): string | null => terminalId.split(OWN)[1] ?? null

const OWN_FILE = `$${OWN_SECRETS_ENV}/${OWN_SECRETS_FILES.shell}`
/** At each prompt: a secret that was saved, changed or ended since is so in a shell that is open, too. */
export const PROMPT_WITH_OWN_SECRETS = `history -a; [ ! -r "${OWN_FILE}" ] || . "${OWN_FILE}"`

/** The parts of the session manager the terminals use. */
export interface TerminalSessions {
  getSessionWorkingDirectory(sessionId: string): string | undefined
  getSessionPath(sessionId: string): string | null
  /** The member who started the session (RUN-06's `startedBy`): a dev server the agent started is theirs. */
  startedBy?(sessionId: string): string | null | undefined
}

/** The pty host as the terminals use it (`PtyHostClient`; tests pass a fake). */
export interface TerminalPtyHost {
  readonly spawn: SpawnPty
  ready(): Promise<void>
  stop(): Promise<void>
  readonly restarts: number
}

export type TerminalLog = (event: RunnerLogEvent, fields: Record<string, unknown>, level?: LogLevel) => void

export interface RunnerTerminalsOptions {
  homeDir: string
  workspaceRoot: string
  ptyHost: TerminalPtyHost
  /** The session manager, once it exists. */
  sessions: () => TerminalSessions | null
  /** RUN-16's launcher (default: the one the runner set, `getCommandLauncher`); null on a development runner. */
  launcher?: () => CommandLauncher | null
  /** The kill switch (default: RUN-08's `isFeatureDisabled('cloud.terminal')`, applied again on each change). */
  isSwitchedOff?: () => boolean
  /** The environment the shells start from (default: the runner's, `process.env`, without what commands never get). */
  env?: () => Readonly<Record<string, string | undefined>>
  /** How what runs here reaches the other servers of its chat, and the chat's commands all of them. */
  chatPorts?: Pick<ChatPorts, 'starts' | 'look'>
  /** Whether a dev server answers on a port (the port router's answer: each is on a network of its own). */
  portAnswers?: (port: number) => Promise<boolean>
  /** Whose name a shell's commits get, where an organisation chose the person's (PRQ-6). */
  personGit?: Pick<PersonGitSessions, 'shellOpened' | 'shellTyped'> & Partial<Pick<PersonGitSessions, 'forget'>>
  /** Where people have secrets of their own (CTL-8); while it is on, each of them has a shell of their own. */
  ownSecrets?: Pick<OwnSecrets, 'isOn' | 'shellOpens' | 'shellClosed' | 'mask'>
  /** A person's own shell is gone. */
  onOwnClosed?: (terminalId: string) => void
  /** Somebody else types into a shell of this session now (MCH-13): what happens there is their work, too. */
  onJoined?: (sessionId: string) => void
  appVersion?: string
  limits?: TerminalLimits
  flushIntervalMs?: number
  /** How long a dev server's start waits for its first output (default: server-core's, at most 5 s). */
  devServerSettle?: { maxMs?: number; quietMs?: number }
  /** RUN-08's 15 minutes, scaled in tests. */
  inputKeepsBusyMs?: number
  sharedWriteLogMs?: number
  now?: () => number
  log?: TerminalLog
}

export interface RunnerTerminals {
  readonly manager: TerminalManager
  /** The dev-server host the session manager gets (`setDevServerHost`): the kill switch and the counts on top. */
  readonly devServers: DevServerHost
  /** Registers the 8 terminal channels with `push: 'attached'` (once per server). */
  register(server: RpcServer): TerminalHandlers
  /** RUN-08's `terminal`: shells that are running and had input in the last 15 minutes. */
  activeShells(): number
  /** Shells that are running, whether or not somebody types into them. */
  openShells(): number
  /** RUN-08's `dev_server`: dev servers that are running. */
  runningDevServers(): number
  /** MCH-12: who opened the terminals of a session that run now; null when it was not one person alone. Of an own terminal, by its id: whose it is. */
  openedBy(id: string): string | null
  /** CTL-6: everybody who opened one of them, or wrote into one, and whoever opens one at this moment. Of an own terminal: whose it is. */
  peopleAt(id: string): string[]
  /** A shell or a dev server of it runs now, or this own terminal. */
  runs(id: string): boolean
  /** The person may not work here any more: their own terminals end. */
  endThoseOf(personId: string): void
  /** RUN-17: the inbound sockets of the dev servers and (RUN-22) the shells that run now (the port router's source). */
  inboundSockets(): ChatServer[]
  /** SHW-1: the command of the newest dev server of an owner, without the secrets in it; null when none was started. */
  devServerCommand(owner: string): string | null
  /** SHW-2: when a dev server of this owner was stopped last, by a person or an agent; null when none was. */
  devServerStoppedAt(owner: string): number | null
  /** A deleted session's shell and dev servers end with it. */
  closeSession(sessionId: string): void
  /** Stops every running terminal when the kill switch is on; returns how many it stopped. */
  applySwitch(): Promise<number>
  /** The runner's stop: every terminal ends (their clients get `terminal:exit`) and the pty host exits. */
  shutdown(): Promise<void>
}

function isDirectory(path: string | null | undefined): path is string {
  if (!path) return false
  try {
    return existsSync(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Where a session's shell and dev servers start: its working directory, else its folder, else the workspace root. */
export function terminalCwd(sessionId: string, sessions: TerminalSessions | null, workspaceRoot: string): string {
  const workingDirectory = sessions?.getSessionWorkingDirectory(sessionId)
  if (isDirectory(workingDirectory)) return workingDirectory
  const folder = sessions?.getSessionPath(sessionId)
  if (isDirectory(folder)) return folder
  return workspaceRoot
}

/** A shell's environment before the launcher's: the commands' environment, `HOME`, the terminal and the history. */
export function terminalEnv(
  base: Readonly<Record<string, string | undefined>>,
  options: { homeDir: string; sessionId?: string; appVersion?: string; history?: string; hasOwnSecrets?: boolean },
): Record<string, string> {
  const env = buildShellEnv(withoutDeniedEnv(base), {
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
  })
  env.HOME = options.homeDir
  env.SHELL = TERMINAL_SHELL.file
  // The shell of Git for Windows, which goes to the home folder otherwise (MCH-11)
  if (process.platform === 'win32') env.CHERE_INVOKING = '1'
  // The Bash of macOS says at each start that another shell is the usual one there
  if (process.platform === 'darwin') env.BASH_SILENCE_DEPRECATION_WARNING = '1'
  // en_US.UTF-8 (buildShellEnv's default off Linux) may not be installed in the image; C.UTF-8 always is
  if (!base.LANG && !base.LC_ALL && !base.LC_CTYPE) env.LANG = 'C.UTF-8'
  env.HISTFILE = join(options.history ?? historyFolder(options.homeDir), HISTORY_FILE)
  env.HISTSIZE = String(HISTORY_LINES)
  env.HISTFILESIZE = String(HISTORY_LINES)
  // Each command reaches the history at the next prompt: a stop hangs up the shell inside bubblewrap, which dies
  // with its parent, so bash's own write at exit is not sure to happen
  env.PROMPT_COMMAND = options.hasOwnSecrets ? PROMPT_WITH_OWN_SECRETS : 'history -a'
  return env
}

/** Why a terminal's process ended, for `terminal.exited`. */
type ExitReason = 'exited' | 'stopped' | 'closed' | 'restarted' | 'switched_off' | 'pty_host_lost' | 'runner_stopping'

interface Tracked {
  sessionId: string
  kind: TerminalSummary['kind']
  startedAt: number
  running: boolean
  openedBy: string | null
  lastInputAt: number
  /** writer sub -> when their last shared write was logged */
  sharedLogged: Map<string, number>
}

const PTY_HOST_LOST = -1

export function createRunnerTerminals(options: RunnerTerminalsOptions): RunnerTerminals {
  const log: TerminalLog = options.log ?? ((event, fields, level) => logEvent(event, fields, level))
  const now = options.now ?? Date.now
  const launcher = options.launcher ?? getCommandLauncher
  const isSwitchedOff = options.isSwitchedOff ?? (() => isFeatureDisabled(TERMINAL_FEATURE))
  const baseEnv = options.env ?? (() => process.env)
  const inputKeepsBusyMs = options.inputKeepsBusyMs ?? SHELL_INPUT_KEEPS_BUSY_MS
  const sharedWriteLogMs = options.sharedWriteLogMs ?? SHARED_WRITE_LOG_MS
  const { ptyHost, homeDir, workspaceRoot } = options
  let stopping = false

  const resolveCwd = (id: string) => terminalCwd(sessionOfShell(id), options.sessions(), workspaceRoot)
  /** What a person typed in their own terminals is theirs, too: a value may stand in it. */
  const historyOf = (terminalId: string): string => {
    const person = personOfShell(terminalId)
    return person === null ? historyFolder(homeDir) : join(ownHistoryFolder(homeDir), createHash('sha256').update(person).digest('hex').slice(0, 20))
  }

  /**
   * RUN-22: each session shell's inbound socket, by its terminal id (the session id). Set once the launcher made the
   * shell's sandbox; the shell's process is the one the manager lists under that id.
   */
  const shellInbound = new Map<string, string>()
  const removeInboundFolder = (socket: string): void => {
    try {
      rmSync(dirname(socket), { recursive: true, force: true })
    } catch {
      // the sandbox's folder may be gone already
    }
  }
  const dropShellInbound = (terminalId: string): void => {
    const socket = shellInbound.get(terminalId)
    if (socket === undefined) return
    shellInbound.delete(terminalId)
    removeInboundFolder(socket)
  }
  /** The shell's running process under `terminalId`, if any. */
  const runningShell = (terminalId: string): TerminalSummary | null => {
    if (!manager.has(terminalId)) return null
    const shell = manager.list(terminalId).find(t => t.terminalId === terminalId && t.kind === 'shell')
    return shell?.running ? shell : null
  }
  /** Lets go of the sockets of shells that are gone or ended (an open that was cancelled, a shell that exited). */
  const pruneShellInbound = (): void => {
    for (const terminalId of [...shellInbound.keys()]) {
      if (!runningShell(terminalId) && !manager.isStarting(terminalId)) dropShellInbound(terminalId)
    }
  }

  const assertOn = (): void => {
    if (stopping) throw new Error('The runner is stopping.')
    if (isSwitchedOff()) throw new Error(TERMINAL_SWITCHED_OFF)
  }

  const resolveShell = async (context: ShellContext): Promise<ShellCommand> => {
    assertOn()
    // A missing Node.js or node-pty fails the open in words (C16); the runner keeps serving
    await ptyHost.ready()
    // Switched off while the host started: nothing starts
    assertOn()
    const person = personOfShell(context.sessionId)
    const history = historyOf(context.sessionId)
    try {
      mkdirSync(history, { recursive: true, mode: 0o700 })
      // The first of a person's own begins with what everybody's had. Shells write in both folders: a link there would show them any file of the runner
      const names = (folder: string) => relative(homeDir, folder).split(sep)
      if (person !== null) inRealFolder(homeDir, names(history), (own) => {
        if (lstatSync(join(own, HISTORY_FILE), { throwIfNoEntry: false })) return
        const before = inRealFolder(homeDir, names(historyFolder(homeDir)), all => textIn(all, HISTORY_FILE, HISTORY_BYTES))
        if (before !== null) putFile(own, HISTORY_FILE, before, 0o600)
      })
    } catch {
      // Without it the shell keeps its history in memory only
    }
    const launch = launcher()
    if (!launch) return { ...TERMINAL_SHELL, args: [...TERMINAL_SHELL.args] }
    // its id is the session's (PRQ-6), or the own terminal's
    if (person !== null) await options.ownSecrets?.shellOpens(context.sessionId, sessionOfShell(context.sessionId), person)
    await options.personGit?.shellOpened(context.sessionId, person ?? opening.get(context.sessionId) ?? null)
    const inbound = `sh-${randomBytes(6).toString('hex')}`
    await options.chatPorts?.starts(sessionOfShell(context.sessionId), inbound)
    const plan = await launch({
      command: TERMINAL_SHELL.file,
      args: [...TERMINAL_SHELL.args],
      cwd: context.cwd,
      env: context.env,
      purpose: 'terminal',
      interactive: true,
      sessionId: sessionOfShell(context.sessionId),
      ...(person !== null ? { terminalId: context.sessionId } : {}),
      writable: [history],
      // RUN-22: the shell's inbound socket, for the port router (a folder of its own each start)
      inbound: { id: inbound },
    })
    try {
      // Switched off while the launcher built the sandbox: nothing starts
      assertOn()
    } catch (error) {
      if (plan.inboundSocket) removeInboundFolder(plan.inboundSocket)
      throw error
    }
    // A shell of this session that is still listed has ended (a restart ends it first): its socket goes
    dropShellInbound(context.sessionId)
    if (plan.inboundSocket) shellInbound.set(context.sessionId, plan.inboundSocket)
    // The runner's launcher sandboxes every command or refuses it
    return { file: plan.file, args: plan.args, env: plan.env, sandboxed: true, shell: TERMINAL_SHELL.file }
  }

  const limits = options.limits ?? CLOUD_TERMINAL_LIMITS
  const manager = new TerminalManager({
    spawn: ptyHost.spawn,
    resolveCwd,
    resolveShell,
    env: id => terminalEnv(baseEnv(), {
      homeDir, sessionId: sessionOfShell(id), ...(options.appVersion ? { appVersion: options.appVersion } : {}),
      ...(personOfShell(id) !== null ? { history: historyOf(id), hasOwnSecrets: true } : {}),
    }),
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    limits,
    ...(options.flushIntervalMs ? { flushIntervalMs: options.flushIntervalMs } : {}),
  })

  // What the runner knows of each terminal: for the logs, the shared writes and RUN-08's activity
  const tracked = new Map<string, Tracked>()
  /** Who is opening a terminal now (set around `terminal:open` and `terminal:restart`) */
  const opening = new Map<string, string | null>()
  /** Whether a terminal is meant by this id: of a session all of its, of an own terminal that one. */
  const isOf = (entry: Pick<Tracked, 'sessionId'>, id: string): boolean => entry.sessionId === id || sessionOfShell(entry.sessionId) === id
  /** Whose shells of a session run now: who opened them, and who wrote into them. Null: nobody knows whose. */
  const atShells = (sessionId: string): Set<string | null> => {
    const people = new Set<string | null>()
    for (const entry of tracked.values()) {
      if (!isOf(entry, sessionId) || entry.kind !== 'shell' || !entry.running) continue
      people.add(entry.openedBy)
      for (const writer of entry.sharedLogged.keys()) people.add(writer)
    }
    return people
  }
  /** Why a terminal's process is about to end, when the runner ends it */
  const ending = new Map<string, ExitReason>()
  /** SHW-2: when a dev server was stopped, by its owner */
  const stoppedAt = new Map<string, number>()

  const exited = (terminalId: string, entry: Tracked, code: number | null, reason: ExitReason): void => {
    entry.running = false
    if (entry.kind === 'task' && (reason === 'stopped' || reason === 'closed')) stoppedAt.set(entry.sessionId, now())
    log('terminal.exited', { terminalId, sessionId: entry.sessionId, kind: entry.kind, code, reason }, reason === 'pty_host_lost' ? 'warn' : 'info')
  }

  /** A person's own terminal is gone, and what was made for it with it. */
  const ownGone = (terminalId: string): void => {
    options.ownSecrets?.shellClosed(terminalId)
    options.personGit?.forget?.(terminalId)
    options.onOwnClosed?.(terminalId)
    launcher()?.release?.({ purpose: 'terminal', sessionId: sessionOfShell(terminalId), interactive: true, terminalId })
  }
  /** People's own terminals, those too that are opening. */
  const ownShells = (): string[] => [...new Set([...manager.ids(), ...opening.keys()])].filter(id => personOfShell(id) !== null)

  let forward: TerminalManagerEvents | null = null
  manager.setEvents({
    onData: (terminalId, data) => forward?.onData(terminalId, data),
    onExit: (terminalId, exitCode) => {
      const entry = tracked.get(terminalId)
      if (entry?.running) {
        // On the runner's stop the host hangs up each shell, which then exits with its own code
        const reason = ending.get(terminalId) ?? (stopping ? 'runner_stopping' : exitCode === PTY_HOST_LOST ? 'pty_host_lost' : 'exited')
        exited(terminalId, entry, exitCode, reason)
      }
      ending.delete(terminalId)
      if (personOfShell(terminalId) !== null) options.ownSecrets?.shellClosed(terminalId)
      forward?.onExit(terminalId, exitCode)
    },
    onListChanged: (sessionId, list) => {
      const present = new Set<string>()
      for (const summary of list) {
        present.add(summary.terminalId)
        const entry = tracked.get(summary.terminalId)
        if (!entry || entry.startedAt !== summary.startedAt) {
          // A new process: a first open, a restart or a dev server's start
          const openedBy = opening.get(summary.terminalId) ?? (summary.kind === 'task' ? options.sessions()?.startedBy?.(sessionId) ?? null : null)
          if (entry?.running) exited(summary.terminalId, entry, null, 'restarted')
          tracked.set(summary.terminalId, {
            sessionId,
            kind: summary.kind,
            startedAt: summary.startedAt,
            running: summary.running,
            openedBy,
            lastInputAt: 0,
            sharedLogged: new Map(),
          })
          log('terminal.opened', { terminalId: summary.terminalId, sessionId, kind: summary.kind, sandboxed: summary.sandboxed, openedBy })
        }
      }
      for (const [terminalId, entry] of [...tracked]) {
        if (entry.sessionId !== sessionId || present.has(terminalId)) continue
        if (entry.running) exited(terminalId, entry, null, ending.get(terminalId) ?? 'closed')
        tracked.delete(terminalId)
        ending.delete(terminalId)
        if (personOfShell(terminalId) !== null && !manager.isStarting(terminalId)) ownGone(terminalId)
      }
      // RUN-22: an ended or closed shell's port is reached no more (an exit changes the list too)
      pruneShellInbound()
      forward?.onListChanged?.(sessionId, list)
    },
  })

  /** The manager as the handlers see it: their events go through the runner's first. */
  const handlerManager: TerminalHandlerManager = {
    setEvents: events => { forward = events },
    open: (terminalId, size, by) => manager.open(terminalId, size, by),
    write: (terminalId, data, part) => manager.write(terminalId, data, part),
    resize: (terminalId, cols, rows) => manager.resize(terminalId, cols, rows),
    restart: (terminalId, size) => manager.restart(terminalId, size),
    close: terminalId => manager.close(terminalId),
    getOutput: (terminalId, opts) => manager.getOutput(terminalId, opts),
    list: sessionId => manager.list(sessionId),
    stop: (terminalId, timeoutMs) => manager.stop(terminalId, timeoutMs),
    has: terminalId => manager.has(terminalId),
    isStarting: terminalId => manager.isStarting(terminalId),
  }

  const subOf = (ctx: RequestContext): string | null => ctx.principal?.sub ?? null

  /**
   * CTL-8: the terminal that somebody means by the id of a session. Where people have secrets of their own it is this person's, which nobody else can name. A shell that
   * was everybody's before goes on until it ends or is started again, and an own one does so when they are switched off: nobody loses what runs there.
   */
  const meant = (ctx: RequestContext, id: string, isRestart: boolean): string => {
    if (personOfShell(id) !== null) throw new Error('This terminal was closed')
    const { principal } = ctx
    if (isTaskTerminalId(id) || !principal || principal.kind !== 'person') return id
    const own = ownShellId(id, principal.sub)
    if (manager.has(own) || manager.isStarting(own)) return own
    if (!options.ownSecrets?.isOn || (!isRestart && (runningShell(id) || manager.isStarting(id)))) return id
    return own
  }
  /** What the app hears of it: the id that it knows, and whose secrets are there. */
  const told = <T extends { terminalId: string; sessionId: string }>(one: T): T => ({ ...one, terminalId: sessionOfShell(one.terminalId), sessionId: sessionOfShell(one.sessionId) })
  const secretsAt = (terminalId: string): Pick<TerminalInfo, 'secrets'> => (options.ownSecrets?.isOn ? { secrets: personOfShell(terminalId) === null ? 'shared' : 'own' } : {})
  /** An own terminal takes the place of what nobody can go on with: everybody's shell of the session, and, when there are too many, those of others that ended. */
  const makeRoom = (own: string, isRestart: boolean): void => {
    const everybodys = sessionOfShell(own)
    if (manager.has(everybodys) && (isRestart || !runningShell(everybodys))) {
      ending.set(everybodys, 'restarted')
      manager.close(everybodys)
    }
    for (const id of ownShells()) {
      if (manager.stats().terminals < (limits.maxTerminals ?? Infinity) || manager.has(own)) return
      if (!runningShell(id) && !manager.isStarting(id)) manager.close(id)
    }
  }

  /** A write into a terminal: RUN-08's input time, and the shared-write line when the writer did not open it */
  const wrote = (terminalId: string, writer: string | null): void => {
    const entry = tracked.get(terminalId)
    if (!entry) return
    const at = now()
    entry.lastInputAt = at
    if (entry.kind === 'shell') options.personGit?.shellTyped(terminalId, writer)
    if (!writer) return
    if (!entry.openedBy) {
      // Nobody known opened it (a dev server of a session without a member): the first writer is its owner
      entry.openedBy = writer
      return
    }
    if (writer === entry.openedBy) return
    const last = entry.sharedLogged.get(writer)
    if (last !== undefined && at - last < sharedWriteLogMs) return
    entry.sharedLogged.set(writer, at)
    if (last === undefined && entry.kind === 'shell') options.onJoined?.(entry.sessionId)
    log('terminal.shared_write', { terminalId, sessionId: entry.sessionId, kind: entry.kind, openedBy: entry.openedBy, writtenBy: writer })
  }

  const wrapHandler = (channel: string, handler: HandlerFn): HandlerFn => {
    const inner = wrapped(channel, handler)
    const isRestart = channel === RPC_CHANNELS.terminal.RESTART
    return async (ctx, id: unknown, ...rest: unknown[]) => {
      if (typeof id !== 'string') return inner(ctx, id, ...rest)
      const terminalId = meant(ctx, id, isRestart)
      const isOwn = terminalId !== id
      if (isOwn && (isRestart || channel === RPC_CHANNELS.terminal.OPEN)) makeRoom(terminalId, isRestart)
      if (channel === RPC_CHANNELS.terminal.LIST) {
        const everybodys = await inner(ctx, id, ...rest) as TerminalSummary[]
        const shells = isOwn ? manager.list(terminalId).map(told) : everybodys.filter(one => one.kind === 'shell')
        return [...shells.map(one => ({ ...one, ...secretsAt(terminalId) })), ...everybodys.filter(one => one.kind !== 'shell')]
      }
      const answer: unknown = await inner(ctx, terminalId, ...rest)
      if (typeof answer !== 'object' || answer === null) return answer
      switch (channel) {
        case RPC_CHANNELS.terminal.OPEN:
        case RPC_CHANNELS.terminal.RESTART:
          return { ...told(answer as TerminalInfo), ...secretsAt(terminalId) }
        case RPC_CHANNELS.terminal.GET_OUTPUT: {
          // It goes into a chat, which others read
          const output = told(answer as TerminalOutput)
          return { ...output, text: options.ownSecrets?.mask(output.text) ?? output.text }
        }
        case RPC_CHANNELS.terminal.STOP:
          return told(answer as TerminalSummary)
        default:
          return answer
      }
    }
  }
  const wrapped = (channel: string, handler: HandlerFn): HandlerFn => {
    switch (channel) {
      case RPC_CHANNELS.terminal.OPEN:
      case RPC_CHANNELS.terminal.RESTART:
        return async (ctx, terminalId: unknown, ...rest: unknown[]) => {
          assertOn()
          if (typeof terminalId !== 'string') return handler(ctx, terminalId, ...rest)
          // A restart's old process is logged as `restarted` when the new one appears in the list
          opening.set(terminalId, subOf(ctx))
          try {
            return await handler(ctx, terminalId, ...rest)
          } finally {
            opening.delete(terminalId)
            if (personOfShell(terminalId) !== null && !manager.has(terminalId) && !manager.isStarting(terminalId)) ownGone(terminalId)
            // RUN-22: a shell that did not start (closed meanwhile, or its spawn failed) leaves no socket folder
            pruneShellInbound()
          }
        }
      case RPC_CHANNELS.terminal.WRITE:
        return async (ctx, terminalId: unknown, ...rest: unknown[]) => {
          const result = await handler(ctx, terminalId, ...rest)
          if (typeof terminalId === 'string') wrote(terminalId, subOf(ctx))
          return result
        }
      case RPC_CHANNELS.terminal.STOP:
      case RPC_CHANNELS.terminal.CLOSE:
        return async (ctx, terminalId: unknown, ...rest: unknown[]) => {
          if (typeof terminalId === 'string' && tracked.get(terminalId)?.running) {
            ending.set(terminalId, channel === RPC_CHANNELS.terminal.STOP ? 'stopped' : 'closed')
          }
          return handler(ctx, terminalId, ...rest)
        }
      default:
        return handler
    }
  }

  // Dev servers: through the launcher in the session's sandbox (not interactive: bubblewrap's --new-session stays)
  const devHost = createDevServerHost({
    manager: () => manager,
    resolveCwd,
    env: withoutDeniedEnv(baseEnv()),
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    ...(options.devServerSettle ? { settle: options.devServerSettle } : {}),
    ...(launcher()
      ? {
          createSandbox: (sessionId: string) => ({
            wrapSpawn: async (file: string, args: string[], cwd: string, extra?: WrapSpawnExtra) => {
              const launch = launcher()
              if (!launch) throw new Error('The cloud runner could not turn the sandbox on for this command.')
              if (extra?.inbound) await options.chatPorts?.starts(sessionId, extra.inbound.id)
              // RUN-17: the dev server's inbound socket, for the port router
              const plan = await launch({ command: file, args, cwd, env: {}, purpose: 'terminal', sessionId, ...(extra?.inbound ? { inbound: extra.inbound } : {}) })
              return { file: plan.file, args: plan.args, env: plan.env, sandboxed: true, ...(plan.inboundSocket ? { inboundSocket: plan.inboundSocket } : {}) }
            },
            // The launcher keeps the sandbox: it goes with what the chat's dev servers left in its /tmp, which is the workspace's memory
            dispose: async () => launcher()?.release?.({ purpose: 'terminal', sessionId }),
          }),
        }
      : {}),
    log: message => log('terminal.dev_server_host', { message: message.slice(0, 300) }, 'warn'),
    // RUN-17: each dev server gets an inbound socket for the port router
    inbound: true,
  })

  const counted = (sessionId: string, result: 'started' | 'reused' | 'refused' | 'error', extra: Record<string, unknown> = {}): void => {
    log('dev_server.start', { sessionId, result, ...extra }, result === 'error' ? 'warn' : 'info')
  }

  const devServers: DevServerHost = {
    start: async (sessionId: string, request: DevServerStartRequest) => {
      try {
        assertOn()
        await ptyHost.ready()
        assertOn()
      } catch (error) {
        counted(sessionId, 'refused', { reason: error instanceof Error ? error.message.slice(0, 200) : String(error) })
        throw error
      }
      try {
        const result = await devHost.start(sessionId, request)
        // The next command finds it
        await options.chatPorts?.look()
        counted(sessionId, result.reused ? 'reused' : 'started', { terminalId: result.server.id })
        return result
      } catch (error) {
        const refused = error instanceof TerminalLimitError
        counted(sessionId, refused ? 'refused' : 'error', { reason: error instanceof Error ? error.message.slice(0, 200) : String(error) })
        throw error
      }
    },
    list: sessionId => devHost.list(sessionId),
    output: (sessionId, id, opts) => devHost.output(sessionId, id, opts),
    stop: async (sessionId, id) => {
      if (tracked.get(id)?.running) ending.set(id, 'stopped')
      const stopped = await devHost.stop(sessionId, id)
      // The next command may take its port
      await options.chatPorts?.look()
      return stopped
    },
    // In the launcher's sandbox each command has a network of its own; without one (a developer's machine) they share it
    separateNetworks: () => launcher() !== null,
    ...(options.portAnswers ? { answers: options.portAnswers } : {}),
  }

  const applySwitch = async (): Promise<number> => {
    if (!isSwitchedOff()) return 0
    const running = [...tracked].filter(([, entry]) => entry.running).map(([terminalId]) => terminalId)
    for (const terminalId of running) ending.set(terminalId, 'switched_off')
    await Promise.all(running.map(terminalId => manager.stop(terminalId).catch(() => null)))
    log('terminal.switched_off', { stopped: running.length }, 'warn')
    return running.length
  }

  const stopListening = options.isSwitchedOff ? () => {} : onDisabledFeaturesChanged(() => { void applySwitch() })

  return {
    manager,
    devServers,
    register(server) {
      const forTerminals = new Proxy(server, {
        get(target, property, receiver) {
          if (property === 'push') {
            return (channel: string, to: PushTarget, id: unknown, ...rest: unknown[]) => {
              const isOwn = typeof id === 'string' && personOfShell(id) !== null
              // That somebody has a terminal open is nobody else's business
              if (isOwn && channel === RPC_CHANNELS.terminal.LIST_CHANGED) return
              target.push(channel, to, isOwn ? sessionOfShell(id) : id, ...rest)
            }
          }
          if (property === 'handle') return (channel: string, handler: HandlerFn) => target.handle(channel, wrapHandler(channel, handler))
          const value = Reflect.get(target, property, receiver) as unknown
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
        },
      })
      return registerTerminalHandlers(forTerminals, { terminals: handlerManager, push: 'attached' })
    },
    activeShells() {
      const since = now() - inputKeepsBusyMs
      let count = 0
      for (const entry of tracked.values()) if (entry.kind === 'shell' && entry.running && entry.lastInputAt > 0 && entry.lastInputAt >= since) count++
      return count
    },
    openShells() {
      return [...tracked.values()].filter(({ kind, running }) => kind === 'shell' && running).length
    },
    runningDevServers() {
      return manager.stats().runningTasks
    },
    openedBy(sessionId) {
      if (personOfShell(sessionId) !== null) return personOfShell(sessionId)
      const people = atShells(sessionId)
      const [person = null] = people
      return people.size === 1 ? person : null
    },
    peopleAt(sessionId) {
      const comes = [...opening].flatMap(([id, person]) => (isOf({ sessionId: id }, sessionId) ? [person] : []))
      return [...new Set([personOfShell(sessionId), ...atShells(sessionId), ...comes])].filter((person) => person !== null)
    },
    runs(sessionId) {
      return [...tracked.values()].some((entry) => isOf(entry, sessionId) && entry.running)
    },
    endThoseOf(personId) {
      for (const id of ownShells()) {
        if (personOfShell(id) !== personId) continue
        ending.set(id, 'closed')
        manager.closeSession(id)
      }
    },
    inboundSockets() {
      pruneShellInbound()
      const shells: ChatServer[] = []
      for (const [terminalId, socket] of shellInbound) {
        const shell = runningShell(terminalId)
        if (shell) shells.push({ owner: sessionOfShell(shell.sessionId), terminalId, socket, startedAt: shell.startedAt, ...(personOfShell(terminalId) === null ? {} : { isOwn: true }) })
      }
      return [...devHost.inboundSockets(), ...shells]
    },
    devServerCommand(owner) {
      const tasks = manager.list(owner).filter(t => t.kind === 'task' && t.command)
      const newest = tasks.sort((a, b) => Number(b.running) - Number(a.running) || b.startedAt - a.startedAt)[0]
      return newest?.command ? redactText(newest.command) : null
    },
    devServerStoppedAt: owner => stoppedAt.get(owner) ?? null,
    closeSession(sessionId) {
      for (const [terminalId, entry] of tracked) if (isOf(entry, sessionId) && entry.running) ending.set(terminalId, 'closed')
      for (const id of ownShells()) if (sessionOfShell(id) === sessionId) manager.closeSession(id)
      manager.closeSession(sessionId)
      devHost.closeSession(sessionId)
      dropShellInbound(sessionId)
      launcher()?.release?.({ purpose: 'terminal', sessionId, interactive: true })
    },
    applySwitch,
    async shutdown() {
      if (stopping) return
      stopping = true
      stopListening()
      // The pty host hangs up every PTY, and each terminal's clients get terminal:exit
      await ptyHost.stop().catch(() => undefined)
      manager.closeAll()
      devHost.closeAll()
      for (const terminalId of [...shellInbound.keys()]) dropShellInbound(terminalId)
    },
  }
}

/**
 * RUN-12's terminal metrics, read at each export: `runner_terminals{kind}` and
 * `runner_terminal_output_dropped_bytes_total` from the manager. `runner_dev_servers_started_total{result}` and
 * `runner_pty_host_restarts_total` are counted where `dev_server.start` and `pty_host.started` are logged.
 */
export function exportTerminalMetrics(registry: Pick<MetricsRegistry, 'gauge' | 'onCollect' | 'setTotal'>, terminals: Pick<RunnerTerminals, 'manager'>): void {
  registry.gauge('runner_terminals', () => {
    const stats = terminals.manager.stats()
    return [{ labels: { kind: 'shell' }, value: stats.shells }, { labels: { kind: 'task' }, value: stats.tasks }]
  })
  registry.onCollect(() => {
    registry.setTotal('runner_terminal_output_dropped_bytes_total', undefined, terminals.manager.stats().droppedOutputBytes)
  })
}

/**
 * The terminal channels on a runner without terminals (the coverage and smoke tests register the handlers only):
 * each answers `CAPABILITY_UNAVAILABLE`.
 */
export function registerUnavailableTerminalHandlers(server: RpcServer): void {
  for (const channel of [
    RPC_CHANNELS.terminal.OPEN,
    RPC_CHANNELS.terminal.WRITE,
    RPC_CHANNELS.terminal.RESIZE,
    RPC_CHANNELS.terminal.RESTART,
    RPC_CHANNELS.terminal.CLOSE,
    RPC_CHANNELS.terminal.GET_OUTPUT,
    RPC_CHANNELS.terminal.LIST,
    RPC_CHANNELS.terminal.STOP,
  ]) {
    server.handle(channel, () => {
      throw new CodedError('CAPABILITY_UNAVAILABLE', TERMINAL_NOT_SET_UP)
    })
  }
}
