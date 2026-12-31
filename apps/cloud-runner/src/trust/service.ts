/**
 * Repository trust on the runner (RUN-05): who may trust which folder, the record of who did and at which commit,
 * the audit events, what changed since, and the start-up reconcile. README.md, "Repository trust", says what it
 * means for an agent.
 *
 * - Only a checkout RUN-03 manages can be trusted, and a folder that came with a chat from a person's computer (CLI-5): the path must be exactly a connected repository's checkout root,
 *   below the workspace root (no `..`, no link on the way from the workspace root, its real path its own); anything
 *   else is `NOT_OFFERED_IN_CLOUD` with `REFUSED_PATH`, or for the folder above them all with `REFUSED_WORKSPACE_ROOT`
 *   (`TRUST_REFUSED_NO_REPOSITORY` where no repository is connected).
 * - Trusting needs the HEAD the caller reviewed (`TRUST_STALE_HEAD` otherwise) and a summary without `outsideLinks`
 *   (`TRUST_OUTSIDE_LINKS`). The record is written first, then the engine's list, then the `repository.trusted`
 *   event is queued; if the event cannot be queued both are taken back, so no trust goes unaudited. Trusting again
 *   at the same HEAD answers the current summary and sends no second event.
 * - Untrusting takes the folder off the engine's list first (the engine stops trusting it at once), deletes the
 *   record, queues `repository.untrusted` (`taken_back`) and pauses the projects in the folder.
 * - Calls are taken one at a time, so two calls at the same moment leave one record and one event.
 * - `reconcile()` runs at start, before anything can start a thread: a folder on the engine's list without a record,
 *   or a record without the folder, is untrusted in both (fail closed), logged as `trust.record_mismatch` and sent as
 *   `repository.untrusted` with `record_mismatch`.
 * - `refreshChanges()` runs after each sync (RUN-03's fetch): for each trusted checkout, the trust files that changed
 *   since the trusted commit on HEAD or the fetched default branch; a new list is pushed in the status and sent as
 *   `repository.trust_files_changed`. Trust stays (the open question for Aryan: whether it should be removed).
 *
 * Log events: `trust.changed` (action, repository, commitSha, `principal.sub`), `trust.files_changed` (repository,
 * file count), `trust.record_mismatch` (repository, which file had it).
 */
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { RUNNER_EVENT_TYPES, TRUST_FILES_CHANGED_MAX_FILES, runnerEventDataBytes, RUNNER_EVENT_DATA_MAX_BYTES } from '@nexgile/platform-client/internal'
import { addTrustedFolder, checkoutOfWorktree, isPathInside, listTrustedFolders, normalizeFolderPath, removeTrustedFolder } from '@nexgile/shared/config'
import { CodedError, TRUST_REFUSED_NO_REPOSITORY, type CloudRepositoryTrust, type CloudWorkspaceStatus, type TrustSummary, type TrustThroughRepository } from '@nexgile/shared/protocol'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { logEvent } from '../log.ts'
import { TrustRecord } from './record.ts'
import { headCommit, trustSummary } from './summary.ts'

export const REFUSED_PATH = 'Only a connected repository can be trusted in the cloud.'
/** The folder above the repositories, where a chat across several of them works (`workspace-root-trust.ts`). */
export const REFUSED_WORKSPACE_ROOT = 'This folder holds the workspace\'s repositories. It is trusted when each of them is: trust the repositories one by one.'
export const OUTSIDE_LINKS_MESSAGE = 'This repository links files from outside it. Remove the links before trusting it.'
export const STALE_HEAD_MESSAGE = 'The repository changed since its summary was read. Review the trust summary again, then trust it.'
export const NOT_CHECKED_OUT = 'This repository is not checked out yet. Sync the repositories, then try again.'

export interface TrustCheckout {
  nameWithOwner: string
  /** The checkout root, as RUN-03 reports it. */
  path: string
  defaultBranch?: string
  /** CLI-5: it came with a chat from a person's computer, and is no connected repository. It may have no Git. */
  isMoved?: true
}

export interface TrustPrincipal {
  sub: string
}

