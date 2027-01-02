#!/usr/bin/env bun
/**
 * @nexgile/cloud-runner: the agent engine of one cloud workspace (RUN-01).
 *
 * Boots `packages/server-core` headless with the core RPC handlers (as `packages/server` does), from
 * what the platform gives it (README.md, "Runner contract"):
 * 1. read and check the configuration (exit 78 naming the variable), refuse root in platform mode;
 * 2. read the token files once and remove every token variable from the environment;
 * 3. start `/health` and `/ready` on their own port (503 until the engine is ready);
 * 4. claim the volume (RUN-04): its identity file and its lease, before anything is written to it
 *    (exit 78 for another workspace's volume, 75 while another runner holds it);
 * 5. create the config, home and workspace folders (0700) and the tool environment;
 * 6. `register` with the platform and fetch the data keys (RUN-04; exit 75 when the platform does not answer),
 *    then Git and GitHub access (RUN-03): the credential socket, `~/.gitconfig` and the connected repositories'
 *    checkouts (`/ready` waits for the first clone or fetch of each);
 * 7. load the engine with dynamic imports, so `CONFIG_DIR` resolves to `NEXGILE_CONFIG_DIR`, refuse JavaScript
 *    front matter, register the cloud secret protector and the workspace secrets, reconcile the repository trust
 *    files (RUN-05), and start the WebSocket server with per-connection
 *    tokens (`authenticateToken`), upgrades refused until ready or from an Origin outside the allow list,
 *    and the platform-caller checks; then the heartbeat;
 * 7b. RUN-08: the activity tracker and the status heartbeat (busy or idle, the next wake time, what is watched,
 *    a drain on the platform's request, OPS-16's switched-off features), and the background work of every project
 *    before `/ready` turns 200 (threads, PR and GitHub event watching, missed schedules, automatic resumes);
 * 8. stop gracefully on SIGTERM or SIGINT within `NEXGILE_RUNNER_SHUTDOWN_MS`, releasing the lease and
 *    zeroing the keys.
 * It never prints a token, the dev token or the runner credential. Every line it writes is a JSON line (RUN-12,
 * `telemetry/logger.ts`): its own events, the engine's logger, `console.*` and raw stdout/stderr writes; an uncaught
 * exception is one `fatal` line and exit 70. With `NEXGILE_RUNNER_OTLP_ENDPOINT` it exports operator metrics and
 * traces (`telemetry/operator-otel.ts`), and it sends each turn's usage to the platform (`telemetry/usage.ts`).
 *
 * Run it from apps/cloud-runner (`bun run dev` or `bun run start`): Bun reads `bunfig.toml` only from
 * the working folder, so the root one's network-interceptor preload does not patch the runner itself.
 */
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { availableParallelism, freemem, tmpdir, totalmem } from 'node:os'
import { join, sep } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { EXIT_CONFIG, IMAGE_GIT_HELPERS_DIR, loadRunnerConfigOrExit, REPO_ROOT, type RunnerConfig } from './config.ts'
import { createTokenVerifierHandle } from './auth.ts'
import { makeProcessNonDumpable } from './harden-process.ts'
import { neverApproves } from './agent-approvals.ts'
import { ACTIVITY_POLL_MS, ActivityTracker, PERSON_ACTIVE_MS } from './activity.ts'
import { AutoResume } from './auto-resume.ts'
import { startBackgroundWork } from './background-start.ts'
import { ENVIRONMENTS_FEATURE, isFeatureDisabled, isFeatureEnabled, keepEnabledFeaturesIn, MEMORY_TIDY_FEATURE, onDisabledFeaturesChanged, onEnabledFeaturesChanged, TASKS_START_FEATURE } from './disabled-features.ts'
import { CLOUD_SIGNIN_POLICY, enabledSignIns, setTestEnabledSignIns } from './providers/signin-policy.ts'
import { withStandIns } from './key-proxy/stand-ins.ts'
import { ANY_DICTATION_PLACE } from '@nexgile/shared/dictation'
import { APPLIED_STATE_FILE_NAME, createOrgAiSettings, policyFilePath, setOrgAiSettings, type OrgAiSettings } from './providers/org-ai-settings.ts'
import { connectionErrorReporter } from './providers/org-ai-connection-errors.ts'
import type { RunnerLibrarySkills } from './library-skills.ts'
import { threadNotifier, threadWaitOverNotifier } from './notifications.ts'
import { nextScheduledRun, ScheduleWatch } from './schedules.ts'
import { StatusReporter } from './status-reporter.ts'
import { DATA_KEY_DEADLINE_MS, DataKeyError, fetchDataKeys, readDevDataKey, type DataKeySet } from './data-key.ts'
import { keepOutputFilesSmall } from './output-files.ts'
import { createDiskWatch, DISK_CHECK_MS, STATUS_CHANGED_PUSH, type DiskState } from './disk-watch.ts'
import { lookBackHost } from './look-back.ts'
import { stackedPullRequests } from './stacked-prs.ts'
import { workstreamGoals } from './workstream-goals.ts'
import { createTaskStarts, taskEventNotifier, taskLimitNotifier, taskLimitsSetNotifier, taskRunNotifier } from './task-starts.ts'
import { outsideThreadNotifier, START_OUTSIDE_FEATURE } from './outside-thread-events.ts'
import { workstreamNewsNotifier } from './workstream-news.ts'
import { workItemStepsNotifier, workItemThreadNotifier, workItemTriedNotifier } from './work-item-events.ts'
import { configureEventsOutbox, enqueueRunnerEvents, EVENTS_FLUSH_MS, onOutboxDrop, onOutboxSent, readOutbox, startEventsFlusher, USAGE_EVENT_TYPES, writeOutboxAgain, type EventsFlusher, type RunnerEventEntry } from './events-outbox.ts'
import { isReadyForUpgrades, registerReadinessCheck, runnerState, startHealthServer } from './health.ts'
import type { GitHubAccessHandle } from './github/access.ts'
import type { Heartbeat } from './heartbeat.ts'
import { rememberedGitState } from './git-state.ts'
import { PreviewApps, PREVIEW_APPS_FILE } from './preview-apps.ts'
import { commentTaker, starterOf, type PreviewEngine } from './preview-starters.ts'
import { createRunnerPreviews, previewTokenVerifier, projectOfRun, threadOfApp, PREVIEW_CHATS_FILE } from './previews.ts'
import { redactText, setRedactedWorkspace } from './telemetry/redact.ts'
import { logEvent, onLogEvent, registerSecretValue, runnerLogger, type RunnerLogEvent } from './log.ts'
import { incrementCounter, setGauge } from './runner-metrics.ts'
import { captureConsole, debugFromEnv, engineLoggerFor } from './telemetry/logger.ts'
import { installCrashHandlers } from './telemetry/crash.ts'
import { channelGroups, MetricsRegistry, metricsRegistry, registerProcessMetrics, setMetricsRegistry, THREAD_STATE_LABELS } from './telemetry/metrics.ts'
import { usedChannelsInstrument } from './telemetry/used-channels.ts'
import { endpointHost, readOperatorOtelConfig, rpcInstrument, spanFromLogEvent, startOperatorTelemetry, type OperatorTelemetry } from './telemetry/operator-otel.ts'
import { typistOf } from '@nexgile/server-core/services/code-completion/agent-name'
import { type MeteredSpending, sideSessionId, TEST_KILL_POINTS, UsageMeter, type UsageMeterOptions, type TestKillPoint } from './telemetry/usage.ts'
import { TurnLedger } from './telemetry/turn-ledger.ts'
import { registerCredentialValues } from './telemetry/credential-values.ts'
import { AGENT_OOM_SCORE_ADJ, commandLimits, commandWrapper, countsInNamespaces, NPROC_ENV, OLD_KERNEL_WARNING, readNprocHardLimit, readPidsMax, readProcessLimits, readUserTasks, SANDBOX_NPROC_ENV, SANDBOX_OWN_NPROC_ENV, SHARED_UIDS_WARNING, sharesHostUids } from './process-limits.ts'
import { BUN_BRIDGE_EFFECT, findBridgeRuntime, isNodeRuntime, SANDBOX_BRIDGE_RUNTIME_ENV } from './bridge-runtime.ts'
import { createPlatformApi } from './platform-api.ts'
import { createRunFilms } from './run-films.ts'
import { defaultDirectCallback, DIRECT_CALLBACK_ENV, SOURCE_OAUTH_CALLBACK_ENV } from './sources/hosted-callback.ts'
import { HOSTED_RUNNER_CONNECTION_SLUG, RUNNER_PREVIEWS_ROUTE, RUNNER_WEB_EDITOR_ROUTE, type RunnerPhones, RunnerPreviewResponse, RunnerWebEditorKept, SOURCE_SIGN_INS_ROUTE, SourceSignInRecordResponse } from '@nexgile/platform-client/internal'
import { PlatformSessionError, registerRunner, type PlatformSession } from './platform-session.ts'
import { setRunnerContext, type RunnerContext } from './runner-context.ts'
import { WORKSPACE_OWN_FOLDERS } from './own-folders.ts'
import { NO_PHONES_ON_WINDOWS, noPhones } from './phone/none.ts'
import { ownSystem } from '@nexgile/shared/sandbox/own-system'
import { goOnWithoutRevocationLists, ownPaths, prepareOwnFolders, setWorkspacePlace } from './own-system.ts'
import { leaveOutOfSearches, SEARCH_IGNORE_FILE } from './search-ignore.ts'
import { readRunnerSecrets, RunnerSecretError, scrubSecretEnv } from './secrets.ts'
import { createShutdown, followParent, installSignalHandlers } from './shutdown.ts'
import { JobSigns } from './job-signs.ts'
import { MachineLoadReader } from './machine-load.ts'
import { RunnerTunnels, tunnelAsker, TUNNELS_FEATURE, tunnelTokenVerifier } from './tunnels/index.ts'
import { VolumeHold } from './volume-hold.ts'
import { BUILD_WORKSPACE_KIND, PEOPLES_WORKSPACES, buildHost, environmentOf, leaveForCopy, volumeFrom } from './environment/start.ts'
import { buildToolEnv, seedUvCache, TOOL_ENV_UNSET, toolBinBase } from './tool-env.ts'
import { claimVolume, EXIT_TEMPFAIL, scaledVolumeTimings, VolumeClaimError, type VolumeClaim } from './volume.ts'

// RUN-12: from here on every line the process writes is a JSON line (console.* and raw stdout/stderr writes too); an
// uncaught exception is one fatal line and exit 70, an unhandled rejection one error line (Bun would otherwise end
// the process on one; an aborted agent subprocess can cause one).
captureConsole(runnerLogger())
const crash = installCrashHandlers({ logger: runnerLogger, registry: metricsRegistry })
setInterval(() => runnerLogger().reportDropped(), 60_000).unref()

/** The volume's lease, released on every exit (a stop, a refusal after the claim, a crash with `process.exit`). */
let volume: VolumeClaim | null = null
process.on('exit', () => volume?.release())

function fail(line: string, code = EXIT_CONFIG): never {
  console.error(line)
  process.exit(code)
}

// 1. Configuration.
const cfg: RunnerConfig = loadRunnerConfigOrExit(process.env)
// Before the runner says hello: whoever started it on a machine of a customer takes the files away once it did (MCH-9)
const tls = cfg.tls
  ? { cert: readFileSync(cfg.tls.cert), key: readFileSync(cfg.tls.key), ...(cfg.tls.ca ? { ca: readFileSync(cfg.tls.ca) } : {}) }
  : undefined
// RUN-11: the sign-ins a test build turns on (config.ts accepts them only with NEXGILE_ENV=test)
setTestEnabledSignIns(cfg.testEnabledSignIns)
// RUN-23 tests: the runner's own requests to a stood-in provider host (a sign-in's code exchange and refresh) go to its
// stand-in too (config.ts accepts NEXGILE_TEST_PROVIDER_STANDINS only with NEXGILE_ENV=test and development)
if (cfg.testProviderStandIns.size > 0) globalThis.fetch = withStandIns(globalThis.fetch, cfg.testProviderStandIns)
if (cfg.mode === 'platform' && process.getuid?.() === 0) fail('the runner must not run as root')
if (cfg.system) {
  prepareOwnFolders(cfg)
  if (cfg.system === 'windows') goOnWithoutRevocationLists(cfg.homeDir)
  setWorkspacePlace(cfg.workspaceRoot)
  setRedactedWorkspace(cfg.workspaceRoot)
}

const version = process.env.NEXGILE_VERSION || readVersion()
runnerLogger().setContext({ env: cfg.environment, version, workspace_id: cfg.workspaceId, runner_id: cfg.runnerId })
runnerLogger().setDebug(debugFromEnv(process.env))

// RUN-12: operator metrics and traces, only with NEXGILE_RUNNER_OTLP_ENDPOINT (never the customer's settings).
const otel = readOperatorOtelConfig(process.env)
if (otel.problems.length > 0) fail(otel.problems.join('; '))
// The headers can hold the collector's credential: out of the environment agent commands inherit
delete process.env.NEXGILE_RUNNER_OTLP_HEADERS
const usageKillAt = readUsageKillAt()
const metrics = otel.config ? new MetricsRegistry() : null
setMetricsRegistry(metrics)
let operator: OperatorTelemetry | null = null
if (otel.config && metrics) {
  runnerLogger().setOnDropped((level, count) => metrics.inc('runner_log_lines_dropped_total', { level }, count))
  operator = startOperatorTelemetry({
    config: otel.config,
    resource: { version, workspaceId: cfg.workspaceId, runnerId: cfg.runnerId, environment: cfg.environment },
    registry: metrics,
    onExportFailed: (signal, host, error) => logEvent('runner.telemetry_export_failed', { signal, host, error, effect: 'dropped after 3 attempts and counted in runner_telemetry_dropped_total' }, 'warn'),
  })
  const tracer = operator.tracer
  runnerLogger().setTraceContext(() => tracer.current())
  onLogEvent((event, fields) => spanFromLogEvent(tracer, event, fields))
  registerProcessMetrics(metrics)
  metrics.gauge('runner_ready', () => (isReadyForUpgrades() ? 1 : 0))
  const host = endpointHost(otel.config.endpoint)
  const proxied = !!(process.env.HTTPS_PROXY ?? process.env.https_proxy)
  const noProxy = `${process.env.NO_PROXY ?? ''},${process.env.no_proxy ?? ''}`.split(',').map(e => e.trim().replace(/^\./, '')).filter(Boolean)
  const hostname = host.replace(/:\d+$/, '')
  if (proxied && !noProxy.some(entry => entry === '*' || hostname === entry || hostname.endsWith(`.${entry}`))) {
    logEvent('runner.config_warning', { warning: 'NEXGILE_RUNNER_OTLP_ENDPOINT is not in NO_PROXY: exports go through the egress gateway, which refuses them' }, 'warn')
  }
  logEvent('runner.telemetry', { result: 'exporting', host, intervalMs: otel.config.intervalMs, protocol: otel.config.protocol })
} else {
  logEvent('runner.telemetry', { result: 'off', reason: 'NEXGILE_RUNNER_OTLP_ENDPOINT is not set', effect: 'no operator metrics or traces; logs still go to stdout' })
}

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
// WEB-16: source sign-ins finish at platform-api's hosted callback; NEXGILE_OAUTH_DIRECT_CALLBACK_URL (read by the
// engine's prepareOAuth) defaults to it, so providers redirect there directly instead of through the relay page
{
  const direct = defaultDirectCallback(process.env)
  if (direct === 'none' && process.env[SOURCE_OAUTH_CALLBACK_ENV]?.trim()) {
    logEvent('runner.config_warning', { warning: `${SOURCE_OAUTH_CALLBACK_ENV} is not an http(s) address without a query: source sign-ins are refused` }, 'warn')
  } else if (direct === 'relay') {
    logEvent('runner.config_warning', { warning: `${DIRECT_CALLBACK_ENV} differs from ${SOURCE_OAUTH_CALLBACK_ENV}: source sign-ins go through the relay page` }, 'warn')
  }
}
// RUN-08: scheduled tasks, the agent's "now" and `schedule_task` follow this zone (PLT-07 sets `TZ`)
logEvent('runner.time_zone', { timeZone: cfg.timeZone, from: process.env.TZ ? 'TZ' : 'process' })

// RUN-16 step 4: not dumpable, before any secret is read (step 2), so no process with the runner's user id can
// read its environment or memory through /proc or attach to it.
{
  const hardened = makeProcessNonDumpable()
  if (hardened.ok) logEvent('runner.hardened', { dumpable: false })
  // MCH-11: Windows and macOS have no such switch. There the page says that such a machine is for trusted people only, and asked for a yes
  else if (cfg.mode === 'platform' && !cfg.system) fail(`the runner process cannot be made non-dumpable: ${hardened.reason}`)
  else logEvent('runner.hardened', { dumpable: true, reason: hardened.reason, effect: 'processes with the runner\'s user id can read its environment and memory' }, 'warn')
}
// RUN-16 step 1: the image sets NEXGILE_SANDBOX_REQUIRED=1, so every command runs in bubblewrap; a runner that
// serves members (staging, production) never starts without it.
const sandboxForced = process.env.NEXGILE_SANDBOX_REQUIRED === '1'
if (!sandboxForced) {
  if (cfg.mode === 'platform' && (cfg.environment === 'staging' || cfg.environment === 'production')) {
    fail('NEXGILE_SANDBOX_REQUIRED: must be 1 in staging and production (every command runs in the sandbox)')
  }
  logEvent('runner.config_warning', { warning: 'NEXGILE_SANDBOX_REQUIRED is not 1: commands run as the sandbox settings say, as on a desktop' }, 'warn')
}

// 2. Secrets: the token files, read once (outside the volume), then out of the environment.
let secrets: ReturnType<typeof readRunnerSecrets> = {}
try {
  secrets = readRunnerSecrets(cfg)
} catch (error) {
  if (error instanceof RunnerSecretError) fail(error.message)
  throw error
}
let bootstrapToken = secrets.bootstrapToken
// RUN-12: the runner's own secrets never reach a line, whatever their shape
for (const value of [secrets.devToken, secrets.bootstrapToken, secrets.browseSecret]) registerSecretValue(value)
scrubSecretEnv(process.env)

// 3. Health first, so /health answers and /ready says not_ready from the start (also while the lease is awaited).
let health: ReturnType<typeof startHealthServer>
try {
  health = startHealthServer({ hostname: cfg.healthHost, port: cfg.healthPort, configDir: cfg.configDir })
} catch (error) {
  fail(`NEXGILE_HEALTH_PORT: cannot listen on ${cfg.healthHost}:${cfg.healthPort} (${error instanceof Error ? error.message : String(error)})`, 1)
}

// Until the full stop is wired (step 8), a signal ends the start here; the exit handler releases the lease.
const earlyStop = (signal: NodeJS.Signals) => {
  logEvent('runner.shutdown_step', { step: 'during_start', signal, exitCode: 0 })
  health.stop()
  process.exit(0)
}
process.on('SIGTERM', earlyStop)
process.on('SIGINT', earlyStop)
let leave: () => void = () => earlyStop('SIGTERM')
if (cfg.system) followParent(() => leave())

// 4. The volume (RUN-04): nothing is written to it before its identity is checked and its lease taken.
if (cfg.claimVolume) {
  try {
    volume = await claimVolume({
      dataDir: cfg.dataDir,
      configDir: cfg.configDir,
      workspaceId: cfg.workspaceId,
      runnerId: cfg.runnerId,
      endedRunnerIds: cfg.endedRunnerIds,
      ...(cfg.copyOf ? { copyOf: cfg.copyOf } : {}),
      // MCH-3: a new disk that is the copy of a build's
      ...(cfg.volumeFrom ? { from: volumeFrom(cfg)! } : {}),
      timings: scaledVolumeTimings(cfg.timeScale),
      onLeaseLost: holder => fail(`volume lease taken over by runner ${holder ?? 'unknown'}; stopping so two runners never write one volume`, EXIT_TEMPFAIL),
    })
  } catch (error) {
    if (error instanceof VolumeClaimError) fail(error.message, error.exitCode)
    throw error
  }
  const claim = volume
  registerReadinessCheck('volume', () => claim.holdsLease())
}

// 5. Folders and the tool environment.
for (const [name, dir] of [['NEXGILE_CONFIG_DIR', cfg.configDir], ['HOME', cfg.homeDir], ['NEXGILE_WORKSPACE_ROOT', cfg.workspaceRoot]] as const) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    accessSync(dir, constants.W_OK)
  } catch {
    fail(`${name}: the folder cannot be created or written (is the volume mounted?)`)
  }
}

