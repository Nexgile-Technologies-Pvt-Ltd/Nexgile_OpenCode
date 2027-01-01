/**
 * The runner's language servers and debugger (RUN-13 steps 6 and 7).
 *
 * One `LspManager` and one `DebugManager` (server-core, the desktop's), served on the 4 `lsp` and 10 `debug` channels
 * with `push: 'attached'`: a folder's diagnostics and server states go only to the clients with a file of it open, a
 * debug session's state and output only to the client that started or restarted it and those that asked for its state.
 *
 * - **Language servers:** the built-in ones only (`custom: []`, until editor settings exist in the cloud): the
 *   image's `typescript-language-server` on `/usr/local/bin/node`, and the first Python server on the runner's `PATH`
 *   (the image's `pyright-langserver`; a repository's `.venv` is never searched). A repository's own TypeScript runs
 *   only when RUN-05 trusts it. Each server starts through RUN-16's launcher (`purpose: 'lsp'`: bubblewrap, process
 *   limits, no workspace secrets).
 * - **Debugger:** the debugpy adapter and the interpreter and Node.js probes start through the launcher (`purpose:
 *   'other'`), and so does a Node program, with an inbound socket of its own (RUN-17): the runner reaches its V8
 *   inspector through that socket only (`connectThroughInbound`), never through the port router's search, so another
 *   sandbox listening on the same port is never asked. Python needs no bridge: debugpy and the program share a sandbox.
 * - **Paths:** every `root` and `path` of the `lsp` channels, `debug:launchConfigs` and `debug:setBreakpoints`, and the
 *   program, working folder and breakpoint files of `debug:start`, must be absolute,
 *   written without `.` or `..` parts, and resolve (after `realpath`, or the nearest folder that exists for a file not
 *   saved yet) to a path below `NEXGILE_WORKSPACE_ROOT`, not the root itself. Anything else is refused with
 *   {@link PATH_OUTSIDE_WORKSPACE} before a server or program starts, and logged as `rpc.path_refused`.
 * - **The workspace's own folder:** a new chat works in the root, above the repositories. A server never runs there: an
 *   `lsp` call with it as `root` goes to the repository its `path` is in (`lsp:didOpen` answers which, and the editor asks
 *   for that one's state), and `debug:launchConfigs` reads each repository's launch.json.
 * - **Limits:** {@link EDITOR_LIMITS}: 2 debug sessions ({@link TOO_MANY_DEBUG_SESSIONS}), servers stopped 10 minutes
 *   after their last file closes, a document at most 5 MiB (`DOCUMENT_TOO_LARGE`), the TypeScript server's heap at
 *   2048 MiB, a program's output at most 1 MiB a second per session (then one {@link OUTPUT_TRUNCATED} line; the
 *   debugger's own lines are never dropped), and a session paused for 30 minutes with no client attached is stopped.
 * - **launch.json** `${env:NAME}` reads the commands' environment (no runner variable, token or AI key).
 * - **Logs and metrics (RUN-12):** `lsp.server_state` (language, state, reason code, a hash of the folder: never a
 *   path or a server's stderr), `debug.session` (type, result, seconds), `runner_language_servers{language}`,
 *   `runner_lsp_restarts_total{language}`, `runner_debug_sessions_total{type,result}` and `runner_debug_sessions`.
 *   Document text, program output and evaluated values are never logged.
 * - **Activity (RUN-08):** a debug session that has not ended keeps the runner busy (`debug_session`); open language
 *   servers do not.
 * - **Stop:** the runner's stop ends every server and debug session.
 *
 * A development runner without the forced sandbox (no launcher) starts them as the desktop does.
 */
