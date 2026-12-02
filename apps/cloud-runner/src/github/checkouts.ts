/**
 * The workspace's checkouts (RUN-03 step 6): one clone per connected repository under `NEXGILE_WORKSPACE_ROOT`, at
 * the repository's `mountPath` from PLT-15 (`/data/workspace/<owner>/<repo>` by default).
 *
 * - Every entry of the connected list is checked before use: `fullName` is `owner/name` (neither part `.` or
 *   `..`); `mountPath`, resolved, is inside the workspace root and no existing component below the root is a
 *   symbolic link; `cloneUrl` has the scheme, host and port of `GITHUB_WEB_URL`, no user or password, and the
 *   repository's own path. An entry that fails is `failed` with `invalid_repository` and is never cloned or fetched.
 * - A repository without `<path>/.git` is cloned with `git clone --filter=blob:none` into
 *   `<path>.partial-<runnerId>`, renamed to `<path>` on success (10 minute timeout, two clones at a time); one
 *   with a checkout is fetched (`git fetch --prune origin`). At start every leftover `*.partial-*` folder is deleted
 *   first, so a runner killed during a clone never leaves a half checkout behind.
 * - Git gets its token only from the credential helper; after each clone `.git/config` is checked for
 *   `x-access-token` and `ghs_`.
 * - A repository removed from the connected list keeps its checkout and shows as `disconnected` (the list of every
 *   repository seen is kept in `<config>/cloud-repositories.json`); nothing is deleted (OPS-07 decides retention).
 * - One sync at a time: a call while one runs waits for it and gets its result.
 *
 * Each clone or fetch is one `github.checkout` line (repository, action, result, code, seconds).
 */
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { RunnerRepository, WorkspaceInfo } from '@nexgile/platform-client/internal'
import type { CloudRepositoryErrorCode, CloudRepositoryStatus, CloudWorkspaceStatus } from '@nexgile/shared/protocol'
import { isInside } from '../config.ts'
import { logEvent, redact } from '../log.ts'
import { repositoryOfPath, type GitHubHost } from './host.ts'
import { NOT_CONNECTED_MESSAGE } from './credential-socket.ts'
import { GitHubAccessError, type GitHubAccess } from './token-broker.ts'

export const DEFAULT_CLONE_TIMEOUT_MS = 10 * 60 * 1000
export const CLONE_CONCURRENCY = 2
const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const PARTIAL = /\.partial-[A-Za-z0-9_-]+$/
/** How deep the start-up sweep for `*.partial-*` folders looks under the workspace root. */
const PARTIAL_SWEEP_DEPTH = 4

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
  /** `protocol.http.allow` for the plain-HTTP fake GitHub (development and test). */
  allowHttp: boolean
  cloneTimeoutMs?: number
  concurrency?: number
  /** The environment of the runner's Git commands (default `process.env`). */
  env?: () => NodeJS.ProcessEnv
  now?: () => number
  /** After each change of a repository's state, and after each sync. */
  onChange?: (status: CloudWorkspaceStatus) => void
  /** Told the connected list (valid entries only) whenever it changes: the broker's `allows`. */
  onConnected?: (names: string[]) => void
  /** Runs inside each sync, after the checkouts (projects for new repositories). */
  afterSync?: (status: CloudWorkspaceStatus) => Promise<void> | void
}

interface Entry {
  repo: RunnerRepository
  status: CloudRepositoryStatus
  /** Why the entry is refused, when it is. */
  invalid: string | null
}

interface Remembered {
  nameWithOwner: string
  path: string
  lastFetchedAt: string | null
}

/** Why a repository of the connected list may not be used, or null. */
export function validateRepository(repo: RunnerRepository, opts: { workspaceRoot: string; host: GitHubHost }): string | null {
  if (!FULL_NAME.test(repo.fullName)) return 'fullName is not owner/name'
  const [owner, name] = repo.fullName.split('/') as [string, string]
  if (owner === '.' || owner === '..' || name === '.' || name === '..') return 'fullName names . or ..'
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
  if (url.protocol !== opts.host.protocol || url.host.toLowerCase() !== opts.host.host) return 'cloneUrl is not on GITHUB_WEB_URL'
  if (url.username || url.password) return 'cloneUrl holds a user name or password'
  if (url.search || url.hash) return 'cloneUrl has a query or fragment'
  if (repositoryOfPath(url.pathname) !== repo.fullName.toLowerCase()) return 'cloneUrl is not the repository\'s own URL'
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

/** Git's reason as a code, from its stderr. */
export function classifyGitError(stderr: string, timedOut: boolean): CloudRepositoryErrorCode {
  if (timedOut) return 'clone_timeout'
  if (stderr.includes(NOT_CONNECTED_MESSAGE)) return 'not_connected'
  if (/GitHub access is not available|has no GitHub access/.test(stderr)) return 'platform_unavailable'
  if (/No space left on device|ENOSPC|Disk quota exceeded/i.test(stderr)) return 'disk_full'
  if (/Authentication failed|could not read (Username|Password)|terminal prompts disabled|Invalid username or token|Repository not found|Permission to \S+ denied|returned error: 40[134]|HTTP 40[134]/i.test(stderr)) return 'auth_failed'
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
 * `~/.gitconfig` in dev mode is never relied on): only the runner's credential helper, HTTPS only (and plain HTTP for
 * the fake GitHub in development and test). The code index's commands use them too (SAG-07).
 */