export interface TrustServiceDeps {
  configDir: string
  /** RUN-03's workspace root: every checkout is below it, and no folder below it on the way may be a link. */
  workspaceRoot: string
  /** The runner's home folder (the context file scan never enters its `Library`). */
  homeDir?: string
  /** The connected repositories' checkouts now. */
  checkouts(): TrustCheckout[]
  /** Queues events in the outbox (throws when it cannot) and asks for a flush. */
  emit(events: RunnerEventEntry[]): void
  /** Pushes `cloud-workspace:status-changed`. */
  statusChanged(): void
  /** Threads in the projects of a folder: started after trust, paused after untrust. */
  threads?: {
    schedule(folder: string): Promise<unknown>
    pause(folder: string): Promise<unknown>
  }
  now?: () => Date
}

interface Resolved extends TrustCheckout {
  /** The real path: the key of the record and of the engine's list. */
  real: string
}

const PATH_MAX_IN_EVENT = 200

function refusePath(): never {
  throw new CodedError('NOT_OFFERED_IN_CLOUD', REFUSED_PATH)
}

/** The path as given, absolute, without `..` or a trailing separator; else a refusal. */
function cleanPath(path: unknown): string {
  if (typeof path !== 'string' || !path || path.length > 4_096 || path.includes('\0') || !isAbsolute(path)) refusePath()
  if (path.split(/[\\/]+/).some(part => part === '..' || part === '.')) refusePath()
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed || refusePath()
}

export class TrustService {
  readonly record: TrustRecord
  private queue: Promise<unknown> = Promise.resolve()
  /** changedSinceTrust of each trusted checkout (by real path), from the last refresh. */
  private changed = new Map<string, string[]>()
  private readonly now: () => Date

  constructor(private readonly deps: TrustServiceDeps) {
    this.record = new TrustRecord(deps.configDir)
    this.now = deps.now ?? (() => new Date())
  }

  /** One call at a time (trust, untrust, reconcile, refresh). */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private isOnList(real: string): boolean {
    return listTrustedFolders().some(f => normalizeFolderPath(f.path) === real)
  }

  /** Why `path` cannot be trusted, in the words `trust` would refuse it with; null when the owner may trust it. */
  refusal(path: unknown): string | null {
    try {
      this.resolveCheckout(path)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : REFUSED_PATH
    }
  }

  /**
   * The connected repository that holds the folder `path`, which is trusted with it; null for any other folder. A
   * worktree of one (a thread's, or the one a chat from a computer brought) stands outside it and is trusted with it
   * too (`worktree-trust.ts`).
   */
  repositoryAround(path: unknown): TrustThroughRepository | null {
    try {
      const clean = cleanPath(path)
      const worktrees = normalizeFolderPath(join(this.deps.configDir, 'worktrees'))
      const [worktree] = relative(worktrees, normalizeFolderPath(clean)).split(/[\\/]/)
      if (worktree && worktree !== '..' && isPathInside(worktrees, normalizeFolderPath(clean))) {
        const from = checkoutOfWorktree(join(worktrees, worktree))
        const checkout = from && this.deps.checkouts().find(c => normalizeFolderPath(c.path) === from)
        if (!checkout) return null
        const { nameWithOwner, path: root } = this.resolveCheckout(checkout.path)
        return { nameWithOwner, path: root }
      }
      const holds = (folder: string, inner: string) => {
        const below = relative(folder, inner)
        return !!below && !below.startsWith('..') && !isAbsolute(below)
      }
      const checkout = this.deps.checkouts().find(c => holds(c.path, clean))
      if (!checkout) return null
      // The folder's real place counts: a link in the repository may lead out of it
      const { nameWithOwner, path: root, real } = this.resolveCheckout(checkout.path)
      return holds(real, realpathSync(clean)) ? { nameWithOwner, path: root } : null
    } catch {
      return null
    }
  }

