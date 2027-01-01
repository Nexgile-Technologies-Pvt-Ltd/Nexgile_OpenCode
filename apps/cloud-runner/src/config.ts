/**
 * The runner configuration (RUN-01 step 3), read from environment variables before any engine module
 * is imported. `packages/shared/src/config/paths.ts` computes `CONFIG_DIR` once when it loads, so this
 * file must not import `@nexgile/shared` or `@nexgile/server-core`, except `sandbox/own-system`, which
 * imports nothing (checked by config.test.ts).
 *
 * Every problem names the variable, never its value, and the runner exits with code 78 (EX_CONFIG).
 * The variables, their defaults and their meaning are in README.md, "Runner contract".
 */
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { OWN_SYSTEM_ENV, ownSystem, type OwnSystem } from '@nexgile/shared/sandbox/own-system'
import type { PhoneTrial } from './phone/place.ts'
import { readEgressRules } from './egress-allow-list.ts'
import { readGitHubHost, type DevGhSettings, type GitHubHost } from './github/host.ts'
import { readDevGitLabCa, type DevGitLabCa } from './gitlab/dev-ca.ts'
import { readDevEndpointHosts, readTestSignIns, readTestStandIns } from './providers/runner-settings.ts'

/** Exit code for a configuration the runner refuses (sysexits EX_CONFIG). */
export const EXIT_CONFIG = 78

/** NEXGILE_RUNNER_MAX_CLIENTS when unset: concurrent WebSocket clients; one more is closed with 4008. */
export const DEFAULT_MAX_CLIENTS = 50

/** OPS-13: the turn time limit without `NEXGILE_RUNNER_MAX_TURN_MINUTES` (four hours). */
export const DEFAULT_MAX_TURN_MINUTES = 240

export const RUNNER_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const
export type RunnerEnvironment = (typeof RUNNER_ENVIRONMENTS)[number]

export interface RunnerTlsFiles {
  cert: string
  key: string
  ca?: string
}

