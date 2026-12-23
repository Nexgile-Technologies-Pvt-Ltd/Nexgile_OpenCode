/**
 * The repositories an agent opens on demand (RPO-5.1, README.md "Repositories opened on demand"). A Specs agent's
 * workspace checks out at most five repositories, its main ones; the project's others come with the connected list as
 * `readingRepositories`. They are neither cloned nor indexed until a chat or a job asks for one (`open`):
 *
 * - **Opening** clones it (`git clone --filter=blob:none`, at its `mountPath`, where every chat of the workspace reads
 *   it) or fetches the clone that is still there, then brings its index to the default branch's head. `open` answers at
 *   once; `status` says how far it is. A second chat that asks shares the clone, also while it runs.
 * - **Holding.** A repository is held by the chats and jobs that opened it (at most five each: the next one closes the
 *   one that session used longest ago). A chat lets go when its session ends, a job when it ends. Without a holder the
 *   index leaves the memory and the clone stays on disk, `kept`: opening it again takes a fetch.
 * - **Room.** The clones take at most `limitBytes`; past it the kept ones go, the one used longest ago first. One that is
 *   held never goes. Nothing is opened with less than 2 GB of free disk once the kept ones are gone, and a clone that
 *   takes the disk below half of that is stopped.
 * - **The list.** A repository that leaves it (disconnected, or made a main one) is closed for everybody; its clone goes,
 *   unless the workspace now checks it out itself.
 *
 * What is on disk, its size and how long it took are kept in `<config>/cloud-reading.json`. Each opening is one
 * `github.reading` line (repository, result, code, seconds, megabytes), each removal another. Errors are codes with a
 * fixed sentence, never Git's text.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, statfsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import {
  CODE_READING_ERROR_MESSAGES,
  CODE_READING_LIMITS,
  type CodeIndexRepoStatus,
  type CodeReadingErrorCode,
  type CodeReadingOpened,
  type CodeReadingRepository,
  type CodeReadingStatus,
} from '@nexgile/shared/protocol'
import { atomicWriteJson } from '../atomic-json.ts'
import { codeIndexPath } from '../code-index.ts'
import { isInside } from '../config.ts'
import { logEvent } from '../log.ts'
import type { Checkouts, ReadingCheckout } from './checkouts.ts'

/** The repository asked for is not one of the workspace's. */
export class UnknownReadingRepository extends Error {
  constructor() {
    super('unknown_repository: The repository is not one this workspace can open.')
    this.name = 'UnknownReadingRepository'
  }
}

/** What the class uses of the runner's code index (`RepoCodeIndexes`). */
export interface ReadingIndex {
  open(repository: string): Promise<CodeIndexRepoStatus>
  close(repository: string): Promise<void>
}

export interface ReadingOptions {
  workspaceRoot: string
  stateFile: string
  checkouts: Pick<Checkouts, 'checkoutReading' | 'setReading'>
  /** The index, once it runs (null before, and without one: a repository is then open when its files are there). */
  index: () => ReadingIndex | null
  /** Reads the connected list again (a repository connected since the last heartbeat). */
  refresh: () => Promise<void>
  /** The most the clones may take (default: 30% of the volume, at most 10 GB). */
  limitBytes?: number
  /** Tests. */
  disk?: () => { free: number; size: number } | null
  sizeOf?: (path: string) => Promise<number>
  now?: () => number
  log?: typeof logEvent
}

interface Entry {
  repo: RunnerRepository
  path: string
  /** What is going on with it, apart from who holds it. */
  phase: 'idle' | 'waiting' | 'cloning' | 'indexing' | 'ready' | 'failed'
  percent: number | null
  /** When the opening that runs was asked for. */
  startedAt: number | null
  ms: number | null
  lastMs: number | null
  commit: string | null
  files: number | null
  /** Only when the index has no room for all of them. */
  filesTotal: number | null
  bytes: number | null
  usedAt: number
  fetchedAt: number
  error: CodeReadingErrorCode | null
  opening: Promise<void> | null
  removing: Promise<void> | null
  /** Session → when it last asked. */
  holders: Map<string, number>
  /** It left the list, and the workspace now checks it out itself: its files stay. */
  synced: boolean
}

type Kept = Pick<Entry, 'ms' | 'commit' | 'files' | 'filesTotal' | 'bytes' | 'usedAt'> & { id: string; path: string }