process.env.NEXGILE_CONFIG_DIR = cfg.configDir
process.env.HOME = cfg.homeDir
process.env.NEXGILE_WORKSPACE_ROOT = cfg.workspaceRoot
process.env.NEXGILE_BUNDLED_ASSETS_ROOT = cfg.bundledAssetsRoot
process.env.NEXGILE_VERSION = version
// The engine writes its guides, icons and permission defaults into the config folder on first use, which is before
// `bootstrapServer` names the folder they come from: without this they would be missing for the runner's whole life
;(await import('@nexgile/shared/utils')).setBundledAssetsRoot(cfg.bundledAssetsRoot)
const appFolder = (await import('./app-folder')).linkAppFolder(cfg.homeDir, cfg.configDir)
if (appFolder === 'folder' || appFolder === 'failed') {
  logEvent('runner.app_folder', { result: appFolder, effect: 'the paths the app names under ~/.nexgile-opencode do not lead to its folder' }, 'warn')
}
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
// that leaves the runner 256 PIDs, through limit-run in front of hooks and MCP servers. The agent's subprocess
// gets a higher cap (RUN-16), and every bubblewrap of the runner's process tree starts under the commands' cap
// again (NEXGILE_SANDBOX_NPROC), so a fork bomb in one session's command cannot take the agents' threads.
const pidsMax = readPidsMax()
// Without a PID limit (a host runner in development shares its user id with the desktop session), commands
// get their share above what the user id already runs
const userTasks = typeof pidsMax.value === 'number' ? null : readUserTasks()
// The cap counts per user id across the kernel: where runners share the host's ids they count together
const sharedUids = sharesHostUids()
// A runner with others beside it caps each sandbox by itself (process-limits.ts)
const shared = cfg.sharesMachine && sharedUids !== false ? { counts: countsInNamespaces() } : null
const limits = commandLimits(pidsMax.value, readNprocHardLimit(), userTasks ?? 0, shared)
const commandNproc = limits.sandboxNproc ?? limits.nproc
process.env[NPROC_ENV] = String(limits.nproc)
const wrapper = commandWrapper(limits)
if (wrapper.argv) {
  const agentWrapper = commandWrapper({ ...limits, nproc: limits.agentNproc }, { oom: AGENT_OOM_SCORE_ADJ })
  const { setChildCommandWrapper } = await import('@nexgile/shared/utils/child-command-wrapper')
  setChildCommandWrapper(wrapper.argv, agentWrapper.argv ?? wrapper.argv)
  process.env[SANDBOX_NPROC_ENV] = String(limits.nproc)
  if (limits.sandboxNproc) process.env[SANDBOX_OWN_NPROC_ENV] = String(limits.sandboxNproc)
} else if ((cfg.environment === 'staging' || cfg.environment === 'production') && !cfg.system) {
  fail(`process limits cannot be applied: ${wrapper.reason}`, 1)
}
const countedTogether = !sharedUids ? null : !shared ? SHARED_UIDS_WARNING : shared.counts ? null : OLD_KERNEL_WARNING
logEvent('runner.process_limits', {
  pidsMax: pidsMax.value,
  ...(pidsMax.file ? { pidsMaxFile: pidsMax.file } : {}),
  ...(pidsMax.host !== undefined ? { pidsLimitFromHost: pidsMax.host } : {}),
  commandNproc: limits.nproc,
  agentNproc: limits.agentNproc,
  ...(limits.sandboxNproc ? { sandboxNproc: limits.sandboxNproc } : {}),
  ...(userTasks !== null ? { userTasks } : {}),
  nice: limits.nice,
  oomScoreAdj: limits.oomScoreAdj,
  applied: wrapper.argv ? wrapper.via : false,
  ...(wrapper.argv ? {} : { reason: wrapper.reason }),
  ...(limits.problem ? { problem: limits.problem } : {}),
  sharedUids,
  ...(countedTogether ? { warning: countedTogether } : {}),
  runner: readProcessLimits(),
}, limits.problem || (sharedUids && !shared && cfg.environment !== 'development') ? 'error' : wrapper.argv && !countedTogether ? 'info' : 'warn')
// The sandbox's network bridge shares the commands' cap: on Node.js it outlives a fork bomb in another sandbox,
// where a Bun bridge aborts and takes its idle command along (RUN-16 follow-up, #474; bridge-runtime.ts)
const bridgeRuntime = findBridgeRuntime()
if (bridgeRuntime.path !== null) process.env[SANDBOX_BRIDGE_RUNTIME_ENV] = bridgeRuntime.path
else delete process.env[SANDBOX_BRIDGE_RUNTIME_ENV]
logEvent('runner.sandbox_bridge', bridgeRuntime.path !== null
  ? { runtime: bridgeRuntime.path, source: bridgeRuntime.source, identity: bridgeRuntime.identity, ...(isNodeRuntime(bridgeRuntime) ? {} : { effect: BUN_BRIDGE_EFFECT }) }
  : { runtime: process.execPath, reason: bridgeRuntime.reason, effect: BUN_BRIDGE_EFFECT },
isNodeRuntime(bridgeRuntime) ? 'info' : cfg.environment === 'staging' || cfg.environment === 'production' ? 'error' : 'warn')

configureEventsOutbox(cfg.configDir)
// RUN-12: usage events for metering; what was pending when the runner stopped is queued again with its id
const usage = createUsage()
usage.meter.start()
const platformApi = cfg.platformUrl ? createPlatformApi({ baseUrl: cfg.platformUrl, backoffMs: 500 * cfg.timeScale }) : null
if (!platformApi) {
  logEvent('runner.platform_skipped', {
    reason: 'NEXGILE_PLATFORM_URL is not set',
    skipped: ['register', 'git-credentials', 'protector-key', 'secrets', 'heartbeat', 'events'],
    effect: 'no connected repositories, no workspace secrets, no heartbeats; events wait in the outbox',
  })
}
const context: RunnerContext = {
  cfg,
  platformApi,
  takeBootstrapToken: () => {
    const token = bootstrapToken
    bootstrapToken = undefined
    return token
  },
  session: null,
}
setRunnerContext(context)

// 6. Register, then the data keys, before any engine import (RUN-04).
let session: PlatformSession | null = null
let eventsFlusher: EventsFlusher | null = null
let dataKeys: DataKeySet | null = null
if (platformApi) {
  try {
    session = await registerRunner(platformApi, cfg, context.takeBootstrapToken(), { runnerVersion: version })
  } catch (error) {
    if (error instanceof PlatformSessionError) fail(error.message, error.exitCode)
    throw error
  }
  context.session = session
  // RUN-08: PLT-07 stops an idle workspace after this period; the runner only reports busy or idle
  logEvent('runner.idle_settings', { idleStopMinutes: session.registration.settings.idleStopMinutes, appliedBy: 'platform', heartbeatSeconds: session.registration.settings.heartbeatSeconds })
  // RUN-05: the events outbox is sent from now on (at start, after each event, every 30 s and at the stop)
  {
    const api = platformApi
    const s = session
    eventsFlusher = startEventsFlusher({ api, token: () => s.token(), intervalMs: Math.max(1_000, EVENTS_FLUSH_MS * cfg.timeScale) })
    const flusher = eventsFlusher
    usage.kick = () => flusher.kick()
  }
  try {
    const s = session
    dataKeys = await fetchDataKeys(platformApi, () => s.token(), { deadlineMs: DATA_KEY_DEADLINE_MS * cfg.timeScale, pauseMs: 2_000 * cfg.timeScale })
  } catch (error) {
    if (error instanceof DataKeyError) fail(error.message, error.exitCode)
    throw error
  }
  if (cfg.devDataKeyFile) logEvent('runner.config_warning', { warning: 'NEXGILE_RUNNER_DEV_DATA_KEY_FILE is ignored: the platform gives the data keys' }, 'warn')
} else if (cfg.devDataKeyFile) {
  try {
    dataKeys = readDevDataKey(cfg.devDataKeyFile)
  } catch (error) {
    if (error instanceof DataKeyError) fail(error.message, error.exitCode)
    throw error
  }
} else {
  logEvent('data_key.fetch', { result: 'skipped', reason: 'dev mode without NEXGILE_RUNNER_DEV_DATA_KEY_FILE', effect: 'saved credentials use the machine key, as on a desktop without a keychain' }, 'warn')
}
// RUN-21: the runner's own Git runs in bubblewrap through RUN-16's launcher, from the first clone on: the shim
// (`git-sandbox/`) goes first on PATH before RUN-03 starts, so no `git` of the runner's process tree runs outside.
// The plan socket and the launcher run in a process of their own, so a synchronous `git` of the runner gets an answer.
let gitSandbox: import('./git-sandbox/start.ts').RunnerGitSandbox | null = null
if (sandboxForced && !cfg.system) {
  const [{ startRunnerGitSandbox, probeSyncGit }, { defaultSocketPath }, { ownGitSocketOf }, { CLAUDE_AUTH_ENV_KEYS, MANAGED_ANTHROPIC_AUTH_ENV_KEYS }] = await Promise.all([
    import('./git-sandbox/start.ts'),
    import('./github/access.ts'),
    import('./sandbox-launcher.ts'),
    import('@nexgile/shared/agent/connection-env-keys'),
  ])
  try {
    gitSandbox = await startRunnerGitSandbox({
      cfg,
      ...(platformApi && session ? { gitCredentialSocket: defaultSocketPath(cfg), ownGitSocket: ownGitSocketOf(defaultSocketPath(cfg)) } : process.env.NEXGILE_GIT_CREDENTIAL_SOCKET ? { gitCredentialSocket: process.env.NEXGILE_GIT_CREDENTIAL_SOCKET } : {}),
      tokenFiles: [cfg.credentialFile, cfg.devTokenFile, cfg.devDataKeyFile].filter((p): p is string => !!p),
      limitRun: () => wrapper.argv ?? [],
      dropped: new Set<string>([...CLAUDE_AUTH_ENV_KEYS, ...MANAGED_ANTHROPIC_AUTH_ENV_KEYS, 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']),
      onLaunch: (outcome) => {
        incrementCounter('runner_sandbox_launch_total', 1, { purpose: outcome.purpose, result: outcome.result })
      },
      onCall: (outcome) => {
        if (outcome.result === 'sandboxed') incrementCounter('runner_git_calls_total', 1, { result: 'sandboxed', network: outcome.network })
        else if (outcome.result === 'direct') incrementCounter('runner_git_calls_total', 1, { result: 'direct', network: 'none' })
        else {
          incrementCounter('runner_git_calls_total', 1, { result: outcome.result, network: 'none' })
          logEvent('git.sandbox_refused', { result: outcome.result, reason: outcome.reason.slice(0, 300), ...(outcome.result === 'refused' ? { subcommand: outcome.subcommand } : {}) }, outcome.result === 'refused' ? 'error' : 'warn')
        }
      },
      onExit: ({ code, signal, restartInMs }) => {
        logEvent('runner.git_sandbox', { result: 'exited', code, signal, restartInMs, effect: 'Git calls fail until it is back' }, 'error')
      },
      requireNonDumpable: cfg.mode === 'platform',
    })
    logEvent('runner.git_sandbox', { result: 'listening' })
  } catch (error) {
    fail(`the runner's Git sandbox cannot start: ${error instanceof Error ? error.message : String(error)}`, 1)
  }
  // Bun 1.3.10 looks up a synchronous spawn's command in the PATH the process started with, so the shim must be on it
  const probe = probeSyncGit(gitSandbox!.socketPath)
  if (!probe.ok) {
    await gitSandbox!.stop()
    fail(`the runner's Git sandbox: a synchronous \`git\` of the runner does not reach the shim (${probe.found}); start the runner with the Git sandbox's bin folder first on PATH (the image puts /opt/nexgile/git-sandbox/bin there)`, 1)
  }
  registerReadinessCheck('git_sandbox', () => gitSandbox?.ready() ?? false)
}

// MCH-3: the machine of a build has nobody who works in it, so it goes without what only people and agents use. Any other
// workspace may have begun with the disk of one: its checkouts are there already, and its commands get the variables.
const building = session?.registration.workspace.kind === BUILD_WORKSPACE_KIND
const environment = building ? null : environmentOf(cfg, { newDisk: volume?.firstStart ?? false })

// RUN-03: Git and GitHub access, before the engine loads (the clones run while it does).
let github: GitHubAccessHandle | null = null
if (platformApi && session) {
  const { startGitHubAccess } = await import('./github/access.ts')
  try {
    github = await startGitHubAccess({
      cfg,
      api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 1, timeoutMs: 5_000, backoffMs: 500 * cfg.timeScale }),
      sessionToken: session.token,
      registration: session.registration,
      ...(environment ? { prepared: environment.prepared } : {}),
    })
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1)
  }
}

/** The workspace the platform says this runner serves (`dev` in dev mode without a platform). */
const servedWorkspaceId = session?.registration.workspace.id.toLowerCase() ?? cfg.workspaceId

// The verifier checks what `register` answered (issuer, JWKS URL); the audience is this workspace's.
const verifierCfg: RunnerConfig = session && cfg.mode === 'platform'
  ? { ...cfg, tokenIssuer: session.registration.platform.issuer, jwksUrl: session.registration.platform.jwksUrl }
  : cfg
// The disk watcher (RUN-09 step 6): at 95% used on the volume, no new session, thread or clone (DISK_FULL)
// until it is below 90% again. The status push goes out once the engine listens.
let pushStatus: ((state: DiskState) => void) | null = null
/** Sends a heartbeat at once, so the platform hears of a full or freed disk without waiting for the next beat. */
let beatNow: (() => Promise<unknown>) | null = null
/** Makes room when the disk runs short (`disk-room.ts`), once the engine can say who works in what. */
let makeRoom: ((state: DiskState) => Promise<void>) | null = null
const disk = createDiskWatch({
  dataDir: cfg.dataDir,
  ...(cfg.system ? { tmpDir: tmpdir() } : {}),
  // Every 30 s (tests scale it with NEXGILE_RUNNER_TEST_TIME_SCALE, as the volume's and the keys' timings)
  intervalMs: Math.max(1000, DISK_CHECK_MS * cfg.timeScale),
  onChange: (state) => {
    logEvent('runner.disk', { diskFull: state.full, data: state.data, tmp: state.tmp }, state.full ? 'error' : 'info')
    if (!state.full) {
      usage.meter.writeAgain()
      writeOutboxAgain()
    }
    pushStatus?.(state)
    void beatNow?.()
  },
  onCheck: state => void makeRoom?.(state),
})
disk.start()
// A runner outside of its image shares `/tmp` with whoever works on that machine: there nothing is taken away
const stopOutputFiles = cfg.gitHelpersDir === IMAGE_GIT_HELPERS_DIR ? keepOutputFilesSmall(files => logEvent('runner.output_files', { files, effect: 'the oldest long outputs of commands were taken away from /tmp' })) : null
metrics?.gauge('runner_disk_used_ratio', () => [
  { labels: { mount: '/data' }, value: disk.state().data.usedRatio },
  { labels: { mount: '/tmp' }, value: disk.state().tmp.usedRatio },
])
if (disk.state().data.usedRatio === null) {
  logEvent('runner.disk', { diskFull: false, data: disk.state().data, effect: 'the volume cannot be read: DISK_FULL is never raised' }, 'warn')
}
{
  const { setNewWorkGuard } = await import('@nexgile/shared/utils/new-work-guard')
  setNewWorkGuard(kind => disk.refusal(kind))
}

const verifier = createTokenVerifierHandle(verifierCfg, { devToken: secrets.devToken })
if (verifier.jwks) {
  const jwks = verifier.jwks
  jwks.start()
  registerReadinessCheck('jwks', () => jwks.healthy())
}

// WEB-17: with a platform, the organisation's policies reach the engine only through the file the runner writes
// (`org-ai-settings.ts`; the image has no /etc/nexgile/managed-settings.json, RUN-02), set before the engine reads any
const orgPolicyFile = platformApi ? policyFilePath(cfg.configDir) : null
if (orgPolicyFile) {
  if (process.env.NEXGILE_MANAGED_SETTINGS_FILE && process.env.NEXGILE_MANAGED_SETTINGS_FILE !== orgPolicyFile) {
    logEvent('runner.config_warning', { warning: "NEXGILE_MANAGED_SETTINGS_FILE is replaced by the organisation's policy file" }, 'warn')
  }
  process.env.NEXGILE_MANAGED_SETTINGS_FILE = orgPolicyFile
}

// 7. The engine, loaded only now so CONFIG_DIR is the runner's.
const [
  { bootstrapServer },
  { SessionManager, keepTurnPersonsIn, personsBehind, turnPersonOf, sessionModelNow, setSessionPlatform, setSessionRuntimeHooks, setTurnBudgets, setTurnTimeLimit, watchIdleAgents },
  { initModelRefreshService, setFetcherPlatform, getModelRefreshService },
  { setSearchPlatform, setImageProcessor, setDictationPlace, setVoiceMeter },
  { getCredentialManager },
  { enableDebug },
  { createRunnerGuard, registerRunnerHandlers, runnerChannelTable, runnerClientCleanup },
  { createCloudRunnerPlatform },
  { installRunnerHosts },
  { ensureEngineWorkspace },
  { installRunnerCredentials },
  { getExtraCommandEnv, getSecretCommandEnv, noteReplacedSecrets, ruledOutSecrets, setExtraCommandEnv, setPlainCommandEnv },
  { CLAUDE_AUTH_ENV_KEYS, isThreadSession },
  { MANAGED_ANTHROPIC_AUTH_ENV_KEYS, setConfigFolderTrustRule, setHostFolderTrustRule, setHostTrustableRule, getThreadsSettings },
  { createWorkspaceSecrets, fetchInitialSecrets },
  { QUICK_BEATS_FOR_BRANCHES, QUICK_BEATS_FOR_WORK, REFUSED_FOR_GOOD_MS, startHeartbeat },
  githubHostHooks,
  { refuseScriptFrontMatter },
  { setGitIsBoxed },
  { TrustService },
  { setTrustService },
  { pushCloudWorkspaceStatus, setDiskFullSource },
  { worktreeTrustRule },
  { workspaceRootTrustRule },
  { createHeadlessBrowserHost },
  { commandDevServerRoute, createRunnerPortRouter, refusalLog },
  { createRunnerSealedPages, installRunnerArtifactHosts, setRunnerSealedPages },
  { createRunnerTerminals, exportTerminalMetrics, sessionOfShell, SHELL_INPUT_KEEPS_BUSY_MS },
  { PtyHostClient, defaultNodePath },
  { createRunnerEditorServices, exportEditorMetrics, EDITOR_LIMITS, PAUSED_SWEEP_MS },
  { createRunnerCodeCompletion },
  { getWorkspaceByNameOrId, getWorkspaces, getLlmConnection, getLlmConnections, getDefaultLlmConnection, isPiProvider },
  { resolveNexgileProjectRoot },
  threadsBackground,
  threadsPreviews,
  { specTaskRunsActive },
  { activeTaskRunCount },
  { setSchedulerPaused, setSchedulesCaredForUntil, nextCronRun },
  { RPC_CHANNELS },
  { createFileTransfers },
  { cloudBrowserProjectFolder },
  { setBuiltInOAuthClients },
  { engineOrgConnectionSetup, engineOrgConnectionStore },
  { refreshManagedSettings },
  { createRunnerLibrarySkills },
  { createRunnerWebReader },
  { createSpecsConnection, turnPersonsStore },
  { startPersonGit },
  { startPublicCodeCheck },
  { createPersonSources },
  { BrowserSignIns },
  { createWorkspacePeople, peopleAsker, STALE_MS },
  { personRefusal, setPersonRights, stillMay },
  { createRepositoryWiki },
  { createComputers },
  { createDatabases },
  { EnvironmentBuilds },
  { MovedFolders, RunnerChatMoves },
  { RunnerPublications },
  { WorkTeller },
  { followWork, workOfProcess },
  { createSharedChats, sharedChatsOfProcess },
  { generateSessionId },
  { isSourceUsable, loadWorkspaceSources },
  { bringGuest, createHome },
  { WorkspaceRules },
  { OrgPlugins },
  { setPluginRuleSource },
  { createAsks, createMessageRules },
  { setRulesOfSessions, underRules },
  { noteRefusedWork, onRefusedWork },
  { refusedMerge, tellRefusedWork },
  { setAskAboutTexts, setMessageRules },
  { JwksCache },
  { CloudSignIns },
  { createWorkOf },
  { ownSecretsDirOf, sessionIdentityDirOf },
  { OwnSecrets },
] = await Promise.all([
  import('@nexgile/server-core/bootstrap'),
  import('@nexgile/server-core/sessions'),
  import('@nexgile/server-core/model-fetchers'),
  import('@nexgile/server-core/services'),
  import('@nexgile/shared/credentials'),
  import('@nexgile/shared/utils/debug'),
  import('./handlers.ts'),
  import('./platform.ts'),
  import('./hosts.ts'),
  import('./engine-workspace.ts'),
  import('./runner-credentials.ts'),
  import('@nexgile/shared/agent/extra-env'),
  import('@nexgile/shared/agent'),
  import('@nexgile/shared/config'),
  import('./workspace-secrets.ts'),
  import('./heartbeat.ts'),
  import('@nexgile/server-core/github-host-hooks'),
  import('@nexgile/shared/utils/front-matter-safety'),
  import('@nexgile/shared/git/own-programs'),
  import('./trust/service.ts'),
  import('./trust/channels.ts'),
  import('./github/cloud-workspace.ts'),
  import('./trust/worktree-trust.ts'),
  import('./trust/workspace-root-trust.ts'),
  import('./browser.ts'),
  import('./dev-server-ports.ts'),
  import('./artifacts.ts'),
  import('./terminal.ts'),
  import('./terminal/pty-host-client.ts'),
  import('./editor-services.ts'),
  import('./code-completion.ts'),
  import('@nexgile/shared/config'),
  import('@nexgile/shared/nexgile-project'),
  import('@nexgile/server-core/handlers/rpc/threads-background'),
  import('@nexgile/server-core/handlers/rpc/threads-previews'),
  import('@nexgile/server-core/handlers/rpc/specs'),
  import('@nexgile/server-core/handlers/rpc/task-runners'),
  import('@nexgile/shared/automations'),
  import('@nexgile/shared/protocol'),
  import('./file-transfers.ts'),
  import('./browser-settings.ts'),
  import('@nexgile/shared/auth'),
  import('./providers/org-ai-settings-engine.ts'),
  import('@nexgile/shared/managed-settings'),
  import('./library-skills.ts'),
  import('./web-reader.ts'),
  import('./specs-connection.ts'),
  import('./person-git/start.ts'),
  import('./public-code/index.ts'),
  import('./person-sources/start.ts'),
  import('./browser-sign-ins.ts'),
  import('./workspace-people.ts'),
  import('@nexgile/shared/agent/person-rights'),
  import('./repository-wiki.ts'),
  import('./computers.ts'),
  import('./databases.ts'),
  import('./environment/channels.ts'),
  import('./chat-moves.ts'),
  import('./publications.ts'),
  import('./all-work.ts'),
  import('@nexgile/server-core/all-work/of-process'),
  import('./shared-chats/index.ts'),
  import('@nexgile/shared/sessions'),
  import('@nexgile/shared/sources'),
  import('./thread-machine.ts'),
  import('./rules/index.ts'),
  import('./plugins/index.ts'),
  import('@nexgile/shared/plugins'),
  import('./message-rules/index.ts'),
  import('@nexgile/shared/rule-sets/in-force'),
  import('@nexgile/shared/rule-sets/refused-work'),
  import('./refused-work.ts'),
  import('@nexgile/shared/message-rules'),
  import('./jwks.ts'),
  import('./cloud-sign-in/index.ts'),
  import('./cloud-sign-in/work.ts'),
  import('./sandbox-launcher.ts'),
  import('./own-secrets/index.ts'),
])
const SESSION_EVENT_CHANNEL = RPC_CHANNELS.sessions.EVENT
// CWK-1: the specs of the workspace's repositories in its chats (none without a platform). A turn waits for the answer, so
// this helper gives up sooner than the others.
const specsConnection = platformApi && session
  ? createSpecsConnection({ api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 1, timeoutMs: 3_000, backoffMs: 250 * cfg.timeScale }), token: session.token, configDir: cfg.configDir })
  : null
