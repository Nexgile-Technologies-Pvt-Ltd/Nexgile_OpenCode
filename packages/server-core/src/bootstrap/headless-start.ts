import { writeFileSync, readFileSync, unlinkSync, existsSync, readlinkSync, renameSync, linkSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { uptime as osUptime } from 'node:os'
import { join, basename } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { lockHolderMatchesLock, parseProcBootTime, parseProcStatStartTicks, parseTasklistImageName, startedAfterLock, startedAnotherTime, type LockIdentity } from './lock-identity.ts'
import { OAuthFlowStore } from '@nexgile/shared/auth'
import { ensureConfigDir, loadStoredConfig, saveConfig } from '@nexgile/shared/config'
import { ensureDefaultPermissions } from '@nexgile/shared/agent/permissions-config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { getBundledAssetsDir, setBundledAssetsRoot } from '@nexgile/shared/utils'
import { hasEnded } from '../sessions/session-manager/process-mark'
import { WsRpcServer, type WsRpcServerOptions, type WsRpcTlsOptions } from '../transport/server'
import type { EventSink, Principal, RequestContext, RequestInstrument, RpcServer } from '../transport/types'
import { createHeadlessPlatform } from '../runtime/platform-headless'
import type { PlatformServices } from '../runtime/platform'

interface ModelRefreshServiceLike {
  startAll(): void
  stopAll?(): void
}

export interface ServerBootstrapOptions<TSessionManager, THandlerDeps> {
  /** The one shared client token; required unless `authenticateToken` is given. */
  serverToken?: string
  /**
   * Per-connection token check that says who connects (the cloud runner, RUN-01): replaces the
   * shared `serverToken`. See `WsRpcServerOptions.authenticateToken`.
   */
  authenticateToken?: (token: string) => Promise<Principal | null>
  /** Refuse a WebSocket upgrade (HTTP 403), for example until the server is ready or by its Origin. */
  verifyUpgrade?: (req: import('node:http').IncomingMessage) => boolean
  /** Maximum concurrent clients (default 50). */
  maxClients?: number
  /** Which pushes a client with this principal may receive. See `WsRpcServerOptions.canReceivePush`. */
  canReceivePush?: (principal: Principal | undefined, channel: string) => boolean
  /** Checked before every request. See `WsRpcServerOptions.authorizeRequest`. */
  authorizeRequest?: (ctx: RequestContext, channel: string) => void
  /** See `WsRpcServerOptions.argumentsFor`. */
  argumentsFor?: (ctx: RequestContext, args: unknown[]) => unknown[]
  /** Metrics and spans around every request. See `WsRpcServerOptions.instrumentRequest`. */
  instrumentRequest?: (ctx: RequestContext, channel: string) => RequestInstrument | undefined
  rpcHost?: string
  rpcPort?: number
  bundledAssetsRoot?: string
  platformFactory?: () => PlatformServices
  applyPlatformToSubsystems?: (platform: PlatformServices) => void
  createSessionManager: () => TSessionManager
  createHandlerDeps: (ctx: {
    sessionManager: TSessionManager
    platform: PlatformServices
    oauthFlowStore: OAuthFlowStore
  }) => THandlerDeps
  registerAllRpcHandlers: (server: RpcServer, deps: THandlerDeps, serverCtx: ServerHandlerContext) => void
  initializeSessionManager: (sessionManager: TSessionManager) => Promise<void>
  setSessionEventSink: (sessionManager: TSessionManager, sink: EventSink) => void
  /**
   * Optional hook called right after the WS RPC server starts listening. Use
   * this to plumb the server into the SessionManager (e.g. `sm.setRpcServer(server)`)
   * so the remote-bridge code path for `client:browser:invoke` activates.
   */
  bindRpcServer?: (sessionManager: TSessionManager, server: RpcServer) => void
  initModelRefreshService: () => ModelRefreshServiceLike
  cleanupSessionManager?: (sessionManager: TSessionManager) => Promise<void> | void
  cleanupClientResources?: (clientId: string) => void
  onClientConnected?: (info: { clientId: string; webContentsId: number | null; workspaceId: string | null; capabilities: string[]; principal?: import('../transport/types').Principal }) => void
  /** Called after the server's own clean-up of a client that disconnected (RUN-08 counts the person clients). */
  onClientDisconnected?: (clientId: string) => void
  serverId?: string
  /** App version string, included in handshake_ack for client compatibility checks. */
  serverVersion?: string
  /** TLS configuration. When provided, the server listens on wss:// instead of ws://. */
  tls?: WsRpcTlsOptions
  /** Cookie-based session validator for web UI auth on WebSocket upgrade. */
  validateSessionCookie?: (cookieHeader: string | null) => Promise<boolean>
  /**
   * Optional HTTP request handler for non-WebSocket requests on the RPC port.
   * When provided, the WsRpcServer serves HTTP (e.g. WebUI) on the same port.
   */
  httpHandler?: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void
  /** Takes an upgrade request that is not for the RPC server (see `WsRpcServerOptions.takeUpgrade`). */
  takeUpgrade?: WsRpcServerOptions['takeUpgrade']
}

export interface ServerHandlerContext {
  getConnectedClientCount: () => number
  serverId: string
  startedAt: number
}

export interface ServerInstance<TSessionManager> {
  platform: PlatformServices
  sessionManager: TSessionManager
  wsServer: WsRpcServer
  oauthFlowStore: OAuthFlowStore
  host: string
  port: number
  protocol: 'ws' | 'wss'
  token: string
  /** Context for server-level RPC handlers (status, health, active sessions). */
  serverHandlerContext: ServerHandlerContext
  stop: () => Promise<void>
}

// ---------------------------------------------------------------------------
// Token entropy validation
// ---------------------------------------------------------------------------

const MIN_TOKEN_LENGTH = 16

/**
 * Reject tokens that are trivially weak. Runs at startup before the server
 * accepts connections so a bad token never reaches the wire.
 */
function validateTokenEntropy(token: string): { ok: boolean; warning?: string; error?: string } {
  if (token.length < MIN_TOKEN_LENGTH) {
    return { ok: false, error: `Token too short (${token.length} chars, minimum ${MIN_TOKEN_LENGTH}). Use a cryptographically random value.` }
  }

  // Reject single-character repeats ("aaaaaaaaaaaaaaaa")
  if (new Set(token).size === 1) {
    return { ok: false, error: 'Token has zero entropy (single repeated character).' }
  }

  // Warn (but allow) low-uniqueness tokens — fewer than 8 unique characters
  // in a 16+ char token suggests a pattern like "abcabcabc..."
  const uniqueChars = new Set(token).size
  if (uniqueChars < 8) {
    return { ok: true, warning: `Token has low entropy (${uniqueChars} unique characters). Consider using a stronger token.` }
  }

  return { ok: true }
}

/** Compared in a time that tells nothing about the token: not where the first wrong letter stands, nor how long it is. */
function isSameToken(given: string, token: string): boolean {
  const mark = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(mark(given), mark(token))
}

/**
 * Generate a cryptographically random token suitable for server auth.
 * Returns a 48-character hex string (192 bits of entropy).
 */
export function generateServerToken(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------------------
// Startup lock file
// ---------------------------------------------------------------------------

const LOCK_FILE = join(CONFIG_DIR, '.server.lock')

type LockPayload = LockIdentity

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return !hasEnded(pid)
  } catch {
    return false
  }
}