/** The clones' limit on a volume of `size` bytes. */
export function readingLimitBytes(size: number | null): number {
  return size === null ? CODE_READING_LIMITS.minFreeBytes : Math.min(CODE_READING_LIMITS.cacheMaxBytes, Math.floor(size * CODE_READING_LIMITS.cacheShare))
}

/** The bytes a folder takes on disk (`du`), 0 when it cannot be read. */
export function folderBytes(path: string): Promise<number> {
  return new Promise(done => {
    let out = ''
    const child = spawn('du', ['-sk', '--', path], { stdio: ['ignore', 'pipe', 'ignore'] })
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8') })
    child.on('error', () => done(0))
    child.on('close', () => done((Number.parseInt(out, 10) || 0) * 1024))
  })
}

export class ReadingRepositories {
  private entries = new Map<string, Entry>()
  /** Clones on disk of an earlier run, until the list names them. */
  private kept = new Map<string, Kept>()
  private running = 0
  private queue: Array<() => void> = []
  private readonly now: () => number
  private readonly log: typeof logEvent

  constructor(private readonly opts: ReadingOptions) {
    this.now = opts.now ?? Date.now
    this.log = opts.log ?? logEvent
    this.load()
  }

  /** The connected list's reading repositories; `synced` are those the workspace checks out itself. */
  setRepositories(repos: readonly RunnerRepository[], synced: readonly RunnerRepository[] = []): void {
    const own = new Set(synced.map(r => resolve(r.mountPath)))
    const next = new Map<string, Entry>()
    for (const repo of repos) {
      const path = resolve(repo.mountPath)
      // What is opened here is removed again: never a folder outside the checkouts, or one the workspace works in
      const root = resolve(this.opts.workspaceRoot)
      if (path === root || !isInside(path, root) || own.has(path)) {
        this.log('github.reading', { repository: repo.fullName.slice(0, 200), action: 'validate', result: 'error', code: 'invalid_repository' }, 'warn')
        continue
      }
      const old = this.entries.get(repo.id)
      if (old && old.path === path) {
        old.repo = repo
        next.set(repo.id, old)
        continue
      }
      const kept = this.kept.get(repo.id)
      const there = existsSync(join(path, '.git'))
      const known = there && kept?.path === path ? kept : null
      next.set(repo.id, {
        repo,
        path,
        phase: 'idle',
        percent: null,
        startedAt: null,
        ms: kept?.ms ?? null,
        lastMs: null,
        commit: known?.commit ?? null,
        files: kept?.files ?? null,
        filesTotal: kept?.filesTotal ?? null,
        bytes: known?.bytes ?? null,
        usedAt: kept?.usedAt ?? 0,
        fetchedAt: 0,
        error: null,
        opening: null,
        removing: null,
        holders: new Map(),
        synced: false,
      })
    }
    const gone = [...this.entries.values()].filter(e => next.get(e.repo.id) !== e)
    // Clones of an earlier run whose repository left the list while the runner was stopped
    const left = [...this.kept.values()].filter(k => !next.has(k.id) && !this.entries.has(k.id))
    this.entries = next
    this.kept.clear()
    this.announce()
    for (const e of gone) {
      e.holders.clear()
      e.synced = own.has(e.path)
      // One that is being opened is stopped, and cleaned up, by its opening
      const cleared = e.opening ?? this.leave(e)
      // Another one in its folder (a database deleted and imported again under its name): cloned once this one is gone
      const successor = [...next.values()].find(n => n.path === e.path)
      if (successor && !e.synced) {
        const wait = cleared.catch(() => undefined).then(() => {
          successor.bytes = null
          if (successor.removing === wait) successor.removing = null
        })
        successor.removing = wait
      }
    }
    for (const k of left) if (!own.has(resolve(k.path))) rmSync(k.path, { recursive: true, force: true })
    // A clone the workspace made as a main one, or whose size was never read
    for (const e of next.values()) if (e.bytes === null && existsSync(join(e.path, '.git'))) void this.measure(e).then(() => this.makeRoom(0))
    this.save()
  }

  /** Whether a folder is the one of a repository of the list, open or not. */
  owns(path: string): boolean {
    return [...this.entries.values()].some(e => e.path === resolve(path))
  }

  /** The repositories somebody holds, and those being opened: connected while they are. */
  held(): RunnerRepository[] {
    return [...this.entries.values()].filter(e => e.holders.size > 0 || e.opening !== null).map(e => e.repo)
  }

