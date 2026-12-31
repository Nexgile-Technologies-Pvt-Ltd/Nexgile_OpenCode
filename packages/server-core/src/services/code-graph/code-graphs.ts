/**
 * The code graphs of this process: one per repository, kept in `storeDir`, built and read by helper processes.
 *
 * - **Questions** (`ask`) are answered from the last finished graph in milliseconds, also while a newer one is being
 *   built. A first question about a repository without a graph starts the build and waits `firstBuildWaitMs` for it: a
 *   small project then answers at once, a larger one says that the graph is being built.
 * - **Builds** run one at a time, at low priority, in a process that ends itself at its memory or time limit. A build
 *   that fails leaves the graph people read as it was.
 * - **Freshness.** A folder people work in (the desktop) is compared again when it is asked about and the last
 *   comparison is `updateAfterMs` old, and at least ten times as long as an update takes, so a large repository is not
 *   indexed all day. Where a graph follows commits (the cloud), the host says when there is a new one (`request` with
 *   `commit`). A file that changed since is still answered correctly: the engine compares each file it shows.
 * - **Failures** are remembered beside the graph, also over a restart: a repository too large for the machine is not
 *   tried again until the machine can give a quarter more memory or a week has passed. One with too many files is tried
 *   as soon as the machine has memory for that many: it may have been busy, as it is when it starts. Any other failure
 *   waits longer each time (10 minutes, doubled, a day at most), also a build the system killed long before it used what
 *   it was allowed: another program took the memory, which says nothing about the repository.
 * - **Memory.** A build that has no room asks the host for it (`makeRoom`): in the cloud, chats that nobody works in
 *   hold most of a small machine's memory, and a graph would never follow a push there.
 * - **Logs** say what a build did, never a path, a question or code (`log`; the host adds the repository's name).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  BUILD_FAILURES,
  ENGINE_ID,
  graphDatabase,
  readGraphManifest,
  removeAbandonedWork,
  type CodeGraphTool,
  type GraphManifest,
} from '@nexgile/code-graph'
import { graphEndings } from '@nexgile/shared/codebase-index/file-rules'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { storeName } from './folders.ts'
import { GraphReader, runBuild, runPack, type BuildHandle, type BuildOutcome, type PackOutcome } from './helper.ts'
import { usualBuildMb, type BuildLimits } from './limits.ts'
import type { CodeGraphRuntime } from './runtime.ts'

/** Why a graph could not be built: the engine's reasons, and those of this process. */
export const CODE_GRAPH_FAILURES = [...BUILD_FAILURES, 'not_started', 'no_memory', 'interrupted'] as const
export type CodeGraphFailure = (typeof CODE_GRAPH_FAILURES)[number]

export interface CodeGraphRoot {
  /** The folder the graph is built from (absolute, real). */
  path: string
  /** What logs call it (`owner/repo` in the cloud); the desktop gives none. */
  label?: string
  /** The commit `path` is at, where the host moves it (the cloud). */
  commit?: string
}

export interface CodeGraphProgress {
  phase: 'waiting' | 'starting' | 'scanning' | 'parsing' | 'resolving' | 'linking' | 'finishing'
  current: number
  total: number
}

export interface CodeGraphStatus {
  state: 'none' | 'building' | 'ready' | 'failed'
  manifest: GraphManifest | null
  /** While a build runs or waits, also when a finished graph answers meanwhile. */
  progress: CodeGraphProgress | null
  /** The last build's failure; a graph beside it still answers. */
  failure: { code: CodeGraphFailure; at: number; retryAt: number } | null
}

export type CodeGraphReply =
  | { state: 'answered'; text: string; manifest: GraphManifest; updating: boolean }
  | { state: 'building'; progress: CodeGraphProgress }
  | { state: 'failed'; code: CodeGraphFailure }
  | { state: 'error'; code: 'timeout' | 'engine_error' }