// CTL-3: what the agent does for somebody only with their right; the heartbeat says what each of them may do here
const people = createWorkspacePeople({
  hasPlatform: !!platformApi,
  staleMs: STALE_MS * cfg.timeScale,
  ...(platformApi && session && { ask: peopleAsker(createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 1, timeoutMs: 4_000, backoffMs: 250 * cfg.timeScale }), session.token) }),
})
// Null until the engine runs. It stands before everything that asks it, because rules and commands of the start ask before the engine is there
let browserSessions: SessionManagerT | null = null
const askersOf = (sessionId: string): string[] => {
  const managed = browserSessions?.sessions.get(sessionId)
  return managed ? personsBehind(managed) : []
}
setPersonRights({
  behind: askersOf,
  refusal: (asked, act) => people.refusal(asked, act),
  known: () => people.known(),
  askNow: asked => people.askNow(asked),
  isNew: asked => people.isNew(asked),
  mainBranches: () => session?.registration.workspace.repositories.map(repository => repository.defaultBranch) ?? [],
  approvals: neverApproves,
})
let keyProxy: import('./key-proxy/start.ts').RunnerKeyProxy | null = null // RUN-20, started below
// CTL-8: the commands of each person have the secrets of that person, and nobody else's. Before the rules, which say something as soon as they begin
let ownSecrets: import('./own-secrets/index.ts').OwnSecrets | null = null
/** The one engine workspace, once it is there. */
let engineWorkspaceId: string | null = null
// CTL-6: the named sets of rules of the organisation, for each chat and thread by whom and what it works for. They hold before anything goes on here
const rules = platformApi && session ? new WorkspaceRules({
  api: platformApi,
  token: session.token,
  file: join(cfg.configDir, 'rules.json'),
  keys: verifier.jwks ?? new JwksCache({ url: session.registration.platform.jwksUrl }),
  issuer: session.registration.platform.issuer,
  workspaceId: servedWorkspaceId,
  repositories: () => (github?.checkouts.connected() ?? session!.registration.workspace.repositories).map(repository => repository.cloneUrl),
  besideGit: { [cfg.github.host]: [cfg.github.apiUrl.host, ...(cfg.devGh.host ? [cfg.devGh.host] : [])] },
  comesFrom: sessionId => browserSessions?.comesFrom(sessionId) ?? [],
  looksAtMessages: () => keyProxy !== null,
  changed: async () => {
    ownSecrets?.rulesChanged()
    await Promise.all([browserSessions?.rulesChanged(), threadsBackground.rulesChanged(), orgPlugins?.follow()])
  },
}) : null
// CTL-14: which plugins the organisation allows here, and the copies of those that it gives out
const orgPlugins = platformApi && session && rules ? new OrgPlugins({
  api: platformApi,
  token: session.token,
  configDir: cfg.configDir,
  orgId: session.registration.workspace.orgId,
  rules: () => rules.plugins(),
  given: () => rules.givenPlugins(),
  workspaceRoot: () => (engineWorkspaceId ? getWorkspaceByNameOrId(engineWorkspaceId)?.rootPath ?? null : null),
  room: () => disk.room(),
  changed: () => browserSessions?.pluginsChanged(),
}) : null
if (orgPlugins) setPluginRuleSource(orgPlugins.source)
if (rules) {
  setRulesOfSessions(rules.ofSession, rules.ofWork)
  await rules.begin(session?.registration.rulesVersion)
}
/** The chat of an agent, which another agent may have started. */
const chatOf = (agent: string): string | null => {
  const chats = browserSessions?.sessions
  return chats?.has(agent) ? agent : sideSessionId(agent, chats?.keys() ?? []) ?? null
}
// CTL-13: what is looked for in every text before a model gets it. Only the key proxy sees every request, so without it these rules do not hold, and the platform hears so
const messageRules = rules ? createMessageRules({
  configDir: cfg.configDir,
  rulesOf: (sessionId, work = []) => rules.messagesOf(sessionId === null || !browserSessions ? null : [...browserSessions.comesFrom(sessionId), ...work]),
  sessionOf: chatOf,
  typistOf: agent => typistOf(agent) ?? null,
  isBusy: sessionId => browserSessions?.sessions.get(sessionId)?.isProcessing ?? false,
  personOf: sessionId => askersOf(sessionId)[0] ?? null,
  ...(platformApi && session && { asks: createAsks({ api: timeoutMs => createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs }), token: session.token }) }),
  emit: events => { enqueueRunnerEvents(events); eventsFlusher?.kick() },
  log: (fields, level) => logEvent('message_rules', fields, level),
}) : null
setMessageRules(messageRules?.ofChat ?? null)
// LST-3: administrators read in the audit log what an agent, a terminal or a schedule here was kept from
if (platformApi && session) onRefusedWork(tellRefusedWork({
  areRightsKnown: () => people.known(),
  chatOf,
  askersOf,
  owner: () => people.owner(),
  peopleAt: sessionId => peopleAtShells(sessionId),
  emit: events => { enqueueRunnerEvents(events); eventsFlusher?.kick() },
}))
// PRQ-6: whose name stands on commits and pull requests here, when the organisation chose the person who works
// MCH-11: a company's Windows or Mac has no sandbox in which each session would see only its own: commits there stand in the app's name
const personGit = platformApi && session && github && !building && !cfg.system
  ? await startPersonGit({ cfg, github, api: (timeoutMs, retries) => createPlatformApi({ baseUrl: platformApi.baseUrl, retries, timeoutMs, backoffMs: 250 * cfg.timeScale }), token: session.token, emit: (events) => { enqueueRunnerEvents(events); eventsFlusher?.kick() }, mergeRefusal: async (id, who) => {
      const isPerson = who !== 'idle' && who.kind === 'person'
      const asked = isPerson ? [who.id] : askersOf(id)
      await people.askNow(asked)
      // a shell in which several people typed is no session: nobody knows whose command it is
      const refusal = people.refusal(asked.length === 0 && who !== 'idle' && who.kind === 'several' ? people.everybody() : asked, 'merge')
      if (refusal) noteRefusedWork(refusedMerge(id, asked))
      return refusal
    }, writersFor: (id, who) => {
      if (who === 'idle') return null
      if (who.kind === 'person') return [who.id]
      const asked = askersOf(id)
      if (asked.length > 0) return asked
      if (who.kind === 'several') return people.everybody()
      // what a schedule or an event started is the work of the workspace's owner; without that nobody knows whose it is
      return who.start ? [] : null
    } })
  : null
/** CLI-4: whether people may reach this workspace with SSH. It is a terminal, so that one's switch counts too. */
const tunnelsAreOn = (): boolean => !isFeatureDisabled(TUNNELS_FEATURE) && !isFeatureDisabled('cloud.terminal')
/** Whose own sandbox this is: of their editor in the browser, or of their shells over SSH. */
const personOfOwnSandbox = (id: string): string | null => webEditors?.personOf(id) ?? personShells?.personOf(id) ?? null
/** Who sits at the terminals of a chat now, has the editor in the browser open, or is there with SSH. */
const peopleAtShells = (sessionId: string): string[] => {
  const own = personOfOwnSandbox(sessionId)
  return own ? [own] : terminals.peopleAt(sessionId)
}
// MCH-11: and nobody's own secrets, which every other program of the workspace could read there
if (platformApi && session && !building && !cfg.system && process.env.NEXGILE_GIT_CREDENTIAL_SOCKET) {
  ownSecrets = new OwnSecrets({
    root: ownSecretsDirOf(process.env.NEXGILE_GIT_CREDENTIAL_SOCKET),
    api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 8_000 }),
    token: session.token,
    personOf: id => browserSessions?.ownSecretsPerson(id) ?? null,
    everybodys: () => getExtraCommandEnv(),
    ruledOut: (names, sessionId, atShell) => (atShell && rules ? underRules(rules.atTerminal(sessionId, atShell).rules, () => ruledOutSecrets(names, null)) : ruledOutSecrets(names, sessionId)),
    changed: place => cloudSignIns?.savedChanged(place),
    left: person => terminals.endThoseOf(person),
    timeScale: cfg.timeScale,
  })
}
// MCH-13: the commands of each chat and thread sign in to the organisation's own cloud accounts with tokens that last minutes
const cloudSignIns = platformApi && session && github && !building && !cfg.system && process.env.NEXGILE_GIT_CREDENTIAL_SOCKET
  ? new CloudSignIns({
    root: sessionIdentityDirOf(process.env.NEXGILE_GIT_CREDENTIAL_SOCKET),
    api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 8_000 }),
    token: session.token,
    workOf: createWorkOf({
      session: id => browserSessions?.signInWork(sessionOfShell(id)) ?? null,
      thread: chat => threadsBackground.beginningOfChat(chat),
      editorOf: personOfOwnSandbox,
      repositoryAt: async folder => (await github!.checkouts.repositoryAt(folder))?.repo ?? null,
      repositories: () => github!.checkouts.connected(),
    }),
    peopleAt: peopleAtShells,
    runsStill: id => terminals.runs(id) || personOfOwnSandbox(id) !== null,
    saved: place => ({ ...getExtraCommandEnv(), ...ownSecrets?.valuesOf(place) }),
    timeScale: cfg.timeScale,
  })
  : null
cloudSignIns?.onHeartbeat(session?.registration.cloudSignInsVersion)
ownSecrets?.onHeartbeat(session?.registration.personalSecretsVersion)
// SCN-7: new lines are compared with public code before there is a pull request, and at each new commit of one
const publicCode = platformApi && session && github && !building
  ? startPublicCodeCheck({ github, configDir: cfg.configDir, api: (timeoutMs, retries) => createPlatformApi({ baseUrl: platformApi.baseUrl, retries, timeoutMs, backoffMs: 250 * cfg.timeScale }), token: session.token, isThread: isThreadSession, timeScale: cfg.timeScale })
  : null
// CTL-7: the sources that each person signs in to with their own account; a turn waits for its answers too
const personSources = platformApi && session && !building
  ? createPersonSources({ cfg, api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 1, timeoutMs: 4_000, backoffMs: 250 * cfg.timeScale }), token: session.token, workspaceId: () => engineWorkspaceId })
  : null
// WIS-3: the wikis of the workspace's repositories, for the start of a chat and for the agent's tool; a turn waits for this one too
const repositoryWiki = platformApi && session
  ? createRepositoryWiki({ api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 3_000 }), token: session.token })
  : null
// WIS-4: the databases of the organisation, for the agent's tools; a turn waits until it is known whether there is one
const databases = platformApi && session && !building
  ? createDatabases({ api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 3_000 }), token: session.token })
  : null
// CLI-7: folders of people's own computers, for their own chats; a turn waits until it is known whether there is one
const computers = platformApi && session && !building
  ? createComputers({ api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 3_000 }), token: session.token })
  : null
setDiskFullSource(() => disk.state().full)
// OPS-13: a turn longer than NEXGILE_RUNNER_MAX_TURN_MINUTES is stopped, with the `cloud.task.durationLimit` notice
setTurnTimeLimit(cfg.maxTurnMinutes * 60_000)
logEvent('runner.turn_time_limit', { minutes: cfg.maxTurnMinutes, from: process.env.NEXGILE_RUNNER_MAX_TURN_MINUTES ? 'NEXGILE_RUNNER_MAX_TURN_MINUTES' : 'default' })
// WEB-14: files larger than one message, through object storage and the internal API (none without the platform)
const fileTransfers = platformApi && session
  ? createFileTransfers({ baseUrl: platformApi.baseUrl, token: session.token, diskFull: () => disk.state().full, room: () => disk.room(), recordsDir: join(cfg.configDir, 'file-imports'), backoffMs: 500 * cfg.timeScale })
  : null
// CLI-5: chats that people move here from their computers, and their folders that belong to no connected repository. They come to the workspace, never to the machine of a thread
const movedFolders = new MovedFolders(cfg.configDir)
const chatMoves = platformApi && session && !building && !cfg.copyOf
  ? new RunnerChatMoves({
    baseUrl: platformApi.baseUrl,
    token: session.token,
    configDir: cfg.configDir,
    workspaceRoot: cfg.workspaceRoot,
    workspace: () => (engineWorkspaceId ? getWorkspaceByNameOrId(engineWorkspaceId) ?? null : null),
    checkouts: () => github?.checkouts.connected() ?? [],
    engine: () => chats,
    newChatId: () => generateSessionId(getWorkspaceByNameOrId(engineWorkspaceId!)!.rootPath),
    sources: () => {
      const root = engineWorkspaceId && getWorkspaceByNameOrId(engineWorkspaceId)?.rootPath
      return root ? loadWorkspaceSources(root).filter(isSourceUsable).map(source => source.config.slug) : []
    },
    moved: movedFolders,
    diskFull: () => disk.state().full,
    used: () => activity.touch('person_active'),
    backoffMs: 1000 * cfg.timeScale,
  })
  : null
// SHW-3: pages of creations that people publish. They are made in the workspace, never on the machine of a thread
const publications = platformApi && session && !building && !cfg.copyOf
  ? new RunnerPublications({
    configDir: cfg.configDir,
    workspace: () => (engineWorkspaceId ? getWorkspaceByNameOrId(engineWorkspaceId) ?? null : null),
    diskFull: () => disk.state().full,
    used: () => activity.touch('person_active'),
  })
  : null
// CLI-8: the platform knows what the chats and threads of the workspace are now. The machine of a thread has none of its own
let workHere: ReturnType<typeof workOfProcess> = null
const workTeller = platformApi && session && !building && !cfg.copyOf
  ? new WorkTeller({
    api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 15_000, logs: 'failures' }),
    token: session.token,
    workspace: () => {
      const workspace = engineWorkspaceId ? getWorkspaceByNameOrId(engineWorkspaceId) : null
      return workspace ? { id: workspace.id, name: workspace.name, root: workspace.rootPath } : null
    },
    work: () => workHere,
    timeScale: cfg.timeScale,
  })
  : null
// SHW-4: the platform has a copy of each chat that is shared alone, and brings what its readers write
let sharedChatsHere: ReturnType<typeof sharedChatsOfProcess> = null
const sharedChats = platformApi && session && !building && !cfg.copyOf
  ? createSharedChats({
    configDir: cfg.configDir,
    api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 20_000, logs: 'failures' }),
    token: session.token,
    workspace: () => (engineWorkspaceId ? getWorkspaceByNameOrId(engineWorkspaceId) ?? null : null),
    chats: () => sharedChatsHere,
    timeScale: cfg.timeScale,
  })
  : null
// AUT-1: the platform knows the workspace's tasks, so that something from outside can start one (none without a platform)
const taskStarts = platformApi && session && !cfg.copyOf
  ? createTaskStarts({
    api: platformApi,
    token: session.token,
    tasks: () => threadsBackground.startableTasks(),
    tellRuns: async (open) => { if (engineWorkspaceId) await browserSessions?.tellTaskRuns(engineWorkspaceId, open) },
    full: () => (engineWorkspaceId && browserSessions?.fullTasks(engineWorkspaceId)) || null,
    heard: async (told) => { if (engineWorkspaceId) await browserSessions?.heardOfTaskStarts(engineWorkspaceId, told) },
    timeScale: cfg.timeScale,
  })
  : null
// AUT-7: goals that are a number begin, and stop, with their switch
onEnabledFeaturesChanged(() => threadsBackground.goalsSwitched())
const emitTaskEvents = (events: Parameters<typeof enqueueRunnerEvents>[0]): void => {
  if (events.length === 0) return
  enqueueRunnerEvents(events)
  eventsFlusher?.kick()
}
// CWK-5: the films of how the changes of cloud runs were tried out
const runFilms = platformApi && session ? createRunFilms({ baseUrl: platformApi.baseUrl, token: session.token, backoffMs: 1000 * cfg.timeScale }) : null
const tellTried = workItemTriedNotifier({
  emit: (events) => {
    enqueueRunnerEvents(events)
    eventsFlusher?.kick()
  },
})
// RUN-05: front matter written as JavaScript would run inside this process when a trusted repository's skill or
// agent file is read; it is refused before the engine reads any file.
refuseScriptFrontMatter()
// Each Git of the workspace runs in its box (git-sandbox), so a repository's own Git settings start nothing outside of it.
setGitIsBoxed(true)
// RUN-05: a thread worktree in the config folder is trusted only while its checkout is (untrusting reaches it too).
setConfigFolderTrustRule(worktreeTrustRule(cfg.configDir))
type HandlerDeps = import('@nexgile/server-core/handlers').HandlerDeps
type SessionManagerT = InstanceType<typeof SessionManager>
type RunnerTerminalsT = import('./terminal.ts').RunnerTerminals

if (process.env.NEXGILE_DEBUG === 'true' || process.env.NEXGILE_DEBUG === '1') enableDebug()

// RUN-12: every provider key and OAuth value the engine reads or saves is kept out of the log lines
registerCredentialValues(getCredentialManager() as unknown as Parameters<typeof registerCredentialValues>[0])

// RUN-04: the credential file's protector, before anything reads the store; a file of a previous key
// is re-encrypted with the current one. Platform mode is not ready while the store cannot be read.
const credentials = await installRunnerCredentials({
  keys: dataKeys,
  workspaceId: servedWorkspaceId,
  credentialsFile: join(cfg.configDir, 'credentials.enc'),
  required: cfg.mode === 'platform',
})
registerReadinessCheck('credentials', () => credentials.ready())