  /** A clone or an index is being made (the runner is busy). */
  busy(): boolean {
    return [...this.entries.values()].some(e => e.opening !== null)
  }

  /** What a session has open, with its folder and commit. */
  openOf(session: string): Array<{ repository: string; path: string; commit: string | null }> {
    return [...this.entries.values()].filter(e => e.holders.has(session) && e.phase === 'ready').map(e => ({ repository: e.repo.fullName, path: e.path, commit: e.commit }))
  }

  /** Opens a repository for a session (see the file's comment). */
  async open(repositoryId: string, session: string): Promise<CodeReadingOpened> {
    let entry = this.entries.get(repositoryId)
    if (!entry) {
      await this.opts.refresh()
      entry = this.entries.get(repositoryId)
    }
    if (!entry) throw new UnknownReadingRepository()
    const now = this.now()
    let closed: string | null = null
    if (!entry.holders.has(session)) {
      const mine = [...this.entries.values()].filter(e => e.holders.has(session)).sort((a, b) => a.holders.get(session)! - b.holders.get(session)!)
      if (mine.length >= CODE_READING_LIMITS.openPerSession) {
        const oldest = mine.find(e => !e.opening) ?? mine[0]!
        closed = oldest.repo.fullName
        this.letGo(oldest, session)
      }
      if (entry.holders.size === 0 && this.held().length >= CODE_READING_LIMITS.openPerWorkspace) {
        entry.phase = 'failed'
        entry.error = 'cache_full'
        this.announce()
        return { repository: this.view(entry, session), closed }
      }
    }
    entry.holders.set(session, now)
    entry.usedAt = now
    this.announce()
    const fresh = entry.phase === 'ready' && now - entry.fetchedAt < CODE_READING_LIMITS.freshMs
    // Held by another session and open: it is read as it is, so that nobody's files change while they read them
    const shared = entry.phase === 'ready' && entry.holders.size > 1
    if (!entry.opening && !fresh && !shared) this.start(entry)
    return { repository: this.view(entry, session), closed }
  }

  /** Opens a repository and waits until it is open or failed (a job's checkout). */
  async openAndWait(repositoryId: string, session: string): Promise<CodeReadingRepository> {
    await this.open(repositoryId, session)
    const entry = this.entries.get(repositoryId)
    await entry?.opening
    if (!entry) throw new UnknownReadingRepository()
    return this.view(entry, session)
  }

  /** The repository whose clone is, or would be, at `path`. */
  idAt(path: string): string | null {
    const wanted = resolve(path)
    return [...this.entries.values()].find(e => e.path === wanted)?.repo.id ?? null
  }

  /** The session ended: it holds nothing any more. */
  release(session: string): void {
    for (const e of this.entries.values()) this.letGo(e, session)
    this.announce()
  }

  status(session: string | null = null): CodeReadingStatus {
    return {
      repositories: [...this.entries.values()].map(e => this.view(e, session)),
      bytes: this.bytes(),
      limitBytes: this.limit(),
      freeBytes: this.disk()?.free ?? null,
    }
  }

  // ---------------------------------------------------------------------------

  private view(e: Entry, session: string | null): CodeReadingRepository {
    const opening = e.opening !== null
    const state = opening
      ? (e.phase === 'cloning' || e.phase === 'indexing' ? e.phase : 'waiting')
      : e.phase === 'failed'
        ? 'failed'
        : e.holders.size > 0 && e.phase === 'ready'
          ? 'open'
          : e.bytes !== null || e.commit !== null ? 'kept' : 'on_demand'
    return {
      repositoryId: e.repo.id,
      repository: e.repo.fullName,
      state,
      percent: state === 'cloning' ? e.percent : null,
      ms: opening && e.startedAt !== null ? this.now() - e.startedAt : e.ms,
      lastMs: e.lastMs,
      commit: e.commit,
      files: e.files,
      ...(e.filesTotal !== null ? { filesTotal: e.filesTotal } : {}),
      bytes: e.bytes,
      mine: session !== null && e.holders.has(session),
      ...(state === 'failed' && e.error ? { error: { code: e.error, message: CODE_READING_ERROR_MESSAGES[e.error] } } : {}),
    }
  }

  private letGo(e: Entry, session: string): void {
    if (!e.holders.delete(session) || e.holders.size > 0 || e.opening) return
    this.idle(e)
  }