import { createHash } from 'node:crypto'
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path'
import type { Duplex } from 'node:stream'
import { isFolderTrusted } from '@nexgile/shared/config'
import {
  CodedError,
  RPC_CHANNELS,
  type DebugLaunchConfig,
  type DebugLaunchConfigsResult,
  type DebugOutput,
  type DebugSessionState,
  type DebugStartRequest,
  type LspAnswer,
  type LspAskRequest,
  type LspOpenResult,
  type LspRootState,
  type LspServerStatus,
  type LspTextDocument,
} from '@nexgile/shared/protocol'
import { getCommandLauncher, type CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { withoutDeniedEnv } from '@nexgile/shared/sandbox/command-env'
import { connectCdp } from '@nexgile/server-core/debug/cdp-connection'
import { createAdapterFactory, type AdapterFactory } from '@nexgile/server-core/debug/adapters'
import { DebugManager } from '@nexgile/server-core/debug/debug-manager'
import { readLaunchConfigs } from '@nexgile/server-core/debug/launch-configs'
import type { NodeAdapterDeps } from '@nexgile/server-core/debug/node-adapter'
import { findOnPath } from '@nexgile/server-core/debug/runtimes'
import { connectThroughInbound } from '@nexgile/server-core/dev-servers/port-router'
import { HANDLED_CHANNELS as DEBUG_CHANNELS, registerDebugHandlers, type DebugHandlerManager, type DebugHandlers } from '@nexgile/server-core/handlers/rpc/debug'
import { HANDLED_CHANNELS as LSP_CHANNELS, registerLspHandlers, type LspHandlerManager, type LspHandlers } from '@nexgile/server-core/handlers/rpc/lsp'
import { workTreesBelow } from '@nexgile/server-core/services/coding-repos/discover'
import { LspManager, type LspManagerOptions } from '@nexgile/server-core/lsp/lsp-manager'
import { findPackageDir, PYTHON_SERVER_ID, resolveServerSpecs, TYPESCRIPT_SERVER_ID } from '@nexgile/server-core/lsp/servers'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { logEvent, type LogLevel, type RunnerLogEvent } from './log.ts'
import type { MetricsRegistry } from './telemetry/metrics.ts'

/** What a path outside the workspace is refused with. */
export const PATH_OUTSIDE_WORKSPACE = 'This path is outside the workspace.'
/** What a third debug session is refused with. */
export const TOO_MANY_DEBUG_SESSIONS = 'Two debug sessions are already running. Stop one first.'
/** The line that stands for a program's output dropped over the limit. */
export const OUTPUT_TRUNCATED = '[output truncated]\n'
/** What the `lsp` and `debug` channels answer on a runner without these services (the coverage and smoke tests). */
export const EDITOR_SERVICES_NOT_SET_UP = 'The language servers and debugger are not set up on this runner.'
/** Where the runner's Node.js is (RUN-07's image, `/opt/node` linked here). */
export const RUNNER_NODE = '/usr/local/bin/node'

export interface EditorLimits {
  /** Debug sessions that have not ended, at once. */
  debugSessions: number
  /** How long a language server runs after its folder's last file closes (ms). */
  lspIdleStopMs: number
  /** The largest document a language server gets (bytes of UTF-8). */
  maxDocumentBytes: number
  /** The TypeScript server's heap (MiB). */
  maxTsServerMemory: number
  /** A debug session's program output pushed per second (bytes of UTF-8). */
  debugOutputBytesPerSecond: number
  /** A session paused this long with no client attached is stopped (ms). */
  pausedUnattendedMs: number
}

/** The limits of step 7. */
export const EDITOR_LIMITS: Readonly<EditorLimits> = Object.freeze({
  debugSessions: 2,
  lspIdleStopMs: 10 * 60_000,
  maxDocumentBytes: 5 * 1024 * 1024,
  maxTsServerMemory: 2048,
  debugOutputBytesPerSecond: 1024 * 1024,
  pausedUnattendedMs: 30 * 60_000,
})

/** How often a paused session is looked at for the 30-minute limit. */
export const PAUSED_SWEEP_MS = 60_000

export type EditorLog = (event: RunnerLogEvent, fields: Record<string, unknown>, level?: LogLevel) => void

export interface RunnerEditorServicesOptions {
  /** `NEXGILE_WORKSPACE_ROOT`: every path must be below it. */
  workspaceRoot: string
  /** RUN-16's launcher (default: the one the runner set, `getCommandLauncher`); null on a development runner. */
  launcher?: () => CommandLauncher | null
  /** The runner's environment: `PATH` for the Python servers, and launch.json's `${env:…}` once filtered. */
  env?: () => Readonly<Record<string, string | undefined>>
  /** Where the image's packages are found from (`findPackageDir`; default this folder, which reaches `/app/node_modules`). */
  packageRoots?: readonly string[]
  /** The Node.js the TypeScript server runs on (default {@link RUNNER_NODE}, else `node` on `PATH`); null: none. */
  nodeCommand?: string | null
  /** RUN-05's trust (default the engine's `isFolderTrusted`). */
  isFolderTrusted?: (root: string) => boolean
  limits?: Partial<EditorLimits>
  now?: () => number
  /** How often paused sessions are looked at (default {@link PAUSED_SWEEP_MS}; 0: never, tests call `sweep`). */
  sweepEveryMs?: number
  /** RUN-17: a stream to a port through one inbound socket (default the port router's). */
  connectInbound?: (socketPath: string, port: number) => Promise<Duplex>
  /** Tests: the adapters (default server-core's, with the runner's Node program start). */
  createAdapter?: AdapterFactory
  /** Tests: more language server options (a spawn, the initialize timeout). */
  lsp?: Partial<Omit<LspManagerOptions, 'resolveServers'>>
  log?: EditorLog
}

export interface RunnerEditorServices {
  readonly lsp: LspManager
  readonly debug: DebugManager
  /** Registers the 4 `lsp` and 10 `debug` channels with `push: 'attached'` and the path checks (once per server). */
  register(server: RpcServer): { lsp: LspHandlers; debug: DebugHandlers }
  /** RUN-08's `debug_session`: debug sessions that have not ended. */
  liveDebugSessions(): number
  /** `runner_language_servers{language}`: servers starting or running, by language. */
  languageServers(): Record<'typescript' | 'python' | 'other', number>
  /** Stops the sessions paused past the limit with no client attached; how many it stopped. */
  sweep(): Promise<number>
  /** The runner's stop: every language server and debug session ends. */
  shutdown(): Promise<void>
}

/** The environment as the launcher takes it: only set variables. */
function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (typeof value === 'string') out[name] = value
  return out
}