export interface CodeGraphsOptions {
  /** The graphs' folder: one folder a repository. */
  storeDir: string
  runtime: CodeGraphRuntime
  /**
   * Read before each build, so it follows what the machine has free. Null: too little for any build. With `moreMb`:
   * what they would be with so much more free.
   */
  limits: (moreMb?: number) => BuildLimits | null
  /** The memory that `makeRoom` could get back now, in MB. */
  reclaimableMb?: () => number
  /** Gets memory back before a build that may need `buildMb`, where that is not free. True when it did. */
  makeRoom?: (buildMb: number) => Promise<boolean>
  launcher?: CommandLauncher | null
  /** A build waits while this says so (the runner near its memory limit), at most `maxPauseMs`. */
  shouldPause?: () => boolean
  pauseCheckMs?: number
  maxPauseMs?: number
  /** A running build is stopped once this says so twice in a row: the machine needs its memory for the agent. */
  mustStop?: () => boolean
  stopCheckMs?: number
  firstBuildWaitMs?: number
  /** Compare the folder again when a question comes this long after the last time; null: only when the host asks. */
  updateAfterMs?: number | null
  readerIdleMs?: number
  readerHeapMb?: number
  answerTimeoutMs?: number
  /** How long a look through a whole repository (`unused`) may take. */
  lookTimeoutMs?: number
  /** Graphs nobody asked about for this long are deleted. */
  unusedMs?: number
  /** Free space a build must leave on the store's disk. */
  minFreeBytes?: number
  now?: () => number
  log?: (event: 'code_graph.build' | 'code_graph.reader', fields: Record<string, unknown>, level: 'info' | 'warn') => void
}

interface FailureRecord {
  engineId: string
  code: CodeGraphFailure
  at: number
  attempts: number
  /** The memory limit of the build that failed. */
  maxRssMb: number
  /** With `too_large`: how many files the repository has. */
  files?: number
}

interface Waiter {
  done(): void
}

interface Graph {
  root: CodeGraphRoot
  store: string
  /** Waiting for its turn, with what the host asked for. */
  queued: boolean
  /** The next build starts from nothing. */
  force: boolean
  build: BuildHandle | null
  running: boolean
  progress: CodeGraphProgress | null
  failure: FailureRecord | null
  waiters: Set<Waiter>
  /** How long the last build or update took, for how often a folder is compared. */
  lastDurationMs: number
  removed: boolean
}

const FAILURE_FILE = 'failure.json'
const USED_FILE = 'used'
const DAY = 24 * 60 * 60_000
/** A folder that could not be deleted is tried again after this long, then after twice as long each time. */
const FIRST_DELETE_RETRY_MS = 50
/** A minute for a repository of 6,000 files on a machine that does other work as well, five for one of 16,000. */
const LOOK_TIMEOUT_MS = 20 * 60_000
/** Looks are rare, and the memory of their process is needed for other work. */
const LOOKER_IDLE_MS = 10_000
const PACK_TIMEOUT_MS = 20 * 60_000
const LAST_DELETE_RETRY_MS = 15_000
const FIRST_RETRY_MS = 10 * 60_000
/** `follow` keeps a graph up to date for this long after the last question. */
const FOLLOW_WHILE_USED_MS = 7 * DAY
/** The system counts the memory of a program that ended as free some moments later. */
const ROOM_IS_FREE_MS = 1_000
/** Failures that come from the repository's size against the machine's memory, not from chance. */
const SIZE_FAILURES: ReadonlySet<CodeGraphFailure> = new Set(['memory', 'too_large'])
/** One that ran out of memory is tried again with a quarter more. */
const MORE_MEMORY = 1.25
const PHASES: ReadonlySet<string> = new Set(['scanning', 'parsing', 'resolving', 'linking'])

export class CodeGraphs {
  private readonly graphs = new Map<string, Graph>()
  private readonly queue: Graph[] = []
  /** The files of the newest graphs asked about, by database */
  private readonly listed = new Map<string, readonly string[]>()
  /**
   * Folders of graphs that are gone but could not be deleted yet: Windows refuses while a process has a file open, and
   * one that was stopped takes a moment to end.
   */
  private readonly leftOver = new Set<string>()
  private leftOverTimer: ReturnType<typeof setTimeout> | null = null
  private working = false
  private disposed = false
  private readonly reader: GraphReader
  /** Looks through a whole repository, in a process of its own: a question is answered in order, and one here takes a minute. */
  private readonly looker: GraphReader
  private readonly now: () => number