  /** Nobody holds it: its index leaves the memory, its clone stays. */
  private idle(e: Entry): void {
    if (e.phase === 'ready') e.phase = 'idle'
    void this.opts.index()?.close(e.repo.fullName)
  }

  private announce(): void {
    this.opts.checkouts.setReading(this.held())
  }

  private start(e: Entry): void {
    e.phase = 'waiting'
    e.percent = null
    e.error = null
    e.startedAt = this.now()
    e.lastMs = e.ms
    e.opening = this.slot(() => this.make(e)).catch(error => {
      this.log('github.reading', { repository: e.repo.fullName, action: 'open', result: 'error', reason: error instanceof Error ? error.name : 'error' }, 'error')
      this.fail(e, 'git_error')
    }).finally(() => {
      e.opening = null
      // Every session let go while it was opened
      if (e.holders.size === 0) this.idle(e)
      this.announce()
      this.save()
    })
  }

  /** Runs `work` once fewer than two others run. */
  private async slot(work: () => Promise<void>): Promise<void> {
    if (this.running >= CODE_READING_LIMITS.opening) await new Promise<void>(go => this.queue.push(go))
    this.running++
    try {
      await work()
    } finally {
      this.running--
      this.queue.shift()?.()
    }
  }

  private async make(e: Entry): Promise<void> {
    await e.removing
    if (!this.listed(e)) return this.leave(e)
    const had = existsSync(join(e.path, '.git'))
    await this.makeRoom(had ? 0 : 1, e)
    const free = this.disk()?.free ?? null
    if (!had && free !== null && free < CODE_READING_LIMITS.minFreeBytes) return this.fail(e, 'low_disk')
    if (!had && this.bytes() >= this.limit()) return this.fail(e, 'cache_full')
    e.phase = 'cloning'
    const got = await this.opts.checkouts.checkoutReading(e.repo, {
      onPercent: percent => { e.percent = percent },
      stopWhen: () => !this.listed(e) || (this.disk()?.free ?? Number.POSITIVE_INFINITY) < CODE_READING_LIMITS.minFreeBytes / 2,
    })
    if (!this.listed(e)) return this.leave(e)
    if (got.error) return this.fail(e, codeOf(got.error.code))
    e.phase = 'indexing'
    e.percent = null
    const index = this.opts.index()
    const status = index ? await index.open(e.repo.fullName) : null
    if (status?.commit) {
      e.commit = status.commit
      e.files = status.fileCount
      e.filesTotal = status.truncated ? (status.fileTotal ?? null) : null
    }
    // The index's own copy of the files, of the time it was a main repository
    rmSync(codeIndexPath(this.opts.workspaceRoot, e.repo.fullName), { recursive: true, force: true })
    await this.measure(e)
    if (!this.listed(e)) return this.leave(e)
    if ((e.bytes ?? 0) > this.limit()) return void (await this.tooLarge(e, 'too_large'))
    await this.makeRoom(0, e)
    if (this.bytes() > this.limit()) return void (await this.tooLarge(e, 'cache_full'))
    e.phase = 'ready'
    e.ms = this.now() - (e.startedAt ?? this.now())
    if (got.fetched) e.fetchedAt = this.now()
    this.log('github.reading', {
      repository: e.repo.fullName,
      action: 'open',
      result: 'ok',
      kept: had,
      fetched: got.fetched,
      index: status ? (status.lastError?.code ?? 'ok') : 'none',
      seconds: Math.round(e.ms / 100) / 10,
      megabytes: Math.round((e.bytes ?? 0) / 1024 ** 2),
    }, status?.lastError ? 'warn' : 'info')
  }

  /** A repository that left the list: its clone goes, unless the workspace now works in it. */
  private async leave(e: Entry): Promise<void> {
    if (e.synced) await this.opts.index()?.close(e.repo.fullName)
    else await this.remove(e, 'disconnected')
  }

  private listed(e: Entry): boolean {
    return this.entries.get(e.repo.id) === e
  }

  private fail(e: Entry, code: CodeReadingErrorCode): void {
    e.phase = 'failed'
    e.error = code
    e.percent = null
    e.ms = e.lastMs
    e.holders.clear()
    this.log('github.reading', { repository: e.repo.fullName, action: 'open', result: 'error', code }, 'warn')
  }

  private async tooLarge(e: Entry, code: CodeReadingErrorCode): Promise<void> {
    this.fail(e, code)
    await this.remove(e, code)
    e.phase = 'failed'
  }