function isInside(path: string, root: string): boolean {
  // The OS separator: realpath gives C:\…\repo on Windows (DSK-06), / in the runner image
  return path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)
}

/** The real path of `path`, or of its nearest folder that exists with the rest appended (a file not saved yet). */
async function realOrNearest(path: string): Promise<string> {
  const rest: string[] = []
  let current = path
  for (;;) {
    try {
      const real = await realpath(current)
      return rest.length > 0 ? join(real, ...rest.reverse()) : real
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
      const parent = dirname(current)
      if (parent === current) return path
      rest.push(basename(current))
      current = parent
    }
  }
}

/**
 * Whether `value` is a path below `workspaceRoot` (step 7): absolute, already normal (no `.` or `..` part, no doubled
 * slash), and below the root's real path once links are followed, never the root itself.
 */
export async function isWorkspacePath(value: unknown, workspaceRoot: string): Promise<boolean> {
  if (typeof value !== 'string' || !value || value.includes('\0') || !isAbsolute(value)) return false
  const trimmed = value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value
  if (normalize(trimmed) !== trimmed) return false
  let root: string
  try {
    root = await realpath(workspaceRoot)
  } catch {
    return false
  }
  try {
    return isInside(await realOrNearest(trimmed), root)
  } catch {
    return false
  }
}

/** What a client says about its open documents: these calls are taken in the order they came. */
const DOCUMENT_CHANNELS: ReadonlySet<string> = new Set([RPC_CHANNELS.lsp.DID_OPEN, RPC_CHANNELS.lsp.DID_CHANGE, RPC_CHANNELS.lsp.DID_CLOSE, RPC_CHANNELS.lsp.DID_SAVE])

/** Whether `value` names the workspace's own folder. */
async function isWorkspaceRoot(value: unknown, workspaceRoot: string): Promise<boolean> {
  if (typeof value !== 'string' || !isAbsolute(value)) return false
  const trimmed = value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value
  if (trimmed === workspaceRoot) return true
  if (normalize(trimmed) !== trimmed) return false
  try {
    return await realpath(trimmed) === await realpath(workspaceRoot)
  } catch {
    return false
  }
}

/** The repository below `workspaceRoot` that `path` is in: its nearest folder with a `.git`. Null: it is in none. */
export async function repositoryOf(path: unknown, workspaceRoot: string): Promise<string | null> {
  if (typeof path !== 'string' || !(await isWorkspacePath(path, workspaceRoot))) return null
  const root = await realpath(workspaceRoot)
  for (let folder = dirname(await realOrNearest(path)); isInside(folder, root); folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder
  }
  return null
}