export interface RunnerConfig {
  mode: 'platform' | 'dev'
  environment: RunnerEnvironment
  /** Cloud workspace id (`dev` in dev mode); client tokens must have `aud` = `nexgile-runner:<id>`. */
  workspaceId: string
  /** This runner instance (`dev-runner` in dev mode). */
  runnerId: string
  /** Earlier runners of this workspace that platform-api knows to have ended (`NEXGILE_RUNNER_ENDED_IDS`, #591). */
  endedRunnerIds: string[]
  /** MCH-11: the system of the company's machine where this runner is no container (`NEXGILE_OWN_SYSTEM`); null in every container. */
  system: OwnSystem | null
  /** MCH-1: this is a thread's machine, and its volume a copy of that workspace's (`NEXGILE_RUNNER_COPY_OF`). */
  copyOf: string | null
  /** platform-api's base URL for the internal calls; undefined in dev mode without one. */
  platformUrl?: string
  /** PLT-15's single-use bootstrap token file; set whenever `platformUrl` is. */
  credentialFile?: string
  /** Expected `iss` of client tokens (platform mode). */
  tokenIssuer?: string
  /** PLT-09's JWKS (platform mode). */
  jwksUrl?: string
  /** The volume (`NEXGILE_RUNNER_DATA_DIR`, default `/data`); RUN-04 claims it. */
  dataDir: string
  /** Check the volume's identity and take its lease (RUN-04): platform mode, and dev mode with `NEXGILE_RUNNER_DATA_DIR` set. */
  claimVolume: boolean
  /** MCH-3: the disk began as the copy of a build's disk (`NEXGILE_RUNNER_VOLUME_FROM`, `<build>/<workspace that built it>`). */
  volumeFrom?: { buildId: string; workspaceId: string }
  /** Dev mode only: a file with the 32-byte data key in base64 (RUN-04); without it dev mode uses no protector. */
  devDataKeyFile?: string
  /** Development and test only: multiplies the volume lease and key-fetch times (`NEXGILE_RUNNER_TEST_TIME_SCALE`). */
  timeScale: number
  /** SHW-6: another place for the programs that a workspace fetches when somebody asks for them (`layers/layer.ts`). */
  layersUrl?: string
  /** `NEXGILE_RUNNER_PHONES_ON_TRIAL` (MCH-8): phones where the machine has no virtualisation. Never where the runner is deployed. */
  phonesOnTrial?: PhoneTrial
  /** `NEXGILE_RUNNERS_ON_ONE_HOST`: how many runners of this user id the machine has at once (`process-limits.ts`). Never where the runner is deployed. */
  onOneHost?: number
  /** SHW-6: another store for the extensions of the editor in the browser than Open VSX, in the same form. */
  extensionStoreUrl?: string
  configDir: string
  homeDir: string
  workspaceRoot: string
  rpcHost: string
  rpcPort: number
  tls?: RunnerTlsFiles
  healthHost: string
  healthPort: number
  /** Dev mode only: file with the static client token. */
  devTokenFile?: string
  /** Origins accepted on the WebSocket upgrade; empty refuses any request with an Origin header. */
  allowedOrigins: string[]
  shutdownMs: number
  maxClients: number
  /**
   * OPS-13: the longest one turn may run, in minutes (`NEXGILE_RUNNER_MAX_TURN_MINUTES`, default 240, which PLT-07
   * passes from platform-api's `RUNNER_MAX_TURN_MINUTES`); a longer turn is stopped with `cloud.task.durationLimit`.
   */
  maxTurnMinutes: number
  /**
   * Folder whose `resources/` holds the agent files (docs, skills, permissions, the document tools'
   * scripts): `packages/agent-resources` in a checkout (FND-05), a built `apps/electron/dist` in the image.
   */
  bundledAssetsRoot: string
  /** Register the `test:*` handlers (development and test only). */
  testHandlers: boolean
  /**
   * RUN-11, development and test only: `host:port` entries the provider setup accepts although local, private or
   * not `https:` (`NEXGILE_DEV_ENDPOINT_HOSTS`; in development the local stack's fake model when unset).
   */
  devEndpointHosts: string[]
  /** RUN-11, test only: sign-ins a test build turns on (`NEXGILE_TEST_ENABLED_SIGNINS`). */
  testEnabledSignIns: Array<'claude' | 'chatgpt' | 'copilot'>
  /** RUN-23 tests: provider hosts the key proxy and token requests reach at a local stand-in (`NEXGILE_TEST_PROVIDER_STANDINS`, test only). */
  testProviderStandIns: Map<string, string>
  /** RUN-03: `GITHUB_API_URL` and `GITHUB_WEB_URL`, checked (`github/host.ts`). */
  github: GitHubHost
  /** RUN-03, development and test only: OPS-01's fake GitHub HTTPS listener for `gh`. */
  devGh: DevGhSettings
  /** RUN-19, development and test only: the fake GitLab's certificate, trusted by Git for its address only. */
  devGitLabCa: DevGitLabCa | null
  /**
   * RUN-03: the Git credential socket (`NEXGILE_GIT_CREDENTIAL_SOCKET`); unset, the runner uses
   * `/run/nexgile/git-credentials.sock` when that folder is writable, else `<HOME>/.nexgile/git-credentials.sock`.
   */
  gitCredentialSocket?: string
  /** RUN-03: the folder of `git-credential-nexgile` and the `gh` wrapper (`/opt/nexgile/bin` in the image). */
  gitHelpersDir: string
  /** RUN-03: clone and fetch timeout (`NEXGILE_GIT_CLONE_TIMEOUT_MS`, default 10 minutes). */
  cloneTimeoutMs: number
  /**
   * RPO-5.1: the most the repositories opened on demand may use on the volume (`NEXGILE_READING_CACHE_BYTES`); null:
   * the share of the volume that github/reading.ts works out.
   */
  readingCacheBytes: number | null
  /** RUN-06: how the agent's browser reaches the web (README, "The agent's browser"). */
  browser: RunnerBrowserConfig
  /**
   * RUN-08: the workspace's time zone (`TZ`, an IANA name PLT-07 sets from `workspaces.time_zone`); scheduled tasks
   * and the agent's "now" use it. Without `TZ`, the process's own zone (UTC in a container).
   */
  timeZone: string
  /** Lines worth a warning at start (for example a folder outside the data folder in development). */
  warnings: string[]
}

/** RUN-06 step 6: the browser's network. */
export interface RunnerBrowserConfig {
  /**
   * `allowlist` (the default, and the only mode until decision D12): the workspace allow-list through the
   * gateway; `public` (`NEXGILE_EGRESS_BROWSE_APPROVED=D12` too): public hosts on 80 and 443 through the
   * gateway's `browse` listener.
   */
  mode: 'allowlist' | 'public'
  /** The egress gateway from `HTTPS_PROXY` (`url` as given); null without one (dev mode on a developer's machine). */
  gateway: { url: string; host: string; port: number } | null
  /** The gateway's `browse` listener port (`NEXGILE_EGRESS_BROWSE_PORT`, default 3129), for `public` mode. */
  browsePort: number
  /**
   * AGT-8 (`NEXGILE_SPECS_WEB_SEARCH=on`, ADR 0017): a Specs agent workspace's web reader, a Chromium of its own that
   * opens pages for the Specs agent's `search_web` and `read_web_page` through the gateway's `browse` listener (with
   * `NEXGILE_EGRESS_BROWSE_APPROVED=D12` and, with a gateway, its secret). The agent's own browser keeps `mode`.
   */
  specsWeb?: boolean
}