  private async measure(e: Entry): Promise<void> {
    e.bytes = await (this.opts.sizeOf ?? folderBytes)(e.path)
  }

  private bytes(): number {
    let n = 0
    for (const e of this.entries.values()) n += e.bytes ?? 0
    return n
  }

  private disk(): { free: number; size: number } | null {
    if (this.opts.disk) return this.opts.disk()
    try {
      const s = statfsSync(this.opts.workspaceRoot)
      return { free: s.bavail * s.bsize, size: s.blocks * s.bsize }
    } catch {
      return null
    }
  }

  private limit(): number {
    return this.opts.limitBytes ?? readingLimitBytes(this.disk()?.size ?? null)
  }

  /**
   * Removes clones nobody holds, the one used longest ago first, until they fit the limit (with `extra` more bytes) and
   * at least 2 GB is free.
   */
  private async makeRoom(extra: number, keep?: Entry): Promise<void> {
    const short = () => this.bytes() + extra > this.limit() || (extra > 0 && (this.disk()?.free ?? Number.POSITIVE_INFINITY) < CODE_READING_LIMITS.minFreeBytes)
    while (short()) {
      const next = [...this.entries.values()]
        .filter(e => e !== keep && e.holders.size === 0 && !e.opening && !e.removing && e.bytes !== null)
        .sort((a, b) => a.usedAt - b.usedAt)[0]
      if (!next) return
      await this.remove(next, 'room')
    }
  }

  /** Takes a clone off the disk (renamed first: a runner stopped halfway removes the rest at its next start). */
  private remove(e: Entry, reason: string): Promise<void> {
    if (e.removing) return e.removing
    const run = (async () => {
      await this.opts.index()?.close(e.repo.fullName)
      const megabytes = Math.round((e.bytes ?? 0) / 1024 ** 2)
      const trash = `${e.path}.partial-removed`
      try {
        rmSync(trash, { recursive: true, force: true })
        if (existsSync(e.path)) renameSync(e.path, trash)
        rmSync(trash, { recursive: true, force: true })
        rmSync(codeIndexPath(this.opts.workspaceRoot, e.repo.fullName), { recursive: true, force: true })
        this.log('github.reading', { repository: e.repo.fullName, action: 'remove', result: 'ok', reason, megabytes })
      } catch (error) {
        this.log('github.reading', { repository: e.repo.fullName, action: 'remove', result: 'error', reason, error: (error as NodeJS.ErrnoException).code ?? 'error' }, 'warn')
      }
      e.bytes = null
      e.commit = null
      if (e.phase !== 'failed') e.phase = 'idle'
    })().finally(() => {
      e.removing = null
      this.save()
    })
    e.removing = run
    return run
  }

  private load(): void {
    try {
      const data = JSON.parse(readFileSync(this.opts.stateFile, 'utf8')) as { repositories?: Kept[] }
      for (const k of data.repositories ?? []) {
        // Only paths below the workspace's folder: what is kept here is removed from the disk later
        if (typeof k?.id !== 'string' || typeof k.path !== 'string' || !resolve(k.path).startsWith(`${resolve(this.opts.workspaceRoot)}/`)) continue
        const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
        this.kept.set(k.id, { id: k.id, path: k.path, ms: n(k.ms), files: n(k.files), filesTotal: n(k.filesTotal), bytes: n(k.bytes), usedAt: n(k.usedAt) ?? 0, commit: typeof k.commit === 'string' ? k.commit : null })
      }
    } catch { /* first start */ }
  }

  private save(): void {
    const repositories: Kept[] = [...this.entries.values()]
      .filter(e => e.bytes !== null || e.ms !== null)
      .map(e => ({ id: e.repo.id, path: e.path, ms: e.ms, commit: e.commit, files: e.files, filesTotal: e.filesTotal, bytes: e.bytes, usedAt: e.usedAt }))
    try {
      atomicWriteJson(this.opts.stateFile, { repositories })
    } catch (error) {
      this.log('github.reading', { action: 'save_state', result: 'error', reason: (error as NodeJS.ErrnoException).code ?? 'error' }, 'warn')
    }
  }
}

/** A checkout's failure as one of the codes platform-api knows. */
function codeOf(code: NonNullable<ReadingCheckout['error']>['code']): CodeReadingErrorCode {
  if (code === 'stopped' || code === 'disk_full') return 'low_disk'
  return code
}