/** The paths a call names, by channel (null: the channel names none). */
export function pathsOfCall(channel: string, args: unknown[]): unknown[] | null {
  const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {})
  switch (channel) {
    case RPC_CHANNELS.lsp.DID_OPEN: {
      const document = record(args[0]) as Partial<LspTextDocument>
      return [document.root, document.path]
    }
    case RPC_CHANNELS.lsp.DID_CHANGE:
    case RPC_CHANNELS.lsp.DID_CLOSE:
      return [args[0], args[1]]
    case RPC_CHANNELS.lsp.ASK: {
      const request = record(args[0]) as Partial<LspAskRequest>
      return [request.root, request.path]
    }
    case RPC_CHANNELS.lsp.DID_SAVE:
      return [args[0], ...(Array.isArray(args[1]) ? args[1] as unknown[] : [args[1]])]
    case RPC_CHANNELS.lsp.GET_STATE:
    case RPC_CHANNELS.debug.LAUNCH_CONFIGS:
      return [args[0]]
    case RPC_CHANNELS.debug.SET_BREAKPOINTS:
      return [args[1]]
    case RPC_CHANNELS.debug.START: {
      const request = record(args[1]) as Partial<DebugStartRequest>
      const config = record(request.config) as Partial<DebugLaunchConfig>
      const program = config.program as unknown
      // No program: the manager answers "Nothing to debug" before anything runs
      if (program === undefined || program === null || program === '') return []
      if (typeof program !== 'string') return [program]
      // Where the program runs: its cwd, else the program's folder (the adapters' default)
      const cwd = config.cwd || dirname(program)
      return [program, cwd, ...Object.keys(record(request.breakpoints))]
    }
    default:
      return null
  }
}

/** A short hash of a folder for the logs (never the path). */
export function rootHash(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 12)
}

/** The metrics' language of a server. */
export function languageOf(serverId: string): 'typescript' | 'python' | 'other' {
  return serverId === TYPESCRIPT_SERVER_ID ? 'typescript' : serverId === PYTHON_SERVER_ID ? 'python' : 'other'
}

/** Why a server failed, as a code: never its stderr, which can quote a path inside the repository. */
export function stateReason(status: Pick<LspServerStatus, 'state' | 'error'>): string | null {
  if (status.state !== 'error') return null
  const error = status.error ?? ''
  const exited = /language server exited \((?:code )?([A-Za-z0-9]+)\)/.exec(error)
  if (exited) return /^\d+$/.test(exited[1]!) ? `exited_code_${exited[1]}` : `exited_${exited[1]!.toLowerCase()}`
  if (/^No Python language server was found|is missing from this installation|^Node\.js was not found/.test(error)) return 'unavailable'
  if (/ was not found$/.test(error)) return 'not_found'
  if (/did not answer .* in time|timed out|timeout/i.test(error)) return 'timeout'
  return 'error'
}

interface SessionRecord {
  type: DebugLaunchConfig['type']
  startedAt: number
  phase: 'starting' | 'live' | 'done'
  endResult?: 'stopped_unattended'
}