  constructor(private readonly options: CodeGraphsOptions) {
    this.now = options.now ?? Date.now
    mkdirSync(options.storeDir, { recursive: true, mode: 0o700 })
    const reader = {
      runtime: options.runtime,
      ...(options.launcher !== undefined ? { launcher: options.launcher } : {}),
      cwd: options.storeDir,
      ...(options.readerHeapMb ? { heapMb: options.readerHeapMb } : {}),
      onExit: () => this.options.log?.('code_graph.reader', { result: 'ended' }, 'warn'),
    }
    this.reader = new GraphReader({
      ...reader,
      ...(options.readerIdleMs ? { idleMs: options.readerIdleMs } : {}),
      ...(options.answerTimeoutMs ? { answerTimeoutMs: options.answerTimeoutMs } : {}),
    })
    this.looker = new GraphReader({ ...reader, idleMs: LOOKER_IDLE_MS, answerTimeoutMs: options.lookTimeoutMs ?? LOOK_TIMEOUT_MS })
  }

  private graph(root: CodeGraphRoot): Graph {
    let graph = this.graphs.get(root.path)
    if (!graph) {
      const store = join(this.options.storeDir, storeName(root.path))
      graph = { root, store, queued: false, force: false, build: null, running: false, progress: null, failure: readFailure(store), waiters: new Set(), lastDurationMs: 0, removed: false }
      this.graphs.set(root.path, graph)
    }
    graph.root = { ...graph.root, ...root }
    return graph
  }

  status(root: CodeGraphRoot): CodeGraphStatus {
    const graph = this.graph(root)
    const manifest = readGraphManifest(graph.store)
    return {
      state: manifest ? 'ready' : graph.progress ? 'building' : graph.failure ? 'failed' : 'none',
      manifest,
      progress: graph.progress,
      failure: graph.failure ? { code: graph.failure.code, at: graph.failure.at, retryAt: this.retryAt(graph.failure) } : null,
    }
  }

  /** How many files the graphs known to this process hold (the runner's gauge). */
  fileCount(): number {
    let files = 0
    for (const graph of this.graphs.values()) files += readGraphManifest(graph.store)?.files ?? 0
    return files
  }

  /**
   * Builds or updates a repository's graph in the background: at once when nothing else is being built. Nothing
   * happens when the graph already is at `root.commit`, or when the last build failed and its time has not come.
   */
  request(root: CodeGraphRoot, options: { force?: boolean } = {}): void {
    if (this.disposed) return
    const graph = this.graph(root)
    if (options.force) {
      graph.failure = clearFailure(graph.store)
      graph.force = true
    }
    if (graph.queued) return
    if (!options.force) {
      if (graph.failure && this.now() < this.retryAt(graph.failure)) return
      if (!graph.running && root.commit && readGraphManifest(graph.store)?.commit === root.commit) return
    }
    graph.queued = true
    graph.progress ??= { phase: 'waiting', current: 0, total: 0 }
    this.queue.push(graph)
    void this.work()
  }

  /**
   * The host moved `root` to a new commit. The first graph is made at once, so it is there when it is asked about; an
   * existing one is updated only while it is in use. One nobody asked about for a week follows at its next question.
   */
  follow(root: CodeGraphRoot): void {
    const graph = this.graph(root)
    if (readGraphManifest(graph.store) && this.now() - this.usedAt(graph) > FOLLOW_WHILE_USED_MS) return
    this.request(root)
  }

  private usedAt(graph: Graph): number {
    try {
      return statSync(join(graph.store, USED_FILE)).mtimeMs
    } catch {
      return readGraphManifest(graph.store)?.builtAt ?? 0
    }
  }

  /** Whether the finished graph of `path` had no question for `ms`. */
  isUnused(path: string, ms: number): boolean {
    const graph = this.graph({ path })
    return readGraphManifest(graph.store) !== null && this.now() - this.usedAt(graph) >= ms
  }

  /** Deletes the graphs of every folder that is not one of `paths` (repositories no longer connected). */
  retain(paths: readonly string[]): void {
    const kept = new Set(paths)
    for (const path of [...this.graphs.keys()]) if (!kept.has(path)) this.remove(path)
    const names = new Set(paths.map(storeName))
    this.deleteStores(this.storeNames().filter(name => !names.has(name)))
  }

  /** When a failure may be tried again. */
  private retryAt(failure: FailureRecord): number {
    if (failure.engineId !== ENGINE_ID) return 0
    // The machine was busy: that says nothing about the repository
    if (failure.code === 'no_memory' && this.options.limits()) return 0
    if (SIZE_FAILURES.has(failure.code)) {
      const limits = this.options.limits(this.options.reclaimableMb?.() ?? 0)
      // A record without the number of files is of an older version, which did not know when they fit
      const fits = limits && (failure.code === 'too_large' ? limits.maxFiles >= (failure.files ?? 0) : limits.maxRssMb >= failure.maxRssMb * MORE_MEMORY)
      return fits ? 0 : failure.at + 7 * DAY
    }
    return failure.at + Math.min(DAY, FIRST_RETRY_MS * 2 ** Math.max(0, failure.attempts - 1))
  }