  /** The connected checkout `path` names exactly, on disk, not a link; else a refusal. */
  resolveCheckout(path: unknown): Resolved {
    const clean = cleanPath(path)
    if (clean === this.deps.workspaceRoot.replace(/[\\/]+$/, '')) {
      throw new CodedError('NOT_OFFERED_IN_CLOUD', this.deps.checkouts().length > 0 ? REFUSED_WORKSPACE_ROOT : TRUST_REFUSED_NO_REPOSITORY)
    }
    const checkout = this.deps.checkouts().find(c => c.path.replace(/[\\/]+$/, '') === clean)
    if (!checkout) refusePath()
    let stat
    try {
      stat = lstatSync(clean)
    } catch {
      throw new Error(NOT_CHECKED_OUT)
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) refusePath()
    const root = this.deps.workspaceRoot.replace(/[\\/]+$/, '')
    const below = relative(root, clean)
    if (!below || below.startsWith('..') || isAbsolute(below)) refusePath()
    let real: string
    try {
      real = realpathSync(clean)
      // Its real path is its own: only the folders above the workspace root may be links (macOS /tmp), none below it
      if (real !== join(realpathSync(root), below)) refusePath()
    } catch (error) {
      if (error instanceof CodedError) throw error
      refusePath()
    }
    if (!checkout.isMoved && !existsSync(join(clean, '.git'))) throw new Error(NOT_CHECKED_OUT)
    return { ...checkout, path: clean, real }
  }

  /** For untrusting: a connected checkout, or a folder that the record or the engine's list holds exactly. */
  private resolveForUntrust(path: unknown): Resolved {
    const clean = cleanPath(path)
    const checkout = this.deps.checkouts().find(c => c.path.replace(/[\\/]+$/, '') === clean)
    const real = normalizeFolderPath(clean)
    if (checkout) return { ...checkout, path: clean, real }
    const records = this.record.all()
    const known = Object.keys(records).find(p => p === real || p === clean) ?? listTrustedFolders().map(f => f.path).find(p => p === clean || normalizeFolderPath(p) === real)
    if (!known) refusePath()
    return { nameWithOwner: this.nameOf(real), path: clean, real }
  }

  private nameOf(real: string): string {
    const checkout = this.deps.checkouts().find(c => normalizeFolderPath(c.path) === real)
    return checkout?.nameWithOwner ?? real.slice(-PATH_MAX_IN_EVENT)
  }

  private trustOf(real: string): CloudRepositoryTrust | null {
    return this.isOnList(real) ? this.record.get(real) : null
  }

  private async summaryOf(c: Resolved): Promise<TrustSummary> {
    return trustSummary(c.path, { nameWithOwner: c.nameWithOwner, trusted: this.trustOf(c.real), ...(c.defaultBranch ? { defaultBranch: c.defaultBranch } : {}), ...(this.deps.homeDir ? { homeDir: this.deps.homeDir } : {}) })
  }

  private event(type: keyof typeof RUNNER_EVENT_TYPES, data: Record<string, unknown>, userId?: string): RunnerEventEntry {
    return { id: randomUUID(), type, at: this.now().toISOString(), ...(userId ? { userId: userId.slice(0, 200) } : {}), data }
  }

  private repoData(c: { nameWithOwner: string; path: string }): Record<string, unknown> {
    return { repository: c.nameWithOwner.slice(0, 200), ...(c.path.length <= PATH_MAX_IN_EVENT ? { path: c.path } : {}) }
  }

  /** `cloud-workspace:get-trust-summary`. */
  async summary(path: unknown): Promise<TrustSummary> {
    return this.summaryOf(this.resolveCheckout(path))
  }