const PROCESS_PROBE_OPTS: import('node:child_process').ExecFileSyncOptionsWithStringEncoding = {
  encoding: 'utf-8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
}

/**
 * Best-effort read of a live PID's command line (POSIX) / tasklist row (Windows).
 * Returns null when it can't be inspected (process gone, permission, platform
 * quirk). Only used for LEGACY locks that predate `execName` — see
 * lockHolderLooksLikeSameServer.
 */
function describeProcessCommand(pid: number): string | null {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(programOnPath('tasklist'), ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'], PROCESS_PROBE_OPTS)
      return out.trim() || null
    }
    const out = execFileSync('ps', ['-p', String(pid), '-o', 'command='], PROCESS_PROBE_OPTS)
    return out.trim() || null
  } catch {
    return null
  }
}

/**
 * Best-effort executable name (basename) of a live PID. Windows `tasklist` can
 * only answer image names (never command lines); Linux prefers /proc/<pid>/exe
 * because `ps -o comm=` truncates to 15 chars; macOS `ps -o comm=` returns the
 * executable path. Returns null when uninspectable.
 */
function getLiveExecName(pid: number): string | null {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(programOnPath('tasklist'), ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'], PROCESS_PROBE_OPTS)
      return parseTasklistImageName(out)
    }
    if (process.platform === 'linux') {
      try {
        return basename(readlinkSync(`/proc/${pid}/exe`))
      } catch { /* EACCES/gone — fall through to ps */ }
    }
    const out = execFileSync('ps', ['-p', String(pid), '-o', 'comm='], PROCESS_PROBE_OPTS).trim()
    return out ? basename(out) : null
  } catch {
    return null
  }
}