  /**
   * WIS-1: writes the portable form of the graph at `root.commit` to `out`, making that graph first. `hiddenOf` says which of its files the
   * agent may not see. Resolves with the commit that the file is of, or with why there is none.
   */
  async pack(root: CodeGraphRoot & { commit: string }, out: string, hiddenOf: (files: readonly string[], database: string) => readonly string[]): Promise<Extract<PackOutcome, { ok: true }> & { commit: string } | { ok: false; code: CodeGraphFailure; detail: string }> {
    this.request(root)
    const graph = this.graph(root)
    while (graph.progress && !this.disposed) await this.finished(graph, 60_000)
    const list = `${out}.hidden`
    // Twice: a newer graph may take the place of the one whose files were listed
    for (let attempt = 0; attempt < 2; attempt++) {
      const manifest = readGraphManifest(graph.store)
      // One that is older than the commit asked for is no answer: the last build failed
      if (!manifest || (graph.failure && manifest.commit !== root.commit)) return { ok: false, code: graph.failure?.code ?? 'not_started', detail: '' }
      const files = await this.files(root, root.path, manifest)
      if (!files) continue
      this.touch(graph)
      writeFileSync(list, JSON.stringify(hiddenOf(files, manifest.file)), { mode: 0o600 })
      try {
        const made = await runPack(
          { runtime: this.options.runtime, ...(this.options.launcher !== undefined ? { launcher: this.options.launcher } : {}) },
          { database: graphDatabase(graph.store, manifest), out, hidden: list }, { store: graph.store, out: dirname(out) }, PACK_TIMEOUT_MS,
        )
        if (made.ok) return { ...made, commit: manifest.commit ?? root.commit }
        if (attempt === 1 || readGraphManifest(graph.store)?.file === manifest.file) return { ok: false, code: made.code, detail: made.detail }
      } finally {
        rmSync(list, { force: true })
      }
    }
    return { ok: false, code: 'engine_error', detail: 'the graph changed twice' }
  }

  /**
   * Every file of a graph `ask` answered from, relative to its root; null when it was replaced meanwhile or cannot be
   * read. Kept for the newest graphs, since each answer is checked against it.
   */
  async files(root: CodeGraphRoot, view: string, manifest: GraphManifest): Promise<readonly string[] | null> {
    const store = this.graph(root).store
    const database = graphDatabase(store, manifest)
    let listed = this.listed.get(database)
    if (!listed) {
      const answer = await this.reader.ask({ database, view, tool: 'files', args: {} })
      if (!answer.ok) return null
      try {
        listed = JSON.parse(answer.text) as string[]
      } catch {
        return null
      }
      this.listed.set(database, listed)
      if (this.listed.size > 4) this.listed.delete(this.listed.keys().next().value!)
    }
    return listed
  }

  /**
   * Answers one question with a tool of the engine, with `uses` or `reach` for people, or with the `comments` of a file. `view` is the asker's checkout.
   * `waitMs`: how long a first question waits for the first graph (`firstBuildWaitMs`).
   */
  async ask(root: CodeGraphRoot, view: string, tool: CodeGraphTool | 'uses' | 'reach' | 'settings' | 'flags' | 'unused' | 'jobs' | 'comments', args: Record<string, unknown>, options: { waitMs?: number } = {}): Promise<CodeGraphReply> {
    const graph = this.graph(root)
    let manifest = readGraphManifest(graph.store)
    if (!manifest) {
      this.request(root)
      if (graph.progress) await this.finished(graph, options.waitMs ?? this.options.firstBuildWaitMs ?? 20_000)
      manifest = readGraphManifest(graph.store)
      if (!manifest) {
        if (graph.progress) return { state: 'building', progress: graph.progress }
        return { state: 'failed', code: graph.failure?.code ?? 'not_started' }
      }
    } else {
      this.updateWhenOld(graph, manifest)
    }
    this.touch(graph)
    const reader = tool === 'unused' ? this.looker : this.reader
    const once = () => reader.ask({ database: graphDatabase(graph.store, manifest!), view, tool, args })
    let answer = await once()
    if (!answer.ok && answer.code === 'engine_error') {
      // A newer graph may have replaced the file between the two steps, or the process ended: once more, afresh
      manifest = readGraphManifest(graph.store) ?? manifest
      answer = await once()
    }
    if (answer.ok) return { state: 'answered', text: answer.text, manifest, updating: graph.progress !== null }
    // The engine's own refusal is an answer (a symbol with too many matches, a bad argument)
    if (answer.text) return { state: 'answered', text: answer.text, manifest, updating: graph.progress !== null }
    return { state: 'error', code: answer.code === 'timeout' ? 'timeout' : 'engine_error' }
  }

