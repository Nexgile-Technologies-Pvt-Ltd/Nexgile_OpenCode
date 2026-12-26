/**
 * RPO-10 (#984): the code of releases beside the repositories' default branches (README.md "The code of a release"). A
 * chat of a Specs agent asks for a repository at a branch, a tag or a commit (`open`); the files of that commit are then in
 * `<workspace root>/.releases/<repository>@<name>`, a detached worktree of the repository's clone that nobody works in.
 *
 * - **Opening** asks the Git host where the ref is now, makes or moves the worktree and brings the index of the release
 *   in line. `open` answers at once; `status` says how far it is. A repository that the workspace opens on demand
 *   (reading.ts) is opened first. The ref goes into `refs/nexgile/releases/<name>`, never into a branch of the clone.
 * - **The index** is made from the one of the default branch: only files that differ are read (`CodeIndexRoot.startFrom`).
 *   It is written to the disk and searched there, so a release takes memory only while its index is made.
 * - **Holding.** A release is held by the chats that opened it (at most 4 each: the next one closes the one that chat used
 *   longest ago). While somebody holds it its files do not change, also when the branch moved: the next opening after
 *   everybody let go takes the newer commit.
 * - **Going.** At most 8 releases are on the disk, and nothing is checked out with less than 2 GB free: the one used
 *   longest ago that nobody holds goes first. One nobody asked about for 7 days goes with its index and its code graph, and
 *   so does every release of a repository that left the connected list or whose clone is gone.
 * - **Comparing** two that a chat has open, or one with the default branch: release-compare.ts.
 * - **Searches** over the whole workspace do not enter the folder: `.ignore` in the workspace root names it, so the code of
 *   a release never turns up in an answer about the code of today.
 *
 * What is on disk is kept in `<config>/cloud-releases.json`. Each opening is one `github.release` line (repository, result,
 * code, seconds, never the ref or a path), each removal another. Errors are codes with a fixed sentence, never Git's text.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statfsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import type { CodeIndexGit, CodeIndexRoot, HeldSearch } from '@nexgile/server-core/services/code-index'
import { isSecretsExempt, isSensitiveFile } from '@nexgile/shared/agent/sensitive-files'
import { getAgentIgnoreChecker } from '@nexgile/shared/ignore'
import {
  CODE_READING_LIMITS,
  CODE_RELEASE_ERROR_MESSAGES,
  CODE_RELEASE_LIMITS,
  CODE_RELEASES_FOLDER,
  codeReleaseName,
  isCodeReleaseRef,
  type CodeIndexRepoStatus,
  type CodeReadingRepository,
  type CodeReleaseCompareRequest,
  type CodeReleaseCompareResult,
  type CodeReleaseErrorCode,
  type CodeReleaseOpened,
  type CodeReleaseReading,
  type CodeReleaseRef,
  type CodeReleaseRequest,
  type CodeReleaseSearchRequest,
  type CodeReleaseSearchResult,
  type CodeReleaseStatus,
} from '@nexgile/shared/protocol'
import { atomicWriteJson } from '../atomic-json.ts'
import { isInside } from '../config.ts'
import { logEvent } from '../log.ts'
import { leaveOutOfSearches } from '../search-ignore.ts'
import { folderBytes, UnknownReadingRepository, type ReadingRepositories } from './reading.ts'
import { compareCommits } from './release-compare.ts'

/** Where the refs of releases are kept in a clone: `<prefix><folder name>`. */
export const RELEASE_REF_PREFIX = 'refs/nexgile/releases/'

const FETCH_TIMEOUT_MS = 90_000
const WORKTREE_TIMEOUT_MS = 5 * 60_000
const LOCAL_TIMEOUT_MS = 30_000
const COMMIT = /^[0-9a-f]{40,64}$/

/** A connected repository's clone, as a release is made from it. */
export interface ReleaseClone {
  id: string
  nameWithOwner: string
  path: string
}