/** The decision that must be recorded before the browser may reach public hosts (FND-01). */
export const BROWSE_APPROVAL = 'D12'
const BROWSE_SECRET_MIN_LENGTH = 32
const DEFAULT_BROWSE_PORT = 3129

/** Whether `zone` is an IANA time zone this runtime knows (`Intl.DateTimeFormat` accepts it). */
export function isKnownTimeZone(zone: string): boolean {
  if (!zone || zone.length > 100 || zone.startsWith(':')) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export class RunnerConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid runner configuration:\n${problems.join('\n')}`)
    this.name = 'RunnerConfigError'
  }
}

/** The repository root, from apps/cloud-runner/src. */
export const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..')

/** MCH-11: a runner says that it is no container's only where that is true (`ownSystem` reads the same later). */
function readOwnSystem(asked: string | undefined, problems: string[], platform: NodeJS.Platform = process.platform): OwnSystem | null {
  if (asked === undefined) return null
  const system = ownSystem({ [OWN_SYSTEM_ENV]: asked }, platform)
  if (system === null) problems.push(`${OWN_SYSTEM_ENV}=${asked} is refused: this system is ${platform}`)
  return system
}

const DEFAULT_CREDENTIAL_FILE = '/run/nexgile/runner-credential'
/** The image's helper folder (infra/Dockerfile.runner); a checkout uses infra/runner/bin. */
export const IMAGE_GIT_HELPERS_DIR = '/opt/nexgile/bin'
/** A Unix socket path must fit `sun_path` (108 bytes on Linux, 104 on macOS). */
const MAX_SOCKET_PATH_BYTES = 100
const MIN_DEV_TOKEN_LENGTH = 32

const uuid = z.uuid()
const httpUrl = z.url({ protocol: /^https?$/ })

type Env = Record<string, string | undefined>

/**
 * Reads and checks the configuration. Throws `RunnerConfigError` listing every problem (one line
 * each, naming the variable); `loadRunnerConfigOrExit` prints them and exits with code 78.
 */
export function readRunnerConfig(env: Env): RunnerConfig {
  const problems: string[] = []
  const warnings: string[] = []
  const get = (name: string): string | undefined => {
    const v = env[name]
    return v === undefined || v.trim() === '' ? undefined : v.trim()
  }

  const modeRaw = get('NEXGILE_RUNNER_MODE')
  const mode = modeRaw === 'platform' || modeRaw === 'dev' ? modeRaw : undefined
  if (!modeRaw) problems.push('NEXGILE_RUNNER_MODE is required: platform or dev')
  else if (!mode) problems.push('NEXGILE_RUNNER_MODE must be platform or dev')

  const envRaw = get('NEXGILE_ENV') ?? 'development'
  const environment = (RUNNER_ENVIRONMENTS as readonly string[]).includes(envRaw) ? envRaw as RunnerEnvironment : undefined
  if (!environment) problems.push(`NEXGILE_ENV must be one of ${RUNNER_ENVIRONMENTS.join(', ')}`)
  const deployed = environment === 'staging' || environment === 'production'

  if (mode === 'dev' && deployed) problems.push(`NEXGILE_RUNNER_MODE=dev is refused when NEXGILE_ENV is ${environment}`)

  // Paths: absolute only (the runner's working folder is apps/cloud-runner, so a relative path would point elsewhere).
  const path = (name: string, fallback: string | undefined, requiredInDev = false): string | undefined => {
    const v = get(name)
    if (v === undefined) {
      if (mode === 'dev' && requiredInDev) {
        problems.push(`${name} is required in dev mode (so the runner never writes under /data or into your own config folder)`)
        return undefined
      }
      return fallback
    }
    if (!isAbsolute(v)) {
      problems.push(`${name} must be an absolute path`)
      return undefined
    }
    return resolve(v)
  }

  const dataDirExplicit = get('NEXGILE_RUNNER_DATA_DIR') !== undefined
  const dataDir = path('NEXGILE_RUNNER_DATA_DIR', '/data') ?? '/data'
  const configDir = path('NEXGILE_CONFIG_DIR', join(dataDir, 'config'), true)
  const workspaceRoot = path('NEXGILE_WORKSPACE_ROOT', join(dataDir, 'workspace'), true)
  // HOME: in platform mode the provider sets it to the volume; in dev mode the developer's scratch folder.
  const homeDir = mode === 'platform' && get('HOME') === undefined ? join(dataDir, 'home') : path('HOME', join(dataDir, 'home'))

  // RUN-04: the volume's identity and lease cover what is inside it, so a claimed volume holds every folder.
  const claimVolume = mode === 'platform' || (mode === 'dev' && dataDirExplicit)
  if (claimVolume) {
    for (const [name, dir] of [['NEXGILE_CONFIG_DIR', configDir], ['HOME', homeDir], ['NEXGILE_WORKSPACE_ROOT', workspaceRoot]] as const) {
      if (dir && !isInside(dir, dataDir)) problems.push(`${name} must be inside NEXGILE_RUNNER_DATA_DIR`)
      else if (dir && dir === dataDir) problems.push(`${name} must be a folder inside NEXGILE_RUNNER_DATA_DIR, not the folder itself`)
    }
  }
  if (configDir && workspaceRoot && (isInside(workspaceRoot, configDir) || isInside(configDir, workspaceRoot))) {
    problems.push('NEXGILE_WORKSPACE_ROOT and NEXGILE_CONFIG_DIR must not be inside one another')
  }

  // Platform identity and the token checks.
  let workspaceId = 'dev'
  let runnerId = 'dev-runner'
  let endedRunnerIds: string[] = []
  let copyOf: string | null = null
  let volumeFrom: RunnerConfig['volumeFrom']
  let platformUrl: string | undefined
  let tokenIssuer: string | undefined
  let jwksUrl: string | undefined
  let credentialFile: string | undefined
  if (mode === 'platform') {
    const ws = get('NEXGILE_WORKSPACE_ID')
    if (!ws) problems.push('NEXGILE_WORKSPACE_ID is required in platform mode')
    else if (!uuid.safeParse(ws).success) problems.push('NEXGILE_WORKSPACE_ID must be a workspace id (uuid)')
    else workspaceId = ws.toLowerCase()
    const rid = get('NEXGILE_RUNNER_ID')
    if (!rid) problems.push('NEXGILE_RUNNER_ID is required in platform mode')
    else if (!uuid.safeParse(rid).success) problems.push('NEXGILE_RUNNER_ID must be a runner instance id (uuid)')
    else runnerId = rid.toLowerCase()
    const ended = (get('NEXGILE_RUNNER_ENDED_IDS') ?? '').split(',').map(id => id.trim().toLowerCase()).filter(Boolean)
    if (ended.some(id => !uuid.safeParse(id).success)) problems.push('NEXGILE_RUNNER_ENDED_IDS must be runner instance ids (uuid), separated by commas')
    else endedRunnerIds = ended.filter(id => id !== runnerId)
    const of = get('NEXGILE_RUNNER_COPY_OF')?.toLowerCase()
    if (of && !uuid.safeParse(of).success) problems.push('NEXGILE_RUNNER_COPY_OF must be a workspace id (uuid)')
    else if (of && of === workspaceId) problems.push('NEXGILE_RUNNER_COPY_OF must be another workspace than NEXGILE_WORKSPACE_ID')
    else copyOf = of || null
    const from = get('NEXGILE_RUNNER_VOLUME_FROM')
    if (from) {
      const [buildId, builder, ...more] = from.toLowerCase().split('/')
      if (more.length > 0 || !uuid.safeParse(buildId).success || !uuid.safeParse(builder).success) problems.push('NEXGILE_RUNNER_VOLUME_FROM must be a build id and a workspace id (uuid), separated by a slash')
      else volumeFrom = { buildId: buildId!, workspaceId: builder! }
    }
    platformUrl = url('NEXGILE_PLATFORM_URL', true)
    tokenIssuer = get('NEXGILE_RUNNER_TOKEN_ISSUER')
    if (!tokenIssuer) problems.push('NEXGILE_RUNNER_TOKEN_ISSUER is required in platform mode')
    else if (!z.url().safeParse(tokenIssuer).success) problems.push('NEXGILE_RUNNER_TOKEN_ISSUER must be a URL')
    jwksUrl = url('NEXGILE_RUNNER_JWKS_URL', false) ?? (platformUrl ? `${platformUrl.replace(/\/+$/, '')}/internal/v1/jwks.json` : undefined)
    credentialFile = path('NEXGILE_RUNNER_CREDENTIAL_FILE', DEFAULT_CREDENTIAL_FILE)
    if (get('NEXGILE_RUNNER_DEV_TOKEN_FILE')) problems.push('NEXGILE_RUNNER_DEV_TOKEN_FILE is only for NEXGILE_RUNNER_MODE=dev')
  } else if (mode === 'dev') {
    platformUrl = url('NEXGILE_PLATFORM_URL', false)
    if (platformUrl) {
      credentialFile = path('NEXGILE_RUNNER_CREDENTIAL_FILE', undefined)
      if (!get('NEXGILE_RUNNER_CREDENTIAL_FILE')) problems.push('NEXGILE_RUNNER_CREDENTIAL_FILE is required in dev mode when NEXGILE_PLATFORM_URL is set')
    }
  }
  const devTokenFile = mode === 'dev' ? path('NEXGILE_RUNNER_DEV_TOKEN_FILE', undefined, true) : undefined
  const devDataKeyFile = mode === 'dev' ? path('NEXGILE_RUNNER_DEV_DATA_KEY_FILE', undefined) : undefined
  if (mode === 'platform' && get('NEXGILE_RUNNER_DEV_DATA_KEY_FILE')) problems.push('NEXGILE_RUNNER_DEV_DATA_KEY_FILE is only for NEXGILE_RUNNER_MODE=dev (platform mode gets its key from the platform)')
  if (devDataKeyFile && !readable(devDataKeyFile)) problems.push('NEXGILE_RUNNER_DEV_DATA_KEY_FILE names a file the runner cannot read')

  // Listeners.
  const rpcHost = host('NEXGILE_RPC_HOST')
  const rpcPort = int('NEXGILE_RPC_PORT', 9100, 0, 65535)
  const healthHost = host('NEXGILE_HEALTH_HOST')
  const healthPort = int('NEXGILE_HEALTH_PORT', 9101, 0, 65535)
  if (rpcPort !== 0 && rpcPort === healthPort) problems.push('NEXGILE_HEALTH_PORT must differ from NEXGILE_RPC_PORT')

  // TLS: required in platform mode outside development and test.
  const cert = path('NEXGILE_RPC_TLS_CERT', undefined)
  const key = path('NEXGILE_RPC_TLS_KEY', undefined)
  const ca = path('NEXGILE_RPC_TLS_CA', undefined)
  let tls: RunnerTlsFiles | undefined
  if (cert || key) {
    if (!cert || !key) problems.push('NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY must be set together')
    else {
      for (const [name, file] of [['NEXGILE_RPC_TLS_CERT', cert], ['NEXGILE_RPC_TLS_KEY', key], ...(ca ? [['NEXGILE_RPC_TLS_CA', ca]] : [])] as const) {
        if (!readable(file)) problems.push(`${name} names a file the runner cannot read`)
      }
      tls = { cert, key, ...(ca ? { ca } : {}) }
    }
  } else if (ca) {
    problems.push('NEXGILE_RPC_TLS_CA needs NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY')
  }
  if (mode === 'platform' && deployed && !tls) {
    problems.push(`NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY are required in platform mode when NEXGILE_ENV is ${environment}`)
  }

  const system = readOwnSystem(get(OWN_SYSTEM_ENV), problems)
  if (system && mode !== 'platform') problems.push(`${OWN_SYSTEM_ENV} is only for NEXGILE_RUNNER_MODE=platform`)
  const allowedOrigins = origins('NEXGILE_RUNNER_ALLOWED_ORIGINS')
  const shutdownMs = int('NEXGILE_RUNNER_SHUTDOWN_MS', 25_000, 1_000, 600_000)
  const maxClients = int('NEXGILE_RUNNER_MAX_CLIENTS', DEFAULT_MAX_CLIENTS, 1, 10_000)
  const maxTurnMinutes = int('NEXGILE_RUNNER_MAX_TURN_MINUTES', DEFAULT_MAX_TURN_MINUTES, 1, 1440)
  const agentResources = join(REPO_ROOT, 'packages', 'agent-resources')
  const bundledAssetsRoot = path('NEXGILE_BUNDLED_ASSETS_ROOT', agentResources) ?? agentResources

  // RUN-12 names the same switch NEXGILE_RUNNER_TEST_HOOKS (its crash and log hooks); either turns the test handlers on
  let testHandlers = false
  for (const name of ['NEXGILE_RUNNER_TEST_HANDLERS', 'NEXGILE_RUNNER_TEST_HOOKS'] as const) {
    const raw = get(name)
    const on = raw === '1' || raw === 'true'
    if (raw && !on && raw !== '0' && raw !== 'false') problems.push(`${name} must be 1 or 0`)
    if (on && deployed) problems.push(`${name} is refused when NEXGILE_ENV is ${environment}`)
    testHandlers ||= on
  }

  const scaleRaw = get('NEXGILE_RUNNER_TEST_TIME_SCALE')
  let timeScale = 1
  if (scaleRaw !== undefined) {
    const n = /^\d*\.?\d+$/.test(scaleRaw) ? Number(scaleRaw) : NaN
    if (deployed) problems.push(`NEXGILE_RUNNER_TEST_TIME_SCALE is refused when NEXGILE_ENV is ${environment}`)
    else if (!(n >= 0.001 && n <= 1)) problems.push('NEXGILE_RUNNER_TEST_TIME_SCALE must be a number from 0.001 to 1')
    else timeScale = n
  }
  // SHW-6: a mirror of the layers' publishers
  const httpsAddress = (key: string): string | undefined => {
    const value = get(key)
    const protocol = value === undefined ? undefined : URL.parse(value)?.protocol ?? ''
    if (protocol !== undefined && protocol !== 'https:' && (deployed || protocol !== 'http:')) problems.push(`${key} must be an https address`)
    return value?.endsWith('/') ? value.slice(0, -1) : value
  }
  const layersUrl = httpsAddress('NEXGILE_RUNNER_LAYERS_URL')
  const extensionStoreUrl = httpsAddress('NEXGILE_RUNNER_EXTENSION_STORE_URL')
  const trialRaw = get('NEXGILE_RUNNER_PHONES_ON_TRIAL')
  const phonesOnTrial = trialRaw === 'made-up' || trialRaw === 'without-kvm' ? trialRaw : undefined
  if (trialRaw && !phonesOnTrial) problems.push('NEXGILE_RUNNER_PHONES_ON_TRIAL must be made-up or without-kvm')
  if (trialRaw && deployed) problems.push(`NEXGILE_RUNNER_PHONES_ON_TRIAL is refused when NEXGILE_ENV is ${environment}`)
  const onOneHostRaw = get('NEXGILE_RUNNERS_ON_ONE_HOST') ?? '1'
  const onOneHost = /^[1-9]\d?$/.test(onOneHostRaw) ? Number(onOneHostRaw) : 1
  if (String(onOneHost) !== onOneHostRaw) problems.push('NEXGILE_RUNNERS_ON_ONE_HOST must be a whole number from 1 to 99')
  if (onOneHost > 1 && deployed) problems.push(`NEXGILE_RUNNERS_ON_ONE_HOST is refused when NEXGILE_ENV is ${environment}`)
  if (phonesOnTrial === 'made-up' && !layersUrl) problems.push('NEXGILE_RUNNER_PHONES_ON_TRIAL=made-up needs NEXGILE_RUNNER_LAYERS_URL')
  // RUN-09: the runner's own allow-list follows the gateway's rules (RUN-16's per-command proxy reads it);
  // an entry naming host.docker.internal outside development stops the runner as it stops the gateway.
  if (environment) problems.push(...readEgressRules({ NEXGILE_ENV: environment, NEXGILE_EGRESS_ALLOWED_DOMAINS: env.NEXGILE_EGRESS_ALLOWED_DOMAINS }, 'runner').problems)

  // RUN-11: the local stack's model addresses (development and test), and the sign-ins a test build turns on
  const devEndpoints = readDevEndpointHosts(env.NEXGILE_DEV_ENDPOINT_HOSTS, environment)
  if (devEndpoints.problem) problems.push(devEndpoints.problem)
  const testSignIns = readTestSignIns(env.NEXGILE_TEST_ENABLED_SIGNINS, environment)
  if (testSignIns.problem) problems.push(testSignIns.problem)
  const testStandIns = readTestStandIns(env.NEXGILE_TEST_PROVIDER_STANDINS, environment)
  if (testStandIns.problem) problems.push(testStandIns.problem)

  // RUN-03: the GitHub host, the credential socket and the Git helpers.
  const { github, devGh } = readGitHubHost(get, environment, problems)
  const devGitLabCa = readDevGitLabCa(get, environment, problems)
  const gitCredentialSocket = path('NEXGILE_GIT_CREDENTIAL_SOCKET', undefined)
  if (gitCredentialSocket && Buffer.byteLength(gitCredentialSocket) > MAX_SOCKET_PATH_BYTES) problems.push(`NEXGILE_GIT_CREDENTIAL_SOCKET must be at most ${MAX_SOCKET_PATH_BYTES} bytes long (a Unix socket path)`)
  const defaultHelpers = existsSync(join(IMAGE_GIT_HELPERS_DIR, 'git-credential-nexgile')) ? IMAGE_GIT_HELPERS_DIR : join(REPO_ROOT, 'infra', 'runner', 'bin')
  const gitHelpersDir = path('NEXGILE_GIT_HELPERS_DIR', defaultHelpers) ?? defaultHelpers
  const cloneTimeoutMs = int('NEXGILE_GIT_CLONE_TIMEOUT_MS', 600_000, 1_000, 3_600_000)
  const readingCacheBytes = get('NEXGILE_READING_CACHE_BYTES') === undefined ? null : int('NEXGILE_READING_CACHE_BYTES', 0, 1_048_576, 1_099_511_627_776)

  // RUN-06: the browser's network mode. `public` needs the D12 approval, a gateway and its browse secret.
  const browseModeRaw = get('NEXGILE_EGRESS_BROWSE_MODE') ?? 'allowlist'
  const browseMode = browseModeRaw === 'allowlist' || browseModeRaw === 'public' ? browseModeRaw : undefined
  if (!browseMode) problems.push('NEXGILE_EGRESS_BROWSE_MODE must be allowlist or public')
  const approved = get('NEXGILE_EGRESS_BROWSE_APPROVED')
  if (approved !== undefined && approved !== BROWSE_APPROVAL) problems.push(`NEXGILE_EGRESS_BROWSE_APPROVED must be ${BROWSE_APPROVAL} (the decision that approves wider browser access)`)
  const proxyRaw = get('HTTPS_PROXY') ?? get('https_proxy')
  let gateway: RunnerBrowserConfig['gateway'] = null
  if (proxyRaw) {
    let parsed: URL | null = null
    try { parsed = new URL(proxyRaw.includes('://') ? proxyRaw : `http://${proxyRaw}`) } catch { /* reported below */ }
    if (!parsed || parsed.protocol !== 'http:' || !parsed.hostname) {
      problems.push('HTTPS_PROXY must be the egress gateway as http://host:port')
    } else {
      gateway = { url: parsed.href, host: parsed.hostname.replace(/^\[|\]$/g, ''), port: Number(parsed.port) || 80 }
    }
  }
  const browsePort = int('NEXGILE_EGRESS_BROWSE_PORT', DEFAULT_BROWSE_PORT, 1, 65535)
  if (browseMode === 'public') {
    if (approved !== BROWSE_APPROVAL) problems.push(`NEXGILE_EGRESS_BROWSE_MODE=public needs NEXGILE_EGRESS_BROWSE_APPROVED=${BROWSE_APPROVAL}: the browser reaches public hosts only once a security owner has approved decision ${BROWSE_APPROVAL}`)
    if (gateway) {
      const secret = get('NEXGILE_EGRESS_BROWSE_SECRET')
      if (!secret) problems.push('NEXGILE_EGRESS_BROWSE_MODE=public needs NEXGILE_EGRESS_BROWSE_SECRET (the gateway\'s browse listener secret)')
      else if (secret.length < BROWSE_SECRET_MIN_LENGTH || /\s/.test(secret) || new Set(secret).size < 8) problems.push(`NEXGILE_EGRESS_BROWSE_SECRET must be one random value of at least ${BROWSE_SECRET_MIN_LENGTH} characters`)
    }
  }
  // AGT-8: the Specs agent's web reader, public hosts through the browse listener, approved for the Specs agent only
  const specsWebRaw = get('NEXGILE_SPECS_WEB_SEARCH') ?? 'off'
  if (specsWebRaw !== 'on' && specsWebRaw !== 'off') problems.push('NEXGILE_SPECS_WEB_SEARCH must be on or off')
  const specsWeb = specsWebRaw === 'on'
  if (specsWeb) {
    if (approved !== BROWSE_APPROVAL) problems.push(`NEXGILE_SPECS_WEB_SEARCH=on needs NEXGILE_EGRESS_BROWSE_APPROVED=${BROWSE_APPROVAL}: the Specs agent reads the web only under decision ${BROWSE_APPROVAL} (ADR 0017)`)
    if (gateway && browseMode !== 'public') {
      const secret = get('NEXGILE_EGRESS_BROWSE_SECRET')
      if (!secret) problems.push('NEXGILE_SPECS_WEB_SEARCH=on needs NEXGILE_EGRESS_BROWSE_SECRET (the gateway\'s browse listener secret)')
      else if (secret.length < BROWSE_SECRET_MIN_LENGTH || /\s/.test(secret) || new Set(secret).size < 8) problems.push(`NEXGILE_EGRESS_BROWSE_SECRET must be one random value of at least ${BROWSE_SECRET_MIN_LENGTH} characters`)
    }
  }
  // RUN-08: the workspace's time zone; a name the runtime does not know would leave every scheduled time in UTC
  const tzRaw = get('TZ')
  const timeZone = tzRaw ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  if (tzRaw !== undefined && !isKnownTimeZone(tzRaw)) problems.push('TZ must be an IANA time zone name such as Europe/Berlin or Asia/Kolkata')

  if (problems.length > 0) throw new RunnerConfigError(problems)

  return {
    mode: mode!,
    environment: environment!,
    system,
    workspaceId,
    runnerId,
    endedRunnerIds,
    copyOf,
    ...(platformUrl ? { platformUrl } : {}),
    ...(credentialFile ? { credentialFile } : {}),
    ...(tokenIssuer ? { tokenIssuer } : {}),
    ...(jwksUrl ? { jwksUrl } : {}),
    dataDir,
    claimVolume,
    ...(volumeFrom ? { volumeFrom } : {}),
    ...(devDataKeyFile ? { devDataKeyFile } : {}),
    timeScale,
    ...(layersUrl ? { layersUrl } : {}),
    ...(phonesOnTrial ? { phonesOnTrial } : {}),
    ...(onOneHost > 1 ? { onOneHost } : {}),
    ...(extensionStoreUrl ? { extensionStoreUrl } : {}),
    configDir: configDir!,
    homeDir: homeDir!,
    workspaceRoot: workspaceRoot!,
    rpcHost,
    rpcPort,
    ...(tls ? { tls } : {}),
    healthHost,
    healthPort,
    ...(devTokenFile ? { devTokenFile } : {}),
    allowedOrigins,
    shutdownMs,
    maxClients,
    maxTurnMinutes,
    bundledAssetsRoot,
    testHandlers,
    devEndpointHosts: devEndpoints.hosts,
    testEnabledSignIns: testSignIns.kinds,
    testProviderStandIns: testStandIns.standIns,
    github,
    devGh,
    devGitLabCa,
    ...(gitCredentialSocket ? { gitCredentialSocket } : {}),
    gitHelpersDir,
    cloneTimeoutMs,
    readingCacheBytes,
    browser: { mode: browseMode!, gateway, browsePort, ...(specsWeb ? { specsWeb: true } : {}) },
    timeZone,
    warnings,
  }

  function url(name: string, required: boolean): string | undefined {
    const v = get(name)
    if (!v) {
      if (required) problems.push(`${name} is required in platform mode`)
      return undefined
    }
    if (!httpUrl.safeParse(v).success) {
      problems.push(`${name} must be an http or https URL`)
      return undefined
    }
    return v.replace(/\/+$/, '')
  }

  function int(name: string, fallback: number, min: number, max: number): number {
    const v = get(name)
    if (v === undefined) return fallback
    const n = /^\d+$/.test(v) ? Number(v) : NaN
    if (!Number.isInteger(n) || n < min || n > max) {
      problems.push(`${name} must be a whole number from ${min} to ${max}`)
      return fallback
    }
    return n
  }

  function host(name: string): string {
    const v = get(name)
    if (v === undefined) return '127.0.0.1'
    // An IP literal or a host name; no scheme, port or path.
    if (!/^[A-Za-z0-9.:-]+$/.test(v) || v.includes('://')) {
      problems.push(`${name} must be an address or host name`)
      return '127.0.0.1'
    }
    return v
  }

  function origins(name: string): string[] {
    const v = get(name)
    if (!v) return []
    const out: string[] = []
    for (const part of v.split(',').map(s => s.trim()).filter(Boolean)) {
      let parsed: URL | null = null
      try { parsed = new URL(part) } catch { /* reported below */ }
      if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.origin !== part.replace(/\/$/, '').toLowerCase()) {
        problems.push(`${name} must be a comma-separated list of origins (scheme, host and port; no path)`)
        return []
      }
      if (!out.includes(parsed.origin)) out.push(parsed.origin)
    }
    return out
  }
}

/** Reads the configuration, or prints one line per problem and exits with code 78. */
export function loadRunnerConfigOrExit(env: Env, write: (line: string) => void = line => console.error(line)): RunnerConfig {
  try {
    return readRunnerConfig(env)
  } catch (error) {
    if (!(error instanceof RunnerConfigError)) throw error
    write('runner configuration refused (exit 78):')
    for (const problem of error.problems) write(`  ${problem}`)
    process.exit(EXIT_CONFIG)
  }
}

/** Whether `path` is `root` or inside it (both absolute). */
export function isInside(path: string, root: string): boolean {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function readable(file: string): boolean {
  try {
    accessSync(file, constants.R_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}
