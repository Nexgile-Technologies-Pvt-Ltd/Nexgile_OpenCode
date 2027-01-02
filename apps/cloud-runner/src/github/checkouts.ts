/**
 * The workspace's checkouts (RUN-03 step 6): one clone per connected repository under `NEXGILE_WORKSPACE_ROOT`, at
 * the repository's `mountPath` from PLT-15 (`/data/workspace/<owner>/<repo>` by default).
 *
 * - Every entry of the connected list is checked before use: `fullName` is `owner/name` (neither part `.` or
 *   `..`); `mountPath`, resolved, is inside the workspace root and no existing component below the root is a
 *   symbolic link; `cloneUrl` has the scheme, host and port of `GITHUB_WEB_URL`, no user or password, and the
 *   repository's own path. An entry that fails is `failed` with `invalid_repository` and is never cloned or fetched.
 * - RUN-19: a GitLab or generic repository (`provider`) has a path of plain segments (`group/sub/project`, at least
 *   two for GitLab), and a `cloneUrl` over HTTPS (plain HTTP in development and test) whose path ends with it (after
 *   a GitLab installed under a sub-path), on any host: its connection's entry in `GitHostTokens` is asked before
 *   each clone or fetch, and the credential socket answers only for that host, sub-path and repository. After its
 *   clone, a GitLab repository gets the connection's bot as its own commit identity (`identityFor`). When the host
 *   refuses the token, the tokens are read again and Git runs once more if the platform now hands out another (an
 *   owner replaced it in PLT-06). A 403 or 503 from the proxy is reported with the network gateway's reason.
 * - A repository without `<path>/.git` is cloned with `git clone --filter=blob:none` into
 *   `<path>.partial-<runnerId>`, renamed to `<path>` on success (10 minute timeout, two clones at a time); one
 *   with a checkout is fetched (`git fetch --prune origin`). At start every leftover `*.partial-*` folder is deleted
 *   first, so a runner killed during a clone never leaves a half checkout behind, and so are Git's lock files in the
 *   checkouts, which a runner killed during a commit or a fetch left there (`left-locks.ts`).
 * - Git gets its token only from the credential helper; after each clone `.git/config` is checked for
 *   `x-access-token`, `ghs_`, `glpat-`, Bitbucket's `ATCTT` and `ATATT`, and any URL with a user name.
 * - DBR-1.2, RPO-17: an imported database or uploaded code (`readOnlyCopy`) removed from the connected list loses its checkout.
 * - A repository removed from the connected list keeps its checkout and shows as `disconnected` (the list of every
 *   repository seen is kept in `<config>/cloud-repositories.json`); nothing is deleted (OPS-07 decides retention).
 * - LST (#2305): a repository that has another name or place since the last list, in the folder that it had, keeps its checkout with
 *   everything in it: before the next fetch its remotes, and the branches that name an address, ask at the new one (`followAddress`). An
 *   address that is not the repository's earlier one stays. `renamed` names what is still kept under the earlier name.
 * - LST (#2305): Git learns the default branch at the clone alone, so after each fetch `origin/HEAD` goes to the one that the platform names:
 *   new threads and chats start from it. When the earlier one is gone from the server it got another name there, and the local branch gets it too
 *   (`followDefaultName`); `renamedBranches` names the ones that the threads have to hear of.
 * - One sync at a time: a call while one runs waits for it and gets its result.
 * - RPO-5.1: in a Specs agent's workspace (`followDefault`), where nobody changes a file, each fetch moves the checkout to
 *   the default branch's head, so the agent reads today's code. After a push the index fetches first (`followIndexed`). The repositories it opens on demand (`reading.ts`) are
 *   cloned and fetched here too (`checkoutReading`), outside the syncs; while they are open (`setReading`) they count as
 *   connected.
 *
 * - RPO-11: after each clone and fetch, and in each thread's worktree, the submodules whose repositories are connected are
 *   checked out at their pinned commits (`submodules.ts`); the others are named with the reason (`ConnectedCheckout.submodules`).
 *
 * Each clone or fetch is one `github.checkout` line (repository, action, result, code, seconds).
 */
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { CodePage } from '@nexgile/platform-client'
import type { Submodule } from '@nexgile/shared/codebase-index/git-pointers'
import type { RunnerRepository, WorkspaceInfo } from '@nexgile/platform-client/internal'
import type { CloudRepositoryErrorCode, CloudRepositoryStatus, CloudWorkspaceStatus } from '@nexgile/shared/protocol'
import { isInside } from '../config.ts'
import { putPointersBack } from '@nexgile/server-core/services/coding-repos/large-files'
import { logEvent, redact } from '../log.ts'
import type { CommitIdentity } from './commit-identity.ts'
import { repositoryOfPath, type GitHubHost } from './host.ts'
import { NOT_CONNECTED_MESSAGE } from './credential-socket.ts'
import { credentialHelperValue } from './gitconfig.ts'
import { removeLeftLocks } from './left-locks.ts'
import { gitRuleFor, isHttpAllowed, type PlainHttp } from './plain-http.ts'
import type { RepositoryAt } from './large-files.ts'
import { moduleName, MODULES_FOLDER, Submodules, type SubmoduleGitRun } from './submodules.ts'
import { GitHubAccessError, tokenForRepository, type GitHubAccess } from './token-broker.ts'
import { azureAddressOf, isAzureFullName } from '@nexgile/shared/threads/azure-devops'
import { bitbucketAddressOf, isBitbucketFullName } from '@nexgile/shared/threads/bitbucket'
import { endGroup } from '@nexgile/shared/utils/end-group'
import type { GitHostTokens } from '../gitlab/host-tokens.ts'
import { devGitLabCaArgs, type DevGitLabCa } from '../gitlab/dev-ca.ts'

export const DEFAULT_CLONE_TIMEOUT_MS = 10 * 60 * 1000
export const CLONE_CONCURRENCY = 2
/** What is kept of a short answer of Git. */
const STDOUT_MAX_CHARS = 256 * 1024
/** How many earlier names of a repository are kept until everything has followed. */
const EARLIER_NAMES_MAX = 20
/** How often a clone opened on demand asks if it has to stop. */
const STOP_CHECK_MS = 1_000
const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
/** A GitLab project path (`group/sub/project`) or a generic server's repository path (RUN-19). */
const PATH_NAME = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){0,21}$/
const PARTIAL = /\.partial-[A-Za-z0-9_-]+$/
/**
 * How deep the start-up sweep for `*.partial-*` folders looks under the workspace root (a GitLab project under its
 * host and 20 levels of subgroups). Folders with a `.git` are never entered, so the sweep stays short.
 */
const PARTIAL_SWEEP_DEPTH = 24
/** A token or a user name in a URL, in a clone's `.git/config` (only the credential helper may hold one). */
const TOKEN_IN_CONFIG = /x-access-token|ghs_|glpat-|AT[AC]TT3xFf|https?:\/\/[^\s/@]+@/

export type RepositoryProvider = NonNullable<RunnerRepository['provider']>

/** A connected repository's provider (`github` from platforms before RUN-19). */
export function providerOf(repo: RunnerRepository): RepositoryProvider {
  return repo.provider ?? 'github'
}

/** The host (with its port) of a repository's clone URL, lower-case, or '' when it is not a URL. */
export function cloneHostOf(repo: RunnerRepository): string {
  try {
    return new URL(repo.cloneUrl).host.toLowerCase()
  } catch {
    return ''
  }
}

/** How the runner keys a repository: GitHub's by `owner/name` (as RUN-03 did), the others by provider, host and path. */
export function repositoryKey(repo: RunnerRepository): string {
  const provider = providerOf(repo)
  return (provider === 'github' ? repo.fullName : `${provider}:${cloneHostOf(repo)}/${repo.fullName}`).toLowerCase()
}