export function createRunnerEditorServices(options: RunnerEditorServicesOptions): RunnerEditorServices {
  const log: EditorLog = options.log ?? ((event, fields, level) => logEvent(event, fields, level))
  const now = options.now ?? Date.now
  const launcher = options.launcher ?? getCommandLauncher
  const env = options.env ?? (() => process.env)
  const limits: EditorLimits = { ...EDITOR_LIMITS, ...options.limits }
  const trusted = options.isFolderTrusted ?? (root => isFolderTrusted(root))
  const packageRoots = options.packageRoots ?? [import.meta.dir]
  const connectInbound = options.connectInbound ?? ((socket, port) => connectThroughInbound(socket, port))
  const nodeCommand = options.nodeCommand !== undefined
    ? options.nodeCommand
    : existsSync(RUNNER_NODE) ? RUNNER_NODE : findOnPath('node', env())
  const { workspaceRoot } = options
  let stopping = false

  // ── Language servers ─────────────────────────────────────────────

  const lsp = new LspManager({
    ...options.lsp,
    resolveServers: () => resolveServerSpecs({
      enabled: true,
      // Custom servers come from editor settings, which the cloud does not have yet
      custom: [],
      findPackage: name => findPackageDir(name, packageRoots),
      nodeRuntime: nodeCommand ? { command: nodeCommand, env: {} } : null,
      // The runner's PATH only: a repository's .venv/bin is never on it
      findOnPath: command => findOnPath(command, env()),
      isFolderTrusted: root => trusted(root),
      maxTsServerMemory: limits.maxTsServerMemory,
    }),
    idleStopMs: limits.lspIdleStopMs,
    maxDocumentBytes: limits.maxDocumentBytes,
  })

  /** root + server id -> the last state, for the gauge and the restarts */
  const serverStates = new Map<string, LspServerStatus['state']>()

  const serverStatus = (status: LspServerStatus): void => {
    const serverKey = `${status.root}\u0000${status.serverId}`
    const previous = serverStates.get(serverKey)
    if (previous === status.state) return
    serverStates.set(serverKey, status.state)
    const language = languageOf(status.serverId)
    // A start after a failure is a restart (a crash loop shows here, often out of memory)
    const restart = status.state === 'starting' && previous === 'error'
    const reason = stateReason(status)
    log('lsp.server_state', { language, state: status.state, ...(reason ? { reason } : {}), rootHash: rootHash(status.root), ...(restart ? { restart: true } : {}) }, status.state === 'error' ? 'warn' : 'info')
  }

  const lspManager: LspHandlerManager = {
    setEvents: events => lsp.setEvents({
      onDiagnostics: diagnostics => events.onDiagnostics(diagnostics),
      onStatus: (status) => {
        serverStatus(status)
        events.onStatus(status)
      },
    }),
    didOpen: (clientId, document) => {
      if (stopping) throw new Error('The runner is stopping.')
      return lsp.didOpen(clientId, document)
    },
    didChange: (clientId, root, path, version, changes) => lsp.didChange(clientId, root, path, version, changes),
    didClose: (clientId, root, path) => lsp.didClose(clientId, root, path),
    getState: root => lsp.getState(root),
    ask: request => lsp.ask(request),
    didSave: (root, paths) => lsp.didSave(root, paths),
    releaseClient: clientId => lsp.releaseClient(clientId),
  }

  // ── Debugger ─────────────────────────────────────────────────────

  let inboundIds = 0
  /** The runner's start of a Node program: through the launcher with an inbound socket, its inspector through it. */
  const nodeAdapterDeps = (): NodeAdapterDeps => {
    let socket: string | null = null
    return {
      spawn: async (command, args, spawnOptions) => {
        const launch = launcher()
        if (!launch) return nodeSpawn(command, args, { cwd: spawnOptions.cwd, env: spawnOptions.env, stdio: ['ignore', 'pipe', 'pipe'] })
        inboundIds += 1
        const plan = await launch({
          command,
          args,
          cwd: spawnOptions.cwd ?? workspaceRoot,
          env: definedEnv(spawnOptions.env),
          purpose: 'other',
          inbound: { id: `debug-${inboundIds}` },
        })
        if (!plan.inboundSocket) throw new Error('The debugger cannot reach the program: its sandbox has no inbound socket.')
        socket = plan.inboundSocket
        return nodeSpawn(plan.file, plan.args, { cwd: spawnOptions.cwd, env: plan.env, stdio: ['ignore', 'pipe', 'pipe'] })
      },
      connect: async (url) => {
        const through = socket
        if (!through) return connectCdp(url)
        const port = Number(new URL(url).port)
        // The program's own socket only: another sandbox on the same port is never asked
        return connectCdp(url, { createConnection: () => connectInbound(through, port) })
      },
    }
  }

  // The launcher is read at each start: the runner sets it after these services are made
  const createAdapter: AdapterFactory = options.createAdapter
    ?? (config => createAdapterFactory({ launcher: launcher(), nodeAdapterDeps: () => nodeAdapterDeps() })(config))
  const debug = new DebugManager(createAdapter)

  const records = new Map<string, SessionRecord>()
  const statuses = new Map<string, DebugSessionState['status']>()
  const pausedSince = new Map<string, number>()
  /** Keys whose start runs now (counted against the limit before their first state) */
  const reserved = new Set<string>()
  /** key -> the second the output window started, the bytes pushed in it and whether the truncation line went */
  const windows = new Map<string, { start: number; bytes: number; truncated: boolean }>()
  let debugHandlers: DebugHandlers | null = null

  const liveKeys = (): Set<string> => {
    const keys = new Set(reserved)
    for (const [key, status] of statuses) if (status !== 'terminated') keys.add(key)
    return keys
  }

  const ended = (record: SessionRecord): void => {
    if (record.phase !== 'live') return
    record.phase = 'done'
    log('debug.session', { type: record.type, result: record.endResult ?? 'ended', seconds: Math.max(0, Math.round((now() - record.startedAt) / 1000)) })
  }

  /** Program output over the limit: dropped, with one truncation line per second. The debugger's own lines pass. */
  const admitOutput = (key: string, output: DebugOutput): DebugOutput | null => {
    if (output.category !== 'stdout' && output.category !== 'stderr') return output
    const at = now()
    let window = windows.get(key)
    if (!window || at - window.start >= 1000) {
      window = { start: at, bytes: 0, truncated: false }
      windows.set(key, window)
    }
    const bytes = Buffer.byteLength(output.text, 'utf8')
    if (window.bytes + bytes <= limits.debugOutputBytesPerSecond) {
      window.bytes += bytes
      return output
    }
    if (window.truncated) return null
    window.truncated = true
    return { category: 'console', text: OUTPUT_TRUNCATED }
  }

  /** A start or restart of `key`'s session: the limit, the record and the `debug.session` lines around `begin`. */
  const start = async <T extends DebugSessionState | null>(key: string, config: Partial<DebugLaunchConfig> | null | undefined, begin: () => Promise<T>): Promise<T> => {
    if (stopping) throw new Error('The runner is stopping.')
    const type = config?.type === 'python' ? 'python' : 'node'
    const others = liveKeys()
    others.delete(key)
    if (others.size >= limits.debugSessions) {
      log('debug.session', { type, result: 'refused', reason: 'limit' }, 'warn')
      throw new Error(TOO_MANY_DEBUG_SESSIONS)
    }
    const previous = records.get(key)
    if (previous) ended(previous)
    const record: SessionRecord = { type, startedAt: now(), phase: 'starting' }
    records.set(key, record)
    reserved.add(key)
    windows.delete(key)
    try {
      const state = await begin()
      if (!state) {
        record.phase = 'done'
        return state
      }
      if (state.status === 'terminated' && state.error) {
        record.phase = 'done'
        log('debug.session', { type, result: 'failed' }, 'warn')
      } else {
        record.phase = 'live'
        log('debug.session', { type, result: 'started' })
        if (state.status === 'terminated') ended(record)
      }
      return state
    } catch (error) {
      record.phase = 'done'
      log('debug.session', { type, result: 'failed' }, 'warn')
      throw error
    } finally {
      reserved.delete(key)
    }
  }

  const debugManager: DebugHandlerManager = {
    setEvents: events => debug.setEvents({
      onState: (state) => {
        statuses.set(state.key, state.status)
        if (state.status === 'stopped') {
          if (!pausedSince.has(state.key)) pausedSince.set(state.key, now())
        } else {
          pausedSince.delete(state.key)
        }
        if (state.status === 'terminated') {
          windows.delete(state.key)
          const record = records.get(state.key)
          if (record) ended(record)
        }
        events.onState(state)
      },
      onOutput: (key, output) => {
        const admitted = admitOutput(key, output)
        if (admitted) events.onOutput(key, admitted)
      },
    }),
    start: (key, request) => start(key, request?.config, () => debug.start(key, request)),
    restart: async (key) => {
      const current = debug.getState(key)
      if (!current) return null
      return start(key, current.config, () => debug.restart(key))
    },
    stop: key => debug.stop(key),
    getState: key => debug.getState(key),
    command: (key, command) => debug.command(key, command),
    setBreakpoints: (key, path, breakpoints) => debug.setBreakpoints(key, path, breakpoints),
    scopes: (key, frameId) => debug.scopes(key, frameId),
    variables: (key, ref) => debug.variables(key, ref),
    evaluate: (key, expression, frameId) => debug.evaluate(key, expression, frameId),
  }

  const sweep = async (): Promise<number> => {
    const at = now()
    let count = 0
    for (const [key, since] of [...pausedSince]) {
      if (at - since < limits.pausedUnattendedMs) continue
      if ((debugHandlers?.attachedClients(key).length ?? 0) > 0) continue
      pausedSince.delete(key)
      const record = records.get(key)
      if (record) record.endResult = 'stopped_unattended'
      await debug.stop(key).catch(() => undefined)
      count++
    }
    return count
  }
  const sweepEveryMs = options.sweepEveryMs ?? PAUSED_SWEEP_MS
  const sweeper = sweepEveryMs > 0 ? setInterval(() => { void sweep() }, sweepEveryMs) : null
  sweeper?.unref?.()

  // ── Handlers ─────────────────────────────────────────────────────

  const subOf = (ctx: RequestContext): string | null => ctx.principal?.sub ?? null

  /** An `lsp` call that names the workspace's own folder, with the file's repository in its place. */
  const atRepository = async (channel: string, args: unknown[]): Promise<{ args: unknown[]; repository: string | null }> => {
    if (channel === RPC_CHANNELS.lsp.DID_OPEN || channel === RPC_CHANNELS.lsp.ASK) {
      const document = args[0] as Partial<LspTextDocument | LspAskRequest> | null | undefined
      if (!(await isWorkspaceRoot(document?.root, workspaceRoot))) return { args, repository: null }
      const repository = await repositoryOf(document?.path, workspaceRoot)
      return repository ? { args: [{ ...document, root: repository }, ...args.slice(1)], repository } : { args, repository }
    }
    if (channel === RPC_CHANNELS.lsp.DID_CHANGE || channel === RPC_CHANNELS.lsp.DID_CLOSE || channel === RPC_CHANNELS.lsp.DID_SAVE) {
      const path = channel === RPC_CHANNELS.lsp.DID_SAVE && Array.isArray(args[1]) ? (args[1] as unknown[])[0] : args[1]
      const repository = await isWorkspaceRoot(args[0], workspaceRoot) ? await repositoryOf(path, workspaceRoot) : null
      return { args: repository ? [repository, ...args.slice(1)] : args, repository }
    }
    return { args, repository: null }
  }

  /** A client's last document call. The path checks take different times, and a close must not overtake an open. */
  const lastDocumentCall = new Map<string, Promise<unknown>>()
  const inOrder = <T>(clientId: string, call: () => Promise<T>): Promise<T> => {
    const answer = (lastDocumentCall.get(clientId) ?? Promise.resolve()).then(call)
    const done = answer.catch(() => undefined).then(() => {
      if (lastDocumentCall.get(clientId) === done) lastDocumentCall.delete(clientId)
    })
    lastDocumentCall.set(clientId, done)
    return answer
  }

  /** A server's answer without the places nobody can open here (the image's own libraries); it changes files of the workspace only. */
  const insideWorkspace = async (answer: LspAnswer): Promise<LspAnswer> => {
    const inside = new Map<string, boolean>()
    for (const { path } of [...(answer.places ?? []), ...(answer.files ?? [])]) {
      if (!inside.has(path)) inside.set(path, await isWorkspacePath(path, workspaceRoot))
    }
    if (answer.files?.some(file => !inside.get(file.path))) return { error: PATH_OUTSIDE_WORKSPACE }
    return answer.places ? { ...answer, places: answer.places.filter(place => inside.get(place.path)) } : answer
  }

  /** The path check of step 7 in front of each channel that names a path. */
  const wrapHandler = (channel: string, handler: HandlerFn): HandlerFn => {
    if (pathsOfCall(channel, []) === null) return handler
    const checked: HandlerFn = async (ctx, ...given: unknown[]) => {
      if (channel === RPC_CHANNELS.lsp.GET_STATE && await isWorkspaceRoot(given[0], workspaceRoot)) {
        return { servers: [], diagnostics: [] } satisfies LspRootState
      }
      if (channel === RPC_CHANNELS.debug.LAUNCH_CONFIGS && await isWorkspaceRoot(given[0], workspaceRoot)) return allLaunchConfigs()
      const { args, repository } = await atRepository(channel, given)
      for (const value of pathsOfCall(channel, args) ?? []) {
        if (!(await isWorkspacePath(value, workspaceRoot))) {
          log('rpc.path_refused', { channel, sub: subOf(ctx) }, 'warn')
          throw new Error(PATH_OUTSIDE_WORKSPACE)
        }
      }
      if (channel === RPC_CHANNELS.lsp.ASK) return insideWorkspace(await handler(ctx, ...args) as LspAnswer)
      if (channel !== RPC_CHANNELS.lsp.DID_OPEN || !repository) return handler(ctx, ...args)
      return { ...(await handler(ctx, ...args) as LspOpenResult), root: repository }
    }
    return DOCUMENT_CHANNELS.has(channel) ? (ctx, ...args) => inOrder(ctx.clientId, async () => checked(ctx, ...args)) : checked
  }

  // launch.json's ${env:NAME}: the commands' environment, never the runner's own variables
  const launchConfigs = (root: string) => readLaunchConfigs(root, withoutDeniedEnv(env()))

  /** Every repository's launch configurations, named with their repository when more than one has some. */
  const allLaunchConfigs = async (): Promise<DebugLaunchConfigsResult> => {
    const root = await realpath(workspaceRoot)
    const found = await Promise.all((await workTreesBelow(root)).map(async folder => ({ name: folder.slice(root.length + 1).replaceAll(sep, '/'), ...(await launchConfigs(folder)) })))
    const filled = found.filter(each => each.configs.length > 0)
    const configs = filled.flatMap(each => (filled.length > 1 ? each.configs.map(config => ({ ...config, name: `${config.name} (${each.name})` })) : each.configs))
    const failed = found.find(each => each.error)
    const skipped = found.flatMap(each => each.skipped ?? [])
    return { configs, ...(skipped.length > 0 ? { skipped } : {}), ...(failed ? { error: `${failed.name}: ${failed.error}` } : {}) }
  }

  return {
    lsp,
    debug,
    register(server) {
      const wrapped = new Proxy(server, {
        get(target, property, receiver) {
          if (property === 'handle') return (channel: string, handler: HandlerFn) => target.handle(channel, wrapHandler(channel, handler))
          const value = Reflect.get(target, property, receiver) as unknown
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
        },
      })
      const lspHandlers = registerLspHandlers(wrapped, { manager: lspManager, push: 'attached' })
      debugHandlers = registerDebugHandlers(wrapped, { manager: debugManager, launchConfigs, push: 'attached' })
      return { lsp: lspHandlers, debug: debugHandlers }
    },
    liveDebugSessions() {
      let count = 0
      for (const status of statuses.values()) if (status !== 'terminated') count++
      return count
    },
    languageServers() {
      const counts = { typescript: 0, python: 0, other: 0 }
      for (const [serverKey, state] of serverStates) {
        if (state !== 'starting' && state !== 'running') continue
        counts[languageOf(serverKey.slice(serverKey.indexOf('\u0000') + 1))]++
      }
      return counts
    },
    sweep,
    async shutdown() {
      if (stopping) return
      stopping = true
      if (sweeper) clearInterval(sweeper)
      await Promise.all([lsp.stopAll(), debug.stopAll()])
      // The manager forgets its servers before they stop, so their last state is said here
      for (const [serverKey, state] of [...serverStates]) {
        if (state !== 'starting' && state !== 'running') continue
        const [root, serverId] = serverKey.split('\u0000') as [string, string]
        serverStatus({ root, serverId, name: serverId, state: 'stopped', languages: [] })
      }
    },
  }
}