/** When a live PID started, in clock ticks since the boot: to the hundredth of a second, where the time of day below is off by up to one. */
function getLiveStartTicks(pid: number): number | null {
  if (process.platform !== 'linux') return null
  try {
    return parseProcStatStartTicks(readFileSync(`/proc/${pid}/stat`, 'utf-8'))
  } catch {
    return null
  }
}

/**
 * When a live PID started, in ms since the epoch (Linux, from /proc: the boot time plus the process's start
 * in clock ticks, which /proc counts at 100 a second). null elsewhere or when it cannot be read.
 */
function getLiveStartTimeMs(pid: number): number | null {
  if (process.platform !== 'linux') return null
  try {
    const bootSeconds = parseProcBootTime(readFileSync('/proc/stat', 'utf-8'))
    const ticks = getLiveStartTicks(pid)
    if (bootSeconds === null || ticks === null) return null
    return bootSeconds * 1000 + ticks * 10
  } catch {
    return null
  }
}

/**
 * Whether the process currently holding the lock's PID looks like the server
 * that wrote the lock.
 *
 * After a reboot (or plain PID churn) a lock's still-alive PID can belong to an
 * unrelated process (the reported case was macOS `swcd`), and a false "already
 * running" silently and permanently bricks the app (#978). Locks record the
 * writer's executable name since 0.11.3, so the check is name-to-name; legacy
 * locks fall back to a craft-substring scan of the command line. Both fail OPEN
 * (overwrite) when the process can't be inspected — decision logic + rationale
 * live in lock-identity.ts.
 */
function lockHolderLooksLikeSameServer(lock: LockPayload): boolean {
  return lockHolderMatchesLock(
    lock,
    lock.execName ? getLiveExecName(lock.pid) : null,
    lock.execName ? null : describeProcessCommand(lock.pid)
  )
}

/**
 * Parse the lock file content. Supports both the new JSON format
 * (`{pid, startedAt}`) and the legacy plain-PID format for backwards
 * compatibility during upgrades.
 */
function parseLockContent(raw: string): LockPayload | null {
  const trimmed = raw.trim()
  // Try JSON first (new format)
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      const pid = typeof parsed.pid === 'number' ? parsed.pid : NaN
      const startedAt = typeof parsed.startedAt === 'number' ? parsed.startedAt : 0
      const execName = typeof parsed.execName === 'string' && parsed.execName ? parsed.execName : undefined
      const startTicks = typeof parsed.startTicks === 'number' ? parsed.startTicks : undefined
      if (!isNaN(pid)) return { pid, startedAt, execName, startTicks }
    } catch { /* fall through to legacy parse */ }
  }
  // Legacy format: plain PID number
  const pid = parseInt(trimmed, 10)
  if (!isNaN(pid)) return { pid, startedAt: 0 }
  return null
}

