#!/usr/bin/env bun
/**
 * @nexgile/cloud-runner: the agent engine of one cloud workspace (RUN-01).
 *
 * Boots `packages/server-core` headless with the core RPC handlers (as `packages/server` does), from
 * what the platform gives it (README.md, "Runner contract"):
 * 1. read and check the configuration (exit 78 naming the variable), refuse root in platform mode;
 * 2. create the config, home and workspace folders (0700), read the token files once and remove
 *    every token variable from the environment;
 * 3. start `/health` and `/ready` on their own port (503 until the engine is ready);
 * 4. load the engine with dynamic imports, so `CONFIG_DIR` resolves to `NEXGILE_CONFIG_DIR`, and start
 *    the WebSocket server with per-connection tokens (`authenticateToken`), upgrades refused until
 *    ready or from an Origin outside the allow list, and the platform-caller checks;
 * 5. stop gracefully on SIGTERM or SIGINT within `NEXGILE_RUNNER_SHUTDOWN_MS`.
 * It never prints a token, the dev token or the runner credential.
 *
 * Run it from apps/cloud-runner (`bun run dev` or `bun run start`): Bun reads `bunfig.toml` only from
 * the working folder, so the root one's network-interceptor preload does not patch the runner itself.
 */
import { accessSync, constants, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { EXIT_CONFIG, loadRunnerConfigOrExit, REPO_ROOT, type RunnerConfig } from './config.ts'
import { createTokenVerifierHandle } from './auth.ts'
import { createDiskWatch, STATUS_CHANGED_PUSH, type DiskState } from './disk-watch.ts'
import { configureEventsOutbox } from './events-outbox.ts'
import { isReadyForUpgrades, registerReadinessCheck, runnerState, startHealthServer } from './health.ts'
import { logEvent } from './log.ts'
import { commandLimits, commandWrapper, NPROC_ENV, readNprocHardLimit, readPidsMax, readProcessLimits } from './process-limits.ts'
import { createPlatformApi } from './platform-api.ts'
import { setRunnerContext } from './runner-context.ts'
import { readRunnerSecrets, RunnerSecretError, scrubSecretEnv } from './secrets.ts'
import { createShutdown, installSignalHandlers } from './shutdown.ts'
import { buildToolEnv, seedUvCache, TOOL_ENV_UNSET, toolBinBase } from './tool-env.ts'

// Bun ends the process on an unhandled rejection; an aborted agent subprocess can cause one.
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason)
  console.error(`[runner] Unhandled rejection (caught, not crashing): ${msg}`)
})

function fail(line: string, code = EXIT_CONFIG): never {
  console.error(line)
  process.exit(code)
}

// 1. Configuration.
const cfg: RunnerConfig = loadRunnerConfigOrExit(process.env)
if (cfg.mode === 'platform' && process.getuid?.() === 0) fail('the runner must not run as root')

const version = process.env.NEXGILE_VERSION || readVersion()
logEvent('runner.start', {
  mode: cfg.mode,
  environment: cfg.environment,
  workspaceId: cfg.workspaceId,
  runnerId: cfg.runnerId,
  version,
  workingFolder: process.cwd(),
  pid: process.pid,
})
for (const warning of cfg.warnings) logEvent('runner.config_warning', { warning }, 'warn')

// 2. Folders and secrets.
for (const [name, dir] of [['NEXGILE_CONFIG_DIR', cfg.configDir], ['HOME', cfg.homeDir], ['NEXGILE_WORKSPACE_ROOT', cfg.workspaceRoot]] as const) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    accessSync(dir, constants.W_OK)
  } catch {
    fail(`${name}: the folder cannot be created or written (is the volume mounted?)`)
  }
}

let secrets: ReturnType<typeof readRunnerSecrets> = {}
try {
  secrets = readRunnerSecrets(cfg)
} catch (error) {
  if (error instanceof RunnerSecretError) fail(error.message)
  throw error
}
let bootstrapToken = secrets.bootstrapToken
scrubSecretEnv(process.env)