export interface CheckoutsOptions {
  workspaceRoot: string
  runnerId: string
  host: GitHubHost
  /** Asked once before each clone, so a platform that is down is reported as such without running Git. */
  broker: { get(): Promise<GitHubAccess>; current(): GitHubAccess | null }
  /** Where the list of every repository seen is kept (for `disconnected`). */
  stateFile: string
  /** The Git helpers folder: the runner's own Git commands name the credential helper explicitly. */
  helpersDir: string
  allowHttp: PlainHttp
  /** RUN-19, development and test only: the fake GitLab's certificate for its address (`gitlab/dev-ca.ts`). */
  devGitLabCa?: DevGitLabCa | null
  /** RUN-19: the tokens of the GitLab, generic, Azure DevOps and Bitbucket connections, asked before each of their repositories' clones and fetches. */
  hostTokens?: Pick<GitHostTokens, 'forRepository' | 'invalidate'>
  /**
   * RUN-19: after Git failed with a 403 or 503 from the proxy, the network gateway's reason for refusing the clone
   * URL's host (`egressRefusal`), or null: the status then says the network policy refused it, with the reason.
   */
  egressRefusal?: (cloneUrl: string) => Promise<string | null>
  /** RUN-19: the commit identity of the checkout of a repository that is not GitHub's (its connection's bot), or null. */
  identityFor?: (repo: RunnerRepository) => Promise<CommitIdentity | null>
  cloneTimeoutMs?: number
  concurrency?: number
  /** The environment of the runner's Git commands (default `process.env`). */
  env?: () => NodeJS.ProcessEnv
  now?: () => number
  /** After each change of a repository's state, and after each sync. */
  onChange?: (status: CloudWorkspaceStatus) => void
  /** RPO-5.1: move each checkout to the default branch's head after its fetch (a workspace in which nobody works). */
  followDefault?: boolean
  /**
   * MCH-3: the checkouts that a build made ahead, by their path: the commit that each is at. They are moved to the newest
   * commit of the default branch once (`done`), before anybody works in them. `newDisk`: this is the first start on the
   * disk, so a file that is in the way is the build's and nobody's work. `nameOf`: the name that the repository had then.
   */
  prepared?: { commitOf(path: string): string | null; done(path: string, commit: string): void; newDisk: boolean; nameOf?(id: string, path: string): string | null }
  /** RPO-11: true while the switch `specs.submodules` is off: no submodule is fetched, and none is spoken of. */
  submodulesOff?: () => boolean
  /**
   * Told the connected GitHub repositories (valid entries only) whenever the list changes: the broker's `allows`. The
   * second argument is every connected repository's id while one is open on demand (RPO-5.1), else null.
   */
  onConnected?: (names: string[], repositoryIds: string[] | null) => void
  /** Told the connected repositories that are not GitHub's (valid entries only), by the host of their clone URL. */
  onConnectedHosts?: (repos: Array<{ host: string; fullName: string }>, repositoryIds: string[] | null) => void
  /** Runs inside each sync, after the checkouts (projects for new repositories). */
  afterSync?: (status: CloudWorkspaceStatus) => Promise<void> | void
}

interface Entry {
  repo: RunnerRepository
  status: CloudRepositoryStatus
  /** Why the entry is refused, when it is. */
  invalid: string | null
  /** RPO-5.1: opened on demand, not one of the synced list. */
  reading?: boolean
  /** Its clone was stopped (`ReadingCheckoutHooks.stopWhen`). */
  stopped?: boolean
}

/** A connected checkout, as the rest of the runner uses it. */
export interface ConnectedCheckout {
  id: string
  nameWithOwner: string
  path: string
  defaultBranch: string
  provider: RepositoryProvider
  host: string
  cloneUrl: string
  codeFolders: NonNullable<RunnerRepository['codeFolders']>
  /** RPO-6: the folders the index starts with, and those a run works on now. */
  codeAreas: string[]
  openAreas: string[]
  /** CIX-9: the EBCDIC code page of its mainframe files. */
  codePage?: CodePage
  /** Its clone failed, and nothing of it is on the disk. The next sync tries again. */
  failed?: true
  /** Its newest fetch failed: the clone may not have what was pushed since. */
  behind?: true
  /** Why its clone, or that fetch, failed. */
  failedCode?: CloudRepositoryErrorCode
  /** RPO-5.1: opened on demand: nobody works in its files, and they go again when the space is needed. */
  reading?: true
  /** RPO-11: its submodules, by folder, with what became of each. */
  submodules?: readonly Submodule[]
  /** RPO-17: a read-only copy of what the platform keeps: nothing can be pushed to it. */
  readOnlyCopy?: true
}

/** What `checkoutReading` tells while it runs, and when it has to stop. */
export interface ReadingCheckoutHooks {
  /** Git's progress in all (0 to 100), never going back. */
  onPercent?: (percent: number) => void
  /** Asked every second: true stops the clone (the disk is running full). */
  stopWhen?: () => boolean
}

export interface ReadingCheckout {
  path: string
  /** Null: the files are there. With `fetched` false they are those of an earlier opening, and `notFetched` says why. */
  error: { code: CloudRepositoryErrorCode | 'stopped'; message: string } | null
  fetched: boolean
  notFetched?: CloudRepositoryErrorCode | 'stopped'
}

interface Remembered {
  nameWithOwner: string
  path: string
  lastFetchedAt: string | null
  /** `repositoryKey` of a GitLab or generic repository (absent: GitHub's, keyed by its name). */
  key?: string
  /** DBR-1.2: the platform's id of a read-only copy, whose checkout goes when the repository leaves the list. */
  copyOf?: string
  /** The platform's id, by which a repository with another name is known again (absent: from a runner before this). */
  id?: string
  /** What it was called before, the newest last, until everything kept under those names has followed (`followed`). */
  was?: string[]
  /** Its default branches that are gone from the server, the newest last, until the threads have followed (`followedBranch`). */
  branches?: string[]
}

/** A checkout whose repository has a default branch with another name, and the earlier one no more. */
export interface RenamedDefaultBranch {
  checkout: string
  was: string
  now: string
}

/** A repository that got another name or place, and whose checkout already asks at its new address. */
export interface RenamedCheckout {
  was: string
  host: string
  repo: RunnerRepository
}

/** A read-only copy that is no longer connected. */
export interface RemovedCopy {
  key: string
  nameWithOwner: string
  path: string
}