/**
 * Returns true if the lock's `startedAt` timestamp predates the most recent
 * system boot. This means the lock was written in a previous boot cycle and
 * the PID has been reused by an unrelated process.
 */
function isLockFromPreviousBoot(startedAt: number): boolean {
  if (startedAt <= 0) return false // legacy lock without timestamp — can't tell
  const bootTime = Date.now() - osUptime() * 1000
  return startedAt < bootTime
}

/** Another process holds the lock and runs: it is the engine of this computer (CLI-1), or a server for development. */
export class ServerRunningError extends Error {
  constructor(readonly pid: number) {
    super(
      `Another server instance is already running (PID ${pid}). ` +
      `If this is stale, delete ${LOCK_FILE} and retry. ` +
      `To run a parallel instance (e.g. for dev), set NEXGILE_CONFIG_DIR to a different path.`
    )
    this.name = 'ServerRunningError'
  }
}

/** How often two processes that start in the same moment look again whose lock it is. */
const LOCK_ATTEMPTS = 5

/**
 * Exported for tests (a subprocess with its own NEXGILE_CONFIG_DIR); the server calls it at start. Of several processes that start in the
 * same moment one gets the lock (two terminals opened at once, CLI-1): the file is made only where there is none, and a stale one is
 * moved away first, so that nobody removes the lock that another one just made.
 */
export function acquireServerLock(logger: Pick<PlatformServices['logger'], 'warn'>): void {
  for (let attempt = 1; ; attempt++) {
    const stale = staleLock(logger)
    if (stale !== null) moveLockAway(stale)
    const startTicks = getLiveStartTicks(process.pid)
    const payload: LockPayload = { pid: process.pid, startedAt: Date.now(), execName: basename(process.execPath), ...(startTicks !== null && { startTicks }) }
    try {
      putLock(JSON.stringify(payload))
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= LOCK_ATTEMPTS) throw error
    }
  }

  // Safety net: release the lock on unexpected exits (SIGKILL, uncaught exceptions, etc.).
  // process.on('exit') only allows synchronous code — releaseServerLock is fully sync.
  process.on('exit', () => { releaseServerLock() })
}

/** Makes the lock where there is none, with all that stands in it at once: nobody ever reads half of it. */
function putLock(content: string): void {
  const own = `${LOCK_FILE}.new.${process.pid}`
  writeFileSync(own, content, 'utf-8')
  try {
    linkSync(own, LOCK_FILE)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error
    // A file system without links
    writeFileSync(LOCK_FILE, content, { encoding: 'utf-8', flag: 'wx' })
  } finally {
    rmSync(own, { force: true })
  }
}

/** Moves the lock with this content away. One that another process wrote meanwhile goes back to its place. */
function moveLockAway(content: string): void {
  const away = `${LOCK_FILE}.${process.pid}`
  try {
    renameSync(LOCK_FILE, away)
    if (readFileSync(away, 'utf-8') !== content) linkSync(away, LOCK_FILE)
  } catch { /* another process moved it first */ }
  rmSync(away, { force: true })
}