/**
 * RUN-12's editor metrics, read at each export: `runner_language_servers{language}` and `runner_debug_sessions`.
 * `runner_lsp_restarts_total{language}` and `runner_debug_sessions_total{type,result}` are counted where
 * `lsp.server_state` and `debug.session` are logged.
 */
export function exportEditorMetrics(registry: Pick<MetricsRegistry, 'gauge'>, services: Pick<RunnerEditorServices, 'languageServers' | 'liveDebugSessions'>): void {
  registry.gauge('runner_language_servers', () => {
    const counts = services.languageServers()
    return (Object.keys(counts) as Array<keyof typeof counts>).map(language => ({ labels: { language }, value: counts[language] }))
  })
  registry.gauge('runner_debug_sessions', () => services.liveDebugSessions())
}

/**
 * The `lsp` and `debug` channels on a runner without these services (the coverage and smoke tests register the
 * handlers only): each answers `CAPABILITY_UNAVAILABLE`.
 */
export function registerUnavailableEditorHandlers(server: RpcServer): void {
  for (const channel of [...LSP_CHANNELS, ...DEBUG_CHANNELS]) {
    server.handle(channel, () => {
      throw new CodedError('CAPABILITY_UNAVAILABLE', EDITOR_SERVICES_NOT_SET_UP)
    })
  }
}