/** Why a repository of the connected list may not be used, or null. */
export function validateRepository(repo: RunnerRepository, opts: { workspaceRoot: string; host: GitHubHost; allowHttp?: PlainHttp }): string | null {
  const provider = providerOf(repo)
  if (provider === 'github') {
    if (!FULL_NAME.test(repo.fullName)) return 'fullName is not owner/name'
    const [owner, name] = repo.fullName.split('/') as [string, string]
    if (owner === '.' || owner === '..' || name === '.' || name === '..') return 'fullName names . or ..'
  } else if (provider === 'azure_devops') {
    if (!isAzureFullName(repo.fullName)) return 'fullName is not an Azure DevOps organisation, project and repository'
  } else if (provider === 'bitbucket') {
    if (!isBitbucketFullName(repo.fullName)) return 'fullName is not a Bitbucket workspace or project and repository'
  } else {
    if (!PATH_NAME.test(repo.fullName) || (provider === 'gitlab' && !repo.fullName.includes('/'))) return provider === 'gitlab' ? 'fullName is not a GitLab project path' : 'fullName is not a repository path'
    if (repo.fullName.split('/').some(part => part === '.' || part === '..')) return 'fullName names . or ..'
  }
  if (!isAbsolute(repo.mountPath)) return 'mountPath is not absolute'
  const root = resolve(opts.workspaceRoot)
  const path = resolve(repo.mountPath)
  if (path === root || !isInside(path, root)) return 'mountPath is outside NEXGILE_WORKSPACE_ROOT'
  if (linkBelow(root, path)) return 'mountPath goes through a symbolic link'
  let url: URL
  try {
    url = new URL(repo.cloneUrl)
  } catch {
    return 'cloneUrl is not a URL'
  }
  if (url.username || url.password) return 'cloneUrl holds a user name or password'
  if (url.search || url.hash) return 'cloneUrl has a query or fragment'
  if (provider === 'github') {
    if (url.protocol !== opts.host.protocol || url.host.toLowerCase() !== opts.host.host) return 'cloneUrl is not on GITHUB_WEB_URL'
    if (repositoryOfPath(url.pathname) !== repo.fullName.toLowerCase()) return 'cloneUrl is not the repository\'s own URL'
    return null
  }
  if (!isHttpAllowed(opts.allowHttp ?? false, url)) return 'cloneUrl is not HTTPS'
  if (url.host.toLowerCase() === opts.host.host) return 'cloneUrl is on GITHUB_WEB_URL'
  if (provider === 'azure_devops') {
    // RPO-3.3: names may need percent-encoding, but not for a slash; and a segment that is `.` or `..`, also once decoded, is no name
    if (/%(?:2f|5c)/i.test(url.pathname) || /\/\.\.?(?:[/?#]|$)/.test(repo.cloneUrl)) return 'cloneUrl is not the repository\'s own URL'
    let path: string
    try {
      path = decodeURIComponent(url.pathname)
    } catch {
      return 'cloneUrl is not the repository\'s own URL'
    }
    const at = azureAddressOf(path)
    return at && at.pullRequest === null && at.fullName.toLowerCase() === repo.fullName.toLowerCase() ? null : 'cloneUrl is not the repository\'s own URL'
  }
  const urlPath = url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '')
  // The URL parser drops `.` and `..` segments, Git's credential request keeps them: the text itself must have none
  if (/%|\/\/|\/\.\.?(?:\/|$)/.test(urlPath) || /^[a-z]+:\/\/[^/]*\/(?:.*\/)?\.\.?(?:[/?#]|$)/i.test(repo.cloneUrl)) return 'cloneUrl is not the repository\'s own URL'
  if (provider === 'bitbucket') {
    // RPO-4: a server of one's own writes the project's key in small letters in its clone addresses
    const at = bitbucketAddressOf(url.host, urlPath)
    return at && at.pullRequest === null && at.fullName.toLowerCase() === repo.fullName.toLowerCase() ? null : 'cloneUrl is not the repository\'s own URL'
  }
  // GitLab's project path follows the server's sub-path; a generic server's repository is the whole path, or follows the
  // path of its connection (DBR-1.2: the platform's own `/api/v1/git`), compared exactly
  const own = provider === 'gitlab' ? urlPath.toLowerCase().endsWith(`/${repo.fullName.toLowerCase()}`) : urlPath.endsWith(`/${repo.fullName}`)
  if (!own) return 'cloneUrl is not the repository\'s own URL'
  return null
}

/** Whether a component of `path` below `root` (existing ones only) is a symbolic link. */
function linkBelow(root: string, path: string): boolean {
  let at = root
  for (const part of relative(root, path).split(sep)) {
    at = join(at, part)
    let stat
    try {
      stat = lstatSync(at)
    } catch {
      return false
    }
    if (stat.isSymbolicLink()) return true
    if (!stat.isDirectory()) return false
  }
  return false
}

function realPath(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/** Git's reason as a code, from its stderr. */
export function classifyGitError(stderr: string, timedOut: boolean): CloudRepositoryErrorCode {
  if (timedOut) return 'clone_timeout'
  if (stderr.includes(NOT_CONNECTED_MESSAGE)) return 'not_connected'
  if (/GitHub access is not available|has no GitHub access|Git access to this host is not available|Microsoft Entra ID did not answer|(?:Azure DevOps|Bitbucket) is turned off/.test(stderr)) return 'platform_unavailable'
  // PLT-06's text for a connection whose token an owner must replace (RUN-19)
  if (/Git connection to \S+ (?:is not valid|has expired)|The Git connection of a repository is gone|Azure DevOps did not take the sign-in/.test(stderr)) return 'auth_failed'
  if (/No space left on device|ENOSPC|Disk quota exceeded/i.test(stderr)) return 'disk_full'
  if (/Authentication failed|could not read (Username|Password)|terminal prompts disabled|Invalid username or token|Repository not found|Permission to \S+ denied|HTTP Basic: Access denied|You are not allowed to push code|returned error: 40[134]|HTTP 40[134]|TF40(?:0813|1019|1444)\b/i.test(stderr)) return 'auth_failed'
  return 'git_error'
}

/** Git's last stderr line, without any token. */
export function lastLine(stderr: string): string {
  const lines = stderr.split(/\r?\n|\r/).map(l => l.trim()).filter(Boolean)
  const line = lines[lines.length - 1] ?? ''
  return redact(line.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1')).slice(0, 500)
}

/**
 * The credential and transport settings of the runner's own Git commands, on the command line (a person's own
 * `~/.gitconfig` in dev mode is never relied on): only the runner's credential helper, and HTTPS only (plain HTTP where
 * `plain-http.ts` lets it). The code index's commands use them too (SAG-07).
 */
export function runnerGitTransportArgs(opts: { helpersDir: string; allowHttp: PlainHttp; devGitLabCa?: DevGitLabCa | null }): string[] {
  const helper = credentialHelperValue(opts.helpersDir)
  const plain = gitRuleFor(opts.allowHttp)
  return [
    '-c', 'credential.helper=', '-c', `credential.helper=${helper}`, '-c', 'credential.useHttpPath=true',
    '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
    ...(plain ? ['-c', `protocol.http.allow=${plain}`] : []),
    // RUN-19, development and test only: the fake GitLab's certificate for its address
    ...devGitLabCaArgs(opts.devGitLabCa),
  ]
}

interface GitRun {
  code: number | null
  stderr: string
  timedOut: boolean
  stopped?: boolean
}

/**
 * The progress of `git clone --progress` as one number that never goes back: a clone without file contents receives the
 * history first (to 20), then the files (to 90), then writes them (to 100).
 */
export function cloneProgress(): (stderr: string) => number | null {
  let passes = 0
  let last = 100
  let best = 0
  return (chunk) => {
    for (const m of chunk.matchAll(/(Receiving objects|Updating files):\s+(\d{1,3})%/g)) {
      const share = Math.min(100, Number(m[2]))
      if (m[1] === 'Updating files') {
        best = Math.max(best, 90 + share / 10)
        continue
      }
      if (share < last) passes++
      last = share
      best = Math.max(best, passes <= 1 ? share * 0.2 : 20 + share * 0.7)
    }
    return best > 0 ? Math.min(100, Math.round(best)) : null
  }
}

export class Checkouts {
  private entries: Entry[] = []
  /** RPO-5.1: the repositories open on demand now. */
  private reading: Entry[] = []
  private version: string | null = null
  private remembered = new Map<string, Remembered>()
  private running: Promise<CloudWorkspaceStatus> | null = null
  /** The sync that runs is the refresh every 10 minutes, which nobody waits for (`working`). */
  private background = false
  private initialDone = false
  /** RPO-11: the repositories the agent may open, which can be submodules too, and those that are one now. */
  private openable: RunnerRepository[] = []
  private readonly asSubmodule = new Map<string, RunnerRepository>()
  private readonly submodules: Submodules
  private readonly submodulesOf = new Map<string, Submodule[]>()
  /** The checkouts, by path, whose remotes were compared with their repository's address since this runner started or a rename came. */
  private readonly addressed = new Set<string>()
  private readonly cloneTimeoutMs: number
  private readonly concurrency: number
  private readonly now: () => number

  constructor(private readonly opts: CheckoutsOptions) {
    this.submodules = new Submodules({
      git: (args, o) => this.gitText(args, o),
      repositories: () => this.readable(),
      access: repo => this.submoduleAccess(repo),
      identity: (repo, gitDir) => this.applyIdentity({ repo }, gitDir),
      retry: async (repo, stderr) => {
        if (providerOf(repo) === 'github' || !opts.hostTokens || classifyGitError(stderr, false) !== 'auth_failed') return false
        opts.hostTokens.invalidate()
        return (await opts.hostTokens.forRepository(cloneHostOf(repo), repo.fullName, repo.cloneUrl)).ok
      },
      ...(opts.now ? { now: opts.now } : {}),
    })
    this.cloneTimeoutMs = opts.cloneTimeoutMs ?? DEFAULT_CLONE_TIMEOUT_MS
    this.concurrency = opts.concurrency ?? CLONE_CONCURRENCY
    this.now = opts.now ?? Date.now
    this.loadRemembered()
  }

  /**
   * What a killed runner left under the workspace root: every `*.partial-*` folder of a clone is deleted, and so are the
   * lock files Git left in a checkout (`left-locks.ts`).
   */
  removeLeftovers(): { partials: string[]; locks: string[] } {
    const removed: string[] = []
    const locks: string[] = []
    const walk = (dir: string, depth: number) => {
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        return
      }
      for (const name of names) {
        const path = join(dir, name)
        let stat
        try {
          stat = lstatSync(path)
        } catch {
          continue
        }
        if (!stat.isDirectory()) continue
        if (PARTIAL.test(name)) {
          rmSync(path, { recursive: true, force: true })
          removed.push(path)
          continue
        }
        if (name === '.git' || depth >= PARTIAL_SWEEP_DEPTH) continue
        if (existsSync(join(path, '.git'))) {
          // A thread's worktree has a `.git` file; its locks are in its repository's folder
          if (lstatSync(join(path, '.git')).isDirectory()) locks.push(...removeLeftLocks(join(path, '.git')))
          continue
        }
        walk(path, depth + 1)
      }
    }
    walk(resolve(this.opts.workspaceRoot), 1)
    for (const path of removed) logEvent('github.checkout', { action: 'remove_partial', result: 'ok', path })
    for (const path of locks) logEvent('github.checkout', { action: 'remove_lock', result: 'ok', path })
    return { partials: removed, locks }
  }

  /** The connected list (PLT-15's `register` or `workspace` answer). */
  setRepositories(repos: RunnerRepository[], version: string): void {
    const previous = new Map(this.entries.map(e => [repositoryKey(e.repo), e]))
    this.version = version
    for (const [from, to] of this.takeRenames(repos)) {
      const old = previous.get(from)
      previous.delete(from)
      if (old) previous.set(repositoryKey(to), { ...old, repo: to, status: { ...old.status, nameWithOwner: to.fullName } })
    }
    this.entries = repos.map(repo => {
      const invalid = validateRepository(repo, this.opts)
      const old = previous.get(repositoryKey(repo))
      const path = invalid ? repo.mountPath : resolve(repo.mountPath)
      const key = repositoryKey(repo)
      // DBR-1.2: a database deleted and imported again under its old name is another one: nothing of the old one stays
      const before = invalid ? undefined : this.remembered.get(key)
      const replaced = before?.copyOf !== undefined && before.copyOf !== repo.id
      if (replaced) this.forgetCopy({ key, nameWithOwner: before.nameWithOwner, path: before.path })
      if (old && !old.invalid && !invalid && !replaced && old.status.path === path) return { repo, status: old.status, invalid }
      if (invalid) {
        logEvent('github.checkout', { repository: repo.fullName.slice(0, 200), action: 'validate', result: 'error', code: 'invalid_repository', reason: invalid }, 'warn')
        return { repo, invalid, status: { nameWithOwner: repo.fullName, path, state: 'failed', lastFetchedAt: null, error: { code: 'invalid_repository', message: `This repository cannot be checked out: ${invalid}.` } } }
      }
      const remembered = this.remembered.get(key)
      const hasCheckout = existsSync(join(path, '.git'))
      return { repo, invalid, status: { nameWithOwner: repo.fullName, path, state: hasCheckout ? 'ready' : 'cloning', lastFetchedAt: remembered?.path === path ? remembered.lastFetchedAt : null } }
    })
    for (const e of this.entries) {
      if (e.invalid) continue
      this.remember(e, e.status.lastFetchedAt)
    }
    this.saveRemembered()
    this.announce()
    this.changed()
  }

  /**
   * The repositories of a new list that have another name or place than in the last one and the folder that they had: their entries are
   * kept under the new name. Returns each with the key that it had.
   */
  private takeRenames(repos: readonly RunnerRepository[]): Array<[string, RunnerRepository]> {
    for (const repo of repos) {
      const [key, path] = [repositoryKey(repo), resolve(repo.mountPath)]
      const built = this.remembered.has(key) ? null : this.opts.prepared?.nameOf?.(repo.id, path)
      if (built && built.toLowerCase() !== repo.fullName.toLowerCase()) this.remembered.set(`build:${repo.id}`, { nameWithOwner: built, path, lastFetchedAt: null, id: repo.id })
    }
    const found = repos.flatMap((repo): Array<[string, RunnerRepository, Remembered]> => {
      if (repo.readOnlyCopy || validateRepository(repo, this.opts) !== null) return []
      const key = repositoryKey(repo)
      const path = resolve(repo.mountPath)
      const server = key.slice(0, -repo.fullName.length)
      for (const [from, r] of this.remembered) {
        if (r.path !== path || from === key || r.copyOf !== undefined) continue
        if (r.id === undefined ? from === `${server}${r.nameWithOwner}`.toLowerCase() : r.id === repo.id) return [[from, repo, r]]
      }
      return []
    })
    for (const [from] of found) this.remembered.delete(from)
    for (const [, repo, r] of found) {
      const key = repositoryKey(repo)
      const was = [...(r.was ?? []).filter(name => name !== repo.fullName && name !== r.nameWithOwner), r.nameWithOwner].slice(-EARLIER_NAMES_MAX)
      this.addressed.delete(r.path)
      this.remembered.set(key, { ...r, nameWithOwner: repo.fullName, id: repo.id, was, ...(providerOf(repo) === 'github' ? {} : { key }) })
      logEvent('github.checkout', { repository: repo.fullName, action: 'renamed', result: 'ok', was: r.nameWithOwner })
    }
    return found.map(([from, repo]) => [from, repo])
  }

  /** What is still kept under an earlier name of a repository, until `followed` says that all of it goes by the new one. */
  renamed(): RenamedCheckout[] {
    return this.entries.filter(e => !e.invalid && (this.addressed.has(e.status.path) || !existsSync(join(e.status.path, '.git'))))
      .flatMap(e => (this.remembered.get(repositoryKey(e.repo))?.was ?? []).map(was => ({ was, host: cloneHostOf(e.repo), repo: e.repo })))
  }

  followed({ was, repo }: RenamedCheckout): void {
    const r = this.remembered.get(repositoryKey(repo))
    if (!r?.was?.includes(was)) return
    const left = r.was.filter(name => name !== was)
    if (left.length > 0) r.was = left
    else delete r.was
    this.saveRemembered()
  }

  renamedBranches(): RenamedDefaultBranch[] {
    return this.entries.filter(e => !e.invalid).flatMap(e => (this.remembered.get(repositoryKey(e.repo))?.branches ?? []).map(was => ({ checkout: e.status.path, was, now: e.repo.defaultBranch })))
  }

  followedBranch({ checkout, was }: RenamedDefaultBranch): void {
    for (const r of this.remembered.values()) {
      if (r.path !== checkout || !r.branches?.includes(was)) continue
      const left = r.branches.filter(name => name !== was)
      if (left.length > 0) r.branches = left
      else delete r.branches
      this.saveRemembered()
    }
  }

  /**
   * After a fetch: `origin/HEAD` is the branch that the platform names as the default one. When the one before is gone from the server, the
   * local branch with its name is called like the new one, with everything in it, as GitHub tells everybody to do in their own clones.
   */
  private async followDefaultName(entry: Entry, path: string): Promise<void> {
    const now = entry.repo.defaultBranch
    const [head, remote] = ['refs/remotes/origin/HEAD', (name: string) => `refs/remotes/origin/${name}`]
    const before = (await this.gitText(['-C', path, 'symbolic-ref', '--quiet', head])).stdout.trim().slice(remote('').length)
    if (before === now) return
    const has = async (ref: string) => (await this.git(['-C', path, 'show-ref', '--verify', '--quiet', ref])).code === 0
    if (!(await has(remote(now)))) return
    const isGone = before !== '' && !(await has(remote(before)))
    if (isGone && !entry.reading && !this.opts.followDefault) {
      const r = this.remembered.get(repositoryKey(entry.repo))
      if (r) {
        r.branches = [...(r.branches ?? []).filter(name => name !== before && name !== now), before].slice(-EARLIER_NAMES_MAX)
        this.saveRemembered()
      }
      if (await has(`refs/heads/${before}`) && !(await has(`refs/heads/${now}`))) {
        const moved = await this.git(['-C', path, 'branch', '--move', '--', before, now])
        if (moved.code === 0) await this.git(['-C', path, 'branch', '--quiet', `--set-upstream-to=origin/${now}`, '--', now])
      }
    }
    const run = await this.git(['-C', path, 'symbolic-ref', head, remote(now)])
    logEvent('github.checkout', { repository: entry.repo.fullName, action: 'default_branch', ...(run.code === 0 ? { result: 'ok', isGone } : { result: 'error', reason: lastLine(run.stderr) }) }, run.code === 0 ? 'info' : 'warn')
  }

  /** The remotes of a renamed repository's checkout, which its worktrees share, and the branches that name an address, ask at the new one. */
  private async followAddress(entry: Entry): Promise<void> {
    const { path } = entry.status
    const earlier = entry.reading || this.addressed.has(path) ? undefined : this.remembered.get(repositoryKey(entry.repo))?.was
    if (earlier) {
      const isEarlier = (url: string) => earlier.some(fullName => validateRepository({ ...entry.repo, fullName, cloneUrl: url }, this.opts) === null)
      const config = ['-C', path, 'config', '--local']
      const named = await this.gitText([...config, '--null', '--get-regexp', String.raw`^(remote\..*\.(url|pushurl)|branch\..*\.(remote|pushremote))$`])
      for (const line of named.stdout.split('\0')) {
        const at = line.indexOf('\n')
        const url = line.slice(at + 1)
        if (at < 0 || !isEarlier(url)) continue
        const run = await this.git([...config, '--fixed-value', '--replace-all', line.slice(0, at), entry.repo.cloneUrl, url])
        if (run.code !== 0) {
          logEvent('github.checkout', { repository: entry.repo.fullName, action: 'follow_address', result: 'error', reason: lastLine(run.stderr) }, 'warn')
          return
        }
      }
    }
    if (!entry.reading) this.addressed.add(path)
  }

  /** RPO-5.1: the repositories open on demand now; they are connected (credentials, index, trust) while they are listed. */
  setReading(repos: readonly RunnerRepository[]): void {
    this.reading = repos.map(repo => this.readingEntry(repo)).filter(e => !e.invalid)
    this.announce()
  }

  /** RPO-11: the repositories that the workspace's agent may open on demand: a submodule can be one of them. */
  setOpenable(repos: readonly RunnerRepository[]): void {
    this.openable = repos.filter(repo => validateRepository(repo, this.opts) === null)
    const still = new Set(this.openable.map(repositoryKey))
    let gone = false
    for (const key of [...this.asSubmodule.keys()]) if (!still.has(key)) gone = this.asSubmodule.delete(key) || gone
    if (gone) this.announce()
  }

  /** The repositories this workspace may read. */
  private readable(): RunnerRepository[] {
    const own = this.entries.filter(e => !e.invalid).map(e => e.repo)
    const keys = new Set(own.map(repositoryKey))
    return [...own, ...this.openable.filter(repo => !keys.has(repositoryKey(repo)))]
  }

  /** Lists a submodule's repository with the connected ones, so that its token is handed out, and asks for that token. */
  private async submoduleAccess(repo: RunnerRepository): Promise<string | null> {
    const key = repositoryKey(repo)
    if (!this.entries.some(e => !e.invalid && repositoryKey(e.repo) === key) && !this.asSubmodule.has(key)) {
      this.asSubmodule.set(key, repo)
      this.announce()
    }
    if (providerOf(repo) === 'github') return this.opts.broker.get().then(() => null, (error: unknown) => (error instanceof GitHubAccessError ? error.code : 'platform_unavailable'))
    const access = this.opts.hostTokens ? await this.opts.hostTokens.forRepository(cloneHostOf(repo), repo.fullName, repo.cloneUrl) : { ok: false as const, code: 'platform_unavailable' as const }
    return access.ok ? null : access.code
  }

  /** Checks out the submodules of an entry's checkout at `path`; where nobody works, at the commit its files are moved to. */
  private async takeSubmodules(entry: Entry, path: string): Promise<void> {
    if (this.opts.submodulesOff?.()) {
      this.submodulesOf.delete(path)
      return
    }
    const follow = this.opts.followDefault === true || entry.reading === true
    try {
      this.submodulesOf.set(path, await this.submodules.checkout({ dir: path, cloneUrl: entry.repo.cloneUrl, follow, ...(follow ? { commit: `refs/remotes/origin/${entry.repo.defaultBranch}` } : {}) }))
    } catch (error) {
      logEvent('github.submodule', { repository: entry.repo.fullName, action: 'list', result: 'error', reason: lastLine(error instanceof Error ? error.message : String(error)) }, 'warn')
    }
  }

  /**
   * RPO-11: checks out the submodules of `worktree`, a new worktree of one of the checkouts here (a thread's, a job's);
   * nothing for any other folder. `before`: the commit it was at, when it was moved on. Never throws.
   */
  async submodulesInWorktree(worktree: string, before?: string): Promise<readonly Submodule[]> {
    if (this.opts.submodulesOff?.()) return []
    try {
      const common = await this.gitText(['-C', worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir'])
      const of = common.code === 0 ? realPath(dirname(common.stdout.trim())) : null
      const entry = of === null ? undefined : [...this.entries, ...this.reading].find(e => !e.invalid && realPath(e.status.path) === of)
      return entry ? await this.submodules.checkout({ dir: worktree, cloneUrl: entry.repo.cloneUrl, ...(before ? { before } : {}) }) : []
    } catch (error) {
      logEvent('github.submodule', { action: 'worktree', result: 'error', reason: lastLine(error instanceof Error ? error.message : String(error)) }, 'warn')
      return []
    }
  }

  /** RPO-11: the repository whose files are in `folder`: a checkout's, a worktree's of one, or a submodule's; null for any other. */
  async repositoryAt(folder: string): Promise<RepositoryAt | null> {
    const run = await this.gitText(['-C', folder, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'])
    const [top, gitDir, common] = run.stdout.split('\n')
    if (run.code !== 0 || !top || !gitDir || !common) return null
    const of = realPath(common)
    const entry = [...this.entries, ...this.reading].find(e => !e.invalid && join(realPath(e.status.path), '.git') === of)
    const repo = entry?.repo ?? (basename(dirname(of)) === MODULES_FOLDER && this.inCheckout(of) ? this.readable().find(r => moduleName(r) === basename(of)) : undefined)
    return repo ? { repo, top: realPath(top), gitDir } : null
  }

  /** Whether `path` is in the Git folder of one of the checkouts here. */
  private inCheckout(path: string): boolean {
    return [...this.entries, ...this.reading].some(e => !e.invalid && path.startsWith(join(realPath(e.status.path), '.git') + sep))
  }

  /** RPO-11: what a request to the repository's own host, for the content of a large file, is signed with. */
  async credentialsOf(repo: RunnerRepository): Promise<{ username: string; password: string } | null> {
    if ((await this.submoduleAccess(repo)) !== null) return null
    if (providerOf(repo) === 'github') {
      const access = this.opts.broker.current()
      return access ? { username: 'x-access-token', password: tokenForRepository(access, repo.fullName) } : null
    }
    const access = await this.opts.hostTokens?.forRepository(cloneHostOf(repo), repo.fullName, repo.cloneUrl)
    return access?.ok ? { username: access.entry.username, password: access.entry.token } : null
  }

  private readingEntry(repo: RunnerRepository): Entry {
    const invalid = validateRepository(repo, this.opts)
    const path = invalid ? repo.mountPath : resolve(repo.mountPath)
    return { repo, invalid, reading: true, status: { nameWithOwner: repo.fullName, path, state: 'cloning', lastFetchedAt: null } }
  }

  /** Tells the tokens which repositories are connected. */
  private announce(): void {
    const listed = [...this.entries, ...this.reading].filter(e => !e.invalid).map(e => e.repo)
    const keys = new Set(listed.map(repositoryKey))
    const others = [...this.asSubmodule].filter(([key]) => !keys.has(key)).map(([, repo]) => repo)
    const valid = [...listed, ...others]
    const ids = this.reading.length > 0 || others.length > 0 ? valid.map(repo => repo.id) : null
    this.opts.onConnected?.(valid.filter(repo => providerOf(repo) === 'github').map(repo => repo.fullName), ids)
    this.opts.onConnectedHosts?.(valid.filter(repo => providerOf(repo) !== 'github').map(repo => ({ host: cloneHostOf(repo), fullName: repo.fullName })), ids)
  }

  repositoriesVersion(): string | null {
    return this.version
  }

  /**
   * The valid connected repositories, their checkout paths and default branches (and, RUN-19, provider, host and clone
   * URL; CIX-5, the platform's id and the folders a project counts or leaves out; RPO-6, those the index starts with;
   * CIX-9, the code page of its mainframe files).
   * RPO-5.1: then those open on demand (`reading`), unless `synced` asks for the list's own.
   */
  connected(which: 'all' | 'synced' = 'all'): ConnectedCheckout[] {
    return [...this.entries, ...(which === 'all' ? this.reading : [])].filter(e => !e.invalid).map(e => ({
      id: e.repo.id,
      codeFolders: e.repo.codeFolders ?? [],
      codeAreas: e.repo.codeAreas ?? [],
      openAreas: e.repo.openAreas ?? [],
      ...(e.repo.codePage ? { codePage: e.repo.codePage } : {}),
      nameWithOwner: e.repo.fullName,
      path: e.status.path,
      defaultBranch: e.repo.defaultBranch,
      provider: providerOf(e.repo),
      host: cloneHostOf(e.repo),
      cloneUrl: e.repo.cloneUrl,
      ...(e.status.state === 'failed' ? { failed: true } : {}),
      ...(e.status.state === 'ready' && e.status.error ? { behind: true } : {}),
      ...((e.status.state === 'failed' || e.status.state === 'ready') && e.status.error ? { failedCode: e.status.error.code } : {}),
      ...(e.reading ? { reading: true } : {}),
      ...(e.repo.readOnlyCopy ? { readOnlyCopy: true } : {}),
      ...(this.submodulesOf.get(e.status.path)?.length ? { submodules: this.submodulesOf.get(e.status.path)! } : {}),
    }))
  }

  /**
   * RPO-5.1: clones a repository opened on demand, or fetches it when its clone is still there, and moves its files to
   * the default branch's head. The caller lists it in `setReading` first, so that its token is handed out. A fetch that
   * fails keeps the files that are there (`fetched` false).
   */
  async checkoutReading(repo: RunnerRepository, hooks: ReadingCheckoutHooks = {}): Promise<ReadingCheckout> {
    const entry = this.readingEntry(repo)
    const had = !entry.invalid && existsSync(join(entry.status.path, '.git'))
    await this.syncOne(entry, hooks)
    const error = entry.status.error ? { ...entry.status.error, ...(entry.stopped ? { code: 'stopped' as const } : {}) } : null
    if (error && !(had && entry.status.state === 'ready')) return { path: entry.status.path, error, fetched: false }
    return { path: entry.status.path, error: null, fetched: error === null, ...(error ? { notFetched: error.code } : {}) }
  }

  status(): CloudWorkspaceStatus {
    const current = new Set(this.entries.map(e => repositoryKey(e.repo)))
    const disconnected: CloudRepositoryStatus[] = [...this.remembered.entries()]
      .filter(([key, r]) => !current.has(key) && r.copyOf === undefined)
      .map(([, r]) => ({ nameWithOwner: r.nameWithOwner, path: r.path, state: 'disconnected', lastFetchedAt: r.lastFetchedAt }))
    const access = this.opts.broker.current()
    return {
      repositories: [...this.entries.map(e => ({ ...e.status, ...(e.status.error ? { error: { ...e.status.error } } : {}) })), ...disconnected],
      tokenExpiresAt: access ? new Date(access.expiresAt).toISOString() : null,
    }
  }

  /** DBR-1.2: the read-only copies that left the connected list and whose files are still here (`forgetCopy`). */
  removedCopies(): RemovedCopy[] {
    const current = new Set(this.entries.map(e => repositoryKey(e.repo)))
    return [...this.remembered.entries()].filter(([key, r]) => r.copyOf !== undefined && !current.has(key)).map(([key, r]) => ({ key, nameWithOwner: r.nameWithOwner, path: r.path }))
  }

  /** Deletes the checkout of a read-only copy; it is remembered, and tried again, until it is gone. */
  forgetCopy(copy: RemovedCopy): boolean {
    const root = resolve(this.opts.workspaceRoot)
    const path = resolve(copy.path)
    try {
      if (path === root || !isInside(path, root) || linkBelow(root, path)) throw new Error('its folder is not one of the workspace')
      rmSync(path, { recursive: true, force: true })
    } catch (error) {
      logEvent('github.checkout', { repository: copy.nameWithOwner, action: 'remove_copy', result: 'error', reason: lastLine(error instanceof Error ? error.message : String(error)) }, 'warn')
      return false
    }
    this.remembered.delete(copy.key)
    this.saveRemembered()
    logEvent('github.checkout', { repository: copy.nameWithOwner, action: 'remove_copy', result: 'ok' })
    return true
  }

  /** Ready once the first sync has cloned or failed every connected repository. */
  ready(): boolean {
    return this.initialDone
  }

  /** A sync (clones and fetches) runs now. */
  syncing(): boolean {
    return this.running !== null
  }

  /**
   * RUN-08: the runner is busy with its repositories: a sync runs that somebody waits for (the first one of a start,
   * one a person asked for, one for a repository that was just connected). The refresh every 10 minutes is not work:
   * it runs in the background, and if it counted, a workspace's own refresh would keep starting its idle time again,
   * so that no idle stop of 10 minutes or more would ever come.
   */
  working(): boolean {
    return this.running !== null && !this.background
  }

  /**
   * Clones the repositories without a checkout and fetches the others. `refresh` first gets the connected list again
   * (PLT-15's `workspace`). One sync at a time: a call while one runs gets that sync's result. `background` is the
   * timer's refresh (`working`); a call without it that meets such a sync makes it one somebody waits for.
   */
  sync(refresh?: () => Promise<WorkspaceInfo>, opts: { background?: boolean } = {}): Promise<CloudWorkspaceStatus> {
    if (this.running) {
      if (!opts.background) this.background = false
      return this.running
    }
    this.background = opts.background === true
    const run = (async () => {
      if (refresh) {
        try {
          const info = await refresh()
          this.setRepositories(info.repositories, info.repositoriesVersion)
        } catch (error) {
          logEvent('github.workspace', { result: 'error', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        }
      }
      const queue = this.entries.filter(e => !e.invalid)
      const work = async () => {
        for (let e = queue.shift(); e; e = queue.shift()) await this.syncOne(e)
      }
      await Promise.all(Array.from({ length: Math.max(1, this.concurrency) }, work))
      this.initialDone = true
      const status = this.status()
      try {
        await this.opts.afterSync?.(status)
      } catch (error) {
        logEvent('github.workspace', { result: 'error', step: 'after_sync', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
      }
      this.changed()
      return this.status()
    })().finally(() => {
      this.running = null
      this.background = false
    })
    this.running = run
    return run
  }

  private async syncOne(entry: Entry, hooks: ReadingCheckoutHooks = {}): Promise<void> {
    if (!entry.reading && !this.entries.includes(entry)) return
    const path = entry.status.path
    const name = entry.repo.fullName
    const started = this.now()
    // Checked again right before Git writes anything: the folders may have changed since the list arrived.
    const invalid = validateRepository(entry.repo, this.opts)
    if (invalid) {
      entry.invalid = invalid
      this.setStatus(entry, { state: 'failed', error: { code: 'invalid_repository', message: `This repository cannot be checked out: ${invalid}.` } })
      return
    }
    const hasCheckout = existsSync(join(path, '.git'))
    const action = hasCheckout ? 'fetch' : 'clone'
    if (!hasCheckout) this.setStatus(entry, { state: 'cloning', error: undefined })
    if (hasCheckout) await this.followAddress(entry)
    const github = providerOf(entry.repo) === 'github'
    /** The token the connection's entry held when Git ran (RUN-19), to tell a token replaced since. */
    let usedToken: string | null = null
    if (github) {
      try {
        await this.opts.broker.get()
      } catch (error) {
        const message = error instanceof GitHubAccessError ? error.message : String(error)
        this.finish(entry, action, started, { code: 'platform_unavailable', message }, hasCheckout)
        return
      }
    } else {
      // RUN-19: the connection's token, asked before Git runs (an invalid one shows PLT-06's message)
      const access = this.opts.hostTokens ? await this.opts.hostTokens.forRepository(cloneHostOf(entry.repo), entry.repo.fullName, entry.repo.cloneUrl) : { ok: false as const, code: 'platform_unavailable' as const, message: 'This runner has no access to GitLab or other Git hosts.' }
      if (!access.ok) {
        this.finish(entry, action, started, { code: access.code, message: access.message }, hasCheckout)
        return
      }
      usedToken = access.entry.token
    }
    /**
     * RUN-19: the host refused the token: read the tokens again, and try once more when the platform now hands out
     * another (an owner replaced it in PLT-06), so a replaced token works without waiting for the next sync.
     */
    const retryWithNewToken = async (run: GitRun): Promise<boolean> => {
      if (github || usedToken === null || run.timedOut || !this.opts.hostTokens || classifyGitError(run.stderr, false) !== 'auth_failed') return false
      this.opts.hostTokens.invalidate()
      const again = await this.opts.hostTokens.forRepository(cloneHostOf(entry.repo), entry.repo.fullName, entry.repo.cloneUrl)
      if (!again.ok || again.entry.token === usedToken) return false
      usedToken = again.entry.token
      logEvent('github.checkout', { repository: entry.repo.fullName, action, result: 'retry', reason: 'token_replaced' })
      return true
    }
    /** Git's failure as the status shows it: the gateway's refusal when it was one, else Git's own reason. */
    const failure = async (run: GitRun, fallback: string): Promise<NonNullable<CloudRepositoryStatus['error']>> => {
      if (!run.timedOut && this.opts.egressRefusal && /CONNECT tunnel failed, response (?:403|503)|returned error: (?:403|503)/.test(run.stderr)) {
        const reason = await this.opts.egressRefusal(entry.repo.cloneUrl).catch(() => null)
        if (reason) return { code: 'git_error', message: `The network policy refused ${cloneHostOf(entry.repo) || 'the host'} (${reason}): it is not on this workspace's network allow-list.` }
      }
      const code = classifyGitError(run.stderr, run.timedOut)
      // the host refused the token: the next sync reads the tokens again (one replaced in PLT-06)
      if (!github && code === 'auth_failed') this.opts.hostTokens?.invalidate()
      return { code, message: run.timedOut ? `The clone took longer than ${Math.round(this.cloneTimeoutMs / 1000)} s and was stopped.` : (lastLine(run.stderr) || fallback) }
    }
    if (hasCheckout) {
      const fetchOrigin = () => this.git(['-C', path, 'fetch', '--prune', '--quiet', 'origin'])
      let run = await fetchOrigin()
      if (run.code !== 0 && await retryWithNewToken(run)) run = await fetchOrigin()
      if (run.code === 0) {
        await this.applyIdentity(entry, path)
        await this.followDefaultName(entry, path)
        await this.moveToDefault(entry, path)
        await this.followBuild(entry, path)
        await this.takeSubmodules(entry, path)
        this.finish(entry, action, started, null, true)
      } else {
        this.finish(entry, action, started, await failure(run, 'git fetch failed'), true)
      }
      return
    }
    const partial = `${path}.partial-${entry.reading ? 'reading-' : ''}${this.opts.runnerId}`
    rmSync(partial, { recursive: true, force: true })
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.finish(entry, action, started, { code: /ENOSPC/.test(message) ? 'disk_full' : 'git_error', message: lastLine(message) }, false)
      return
    }
    const clone = () => this.git(['clone', '--filter=blob:none', entry.reading ? '--progress' : '--quiet', '--', entry.repo.cloneUrl, partial], hooks)
    let run = await clone()
    if (run.code !== 0) {
      rmSync(partial, { recursive: true, force: true })
      if (await retryWithNewToken(run)) run = await clone()
    }
    if (run.code !== 0) {
      rmSync(partial, { recursive: true, force: true })
      entry.stopped = run.stopped === true
      this.finish(entry, action, started, run.stopped ? { code: 'disk_full', message: 'The clone was stopped: the disk was running full.' } : await failure(run, 'git clone failed'), false)
      return
    }
    let config = ''
    try {
      config = readFileSync(join(partial, '.git', 'config'), 'utf8')
    } catch { /* checked below */ }
    if (!config || TOKEN_IN_CONFIG.test(config)) {
      rmSync(partial, { recursive: true, force: true })
      this.finish(entry, action, started, { code: 'git_error', message: config ? 'The clone\'s .git/config held a token; the clone was deleted.' : 'The clone has no .git/config.' }, false)
      return
    }
    try {
      // An empty folder (a mount point, or one a person made) is replaced; anything else is left alone.
      if (existsSync(path)) {
        if (readdirSync(path).length > 0) throw new Error(`${path} exists and is not a Git checkout`)
        rmSync(path, { recursive: true, force: true })
      }
      renameSync(partial, path)
    } catch (error) {
      rmSync(partial, { recursive: true, force: true })
      this.finish(entry, action, started, { code: 'git_error', message: lastLine(error instanceof Error ? error.message : String(error)) }, false)
      return
    }
    await this.applyIdentity(entry, path)
    // Before the checkout counts as ready: an agent that starts now must not find an empty folder
    await this.takeSubmodules(entry, path)
    this.finish(entry, action, started, null, true)
  }

  /**
   * RUN-19: a GitLab or generic checkout commits as its connection's bot (`user.name` and `user.email` in its own
   * `.git/config`, which its worktrees share), not as GitHub's App. Best effort: without it, `~/.gitconfig`'s identity applies.
   */
  private async applyIdentity(entry: Pick<Entry, 'repo'>, path: string): Promise<void> {
    if (providerOf(entry.repo) === 'github' || !this.opts.identityFor) return
    let identity: CommitIdentity | null = null
    try {
      identity = await this.opts.identityFor(entry.repo)
    } catch {
      identity = null
    }
    if (!identity) return
    if (identity.isGuess && (await this.git(['-C', path, 'config', '--local', '--get', 'user.email'])).code === 0) return
    const set = async (key: string, value: string) => {
      const run = await this.git(['-C', path, 'config', '--local', key, value])
      if (run.code !== 0) logEvent('github.checkout', { repository: entry.repo.fullName, action: 'identity', result: 'error', reason: lastLine(run.stderr) }, 'warn')
    }
    await set('user.name', identity.name)
    await set('user.email', identity.email)
  }

  /**
   * RPO-5.1: where nobody works in the files (`followDefault`, a repository opened on demand), they follow the fetched
   * default branch. Best effort: a branch that is gone or a tree Git cannot move leaves the files as they are.
   */
  private async moveToDefault(entry: Entry, path: string): Promise<void> {
    // a repository opened on demand is moved by its index's job, which reads the same files
    if (!this.opts.followDefault || entry.reading) return
    await putPointersBack(path)
    const run = await this.git(['-C', path, 'checkout', '--detach', '--force', '--quiet', `refs/remotes/origin/${entry.repo.defaultBranch}`])
    if (run.code !== 0) logEvent('github.checkout', { repository: entry.repo.fullName, action: 'follow_default', result: 'error', code: classifyGitError(run.stderr, run.timedOut) }, 'warn')
  }

  /**
   * MCH-3: a checkout that came with the disk of a build moves to the newest commit of the default branch, as a new clone
   * would be. What a build left out of Git (`node_modules`) stays. When the first fetch failed, the next one that works
   * does it, unless somebody began to work in it meanwhile: then it stays as it is.
   */
  private async followBuild(entry: Entry, path: string): Promise<void> {
    const built = entry.reading || this.opts.followDefault ? null : this.opts.prepared?.commitOf(path) ?? null
    if (!built) return
    const { newDisk, done } = this.opts.prepared!
    const branch = entry.repo.defaultBranch
    const text = async (args: string[]) => (await this.gitText(['-C', path, ...args])).stdout.trim()
    const [head, newest] = (await text(['rev-parse', 'HEAD', `refs/remotes/origin/${branch}`])).split('\n')
    if (!newest || newest === `refs/remotes/origin/${branch}`) return
    const on = await text(['symbolic-ref', '--short', '-q', 'HEAD'])
    if (!newDisk && (head !== built || (await text(['status', '--porcelain', '--untracked-files=no'])) !== '')) {
      done(path, head ?? built)
      return
    }
    await putPointersBack(path)
    const run = await this.git(['-C', path, 'checkout', ...(newDisk ? ['--force'] : []), '--quiet', '-B', branch, '--track', `origin/${branch}`])
    if (run.code !== 0) {
      logEvent('github.checkout', { repository: entry.repo.fullName, action: 'follow_build', result: 'error', reason: lastLine(run.stderr) }, 'warn')
      return
    }
    // The default branch has another name since the build
    if (on && on !== branch) await this.git(['-C', path, 'branch', '--quiet', '-D', on])
    done(path, newest)
    logEvent('github.checkout', { repository: entry.repo.fullName, action: 'follow_build', result: 'ok', moved: newest !== built })
  }

  /**
   * A push came: the code index fetched the branch at once and has read it, while the next sync here can be 10 minutes away. The
   * files that an agent reads follow, or it finds in the index what its own files do not have.
   */
  async followIndexed(path: string): Promise<void> {
    const entry = this.entries.find(e => !e.invalid && e.status.path === path)
    if (!entry || !this.opts.followDefault) return
    await this.running?.catch(() => {})
    if (!this.entries.includes(entry)) return
    const at = await this.gitText(['-C', path, 'rev-parse', 'HEAD', `refs/remotes/origin/${entry.repo.defaultBranch}`])
    const [now, newest] = at.stdout.trim().split('\n')
    if (at.code !== 0 || !newest || now === newest) return
    await this.moveToDefault(entry, path)
    await this.takeSubmodules(entry, path)
  }

  private finish(entry: Entry, action: 'clone' | 'fetch', started: number, error: CloudRepositoryStatus['error'] | null, hasCheckout: boolean): void {
    const seconds = Math.round((this.now() - started) / 100) / 10
    logEvent('github.checkout', {
      repository: entry.repo.fullName,
      action,
      result: error ? 'error' : 'ok',
      code: error?.code ?? null,
      seconds,
    }, error ? 'warn' : 'info')
    if (error) this.setStatus(entry, { state: hasCheckout ? 'ready' : 'failed', error })
    else {
      const at = new Date(this.now()).toISOString()
      this.setStatus(entry, { state: 'ready', lastFetchedAt: at, error: undefined })
      if (entry.reading) return
      this.remember(entry, at)
      this.saveRemembered()
    }
  }

  private remember(entry: Entry, lastFetchedAt: string | null): void {
    const key = repositoryKey(entry.repo)
    const { was, branches } = this.remembered.get(key) ?? {}
    this.remembered.set(key, { nameWithOwner: entry.repo.fullName, path: entry.status.path, lastFetchedAt, ...(providerOf(entry.repo) === 'github' ? {} : { key }), ...(entry.repo.readOnlyCopy ? { copyOf: entry.repo.id } : {}), id: entry.repo.id, ...(was ? { was } : {}), ...(branches ? { branches } : {}) })
  }

  private setStatus(entry: Entry, patch: Partial<CloudRepositoryStatus>): void {
    const next: CloudRepositoryStatus = { ...entry.status, ...patch }
    if (next.error === undefined) delete next.error
    entry.status = next
    if (!entry.reading) this.changed()
  }

  private changed(): void {
    try {
      this.opts.onChange?.(this.status())
    } catch { /* a push that fails never stops a clone */ }
  }

  /** `git` with its stdout: the NUL-ended entries that `keep` picks, or its first `maxBytes`. */
  private async gitText(args: string[], opts: { keep?: (entry: string) => boolean; maxBytes?: number } = {}): Promise<SubmoduleGitRun> {
    const kept: string[] = []
    let text = ''
    const decoder = new StringDecoder('utf8')
    const run = await this.git(args, {}, chunk => {
      text += decoder.write(chunk)
      if (opts.keep) {
        const entries = text.split('\0')
        text = entries.pop()!
        for (const entry of entries) if (opts.keep(entry)) kept.push(entry)
      } else text = text.slice(0, opts.maxBytes ?? STDOUT_MAX_CHARS)
    })
    return { ...run, stdout: opts.keep ? kept.join('\0') : text }
  }

  /** Runs Git with the runner's own credential and transport settings, killed with its children on timeout. */
  private git(args: string[], hooks: ReadingCheckoutHooks = {}, onStdout?: (chunk: Buffer) => void): Promise<GitRun> {
    const config = runnerGitTransportArgs(this.opts)
    const env = { ...(this.opts.env?.() ?? process.env), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' }
    return new Promise(done => {
      let stderr = ''
      let timedOut = false
      let stopped = false
      const progress = hooks.onPercent ? cloneProgress() : null
      const child = spawn('git', [...config, ...args], { env, stdio: ['ignore', onStdout ? 'pipe' : 'ignore', 'pipe'], detached: true })
      const kill = () => endGroup(child.pid)
      const timer = setTimeout(() => {
        timedOut = true
        kill()
      }, this.cloneTimeoutMs)
      const watch = hooks.stopWhen
        ? setInterval(() => {
          if (stopped || !hooks.stopWhen!()) return
          stopped = true
          kill()
        }, STOP_CHECK_MS)
        : null
      const end = (run: GitRun) => {
        clearTimeout(timer)
        if (watch) clearInterval(watch)
        done(stopped ? { ...run, stopped } : run)
      }
      if (onStdout) child.stdout!.on('data', onStdout)
      child.stderr!.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8')
        stderr = (stderr + text).slice(-16_384)
        const percent = progress?.(text)
        if (percent !== null && percent !== undefined) hooks.onPercent!(percent)
      })
      child.on('error', error => end({ code: null, stderr: error.message, timedOut }))
      child.on('close', code => end({ code, stderr, timedOut }))
    })
  }

  private loadRemembered(): void {
    try {
      const data = JSON.parse(readFileSync(this.opts.stateFile, 'utf8')) as { repositories?: Remembered[] }
      for (const r of data.repositories ?? []) {
        if (typeof r?.nameWithOwner !== 'string' || typeof r.path !== 'string') continue
        const lastFetchedAt = typeof r.lastFetchedAt === 'string' ? r.lastFetchedAt : null
        const [was, branches] = [r.was, r.branches].map(names => (Array.isArray(names) ? names.filter(name => typeof name === 'string') : []))
        const names = { ...(typeof r.id === 'string' ? { id: r.id } : {}), ...(was!.length > 0 ? { was } : {}), ...(branches!.length > 0 ? { branches } : {}) }
        if (typeof r.key === 'string' && ((/^(?:gitlab|generic):[^\s/]+\//.test(r.key) && PATH_NAME.test(r.nameWithOwner)) || (/^azure_devops:[^\s/]+\//.test(r.key) && isAzureFullName(r.nameWithOwner)) || (/^bitbucket:[^\s/]+\//.test(r.key) && isBitbucketFullName(r.nameWithOwner)))) {
          this.remembered.set(r.key.toLowerCase(), { nameWithOwner: r.nameWithOwner, path: r.path, lastFetchedAt, key: r.key.toLowerCase(), ...(typeof r.copyOf === 'string' ? { copyOf: r.copyOf } : {}), ...names })
        } else if (r.key === undefined && FULL_NAME.test(r.nameWithOwner)) {
          this.remembered.set(r.nameWithOwner.toLowerCase(), { nameWithOwner: r.nameWithOwner, path: r.path, lastFetchedAt, ...names })
        }
      }
    } catch { /* first start */ }
  }

  private saveRemembered(): void {
    try {
      mkdirSync(dirname(this.opts.stateFile), { recursive: true, mode: 0o700 })
      saveFileSync(this.opts.stateFile, `${JSON.stringify({ repositories: [...this.remembered.values()] }, null, 2)}\n`, 0o600)
    } catch (error) {
      logEvent('github.workspace', { result: 'error', step: 'save_state', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
}

/** How often the runner reads the connected list again and fetches its checkouts. */
export const REPOSITORY_REFRESH_MS = 10 * 60 * 1000

/**
 * The refresh of the connected repositories every 10 minutes: the list again, a fetch of each checkout. It runs in the
 * background (`Checkouts.working`), so it is not work for RUN-08's idle rule: a workspace nobody uses stops although
 * its runner keeps its repositories fresh.
 */
export function startRepositoryRefresh(checkouts: Pick<Checkouts, 'sync'>, refresh: () => Promise<WorkspaceInfo>, timeScale: number): ReturnType<typeof setInterval> {
  const timer = setInterval(() => { void checkouts.sync(refresh, { background: true }) }, Math.max(1_000, REPOSITORY_REFRESH_MS * timeScale))
  timer.unref?.()
  return timer
}
