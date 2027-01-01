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
 *
 * RUN-19: the workspace's GitLab and generic connections (`GitHostTokens`, fed by every `git-credentials` answer)
 * share the socket and the checkouts; `~/.gitconfig` names each of their hosts, and a GitLab checkout commits as its
 * connection's bot (`GET /user`, once per host and token). `gitLab` is the runner's GitLab API client.
 *
 * RPO-3.3: the workspace's Azure DevOps connections the same way: `azureDevOps` is the runner's client of its REST API, and
 * a checkout commits as the app (or the person) the connection signs in as. RPO-4: and its Bitbucket connections, whose
 * checkouts commit as Nexgile Cloud: an access token may not ask for the name of its account.
 *
 * RPO-5.1: the repositories a Specs agent opens on demand (`reading`, reading.ts) come with the same list. RPO-10: the
 * code of releases of either (`releases`, releases.ts) is made from their clones.
 */
import { randomUUID } from 'node:crypto'
import { accessSync, constants, mkdirSync, rmSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { spawnCodeIndexGit } from '@nexgile/server-core/services/code-index'
import type { RunnerHeartbeatResponse, RunnerRegisterResponse, RunnerRepository, WorkspaceInfo } from '@nexgile/platform-client/internal'
import { largeFileHost, setLargeFileHost } from '@nexgile/shared/large-files'
import type { CloudWorkspaceStatus } from '@nexgile/shared/protocol'
import { BITBUCKET_CLOUD_HOST } from '@nexgile/shared/threads/bitbucket'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { RunnerConfig } from '../config.ts'
import { isFeatureDisabled, onDisabledFeaturesChanged } from '../disabled-features.ts'
import { registerReadinessCheck } from '../health.ts'
import { logEvent } from '../log.ts'
import type { PlatformApi } from '../platform-api.ts'
import { bootstrapCloudWorkspace, type BootstrapResult } from './bootstrap-workspace.ts'
import { Checkouts, runnerGitTransportArgs, startRepositoryRefresh, type CheckoutsOptions } from './checkouts.ts'
import { pushCloudWorkspaceStatus, setCloudWorkspaceService } from './cloud-workspace.ts'
import { ReadingRepositories, type ReadingIndex } from './reading.ts'
import { ReleaseCheckouts, type ReleaseCode } from './releases.ts'
import { startCredentialSocket, type CredentialSocket } from './credential-socket.ts'
import { LargeFiles } from './large-files.ts'
import { SUBMODULES_FEATURE } from './submodules.ts'
import { writeRunnerGitConfig } from './gitconfig.ts'
import { plainHttpFor } from './plain-http.ts'
import { GitHubTokenBroker, type GitHubAccess } from './token-broker.ts'
import { egressRefusal } from './egress-probe.ts'
import { GitHostTokens, webPortsOf, type HostToken } from '../gitlab/host-tokens.ts'
import { GitLabClient } from '../gitlab/client.ts'
import { azureRepositoryOf, azureRepositoryOfCoords, bitbucketRepositoryOf, bitbucketRepositoryOfCoords, gitLabProjectOf, gitLabProjectOfCoords, RunnerThreadGitHost, type RunnerThreadGitHostOptions } from '../gitlab/router.ts'
import { watchedPrOf } from '../gitlab/map.ts'
import { ThreadGitLab } from '../gitlab/thread-gitlab.ts'
import { AzureDevOpsClient } from '../azure-devops/client.ts'
import { AzurePullRequests } from '../azure-devops/pull-requests.ts'
import { BITBUCKET_GIT_USERNAME, BitbucketRest } from '../bitbucket/client.ts'
import { BitbucketCloudClient } from '../bitbucket/cloud-client.ts'
import { BitbucketPullRequests } from '../bitbucket/pull-requests.ts'
import { BitbucketServerClient, serverPerson } from '../bitbucket/server-client.ts'
import { ThreadPullRequests } from '../host-pull-requests.ts'
import { BITBUCKET_SSH_PORT } from '../person-git/addresses.ts'
import { ownGitSocketOf } from '../sandbox-launcher.ts'

export const DEFAULT_SOCKET_PATH = '/run/nexgile/git-credentials.sock'
/** Variables that would hand a GitHub token to every command; the token comes from the socket instead. */
export const GITHUB_TOKEN_VARS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'] as const
/** RUN-19: the same for GitLab (its CLI and libraries read these). */
export const GITLAB_TOKEN_VARS = ['GITLAB_TOKEN', 'GL_TOKEN', 'GITLAB_PRIVATE_TOKEN', 'GITLAB_ACCESS_TOKEN'] as const
/** RPO-3.3: and for Azure DevOps (its command line, its extensions and its pipelines' scripts read these). */
export const AZURE_DEVOPS_TOKEN_VARS = ['AZURE_DEVOPS_EXT_PAT', 'AZURE_DEVOPS_PAT', 'AZURE_DEVOPS_TOKEN', 'SYSTEM_ACCESSTOKEN'] as const

/** RPO-4: and for Bitbucket (its pipelines' scripts and the usual command lines read these). */
export const BITBUCKET_TOKEN_VARS = ['BITBUCKET_TOKEN', 'BITBUCKET_ACCESS_TOKEN', 'BITBUCKET_API_TOKEN', 'BITBUCKET_APP_PASSWORD', 'BITBUCKET_STEP_OAUTH_ACCESS_TOKEN'] as const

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
  /** RUN-19: the tokens of the connections to GitLab, Azure DevOps and generic servers. */
  hostTokens: GitHostTokens
  /** RUN-19: the runner's GitLab API client (tokens from `hostTokens`). */
  gitLab: GitLabClient
  /** RPO-3.3: the runner's Azure DevOps API client (tokens from `hostTokens`). */
  azureDevOps: AzureDevOpsClient
  checkouts: Checkouts
  /** RPO-5.1: the project's repositories that are cloned when a chat or a job opens one. */
  reading: ReadingRepositories
  /** RPO-5.1: the code index they are kept in, once it runs. */
  setReadingIndex(index: ReadingIndex): void
  /** RPO-10: the code of releases that chats opened. */
  releases: ReleaseCheckouts
  /** RPO-10: what indexes them, once the code index runs. */
  setReleaseCode(code: ReleaseCode): void
  socket: CredentialSocket
  /**
   * PRQ-6: a new socket at the same address. Commands that run already keep the old one, which answers no more: from now on each
   * session has its own. The runner's own Git keeps its socket (`ownGitSocketOf`).
   */
  renewSocket(): Promise<void>
  /** PRQ-6: what opens a pull request in the name of who asked for it. */
  setOpenAsPerson(open: RunnerThreadGitHostOptions['openAsPerson'], mayWrite: RunnerThreadGitHostOptions['mayWrite']): void
  /** SCN-7: what compares the new lines of a change with public code. */
  setCodeCheck(check: RunnerThreadGitHostOptions['codeCheck']): void
  /** SCN-7: the pull request of a branch at its Git server; undefined for none, and before the engine is loaded. */
  pullRequestOf(cwd: string, branch: string): Promise<ThreadPr | undefined>
  /** SCN-7: writes what was found into the text of a pull request. */
  keepCodeCheck(cwd: string, pr: Pick<ThreadPr, 'number' | 'url' | 'repo'>, section: string): Promise<void>
  /** PRQ-6: GitHub tokens for less than the runner may do. */
  smallerBrokers: Record<'read' | 'talk', GitHubTokenBroker>
  /** RUN-05: repository trust, set once the engine is loaded. */
  setTrust(trust: TrustHooks | null): void
  /** The workspace and one project per connected repository; before the engine starts. */
  bootstrapWorkspace(): Promise<BootstrapResult>
  /** The engine hooks: the platform token for the PR watcher, the API base, the repository lister, the bot login. */
  attachEngine(hooks: GitHubHostHooks): void
  /** The heartbeat answer's `repositoriesVersion` changed: read the list again and clone what is new. */
  onHeartbeat(answer: RunnerHeartbeatResponse): void
  /**
   * Read the connected list again and clone what is new, now (an agent job's repository connected since the last
   * heartbeat); resolves when that sync ended. A sync already running may have read the list before the change, so
   * it is waited for first.
   */
  refreshRepositories(): Promise<void>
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
  /** MCH-3: the checkouts that came with the disk of a build (`Checkouts`). */
  prepared?: CheckoutsOptions['prepared']
  env?: NodeJS.ProcessEnv
}