// RUN-20: provider keys stay in this process. The agent processes (Pi, the Claude Code CLI) get a per-session token
// and the key proxy's loopback address; the proxy checks the token, the process and the destination, and puts the key
// from the credential store in. On wherever every command is sandboxed (staging, production), and with
// NEXGILE_KEY_PROXY=1 in development.
// CTL-1: budgets in money. Before each request to a model it is asked whether whoever the work is for may still spend, and what the answer used is counted
let spending: import('./spending/spending.ts').Spending | null = null
if (platformApi && session) {
  const { createSpending } = await import('./spending/spending.ts')
  spending = createSpending({
    configDir: cfg.configDir,
    api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 1, timeoutMs: 10_000, backoffMs: 250 * cfg.timeScale }),
    token: session.token,
    connection: getLlmConnection,
    connections: getLlmConnections,
    hostedConnection: HOSTED_RUNNER_CONNECTION_SLUG,
    report: side => usage.meter.onSideUsage(side),
    waiting: readOutbox,
    log: (fields, level) => logEvent('spending', fields, level),
  })
  usage.setSpending(spending.metered)
}
if (sandboxForced || process.env.NEXGILE_KEY_PROXY === '1') {
  const [{ startRunnerKeyProxy }, { getPiProviderBaseUrls }, { createSignInSources }, { getValidClaudeOAuthToken, refreshChatGptTokens, refreshGitHubCopilotToken }] = await Promise.all([
    import('./key-proxy/start.ts'),
    import('@nexgile/shared/config'),
    import('./key-proxy/sign-ins.ts'),
    import('@nexgile/shared/auth'),
  ])
  /** A ChatGPT or Copilot sign-in as the credential store keeps it. */
  const savedSignIn = async (slug: string) => {
    const saved = await getCredentialManager().getLlmOAuth(slug)
    return saved?.accessToken ? {
      accessToken: saved.accessToken,
      ...(saved.idToken ? { idToken: saved.idToken } : {}),
      ...(saved.refreshToken ? { refreshToken: saved.refreshToken } : {}),
      ...(saved.expiresAt ? { expiresAt: saved.expiresAt } : {}),
    } : null
  }
  try {
    keyProxy = await startRunnerKeyProxy({
      connection: getLlmConnection,
      loadKey: slug => getCredentialManager().getLlmApiKey(slug),
      keyRefused: async slug => orgAi?.keyRefused(slug),
      loadAwsCredentials: slug => getCredentialManager().getLlmIamCredentials(slug),
      loadServiceAccount: async slug => (await getCredentialManager().getLlmServiceAccount(slug))?.serviceAccountJson ?? null,
      piBaseUrls: getPiProviderBaseUrls,
      // RUN-23: a sign-in the policy offers (the kill switch stops new sign-ins, not connections that hold one), kept
      // and refreshed here with the desktop's refresh
      signIns: {
        offered: kind => enabledSignIns(CLOUD_SIGNIN_POLICY, false).has(kind),
        source: createSignInSources({
          claude: {
            saved: async slug => (await getCredentialManager().getLlmOAuth(slug))?.accessToken ?? null,
            current: (slug, refused) => getValidClaudeOAuthToken(slug, undefined, undefined, refused ? { refused } : {}),
          },
          chatgpt: {
            saved: savedSignIn,
            refresh: refreshToken => refreshChatGptTokens(refreshToken),
            save: (slug, signIn) => getCredentialManager().setLlmOAuth(slug, signIn),
          },
          // The Copilot token as the access token, the GitHub token as the refresh token (as the sign-in saves them)
          copilot: {
            saved: savedSignIn,
            refresh: async githubToken => {
              const next = await refreshGitHubCopilotToken(githubToken)
              return { accessToken: next.access, refreshToken: next.refresh, expiresAt: next.expires }
            },
            save: (slug, signIn) => getCredentialManager().setLlmOAuth(slug, signIn),
          },
        }),
      },
      httpHosts: cfg.devEndpointHosts,
      standIns: cfg.testProviderStandIns,
      ...(spending ? { spending: { isOn: spending.isForAll, pass: spending.pass } } : {}),
      ...(messageRules ? { look: { isOn: messageRules.isOn, pass: messageRules.look } } : {}),
      onOutcome: outcome => {
        incrementCounter('runner_key_proxy_requests_total', 1, { result: outcome.result })
        if (outcome.result === 'forwarded' || outcome.result === 'forwarded_anonymous') {
          if (outcome.addedMs !== undefined) metricsRegistry()?.observe('runner_key_proxy_added_seconds', undefined, outcome.addedMs / 1000)
          if (outcome.lookedMs !== undefined && messageRules?.isOn()) metricsRegistry()?.observe('runner_message_rules_seconds', undefined, outcome.lookedMs / 1000)
          return
        }
        // Never the token, the key, a header, the path or a body: what was refused, and for which session
        const fields = { result: outcome.result, ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}), ...(outcome.status ? { status: outcome.status } : {}) }
        logEvent('key_proxy.refused', fields, outcome.result === 'budget_ended' || outcome.result === 'message_rules' ? 'info' : outcome.result === 'upstream_error' || outcome.result === 'no_key' || outcome.result === 'credential_refused' ? 'warn' : 'error')
      },
    })
  } catch (error) {
    fail(`the runner's key proxy cannot start: ${error instanceof Error ? error.message : String(error)}`, 1)
  }
  logEvent('runner.key_proxy', { result: 'listening' })
}

// MCH-2: on the machine of a thread, that thread and the settings of its workspace are here before the engine looks for either. The workspace
// starts for it when it sleeps.
let isOver = false
const lineApi = platformApi && session ? { baseUrl: platformApi.baseUrl, token: session.token } : null
const guestSide = lineApi && cfg.copyOf && !building
  ? await bringGuest({ api: lineApi, cfg, run: randomUUID(), isOver: () => isOver })
  : null
await guestSide?.takeSignIns(getCredentialManager())

// The one engine workspace: a client cannot create one in the cloud (RUN-10), so the runner does; with a
// platform, with one project per connected repository (RUN-03).
try {
  const engineWorkspace = github
    ? await github.bootstrapWorkspace().then(w => ({ id: w.workspaceId, created: w.created }))
    : await ensureEngineWorkspace(cfg.workspaceRoot)
  engineWorkspaceId = engineWorkspace.id
  void orgPlugins?.follow()
  logEvent('runner.engine_workspace', { result: engineWorkspace.created ? 'created' : 'existing', id: engineWorkspace.id })
  github?.attachEngine(githubHostHooks)
  // SHW-8: what an upload left half done when the runner stopped
  void fileTransfers?.settle(engineWorkspace.id).catch(error => logEvent('runner.file_transfers_settle_failed', { reason: (error as Error).name }, 'warn'))
  // RUN-12: runner_threads{state}, read from the projects' threads.json at each export (never starts the threads service)
  if (metrics) {
    const [{ readThreadsIndex, threadState }, { loadWorkspaceProjects }] = await Promise.all([import('@nexgile/shared/threads'), import('@nexgile/shared/projects')])
    const engineWorkspaceId = engineWorkspace.id
    metrics.gauge('runner_threads', () => {
      const root = getWorkspaceByNameOrId(engineWorkspaceId)?.rootPath
      if (!root) return null
      const counts = new Map<string, number>()
      for (const { config } of loadWorkspaceProjects(root)) {
        try {
          for (const thread of readThreadsIndex(root, config.slug).threads) counts.set(threadState(thread), (counts.get(threadState(thread)) ?? 0) + 1)
        } catch {
          // a threads.json that cannot be read counts for nothing (the threads service reports it)
        }
      }
      return THREAD_STATE_LABELS.map(state => ({ labels: { state }, value: counts.get(state) ?? 0 }))
    })
  }
} catch (error) {
  fail(`NEXGILE_CONFIG_DIR: the engine workspace cannot be created (${error instanceof Error ? error.message : String(error)})`, 1)
}