/** What the class uses of the code index, once it runs; a release's name is `owner/repo@release`. */
export interface ReleaseCode {
  /** The root of a repository's own index: its rules hold for its releases too, and theirs start from it. */
  rootOf(repository: string): CodeIndexRoot | undefined
  open(repository: string): Promise<CodeIndexRepoStatus>
  /** Its index leaves the memory; the copy on the disk stays, and is searched. */
  close(repository: string): Promise<void>
  searchHeld(at: { repository: string; path?: string }, query: string, limits: { maxHits: number; excerpt: number }): Promise<HeldSearch | null>
  dropCopy(path: string): void
  /** Releases came or went: the code graphs of those that went go too. */
  changed(): void
}

export interface ReleasesOptions {
  workspaceRoot: string
  stateFile: string
  /** The repositories that are cloned here now: those the workspace checks out itself, and those that are open on demand. */
  clones: () => readonly ReleaseClone[]
  /** Opens a repository that is opened on demand, for as long as a release of it is held. */
  reading: Pick<ReadingRepositories, 'openAndWait' | 'release' | 'repositoryOf'>
  /** Reads the connected list again (a repository connected since the last heartbeat). */
  refresh: () => Promise<void>
  git: CodeIndexGit
  /** The code index, once it runs (null before): without it a release is open when its files are there. */
  code: () => ReleaseCode | null
  /** Fills in the submodules of a new worktree. */
  submodules?: (worktree: string) => Promise<void>
  /** Tests. */
  disk?: () => { free: number } | null
  sizeOf?: (path: string) => Promise<number>
  now?: () => number
  log?: typeof logEvent
}

interface Entry {
  repositoryId: string
  repository: string
  ref: CodeReleaseRef
  /** `owner/repo@release`: what the index, the code graph and the code links call it. */
  name: string
  /** The clone the worktree belongs to, and the worktree. */
  clone: string
  path: string
  phase: 'idle' | 'waiting' | 'cloning' | 'indexing' | 'ready' | 'failed'
  startedAt: number | null
  ms: number | null
  lastMs: number | null
  commit: string | null
  files: number | null
  filesTotal: number | null
  bytes: number | null
  usedAt: number
  fetchedAt: number
  error: CodeReleaseErrorCode | null
  opening: Promise<void> | null
  /** Session → when it last asked. */
  holders: Map<string, number>
  /** This process put its files there: those of an earlier one may be from a checkout that was stopped halfway. */
  sound: boolean
}

type Kept = Pick<Entry, 'repositoryId' | 'repository' | 'ref' | 'clone' | 'path' | 'commit' | 'files' | 'filesTotal' | 'bytes' | 'ms' | 'usedAt'>

const keyOf = (repositoryId: string, ref: CodeReleaseRef) => `${repositoryId} ${ref.type}:${ref.name}`

class ReleaseFailure extends Error {
  constructor(readonly code: CodeReleaseErrorCode) {
    super(code)
    this.name = 'ReleaseFailure'
  }
}