export function runnerGitTransportArgs(opts: { helpersDir: string; allowHttp: boolean }): string[] {
  const helper = join(opts.helpersDir, 'git-credential-nexgile')
  return [
    '-c', 'credential.helper=', '-c', `credential.helper=${helper}`, '-c', 'credential.useHttpPath=true',
    '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
    ...(opts.allowHttp ? ['-c', 'protocol.http.allow=always'] : []),
  ]
}

interface GitRun {
  code: number | null
  stderr: string
  timedOut: boolean
}

export class Checkouts {
  private entries: Entry[] = []
  private version: string | null = null
  private remembered = new Map<string, Remembered>()
  private running: Promise<CloudWorkspaceStatus> | null = null
  private initialDone = false
  private readonly cloneTimeoutMs: number
  private readonly concurrency: number
  private readonly now: () => number

  constructor(private readonly opts: CheckoutsOptions) {
    this.cloneTimeoutMs = opts.cloneTimeoutMs ?? DEFAULT_CLONE_TIMEOUT_MS
    this.concurrency = opts.concurrency ?? CLONE_CONCURRENCY
    this.now = opts.now ?? Date.now
    this.loadRemembered()
  }

  /** Deletes every leftover `*.partial-*` folder under the workspace root (a runner killed during a clone). */
  removePartials(): string[] {
    const removed: string[] = []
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
        if (name === '.git' || depth >= PARTIAL_SWEEP_DEPTH || existsSync(join(path, '.git'))) continue
        walk(path, depth + 1)
      }
    }
    walk(resolve(this.opts.workspaceRoot), 1)
    for (const path of removed) logEvent('github.checkout', { action: 'remove_partial', result: 'ok', path })
    return removed
  }

  /** The connected list (PLT-15's `register` or `workspace` answer). */
  setRepositories(repos: RunnerRepository[], version: string): void {
    const previous = new Map(this.entries.map(e => [e.repo.fullName.toLowerCase(), e]))
    this.version = version
    this.entries = repos.map(repo => {
      const invalid = validateRepository(repo, this.opts)
      const old = previous.get(repo.fullName.toLowerCase())
      const path = invalid ? repo.mountPath : resolve(repo.mountPath)
      if (old && !old.invalid && !invalid && old.status.path === path) return { repo, status: old.status, invalid }
      if (invalid) {
        logEvent('github.checkout', { repository: repo.fullName.slice(0, 200), action: 'validate', result: 'error', code: 'invalid_repository', reason: invalid }, 'warn')
        return { repo, invalid, status: { nameWithOwner: repo.fullName, path, state: 'failed', lastFetchedAt: null, error: { code: 'invalid_repository', message: `This repository cannot be checked out: ${invalid}.` } } }
      }
      const remembered = this.remembered.get(repo.fullName.toLowerCase())
      const hasCheckout = existsSync(join(path, '.git'))
      return { repo, invalid, status: { nameWithOwner: repo.fullName, path, state: hasCheckout ? 'ready' : 'cloning', lastFetchedAt: remembered?.path === path ? remembered.lastFetchedAt : null } }
    })
    for (const e of this.entries) {
      if (e.invalid) continue
      this.remembered.set(e.repo.fullName.toLowerCase(), { nameWithOwner: e.repo.fullName, path: e.status.path, lastFetchedAt: e.status.lastFetchedAt })
    }
    this.saveRemembered()
    this.opts.onConnected?.(this.entries.filter(e => !e.invalid).map(e => e.repo.fullName))
    this.changed()
  }

  repositoriesVersion(): string | null {
    return this.version
  }

  /** The valid connected repositories, their checkout paths and default branches. */
  connected(): Array<{ nameWithOwner: string; path: string; defaultBranch: string }> {
    return this.entries.filter(e => !e.invalid).map(e => ({ nameWithOwner: e.repo.fullName, path: e.status.path, defaultBranch: e.repo.defaultBranch }))
  }

  status(): CloudWorkspaceStatus {
    const current = new Set(this.entries.map(e => e.repo.fullName.toLowerCase()))
    const disconnected: CloudRepositoryStatus[] = [...this.remembered.entries()]
      .filter(([key]) => !current.has(key))
      .map(([, r]) => ({ nameWithOwner: r.nameWithOwner, path: r.path, state: 'disconnected', lastFetchedAt: r.lastFetchedAt }))
    const access = this.opts.broker.current()
    return {
      repositories: [...this.entries.map(e => ({ ...e.status, ...(e.status.error ? { error: { ...e.status.error } } : {}) })), ...disconnected],
      tokenExpiresAt: access ? new Date(access.expiresAt).toISOString() : null,
    }
  }

  /** Ready once the first sync has cloned or failed every connected repository. */
  ready(): boolean {
    return this.initialDone
  }

  /** A sync (clones and fetches) runs now (RUN-08: the runner is busy while it does). */
  syncing(): boolean {
    return this.running !== null
  }

  /**
   * Clones the repositories without a checkout and fetches the others. `refresh` first gets the connected list again
   * (PLT-15's `workspace`). One sync at a time: a call while one runs gets that sync's result.
   */
  sync(refresh?: () => Promise<WorkspaceInfo>): Promise<CloudWorkspaceStatus> {
    if (this.running) return this.running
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
    })().finally(() => { this.running = null })
    this.running = run
    return run
  }

  private async syncOne(entry: Entry): Promise<void> {
    if (!this.entries.includes(entry)) return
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
    try {
      await this.opts.broker.get()
    } catch (error) {
      const message = error instanceof GitHubAccessError ? error.message : String(error)
      this.finish(entry, action, started, { code: 'platform_unavailable', message }, hasCheckout)
      return
    }
    if (hasCheckout) {
      const run = await this.git(['-C', path, 'fetch', '--prune', '--quiet', 'origin'])
      if (run.code === 0) this.finish(entry, action, started, null, true)
      else this.finish(entry, action, started, { code: classifyGitError(run.stderr, run.timedOut), message: lastLine(run.stderr) || 'git fetch failed' }, true)
      return
    }
    const partial = `${path}.partial-${this.opts.runnerId}`
    rmSync(partial, { recursive: true, force: true })
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.finish(entry, action, started, { code: /ENOSPC/.test(message) ? 'disk_full' : 'git_error', message: lastLine(message) }, false)
      return
    }
    const run = await this.git(['clone', '--filter=blob:none', '--quiet', '--', entry.repo.cloneUrl, partial])
    if (run.code !== 0) {
      rmSync(partial, { recursive: true, force: true })
      this.finish(entry, action, started, { code: classifyGitError(run.stderr, run.timedOut), message: run.timedOut ? `The clone took longer than ${Math.round(this.cloneTimeoutMs / 1000)} s and was stopped.` : (lastLine(run.stderr) || 'git clone failed') }, false)
      return
    }
    let config = ''
    try {
      config = readFileSync(join(partial, '.git', 'config'), 'utf8')
    } catch { /* checked below */ }
    if (!config || /x-access-token|ghs_/.test(config)) {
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
    this.finish(entry, action, started, null, true)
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
      const key = entry.repo.fullName.toLowerCase()
      this.remembered.set(key, { nameWithOwner: entry.repo.fullName, path: entry.status.path, lastFetchedAt: at })
      this.saveRemembered()
    }
  }

  private setStatus(entry: Entry, patch: Partial<CloudRepositoryStatus>): void {
    const next: CloudRepositoryStatus = { ...entry.status, ...patch }
    if (next.error === undefined) delete next.error
    entry.status = next
    this.changed()
  }

  private changed(): void {
    try {
      this.opts.onChange?.(this.status())
    } catch { /* a push that fails never stops a clone */ }
  }

  /** Runs Git with the runner's own credential and transport settings, killed with its children on timeout. */
  private git(args: string[]): Promise<GitRun> {
    const config = runnerGitTransportArgs(this.opts)
    const env = { ...(this.opts.env?.() ?? process.env), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' }
    return new Promise(done => {
      let stderr = ''
      let timedOut = false
      const child = spawn('git', [...config, ...args], { env, stdio: ['ignore', 'ignore', 'pipe'], detached: true })
      const timer = setTimeout(() => {
        timedOut = true
        try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }, this.cloneTimeoutMs)
      child.stderr!.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-16_384)
      })
      child.on('error', error => {
        clearTimeout(timer)
        done({ code: null, stderr: error.message, timedOut })
      })
      child.on('close', code => {
        clearTimeout(timer)
        done({ code, stderr, timedOut })
      })
    })
  }

  private loadRemembered(): void {
    try {
      const data = JSON.parse(readFileSync(this.opts.stateFile, 'utf8')) as { repositories?: Remembered[] }
      for (const r of data.repositories ?? []) {
        if (typeof r?.nameWithOwner === 'string' && typeof r.path === 'string' && FULL_NAME.test(r.nameWithOwner)) {
          this.remembered.set(r.nameWithOwner.toLowerCase(), { nameWithOwner: r.nameWithOwner, path: r.path, lastFetchedAt: typeof r.lastFetchedAt === 'string' ? r.lastFetchedAt : null })
        }
      }
    } catch { /* first start */ }
  }

  private saveRemembered(): void {
    try {
      mkdirSync(dirname(this.opts.stateFile), { recursive: true, mode: 0o700 })
      writeFileSync(this.opts.stateFile, `${JSON.stringify({ repositories: [...this.remembered.values()] }, null, 2)}\n`, { mode: 0o600 })
    } catch (error) {
      logEvent('github.workspace', { result: 'error', step: 'save_state', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
}