// RUN-04: the workspace's secrets reach the commands agents run, never the runner's own environment.
const workspaceSecrets = platformApi && session
  ? createWorkspaceSecrets({
    api: platformApi,
    token: session.token,
    // RUN-03: Git and gh get the App's token from the credential socket; a secret of the same name would hand a
    // token to every command instead.
    reserved: new Set<string>([...CLAUDE_AUTH_ENV_KEYS, ...MANAGED_ANTHROPIC_AUTH_ENV_KEYS, 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']),
    // WEB-16: the platform's own Google, Microsoft and Slack clients go to the engine's sign-ins, never to process.env
    // (which every agent command and MCP server inherits), at each fetch and cleared at the stop
    onPlatformEnv: env => setBuiltInOAuthClients(env),
    onChange: (before, after) => {
      noteReplacedSecrets(Object.entries(before).filter(([name, value]) => after[name] !== value))
      ownSecrets?.everybodysChanged(before, after)
    },
  })
  : null
if (workspaceSecrets) {
  if (!await fetchInitialSecrets(workspaceSecrets, { deadlineMs: DATA_KEY_DEADLINE_MS * cfg.timeScale, pauseMs: 2_000 * cfg.timeScale })) {
    fail('the workspace secrets could not be fetched; the runner will be started again', EXIT_TEMPFAIL)
  }
  setExtraCommandEnv(() => workspaceSecrets.commandEnv())
}
if (environment) setPlainCommandEnv(() => environment.variables)
// MCH-3: the one build of this machine. Its commands get only the secrets that the description names.
const environmentBuilds = building && github && workspaceSecrets
  ? new EnvironmentBuilds({
    newDisk: volume?.firstStart ?? false,
    host: buildHost(cfg, { github, secrets: () => workspaceSecrets.commandEnv(), diskUsed: () => disk.check().data.usedRatio, machine: () => machine, services: () => sideServices, systemsKnown: async () => { await innerSystems?.known() } }),
  })
  : null
if (environmentBuilds) setExtraCommandEnv(() => environmentBuilds.secretEnv())

// RUN-16: what the runner starts itself (hooks, thread setup, RUN-07's terminals) goes through the launcher, and the
// agents' Bash commands and stdio MCP servers through their session's sandbox, which the forced settings turn on;
// both hide the runner's files and bind in only the Git credential socket. The agents' file tools are refused the
// runner's paths (`cloud-path-guard.ts`).
let sandboxLauncher: { dispose(): Promise<void> } | null = null
// MCH-12: the systems of the company's network that programs in the workspace reach through the platform and the company's relay
let innerSystems: import('./inner-systems/index.ts').InnerSystems | null = null
/** How the commands of a chat reach its servers at `localhost`; null where they share the machine's network, and in a build. */
let chatPorts: import('./chat-ports.ts').ChatPorts | null = null
/** For whom a session's commands work now; set once there are sessions. */
let personOfCommands: (session: string) => string | null = () => null
// MCH-7: the workspace's screen for programs that are no web page; none in an image without its programs
let screen: import('./screen/screen.ts').WorkspaceScreen | null = null
let offerComputerUse: typeof import('./screen/computer-use-host.ts').offerComputerUse
// MCH-5: Docker in the workspace, and the system packages that were added to it
let machine: import('./containers/index.ts').WorkspaceMachine | null = null
// MCH-6: PostgreSQL, MySQL and Redis beside the workspace
let sideServices: import('./side-services/service.ts').SideServices | null = null
// MCH-8: phones for the apps that the workspace builds
let phones: import('./phone/phones.ts').WorkspacePhones | null = null
/** Undefined: the organisation has no phones, or its platform knows none. */
let offerPhones: ((phones: RunnerPhones | undefined) => void) | null = null
let offerPhoneTool: typeof import('./phone/tool.ts').offerPhoneTool
// SHW-6: the editors in the browser, one for each person who opens it
let webEditors: import('./web-editor/editors.ts').WebEditors | null = null
// CLI-4: the shells that people reach with SSH from their own computer, and the workspace's ports
let personShells: import('./tunnels/shells.ts').PersonShells | null = null
const refusedDevServers = refusalLog()
if (sandboxForced) {
  const [
    { createSandboxLauncher, droppedForCommands, makeHiddenFolders, ownHistoryFolder, RUNNER_CHATS_PORTS_FOLDER, sandboxEnv },
    { setCommandLauncher },
    { setCommandEnvRule },
    { engineTempRoot, getSandboxBackend },
    { cloudDenyList, setCloudDenyList, setCloudPathGuardObserver },
    { browsersFolder, linkImageBrowsers, linkImagePythons, linkNodeHeaders, makeLoginFiles, makeToolFolders, pythonsFolder, toolFolders, COMMANDS_BASH_ENV },
    { setHostHomeFolders },
    { WorkspaceScreen },
    { SCREEN_PICTURE_DIR, SCREEN_SOCKET_DIR, ScreenServer },
    { SCREEN_FEATURE },
    { cgroupFreeMb, cgroupLimitMb },
    { WITHOUT_PLATFORM, WorkspaceMachine },
    { RUNNER_DOCKER_FOLDER, dockerDiskFolder, dockerFiles },
    { systemFolder },
    { prepareCard },
    { editorFolder },
    { databasesInstalled, RUNNER_SERVICES_FOLDER, servicesDataFolder, servicesFiles },
    { SideServices },
    { scriptRunner },
    { hasContainers, SIDE_SERVICES_FEATURE },
    { setWorkspaceMachine },
    { phoneFiles, phonesDataFolder, RUNNER_PHONES_FOLDER },
    { shellsFolder },
    { agentView },
    { setAgentView },
    { ChatPorts },
  ] = await Promise.all([
    import('./sandbox-launcher.ts'),
    import('@nexgile/shared/sandbox/command-launcher'),
    import('@nexgile/shared/sandbox/command-env'),
    import('@nexgile/shared/sandbox'),
    import('@nexgile/shared/agent/cloud-path-guard'),
    import('./tool-folders.ts'),
    import('@nexgile/shared/agent/folder-scope'),
    import('./screen/screen.ts'),
    import('./screen/server.ts'),
    import('@nexgile/shared/protocol'),
    import('@nexgile/shared/utils/cgroup-memory'),
    import('./containers/index.ts'),
    import('./containers/folder.ts'),
    import('./system/packages.ts'),
    import('./graphics.ts'),
    import('./web-editor/folder.ts'),
    import('./side-services/folder.ts'),
    import('./side-services/service.ts'),
    import('./side-services/run-script.ts'),
    import('@nexgile/shared/protocol'),
    import('@nexgile/shared/agent/workspace-machine'),
    import('./phone/folder.ts'),
    import('./tunnels/folder.ts'),
    import('./agent-view.ts'),
    import('@nexgile/shared/sandbox/agent-view'),
    import('./chat-ports.ts'),
  ])
  const folderFailed = (folder: string, error: unknown) => logEvent('runner.tool_folder', { result: 'error', folder, reason: error instanceof Error ? error.message : String(error) }, 'warn')
  makeToolFolders(cfg.homeDir, folderFailed)
  if (ownSystem() === 'macos') makeLoginFiles(cfg.homeDir, process.env.PATH ?? '', folderFailed)
  // Before the first command: a sandbox hides what is there when it is made
  mkdirSync(engineTempRoot(), { recursive: true, mode: 0o700 })
  makeHiddenFolders({ dataDir: cfg.dataDir, homeDir: cfg.homeDir }, folderFailed)
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) linkImageBrowsers(cfg.homeDir, process.env.PLAYWRIGHT_BROWSERS_PATH, folderFailed)
  if (process.env.UV_PYTHON_INSTALL_DIR) linkImagePythons(cfg.homeDir, process.env.UV_PYTHON_INSTALL_DIR, folderFailed)
  linkNodeHeaders(cfg.homeDir, undefined, folderFailed)
  const card = prepareCard(process.env)
  if (card) logEvent('runner.graphics_card', { devices: card.devices.length, files: card.files }, card.devices.length > 0 ? 'info' : 'error')
  const tokenFiles = [cfg.credentialFile, cfg.devTokenFile, cfg.devDataKeyFile].filter((p): p is string => !!p)
  const paths: import('./sandbox-launcher.ts').RunnerSandboxPaths & { toolFolders: string[] } = {
    dataDir: cfg.dataDir,
    configDir: cfg.configDir,
    homeDir: cfg.homeDir,
    workspaceRoot: cfg.workspaceRoot,
    // RUN-03 sets it when GitHub access starts (a runner with a platform)
    ...(process.env.NEXGILE_GIT_CREDENTIAL_SOCKET ? { gitCredentialSocket: process.env.NEXGILE_GIT_CREDENTIAL_SOCKET } : {}),
    ...(personGit ? { sessionGitDir: personGit.root } : {}),
    ...(cloudSignIns ? { sessionIdentityDir: cloudSignIns.root } : {}),
    ...(ownSecrets ? { ownSecretsDir: ownSecrets.root } : {}),
    tokenFiles,
    toolFolders: toolFolders(cfg.homeDir),
    ...(existsSync(COMMANDS_BASH_ENV) ? { bashEnvFile: COMMANDS_BASH_ENV } : {}),
    ...(ScreenServer.installed() ? { screenSocketDir: SCREEN_SOCKET_DIR } : {}),
    dockerFolder: dockerFiles(RUNNER_DOCKER_FOLDER).shared,
    systemFolder: systemFolder(cfg.dataDir),
    servicesFolder: servicesFiles(RUNNER_SERVICES_FOLDER).shared,
    ...(building || cfg.system ? {} : { phonesFolder: phoneFiles(RUNNER_PHONES_FOLDER).shared }),
  }
  // They live in the network of a command's sandbox, which Windows and macOS do not have (MCH-11). A build has those that are open for its repositories
  if (platformApi && session && !cfg.system) {
    const { InnerSystems, innerSystemsFolder } = await import('./inner-systems/index.ts')
    paths.systemsFolder = innerSystemsFolder(cfg)
    innerSystems = new InnerSystems({
      folder: paths.systemsFolder,
      dockerPorts: dockerFiles(RUNNER_DOCKER_FOLDER).ports,
      services: paths.servicesFolder,
      system: paths.systemFolder,
      phonePorts: paths.phonesFolder && phoneFiles(RUNNER_PHONES_FOLDER).ports,
      card: card?.devices,
      api: platformApi,
      token: session.token,
      runtime: bridgeRuntime.path ?? process.execPath,
      extraCertificates: process.env.NODE_EXTRA_CA_CERTS,
      personOf: id => personOfCommands(id),
    })
  }
  if (!building && !cfg.system) {
    paths.chatsPortsFolder = RUNNER_CHATS_PORTS_FOLDER
    chatPorts = new ChatPorts({
      root: paths.chatsPortsFolder,
      // Both are made below, before the first session
      servers: () => devServerSockets?.inboundSockets() ?? [],
      chatOfApp: (owner) => {
        const threadId = threadOfApp(owner)
        return threadId === null ? null : threadsBackground.threadAndChat({ threadId })?.sessionId ?? null
      },
    })
    chatPorts.open()
  }
  // The session sandboxes of this process tree (the Pi subprocess's too) hide and bind the same
  Object.assign(process.env, sandboxEnv(paths))
  const dropped = droppedForCommands([...CLAUDE_AUTH_ENV_KEYS, ...MANAGED_ANTHROPIC_AUTH_ENV_KEYS, 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'])
  // Commands and MCP servers never get a runner variable or an AI connection's credentials from this process
  setCommandEnvRule(name => name.startsWith('NEXGILE_RUNNER_') || dropped.has(name))
  const launcher = createSandboxLauncher({
    paths,
    ...(cfg.system === 'windows' ? { withoutSandbox: true as const } : {}),
    env: { dropped, workspaceSecrets: () => getExtraCommandEnv(), pathDropped: () => (gitSandbox ? [gitSandbox.binDir] : []), replaced: { PLAYWRIGHT_BROWSERS_PATH: browsersFolder(cfg.homeDir), UV_PYTHON_INSTALL_DIR: pythonsFolder(cfg.homeDir) } },
    limitRun: () => wrapper.argv ?? [],
    // `portRouter` is made below; a command asks only once the runner serves
    // CTL-6: whoever sits there brings the sets of rules of their groups
    ...(rules ? { terminalRules: (sessionId, terminalId) => rules.atTerminal(sessionId, peopleAtShells(terminalId ?? sessionId)) } : {}),
    ...(cloudSignIns ? { signsIn: (id, isShell) => cloudSignIns.commandBegins(id, isShell) } : {}),
    devServerRoute: (sessionId, ownSockets) => commandDevServerRoute({ ports: portRouter, sessionId, ownSockets, refused: refusedDevServers }),
    onLaunch: (outcome) => {
      incrementCounter('runner_sandbox_launch_total', 1, { purpose: outcome.purpose, result: outcome.result })
      if ('reason' in outcome) logEvent('sandbox.launch_refused', { purpose: outcome.purpose, reason: outcome.reason }, 'error')
    },
  })
  setCommandLauncher(launcher.launch)
  sandboxLauncher = launcher
  setCloudDenyList([
    ...cloudDenyList({ dataDir: cfg.dataDir, configDir: cfg.configDir, homeDir: cfg.homeDir }),
    { path: '/run/nexgile-dev', pathClass: 'run', kind: 'tree' },
    ...[RUNNER_DOCKER_FOLDER, dockerDiskFolder(cfg.dataDir), paths.systemFolder!, editorFolder(cfg.dataDir), RUNNER_SERVICES_FOLDER, servicesDataFolder(cfg.dataDir), RUNNER_PHONES_FOLDER, phonesDataFolder(cfg.dataDir)].map(path => ({ path, pathClass: 'volume' as const, kind: 'tree' as const })),
    // What the runner keeps for the commands of one person or one chat (MCH-12, PRQ-6, MCH-13, CTL-8): no agent reads it for another one
    ...[paths.systemsFolder, paths.sessionGitDir, paths.sessionIdentityDir, paths.ownSecretsDir, paths.chatsPortsFolder].flatMap(path => (path ? [{ path, pathClass: 'run' as const, kind: 'tree' as const }] : [])),
    { path: ownHistoryFolder(cfg.homeDir), pathClass: 'home', kind: 'tree' },
    { path: shellsFolder(cfg.dataDir), pathClass: 'volume', kind: 'tree' },
    { path: SCREEN_PICTURE_DIR, pathClass: 'run', kind: 'tree' },
    // What Bun made of the runner's own code, which it takes from there the next time
    ...(process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH?.startsWith('/') ? [{ path: process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH, pathClass: 'run' as const, kind: 'tree' as const }] : []),
    ...tokenFiles.map(path => ({ path, pathClass: 'run' as const, kind: 'file' as const })),
  ])
  // The home folder is the workspace's, not a person's: reading it, or writing where a build keeps its files, asks nothing
  setHostHomeFolders({ home: cfg.homeDir, writable: [`${cfg.homeDir}/.cache`, ...paths.toolFolders] })
  setCloudPathGuardObserver((refusal) => {
    incrementCounter('runner_file_tool_refused_total', 1, { path_class: refusal.pathClass })
    logEvent('sandbox.file_tool_refused', { tool: refusal.tool, pathClass: refusal.pathClass, ...(refusal.sessionId ? { sessionId: refusal.sessionId } : {}) }, 'warn')
  })
  // The bubblewrap probe, once: without it every command would fail, so the runner stays out of service
  const backend = cfg.system === 'windows' ? { kind: null, reason: 'Windows has no sandbox for its own programs' } : await getSandboxBackend()
  if (cfg.system === 'windows') {
    logEvent('runner.sandbox', { backend: null, reason: backend.reason, effect: "commands run with the rights of the agent's own user of this machine" }, 'warn')
  } else {
    logEvent('runner.sandbox', { backend: backend.kind ?? null, ...(backend.kind ? {} : { reason: backend.reason, effect: 'every command fails until the host allows user namespaces' }) }, backend.kind ? 'info' : 'error')
    registerReadinessCheck('sandbox', () => backend.kind === (cfg.system ? 'sandbox-exec' : 'bwrap'))
  }
  // Between the question of a file tool and what it opens, a command may put a link there (#2305). A development runner may be root, whose commands could not have
  // their sandbox in there
  if (backend.kind === 'bwrap' && process.getuid?.() !== 0) {
    // There from the start on, as it does not see a folder that comes while it works
    for (const folder of ['agents', 'skills', 'worktrees']) mkdirSync(join(cfg.configDir, folder), { recursive: true })
    setAgentView(agentView(paths))
  }
  if (platformApi) keepEnabledFeaturesIn(join(cfg.configDir, 'enabled-features.json'))
  if ((paths.screenSocketDir && backend.kind === 'bwrap') || (cfg.system && !building)) {
    const workspaceScreen = new WorkspaceScreen({
      ...(cfg.system ? { own: { system: cfg.system, folder: join(cfg.dataDir, 'screen') } } : {}),
      launch: launcher.launch, memoryMb: cgroupLimitMb() ?? totalmem() / 1024 / 1024, timeScale: cfg.timeScale,
      // Its films are put together by a page of the agent's browser, which is made below
      film: { dir: join(cfg.configDir, 'screen', 'film'), openPage: () => browserHost.manager.openFilmPage() },
    })
    screen = workspaceScreen
    ;({ offerComputerUse } = await import('./screen/computer-use-host.ts'))
    // In every command's sandbox from the first on, with a socket in it once the screen is offered
    if (!cfg.system) mkdirSync(paths.screenSocketDir!, { recursive: true, mode: 0o755 })
    const offer = () => { void workspaceScreen.setOn(!platformApi || isFeatureEnabled(SCREEN_FEATURE)) }
    onEnabledFeaturesChanged(offer)
    offer()
  }
  machine = new WorkspaceMachine({
    launch: launcher.launch, dataDir: cfg.dataDir, configDir: cfg.configDir, homeDir: cfg.homeDir, workspaceRoot: cfg.workspaceRoot,
    memoryMb: cgroupLimitMb(), commandNproc, system: cfg.system,
    // Those of the company's machine, and those of the relays into its network (MCH-12)
    extraCertificates: [process.env.NODE_EXTRA_CA_CERTS, innerSystems?.certificates].filter(file => file !== undefined),
    offer: session ? session.registration.containers : WITHOUT_PLATFORM, timeScale: cfg.timeScale,
    tell: session
      ? (event) => {
        enqueueRunnerEvents([event])
        eventsFlusher?.kick()
      }
      : null,
  })
  await machine.prepare()
  sideServices = new SideServices({
    launch: launcher.launch, dataDir: cfg.dataDir, workspaceId: session?.registration.workspace.id ?? 'dev', workspaceRoot: cfg.workspaceRoot, worktrees: join(cfg.configDir, 'worktrees'),
    isOffered: () => !platformApi || isFeatureEnabled(SIDE_SERVICES_FEATURE),
    ...(cfg.system ? { root: join(cfg.dataDir, 'service-commands') } : {}),
    unsupported: backend.kind !== 'bwrap' ? 'This machine cannot keep the programs of a workspace apart, so it has no databases.' : databasesInstalled() ? null : 'The runner of this workspace has no databases.',
    runScript: scriptRunner(),
    containerPorts: () => machine?.state().docker.ports ?? [],
    timeScale: cfg.timeScale,
    ...(session ? { tell: (event) => {
      enqueueRunnerEvents([event])
      eventsFlusher?.kick()
    } } : {}),
  })
  await sideServices.prepare()
  onEnabledFeaturesChanged(() => sideServices?.look())
  if (backend.kind === 'bwrap' && !building) {
    const [{ WorkspacePhones }, { phonePlace }, { Layers }] = await Promise.all([
      import('./phone/phones.ts'), import('./phone/place.ts'), import('./layers/layer.ts'),
    ])
    const folder = phonesDataFolder(cfg.dataDir)
    const layersFolder = join(folder, 'layers')
    const madeUp = cfg.phonesOnTrial === 'made-up' ? await (await import('./phone/trial.ts')).madeUpAndroid(cfg.layersUrl!).catch(() => null) : undefined
    const workspacePhones = new WorkspacePhones({
      launch: launcher.launch, files: phoneFiles(RUNNER_PHONES_FOLDER), dataFolder: folder, layersFolder,
      layers: new Layers({ folder: layersFolder, ...(cfg.layersUrl && { mirror: cfg.layersUrl }) }),
      homeDir: cfg.homeDir, place: phonePlace({ trial: madeUp === null ? null : cfg.phonesOnTrial ?? null }), ...(madeUp && { android: madeUp, freeDiskBytes: () => Infinity }), memoryMb: cgroupLimitMb(), freeMemoryMb: () => cgroupFreeMb() ?? freemem() / 1024 / 1024, cores: availableParallelism(),
      runtime: bridgeRuntime.path ?? process.execPath, timeScale: cfg.timeScale,
      toWorkspace: port => portRouter.connect(port), workspacePorts: async () => (await portRouter.ports()).map(({ port }) => port),
      film: { dir: join(cfg.configDir, 'phones', 'film'), openPage: () => browserHost.manager.openFilmPage() },
    })
    phones = workspacePhones
  }
  if (cfg.system === 'macos' && !building) {
    phones = await (await import('./phone/ios/index.ts')).macPhones({
      folder: phonesDataFolder(cfg.dataDir), homeDir: cfg.homeDir, timeScale: cfg.timeScale, film: { dir: join(cfg.configDir, 'phones', 'film'), openPage: () => browserHost.manager.openFilmPage() },
    })
  }
  if (phones) {
    const offer = phones
    offerPhones = (offered) => { offer.setOffer(offered !== undefined, offered?.licenceAccepted === true) }
    offerPhones(session ? session.registration.phones : { licenceAccepted: true })
    ;({ offerPhoneTool } = await import('./phone/tool.ts'))
  }
  setWorkspaceMachine(() => {
    const { docker, packages } = machine!.state()
    return {
      docker: hasContainers(docker.status), packages: packages.status === 'ready' || packages.status === 'working',
      phones: phones?.facts() ?? null,
      databases: sideServices!.running()?.map(one => ({ ...one, name: `${one.name} ${one.version}` })) ?? null,
      // the platform calls every workspace so in which an agent alone works, and gives none of them the organisation's secrets
      secrets: session?.registration.workspace.kind === 'specs_agent' ? 'never' : Object.keys(getSecretCommandEnv()).length > 0 ? 'some' : 'none',
      // not where an agent alone works: nobody reads there who could prepare anything
      couldBePrepared: !environment && PEOPLES_WORKSPACES.has(session?.registration.workspace.kind ?? '') && isFeatureEnabled(ENVIRONMENTS_FEATURE),
    }
  })
  // The editor in the browser is a program for Linux
  if (platformApi && session && !building && !cfg.system) {
    const [{ WebEditors }, { Layers }, { WEB_EDITOR_LAYER }, { WEB_EDITOR_FEATURE }, { loadEditorSettingsState }, { isFolderTrusted }, { TERMINAL_FEATURE }] = await Promise.all([
      import('./web-editor/editors.ts'), import('./layers/layer.ts'), import('./web-editor/version.ts'), import('./web-editor/way.ts'), import('@nexgile/shared/editor-settings/storage'), import('@nexgile/shared/config/trusted-folders'),
      import('./terminal.ts'),
    ])
    const layers = new Layers({ folder: join(editorFolder(cfg.dataDir), 'layers'), ...(cfg.layersUrl && { mirror: cfg.layersUrl }) })
    layers.tidy(WEB_EDITOR_LAYER)
    const editors = new WebEditors({
      launch: launcher.launch, layers, dataDir: cfg.dataDir, configDir: cfg.configDir, homeDir: cfg.homeDir, workspaceRoot: cfg.workspaceRoot, timeScale: cfg.timeScale,
      ...(cfg.extensionStoreUrl && { store: cfg.extensionStoreUrl }),
      env: () => process.env,
      isOn: () => !isFeatureDisabled(WEB_EDITOR_FEATURE) && !isFeatureDisabled(TERMINAL_FEATURE),
      workspaceSettings: () => loadEditorSettingsState().values,
      isTrusted: isFolderTrusted,
      ...(personGit ? { personGit } : {}),
      ...(ownSecrets ? { ownSecrets } : {}),
      keep: async (person, change) => (await platformApi!.call({ method: 'POST', route: RUNNER_WEB_EDITOR_ROUTE, token: session!.token(), body: { person, change }, schema: RunnerWebEditorKept })).result,
      used: () => activity.touch('person_active'),
    })
    onDisabledFeaturesChanged(() => { void editors.applySwitch() })
    webEditors = editors
    const { PersonShells } = await import('./tunnels/shells.ts')
    const shells = new PersonShells({
      launch: launcher.launch, dataDir: cfg.dataDir, configDir: cfg.configDir, homeDir: cfg.homeDir, workspaceRoot: cfg.workspaceRoot, timeScale: cfg.timeScale, node: defaultNodePath(),
      env: () => process.env,
      variables: () => getExtraCommandEnv(),
      startFolder: () => {
        const [only, ...more] = github?.checkouts.connected() ?? []
        return only && more.length === 0 && existsSync(only.path) ? only.path : cfg.workspaceRoot
      },
      isOn: tunnelsAreOn,
      processes: () => (wrapper.argv ? commandNproc : undefined),
      ...(platformApi && session && { stillMay: tunnelAsker(createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 1, timeoutMs: 10_000, backoffMs: 250 * cfg.timeScale, logs: 'failures' }), session.token) }),
      ...(personGit ? { personGit } : {}),
      ...(ownSecrets ? { ownSecrets } : {}),
      ports: { attempt: (port, order) => portRouter.attempt(port, order) },
      whatIs: port => sideServices?.running()?.find(one => one.port === port)?.kind ?? (machine?.state().docker.ports.includes(port) ? 'container' : null),
    })
    onDisabledFeaturesChanged(() => { void shells.applySwitch() })
    personShells = shells
  }
}

// RUN-05: repository trust. The reconcile runs before the engine starts, so before anything can start a thread
// in a checkout whose two trust files disagree (fail closed).
const trust = new TrustService({
  configDir: cfg.configDir,
  homeDir: cfg.homeDir,
  workspaceRoot: cfg.workspaceRoot,
  checkouts: () => [...(github?.checkouts.connected() ?? []), ...movedFolders.all()],
  emit: (events: RunnerEventEntry[]) => {
    enqueueRunnerEvents(events)
    eventsFlusher?.kick()
  },
  statusChanged: () => {
    const g = github
    if (g) pushCloudWorkspaceStatus(trust.decorate(g.checkouts.status()))
  },
  threads: {
    schedule: async folder => (await import('@nexgile/server-core/handlers/rpc/threads')).scheduleThreadsInFolder(folder),
    pause: async folder => (await import('@nexgile/server-core/handlers/rpc/threads')).pauseThreadsInFolder(folder),
  },
})
setTrustService(trust)
// The folder that holds the checkouts, where a chat starts when there are several, is trusted while all of them are.
setHostFolderTrustRule(workspaceRootTrustRule(cfg.workspaceRoot, () => github?.checkouts.connected() ?? []))
setHostTrustableRule(folder => trust.refusal(folder) === null || trust.repositoryAround(folder) !== null)
github?.setTrust({ decorate: status => trust.decorate(status), afterSync: () => trust.refreshChanges() })
{
  const { untrusted } = await trust.reconcile()
  logEvent('trust.reconcile', { result: 'ok', untrusted: untrusted.length, trusted: Object.keys(trust.record.all()).length })
}

// SAG-07: the hosted code index, one per connected repository, caught up to its default branch after each sync
// (so pushes made while the runner slept are applied at wake); served to platform-api's code-index service only.
let codeIndex: import('./code-index.ts').RunnerCodeIndex | null = null
/** The indexes of releases that chats opened (RPO-10). */
let releaseIndexes: import('@nexgile/server-core/services/code-index').RepoCodeIndexes | null = null
/** The code graphs of the agent's `nxgraph_*` tools, built from the code index's worktrees (docs/cloud/code-graph.md). */
let codeGraph: import('./code-graph.ts').RunnerCodeGraphs | null = null
/** The index and the graph as files that platform-api keeps (WIS-1, docs/cloud/code-index-on-the-platform.md). */
let codePacks: import('@nexgile/server-core/services/code-index').CodePacks | null = null
/** The chats, once they are there: a graph's build gets the memory of those that nobody works in. */
let chats: InstanceType<typeof SessionManager> | null = null
/** Which commits changed some lines, for platform-api (DBR-3.2). */
let codeHistory: import('@nexgile/server-core/handlers/rpc/code-history').CodeHistorySource | null = null
if (github && !building) {
  const g = github
  const { createRunnerCodeIndex, serveSessions } = await import('./code-index.ts')
  const { createCodeIndexReporter } = await import('./code-index-report.ts')
  const reporter = platformApi && session
    ? createCodeIndexReporter({
      api: platformApi,
      token: session.token,
      repositoryId: repository => g.checkouts.connected().find(c => c.nameWithOwner === repository)?.id ?? null,
    })
    : null
  const index = createRunnerCodeIndex({
    workspaceRoot: cfg.workspaceRoot,
    cacheDir: join(cfg.configDir, 'code-index'),
    checkouts: () => g.checkouts.connected(),
    gitTransportArgs: () => g.gitTransportArgs(),
    onIndexed: (root, commit) => {
      codeGraph?.indexed(root, commit)
      void g.checkouts.followIndexed(root.mountPath)
    },
    onContentRead: (root, read) => reporter?.report(root, read),
  })
  codeIndex = index
  serveSessions(index)
  metrics?.gauge('runner_code_index_files', () => index.indexes.fileCount())
  const { startRunnerCodeGraphs } = await import('./code-graph.ts')
  // A chat that works in the workspace root sees each file once: no copy in its searches or in the editor's explorer
  const { hideExplorerEntries } = await import('@nexgile/server-core/services/explorer')
  leaveOutOfSearches(cfg.workspaceRoot, WORKSPACE_OWN_FOLDERS)
  hideExplorerEntries(cfg.workspaceRoot, [...WORKSPACE_OWN_FOLDERS, SEARCH_IGNORE_FILE])
  const graph = startRunnerCodeGraphs({
    workspaceRoot: cfg.workspaceRoot,
    roots: () => index.roots(),
    commitOf: repository => index.indexes.commitOf(repository),
    releases: () => g.releases.roots(),
    // The question has a minute, and the graph answers first
    testCalls: async (repository, routes, testsOf) => {
      const answer = await index.indexes.apiCalls({ repository, names: [], servers: [], routes, fields: [] }, { testsOf, readMs: 15_000 })
      return answer.state === 'answered' ? { calls: answer.calls, isCut: answer.isCut || answer.more > 0 } : null
    },
    chats: () => chats,
  })
  codeGraph = graph
  // RPO-5.1: what the agent opens on demand is indexed too, and its code graph goes with it
  g.setReadingIndex({
    open: repository => index.indexes.open(repository),
    close: async repository => {
      await index.indexes.close(repository)
      graph?.synced()
    },
    status: () => index.indexes.status(),
    searchHeld: (at, query, limits) => index.indexes.searchHeld(at, query, limits),
    copyBytes: path => index.indexes.copyBytes(path),
    dropCopy: path => index.indexes.dropCopy(path),
  })
  const { startRunnerCodePacks } = await import('./code-packs.ts')
  codePacks = startRunnerCodePacks({
    connected: () => g.checkouts.connected(),
    reading: g.reading,
    refresh: () => g.refreshRepositories(),
    indexes: index.indexes,
    graph: graph?.pack ?? null,
    folder: join(cfg.configDir, 'code-packs'),
  })
  // RPO-10: a release is indexed when a chat opens it
  const ofReleases = index.releaseIndexes(() => g.releases.roots())
  releaseIndexes = ofReleases
  g.setReleaseCode({
    rootOf: repository => index.roots().find(root => root.repository === repository),
    open: name => ofReleases.open(name),
    close: name => ofReleases.close(name),
    searchHeld: (at, query, limits) => ofReleases.searchHeld(at, query, limits),
    dropCopy: path => ofReleases.dropCopy(path),
    changed: () => graph?.synced(),
  })
  if (graph) metrics?.gauge('runner_code_graph_files', () => graph.graphs.fileCount())
  const { runnerCodeHistorySource, startRunnerCodeHistory } = await import('./code-history.ts')
  const history = { roots: () => index.roots(), gitTransportArgs: () => g.gitTransportArgs() }
  startRunnerCodeHistory(history)
  codeHistory = runnerCodeHistorySource({ ...history, reading: g.reading })
  g.onSynced(() => {
    void g.releases.sweep().then(() => graph?.synced())
    void index.catchUp()
    // DBR-1.2: a deleted import leaves no files and no index behind; what fails now is tried again after the next sync
    for (const copy of g.checkouts.removedCopies()) {
      // RPO-5.1: one the agent opens on demand now keeps its files, and goes with that list
      if (g.reading.owns(copy.path)) continue
      void index.removeFiles(copy.nameWithOwner).then(() => { g.checkouts.forgetCopy(copy) }, error => logEvent('github.checkout', { repository: copy.nameWithOwner, action: 'remove_copy', result: 'error', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn'))
    }
    void reporter?.flush()
  })
}

// RUN-08: busy or idle (PLT-07 stops a workspace idle for its period), for the status heartbeat and the drain.
/** Sends a heartbeat shortly (what it reports changed); null until the heartbeat runs. */
let beatSoon: ((room?: number) => void) | null = null
const machineLoad = new MachineLoadReader({ dataDir: cfg.dataDir })
const activity = new ActivityTracker({
  personActiveMs: Math.max(1_000, Math.round(PERSON_ACTIVE_MS * cfg.timeScale)),
  pollMs: Math.max(200, Math.round(ACTIVITY_POLL_MS * cfg.timeScale)),
  timeScale: cfg.timeScale,
  onChange: (_state, isWorkTurned) => beatSoon?.(isWorkTurned ? QUICK_BEATS_FOR_WORK : undefined),
})
/** Scheduled runs wait while OPS-16 switched `cloud.tasks.start` off, while the runner drains and once it stops. */
const tasksHeld = (): boolean => isFeatureDisabled(TASKS_START_FEATURE) || runnerState.draining === true || runnerState.stopping
// MCH-2: the schedules of a workspace are not those of the machines of its threads
/** Until the background work starts, nothing that a task needs is there, and what comes due meanwhile is `scheduleWatch`'s. */
let areSchedulesReady = false
const holdSchedules = (): void => setSchedulerPaused(!areSchedulesReady || tasksHeld() || guestSide !== null)
holdSchedules()
const reporter = new StatusReporter({
  activity,
  stopping: () => runnerState.stopping,
  // RUN-01's stop; `shutdown` is wired below, before any heartbeat can answer
  stop: reason => { void shutdown.trigger(reason) },
  shutdownMs: cfg.shutdownMs,
  onDrain: () => {
    runnerState.draining = true
    void health.refresh()
    holdSchedules()
    // a runner that stops a second later has no other beat for it
    beatSoon?.(Infinity)
  },
})
// RUN-08 step 6: threads a stop cut off are resumed by themselves (at most 3 times a day each)
const autoResume = new AutoResume({
  configDir: cfg.configDir,
  engine: {
    projects: () => threadsBackground.threadsProjects(),
    appClosed: p => threadsBackground.appClosedThreadsOf(p),
    resume: (workspaceId, projectId, ids) => threadsBackground.resumeThreads(workspaceId, projectId, ids),
  },
  emit: (events: RunnerEventEntry[]) => {
    enqueueRunnerEvents(events)
    eventsFlusher?.kick()
  },
  held: tasksHeld,
  hasPerson: () => activity.state().activeClients > 0,
  // A thread is woken in its chat, which the engine may still be reading from disk just after a start (DSK-13)
  sessionsLoaded: async () => { await browserSessions?.waitForSessionsLoaded() },
})
// RUN-08 step 7: scheduled times that pass while the runner is stopped or switched off are counted; what passed a moment ago runs late.
// The tasks that came along with the copy for a thread's machine are its workspace's
const scheduleWatch = new ScheduleWatch({
  configDir: cfg.configDir,
  matchers: () => (guestSide || building ? [] : [...threadsBackground.scheduledMatchers(), ...threadsBackground.pageRefreshes()]),
  nextCronRun,
  switchedOff: () => isFeatureDisabled(TASKS_START_FEATURE),
  isEnding: () => runnerState.draining === true || runnerState.stopping,
  runLate: runs => { void chats?.runLate(runs).catch((error: unknown) => logEvent('schedule.late', { result: 'not_started', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')) },
  caredForUntil: at => {
    setSchedulesCaredForUntil(at)
    areSchedulesReady = true
    holdSchedules()
  },
})

// RUN-10: every call is checked against the cloud channel table (host, status, role, platform callers).
// MCH-1: the workspace stands still for the moment in which its volume is copied for a thread
const volumeHold = new VolumeHold({ dataDir: cfg.dataDir, workspaceRoot: cfg.workspaceRoot, ownsContainer: cfg.mode === 'platform' })
// MCH-2: what pages ask about a thread on a machine of its own goes there, and what pages of the workspace see of this machine's thread goes to them
const homeSide = lineApi && !cfg.copyOf && !building
  ? createHome({
    api: lineApi,
    cfg,
    workspaces: () => getWorkspaces(),
    credentials: getCredentialManager(),
    farThreads: () => threadsBackground.farThreads(),
    server: () => rpcServer,
  })
  : null
const guard = createRunnerGuard(cfg.testHandlers, {
  waitsFor: ctx => volumeHold.waitsFor(ctx),
  ...(homeSide ? { route: homeSide.route } : {}),
  ...(guestSide ? { onPush: guestSide.pushed } : {}),
  onAnswer: () => autoResume.personCame(),
})
/** How long the machine of a finished thread stays for somebody who used it, unless the workspace says that another thread waits for its place. */
const THREAD_USED_MS = 10 * 60_000
/** When somebody last used the thread of this machine: a page of the workspace, or a visitor of its app. */
let usedAt = 0
const used = (): void => {
  usedAt = Date.now()
  activity.touch('person_active')
}

// RUN-06: the agent's browser, headless Chromium behind the browser proxy (browser.ts). Chromium starts
// on the first browser call, not here. Each chat's browser uses the main profile of the member who
// started it (`startedBy`), and a project's .nexgile/browser.json applies, as on desktop (BRW-01).
// RUN-17: the browser, thread apps and their port checks reach the workspace's dev servers through their sandboxes'
// inbound sockets, which the dev-server host lists (`terminals`, made below; nothing asks before the first session)
let devServerSockets: RunnerTerminalsT | null = null
const portRouter = createRunnerPortRouter({ inboundSockets: () => [...(devServerSockets?.inboundSockets() ?? []), ...(machine?.inboundSockets() ?? []), ...(webEditors?.inboundSockets() ?? []), ...(personShells?.inboundSockets() ?? [])] })
// SHW-9: the sign-ins of test environments that hold for the whole organisation, and what the browsers here have of them
const sharedBrowserSignIns = platformApi && session && !building
  ? new BrowserSignIns({
    configDir: cfg.configDir,
    api: createPlatformApi({ baseUrl: platformApi.baseUrl, retries: 0, timeoutMs: 8_000, logs: 'failures' }),
    token: session.token,
    browsers: () => browserManager,
  })
  : null
let browserManager: Pick<import('@nexgile/browser-host').HeadlessBrowserPaneManager, 'sharedSignInIds' | 'sharedSignInsEnded'> | null = null
const browserHost = await createHeadlessBrowserHost({
  configDir: cfg.configDir,
  runnerMode: cfg.mode,
  environment: cfg.environment,
  browser: cfg.browser,
  ...(process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS !== undefined ? { allowedDomains: process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS } : {}),
  ...(secrets.browseSecret ? { browseSecret: secrets.browseSecret } : {}),
  memberOf: sessionId => browserSessions?.sessions.get(sessionId)?.startedBy ?? null,
  signInsRefusal: ({ sessionId, member }) => (sessionId ? personRefusal(sessionId, 'sign_ins') : people.refusal(member ? [member] : people.everybody(), 'sign_ins')),
  ...(sharedBrowserSignIns ? { sharedSignIns: sharedBrowserSignIns } : {}),
  projectFolderOf: (sessionId, workspaceId) => {
    const sm = browserSessions
    const managed = sm?.sessions.get(sessionId)
    const workspace = managed?.workspace ?? (workspaceId ? getWorkspaceByNameOrId(workspaceId) : null)
    if (!sm || !workspace) return null
    // RUN-18: a chat at the workspace's folder (which holds the checkouts) uses a checkout's file, as Settings > Browser does
    const folder = resolveNexgileProjectRoot({ workspaceRootPath: workspace.rootPath, workingDirectory: sm.getSessionWorkingDirectory(sessionId) })
    return cloudBrowserProjectFolder(folder, github?.checkouts.connected() ?? [])
  },
  // RUN-08's kill switch: the host reads `cloud.browser_tool` in the heartbeat's `disabledFeatures` itself
  ports: portRouter,
}).catch((error: unknown) => fail(`the agent's browser could not be set up: ${error instanceof Error ? error.message : String(error)}`, 1))
browserManager = browserHost.manager
// AGT-8: a Specs agent workspace's web reader (`NEXGILE_SPECS_WEB_SEARCH=on`): a Chromium of its own, started on the
// first page, through the gateway's browse listener; null in any other workspace (specs:agentWebOpen answers no_browser)
const webReader = await createRunnerWebReader({
  runnerMode: cfg.mode,
  browser: cfg.browser,
  ...(secrets.browseSecret ? { browseSecret: secrets.browseSecret } : {}),
}).catch((error: unknown) => fail(`the Specs agent's web reader could not be set up: ${error instanceof Error ? error.message : String(error)}`, 1))
// RUN-15: the artifact pages (render checks, exports, prints, posters) on a sealed Chromium of their own,
// started on the first job and closed after a minute without one; the agent's browser never stops them
const sealedPages = createRunnerSealedPages()
setRunnerSealedPages(sealedPages)
// RUN-07: the terminals and dev servers. Their PTYs live in the Node.js pty host, started with the first terminal;
// each shell and dev server runs through the launcher (bubblewrap and limit-run). OPS-16's `cloud.terminal` switches
// them off; a running dev server, or a shell with input in the last 15 minutes, keeps the runner busy.
const ptyHost = new PtyHostClient({
  log: (event, fields) => logEvent(event as RunnerLogEvent, fields, event === 'pty_host.started' ? 'info' : 'warn'),
})
const terminals = createRunnerTerminals({
  homeDir: cfg.homeDir,
  workspaceRoot: cfg.workspaceRoot,
  ptyHost,
  sessions: () => {
    const sm = browserSessions
    return sm
      ? {
          getSessionWorkingDirectory: id => sm.getSessionWorkingDirectory(id),
          getSessionPath: id => sm.getSessionPath(id),
          startedBy: id => sm.sessions.get(id)?.startedBy ?? null,
        }
      : null
  },
  portAnswers: port => portRouter.answers(port),
  ...(chatPorts ? { chatPorts } : {}),
  ...(personGit ? { personGit } : {}),
  ...(cloudSignIns ? { onJoined: id => cloudSignIns.shellChanged(id), onOwnClosed: id => cloudSignIns.forget(id) } : {}),
  ...(ownSecrets ? { ownSecrets } : {}),
  appVersion: version,
  inputKeepsBusyMs: Math.max(1_000, Math.round(SHELL_INPUT_KEEPS_BUSY_MS * cfg.timeScale)),
})
devServerSockets = terminals
personOfCommands = (session) => {
  if (session.startsWith('terminal:')) return personOfOwnSandbox(session.slice('terminal:'.length)) ?? terminals.openedBy(session.slice('terminal:'.length))
  const managed = browserSessions?.sessions.get(session)
  const works = managed ? turnPersonOf(managed) : null
  return works?.kind === 'person' ? works.id : null
}
// RUN-13: the language servers and debugger, each started through the launcher (purpose lsp, and other for the
// debugger with an inbound socket for a Node program); every path inside the workspace, 2 debug sessions at once
const editorServices = createRunnerEditorServices({
  workspaceRoot: cfg.workspaceRoot,
  // The test time scale shortens the idle stop and the paused limit (1 in production)
  limits: {
    lspIdleStopMs: Math.max(1_000, Math.round(EDITOR_LIMITS.lspIdleStopMs * cfg.timeScale)),
    pausedUnattendedMs: Math.max(1_000, Math.round(EDITOR_LIMITS.pausedUnattendedMs * cfg.timeScale)),
  },
  sweepEveryMs: Math.max(1_000, Math.round(PAUSED_SWEEP_MS * cfg.timeScale)),
})
// SHW-7: suggestions while somebody types. A value of the workspace's secrets that stands in a file never goes to a model
const codeCompletion = createRunnerCodeCompletion({ configDir: cfg.configDir, workspaceRoot: cfg.workspaceRoot, lsp: editorServices.lsp, secrets: () => workspaceSecrets?.commandEnv() ?? {}, rules: () => messageRules?.whileTyping() ?? null })
// RUN-06's counters (packages/browser-host BrowserMetrics), copied into the registry before each export
if (metrics) {
  const browserMetrics = browserHost.metrics
  metrics.onCollect(() => {
    const snap = browserMetrics.snapshot()
    for (const [method, counts] of Object.entries(snap.calls)) {
      metrics.setTotal('runner_browser_calls_total', { method, result: 'ok' }, counts.ok)
      metrics.setTotal('runner_browser_calls_total', { method, result: 'error' }, counts.error)
    }
    for (const [method, h] of Object.entries(browserMetrics.histograms())) metrics.setHistogram('runner_browser_call_seconds', { method }, h)
    metrics.setTotal('runner_browser_crashes_total', undefined, snap.crashes)
    for (const [reason, count] of Object.entries(snap.refused)) metrics.setTotal('runner_browser_refused_total', { reason }, count ?? 0)
    // RUN-14's live view
    metrics.setTotal('runner_browser_frames_sent_total', undefined, snap.framesSent)
    metrics.setTotal('runner_browser_frames_dropped_total', undefined, snap.framesDropped)
    for (const [result, count] of Object.entries(snap.input)) metrics.setTotal('runner_browser_input_total', { result }, count)
    for (const [reason, count] of Object.entries(snap.takeovers)) metrics.setTotal('runner_browser_takeovers_total', { reason }, count)
    // RUN-18's test accounts and saved sign-ins
    for (const [result, count] of Object.entries(snap.secretTypes)) metrics.setTotal('runner_browser_secret_types_total', { result }, count)
    for (const [result, count] of Object.entries(snap.signInRestores)) metrics.setTotal('runner_browser_signin_restores_total', { result }, count)
    // and its recordings
    for (const [format, results] of Object.entries(snap.recordings)) {
      for (const [result, count] of Object.entries(results)) metrics.setTotal('runner_browser_recordings_total', { format, result }, count)
    }
  })
  metrics.gauge('runner_browser_live_sessions', () => browserMetrics.snapshot().liveSessions)
  metrics.gauge('runner_browser_watchers', () => browserMetrics.snapshot().watchers)
  exportTerminalMetrics(metrics, terminals)
  exportEditorMetrics(metrics, editorServices)
}

// SHW-1: visitors' requests to the workspace's apps, which platform-api's previews door sends to the RPC port
// SHW-2: the shared apps start again when a visitor comes, and what visitors write goes to the app's chat
const previewEngine: PreviewEngine = { sessions: () => browserSessions, host: terminals.devServers, threads: threadsPreviews, threadOfApp, projectOfRun }
const previews = createRunnerPreviews({
  apps: new PreviewApps({
    host: terminals.devServers,
    starterOf: owner => starterOf(previewEngine, owner),
    answers: (owner, port) => portRouter.answers(port, owner),
    stoppedAt: owner => terminals.devServerStoppedAt(owner),
    redact: redactText,
    file: join(cfg.configDir, PREVIEW_APPS_FILE),
  }),
  gitOf: rememberedGitState(),
  comment: commentTaker(previewEngine),
  link: threadsPreviews.keepThreadPreview,
  appElsewhere: threadsPreviews.appElsewhere,
  appsElsewhere: threadsPreviews.appsElsewhere,
  verify: verifier.jwks && verifierCfg.tokenIssuer
    ? previewTokenVerifier({ jwks: verifier.jwks, issuer: verifierCfg.tokenIssuer, workspaceId: cfg.workspaceId, runnerId: cfg.runnerId })
    : null,
  ready: () => isReadyForUpgrades() && !runnerState.draining,
  ports: portRouter,
  chatExists: id => browserSessions?.sessions.has(id) ?? false,
  chatTitle: id => browserSessions?.sessions.get(id)?.name,
  chatFolder: id => browserSessions?.sessions.get(id)?.workingDirectory,
  threadOfChat: id => threadsBackground.threadAndChat({ sessionId: id }),
  chatOfThread: id => threadsBackground.threadAndChat({ threadId: id })?.sessionId,
  editorOf: person => webEditors?.wayTo(person) ?? null,
  commandOf: owner => terminals.devServerCommand(owner),
  used,
  chatsFile: join(cfg.configDir, PREVIEW_CHATS_FILE),
  emit: (events) => {
    enqueueRunnerEvents(events)
    eventsFlusher?.kick()
  },
})

// CLI-4: SSH from a person's own computer, and the workspace's ports; platform-api brings each connection
const tunnels = new RunnerTunnels({
  verify: verifier.jwks && verifierCfg.tokenIssuer
    ? tunnelTokenVerifier({ jwks: verifier.jwks, issuer: verifierCfg.tokenIssuer, workspaceId: cfg.workspaceId, runnerId: cfg.runnerId })
    : null,
  shells: () => personShells,
  isOn: tunnelsAreOn,
  hearWhatIsOn: async () => { await beatNow?.() },
  isReady: () => isReadyForUpgrades(),
  isLeaving: () => runnerState.draining || runnerState.stopping,
})

// SHW-2: a thread whose pull request is open gets an address for its app where its workstream says so; the platform decides by the organisation's rules
threadsPreviews.setThreadPreviewHost(platformApi && session
  ? async (app) => (await platformApi!.call({ method: 'POST', route: RUNNER_PREVIEWS_ROUTE, token: session!.token(), body: app, schema: RunnerPreviewResponse })).preview
  : null)

let refusedUpgrades = 0
const verifyUpgrade = (req: IncomingMessage): boolean => {
  // RUN-08: a drain refuses new connections (HTTP 403) until the stop
  if (runnerState.draining) return refuseUpgrade('draining')
  if (!isReadyForUpgrades()) return refuseUpgrade('not_ready')
  const origin = req.headers.origin
  if (origin !== undefined && !cfg.allowedOrigins.includes(origin)) return refuseUpgrade('origin')
  return true
}
function refuseUpgrade(reason: 'not_ready' | 'origin' | 'draining'): false {
  // One line per refusal, but not a flood while a client retries before the runner is ready.
  refusedUpgrades++
  if (reason === 'origin' || refusedUpgrades <= 5 || refusedUpgrades % 100 === 0) {
    logEvent('runner.upgrade_refused', { reason, count: refusedUpgrades }, 'warn')
  }
  return false
}

// WEB-17: the organisation's shared AI connections and policies, applied before the engine starts and so before
// /ready (none without a platform). What the last run applied is written again first; a fetch that fails keeps it and
// is tried again in the background (1 s doubling to 60 s), and the heartbeat's aiSettingsVersion fetches each change.
let orgAi: OrgAiSettings | null = null
let orgRuntimeRefresh: Promise<void> = Promise.resolve()
// SAG-03: the organisation's Skills Library, started once the engine runs (below)
let librarySkills: RunnerLibrarySkills | null = null
if (platformApi && session && orgPolicyFile) {
  const api = platformApi
  const s = session
  orgAi = createOrgAiSettings({
    api,
    token: s.token,
    store: engineOrgConnectionStore(),
    engine: engineOrgConnectionSetup(),
    policyFile: orgPolicyFile,
    stateFile: join(cfg.configDir, APPLIED_STATE_FILE_NAME),
    refreshManagedSettings: () => { refreshManagedSettings() },
    timeScale: cfg.timeScale,
    emit: (events: RunnerEventEntry[]) => {
      enqueueRunnerEvents(events)
      eventsFlusher?.kick()
    },
    // As the setup screen's save does: open chats on a changed connection get its new routing and re-resolve its key
    // (`reinitializeAuth(slug)`), and the process ends on the default connection's auth; open tabs re-read the list.
    // One apply's refresh at a time, in order. The list is stored already, so open tabs hear of it at once, and again
    // once the refresh is done: it can wait for a provider's own model list.
    onApplied: ({ changed }) => {
      const sm = browserSessions
      if (!sm) return
      sm.broadcastLlmConnectionsChanged()
      orgRuntimeRefresh = orgRuntimeRefresh.then(async () => {
        for (const slug of changed) {
          await sm.refreshConnectionRuntime(slug).catch(() => {})
          await sm.reinitializeAuth(slug).catch(() => {})
          // A Pi provider's connection without listed models follows the provider's own list, as the setup screen's does
          if (getLlmConnection(slug)?.modelSelectionMode === 'automaticallySyncedFromProvider') {
            try { await getModelRefreshService().refreshNow(slug) } catch { /* not started yet: it refreshes at start */ }
          }
        }
        await sm.reinitializeAuth().catch(() => {})
        await sm.refreshDefaultSessionModels().catch(() => {})
        sm.broadcastLlmConnectionsChanged()
        // #2305: what waited for a key or an account that somebody had to repair goes on
        if (changed.length > 0) threadsBackground.connectionsChanged()
      })
    },
  })
  // EVR-3: speech goes only where the organisation lets it go, asked again for each recording
  setDictationPlace(() => orgAi?.dictationPlace() ?? ANY_DICTATION_PLACE)
  setOrgAiSettings(orgAi)
  orgAi.restore()
  await orgAi.start()
}

/** The engine's RPC server, once the bootstrap binds it (before the runner is ready, so before any client connects). */
let rpcServer: Pick<import('@nexgile/server-core/transport').RpcServer, 'push' | 'updateClientWorkspace'> | null = null
const releaseClient = runnerClientCleanup(browserHost.manager, ...(screen ? [screen] : []), ...(phones ? [phones] : []))
const boot = bootstrapServer<SessionManagerT, HandlerDeps>({
  bundledAssetsRoot: cfg.bundledAssetsRoot,
  serverVersion: version,
  serverId: cfg.runnerId,
  rpcHost: cfg.rpcHost,
  rpcPort: cfg.rpcPort,
  tls,
  authenticateToken: verifier.verify,
  verifyUpgrade,
  // SHW-1: a plain request on this port is a visitor's to an app; anything else is answered as before (426)
  httpHandler: (req, res) => {
    if (previews.request(req, res)) return
    res.writeHead(426, { 'Content-Type': 'text/plain', 'Content-Length': '16', Connection: 'close' })
    res.end('Upgrade Required')
  },
  takeUpgrade: (req, socket, head) => previews.upgrade(req, socket, head) || tunnels.upgrade(req, socket, head),
  maxClients: cfg.maxClients,
  authorizeRequest: (ctx, channel) => {
    guard.authorizeRequest(ctx, channel)
    // RUN-08: a person's request keeps the runner busy for 60 s; a platform caller's starts work busy by itself
    if (ctx.principal?.kind === 'person') activity.touch('person_active')
  },
  ...(cfg.system ? { argumentsFor: (ctx: { principal?: { kind: string } }, args: unknown[]) => (ctx.principal?.kind === 'platform' ? ownPaths(args) : args) } : {}),
  onClientConnected: info => {
    // OPS-07: a platform service (PLT-15's `callRunner`) names no workspace in its handshake. Its token names this
    // runner's workspace, and the runner serves one engine workspace, so its requests run there, as a person's do after
    // `window:switchWorkspace` (`sessions:export` reads the request's workspace). Set before the client's first request.
    if (info.principal?.kind === 'platform' && info.workspaceId === null && engineWorkspaceId) rpcServer?.updateClientWorkspace?.(info.clientId, engineWorkspaceId)
    activity.clientConnected(info.clientId, info.principal)
    if (info.principal?.kind === 'person') {
      people.cameIn(info.principal.sub)
      autoResume.personCame()
    }
  },
  onClientDisconnected: clientId => activity.clientDisconnected(clientId),
  // RUN-12: runner_rpc_requests_total, runner_rpc_duration_seconds and one span per request
  ...(metrics
    ? { instrumentRequest: rpcInstrument({ registry: metrics, tracer: operator?.tracer ?? null, groups: channelGroups(Object.keys(runnerChannelTable(cfg.testHandlers))) }) }
    // In development without operator metrics: which channels were used, for the coverage of a test run
    : cfg.environment === 'development'
      ? { instrumentRequest: usedChannelsInstrument({ known: new Set(Object.keys(runnerChannelTable(cfg.testHandlers))), log: used => logEvent('runner.channel_used', { ...used }) }) }
      : {}),
  canReceivePush: guard.canReceivePush,
  platformFactory: () => createCloudRunnerPlatform(cfg, { appVersion: version, logger: engineLoggerFor(runnerLogger()), captureError: error => crash.captureError(error) }),
  applyPlatformToSubsystems: (platform) => {
    setFetcherPlatform(platform)
    setSessionPlatform(platform)
    installRunnerHosts(null, platform, setSessionRuntimeHooks, {
      onSessionStarted: () => activity.sessionStarted(),
      onSessionStopped: () => activity.sessionStopped(),
      keepThreadsAwake: on => activity.keepThreadsAwake(on),
      // RUN-08 step 8: thread notifications go to the platform through the events outbox
      notifyThreads: threadNotifier({
        emit: (events) => {
          enqueueRunnerEvents(events)
          eventsFlusher?.kick()
        },
        threadTitle: (workspaceId, projectSlug, threadId) => threadsBackground.threadTitle(workspaceId, projectSlug, threadId),
        needsYouReason: (workspaceId, projectSlug, threadId) => threadsBackground.threadNeedsYouReason(workspaceId, projectSlug, threadId),
      }),
      // EVR-1: what a message on a phone asks for is answered: the message goes away
      threadWaitOver: threadWaitOverNotifier((events) => {
        enqueueRunnerEvents(events)
        eventsFlusher?.kick()
      }),
      // HND-02: a work item thread's changes move its item on the platform, through the same outbox
      workItemThreadChanged: workItemThreadNotifier({
        emit: (events) => {
          enqueueRunnerEvents(events)
          eventsFlusher?.kick()
        },
      }),
      // DOR-1: a thread from outside the app tells whoever started it, in the same way
      outsideThreadChanged: outsideThreadNotifier({
        emit: (events) => {
          enqueueRunnerEvents(events)
          eventsFlusher?.kick()
        },
      }),
      outsideThreadsOff: () => isFeatureDisabled(START_OUTSIDE_FEATURE),
      // AUT-8: and so does a workstream that lives in a channel
      workstreamTold: workstreamNewsNotifier({
        emit: (events) => {
          enqueueRunnerEvents(events)
          eventsFlusher?.kick()
        },
      }),
      // DOR-3: calls to the platform's own MCP server say which thread makes them
      platformAddress: () => session?.registration.platform.issuer ?? null,
      // CWK-2: and so do the steps of its run
      workItemThreadStepsChanged: workItemStepsNotifier({
        emit: (events) => {
          enqueueRunnerEvents(events)
          eventsFlusher?.kick()
        },
      }),
      // CWK-4: and how its change was tried out, with the film of it (CWK-5), which goes on its own way: neither waits for the other
      workItemThreadTried: (tried) => {
        tellTried(tried)
        runFilms?.send(tried)
      },
      // AUT-7: goals of workstreams that are a number
      workstreamGoals: workstreamGoals({ emit: emitTaskEvents, may: stillMay, numbers: () => databases?.numbers ?? null }),
      // WIS-7: the look through the notes of a memory
      memoryTidy: { isOn: () => isFeatureEnabled(MEMORY_TIDY_FEATURE), may: person => stillMay(person, 'threads') === 'yes' },
      // WIS-6: the look back at chats
      lookBack: lookBackHost({ workspaceId: cfg.workspaceId, emit: emitTaskEvents, may: person => stillMay(person, 'threads') === 'yes', isAllowed: () => orgAi?.allowsLookBack() ?? true, services: () => sideServices }),
      // PRQ-10: stacks of pull requests
      stackedPullRequests: stackedPullRequests(),
      // AUT-1: how a run stands that something from outside started
      taskRunChanged: taskRunNotifier({ emit: emitTaskEvents }),
      // AUT-5: the limits of the tasks
      taskLimitReached: taskLimitNotifier({ emit: emitTaskEvents }),
      taskLimitsSet: taskLimitsSetNotifier({ emit: emitTaskEvents }),
      taskFullChanged: (_workspaceId, now) => (now ? taskStarts?.tell() : taskStarts?.changed()),
      ...(taskStarts ? { taskEventSeen: taskEventNotifier({ emit: emitTaskEvents, hasCheck: (taskId) => taskStarts.hasCheck(taskId) }) } : {}),
    })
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
  createSessionManager: () => {
    const sm = new SessionManager()
    setAskAboutTexts((chat, ask, signal) => sm.askAboutText(chat, ask, signal))
    sm.setBrowserPaneManager(browserHost.manager)
    // RUN-07: the dev_server tool, thread apps and a project's Run start their commands in the runner's terminals
    sm.setDevServerHost(terminals.devServers)
    // RUN-15: the render check, the drawn exports and the posters of artifacts and pages, on the sealed pages
    const artifactHosts = installRunnerArtifactHosts(sm, sealedPages)
    if (screen) offerComputerUse(screen, sm)
    if (phones) offerPhoneTool(phones, sm, cfg.timeScale)
    metrics?.gauge('runner_artifact_queue_length', () => artifactHosts.queueLengths())
    browserSessions = sm
    return sm
  },
  bindRpcServer: (sm, server) => {
    rpcServer = server
    sm.setRpcServer(server)
  },
  // RUN-08 step 5: the runner, not a window, runs a project; every member's client may act on it
  // RUN-17: a thread's app answers, and a port is free, as the port router finds them in the dev servers' sandboxes
  // (a sandbox has a network of its own: a listen in the runner's own would say nothing about them)
  // SAG-08: an agent job's checkout is a detached worktree of a connected repository, fetched with the runner's Git
  // credentials (no GitHub access: a job that asks for one ends ref_not_found)
  createHandlerDeps: ({ sessionManager, platform, oauthFlowStore }) => ({
    sessionManager,
    platform,
    oauthFlowStore,
    // TST-4: a test execution opens, records and photographs the session's browser on the same host its tools drive
    browserPaneManager: browserHost.manager,
    // SAG-03: the Skills Library entry is the runner's own (library-skills.ts), never the desktop's cloud account's
    skillsLibrary: 'host',
    ...(github
      ? {
        specAgentCheckouts: {
          workspaceRoot: cfg.workspaceRoot,
          repositories: () => github?.checkouts.connected() ?? [],
          // a job's repository connected since the last heartbeat (SAG-01 follow-up): read the list, clone, look again
          refresh: () => github?.refreshRepositories() ?? Promise.resolve(),
          gitConfigArgs: () => github?.gitTransportArgs() ?? [],
        },
        codeReading: {
          openAt: async (path, session) => {
            const reading = github?.reading
            const id = reading?.idAt(path)
            return reading && id ? { ok: (await reading.openAndWait(id, session)).state === 'open' } : null
          },
          openOf: session => [...(github?.reading.openOf(session) ?? []), ...(github?.releases.openOf(session) ?? [])],
          release: session => {
            github?.reading.release(session)
            github?.releases.release(session)
          },
        },
      }
      : {}),
    threads: {
      singleWindowOwner: false,
      trustRefusal: folder => trust.refusal(folder),
      apps: {
        answers: port => portRouter.answers(port),
        isPortFree: async port => !(await portRouter.listening(port)),
        open: (port, owner) => portRouter.connect(port, { onlyOwner: owner }),
      },
      triesOut: true,
      ...(homeSide ? { far: homeSide.far(sessionManager) } : {}),
      ...(guestSide?.thread
        ? {
          guest: guestSide.create({
            guard,
            chats: sessionManager,
            ...threadsBackground.guestThread(),
            rename: (sessionId, title) => sessionManager.renameSession(sessionId, title),
            isBusy: (withinMs = THREAD_USED_MS) => Date.now() - usedAt < Math.min(withinMs, THREAD_USED_MS) * cfg.timeScale || terminals.activeShells() > 0 || editorServices.liveDebugSessions() > 0,
            releaseClient: clientId => { releaseClient(clientId) },
            browsers: () => browserHost.manager.listInstances(),
            screen,
            describeApp: args => previews.describe(args),
            used,
            orgId: session!.registration.workspace.orgId,
          }),
        }
        : {}),
    },
  }),
  // RUN-14: the Browser panel and the live view on the same browser host the sessions use
  // RUN-11: the provider channels accept the local stack's model address (development and test) and send their
  // llm_connection.* events through the outbox
  registerAllRpcHandlers: (server, deps, serverCtx) => registerRunnerHandlers(guard, usage.senderNotingServer(server), deps, serverCtx, {
    testHandlers: cfg.testHandlers,
    workspaceRoot: cfg.workspaceRoot,
    // WEB-16: oauth:start records each new source sign-in with platform-api before it answers (none without a platform)
    recordSignIn: platformApi && session
      ? async (body) => {
        const api = platformApi
        const s = session!
        await api.call({ method: 'POST', route: SOURCE_SIGN_INS_ROUTE, token: s.token(), body, schema: SourceSignInRecordResponse })
      }
      : null,
    browser: browserHost.manager,
    screen,
    phones: phones ?? (cfg.system === 'windows' && session?.registration.phones ? noPhones(NO_PHONES_ON_WINDOWS) : null),
    machine,
    sideServices,
    terminals,
    editorServices,
    codeCompletion,
    fileTransfers,
    // SAG-07: the codebaseIndex:* channels (an empty status without GitHub access)
    codeIndex: codeIndex?.indexes ?? null,
    // WIS-1: codebaseIndex:pack and packRead
    codePacks,
    // DBR-4, IMP-1, DBR-2, DBR-5, DBR-8 and DBR-6: codeGraph:uses, reach, settingTables, flagReads, unused and jobs, from the same repositories' graphs (an image without the engine says so)
    codeUses: codeIndex
      ? {
        repositories: () => codeIndex?.indexes.repositories() ?? [],
        uses: async (request, workspaceRootPath) => (codeGraph ? await codeGraph.uses(request, workspaceRootPath) : { state: 'failed', code: 'not_available' }),
        reach: async (request, workspaceRootPath) => (codeGraph ? await codeGraph.reach(request, workspaceRootPath) : { state: 'failed', code: 'not_available' }),
        settings: async (request, workspaceRootPath) => (codeGraph ? await codeGraph.settings(request, workspaceRootPath) : { state: 'failed', code: 'not_available' }),
        flags: async (request, workspaceRootPath) => (codeGraph ? await codeGraph.flags(request, workspaceRootPath) : { state: 'failed', code: 'not_available' }),
        unused: async (request, workspaceRootPath) => (codeGraph ? await codeGraph.unused(request, workspaceRootPath) : { state: 'failed', code: 'not_available' }),
        jobs: async (request, workspaceRootPath) => (codeGraph ? await codeGraph.jobs(request, workspaceRootPath) : { state: 'failed', code: 'not_available' }),
      }
      : null,
    // RPO-5.1: codeReading:open and status, the repositories the agent opens on demand
    codeReading: github?.reading ?? null,
    codeReleases: github?.releases ?? null,
    // DBR-3.2: codeHistory:lines, what "Why?" beside a rule asks
    codeHistory,
    previews,
    webEditors,
    chatMoves,
    publications,
    workTeller,
    sharedChats,
    webReader,
    volumeHold,
    threadLine: { home: homeSide ? ({ machineId, threadId, message }) => threadsBackground.takeFromThreadMachine(machineId, threadId, message) : null, guest: guestSide },
    environmentBuilds,
    machineLoad,
    providers: {
      devEndpointHosts: cfg.devEndpointHosts,
      emit: (events: RunnerEventEntry[]) => {
        enqueueRunnerEvents(events)
        eventsFlusher?.kick()
      },
    },
    // RUN-18: Settings > Browser's "check browser" and its audit events (paths read against the connected checkouts)
    chromiumVersion: () => browserHost.manager.chromiumVersion(),
    browserSettings: {
      checkouts: () => github?.checkouts.connected() ?? [],
      emit: (events: RunnerEventEntry[]) => {
        enqueueRunnerEvents(events)
        eventsFlusher?.kick()
      },
    },
  }),
  // RUN-12: the session events also feed the turn metrics and session.turn_finished; RUN-07: a deleted session's
  // shell and dev servers end with it
  setSessionEventSink: (sessionManager, sink) => {
    // WEB-17: a chat on a shared AI connection that fails for the connection's sake tells the organisation's admins
    const reportConnectionError = connectionErrorReporter({
      connectionOf: (sessionId) => sessionManager.sessions.get(sessionId)?.llmConnection,
      defaultConnection: () => getDefaultLlmConnection(),
      settingsVersion: () => orgAi?.version ?? null,
      emit: (events: RunnerEventEntry[]) => {
        enqueueRunnerEvents(events)
        eventsFlusher?.kick()
      },
    })
    sessionManager.setEventSink((channel, target, ...args) => {
      if (channel === SESSION_EVENT_CHANNEL) {
        const event = args[0] as { type: string; sessionId?: string }
        try {
          usage.meter.onSessionEvent(event)
        } catch (error) {
          // #2305: on a full disk the end of an answer was lost here, and the chat went on for ever
          logEvent('usage.event', { result: 'failed', type: event?.type, reason: error instanceof Error ? error.message.slice(0, 200) : String(error), effect: 'the event still reaches the people' }, 'error')
        }
        if (event?.type === 'session_deleted' && event.sessionId) {
          terminals.closeSession(event.sessionId)
          previews.chatDeleted(event.sessionId)
          messageRules?.forget(event.sessionId)
        }
        reportConnectionError(event)
      }
      // AUT-1: a task was made, changed, switched or deleted
      if (channel === RPC_CHANNELS.automations.CHANGED) taskStarts?.changed()
      guestSide?.pushed(channel, target, args)
      sink(channel, target, ...args)
    })
  },
  initializeSessionManager: async (sessionManager) => {
    // RUN-12: each turn's usage, as the engine counted it, becomes one usage.ai_tokens event
    sessionManager.onTurnUsage(turn => usage.meter.onTurnUsage(turn))
    // ... and so does each request beside the turns (a title, call_llm, a prompt hook)
    const { setSideUsageListener } = await import('@nexgile/shared/agent')
    setSideUsageListener(({ sessionId, connectionSlug, model, tokens, costUsd }) => {
      const of = sideSessionId(sessionId, sessionManager.sessions.keys())
      // SHW-7: what somebody types asks a model without a chat; the name of its agent says who it was
      const typist = sessionId ? typistOf(sessionId) : undefined
      usage.meter.onSideUsage({ ...(of ? { sessionId: of } : {}), agent: sessionId, ...(typist ? { userId: typist } : {}), ...(connectionSlug ? { connectionSlug } : {}), ...(model ? { model } : {}), connectionKind: connectionSlug === HOSTED_RUNNER_CONNECTION_SLUG ? 'platform' : 'byok', tokens, costUsd })
    })
    usage.backendOf = (sessionId) => {
      const slug = sessionManager.sessions.get(sessionId)?.llmConnection
      const connection = slug ? getLlmConnection(slug) : null
      return connection ? (isPiProvider(connection.providerType) ? 'pi' : 'claude') : 'unknown'
    }
    usage.titleOf = (sessionId) => {
      const session = sessionManager.sessions.get(sessionId)
      return session?.hidden ? undefined : session?.name
    }
    usage.placeOf = sessionId => threadsBackground.placeOfChat(sessionId, sessionManager.sessions.get(sessionId)?.projectId)
    // ACC-5: a turn on Nexgile's own model is the platform's usage
    usage.connectionKindOf = (sessionId) => (sessionManager.sessions.get(sessionId)?.llmConnection === HOSTED_RUNNER_CONNECTION_SLUG ? 'platform' : 'byok')
    // CWK-1: for whom each chat works, and the specs of the workspace's repositories for that person
    keepTurnPersonsIn(turnPersonsStore(cfg.configDir))
    messageRules?.start()
    // CTL-1: what the budgets have to know of a chat, and the chat that ends with one
    if (spending) {
      const { before, beforeRun } = spending
      spending.setEngine({
        sessionIds: () => sessionManager.sessions.keys(),
        has: sessionId => sessionManager.sessions.has(sessionId),
        connectionOf: sessionId => sessionManager.sessions.get(sessionId)?.llmConnection ?? getDefaultLlmConnection() ?? undefined,
        newChatConnection: () => getDefaultLlmConnection() ?? undefined,
        modelOf: sessionId => {
          const chat = sessionManager.sessions.get(sessionId)
          return chat && sessionModelNow(chat)
        },
        spendingOf: sessionId => sessionManager.spendingOf(sessionId),
        isWorking: sessionId => sessionManager.sessions.get(sessionId)?.isProcessing ?? false,
        hasRoom: sessionId => threadsBackground.mayAskModel(sessionId),
        stopAtBudget: (sessionId, end) => {
          sessionManager.stopTurnAtBudget(sessionId, end).catch(error => logEvent('spending', { result: 'not_stopped', sessionId, error: error instanceof Error ? error.message.slice(0, 200) : 'error' }, 'error'))
        },
        budgetsChanged: () => {
          sessionManager.goOnAfterBudget(true).catch(error => logEvent('spending', { result: 'not_gone_on', error: error instanceof Error ? error.message.slice(0, 200) : 'error' }, 'error'))
          threadsBackground.budgetsChanged()
        },
        look: () => { void sessionManager.goOnAfterBudget() },
      })
      setTurnBudgets(before, beforeRun)
      setVoiceMeter(spending.voice)
    }
    if (specsConnection) sessionManager.setCoworkSpecsHost(specsConnection)
    if (personGit) sessionManager.setPersonGitHost(personGit)
    if (cloudSignIns) sessionManager.setCloudSignInHost(cloudSignIns)
    if (ownSecrets) sessionManager.setOwnSecretsHost(ownSecrets)
    if (repositoryWiki) sessionManager.setRepositoryWikiHost(repositoryWiki)
    if (databases) sessionManager.setDatabasesHost(databases)
    if (computers) sessionManager.setComputersHost(computers)
    if (personSources) {
      await personSources.begin()
      sessionManager.setOwnSignInsHost(personSources)
      sessionManager.onNotice(threadsBackground.takeNotice, threadsBackground.noticePlaces)
    }
    await sessionManager.initialize()
    // RUN-12: a turn that ended in the moment of a crash is counted if its session was saved with it
    void sessionManager.waitForSessionsLoaded()
      .then(() => {
        usage.meter.settle(sessionId => sessionManager.sessions.get(sessionId)?.tokenUsage)
        // CTL-1: what the runner before this one used and never reported is in none of those either
        spending?.settled()
      })
      .catch(error => logEvent('usage.marks', { result: 'open_not_settled', reason: error instanceof Error ? error.message.slice(0, 120) : 'unknown', effect: 'they wait for the next start' }, 'error'))
    chats = sessionManager
    // CLI-5: what a move left that the runner before this one did not end
    void publications?.tidy().catch(() => {})
    void chatMoves?.tidy().catch(error => logEvent('runner.chat_moves_tidied', { result: 'error', reason: error instanceof Error ? error.name : 'unknown' }, 'error'))
    watchIdleAgents(sessionManager)
    if (workTeller) {
      const teller = workTeller
      followWork(sessionManager, () => teller.hint())
      // Before every chat is known the list would say that the others are gone
      void sessionManager.waitForSessionsLoaded().then(() => {
        workHere = workOfProcess(sessionManager, { home: null, log: { warn: message => logEvent('runner.all_work', { result: 'warning', message }, 'warn') } })
        teller.start()
      }).catch(() => {})
    }
    if (sharedChats) {
      followWork(sessionManager, () => sharedChats.hint())
      void sessionManager.waitForSessionsLoaded().then(() => {
        sharedChatsHere = sharedChatsOfProcess(sessionManager)
        sharedChats.start()
      }).catch(() => {})
    }
    runnerState.sessionManagerReady = true
  },
  cleanupSessionManager: async (sessionManager) => {
    try {
      // RUN-06: every browser's profile saved and Chromium closed before the chats end
      await browserHost.shutdown()
      // MCH-7: the screen, and with it the programs on it
      await screen?.shutdown()
      // MCH-8: the phones write what they have
      await phones?.shutdown()
      // AGT-8: the web reader's Chromium and proxy
      await webReader?.close()
      // RUN-15: a check, export or print still running fails, and the sealed Chromium closes
      await sealedPages.close('shutdown')
      // RUN-07: every shell and dev server ends (their clients get terminal:exit) and the pty host exits
      await terminals.shutdown()
      chatPorts?.close()
      // SHW-6: every editor in the browser ends, and what people changed in their settings a moment ago goes out
      await webEditors?.shutdown()
      // CLI-4: every shell over SSH ends
      await personShells?.shutdown()
      // RUN-13: every language server and debug session ends
      codeCompletion.stop()
      await (await import('@nexgile/server-core/handlers/rpc/memory-tidy')).stopMemoryTidy()
      await (await import('@nexgile/server-core/handlers/rpc/look-back')).stopLookBack()
      await editorServices.shutdown()
      // SessionEnd hooks of the chats still open (reason app_quit), time-capped
      await sessionManager.endSessionsForQuit()
      await sessionManager.flushAllSessions()
      // CLI-8: what the last turns ended with; the platform needs it no longer than the stop may take
      await Promise.race([Promise.allSettled([workTeller?.tell(), sharedChats?.tell()]), new Promise(resolve => setTimeout(resolve, Math.round(2_000 * cfg.timeScale)))]).catch(() => {})
    } finally {
      workTeller?.stop()
      sharedChats?.stop()
      sessionManager.cleanup()
    }
  },
  // RUN-14: a client that leaves is also taken off every browser's watch list, and the screen's
  cleanupClientResources: (clientId) => {
    releaseClient(clientId)
    homeSide?.releaseClient(clientId)
  },
})

// 8. Graceful stop, wired before the engine finishes starting (a SIGTERM during start stops it too).
let heartbeat: Heartbeat | null = null
const shutdown = createShutdown({
  limitMs: cfg.shutdownMs,
  announce: line => console.log(line),
  beginStopping: () => {
    isOver = true
    volumeHold.close()
    runnerState.stopping = true
    void health.refresh()
  },
  steps: [
    // MCH-3: a build that still runs is stopped, and its commands with it
    { name: 'environment_build', run: () => environmentBuilds?.close() },
    {
      // RUN-08 step 11: no new scheduled work, watchers stopped, and the platform hears `stopping`
      name: 'activity',
      run: async () => {
        // A stop that begins with nothing busy and no person connected is an idle stop (PLT-07's, or a drain then)
        const was = activity.state()
        if (!was.busy && was.activeClients === 0) {
          const total = incrementCounter('runner_idle_stop_total')
          logEvent('activity.changed', { stop: 'idle', idleSince: was.idleSince === null ? null : new Date(was.idleSince).toISOString(), total })
        }
        reporter.stop()
        holdSchedules()
        scheduleWatch.stop()
        threadsBackground.stopBackgroundWatchers()
        const last = heartbeat
        if (last) await Promise.race([last.beat(), new Promise(resolve => setTimeout(resolve, Math.max(200, Math.round(2_000 * cfg.timeScale))))])
        activity.stop()
      },
    },
    // MCH-2: the last of this machine's thread is in its workspace, or the workspace stops waiting for the machines of its threads
    { name: 'thread_line', run: async () => { await guestSide?.close(); threadsBackground.farThreads()?.close() } },
    {
      name: 'engine',
      run: async () => {
        // MCH-5, MCH-6: Docker and the databases write everything to the disk while the chats end
        const machineEnds = Promise.all([machine?.shutdown(), sideServices?.shutdown()])
        const instance = await boot.catch(() => null)
        await instance?.stop()
        await machineEnds
      },
    },
    { name: 'jwks', run: () => verifier.jwks?.stop() },
    {
      name: 'platform',
      run: async () => {
        // WEB-14: transfers still moving fail now (an import removes its partial file)
        fileTransfers?.stop()
        // CWK-5: a film still on its way goes on when the workspace runs again
        runFilms?.stop()
        heartbeat?.stop()
        // SAG-07: the code indexes stop watching and write what changed since their last save
        codePacks?.dispose()
        codeIndex?.indexes.dispose()
        releaseIndexes?.dispose()
        await codeGraph?.dispose()
        librarySkills?.stop()
        specsConnection?.stop()
        taskStarts?.stop()
        personGit?.stop()
        cloudSignIns?.stop()
        ownSecrets?.stop()
        publicCode?.stop()
        personSources?.stop()
        rules?.stop()
        orgPlugins?.stop()
        messageRules?.stop()
        await innerSystems?.stop()
        repositoryWiki?.stop()
        databases?.stop()
        await github?.stop()
        // CTL-1: what was measured and in no report is reported, and what this runner holds of the budgets goes back
        await spending?.stop()
        // RUN-05: a last send of the events outbox while the session token is still good
        await eventsFlusher?.stop()
        session?.stop()
      },
    },
    {
      name: 'keys',
      run: () => {
        setExtraCommandEnv(null)
        setPlainCommandEnv(null)
        workspaceSecrets?.clear()
        orgAi?.stop()
        // RUN-20: no grant outlives the agents
        void keyProxy?.stop()
        void sandboxLauncher?.dispose()
        void gitSandbox?.stop()
        credentials.stop()
      },
    },
    // RUN-12: the last spans and metrics, time-capped by the stop limit like every step
    { name: 'telemetry', run: () => operator?.shutdown() },
    { name: 'disk', run: () => { disk.stop(); stopOutputFiles?.() } },
    {
      name: 'volume',
      run: () => {
        // MCH-3: the platform copies the disk of a build that ended well once this process is gone
        if (environmentBuilds?.good) leaveForCopy(cfg)
        volume?.release()
      },
    },
    { name: 'health', run: () => health.stop() },
  ],
})
process.off('SIGTERM', earlyStop)
process.off('SIGINT', earlyStop)
installSignalHandlers(shutdown)
leave = () => void shutdown.trigger('SIGTERM')

const instance = await boot.catch((error: unknown) => {
  fail(`the engine did not start: ${error instanceof Error ? error.message : String(error)}`, 1)
})

// RUN-08: the engine's read-outs for the activity tracker and the heartbeat
{
  let threadsRead: { at: number; value: ReturnType<typeof threadsBackground.threadsActivity> } | null = null
  const threadsNow = () => {
    const at = Date.now()
    if (!threadsRead || at - threadsRead.at > 250) threadsRead = { at, value: threadsBackground.threadsActivity() }
    return threadsRead.value
  }
  const jobSigns = new JobSigns({ lastOutputAt: () => terminals.manager.lastOutputAt(), cpuTime: () => machineLoad.cpuTime() })
  activity.setSources({
    sessionsWaiting: () => chats?.workNow().waiting ?? 0,
    backgroundAgents: () => chats?.workNow().backgroundAgents ?? 0,
    threadsWorking: () => threadsNow().threadsWorking,
    threadsWaiting: () => threadsNow().threadsWaiting,
    coordinatorTurns: () => threadsNow().coordinatorTurns,
    cloning: () => (github?.checkouts.working() ?? false) || (github?.reading.busy() ?? false) || (github?.releases.busy() ?? false) || (codePacks?.busy() ?? false),
    specTasksRunning: () => specTaskRunsActive(),
    workflowRuns: () => activeTaskRunCount(),
    // RUN-07: a running dev server, or a shell with input in the last 15 minutes
    terminals: () => terminals.activeShells() + (personShells?.active(SHELL_INPUT_KEEPS_BUSY_MS * cfg.timeScale) ?? 0),
    openShells: () => terminals.openShells(),
    devServers: () => terminals.runningDevServers(),
    jobSignAt: () => jobSigns.lastAt(),
    environmentBuild: () => environmentBuilds?.busy ?? false,
    // RUN-13: a debug session that has not ended (open language servers do not keep the runner busy)
    debugSessions: () => editorServices.liveDebugSessions(),
  })
  activity.start()
  // #2305: before the thread pushes it: what is pushed to a branch of a thread starts no task, and this name does not say that it is one
  threadsBackground.onOwnNameOfBranch(() => beatSoon?.(QUICK_BEATS_FOR_BRANCHES))
  reporter.setEngine({
    // CTL-1: also the first chat that waits for money
    watch: () => {
      const all = threadsBackground.threadsWatchSummary()
      const here = github?.checkouts.connected() ?? []
      const ownBranches = all.ownBranches.flatMap(({ folder, branch }) => {
        const repo = here.find(one => folder === one.path || folder.startsWith(`${one.path}/`))?.nameWithOwner
        return repo ? [{ repo, branch }] : []
      })
      const watch = { ...all, ...(guestSide ? { pullRequests: [], githubTriggers: [] } : {}), ownBranches }
      const chat = chats?.nextBudgetWait() ?? null
      return chat !== null && chat > Date.now() && (watch.nextRetryAt === null || chat < watch.nextRetryAt) ? { ...watch, nextRetryAt: chat } : watch
    },
    // AUT-5: also a start that waits for the next hour or day of its task
    nextScheduledRun: from => {
      const [run, limit] = [nextScheduledRun(threadsBackground.scheduledMatchers(), from, { nextCronRun }), browserSessions?.nextTaskLimitAt(from) ?? null]
      return run === null || limit === null ? run ?? limit : Math.min(run, limit)
    },
  })
}
{
  // OPS-16's `cloud.tasks.start` back on: the scheduler runs again and what waited for it is resumed
  let wasHeld = isFeatureDisabled(TASKS_START_FEATURE)
  onDisabledFeaturesChanged(() => {
    holdSchedules()
    const held = isFeatureDisabled(TASKS_START_FEATURE)
    if (wasHeld && !held && !tasksHeld()) void autoResume.run()
    wasHeld = held
  })
}
// RUN-08 steps 4, 6 and 7: every project's background work starts without a browser, before /ready turns 200
const background = await startBackgroundWork({
  threadsEnabled: () => !building && getThreadsSettings().enabled,
  // MCH-2: on the machine of a thread that thread is taken up, and nothing else of its workspace
  startProjects: () => (guestSide ? guestSide.start().then(() => ({ projects: [], failed: [] })) : threadsBackground.startProjectsInBackground()),
  readWatchedPullRequestsNow: () => threadsBackground.readWatchedPullRequestsNow(),
  scheduleWatch,
  autoResume,
})
const noteLeftOut = (): void => { void chats?.noteLeftOut(background.missed) }
if (background.missed.length > 0) noteLeftOut()
void background.settled.then(({ resumes }) => {
  if (resumes && (resumes.resumed.length > 0 || resumes.limited.length > 0 || resumes.notStarted.length > 0)) beatSoon?.()
})
// SAG-03: the organisation's Skills Library (none without a platform), in the background: one list and a sync, then
// core's six-hourly sync and platform-api's skills:syncLibrary after each change. After the engine's own first sync
// of organisation skills started, so the start lists once.
if (platformApi && session && !building) {
  const s = session
  librarySkills = createRunnerLibrarySkills({ api: platformApi, orgId: s.registration.workspace.orgId, token: () => s.token(), backoffMs: 500 * cfg.timeScale })
  void librarySkills.start()
}
taskStarts?.start()
// CTL-7: what waited for a sign-in when the last runner stopped goes on, also the threads of the projects
const loadedChats = async () => { await chats?.waitForSessionsLoaded() }
if (personSources) void loadedChats().then(() => personSources.start())
// LST (#2305): what is kept by the name of a repository follows one that got another name or place, after the sync that says so
if (github) {
  const g = github
  const { followRenames } = await import('./github/renamed-repositories.ts')
  void loadedChats().then(() => {
    g.onSynced(() => void followRenames(g.checkouts, {
      threads: async (renamed) => {
        const followed = await threadsBackground.followRenamedRepository(renamed)
        // The platform tells of a merge or a review only for what it knows that a thread waits for, by the name of now
        if (followed) beatSoon?.()
        return followed
      },
      chats: renamed => chats?.renameBoundPrs(renamed),
      index: codeIndex && (fullName => codeIndex!.removeFiles(fullName)),
      branch: renamed => threadsBackground.followRenamedDefaultBranch(renamed),
      ...(cfg.devGh.host ? { githubPages: `https://${cfg.devGh.host}` } : {}),
    }))
  })
}
runnerState.bootstrapDone = true
await health.refresh()
metrics?.gauge('runner_ws_clients', () => instance!.wsServer.clientCount)
observeStartSeconds()
void machine?.goOn()
pushStatus = (state) => instance!.wsServer.push(STATUS_CHANGED_PUSH, { to: 'all' }, { diskFull: state.full })
if (disk.isFull()) pushStatus(disk.state())
if (!building && !cfg.copyOf) {
  const [{ createDiskRoom, readRoom }, { removePackageCaches }, { removeOldRecords }, { tidyCodebaseIndexes }] = await Promise.all([import('./disk-room.ts'), import('./package-caches.ts'), import('@nexgile/shared/agent/engine-records'), import('@nexgile/shared/codebase-index')])
  const isOwnHome = cfg.homeDir.startsWith(cfg.dataDir + sep)
  makeRoom = createDiskRoom({
    read: () => readRoom(cfg.dataDir),
    steps: [
      { name: 'index_copies', run: async () => (await tidyCodebaseIndexes()).files },
      { name: 'thread_folders', run: threadsBackground.makeDiskRoom },
      // Loaded again with the next install, so only once nobody can start new work. A runner outside of its image may have the home folder of its developer
      { name: 'package_caches', run: async hasRoom => (disk.isFull() && isOwnHome ? removePackageCaches(cfg.homeDir, hasRoom) : 0) },
      // A chat of more than a month ago goes on with what was said in it
      { name: 'engine_records', run: async hasRoom => (disk.isFull() && isOwnHome ? removeOldRecords(hasRoom) : 0) },
    ],
    log: event => {
      logEvent('runner.disk_room', { ...event }, event.failed ? 'warn' : 'info')
      // Whether new work is taken again is known now, not at the next check
      disk.check()
    },
  })
  void makeRoom(disk.state())
}

// PLT-15's heartbeat: RUN-04's credential file key id and the answer's versions (when to fetch the secrets or the
// data keys again), RUN-09's disk state, and RUN-08's busy and idle report, drain and switched-off features.
if (platformApi && session) {
  const api = platformApi
  const s = session
  heartbeat = startHeartbeat({
    api,
    token: s.token,
    intervalMs: Math.max(200, s.registration.settings.heartbeatSeconds * 1000 * cfg.timeScale),
    version,
    state: () => reporter.state(),
    credentialKeyId: () => credentials.fileKeyId(),
    diskFull: () => disk.isFull(),
    report: () => reporter.report(),
    doneFor: () => people.doneFor(),
    refusedForGoodMs: REFUSED_FOR_GOOD_MS * cfg.timeScale,
    // With 75 the platform starts another runner at once, if the workspace should run
    onRefused: reason => void shutdown.trigger(`the platform refuses this runner: ${reason}`, EXIT_TEMPFAIL),
    onAnswer: async (answer, sent) => {
      // RUN-08: OPS-16's switches, and a drain when the platform wants the runner stopped
      reporter.onAnswer(answer)
      people.onHeartbeat(answer, sent)
      // LST-6: a review, a comment or a check came in for the PR of a thread
      if (answer.changedPullRequests) void threadsBackground.readChangedPullRequests(answer.changedPullRequests).catch(error => logEvent('runner.heartbeat', { result: 'pull_requests_not_read', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn'))
      void rules?.onHeartbeat(answer.rulesVersion)
      spending?.onHeartbeat(answer.spend)
      github?.onHeartbeat(answer)
      if (workspaceSecrets && answer.secretsVersion !== workspaceSecrets.version) await workspaceSecrets.refresh().catch(() => {})
      machine?.onHeartbeat(answer.containers)
      offerPhones?.(answer.phones)
      // MCH-12: something was opened or closed for the workspace, or a relay offers something else
      await innerSystems?.onHeartbeat(answer.systemsVersion)
      await personSources?.onHeartbeat(answer.personSourcesVersion)
      cloudSignIns?.onHeartbeat(answer.cloudSignInsVersion)
      ownSecrets?.onHeartbeat(answer.personalSecretsVersion)
      void sharedBrowserSignIns?.onHeartbeat(answer.browserSignInsVersion)
      // WEB-17: the organisation changed its shared connections or policies
      await orgAi?.onHeartbeat(answer.aiSettingsVersion)
      const protector = credentials.protector
      if (protector && answer.protectorKeyId !== protector.currentKeyId) {
        const next = await fetchDataKeys(api, s.token, { deadlineMs: 0 }).catch(() => null)
        if (next) await credentials.rotateTo(next)
      }
    },
  })
  void heartbeat.beat()
  const beats = heartbeat
  beatNow = () => beats.beat()
  beatSoon = room => beats.beatSoon(room)
}

const loopback = cfg.rpcHost === '127.0.0.1' || cfg.rpcHost === 'localhost' || cfg.rpcHost === '::1'
if (!loopback && instance!.protocol === 'ws') {
  logEvent('runner.config_warning', { warning: 'the RPC listener is on a non-loopback address without TLS (allowed in development and test only)' }, 'warn')
}
// RUN-08: from the process start (a wake, for PLT-07) to the engine listening with its background work started
const wakeSeconds = Math.round(process.uptime() * 10) / 10
setGauge('runner_wake_seconds', wakeSeconds)
logEvent('runner.start', {
  result: 'listening',
  wakeSeconds,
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

/** `NEXGILE_RUNNER_TEST_USAGE_KILL_AT` (tests only, with the test handlers): where usage.ts kills the runner. */
function readUsageKillAt(): TestKillPoint | undefined {
  const raw = process.env.NEXGILE_RUNNER_TEST_USAGE_KILL_AT?.trim()
  delete process.env.NEXGILE_RUNNER_TEST_USAGE_KILL_AT
  if (!raw) return undefined
  if (!cfg.testHandlers) fail('NEXGILE_RUNNER_TEST_USAGE_KILL_AT needs NEXGILE_RUNNER_TEST_HANDLERS (or NEXGILE_RUNNER_TEST_HOOKS) in development or test')
  const point = TEST_KILL_POINTS.find(one => one === raw)
  if (!point) fail(`NEXGILE_RUNNER_TEST_USAGE_KILL_AT must be one of ${TEST_KILL_POINTS.join(', ')}`)
  return point
}

/** The usage meter, the platform outbox hooks around it, and the server wrapper that notes who sent each message. */
function createUsage() {
  // OPS-04's task durability: what the previous process left open is cut now, and lost 24 hours later without an end
  const turnLedger = new TurnLedger({ configDir: cfg.configDir, registry: metrics, log: (event, fields, level) => logEvent(event, fields, level) })
  turnLedger.start()
  turnLedger.startTimer()
  const holder = {
    spending: null as MeteredSpending | null,
    setSpending: (spending: MeteredSpending) => {
      holder.spending = spending
      // Reports of the runner before this one
      holder.meter.takeSpent()
    },
    kick: undefined as (() => void) | undefined,
    backendOf: undefined as ((sessionId: string) => string) | undefined,
    titleOf: undefined as ((sessionId: string) => string | undefined) | undefined,
    placeOf: undefined as UsageMeterOptions['placeOf'],
    connectionKindOf: undefined as ((sessionId: string) => 'byok' | 'platform') | undefined,
    meter: undefined as unknown as UsageMeter,
    senderNotingServer: <T extends object>(server: T): T => server,
  }
  holder.meter = new UsageMeter({
    configDir: cfg.configDir,
    enqueue: events => enqueueRunnerEvents(events),
    outboxIds: () => new Set(readOutbox().map(e => e.id)),
    kick: () => holder.kick?.(),
    log: (event, fields, level) => logEvent(event, fields, level),
    registry: metrics,
    tracer: operator?.tracer ?? null,
    backendOf: sessionId => holder.backendOf?.(sessionId) ?? 'unknown',
    titleOf: sessionId => holder.titleOf?.(sessionId),
    placeOf: sessionId => holder.placeOf?.(sessionId),
    connectionKindOf: sessionId => holder.connectionKindOf?.(sessionId) ?? 'byok',
    ledger: turnLedger,
    spending: {
      fieldsOf: use => holder.spending?.fieldsOf(use) ?? null,
      turnIsOver: (agent, note) => holder.spending?.turnIsOver(agent, note),
      reportedEarly: (agent, cost, note) => holder.spending?.reportedEarly(agent, cost, note) ?? null,
      reported: (...one) => holder.spending?.reported(...one) ?? false,
    },
    ...(usageKillAt ? { killAt: usageKillAt, kill: () => process.kill(process.pid, 'SIGKILL') } : {}),
  })
  onOutboxDrop((entry, reason) => {
    if (!USAGE_EVENT_TYPES.has(entry.type)) return
    metrics?.inc('runner_usage_events_dropped_total', { reason })
    logEvent('usage.event', { result: 'dropped', type: entry.type, id: entry.id, reason, effect: 'this turn is not metered' }, 'error')
  })
  onOutboxSent(ids => holder.meter.sentIds(ids))
  holder.senderNotingServer = <T extends object>(server: T): T => new Proxy(server, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (property !== 'handle' || typeof value !== 'function') return typeof value === 'function' ? value.bind(target) : value
      return (channel: string, handler: (ctx: { principal?: { kind: string; sub: string } }, ...args: unknown[]) => unknown) => {
        if (channel !== 'sessions:sendMessage') return value.call(target, channel, handler)
        return value.call(target, channel, async (ctx: { principal?: { kind: string; sub: string } }, sessionId: unknown, ...rest: unknown[]) => {
          // The turn this message starts is the sender's (a platform caller's turn has no userId)
          const restore = typeof sessionId === 'string' ? holder.meter.noteSender(sessionId, ctx.principal?.kind === 'person' ? ctx.principal.sub : null) : () => {}
          try {
            return await handler(ctx, sessionId, ...rest)
          } catch (error) {
            restore()
            throw error
          }
        })
      }
    },
  })
  return holder
}

/** `runner_start_seconds`: from the process start to the first ready (checked every 250 ms until then). */
function observeStartSeconds(): void {
  if (!metrics) return
  const registry = metrics
  const check = () => {
    if (!isReadyForUpgrades()) return false
    registry.observe('runner_start_seconds', undefined, process.uptime())
    return true
  }
  if (check()) return
  const timer = setInterval(() => { if (check()) clearInterval(timer) }, 250)
  timer.unref()
}