  private updateWhenOld(graph: Graph, manifest: GraphManifest): void {
    if (graph.root.commit) {
      if (manifest.commit !== graph.root.commit) this.request(graph.root)
      return
    }
    const after = this.options.updateAfterMs
    if (after === null || after === undefined) return
    if (this.now() - manifest.checkedAt >= Math.max(after, graph.lastDurationMs * 10)) this.request(graph.root)
  }

  private touch(graph: Graph): void {
    const file = join(graph.store, USED_FILE)
    const at = new Date(this.now())
    try {
      if (!existsSync(file)) writeFileSync(file, '')
      utimesSync(file, at, at)
    } catch { /* only decides when an unused graph is deleted */ }
  }

  /** Resolves when the graph has no build running or waiting, or after `ms`. */
  private finished(graph: Graph, ms: number): Promise<void> {
    return new Promise(resolve => {
      const waiter: Waiter = {
        done: () => {
          clearTimeout(timer)
          graph.waiters.delete(waiter)
          resolve()
        },
      }
      const timer = setTimeout(waiter.done, ms)
      graph.waiters.add(waiter)
    })
  }

  private async work(): Promise<void> {
    if (this.working) return
    this.working = true
    try {
      for (let graph = this.queue.shift(); graph && !this.disposed; graph = this.queue.shift()) {
        if (graph.removed) continue
        await this.pause(graph)
        if (this.disposed) break
        if (graph.removed) continue
        try {
          await this.buildOne(graph)
        } catch (error) {
          this.broke(graph, error)
        }
      }
    } finally {
      this.working = false
    }
    if (this.queue.length && !this.disposed) void this.work()
  }

  /** Ends `build` when the machine runs short of memory; `stop` ends the watch and says whether it did that. */
  private watchPressure(build: BuildHandle): { stop(): boolean } {
    const mustStop = this.options.mustStop
    if (!mustStop) return { stop: () => false }
    let times = 0
    let stopped = false
    const timer = setInterval(() => {
      times = mustStop() ? times + 1 : 0
      if (times < 2 || stopped) return
      stopped = true
      build.cancel()
    }, this.options.stopCheckMs ?? 1_000)
    timer.unref?.()
    return { stop: () => { clearInterval(timer); return stopped } }
  }

  /** Has the host get memory back for a build of `graph`, and waits for it, at most `maxPauseMs`. */
  private async pause(graph: Graph): Promise<void> {
    const until = Date.now() + (this.options.maxPauseMs ?? 10 * 60_000)
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
    for (;;) {
      if (await this.options.makeRoom?.(this.wantedMb(graph)).catch(() => false)) await wait(ROOM_IS_FREE_MS)
      if (this.disposed || !this.options.shouldPause?.() || Date.now() >= until) return
      await wait(this.options.pauseCheckMs ?? 15_000)
    }
  }

  /** The memory the next build of `graph` should have. */
  private wantedMb(graph: Graph): number {
    const { failure } = graph
    if (failure?.code === 'memory') return failure.maxRssMb * MORE_MEMORY
    return usualBuildMb(failure?.files ?? readGraphManifest(graph.store)?.files ?? 0)
  }