/** What stands in a lock that nobody holds any more, or null when there is none. Throws when a server holds it. */
function staleLock(logger: Pick<PlatformServices['logger'], 'warn'>): string | null {
  let content = ''
  if (existsSync(LOCK_FILE)) {
    try {
      content = readFileSync(LOCK_FILE, 'utf-8')
      const lock = parseLockContent(content)

      if (lock) {
        // In Docker, PID 1 is reused across container restarts.
        // If the lock holds our own PID, it's stale from a previous run.
        if (lock.pid === process.pid) {
          logger.warn(`[bootstrap] Lock file holds current PID ${lock.pid} (stale from previous container lifecycle), overwriting`)
        } else if (isProcessAlive(lock.pid)) {
          // PID is alive — but is it actually from a previous boot?
          // If the lock was written before the current boot, the OS has
          // recycled the PID and the process is unrelated.
          if (isLockFromPreviousBoot(lock.startedAt)) {
            logger.warn(`[bootstrap] Lock PID ${lock.pid} is alive but lock predates current boot (stale due to PID reuse), overwriting`)
          } else if (startedAnotherTime(lock, getLiveStartTicks(lock.pid)) || startedAfterLock(lock, getLiveStartTimeMs(lock.pid))) {
            // A new container numbers its PIDs from 1 again: the lock a killed container left on the volume can
            // name a PID that one of this container's processes holds (RUN-04).
            logger.warn(`[bootstrap] Lock PID ${lock.pid} is alive but started after the lock was written (another process now has that PID), overwriting`)
          } else if (!lockHolderLooksLikeSameServer(lock)) {
            // PID is alive but the process is not the server that wrote the lock —
            // almost certainly a recycled PID (e.g. macOS swcd after a reboot).
            // Overwrite instead of throwing, which would silently and permanently
            // brick the app (#978).
            logger.warn(`[bootstrap] Lock PID ${lock.pid} is alive but is not the lock's writer (recycled PID), overwriting`)
          } else {
            throw new ServerRunningError(lock.pid)
          }
        } else {
          logger.warn(`[bootstrap] Stale lock file found (PID ${lock.pid}), overwriting`)
        }
      } else {
        logger.warn('[bootstrap] Could not parse lock file, overwriting')
      }
    } catch (err) {
      if (err instanceof ServerRunningError) throw err
      logger.warn('[bootstrap] Could not read lock file, overwriting')
    }
    return content
  }
  return null
}

/**
 * Remove the lock file if it belongs to the current process.
 * Exported so consumers (e.g. the Electron before-quit handler) can call it
 * directly without going through `instance.stop()`.
 */