export function defaultSocketPath(cfg: RunnerConfig): string {
  if (cfg.gitCredentialSocket) return cfg.gitCredentialSocket
  // no other runner of this computer has this name, nor guesses it
  if (cfg.system === 'windows') return `\\\\.\\pipe\\nexgile-git-${randomUUID()}`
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
  const allowHttp = plainHttpFor(cfg)
  const socketPath = defaultSocketPath(cfg)

  // Every child process (agent commands, MCP servers, the engine's own git and gh) finds the socket and the
  // helpers, and inherits no GitHub token.
  env.NEXGILE_GIT_CREDENTIAL_SOCKET = socketPath
  env.PATH = [cfg.gitHelpersDir, ...(env.PATH ?? '').split(delimiter).filter(p => p && p !== cfg.gitHelpersDir)].join(delimiter)
  env.GIT_TERMINAL_PROMPT = '0'
  env.GH_PROMPT_DISABLED = '1'
  for (const name of [...GITHUB_TOKEN_VARS, ...GITLAB_TOKEN_VARS, ...AZURE_DEVOPS_TOKEN_VARS, ...BITBUCKET_TOKEN_VARS]) delete env[name]

  let hooks: GitHubHostHooks | null = null
  let openAsPerson: RunnerThreadGitHostOptions['openAsPerson']
  let mayWrite: RunnerThreadGitHostOptions['mayWrite']
  let codeCheck: RunnerThreadGitHostOptions['codeCheck']
  let requests: RunnerThreadGitHost | null = null
  let trust: TrustHooks | null = null
  const decorated = (status: CloudWorkspaceStatus) => (trust ? trust.decorate(status) : status)
  let identity: GitHubAccess['commitIdentity'] | null = null
  const hostNameOf = (host: string) => host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  /** The server's own host name, as its SSH addresses have it. */
  const sshHostOf = (e: HostToken) => hostNameOf(new URL(e.webUrl).host)
  /** What the SSH addresses of a host become: the first of an entry's addresses that the names in them follow. */
  const sshOf = (e: HostToken): { sshHost: string | null; sshBase?: string; sshPort?: number } => {
    if (e.provider === 'azure_devops') return { sshHost: null }
    if (e.provider !== 'bitbucket') return { sshHost: sshHostOf(e) }
    return e.host === BITBUCKET_CLOUD_HOST ? { sshHost: e.host, sshBase: `https://${e.host}` } : { sshHost: sshHostOf(e), sshBase: `${e.webBase}/scm`, sshPort: BITBUCKET_SSH_PORT }
  }
  const gitConfig = () =>
    writeRunnerGitConfig({ homeDir: cfg.homeDir, host: cfg.github, helpersDir: cfg.gitHelpersDir, allowHttp, identity, extraHosts: hostTokens.current().map(e => ({ webBase: e.webBase, ...(e.webUrl === e.webBase ? {} : { insteadOf: e.webUrl }), ...sshOf(e) })), devGitLabCa: cfg.devGitLabCa })

  /** RUN-19: the chat chip's watcher reads the remotes of the connections to GitLab, Azure DevOps and Bitbucket. */
  const remoteHosts = (h: GitHubHostHooks) =>
    h.setExtraRemoteHosts(hostTokens.current().flatMap(e => (e.provider === 'generic' ? [] : [{ host: hostNameOf(e.host), ports: webPortsOf(e), pathPrefix: e.pathPrefix, kind: e.provider }])))
  const hostTokens: GitHostTokens = new GitHostTokens({
    api: opts.api,
    sessionToken: opts.sessionToken,
    allowHttp,
    onHostsChanged: () => {
      gitConfig()
      if (hooks) remoteHosts(hooks)
    },
  })
  const gitLab = new GitLabClient(async (apiBase, projectPath) => (await hostTokens.forApi('gitlab', apiBase, projectPath))?.token ?? null)
  const azureDevOps = new AzureDevOpsClient(async (webBase, fullName) => {
    const entry = await hostTokens.forApi('azure_devops', webBase, fullName)
    return entry && { token: entry.token, authScheme: entry.authScheme }
  }, { onRefused: () => hostTokens.invalidate() })
  const bitbucket = new BitbucketRest(async r => (await hostTokens.forApi('bitbucket', r.apiBase, r.fullName))?.token ?? null, { onRefused: () => hostTokens.invalidate() })
  /** Who a connection signs in as (GitLab's bot, Azure DevOps' app), by API base and token, so a replaced token is asked again. */
  const bots = new Map<string, Promise<{ name: string; email: string } | null>>()
  const identityFor = async (repo: RunnerRepository): Promise<{ name: string; email: string } | null> => {
    const host = new URL(repo.cloneUrl).host.toLowerCase()
    const found = await hostTokens.forRepository(host, repo.fullName, repo.cloneUrl)
    if (!found.ok) return null
    const entry = found.entry
    const hostname = sshHostOf(entry)
    const nobody = { name: 'Nexgile Cloud', email: `${entry.username}@noreply.${hostname}` }
    // the account of an access token of Bitbucket has no name that the token may read; only a person's token on their own server has one
    if (entry.provider === 'generic' || !entry.apiBase || (entry.provider === 'bitbucket' && entry.username === BITBUCKET_GIT_USERNAME)) return nobody
    const key = `${entry.apiBase}\n${entry.token}`
    let bot = bots.get(key)
    if (!bot) {
      // An Entra token is a new one every hour
      if (bots.size >= 100) bots.clear()
      bot = entry.provider === 'bitbucket' ? serverPerson(bitbucket, { product: 'data_center', apiBase: entry.apiBase, webBase: entry.webBase, fullName: repo.fullName }, entry.username).then(u => u ?? nobody, () => null) : entry.provider === 'azure_devops' ? azureDevOps.currentUser(entry.webBase).then(u => ({ name: u.name, email: u.email ?? `${u.id}@noreply.${hostname}` }), () => null) : gitLab.currentUser(entry.apiBase).then(
        // GitLab's bots have no public address; this is the one GitLab gives them (`<username>@noreply.<host>`)
        u => ({ name: u.name, email: u.email ?? `${u.username}@noreply.${hostname}` }),
        () => null,
      )
      bots.set(key, bot)
      void bot.then(v => { if (!v) bots.delete(key) })
    }
    return bot
  }

  const smaller = (use: 'read' | 'talk') => new GitHubTokenBroker({ api: opts.api, sessionToken: opts.sessionToken, host: cfg.github, use })
  const smallerBrokers = { read: smaller('read'), talk: smaller('talk') }
  let asked = hostTokens.asking()
  const broker = new GitHubTokenBroker({
    api: opts.api,
    sessionToken: opts.sessionToken,
    host: cfg.github,
    // a person's workspace has uploaded code only; an agent's has the imported databases of its project too
    hasCopy: registration.workspace.kind !== 'specs_agent' && registration.workspace.repositories.some(r => r.readOnlyCopy),
    onAsk: () => { asked = hostTokens.asking() },
    onAnswer: answer => hostTokens.accept(answer, asked),
    onAccess: access => {
      if (!identity || identity.name !== access.commitIdentity.name || identity.email !== access.commitIdentity.email) {
        identity = access.commitIdentity
        gitConfig()
      }
      hooks?.setGitHubViewerLogin(access.botLogin)
    },
  })

  let socket: CredentialSocket
  let ownSocket: CredentialSocket
  const openSocket = (path = socketPath) => startCredentialSocket({ path, broker, host: cfg.github, allowHttp, hostTokens })
  try {
    socket = await openSocket()
    ownSocket = await openSocket(ownGitSocketOf(socketPath))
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
    return bootstrapCloudWorkspace({ name: registration.workspace.name, configDir: cfg.configDir, workspaceRoot: cfg.workspaceRoot, repositories: checkouts.connected('synced') })
  }
  const checkouts: Checkouts = new Checkouts({
    workspaceRoot: cfg.workspaceRoot,
    runnerId: cfg.runnerId,
    host: cfg.github,
    broker,
    stateFile: join(cfg.configDir, 'cloud-repositories.json'),
    helpersDir: cfg.gitHelpersDir,
    allowHttp,
    devGitLabCa: cfg.devGitLabCa,
    cloneTimeoutMs: cfg.cloneTimeoutMs,
    env: () => env,
    hostTokens,
    identityFor,
    egressRefusal: url => egressRefusal(url, env),
    onChange: status => pushCloudWorkspaceStatus(decorated(status)),
    onConnected: (names, ids) => {
      for (const one of [broker, smallerBrokers.read, smallerBrokers.talk]) one.setConnected(names, ids)
    },
    onConnectedHosts: (repos, ids) => hostTokens.setConnected(repos, ids),
    // Nobody works in an agent's checkouts: they follow the default branch
    followDefault: registration.workspace.kind === 'specs_agent',
    submodulesOff: () => isFeatureDisabled(SUBMODULES_FEATURE),
    ...(opts.prepared ? { prepared: opts.prepared } : {}),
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
  checkouts.removeLeftovers()
  checkouts.setRepositories(registration.workspace.repositories, registration.workspace.repositoriesVersion)
  registerReadinessCheck('repositories', () => checkouts.ready())
  let readingIndex: ReadingIndex | null = null
  // The list alone, without waiting for the main repositories' fetches; a main one that is new is cloned behind it
  const refreshList = async () => {
    const info = await refresh()
    checkouts.setRepositories(info.repositories, info.repositoriesVersion)
    void checkouts.sync()
  }
  const reading: ReadingRepositories = new ReadingRepositories({
    workspaceRoot: cfg.workspaceRoot,
    stateFile: join(cfg.configDir, 'cloud-reading.json'),
    checkouts,
    index: () => readingIndex,
    refresh: refreshList,
    syncMain: () => void checkouts.sync(refresh),
    ...(cfg.readingCacheBytes !== null ? { limitBytes: cfg.readingCacheBytes } : {}),
  })
  let releaseCode: ReleaseCode | null = null
  const gitTransportArgs = () => runnerGitTransportArgs({ helpersDir: cfg.gitHelpersDir, allowHttp, devGitLabCa: cfg.devGitLabCa })
  const releases = new ReleaseCheckouts({
    workspaceRoot: cfg.workspaceRoot,
    stateFile: join(cfg.configDir, 'cloud-releases.json'),
    clones: () => checkouts.connected(),
    reading,
    refresh: refreshList,
    git: spawnCodeIndexGit({ gitConfigArgs: gitTransportArgs, env: () => env, lowPriority: true }),
    code: () => releaseCode,
    submodules: async worktree => { await checkouts.submodulesInWorktree(worktree) },
  })
  // RPO-11: the content of one file kept in Git LFS, when the agent asks for it
  const largeFiles = new LargeFiles({
    offered: () => !isFeatureDisabled(SUBMODULES_FEATURE),
    repositoryAt: folder => checkouts.repositoryAt(folder),
    credentials: repo => checkouts.credentialsOf(repo),
  })
  let largeFilesOffered = largeFiles.offered()
  const stopListening = onDisabledFeaturesChanged(() => {
    if (largeFilesOffered === largeFiles.offered()) return
    largeFilesOffered = largeFiles.offered()
    // The tool lists are built again; the submodules follow with the next sync
    if (largeFileHost() === largeFiles) setLargeFileHost(largeFiles)
  })
  const refresh = async (): Promise<WorkspaceInfo> => {
    const info = await broker.refreshRepositories()
    checkouts.setOpenable(info.readingRepositories ?? [])
    reading.setRepositories(info.readingRepositories ?? [], info.repositories)
    return info
  }
  checkouts.setOpenable(registration.workspace.readingRepositories ?? [])
  reading.setRepositories(registration.workspace.readingRepositories ?? [], registration.workspace.repositories)
  const firstSync = checkouts.sync()
  void firstSync

  setCloudWorkspaceService({
    status: () => decorated(checkouts.status()),
    sync: async (): Promise<CloudWorkspaceStatus> => decorated(await checkouts.sync(refresh)),
  })

  // MCH-3: a build begins with what its first sync cloned; nothing may move its clones while its steps run
  const asCloned = registration.workspace.kind === 'environment_build'
  const timer = asCloned ? undefined : startRepositoryRefresh(checkouts, refresh, cfg.timeScale)

  return {
    broker,
    hostTokens,
    gitLab,
    azureDevOps,
    checkouts,
    reading,
    setReadingIndex(next) {
      readingIndex = next
      reading.indexReady()
    },
    releases,
    setReleaseCode(next) {
      releaseCode = next
    },
    get socket() { return socket },
    async renewSocket() {
      const old = socket
      // It takes the address over at once: outside a sandbox the runner's own Git asks here too, and may be asking right now
      socket = await openSocket()
      await old.close()
    },
    setOpenAsPerson(open, may) {
      openAsPerson = open
      mayWrite = may
    },
    setCodeCheck(check) {
      codeCheck = check
    },
    pullRequestOf: async (cwd, branch) => requests?.prForBranch(cwd, branch),
    async keepCodeCheck(cwd, pr, section) {
      if (requests && hooks) await hooks.keepCodeCheck(requests, cwd, pr, section)
    },
    smallerBrokers,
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
      // The picker lists the connected GitHub repositories and (RUN-19, RPO-3.3, RPO-4) those of the other hosts, which are cloned with Git
      next.setGitHubRepoLister(async () => {
        const repos = checkouts.connected('synced').flatMap(r => (r.provider === 'generic' ? [] : [{
          repo: r.provider === 'github'
            ? { kind: 'github' as const, nameWithOwner: r.nameWithOwner, isPrivate: true }
            : { kind: 'github' as const, provider: r.provider, host: r.host, nameWithOwner: r.nameWithOwner, isPrivate: true },
          path: r.path,
          cloneUrl: r.cloneUrl,
        }]))
        return {
          repos: repos.map(r => r.repo),
          checkoutPaths: Object.fromEntries(repos.map(r => [next.listedRepoKey(r.repo), r.path])),
          cloneUrls: Object.fromEntries(repos.filter(r => r.repo.provider !== undefined).map(r => [next.listedRepoKey(r.repo), r.cloneUrl])),
        }
      })
      // RPO-11: a thread's worktree gets the connected submodules, as the checkout has them
      next.setWorktreeSubmodules((worktree, before) => checkouts.submodulesInWorktree(worktree, before))
      setLargeFileHost(largeFiles)
      const access = broker.current()
      if (access) next.setGitHubViewerLogin(access.botLogin)
      // RUN-19: threads' requests: GitHub's through `gh` as before, those of the other hosts through the runner's clients
      const github = new next.ThreadGitHub()
      const git = { run: next.runCommand, branchOnRemote: (cwd: string, branch: string) => github.branchOnRemote(cwd, branch) }
      const gitlab = new ThreadGitLab({ ...git, client: gitLab, projectOf: url => gitLabProjectOf(url, hostTokens.current()) })
      const azurePulls = new AzurePullRequests(azureDevOps)
      const bitbucketPulls = new BitbucketPullRequests({ cloud: new BitbucketCloudClient(bitbucket), data_center: new BitbucketServerClient(bitbucket) })
      requests = new RunnerThreadGitHost({
        github,
        gitlab,
        azure_devops: new ThreadPullRequests({ ...git, host: azurePulls, repositoryOf: url => azureRepositoryOf(url, hostTokens.current()) }),
        bitbucket: new ThreadPullRequests({ ...git, host: bitbucketPulls, repositoryOf: url => bitbucketRepositoryOf(url, hostTokens.current()) }),
        githubHost: () => cfg.github.host,
        entries: () => hostTokens.current(),
        run: next.runCommand,
        mayWrite: async (people, cloneUrl) => mayWrite?.(people, cloneUrl),
        openAsPerson: async (by, cloneUrl, pull) => (openAsPerson ? openAsPerson(by, cloneUrl, pull) : null),
        codeCheck: async (cwd, change) => codeCheck?.(cwd, change),
        copies: () => checkouts.connected().flatMap(r => (r.readOnlyCopy ? [r.cloneUrl] : [])),
      })
      next.setThreadGitHost(requests)
      // RUN-19 step 5: the chat chip watches a branch's merge request on GitLab (3 calls a read) or its pull request on
      // Azure DevOps (4 calls a read, 2 more every 10 minutes) or Bitbucket (4 calls a read, 2 more now and then)
      remoteHosts(next)
      const unserved = (name: string, coords: { owner: string; repo: string }) => new Error(`No ${name} connection of this workspace serves ${coords.owner}/${coords.repo}.`)
      next.setMergeRequestWatchClient({
        read: async (coords, branch) => {
          if (coords.kind === 'azure_devops') {
            const repository = azureRepositoryOfCoords(coords, hostTokens.current())
            if (!repository) throw unserved('Azure DevOps', coords)
            const pr = await azurePulls.forBranch(repository, branch)
            return pr ? azurePulls.watchedOf(pr) : null
          }
          if (coords.kind === 'bitbucket') {
            const repository = bitbucketRepositoryOfCoords(coords, hostTokens.current())
            if (!repository) throw unserved('Bitbucket', coords)
            const pr = await bitbucketPulls.forBranch(repository, branch)
            return pr ? bitbucketPulls.watchedOf(pr) : null
          }
          const project = gitLabProjectOfCoords(coords, hostTokens.current())
          if (!project) throw unserved('GitLab', coords)
          const mr = await gitLab.mergeRequestForBranch(project, branch)
          if (!mr) return null
          const [approvals, notes] = await Promise.all([gitLab.approvals(project, mr.iid), gitLab.discussions(project, mr.iid)])
          return watchedPrOf(mr, approvals, notes)
        },
      })
      engineAttached = true
      logEvent('github.workspace', { result: 'ok', step: 'engine_hooks', host: cfg.github.host })
    },
    onHeartbeat(answer) {
      if (!asCloned && answer.repositoriesVersion !== checkouts.repositoriesVersion()) void checkouts.sync(refresh)
    },
    async refreshRepositories() {
      if (checkouts.syncing()) await checkouts.sync()
      await checkouts.sync(refresh)
    },
    onSynced(listener) {
      syncListeners.push(listener)
      if (checkouts.ready() && !checkouts.syncing()) listener()
    },
    gitTransportArgs,
    async stop() {
      clearInterval(timer)
      setCloudWorkspaceService(null)
      stopListening()
      if (largeFileHost() === largeFiles) setLargeFileHost(null)
      await Promise.all([socket.close(), ownSocket.close()])
      if (cfg.system !== 'windows') rmSync(socketPath, { force: true })
    },
  }
}