  private async buildOne(graph: Graph): Promise<void> {
    graph.queued = false
    const root = graph.root
    const published = readGraphManifest(graph.store)
    if (!graph.force && root.commit && published?.commit === root.commit) {
      // Asked for while the build before it ran, and that one already read this commit
      this.settled(graph)
      return
    }
    // An update that failed starts from nothing the next time: the copy it started from may be the reason
    const force = graph.force || graph.failure?.code === 'engine_error'
    graph.force = false
    graph.running = true
    graph.progress = { phase: 'starting', current: 0, total: 0 }
    const startedAt = this.now()
    const limits = this.options.limits()
    let outcome: BuildOutcome | { ok: false; code: 'no_memory' | 'disk_full' | 'interrupted'; detail: string; files?: number }
    if (!limits) outcome = { ok: false, code: 'no_memory', detail: '' }
    else if (!this.hasSpace(graph, published)) outcome = { ok: false, code: 'disk_full', detail: '' }
    else {
      mkdirSync(graph.store, { recursive: true, mode: 0o700 })
      graph.build = runBuild(
        { runtime: this.options.runtime, ...(this.options.launcher !== undefined ? { launcher: this.options.launcher } : {}) },
        {
          root: root.path,
          store: graph.store,
          engineId: ENGINE_ID,
          commit: root.commit ?? null,
          force,
          maxRssMb: limits.maxRssMb,
          maxFiles: limits.maxFiles,
          timeoutMs: limits.timeoutMs,
          niceness: 10,
          env: limits.env,
          endings: graphEndings(),
        },
        limits.heapMb,
        message => {
          if (message.type === 'progress' && PHASES.has(message.phase)) graph.progress = { phase: message.phase as CodeGraphProgress['phase'], current: message.current, total: message.total }
        },
      )
      const pressure = this.watchPressure(graph.build)
      outcome = await graph.build.result
      if (pressure.stop() && !outcome.ok && outcome.code === 'cancelled') outcome = { ok: false, code: 'interrupted', detail: '' }
      graph.build = null
      // A build that was killed could not clean up behind itself
      if (!outcome.ok) removeAbandonedWork(root.path)
    }

    graph.running = false
    graph.lastDurationMs = this.now() - startedAt
    if (outcome.ok) {
      graph.failure = clearFailure(graph.store)
      const { done } = outcome
      this.options.log?.('code_graph.build', {
        ...(root.label ? { repository: root.label } : {}),
        ...(root.commit ? { commit: root.commit.slice(0, 12) } : {}),
        mode: done.mode, result: done.changed ? 'ok' : 'unchanged', files: done.manifest.files, symbols: done.manifest.symbols, links: done.manifest.links,
        bytes: done.manifest.bytes, seconds: Math.round(done.durationMs / 100) / 10, peak_rss_mb: done.peakRssMb,
      }, 'info')
    } else if (outcome.code !== 'cancelled') {
      graph.failure = { engineId: ENGINE_ID, code: outcome.code, at: this.now(), attempts: (graph.failure?.attempts ?? 0) + 1, maxRssMb: limits?.maxRssMb ?? 0, ...(outcome.files ? { files: outcome.files } : {}) }
      writeFailure(graph.store, graph.failure)
      this.options.log?.('code_graph.build', {
        ...(root.label ? { repository: root.label } : {}),
        mode: published ? 'update' : 'full', result: 'failed', code: outcome.code, seconds: Math.round(graph.lastDurationMs / 100) / 10, max_rss_mb: limits?.maxRssMb ?? 0, ...(outcome.files ? { files: outcome.files } : {}),
      }, 'warn')
    }
    if (graph.removed) this.deleteStores([basename(graph.store)])
    this.settled(graph)
  }

  /** A step around the build threw (the store's disk is full or read-only): the graph is tried again like any failure. */
  private broke(graph: Graph, error: unknown): void {
    graph.running = false
    graph.build = null
    graph.failure = { engineId: ENGINE_ID, code: 'not_started', at: this.now(), attempts: (graph.failure?.attempts ?? 0) + 1, maxRssMb: 0 }
    this.options.log?.('code_graph.build', {
      ...(graph.root.label ? { repository: graph.root.label } : {}),
      mode: 'full', result: 'failed', code: 'not_started', detail: (error as NodeJS.ErrnoException)?.code ?? 'error',
    }, 'warn')
    this.settled(graph)
  }

  private settled(graph: Graph): void {
    graph.progress = graph.queued ? { phase: 'waiting', current: 0, total: 0 } : null
    if (!graph.progress) for (const waiter of [...graph.waiters]) waiter.done()
  }

  /** An update holds the graph twice more while it works: its copy, and the finished one beside the old. */
  private hasSpace(graph: Graph, published: GraphManifest | null): boolean {
    try {
      const disk = statfsSync(this.options.storeDir)
      return disk.bavail * disk.bsize - (published?.bytes ?? 0) * 2.5 >= (this.options.minFreeBytes ?? 1024 ** 3)
    } catch {
      return true
    }
  }