export function releaseServerLock(): void {
  try {
    if (existsSync(LOCK_FILE)) {
      const lock = parseLockContent(readFileSync(LOCK_FILE, 'utf-8'))
      // Only delete if it's our lock
      if (lock && lock.pid === process.pid) {
        unlinkSync(LOCK_FILE)
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

// ---------------------------------------------------------------------------
// Config artifacts
// ---------------------------------------------------------------------------

function bootstrapConfigArtifacts(platform: PlatformServices): void {
  ensureConfigDir()
  // The commands that only read (`git log`, `ls`, …): without this file Plan and Manual ask for each of them
  ensureDefaultPermissions()
  platform.logger.info('[bootstrap] Config artifacts initialized')
}

function ensureGlobalConfigExists(platform: PlatformServices): void {
  const config = loadStoredConfig()
  if (config) {
    platform.logger.info('[bootstrap] Global config found')
    return
  }

  saveConfig({
    workspaces: [],
    activeWorkspaceId: null,
    activeSessionId: null,
  })
  platform.logger.info('[bootstrap] Initialized missing global config')
}

/**
 * The folder whose `resources/` holds the agent files: the option, else `NEXGILE_BUNDLED_ASSETS_ROOT`,
 * else the agent-resources package (FND-05); an empty value counts as unset. The package is imported
 * only when neither is given: it reads import.meta.url, which the desktop's CommonJS bundle (always
 * given a root, `__dirname`) does not have.
 */
export async function resolveBundledAssetsRoot(
  option?: string,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  return option || env.NEXGILE_BUNDLED_ASSETS_ROOT || (await import('@nexgile/agent-resources')).AGENT_RESOURCES_ROOT
}

/**
 * Said when the agent files cannot be found from `root` (FND-05): a root still set to apps/electron,
 * where they were before the move, or a mistyped one. Without them the agent has no built-in docs,
 * skills or permission defaults, so the server says so instead of starting quietly without them.
 */
export function missingAgentResourcesWarning(root: string): string | undefined {
  if (getBundledAssetsDir('docs')) return undefined
  return `[bootstrap] The agent's resources are not in ${join(root, 'resources')} (no docs folder there): `
    + 'built-in docs, skills and permission defaults will be missing. Set NEXGILE_BUNDLED_ASSETS_ROOT to the folder '
    + 'whose resources/ holds them (packages/agent-resources in a checkout), or leave it unset.'
}

export async function bootstrapServer<TSessionManager, THandlerDeps>(
  options: ServerBootstrapOptions<TSessionManager, THandlerDeps>,
): Promise<ServerInstance<TSessionManager>> {
  // With authenticateToken (the cloud runner) there is no shared token: each connection's token is checked.
  const serverToken = options.serverToken ?? (options.authenticateToken ? '' : process.env.NEXGILE_SERVER_TOKEN)
  if (!serverToken && !options.authenticateToken) {
    throw new Error('Server token is required. Pass options.serverToken or set NEXGILE_SERVER_TOKEN.')
  }

  const entropy = options.authenticateToken ? null : validateTokenEntropy(serverToken!)
  if (entropy && !entropy.ok) {
    throw new Error(`Weak server token: ${entropy.error}`)
  }

  const platform = options.platformFactory?.() ?? createHeadlessPlatform({ appVersion: options.serverVersion })

  const bundledAssetsRoot = await resolveBundledAssetsRoot(options.bundledAssetsRoot)
  setBundledAssetsRoot(bundledAssetsRoot)

  if (entropy?.warning) {
    platform.logger.warn(`[bootstrap] ${entropy.warning}`)
  }
  const resourcesWarning = missingAgentResourcesWarning(bundledAssetsRoot)
  if (resourcesWarning) platform.logger.warn(resourcesWarning)

  options.applyPlatformToSubsystems?.(platform)

  bootstrapConfigArtifacts(platform)
  ensureGlobalConfigExists(platform)
  acquireServerLock(platform.logger)

  const modelRefreshService = options.initModelRefreshService()
  const sessionManager = options.createSessionManager()

  const rpcHost = options.rpcHost ?? process.env.NEXGILE_RPC_HOST ?? '127.0.0.1'
  const rpcPortRaw = options.rpcPort ?? parseInt(process.env.NEXGILE_RPC_PORT ?? '9100', 10)
  if (!Number.isFinite(rpcPortRaw) || rpcPortRaw < 0 || rpcPortRaw > 65535) {
    throw new Error(`Invalid RPC port: ${rpcPortRaw}`)
  }
  const rpcPort = Math.trunc(rpcPortRaw)

  const wsServer = new WsRpcServer({
    host: rpcHost,
    port: rpcPort,
    requireAuth: true,
    ...(options.authenticateToken
      ? { authenticateToken: options.authenticateToken }
      : { validateToken: async (t: string) => isSameToken(t, serverToken!) }),
    validateSessionCookie: options.validateSessionCookie,
    verifyUpgrade: options.verifyUpgrade,
    maxClients: options.maxClients,
    canReceivePush: options.canReceivePush,
    authorizeRequest: options.authorizeRequest,
    argumentsFor: options.argumentsFor,
    instrumentRequest: options.instrumentRequest,
    serverId: options.serverId ?? 'headless',
    serverVersion: options.serverVersion,
    tls: options.tls,
    httpHandler: options.httpHandler,
    takeUpgrade: options.takeUpgrade,
    onClientConnected: options.onClientConnected,
    onClientDisconnected: (clientId) => {
      options.cleanupClientResources?.(clientId)
      // Best-effort: notify SM so it can drop browser-host pins for this client.
      // Duck-typed because TSessionManager is generic at the bootstrap layer.
      const smWithDisconnect = sessionManager as unknown as { onClientDisconnected?: (id: string) => void }
      if (typeof smWithDisconnect.onClientDisconnected === 'function') {
        try {
          smWithDisconnect.onClientDisconnected(clientId)
        } catch {
          // Cleanup hook failures must not break the transport.
        }
      }
      options.onClientDisconnected?.(clientId)
    },
  })

  await wsServer.listen()

  options.bindRpcServer?.(sessionManager, wsServer)

  const oauthFlowStore = new OAuthFlowStore()

  const deps = options.createHandlerDeps({
    sessionManager,
    platform,
    oauthFlowStore,
  })

  const startedAt = Date.now()
  const serverHandlerContext: ServerHandlerContext = {
    getConnectedClientCount: () => wsServer.getConnectedClientCount(),
    serverId: options.serverId ?? 'headless',
    startedAt,
  }

  options.registerAllRpcHandlers(wsServer, deps, serverHandlerContext)

  options.setSessionEventSink(sessionManager, wsServer.push.bind(wsServer))

  await options.initializeSessionManager(sessionManager)

  modelRefreshService.startAll()

  platform.logger.info(`Craft Agent server listening on ${wsServer.protocol}://${rpcHost}:${wsServer.port}`)

  let stopped = false
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true

    platform.logger.info('Shutting down...')

    // Notify connected clients before closing connections
    try {
      wsServer.push('server:shuttingDown', { to: 'all' }, {
        reason: 'shutdown',
        graceMs: 2000,
        timestamp: Date.now(),
      })
      // Brief drain period so clients receive the notification
      await new Promise(resolve => setTimeout(resolve, 2000))
    } catch (error) {
      platform.logger.error('[bootstrap] Failed to send shutdown notification:', error)
    }

    try {
      modelRefreshService.stopAll?.()
    } catch (error) {
      platform.logger.error('[bootstrap] Failed to stop model refresh service:', error)
    }

    try {
      await options.cleanupSessionManager?.(sessionManager)
    } catch (error) {
      platform.logger.error('[bootstrap] Failed to clean up session manager:', error)
    }

    try {
      wsServer.close()
    } catch (error) {
      platform.logger.error('[bootstrap] Failed to close WS server:', error)
    }

    try {
      oauthFlowStore.dispose()
    } catch (error) {
      platform.logger.error('[bootstrap] Failed to dispose OAuth flow store:', error)
    }

    releaseServerLock()
  }

  return {
    platform,
    sessionManager,
    wsServer,
    oauthFlowStore,
    host: rpcHost,
    port: wsServer.port,
    protocol: wsServer.protocol,
    token: serverToken ?? '',
    serverHandlerContext,
    stop,
  }
}

// ---------------------------------------------------------------------------
// HTTP Health Endpoint (opt-in, for load balancers / k8s probes)
// ---------------------------------------------------------------------------

export interface HealthHttpServerOptions {
  port: number
  /** Address to listen on: `NEXGILE_HEALTH_HOST`, default 127.0.0.1 (never every interface unless asked). */
  hostname?: string
  deps: { sessionManager: { getWorkspaces(): unknown[] } }
  wsServer: WsRpcServer
  platform: PlatformServices
}

/**
 * Start a minimal HTTP server for health/status probes.
 * Only starts if port > 0. Returns a cleanup function.
 */
export async function startHealthHttpServer(options: HealthHttpServerOptions): Promise<{ stop: () => void } | null> {
  if (options.port <= 0) return null

  // Dynamic import — getHealthCheck uses HandlerDeps shape
  const { getHealthCheck } = await import('../handlers/rpc/server')

  const depsLike = { sessionManager: options.deps.sessionManager } as any

  // Use Bun.serve if available, otherwise skip (Node.js/Electron doesn't need HTTP health)
  if (typeof globalThis.Bun !== 'undefined') {
    const hostname = options.hostname ?? process.env.NEXGILE_HEALTH_HOST ?? '127.0.0.1'
    const server = Bun.serve({
      hostname,
      port: options.port,
      fetch(req: Request) {
        const path = new URL(req.url).pathname
        if (path === '/health') {
          const health = getHealthCheck(depsLike)
          return Response.json(health, {
            status: health.status === 'ok' ? 200 : 503,
          })
        }
        return new Response('Not Found', { status: 404 })
      },
    })

    options.platform.logger.info(`[bootstrap] Health endpoint listening on http://${hostname}:${options.port}/health`)

    return {
      stop: () => server.stop(),
    }
  }

  return null
}