  /**
   * `cloud-workspace:trust-repository` (with the `headSha` the caller reviewed), and `trust:add` (with the HEAD
   * now: the Settings screen shows no summary, so it trusts what is checked out).
   */
  trust(principal: TrustPrincipal, path: unknown, headSha: unknown, options: { currentHead?: boolean } = {}): Promise<TrustSummary> {
    return this.serial(async () => {
      const c = this.resolveCheckout(path)
      const head = await headCommit(c.path)
      if (!options.currentHead && headSha !== head) throw new CodedError('TRUST_STALE_HEAD', STALE_HEAD_MESSAGE)
      const summary = await this.summaryOf(c)
      if (summary.outsideLinks.length > 0) throw new CodedError('TRUST_OUTSIDE_LINKS', OUTSIDE_LINKS_MESSAGE)
      const previous = this.record.get(c.real)
      const onList = this.isOnList(c.real)
      if (previous && onList && previous.commitSha === head) return summary // a retried call: nothing changes
      const trust: CloudRepositoryTrust = { by: principal.sub, at: this.now().toISOString(), commitSha: head }
      this.record.set(c.real, trust)
      if (!onList) addTrustedFolder(c.real)
      try {
        this.deps.emit([this.event('repository.trusted', { ...this.repoData(c), ...(head ? { commitSha: head } : {}) }, principal.sub)])
      } catch (error) {
        // No trust without its audit event: put both files back as they were
        if (!onList) removeTrustedFolder(c.real)
        if (previous) this.record.set(c.real, previous)
        else this.record.delete(c.real)
        logEvent('trust.changed', { action: 'trusted', result: 'error', repository: c.nameWithOwner, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
        throw new Error('The trust change could not be written to the audit outbox, so the repository was not trusted. Try again.')
      }
      this.changed.set(c.real, [])
      logEvent('trust.changed', { action: 'trusted', repository: c.nameWithOwner, commitSha: head || null, sub: principal.sub })
      this.deps.statusChanged()
      await this.deps.threads?.schedule(c.real).catch(error => logEvent('trust.threads', { action: 'schedule', result: 'error', repository: c.nameWithOwner, reason: String(error).slice(0, 200) }, 'warn'))
      return { ...summary, trusted: trust, changedSinceTrust: [] }
    })
  }

  /** `cloud-workspace:untrust-repository` and `trust:remove`. */
  untrust(principal: TrustPrincipal, path: unknown): Promise<TrustSummary> {
    return this.serial(async () => {
      const c = this.resolveForUntrust(path)
      const wasTrusted = this.isOnList(c.real) || this.record.get(c.real) !== null
      removeTrustedFolder(c.real)
      if (c.path !== c.real) removeTrustedFolder(c.path)
      this.record.delete(c.real)
      this.changed.delete(c.real)
      if (wasTrusted) {
        try {
          this.deps.emit([this.event('repository.untrusted', { ...this.repoData(c), reason: 'taken_back' }, principal.sub)])
        } catch (error) {
          // Untrusting is never undone; the missing event is an error line for the on-call channel
          logEvent('trust.changed', { action: 'untrusted', result: 'event_not_queued', repository: c.nameWithOwner, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
        }
        logEvent('trust.changed', { action: 'untrusted', repository: c.nameWithOwner, commitSha: null, sub: principal.sub })
        this.deps.statusChanged()
        await this.deps.threads?.pause(c.real).catch(error => logEvent('trust.threads', { action: 'pause', result: 'error', repository: c.nameWithOwner, reason: String(error).slice(0, 200) }, 'warn'))
      }
      return this.untrustedSummary(c)
    })
  }

  private async untrustedSummary(c: Resolved): Promise<TrustSummary> {
    try {
      if (existsSync(join(c.path, '.git')) && !lstatSync(c.path).isSymbolicLink()) return await this.summaryOf(c)
    } catch { /* gone meanwhile */ }
    return {
      path: c.path,
      nameWithOwner: c.nameWithOwner,
      headSha: '',
      trusted: null,
      wouldLoad: { hooks: [], agents: [], steering: [], skills: [], contextFiles: [], other: [] },
      changedSinceTrust: [],
      outsideLinks: [],
      truncated: false,
    }
  }

  /**
   * At start: a folder on the engine's list without a record, or a record without the folder, is untrusted in
   * both (fail closed). Then the changes since trust of the checkouts that stay trusted.
   */
  reconcile(): Promise<{ untrusted: string[] }> {
    return this.serial(async () => {
      const records = this.record.all()
      const unreadable = this.record.unreadable
      if (unreadable) logEvent('trust.record_mismatch', { file: 'cloud-trust.json', reason: 'unreadable', effect: 'every trusted checkout is untrusted' }, 'error')
      const listed = listTrustedFolders()
      const onList = new Set(listed.map(f => normalizeFolderPath(f.path)))
      const mismatched: Array<{ real: string; had: 'trusted-folders.json' | 'cloud-trust.json' }> = []
      for (const folder of listed) {
        const real = normalizeFolderPath(folder.path)
        if (records[real] || records[folder.path]) continue
        removeTrustedFolder(folder.path)
        mismatched.push({ real, had: 'trusted-folders.json' })
      }
      for (const path of Object.keys(records)) {
        if (onList.has(path)) continue
        this.record.delete(path)
        mismatched.push({ real: path, had: 'cloud-trust.json' })
      }
      if (unreadable) this.record.reset()
      const events: RunnerEventEntry[] = []
      for (const m of mismatched) {
        const repository = this.nameOf(m.real)
        logEvent('trust.record_mismatch', { repository, path: m.real, had: m.had, effect: 'untrusted in both files' }, 'error')
        events.push(this.event('repository.untrusted', { ...this.repoData({ nameWithOwner: repository, path: m.real }), reason: 'record_mismatch' }))
      }
      if (events.length > 0) {
        try {
          this.deps.emit(events)
        } catch (error) {
          logEvent('trust.changed', { action: 'untrusted', result: 'event_not_queued', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
        }
      }
      await this.refreshInside()
      return { untrusted: mismatched.map(m => m.real) }
    })
  }

  /** After each sync: what changed since trust, for each trusted checkout. */
  refreshChanges(): Promise<void> {
    return this.serial(() => this.refreshInside())
  }

  private async refreshInside(): Promise<void> {
    let pushed = false
    for (const checkout of this.deps.checkouts()) {
      let c: Resolved
      try {
        c = this.resolveCheckout(checkout.path)
      } catch {
        continue
      }
      const trust = this.trustOf(c.real)
      if (!trust) {
        this.changed.delete(c.real)
        continue
      }
      const files = (await this.summaryOf(c)).changedSinceTrust
      const before = this.changed.get(c.real)
      this.changed.set(c.real, files)
      const notified = this.record.notified(c.real)
      if (files.length > 0 && JSON.stringify(files) !== JSON.stringify(notified)) {
        this.record.setNotified(c.real, files)
        logEvent('trust.files_changed', { repository: c.nameWithOwner, files: files.length }, 'warn')
        try {
          this.deps.emit([this.event('repository.trust_files_changed', this.filesChangedData(c, trust, files))])
        } catch (error) {
          logEvent('trust.files_changed', { repository: c.nameWithOwner, result: 'event_not_queued', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
        }
        pushed = true
      } else if (files.length === 0 && notified.length > 0) {
        this.record.setNotified(c.real, [])
        pushed = true
      }
      if (JSON.stringify(before ?? []) !== JSON.stringify(files)) pushed = true
    }
    if (pushed) this.deps.statusChanged()
  }

  /** The event's data, its file list cut so `data` stays within PLT-15's 8 KiB. */
  private filesChangedData(c: Resolved, trust: CloudRepositoryTrust, files: string[]): Record<string, unknown> {
    const base = { ...this.repoData(c), ...(trust.commitSha ? { commitSha: trust.commitSha } : {}), fileCount: files.length }
    const listed = files.filter(f => f.length <= 512).slice(0, TRUST_FILES_CHANGED_MAX_FILES)
    while (listed.length > 0 && runnerEventDataBytes({ ...base, files: listed, truncated: true }) > RUNNER_EVENT_DATA_MAX_BYTES) listed.pop()
    return { ...base, files: listed, truncated: listed.length < files.length }
  }

  /** The status with each checkout's trust and changes since (`cloud-workspace:get-status` and its push). */
  decorate(status: CloudWorkspaceStatus): CloudWorkspaceStatus {
    const records = this.record.all()
    const listed = new Set(listTrustedFolders().map(f => normalizeFolderPath(f.path)))
    return {
      ...status,
      repositories: status.repositories.map(repo => {
        const real = normalizeFolderPath(repo.path)
        const trust = listed.has(real) ? records[real] ?? null : null
        return { ...repo, trusted: trust ? { ...trust } : null, changedSinceTrust: trust ? [...(this.changed.get(real) ?? [])] : [] }
      }),
    }
  }
}