  /** Stops a repository's build and deletes its graph (it left the workspace). */
  remove(path: string): void {
    const graph = this.graphs.get(path)
    if (!graph) return
    graph.removed = true
    this.graphs.delete(path)
    // A build that is being stopped deletes the folder when it has ended
    if (graph.build) graph.build.cancel()
    else this.deleteStores([basename(graph.store)])
    for (const waiter of [...graph.waiters]) waiter.done()
  }

  /** Deletes the graphs nobody asked about for a month and those whose folder is gone. Called once, at start. */
  sweep(): void {
    this.deleteStores(this.storeNames().filter(name => this.isLeft(join(this.options.storeDir, name))))
  }

  private isLeft(store: string): boolean {
    const unusedMs = this.options.unusedMs ?? 30 * DAY
    try {
      const manifest = JSON.parse(readFileSync(join(store, 'graph.json'), 'utf8')) as GraphManifest
      const used = existsSync(join(store, USED_FILE)) ? statSync(join(store, USED_FILE)).mtimeMs : manifest.builtAt
      return !existsSync(manifest.root) || this.now() - used >= unusedMs
    } catch {
      // No finished graph: a first build of another process, a failure to remember, or what an interrupted deletion left
      try { return this.now() - statSync(store).mtimeMs >= unusedMs } catch { return false }
    }
  }

  /** Deletes every graph and stops what runs: the person turned code graphs off. A later question starts anew. */
  clear(): void {
    this.reader.rest()
    this.looker.rest()
    for (const path of [...this.graphs.keys()]) this.remove(path)
    this.listed.clear()
    this.deleteStores(this.storeNames())
  }

  private storeNames(): string[] {
    try { return readdirSync(this.options.storeDir) } catch { return [] }
  }

  /** Deletes folders of graphs that are gone, and tries again for a while where that is refused; then the next sweep. */
  private deleteStores(names: Iterable<string>, retryMs = FIRST_DELETE_RETRY_MS): void {
    const kept = new Set([...this.graphs.values()].map(graph => basename(graph.store)))
    for (const name of names) {
      this.leftOver.delete(name)
      // The same repository may have come back meanwhile
      if (kept.has(name)) continue
      const store = join(this.options.storeDir, name)
      try { rmSync(store, { recursive: true, force: true }) } catch { /* looked at next */ }
      if (existsSync(store)) this.leftOver.add(name)
    }
    if (this.leftOver.size === 0 || this.disposed || retryMs > LAST_DELETE_RETRY_MS) return
    if (this.leftOverTimer) clearTimeout(this.leftOverTimer)
    this.leftOverTimer = setTimeout(() => {
      // The reader keeps graphs open between questions, and one that was on its way may have opened it again
      for (const reader of [this.reader, this.looker]) if (this.graphs.size === 0 || !reader.busy) reader.rest()
      this.deleteStores([...this.leftOver], retryMs * 2)
    }, retryMs)
    this.leftOverTimer.unref?.()
  }

  /** Stops every process. A build in progress is lost; the graph people read stays. */
  async dispose(): Promise<void> {
    this.disposed = true
    if (this.leftOverTimer) clearTimeout(this.leftOverTimer)
    this.queue.length = 0
    const readersEnded = [this.reader.close(), this.looker.close()]
    const running = [...this.graphs.values()].flatMap(graph => (graph.build ? [graph] : []))
    for (const graph of running) graph.build?.cancel()
    await Promise.all([...readersEnded, ...running.map(graph => this.finished(graph, 5_000))])
    for (const graph of this.graphs.values()) for (const waiter of [...graph.waiters]) waiter.done()
  }
}

function readFailure(store: string): FailureRecord | null {
  try {
    const record = JSON.parse(readFileSync(join(store, FAILURE_FILE), 'utf8')) as FailureRecord
    return typeof record.code === 'string' && typeof record.at === 'number' ? record : null
  } catch {
    return null
  }
}

function writeFailure(store: string, record: FailureRecord): void {
  try {
    mkdirSync(store, { recursive: true, mode: 0o700 })
    writeFileSync(join(store, `${FAILURE_FILE}.tmp`), JSON.stringify(record))
    renameSync(join(store, `${FAILURE_FILE}.tmp`), join(store, FAILURE_FILE))
  } catch { /* it is still remembered while this process runs */ }
}

function clearFailure(store: string): null {
  rmSync(join(store, FAILURE_FILE), { force: true })
  return null
}
