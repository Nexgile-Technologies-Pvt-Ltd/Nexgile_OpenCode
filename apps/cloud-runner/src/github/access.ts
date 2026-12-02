/**
 * Git and GitHub access of a runner with a platform (RUN-03), started by `index.ts` right after `register`:
 * the token broker, the credential socket, `~/.gitconfig`, the checkouts of the connected repositories and the
 * engine hooks. README.md, "Git and GitHub", says what an agent can and cannot do with it.
 *
 * Order at start: the environment of every child process (the socket's path, the helpers first on PATH, no GitHub
 * token variable), the socket, a first token (for the commit identity; a platform that does not answer only delays
 * it), `~/.gitconfig`, then the checkouts: leftover partial clones removed, the connected list from `register`,
 * the readiness check `repositories`, and the first sync. `attachEngine` installs the engine hooks once the engine
 * is loaded; `bootstrapWorkspace` makes the workspace and its projects before the engine starts; `setTrust` adds
 * repository trust (RUN-05) to the status and to each sync.
 */
import { accessSync, constants, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { RunnerHeartbeatResponse, RunnerRegisterResponse } from '@nexgile/platform-client/internal'
import type { CloudWorkspaceStatus } from '@nexgile/shared/protocol'
import type { RunnerConfig } from '../config.ts'
import { registerReadinessCheck } from '../health.ts'
import { logEvent } from '../log.ts'
import type { PlatformApi } from '../platform-api.ts'
import { bootstrapCloudWorkspace, type BootstrapResult } from './bootstrap-workspace.ts'
import { Checkouts, runnerGitTransportArgs } from './checkouts.ts'
import { pushCloudWorkspaceStatus, setCloudWorkspaceService } from './cloud-workspace.ts'
import { startCredentialSocket, type CredentialSocket } from './credential-socket.ts'
import { writeRunnerGitConfig } from './gitconfig.ts'
import { GitHubTokenBroker, type GitHubAccess } from './token-broker.ts'

/** How often the connected list is read again while the runner runs. */
export const REPOSITORY_REFRESH_MS = 10 * 60 * 1000
export const DEFAULT_SOCKET_PATH = '/run/nexgile/git-credentials.sock'
/** Variables that would hand a GitHub token to every command; the token comes from the socket instead. */
export const GITHUB_TOKEN_VARS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'] as const

/** The engine's setters (`@nexgile/server-core/github-host-hooks`). */
export type GitHubHostHooks = typeof import('@nexgile/server-core/github-host-hooks')

/** Repository trust's part of the status and the sync (RUN-05, `trust/service.ts`). */
export interface TrustHooks {
  /** Each checkout's trust and changes since, added to every status answered or pushed. */
  decorate(status: CloudWorkspaceStatus): CloudWorkspaceStatus
  /** After each sync's fetches: what changed since trust. */
  afterSync(): Promise<void>
}

export interface GitHubAccessHandle {
  broker: GitHubTokenBroker
  checkouts: Checkouts
  socket: CredentialSocket
  /** RUN-05: repository trust, set once the engine is loaded. */
  setTrust(trust: TrustHooks | null): void
  /** The workspace and one project per connected repository; before the engine starts. */
  bootstrapWorkspace(): Promise<BootstrapResult>
  /** The engine hooks: the platform token for the PR watcher, the API base, the repository lister, the bot login. */
  attachEngine(hooks: GitHubHostHooks): void
  /** The heartbeat answer's `repositoriesVersion` changed: read the list again and clone what is new. */
  onHeartbeat(answer: RunnerHeartbeatResponse): void
  /**
   * Calls `listener` after each sync's clones and fetches (SAG-07: the code index catches up), and once now when the
   * first sync already ended.
   */
  onSynced(listener: () => void): void
  /** The Git settings of the runner's own commands (credential helper, transports). */
  gitTransportArgs(): string[]
  stop(): Promise<void>
}

export interface GitHubAccessOptions {
  cfg: RunnerConfig
  /** platform-api for the broker (its own retries; the broker backs off by itself). */
  api: PlatformApi
  sessionToken: () => string
  registration: RunnerRegisterResponse
  env?: NodeJS.ProcessEnv
}

export function defaultSocketPath(cfg: RunnerConfig): string {
  if (cfg.gitCredentialSocket) return cfg.gitCredentialSocket
  try {
    accessSync('/run/nexgile', constants.W_OK)
    return DEFAULT_SOCKET_PATH
  } catch {
    return join(cfg.homeDir, '.nexgile', 'git-credentials.sock')
  }
}

export async function startGitHubAccess(opts: GitHubAccessOptions): Promise<GitHubAccessHandle> {
  const { cfg, registration } = opts
  const env = opts.env ?? process.env
  const allowHttp = cfg.environment === 'development' || cfg.environment === 'test'
  const socketPath = defaultSocketPath(cfg)

  // Every child process (agent commands, MCP servers, the engine's own git and gh) finds the socket and the
  // helpers, and inherits no GitHub token.
  env.NEXGILE_GIT_CREDENTIAL_SOCKET = socketPath
  env.PATH = [cfg.gitHelpersDir, ...(env.PATH ?? '').split(':').filter(p => p && p !== cfg.gitHelpersDir)].join(':')
  env.GIT_TERMINAL_PROMPT = '0'
  env.GH_PROMPT_DISABLED = '1'
  for (const name of GITHUB_TOKEN_VARS) delete env[name]

  let hooks: GitHubHostHooks | null = null
  let trust: TrustHooks | null = null
  const decorated = (status: CloudWorkspaceStatus) => (trust ? trust.decorate(status) : status)
  let identity: GitHubAccess['commitIdentity'] | null = null
  const gitConfig = () => writeRunnerGitConfig({ homeDir: cfg.homeDir, host: cfg.github, helpersDir: cfg.gitHelpersDir, allowHttp, identity })

  const broker = new GitHubTokenBroker({
    api: opts.api,
    sessionToken: opts.sessionToken,
    host: cfg.github,
    onAccess: access => {
      if (!identity || identity.name !== access.commitIdentity.name || identity.email !== access.commitIdentity.email) {
        identity = access.commitIdentity
        gitConfig()
      }
      hooks?.setGitHubViewerLogin(access.botLogin)
    },
  })

  let socket: CredentialSocket
  try {
    socket = await startCredentialSocket({ path: socketPath, broker, host: cfg.github, allowHttp })
  } catch (error) {
    throw new Error(`NEXGILE_GIT_CREDENTIAL_SOCKET: cannot listen on the credential socket (${error instanceof Error ? error.message : String(error)})`)
  }

  // A first token for the commit identity; a platform that does not answer now only delays it.
  await broker.get().catch(() => undefined)
  if (!identity) gitConfig()

  mkdirSync(cfg.workspaceRoot, { recursive: true, mode: 0o700 })
  let engineAttached = false
  const syncListeners: Array<() => void> = []
  const bootstrap = async (): Promise<BootstrapResult> => {
    return bootstrapCloudWorkspace({ name: registration.workspace.name, configDir: cfg.configDir, workspaceRoot: cfg.workspaceRoot, repositories: checkouts.connected() })
  }
  const checkouts: Checkouts = new Checkouts({
    workspaceRoot: cfg.workspaceRoot,
    runnerId: cfg.runnerId,
    host: cfg.github,
    broker,
    stateFile: join(cfg.configDir, 'cloud-repositories.json'),
    helpersDir: cfg.gitHelpersDir,
    allowHttp,
    cloneTimeoutMs: cfg.cloneTimeoutMs,
    env: () => env,
    onChange: status => pushCloudWorkspaceStatus(decorated(status)),
    onConnected: names => broker.setConnected(names),
    afterSync: async () => {
      if (engineAttached) await bootstrap()
      await trust?.afterSync()
      for (const listener of syncListeners) {
        try {
          listener()
        } catch (error) {
          logEvent('github.workspace', { result: 'error', step: 'after_sync_listener', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        }
      }
    },
  })
  checkouts.removePartials()
  checkouts.setRepositories(registration.workspace.repositories, registration.workspace.repositoriesVersion)
  registerReadinessCheck('repositories', () => checkouts.ready())
  const refresh = () => broker.refreshRepositories()
  const firstSync = checkouts.sync()
  void firstSync

  setCloudWorkspaceService({
    status: () => decorated(checkouts.status()),
    sync: async (): Promise<CloudWorkspaceStatus> => decorated(await checkouts.sync(refresh)),
  })

  const timer = setInterval(() => { void checkouts.sync(refresh) }, Math.max(1_000, REPOSITORY_REFRESH_MS * cfg.timeScale))
  timer.unref?.()

  return {
    broker,
    checkouts,
    socket,
    setTrust(next) {
      trust = next
    },
    bootstrapWorkspace: bootstrap,
    attachEngine(next) {
      hooks = next
      const hostname = cfg.github.hostname
      next.setGitHubApiBase({ webHost: hostname, apiUrl: cfg.github.apiBase })
      next.setPlatformGitHubToken({
        id: 'platform',
        label: 'Nexgile Cloud',
        host: hostname,
        getToken: async () => (await broker.get().catch(() => null))?.token ?? null,
      })
      next.setGitHubRepoLister(async () => {
        const connected = checkouts.connected()
        return {
          repos: connected.map(r => ({ kind: 'github' as const, nameWithOwner: r.nameWithOwner, isPrivate: true })),
          checkoutPaths: Object.fromEntries(connected.map(r => [r.nameWithOwner.toLowerCase(), r.path])),
        }
      })
      const access = broker.current()
      if (access) next.setGitHubViewerLogin(access.botLogin)
      engineAttached = true
      logEvent('github.workspace', { result: 'ok', step: 'engine_hooks', host: cfg.github.host })
    },
    onHeartbeat(answer) {
      if (answer.repositoriesVersion !== checkouts.repositoriesVersion()) void checkouts.sync(refresh)
    },
    onSynced(listener) {
      syncListeners.push(listener)
      if (checkouts.ready() && !checkouts.syncing()) listener()
    },
    gitTransportArgs: () => runnerGitTransportArgs({ helpersDir: cfg.gitHelpersDir, allowHttp }),
    async stop() {
      clearInterval(timer)
      setCloudWorkspaceService(null)
      await socket.close()
    },
  }
}