process.env.NEXGILE_CONFIG_DIR = cfg.configDir
process.env.HOME = cfg.homeDir
process.env.NEXGILE_WORKSPACE_ROOT = cfg.workspaceRoot
process.env.NEXGILE_BUNDLED_ASSETS_ROOT = cfg.bundledAssetsRoot
process.env.NEXGILE_VERSION = version
const toolEnv = buildToolEnv(
  {
    resourcesBase: cfg.bundledAssetsRoot,
    binBase: toolBinBase(cfg.bundledAssetsRoot, REPO_ROOT),
    appRoot: REPO_ROOT,
    version,
    platformKey: `${process.platform}-${process.arch}`,
  },
  process.env,
  (binary, detail) => logEvent('runner.tool_env', { missing: binary, detail }, 'warn'),
)
Object.assign(process.env, toolEnv)
for (const name of TOOL_ENV_UNSET) delete process.env[name]
// The image's cached Python packages for the document tools, copied to the volume on its first start (RUN-02).
const uvCache = seedUvCache(process.env)
if (uvCache.seeded) logEvent('runner.uv_cache', { seeded: true, ms: uvCache.ms, ...(uvCache.replaced ? { replaced: true } : {}) })
else if (uvCache.reason === 'seed_missing' || uvCache.reason === 'failed') {
  logEvent('runner.uv_cache', { seeded: false, reason: uvCache.reason, detail: uvCache.detail, effect: 'the document tools download their packages on first use' }, 'warn')
}

// Process controls for what the engine starts (RUN-09 step 5): nice 10, OOM score 1000 and a process cap
// that leaves the runner 256 PIDs, through limit-run in front of the agent's subprocess, hooks and MCP servers.
const pidsMax = readPidsMax()
const limits = commandLimits(pidsMax.value, readNprocHardLimit())
process.env[NPROC_ENV] = String(limits.nproc)
const wrapper = commandWrapper(limits)
if (wrapper.argv) {
  const { setChildCommandWrapper } = await import('@nexgile/shared/utils/child-command-wrapper')
  setChildCommandWrapper(wrapper.argv)
} else if (cfg.environment === 'staging' || cfg.environment === 'production') {
  fail(`process limits cannot be applied: ${wrapper.reason}`, 1)
}
logEvent('runner.process_limits', {
  pidsMax: pidsMax.value,
  ...(pidsMax.file ? { pidsMaxFile: pidsMax.file } : {}),
  commandNproc: limits.nproc,
  nice: limits.nice,
  oomScoreAdj: limits.oomScoreAdj,
  applied: wrapper.argv ? wrapper.via : false,
  ...(wrapper.argv ? {} : { reason: wrapper.reason }),
  ...(limits.problem ? { problem: limits.problem } : {}),
  runner: readProcessLimits(),
}, limits.problem ? 'error' : wrapper.argv ? 'info' : 'warn')

// 3. Health first, so /health answers and /ready says not_ready from the start.
let health: ReturnType<typeof startHealthServer>
try {
  health = startHealthServer({ hostname: cfg.healthHost, port: cfg.healthPort, configDir: cfg.configDir })
} catch (error) {
  fail(`NEXGILE_HEALTH_PORT: cannot listen on ${cfg.healthHost}:${cfg.healthPort} (${error instanceof Error ? error.message : String(error)})`, 1)
}

configureEventsOutbox(cfg.configDir)
const platformApi = cfg.platformUrl ? createPlatformApi({ baseUrl: cfg.platformUrl }) : null
if (!platformApi) {
  logEvent('runner.platform_skipped', {
    reason: 'NEXGILE_PLATFORM_URL is not set',
    skipped: ['register', 'git-credentials', 'protector-key', 'secrets', 'heartbeat', 'events'],
    effect: 'no connected repositories, no workspace secrets, no heartbeats; events wait in the outbox',
  })
}
setRunnerContext({
  cfg,
  platformApi,
  takeBootstrapToken: () => {
    const token = bootstrapToken
    bootstrapToken = undefined
    return token
  },
})