/** Why Git could not fetch: the ref is gone, the host refused, the time was up, or something else. */
function fetchFailure(run: { stderr: string; timedOut: boolean }): CodeReleaseErrorCode {
  if (run.timedOut) return 'clone_timeout'
  if (/couldn't find remote ref|not our ref|no such ref|unknown revision|invalid refspec/i.test(run.stderr)) return 'release_not_found'
  if (/authentication failed|could not read (?:username|password)|permission denied|\b40[13]\b|access denied/i.test(run.stderr)) return 'auth_failed'
  if (/could not resolve host|failed to connect|connection (?:refused|reset|timed out)|\b50\d\b/i.test(run.stderr)) return 'platform_unavailable'
  return 'git_error'
}

export class ReleaseCheckouts {
  private readonly entries = new Map<string, Entry>()
  /** Openings run one after another: each may read a whole tree from the Git host. */
  private running: Promise<unknown> = Promise.resolve()
  private readonly now: () => number
  private readonly log: typeof logEvent

  constructor(private readonly opts: ReleasesOptions) {
    this.now = opts.now ?? Date.now
    this.log = opts.log ?? logEvent
    this.load()
  }

  /** The releases on the disk as roots of an index or a code graph. */
  roots(): CodeIndexRoot[] {
    return [...this.entries.values()].flatMap(e => {
      const base = this.opts.code()?.rootOf(e.repository)
      if (!e.commit || !base || !existsSync(join(e.path, '.git'))) return []
      // The folders a run works on now are those of the default branch
      const areas = base.areas ? { first: base.areas.first, open: [] } : undefined
      return [{ repository: e.name, path: e.path, defaultBranch: base.defaultBranch, mountPath: e.clone, pinned: e.commit, startFrom: base.path, ...(base.codeRules ? { codeRules: base.codeRules } : {}), ...(areas ? { areas } : {}) }]
    })
  }

  commitOf(name: string): string {
    return [...this.entries.values()].find(e => e.name === name)?.commit ?? ''
  }

  busy(): boolean {
    return [...this.entries.values()].some(e => e.opening !== null)
  }

  /** What a session has open: the name its code links use, its folder and its commit. */
  openOf(session: string): Array<{ repository: string; path: string; commit: string | null }> {
    return [...this.entries.values()].filter(e => e.holders.has(session) && e.phase === 'ready').map(e => ({ repository: e.name, path: e.path, commit: e.commit }))
  }

  /** Opens a release for a session (see the file's comment). Rejects with `UnknownReadingRepository` for a repository that is not connected. */
  async open({ repositoryId, ref, session }: CodeReleaseRequest): Promise<CodeReleaseOpened> {
    if (!this.connected(repositoryId)) await this.opts.refresh()
    const connected = this.connected(repositoryId)
    if (!connected) throw new UnknownReadingRepository()
    const { repository } = connected
    const key = keyOf(repositoryId, ref)
    const now = this.now()
    let entry = this.entries.get(key)
    if (!entry) {
      const { clone } = connected
      entry = {
        repositoryId, repository, ref: { type: ref.type, name: ref.name }, name: codeReleaseName(repository, ref), clone, path: this.folderOf(clone, ref),
        phase: 'idle', startedAt: null, ms: null, lastMs: null, commit: null, files: null, filesTotal: null, bytes: null, usedAt: now, fetchedAt: 0, error: null, opening: null, holders: new Map(), sound: true,
      }
      this.entries.set(key, entry)
    }
    let closed: string | null = null
    if (!entry.holders.has(session)) {
      const mine = [...this.entries.values()].filter(e => e.holders.has(session)).sort((a, b) => a.holders.get(session)! - b.holders.get(session)!)
      if (mine.length >= CODE_RELEASE_LIMITS.openPerSession) {
        const oldest = mine.find(e => !e.opening) ?? mine[0]!
        closed = this.view(oldest, session).folder
        this.letGo(oldest, session)
      }
    }
    entry.holders.set(session, now)
    entry.usedAt = now
    const fresh = entry.phase === 'ready' && now - entry.fetchedAt < CODE_READING_LIMITS.freshMs
    // Held by another session and open: it is read as it is, so that nobody's files change while they read them
    const shared = entry.phase === 'ready' && entry.holders.size > 1
    if (!entry.opening && !fresh && !shared) this.start(key, entry)
    return { release: this.view(entry, session), closed }
  }

  status(session: string): CodeReleaseStatus {
    return { releases: [...this.entries.values()].filter(e => e.phase !== 'idle' || e.commit !== null).map(e => this.view(e, session)) }
  }

  /** The passages with the query's words in a release that the session has open. */
  async search({ repositoryId, ref, session, query }: CodeReleaseSearchRequest): Promise<CodeReleaseSearchResult> {
    const e = this.entries.get(keyOf(repositoryId, ref))
    const none = { hits: [], commit: e?.commit ?? null, files: null, partly: false }
    if (!e || e.phase !== 'ready' || !e.holders.has(session)) return { state: 'not_open', ...none }
    e.holders.set(session, e.usedAt = this.now())
    const got = await this.opts.code()?.searchHeld({ repository: e.name, path: e.path }, query, { maxHits: CODE_READING_LIMITS.searchHitsFew, excerpt: CODE_READING_LIMITS.searchExcerptLines })
    if (!got) return { state: 'no_index', ...none }
    return {
      state: 'searched',
      commit: e.commit,
      files: got.files,
      partly: got.truncated,
      hits: got.hits.map(h => ({ repositoryId, path: h.path, startLine: h.startLine, endLine: h.endLine, line: h.line ?? h.startLine, symbols: h.symbols.slice(0, 5), matched: h.matched ?? 0, text: h.text || null })),
    }
  }

  /** What differs between two releases that the session has open, or between one and the default branch as it is read now. */
  async compare(request: Required<CodeReleaseCompareRequest>, workspaceRootPath: string): Promise<CodeReleaseCompareResult> {
    const { repositoryId, session, area, paths } = request
    const opened = (ref: CodeReleaseRef) => {
      const e = this.entries.get(keyOf(repositoryId, ref))
      if (e?.phase !== 'ready' || !e.holders.has(session)) return null
      e.holders.set(session, e.usedAt = this.now())
      return e
    }
    const from = opened(request.from)
    const to = request.to && opened(request.to)
    const until = !from?.commit ? null : request.to ? (to?.commit ?? null) : await this.commitOfRef(from.clone, 'HEAD')
    const none = (state: 'not_open' | 'behind'): CodeReleaseCompareResult => ({ state, from: from?.commit ?? null, to: until, files: [], areas: [], total: { folder: area, files: 0, added: 0, removed: 0, changed: 0, renamed: 0 }, hidden: 0, differences: [] })
    if (!from?.commit || !until) return none('not_open')
    // a push that has not reached the clone yet: today's code would be compared the wrong way round
    if (!request.to && request.ofDefault && until !== from.commit && (await this.opts.git(['-C', from.clone, 'merge-base', '--is-ancestor', until, from.commit], { timeoutMs: LOCAL_TIMEOUT_MS })).code === 0) return none('behind')
    // What is hidden from the agent today, or was in one of the two
    const roots = [from.path, to ? to.path : from.clone, from.clone]
    const checkers = [...new Set(roots)].map(root => ({ root, checker: getAgentIgnoreChecker({ workspaceRootPath, workingDirectory: root }) }))
    const mayRead = (path: string) => !checkers.some(({ root, checker }) => checker.isIgnored(path, { cwd: root }) || isSensitiveFile(path, root, { exempt: isSecretsExempt }))
    return compareCommits({ clone: from.clone, from: from.commit, to: until, area, paths, mayRead, git: this.opts.git })
  }

  /** The session ended: it holds nothing any more. */
  release(session: string): void {
    for (const e of this.entries.values()) this.letGo(e, session)
  }

  /**
   * After each sync of the repositories: releases of one that is no longer connected go for everybody, those whose clone is
   * gone and those nobody asked about for 7 days when nobody holds them.
   */
  async sweep(): Promise<void> {
    for (const e of [...this.entries.values()]) {
      const connected = this.connected(e.repositoryId)?.clone === e.clone
      if (!connected) e.holders.clear()
      const reason = !connected ? 'disconnected' : e.holders.size > 0 || e.opening ? null : !existsSync(join(e.clone, '.git')) ? 'no_clone' : this.now() - e.usedAt >= CODE_RELEASE_LIMITS.unusedMs ? 'unused' : null
      if (reason && !e.opening) await this.remove(e, reason)
    }
  }

  // ---------------------------------------------------------------------------

  /** A repository that the workspace checks out itself or opens on demand: its name, and where its clone is or goes. */
  private connected(repositoryId: string): { repository: string; clone: string } | null {
    const clone = this.opts.clones().find(c => c.id === repositoryId)
    if (clone) return { repository: clone.nameWithOwner, clone: resolve(clone.path) }
    const listed = this.opts.reading.repositoryOf(repositoryId)
    return listed ? { repository: listed.fullName, clone: resolve(listed.mountPath) } : null
  }

  private folderOf(clone: string, ref: CodeReleaseRef): string {
    return join(resolve(this.opts.workspaceRoot), CODE_RELEASES_FOLDER, codeReleaseName(relative(resolve(this.opts.workspaceRoot), clone), ref))
  }

  /** The session that holds the repository of a release while somebody holds the release. */
  private readonly holderOf = (e: Entry) => `release:${e.name}`

  private view(e: Entry, session: string): CodeReleaseReading {
    const opening = e.opening !== null
    const state: CodeReadingRepository['state'] = opening
      ? (e.phase === 'cloning' || e.phase === 'indexing' ? e.phase : 'waiting')
      : e.phase === 'failed' ? 'failed' : e.phase === 'ready' && e.holders.size > 0 ? 'open' : e.commit !== null ? 'kept' : 'on_demand'
    return {
      repositoryId: e.repositoryId,
      repository: e.repository,
      ref: { ...e.ref },
      folder: relative(resolve(this.opts.workspaceRoot), e.path).replaceAll('\\', '/'),
      state,
      percent: null,
      ms: opening && e.startedAt !== null ? this.now() - e.startedAt : e.ms,
      lastMs: e.lastMs,
      commit: e.commit,
      files: e.files,
      ...(e.filesTotal !== null ? { filesTotal: e.filesTotal } : {}),
      bytes: e.bytes,
      mine: e.holders.has(session),
      ...(state === 'failed' && e.error ? { error: { code: e.error, message: CODE_RELEASE_ERROR_MESSAGES[e.error] } } : {}),
    }
  }

  private letGo(e: Entry, session: string): void {
    if (e.holders.delete(session) && e.holders.size === 0 && !e.opening) this.idle(e)
  }

  /** Nobody holds it: its files and its index stay on the disk. */
  private idle(e: Entry): void {
    if (e.phase === 'ready') e.phase = 'idle'
    this.opts.reading.release(this.holderOf(e))
    this.save()
  }

  private start(key: string, e: Entry): void {
    e.phase = 'waiting'
    e.error = null
    e.startedAt = this.now()
    e.lastMs = e.ms
    const run = this.running.then(() => this.make(e))
    this.running = run.catch(() => undefined)
    e.opening = run.catch((error: unknown) => {
      e.error = error instanceof ReleaseFailure ? error.code : 'git_error'
      e.phase = 'failed'
      e.ms = e.lastMs
      e.holders.clear()
      this.log('github.release', { repository: e.repository, action: 'open', result: 'error', code: e.error, ...(error instanceof ReleaseFailure ? {} : { reason: error instanceof Error ? error.name : 'error' }) }, 'warn')
    }).finally(() => {
      e.opening = null
      if (e.holders.size === 0) this.idle(e)
      // One that never had files is forgotten once somebody read why
      if (e.phase === 'failed' && e.commit === null) setTimeout(() => { if (e.phase === 'failed' && !e.opening && this.entries.get(key) === e) this.entries.delete(key) }, CODE_READING_LIMITS.freshMs).unref?.()
      this.save()
      this.opts.code()?.changed()
    })
  }

  private async make(e: Entry): Promise<void> {
    e.phase = 'cloning'
    const clone = await this.cloneOf(e)
    const commit = await this.commitAt(e, clone)
    const there = this.isCheckedOut(e)
    if (!there) await this.makeRoom(e)
    if (!there || e.commit !== commit || !e.sound) await this.checkout(e, commit, there)
    e.commit = commit
    e.sound = true
    e.fetchedAt = this.now()
    e.phase = 'indexing'
    const index = this.opts.code()
    const status = await index?.open(e.name)
    await index?.close(e.name)
    e.files = status?.commit === commit ? status.fileCount : null
    e.filesTotal = status?.truncated ? (status.fileTotal ?? null) : null
    e.bytes = await (this.opts.sizeOf ?? folderBytes)(e.path)
    // Taken off the list while it was made
    if (!this.connected(e.repositoryId)) {
      await this.remove(e, 'disconnected')
      throw new ReleaseFailure('not_connected')
    }
    e.phase = 'ready'
    e.ms = this.now() - (e.startedAt ?? this.now())
    this.log('github.release', { repository: e.repository, action: 'open', result: 'ok', kept: there, index: status ? (status.lastError?.code ?? 'ok') : 'none', seconds: Math.round(e.ms / 100) / 10, megabytes: Math.round(e.bytes / 1024 ** 2) }, status?.lastError ? 'warn' : 'info')
  }

  /** The repository's clone, opened first where the workspace opens it on demand. */
  private async cloneOf(e: Entry): Promise<string> {
    if (this.opts.reading.repositoryOf(e.repositoryId)) {
      const opened = await this.opts.reading.openAndWait(e.repositoryId, this.holderOf(e))
      if (opened.state === 'failed') throw new ReleaseFailure(opened.error?.code ?? 'git_error')
    }
    const clone = this.opts.clones().find(c => c.id === e.repositoryId)
    if (!clone) throw new ReleaseFailure('not_connected')
    if (!existsSync(join(clone.path, '.git'))) throw new ReleaseFailure('git_error')
    return resolve(clone.path)
  }

  private async commitOfRef(clone: string, ref: string): Promise<string | null> {
    const run = await this.opts.git(['-C', clone, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { timeoutMs: LOCAL_TIMEOUT_MS })
    const commit = run.stdout.trim()
    return run.code === 0 && COMMIT.test(commit) ? commit : null
  }

  /** The commit of the release now, fetched from the Git host. */
  private async commitAt(e: Entry, clone: string): Promise<string> {
    const { type, name } = e.ref
    if (type === 'commit') {
      const known = await this.commitOfRef(clone, name)
      if (known) return known
      // A commit that no branch has any more is fetched by its whole name only
      if (!COMMIT.test(name)) throw new ReleaseFailure('release_not_found')
    }
    const local = `${RELEASE_REF_PREFIX}${e.name.slice(e.name.lastIndexOf('@') + 1)}`
    const from = type === 'commit' ? name : `refs/${type === 'branch' ? 'heads' : 'tags'}/${name}`
    const fetched = await this.opts.git(['-C', clone, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', `+${from}:${local}`], { timeoutMs: FETCH_TIMEOUT_MS })
    if (fetched.code !== 0) throw new ReleaseFailure(fetchFailure(fetched))
    const commit = await this.commitOfRef(clone, local)
    if (!commit) throw new ReleaseFailure('release_not_found')
    return commit
  }

  /** Whether the release's folder is a worktree of its clone. */
  private isCheckedOut(e: Entry): boolean {
    try {
      const gitdir = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(join(e.path, '.git'), 'utf8'))?.[1]?.trim()
      return e.commit !== null && gitdir !== undefined && existsSync(resolve(e.path, gitdir))
    } catch {
      return false
    }
  }

  private async checkout(e: Entry, commit: string, there: boolean): Promise<void> {
    if (there) {
      const moved = await this.opts.git(['-C', e.path, 'checkout', '--detach', '--force', '--quiet', commit], { timeoutMs: WORKTREE_TIMEOUT_MS })
      if (moved.code !== 0) throw new ReleaseFailure(moved.timedOut ? 'clone_timeout' : 'git_error')
    } else {
      leaveOutOfSearches(this.opts.workspaceRoot, [CODE_RELEASES_FOLDER])
      rmSync(e.path, { recursive: true, force: true })
      mkdirSync(dirname(e.path), { recursive: true })
      await this.opts.git(['-C', e.clone, 'worktree', 'prune'], { timeoutMs: LOCAL_TIMEOUT_MS })
      const added = await this.opts.git(['-C', e.clone, 'worktree', 'add', '--detach', '--force', '--', e.path, commit], { timeoutMs: WORKTREE_TIMEOUT_MS })
      if (added.code !== 0 || !existsSync(join(e.path, '.git'))) {
        rmSync(e.path, { recursive: true, force: true })
        throw new ReleaseFailure(added.timedOut ? 'clone_timeout' : 'git_error')
      }
    }
    await this.opts.submodules?.(e.path).catch(() => undefined)
  }

  private free(): number {
    if (this.opts.disk) return this.opts.disk()?.free ?? Number.POSITIVE_INFINITY
    try {
      const s = statfsSync(this.opts.workspaceRoot)
      return s.bavail * s.bsize
    } catch {
      return Number.POSITIVE_INFINITY
    }
  }

  /** Room for one more release: the ones nobody holds go, the one used longest ago first. */
  private async makeRoom(e: Entry): Promise<void> {
    const onDisk = () => [...this.entries.values()].filter(x => x !== e && x.commit !== null)
    while (onDisk().length >= CODE_RELEASE_LIMITS.onDisk || this.free() < CODE_READING_LIMITS.minFreeBytes) {
      const next = onDisk().filter(x => x.holders.size === 0 && !x.opening).sort((a, b) => a.usedAt - b.usedAt)[0]
      if (!next) throw new ReleaseFailure(this.free() < CODE_READING_LIMITS.minFreeBytes ? 'low_disk' : 'cache_full')
      await this.remove(next, 'room')
    }
  }

  /** Takes a release off the disk, with its index and its ref; its code graph goes with `changed`. */
  private async remove(e: Entry, reason: string): Promise<void> {
    this.entries.delete(keyOf(e.repositoryId, e.ref))
    this.opts.code()?.dropCopy(e.path)
    const releases = join(resolve(this.opts.workspaceRoot), CODE_RELEASES_FOLDER)
    if (isInside(e.path, releases)) rmSync(e.path, { recursive: true, force: true })
    if (existsSync(join(e.clone, '.git'))) {
      await this.opts.git(['-C', e.clone, 'worktree', 'prune'], { timeoutMs: LOCAL_TIMEOUT_MS })
      await this.opts.git(['-C', e.clone, 'update-ref', '-d', `${RELEASE_REF_PREFIX}${e.name.slice(e.name.lastIndexOf('@') + 1)}`], { timeoutMs: LOCAL_TIMEOUT_MS })
    }
    this.opts.reading.release(this.holderOf(e))
    this.log('github.release', { repository: e.repository, action: 'remove', result: 'ok', reason, megabytes: Math.round((e.bytes ?? 0) / 1024 ** 2) })
    this.save()
    this.opts.code()?.changed()
  }

  private load(): void {
    const releases = join(resolve(this.opts.workspaceRoot), CODE_RELEASES_FOLDER)
    try {
      const data = JSON.parse(readFileSync(this.opts.stateFile, 'utf8')) as { releases?: Kept[] }
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
      for (const k of data.releases ?? []) {
        // Only folders below the releases' own: what is kept here is removed from the disk later
        if (typeof k?.repositoryId !== 'string' || typeof k.repository !== 'string' || !isCodeReleaseRef(k.ref) || typeof k.clone !== 'string' || typeof k.commit !== 'string' || !COMMIT.test(k.commit)) continue
        const path = this.folderOf(resolve(k.clone), k.ref)
        if (path !== k.path || !isInside(path, releases)) continue
        this.entries.set(keyOf(k.repositoryId, k.ref), {
          repositoryId: k.repositoryId, repository: k.repository, ref: k.ref, name: codeReleaseName(k.repository, k.ref), clone: resolve(k.clone), path,
          phase: 'idle', startedAt: null, ms: n(k.ms), lastMs: null, commit: k.commit, files: n(k.files), filesTotal: n(k.filesTotal), bytes: n(k.bytes), usedAt: n(k.usedAt) ?? 0, fetchedAt: 0, error: null, opening: null, holders: new Map(), sound: false,
        })
      }
    } catch { /* the first start */ }
  }

  private save(): void {
    const releases: Kept[] = [...this.entries.values()]
      .filter(e => e.commit !== null)
      .map(e => ({ repositoryId: e.repositoryId, repository: e.repository, ref: e.ref, clone: e.clone, path: e.path, commit: e.commit, files: e.files, filesTotal: e.filesTotal, bytes: e.bytes, ms: e.ms, usedAt: e.usedAt }))
    try {
      atomicWriteJson(this.opts.stateFile, { releases })
    } catch (error) {
      this.log('github.release', { action: 'save_state', result: 'error', reason: (error as NodeJS.ErrnoException).code ?? 'error' }, 'warn')
    }
  }
}