// The disk watcher (RUN-09 step 6): at 95% used on the volume, no new session, thread or clone (DISK_FULL)
// until it is below 90% again. The status push goes out once the engine listens.
let pushStatus: ((state: DiskState) => void) | null = null
const disk = createDiskWatch({
  dataDir: cfg.dataDir,
  onChange: (state) => {
    logEvent('runner.disk', { diskFull: state.full, data: state.data, tmp: state.tmp }, state.full ? 'error' : 'info')
    pushStatus?.(state)
  },
})
disk.start()
if (disk.state().data.usedRatio === null) {
  logEvent('runner.disk', { diskFull: false, data: disk.state().data, effect: 'the volume cannot be read: DISK_FULL is never raised' }, 'warn')
}
{
  const { setNewWorkGuard } = await import('@nexgile/shared/utils/new-work-guard')
  setNewWorkGuard(kind => disk.refusal(kind))
}

const verifier = createTokenVerifierHandle(cfg, { devToken: secrets.devToken })
if (verifier.jwks) {
  const jwks = verifier.jwks
  jwks.start()
  registerReadinessCheck('jwks', () => jwks.healthy())
}

// 4. The engine, loaded only now so CONFIG_DIR is the runner's.
const [
  { bootstrapServer },
  { cleanupRpcClientResources },
  { SessionManager, setSessionPlatform, setSessionRuntimeHooks },
  { initModelRefreshService, setFetcherPlatform },
  { setSearchPlatform, setImageProcessor },
  { getCredentialManager },
  { enableDebug },
  { createRunnerGuard, registerRunnerHandlers },
  { createCloudRunnerPlatform },
  { installRunnerHosts },
  { ensureEngineWorkspace },
] = await Promise.all([
  import('@nexgile/server-core/bootstrap'),
  import('@nexgile/server-core/handlers/rpc'),
  import('@nexgile/server-core/sessions'),
  import('@nexgile/server-core/model-fetchers'),
  import('@nexgile/server-core/services'),
  import('@nexgile/shared/credentials'),
  import('@nexgile/shared/utils/debug'),
  import('./handlers.ts'),
  import('./platform.ts'),
  import('./hosts.ts'),
  import('./engine-workspace.ts'),
])
type HandlerDeps = import('@nexgile/server-core/handlers').HandlerDeps
type SessionManagerT = InstanceType<typeof SessionManager>

if (process.env.NEXGILE_DEBUG === 'true' || process.env.NEXGILE_DEBUG === '1') enableDebug()

// The one engine workspace: a client cannot create one in the cloud (RUN-10), so the runner does.
try {
  const engineWorkspace = await ensureEngineWorkspace(cfg.workspaceRoot)
  logEvent('runner.engine_workspace', { result: engineWorkspace.created ? 'created' : 'existing', id: engineWorkspace.id })
} catch (error) {
  fail(`NEXGILE_CONFIG_DIR: the engine workspace cannot be created (${error instanceof Error ? error.message : String(error)})`, 1)
}

// RUN-10: every call is checked against the cloud channel table (host, status, role, platform callers).
const guard = createRunnerGuard(cfg.testHandlers)

let refusedUpgrades = 0
const verifyUpgrade = (req: IncomingMessage): boolean => {
  if (!isReadyForUpgrades()) return refuseUpgrade('not_ready')
  const origin = req.headers.origin
  if (origin !== undefined && !cfg.allowedOrigins.includes(origin)) return refuseUpgrade('origin')
  return true
}
function refuseUpgrade(reason: 'not_ready' | 'origin'): false {
  // One line per refusal, but not a flood while a client retries before the runner is ready.
  refusedUpgrades++
  if (reason === 'origin' || refusedUpgrades <= 5 || refusedUpgrades % 100 === 0) {
    logEvent('runner.upgrade_refused', { reason, count: refusedUpgrades }, 'warn')
  }
  return false
}

const tls = cfg.tls
  ? { cert: readFileSync(cfg.tls.cert), key: readFileSync(cfg.tls.key), ...(cfg.tls.ca ? { ca: readFileSync(cfg.tls.ca) } : {}) }
  : undefined

const boot = bootstrapServer<SessionManagerT, HandlerDeps>({
  bundledAssetsRoot: cfg.bundledAssetsRoot,
  serverVersion: version,
  serverId: cfg.runnerId,
  rpcHost: cfg.rpcHost,
  rpcPort: cfg.rpcPort,
  tls,
  authenticateToken: verifier.verify,
  verifyUpgrade,
  maxClients: cfg.maxClients,
  authorizeRequest: guard.authorizeRequest,
  canReceivePush: guard.canReceivePush,
  platformFactory: () => createCloudRunnerPlatform(cfg, { appVersion: version }),
  applyPlatformToSubsystems: (platform) => {
    setFetcherPlatform(platform)
    setSessionPlatform(platform)
    installRunnerHosts(null, platform, setSessionRuntimeHooks)
    setSearchPlatform(platform)
    setImageProcessor(platform.imageProcessor)
  },
  initModelRefreshService: () => initModelRefreshService(async (slug: string) => {
    const manager = getCredentialManager()
    const [apiKey, oauth] = await Promise.all([
      manager.getLlmApiKey(slug).catch(() => null),
      manager.getLlmOAuth(slug).catch(() => null),
    ])
    return {
      apiKey: apiKey ?? undefined,
      oauthAccessToken: oauth?.accessToken,
      oauthRefreshToken: oauth?.refreshToken,
      oauthIdToken: oauth?.idToken,
    }
  }),
  createSessionManager: () => new SessionManager(),
  bindRpcServer: (sm, server) => sm.setRpcServer(server),
  createHandlerDeps: ({ sessionManager, platform, oauthFlowStore }) => ({ sessionManager, platform, oauthFlowStore }),
  registerAllRpcHandlers: (server, deps, serverCtx) => registerRunnerHandlers(guard, server, deps, serverCtx, { testHandlers: cfg.testHandlers }),
  setSessionEventSink: (sessionManager, sink) => sessionManager.setEventSink(sink),
  initializeSessionManager: async (sessionManager) => {
    await sessionManager.initialize()
    runnerState.sessionManagerReady = true
  },
  cleanupSessionManager: async (sessionManager) => {
    try {
      // SessionEnd hooks of the chats still open (reason app_quit), time-capped
      await sessionManager.endSessionsForQuit()
      await sessionManager.flushAllSessions()
    } finally {
      sessionManager.cleanup()
    }
  },
  cleanupClientResources: cleanupRpcClientResources,
})

// 5. Graceful stop, wired before the engine finishes starting (a SIGTERM during start stops it too).
const shutdown = createShutdown({
  limitMs: cfg.shutdownMs,
  announce: line => console.log(line),
  beginStopping: () => {
    runnerState.stopping = true
    void health.refresh()
  },
  steps: [
    { name: 'engine', run: async () => { const instance = await boot.catch(() => null); await instance?.stop() } },
    { name: 'jwks', run: () => verifier.jwks?.stop() },
    { name: 'disk', run: () => disk.stop() },
    { name: 'health', run: () => health.stop() },
  ],
})
installSignalHandlers(shutdown)

const instance = await boot.catch((error: unknown) => {
  fail(`the engine did not start: ${error instanceof Error ? error.message : String(error)}`, 1)
})
runnerState.bootstrapDone = true
await health.refresh()
pushStatus = (state) => instance!.wsServer.push(STATUS_CHANGED_PUSH, { to: 'all' }, { diskFull: state.full })
if (disk.isFull()) pushStatus(disk.state())

const loopback = cfg.rpcHost === '127.0.0.1' || cfg.rpcHost === 'localhost' || cfg.rpcHost === '::1'
if (!loopback && instance!.protocol === 'ws') {
  logEvent('runner.config_warning', { warning: 'the RPC listener is on a non-loopback address without TLS (allowed in development and test only)' }, 'warn')
}
logEvent('runner.start', {
  result: 'listening',
  protocol: instance!.protocol,
  rpcHost: cfg.rpcHost,
  rpcPort: instance!.port,
  healthHost: cfg.healthHost,
  healthPort: health.port,
  maxClients: cfg.maxClients,
  allowedOrigins: cfg.allowedOrigins.length,
})

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version?: string }
    return pkg.version || '0.0.0-dev'
  } catch {
    return '0.0.0-dev'
  }
}
