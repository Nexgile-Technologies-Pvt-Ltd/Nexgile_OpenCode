/**
 * Local codebase index: a symbol + lexical (BM25) index of a workspace folder.
 *
 * Built entirely on this machine, with no network and no model calls, so `#codebase` works
 * offline and with any provider. The index:
 *
 * - lists the folder's text files, honoring `.gitignore` and the rules of repository-rules.ts (see walker.ts),
 * - splits each file into chunks at symbol definitions (symbols.ts, chunker.ts),
 * - keeps term frequencies per chunk in a compact form (term ids + counts),
 * - stays current: a file watcher re-indexes changed files incrementally (watcher.ts); where the
 *   watcher cannot run, a search first re-checks file sizes and modification times,
 * - persists to disk, so a restart re-reads only files that changed meanwhile.
 *
 * Every mutation runs on one serial queue; a search waits for pending changes first.
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CODE_GRAPH_WORK_FOLDER } from '../code-graph/work-folder.ts'
import { redactSecretsInMarkup } from '../utils/redaction.ts'
import { chunkLines } from './chunker.ts'
import { codeFilesOf, isDotnetPage } from './dotnet-symbols.ts'
import { LeftOutCounter, leftOutLabel, type LeftOut } from './file-rules.ts'
import { readableFile } from './readable.ts'
import { contentReportOf, isEncodedBy, NO_CODE_RULES, saysGenerated, WRAPPED_LABEL, type CodeRules, type ContentReason, type ContentReport, type RepositoryRules } from './repository-rules.ts'
import { isEncodedFile } from './sql-symbols.ts'
import { extractSymbols, fileExtension, isDatabaseCode, type CodeSymbol, type SymbolKind } from './symbols.ts'
import { isVelocity } from './template-symbols.ts'
import { pathTerms, queryIdentifiers, queryTerms, stem, tokenize } from './tokenize.ts'
import {
  DEFAULT_WALK_LIMITS,
  IgnoreRules,
  looksLikeText,
  walkIndexableFiles,
  type WalkLimits,
  type WalkedFile,
} from './walker.ts'
import { TreeWatcher } from './watcher.ts'

/** Raised when what is read of a file changes (its symbols, its terms, what its first lines say). */
const INDEX_FORMAT_VERSION = 5
const BM25_K1 = 1.2
const BM25_B = 0.75
const MAX_LINE_CHARS = 300
/** Without a working watcher, a search re-checks the tree at most this often. */
const STALE_CHECK_MS = 30_000
/** Once the watcher has started, the tree is checked once more after this long (`startWatching`). */
const WATCH_CATCH_UP_MS = 1_000
/** Most other halves named with a hit: a repository can keep a package once for each release. */
const MAX_RELATED = 3
const TEST_PATH_RE = /(^|\/)(__tests__|tests?|spec|e2e)\/|\.(test|spec|e2e)\.[a-z]+$/i

export type CodebaseIndexState = 'idle' | 'indexing' | 'ready' | 'error'

export interface CodebaseIndexStatus {
  root: string
  state: CodebaseIndexState
  fileCount: number
  chunkCount: number
  symbolCount: number
  /** More files than the limit: only the first ones (breadth first) are indexed. */
  truncated: boolean
  /** A file watcher keeps the index current. */
  watching: boolean
  /** Last time the index changed (ms since epoch). */
  updatedAt?: number
  error?: string
}

/**
 * The other half of what a hit is in: Oracle keeps the specification and the body of a package or type apart, .NET a page
 * and its code.
 */
export interface RelatedHalf {
  /** The package or type; for a page and its code, the hit's own file. */
  name: string
  half: 'spec' | 'body' | 'page' | 'code'
  path: string
  line: number
}

export interface CodebaseSearchHit {
  /** Relative to the index root, forward slashes. */
  path: string
  startLine: number
  endLine: number
  score: number
  /** Symbols defined in this chunk. */
  symbols: string[]
  text: string
  /** Where the other half of the hit's package, type, page or code file is, when the index has it. */
  related?: RelatedHalf[]
}

export interface CodebaseSearchResult {
  hits: CodebaseSearchHit[]
  /** Further matching files that did not fit. */
  otherFiles: string[]
  /** The query terms the search used. */
  terms: string[]
}

export interface CodebaseSearchOptions {
  maxHits?: number
  maxChars?: number
  maxHitsPerFile?: number
}

export interface CodebaseSymbolMatch {
  name: string
  kind: SymbolKind
  path: string
  line: number
  /** The table of a trigger, the package of a procedure (`CodeSymbol.of`). */
  of?: string
  half?: 'spec' | 'body'
}

/** A file of the folder's repository, as Git lists it (`git ls-tree -r -l`; no submodule, no symbolic link). */
export interface TrackedFile {
  /** Relative to the root, forward slashes. */
  path: string
  size: number | null
}

export interface CodebaseIndexLogger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
}

export interface CodebaseIndexOptions {
  limits?: Partial<WalkLimits>
  /** Folder for the persisted index; null keeps it in memory only. */
  cacheDir?: string | null
  /** Watch the folder for changes (default true). */
  watch?: boolean
  watchDebounceMs?: number
  logger?: CodebaseIndexLogger
  /** The folder holds a commit's files and nothing else (the hosted index's worktree): no `.gitignore` applies. */
  tracked?: boolean
  /** What the project says of the folder's code (`setCodeRules` changes it). */
  codeRules?: CodeRules
}

interface ChunkData {
  start: number
  end: number
  /** Number of terms (with repeats). */
  length: number
  /** Sorted ascending. */
  termIds: Uint32Array
  tfs: Uint16Array
}

interface FileData {
  rel: string
  size: number
  mtimeMs: number
  symbols: CodeSymbol[]
  chunks: ChunkData[]
  pathTermIds: Set<number>
  /** Conditions and forms, whose names are sentences: the terms of each, with the names of a form's fields. */
  worded: Map<CodeSymbol, ReadonlySet<number>>
}

/** What the content of a file said, and the file it was read of. */
interface FoundContent {
  reason: ContentReason
  size: number
  mtimeMs: number
}

type PersistedSymbol = [string, SymbolKind, number] | [string, SymbolKind, number, Pick<CodeSymbol, 'of' | 'half' | 'schema' | 'codeFile' | 'fields'>]

interface PersistedIndex {
  version: number
  root: string
  truncated: boolean
  terms: string[]
  /** Files that were read and are generated or no text: path, reason, size, modification time. */
  g: Array<[string, ContentReason, number, number]>
  files: Array<{
    p: string
    s: number
    m: number
    y: PersistedSymbol[]
    c: Array<[number, number, number, number[], number[]]>
  }>
}

const NOOP_LOGGER: CodebaseIndexLogger = { info: () => {}, warn: () => {} }

/** A symbol as a hit names it. */
const symbolLabel = (s: CodeSymbol): string => {
  if (s.kind === 'trigger' && s.of) return `${s.name} on ${s.of}`
  if (s.kind === 'form') return `form ${s.name}`
  // `unless …` and `disabled when …` say it themselves
  return s.kind === 'condition' && !/^(?:unless|disabled when|readonly when) /.test(s.name) ? `if ${s.name}` : s.name
}

const yieldToEventLoop = () => new Promise<void>(resolve => setImmediate(resolve))

/** File name of a root's persisted index inside the cache folder. */
export function indexCacheFileName(root: string): string {
  return `${createHash('sha1').update(root).digest('hex').slice(0, 20)}.json`
}

/** What identifies a package or type whatever its half: its kind and its name, in no case. */
const halfKey = (symbol: CodeSymbol): string => `${symbol.kind}:${symbol.name.toLowerCase()}`

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** The base names, in no case, of the files that can hold the code of a page; none for any other file. */
function pageNames(file: FileData): Set<string> {
  return new Set(isDotnetPage(file.rel) ? codeFilesOf(file.rel, codeFileIn(file)).map(path => baseName(path).toLowerCase()) : [])
}
const codeFileIn = (page: FileData): string | undefined => page.symbols.find(s => s.codeFile !== undefined)?.codeFile

/** How many folders two paths share from the root. */
function sharedFolders(a: string, b: string): number {
  const [one, two] = [a.split('/'), b.split('/')]
  let n = 0
  while (n < one.length - 1 && n < two.length - 1 && one[n] === two[n]) n++
  return n
}

function lowerBound(array: Uint32Array, value: number): number {
  let lo = 0
  let hi = array.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (array[mid]! < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

export class CodebaseIndex {
  readonly root: string
  private readonly limits: WalkLimits
  private readonly cacheDir: string | null
  private readonly watchEnabled: boolean
  private readonly watchDebounceMs: number
  private readonly logger: CodebaseIndexLogger
  private readonly ignores: IgnoreRules | null
  private readonly tracked: boolean
  private codeRules: CodeRules
  /** The rules of the folder as it was listed last; null before the first list. */
  private rules: RepositoryRules | null = null

  // Term dictionary
  private readonly termIds = new Map<string, number>()
  private readonly terms: string[] = []
  /** Chunk-level document frequency per term id. */
  private readonly df = new Map<number, number>()

  private readonly files = new Map<string, FileData>()
  /** Files whose content says that they are generated or no text. The index takes a generated one when it counts. */
  private readonly found = new Map<string, FoundContent>()
  /** The files that hold a half of a package or type, by `halfKey`. */
  private readonly halves = new Map<string, Set<FileData>>()
  /** .NET's code files by their path, and the pages by the base name of each file that can hold their code; no case. */
  private readonly codeFiles = new Map<string, FileData>()
  private readonly pages = new Map<string, Set<FileData>>()
  private chunkCount = 0
  private totalChunkLength = 0
  private symbolCount = 0

  private state: CodebaseIndexState = 'idle'
  private error: string | undefined
  private truncated = false
  private updatedAt: number | undefined
  private lastFullCheck = 0

  private queue: Promise<void> = Promise.resolve()
  private readyPromise: Promise<void> | null = null
  private watcher: TreeWatcher | null = null
  private watching = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private catchUpTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private reads = 0

  constructor(root: string, options: CodebaseIndexOptions = {}) {
    this.root = root
    this.limits = { ...DEFAULT_WALK_LIMITS, ...options.limits }
    this.cacheDir = options.cacheDir ?? null
    this.watchEnabled = options.watch ?? true
    this.watchDebounceMs = options.watchDebounceMs ?? 250
    this.logger = options.logger ?? NOOP_LOGGER
    this.tracked = options.tracked ?? false
    this.codeRules = options.codeRules ?? NO_CODE_RULES
    this.ignores = this.tracked ? null : new IgnoreRules(root)
  }

  // ==========================================================================
  // Public API
  // ==========================================================================

  status(): CodebaseIndexStatus {
    return {
      root: this.root,
      state: this.state,
      fileCount: this.files.size,
      chunkCount: this.chunkCount,
      symbolCount: this.symbolCount,
      truncated: this.truncated,
      watching: this.watching,
      ...(this.updatedAt ? { updatedAt: this.updatedAt } : {}),
      ...(this.error ? { error: this.error } : {}),
    }
  }

  /** Builds the index (from the persisted copy when there is one) once; later calls reuse it. */
  ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.enqueue(() => this.initialBuild())
      this.readyPromise.catch(() => {
        // Let a later call retry after a failure.
        this.readyPromise = null
      })
    }
    return this.readyPromise
  }

  /** Re-walks the folder and re-indexes whatever changed (also picks up `.gitignore` edits). */
  refresh(): Promise<void> {
    return this.enqueue(async () => {
      await this.reconcile()
    })
  }

  /**
   * What the project says of the folder's code from now on; returns whether that is new. The next `refresh` applies it:
   * files that stay in the index are not read again.
   */
  setCodeRules(rules: CodeRules): boolean {
    if (JSON.stringify([rules.choices, rules.off === true]) === JSON.stringify([this.codeRules.choices, this.codeRules.off === true])) return false
    this.codeRules = rules
    return true
  }

  /** Re-indexes the given paths (relative to the root). Used by the watcher and by tests. */
  applyChanges(relPaths: readonly string[]): Promise<void> {
    return this.enqueue(() => this.processChanges(relPaths))
  }

  /**
   * Re-reads every file (also picks up ignore file edits), keeping each file's old entry until its new one is in:
   * a rebuild that fails part way still answers searches from the files it did not reach (SAG-07's Rebuild index).
   */
  rebuild(): Promise<void> {
    return this.enqueue(async () => {
      this.ignores?.clear()
      for (const file of this.files.values()) file.mtimeMs = -1
      this.found.clear()
      await this.reconcile()
    })
  }

  /** Waits until every queued change is in the index. */
  async settle(): Promise<void> {
    await this.queue
  }

  /** How many files this index has read to index them since it was made (the restart check of SAG-07 counts them). */
  get filesRead(): number {
    return this.reads
  }

  /**
   * Why the files of `tracked` (all files of the repository) that are not in the index were left out, counted by reason
   * and label (`RepositoryRules.verdict`), with what only this index knows: what the files' content said, and
   * `over_limit`. Names no path. Each file has one verdict, so `leftOut.files` and the files in the index add up to
   * `tracked`.
   */
  async leftOut(tracked: Iterable<TrackedFile>): Promise<LeftOut> {
    const counter = new LeftOutCounter()
    let seen = 0
    for (const file of tracked) {
      if (++seen % 2000 === 0) await yieldToEventLoop()
      if (this.files.has(file.path)) continue
      const said = this.rules?.verdict(file.path, file.size)
      if (said && said.verdict !== 'indexed') {
        counter.add(said.verdict, said.label)
        continue
      }
      // Counted by everything but its content, and still not in the index: that content, the file limit, or a checkout
      // larger than Git's blob (LFS)
      const content = this.found.get(file.path)?.reason
      counter.add(content ?? (this.truncated ? 'over_limit' : 'too_large'), isEncodedBy(file.path, content) ? WRAPPED_LABEL : content === 'unknown_type' ? leftOutLabel(file.path, content) : null)
    }
    return counter.result()
  }

  /**
   * What only this index can say of the files of `tracked`, for platform-api, which counts from the host's list
   * (`contentFactsOf`): the generated and the binary ones by their content, and those whose checkout is over the size
   * limit while Git's blob is not. At most `max` rows.
   */
  contentReport(tracked: readonly TrackedFile[], max: number): { report: ContentReport; cut: boolean } {
    const found = new Map<string, ContentReason>()
    for (const file of tracked) {
      const known = this.found.get(file.path)?.reason
      if (known) found.set(file.path, known)
      else if (!this.truncated && !this.files.has(file.path) && this.rules?.verdict(file.path, file.size).verdict === 'indexed') found.set(file.path, 'too_large')
    }
    return contentReportOf(found, tracked.map(f => f.path), max)
  }

  async search(query: string, options: CodebaseSearchOptions = {}): Promise<CodebaseSearchResult> {
    await this.ensureReady()
    if (!this.watching && Date.now() - this.lastFullCheck > STALE_CHECK_MS) {
      await this.refresh()
    }
    // Changes the watcher has seen go in now, not after its batch window
    this.watcher?.flush()
    await this.settle()
    return this.runSearch(query, options)
  }

  /**
   * Searches the index as it is now, without waiting for its first build or for queued changes (SAG-07: a search
   * that waited long enough answers from what is there and says it may be stale).
   */
  searchNow(query: string, options: CodebaseSearchOptions = {}): Promise<CodebaseSearchResult> {
    return this.runSearch(query, options)
  }

  async searchSymbols(text: string, limit = 20): Promise<CodebaseSymbolMatch[]> {
    await this.ensureReady()
    this.watcher?.flush()
    await this.settle()
    const needle = text.trim().toLowerCase()
    const scored: Array<{ match: CodebaseSymbolMatch; score: number }> = []
    for (const file of this.files.values()) {
      for (const symbol of file.symbols) {
        if (symbol.kind === 'heading') continue
        const name = symbol.name.toLowerCase()
        const of = symbol.of?.toLowerCase()
        let score = 0
        if (!needle) score = 1
        else if (name === needle) score = 4
        else if (name.startsWith(needle)) score = 3
        else if (name.includes(needle)) score = 2
        // `payroll.net_salary`; and a trigger by its table
        else if (of !== undefined && symbol.kind !== 'trigger' && `${of}.${name}`.startsWith(needle)) score = `${of}.${name}` === needle ? 4 : 2
        else if (of !== undefined && symbol.kind === 'trigger' && of.startsWith(needle)) score = of === needle ? 2.5 : 1.5
        if (score > 0) {
          scored.push({
            match: { name: symbol.name, kind: symbol.kind, path: file.rel, line: symbol.line, ...(symbol.of ? { of: symbol.of } : {}), ...(symbol.half ? { half: symbol.half } : {}) },
            score,
          })
        }
      }
    }
    scored.sort((a, b) => b.score - a.score || a.match.name.length - b.match.name.length || a.match.path.localeCompare(b.match.path))
    return scored.slice(0, limit).map(s => s.match)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.catchUpTimer) clearTimeout(this.catchUpTimer)
    this.catchUpTimer = null
    this.watcher?.close()
    this.watcher = null
    this.watching = false
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      void this.save()
    }
  }

  // ==========================================================================
  // Building and updating
  // ==========================================================================

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(() => (this.disposed ? undefined : task()))
    // Keep the queue alive after a failure
    this.queue = run.catch(err => {
      this.logger.warn('[codebase-index] task failed:', err instanceof Error ? err.message : String(err))
    })
    return run
  }

  private setState(state: CodebaseIndexState, error?: string): void {
    this.state = state
    this.error = error
  }

  private async initialBuild(): Promise<void> {
    const started = Date.now()
    let dirs: string[] = []
    this.setState('indexing')
    try {
      const info = await stat(this.root)
      if (!info.isDirectory()) throw new Error(`Not a folder: ${this.root}`)
      await this.load()
      dirs = (await this.reconcile()).dirs
      this.setState('ready')
      this.logger.info(`[codebase-index] ${this.root}: ${this.files.size} files, ${this.chunkCount} chunks, ${this.symbolCount} symbols in ${Date.now() - started} ms`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.setState('error', message)
      throw err
    }
    if (this.watchEnabled && !this.disposed) this.startWatching(dirs)
  }

  /** Walks the tree and brings the index in line with it (new, changed and deleted files). */
  private async reconcile(): Promise<{ dirs: string[] }> {
    const walk = await walkIndexableFiles(this.root, this.ignores, this.limits, this.codeRules)
    this.truncated = walk.truncated
    this.rules = walk.rules
    const seen = new Set<string>()
    let changed = 0
    let processed = 0
    for (const file of walk.files) {
      seen.add(file.rel)
      if (this.upToDate(file)) continue
      await this.indexFile(file)
      changed++
      if (++processed % 25 === 0) await yieldToEventLoop()
    }
    for (const rel of [...this.files.keys()]) {
      if (!seen.has(rel)) {
        this.removeFile(rel)
        changed++
      }
    }
    for (const rel of this.found.keys()) if (!seen.has(rel)) this.found.delete(rel)
    this.lastFullCheck = Date.now()
    if (changed > 0) this.touched()
    // The watcher learns about folders that appeared since it started
    for (const dir of walk.dirs) this.watcher?.addDir(dir)
    return { dirs: walk.dirs }
  }

  /** Whether the index holds what this file says now: its text, or that its content is none of the repository's code. */
  private upToDate(file: WalkedFile): boolean {
    const known = this.found.get(file.rel)
    if (known && (known.size !== file.size || known.mtimeMs !== file.mtimeMs)) return false
    if (known && !this.takes(file.rel, known.reason)) return !this.files.has(file.rel)
    const existing = this.files.get(file.rel)
    return existing !== undefined && existing.size === file.size && existing.mtimeMs === file.mtimeMs
  }

  /**
   * Whether a file with this content is indexed all the same: a generated one that someone said counts. Saying so does
   * not make encoded code readable: that counts only with the rules off, as every readable type then does.
   */
  private takes(rel: string, content: ContentReason): boolean {
    if (content !== 'generated') return false
    return isEncodedBy(rel, content) ? this.codeRules.off === true : this.rules?.asksHeader(rel) === false
  }

  private startWatching(walkedDirs: string[]): void {
    const watcher = new TreeWatcher(
      this.root,
      relPaths => void this.applyChanges(relPaths),
      error => {
        this.logger.warn(`[codebase-index] watcher stopped for ${this.root}: ${error.message}; the index re-checks files before each search`)
        this.watching = false
        this.watcher = null
      },
      { debounceMs: this.watchDebounceMs },
    )
    this.watcher = watcher
    // Linux watches each walked (not ignored) folder
    this.watching = watcher.start(watcher.usesRecursiveWatcher ? [] : walkedDirs)
    if (!this.watching) return
    // A file changed while the first walk ran, or before the watcher reported anything (macOS FSEvents
    // starts a moment after fs.watch returns: a macOS runner missed two new files for 5 s), would stay
    // stale until it changed again, so the tree is checked once more
    this.catchUpTimer = setTimeout(() => {
      this.catchUpTimer = null
      if (!this.disposed && this.watcher === watcher) void this.refresh()
    }, WATCH_CATCH_UP_MS)
    this.catchUpTimer.unref?.()
  }

  private async processChanges(relPaths: readonly string[]): Promise<void> {
    let needsFullCheck = this.rules === null
    let changed = false
    for (const raw of new Set(relPaths)) {
      const rel = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      if (!rel) {
        needsFullCheck = true
        continue
      }
      if (rel === CODE_GRAPH_WORK_FOLDER || rel.startsWith(`${CODE_GRAPH_WORK_FOLDER}/`)) continue
      const base = rel.slice(rel.lastIndexOf('/') + 1)
      if (this.ignores && (base === '.gitignore' || rel === '.git/info/exclude')) {
        this.ignores.clear()
        needsFullCheck = true
        continue
      }
      if (rel === '.git' || rel.startsWith('.git/')) continue
      // A full check reads the whole tree: the other changes of the batch are in it
      if (needsFullCheck) continue
      const rules = this.rules!

      let info: import('node:fs').Stats | null = null
      try {
        info = await stat(join(this.root, rel))
      } catch {
        info = null
      }

      if (!info) {
        // Deleted: a file, or a folder with files under it
        if (rules.isSign(rel, this.tracked)) needsFullCheck = true
        const prefix = `${rel}/`
        for (const key of [...this.files.keys()]) {
          if (key !== rel && !key.startsWith(prefix)) continue
          this.removeFile(key)
          changed = true
          if (rules.isSign(key, this.tracked)) needsFullCheck = true
        }
        for (const key of [...this.found.keys()]) if (key === rel || key.startsWith(prefix)) this.found.delete(key)
        this.watcher?.removeDir(rel)
        continue
      }

      if (info.isDirectory()) {
        // A folder appeared (or was renamed in): its files can change what the folders around them are
        if (!(await this.ignores?.isIgnored(rel, true)) && !rules.leavesOutFolder(rel)) needsFullCheck = true
        continue
      }

      if (!info.isFile()) continue
      const existing = this.files.get(rel)
      const known = existing !== undefined || this.found.has(rel)
      const ignored = (await this.ignores?.isIgnored(rel, false)) === true
      // A rule file says something new each time; another sign only when it comes (or goes, above)
      if (!ignored && (rules.isSign(rel, this.tracked) && !known)) {
        needsFullCheck = true
        continue
      }
      if (ignored || info.size > this.limits.maxFileBytes || rules.verdict(rel, info.size).verdict !== 'indexed') {
        this.found.delete(rel)
        if (existing) {
          this.removeFile(rel)
          changed = true
        }
        continue
      }
      const file = { rel, size: info.size, mtimeMs: info.mtimeMs }
      if (this.upToDate(file)) continue
      if (!known && this.files.size >= this.limits.maxFiles) {
        this.truncated = true
        continue
      }
      await this.indexFile(file)
      changed = true
    }
    if (needsFullCheck) await this.reconcile()
    else if (changed) this.touched()
  }

  private touched(): void {
    this.updatedAt = Date.now()
    this.scheduleSave()
  }

  private termId(term: string): number {
    let id = this.termIds.get(term)
    if (id === undefined) {
      id = this.terms.length
      this.terms.push(term)
      this.termIds.set(term, id)
    }
    return id
  }

  private async indexFile(file: WalkedFile): Promise<void> {
    let buffer: Buffer
    this.reads++
    try {
      buffer = await readFile(join(this.root, file.rel))
    } catch {
      this.removeFile(file.rel)
      return
    }
    const lines = looksLikeText(buffer) ? buffer.toString('utf8').split(/\r?\n/) : null
    const database = isDatabaseCode(file.rel)
    const generated = lines !== null && (saysGenerated(file.rel, lines) || (database && isEncodedFile(lines)))
    const otherType = lines !== null && fileExtension(file.rel) === 'vm' && !isVelocity(lines)
    const content: ContentReason | null = lines === null ? 'binary' : otherType ? 'unknown_type' : generated ? 'generated' : null
    if (content) this.found.set(file.rel, { reason: content, size: file.size, mtimeMs: file.mtimeMs })
    else this.found.delete(file.rel)
    if (lines === null || (content && !this.takes(file.rel, content))) {
      this.removeFile(file.rel)
      return
    }
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop() // trailing newline
    const symbols = extractSymbols(file.rel, lines)
    const readable = readableFile(file.rel, lines)
    const chunks: ChunkData[] = []
    for (const range of chunkLines(lines.length, symbols)) {
      const counts = new Map<number, number>()
      let length = 0
      for (let i = range.start - 1; i < range.end; i++) {
        const line = readable[i]
        if (line == null || line.length > 2000) continue // encoded, minified or data lines
        for (const term of tokenize(line)) {
          const id = this.termId(term)
          counts.set(id, (counts.get(id) ?? 0) + 1)
          length++
        }
      }
      if (length === 0) continue
      const ids = [...counts.keys()].sort((a, b) => a - b)
      chunks.push({
        start: range.start,
        end: range.end,
        length,
        termIds: Uint32Array.from(ids),
        tfs: Uint16Array.from(ids.map(id => Math.min(counts.get(id)!, 65535))),
      })
    }
    this.removeFile(file.rel)
    this.addFile({
      rel: file.rel,
      size: file.size,
      mtimeMs: file.mtimeMs,
      symbols,
      chunks,
      pathTermIds: new Set(pathTerms(file.rel).map(t => this.termId(t))),
      worded: this.wordedOf(symbols),
    })
  }

  private wordedOf(symbols: readonly CodeSymbol[]): FileData['worded'] {
    const out: FileData['worded'] = new Map()
    for (const s of symbols) {
      if (s.kind === 'condition' || s.kind === 'form') out.set(s, new Set(tokenize([s.name, ...(s.fields ?? [])].join(' ')).map(t => this.termId(t))))
    }
    return out
  }

  private addFile(data: FileData): void {
    this.files.set(data.rel, data)
    this.symbolCount += data.symbols.length
    for (const symbol of data.symbols) {
      if (!symbol.half) continue
      const key = halfKey(symbol)
      const held = this.halves.get(key)
      if (held) held.add(data)
      else this.halves.set(key, new Set([data]))
    }
    if (/\.(?:cs|vb)$/i.test(data.rel)) this.codeFiles.set(data.rel.toLowerCase(), data)
    for (const name of pageNames(data)) {
      const held = this.pages.get(name)
      if (held) held.add(data)
      else this.pages.set(name, new Set([data]))
    }
    for (const chunk of data.chunks) {
      this.chunkCount++
      this.totalChunkLength += chunk.length
      for (const id of chunk.termIds) this.df.set(id, (this.df.get(id) ?? 0) + 1)
    }
  }

  private removeFile(rel: string): void {
    const data = this.files.get(rel)
    if (!data) return
    this.files.delete(rel)
    this.symbolCount -= data.symbols.length
    for (const symbol of data.symbols) {
      if (!symbol.half) continue
      const held = this.halves.get(halfKey(symbol))
      held?.delete(data)
      if (held?.size === 0) this.halves.delete(halfKey(symbol))
    }
    if (this.codeFiles.get(rel.toLowerCase()) === data) this.codeFiles.delete(rel.toLowerCase())
    for (const name of pageNames(data)) {
      const held = this.pages.get(name)
      held?.delete(data)
      if (held?.size === 0) this.pages.delete(name)
    }
    for (const chunk of data.chunks) {
      this.chunkCount--
      this.totalChunkLength -= chunk.length
      for (const id of chunk.termIds) {
        const n = (this.df.get(id) ?? 1) - 1
        if (n <= 0) this.df.delete(id)
        else this.df.set(id, n)
      }
    }
  }

  // ==========================================================================
  // Search
  // ==========================================================================

  private idf(id: number): number {
    const n = this.df.get(id) ?? 0
    return Math.log(1 + (this.chunkCount - n + 0.5) / (n + 0.5))
  }

  private async runSearch(query: string, options: CodebaseSearchOptions): Promise<CodebaseSearchResult> {
    const maxHits = options.maxHits ?? 8
    const maxChars = options.maxChars ?? 24_000
    const maxPerFile = options.maxHitsPerFile ?? 2

    const terms = queryTerms(query).filter(t => this.termIds.has(t) && this.df.has(this.termIds.get(t)!))
    const identifiers = new Set(queryIdentifiers(query))
    if (terms.length === 0 && identifiers.size === 0) return { hits: [], otherFiles: [], terms: [] }

    const ids = terms.map(t => this.termIds.get(t)!)
    const idfs = ids.map(id => this.idf(id))
    const termSet = new Set(terms)
    const wantsTests = /\b(tests?|specs?|e2e)\b/i.test(query)
    const avgLength = this.chunkCount > 0 ? this.totalChunkLength / this.chunkCount : 1

    const candidates: Array<{ file: FileData; chunk: ChunkData; score: number }> = []
    for (const file of this.files.values()) {
      for (const chunk of file.chunks) {
        let score = 0
        let matched = 0
        for (let q = 0; q < ids.length; q++) {
          const pos = lowerBound(chunk.termIds, ids[q]!)
          if (pos >= chunk.termIds.length || chunk.termIds[pos] !== ids[q]) continue
          const tf = chunk.tfs[pos]!
          score += idfs[q]! * (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * chunk.length / avgLength))
          matched++
        }
        // Definitions named in the query
        const worded = new Set<number>()
        for (const symbol of file.symbols) {
          if (symbol.line < chunk.start || symbol.line > chunk.end) continue
          const name = symbol.name.toLowerCase()
          if (identifiers.has(name)) score += 15
          else if (termSet.has(name)) score += 2 * this.idf(this.termIds.get(name)!)
          const words = file.worded.get(symbol)
          if (words) for (let q = 0; q < ids.length; q++) if (words.has(ids[q]!)) worded.add(q)
          // a question about a table is one about its triggers too
          if (symbol.kind !== 'trigger' || symbol.of === undefined) continue
          const table = symbol.of.toLowerCase()
          if (identifiers.has(table)) score += 8
          else if (termSet.has(stem(table))) score += this.idf(this.termIds.get(stem(table))!)
        }
        // a page can ask for the same role at every button: each word counts once
        for (const q of worded) score += idfs[q]!
        if (score <= 0) continue
        // Path matches ("the mention parser" → src/mentions/…)
        for (let q = 0; q < ids.length; q++) {
          if (file.pathTermIds.has(ids[q]!)) score += 0.3 * idfs[q]!
        }
        if (ids.length > 0) score *= 0.5 + matched / ids.length
        // Prefer the code itself over its tests, unless the question is about tests
        if (!wantsTests && TEST_PATH_RE.test(file.rel)) score *= 0.8
        candidates.push({ file, chunk, score })
      }
    }
    candidates.sort((a, b) => b.score - a.score)

    const hits: CodebaseSearchHit[] = []
    const perFile = new Map<string, number>()
    const fileLines = new Map<string, readonly (string | null)[] | null>()
    let chars = 0
    let consumed = 0
    for (const candidate of candidates) {
      if (hits.length >= maxHits || chars >= maxChars) break
      consumed++
      const count = perFile.get(candidate.file.rel) ?? 0
      if (count >= maxPerFile) continue
      let lines = fileLines.get(candidate.file.rel)
      if (lines === undefined) {
        try {
          const read = (await readFile(join(this.root, candidate.file.rel), 'utf8')).split(/\r?\n/)
          lines = readableFile(candidate.file.rel, read)
        } catch {
          lines = null
        }
        fileLines.set(candidate.file.rel, lines)
      }
      if (!lines) continue
      const end = Math.min(candidate.chunk.end, lines.length)
      const slice = lines.slice(candidate.chunk.start - 1, end)
        .filter(line => line !== null)
        .map(line => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line))
      let text = redactSecretsInMarkup(slice.join('\n'))
      const budget = maxChars - chars
      if (text.length > budget) {
        if (budget < 400) break
        text = `${text.slice(0, budget)}\n…`
      }
      chars += text.length
      perFile.set(candidate.file.rel, count + 1)
      const related = [...this.relatedHalves(candidate.file, candidate.chunk), ...this.relatedFiles(candidate.file, candidate.chunk)]
      hits.push({
        path: candidate.file.rel,
        startLine: candidate.chunk.start,
        endLine: end,
        score: Math.round(candidate.score * 100) / 100,
        symbols: candidate.file.symbols
          .filter(s => s.line >= candidate.chunk.start && s.line <= candidate.chunk.end && s.kind !== 'heading')
          .map(symbolLabel)
          .filter((label, i, all) => all.indexOf(label) === i),
        text,
        ...(related.length > 0 ? { related } : {}),
      })
    }
    // Keep each file's chunks in line order, files in order of their best hit
    const fileOrder = new Map<string, number>()
    hits.forEach((hit, i) => {
      if (!fileOrder.has(hit.path)) fileOrder.set(hit.path, i)
    })
    hits.sort((a, b) => fileOrder.get(a.path)! - fileOrder.get(b.path)! || a.startLine - b.startLine)

    const included = new Set(hits.map(h => h.path))
    const otherFiles: string[] = []
    for (const candidate of candidates.slice(consumed)) {
      if (otherFiles.length >= 10) break
      if (included.has(candidate.file.rel) || otherFiles.includes(candidate.file.rel)) continue
      otherFiles.push(candidate.file.rel)
    }
    return { hits, otherFiles, terms }
  }

  /**
   * Where the packages and types that `chunk` shows have their other half. The nearest one: of the same schema where both
   * halves name one, then in the same file, then by the folders the paths share; several only where they are equally near.
   */
  private relatedHalves(file: FileData, chunk: ChunkData): RelatedHalf[] {
    if (this.halves.size === 0) return []
    const shown: CodeSymbol[] = []
    for (let i = file.symbols.length - 1; i >= 0; i--) {
      const symbol = file.symbols[i]!
      if (symbol.line > chunk.end) continue
      // a procedure or function of a unit; the unit itself is above it
      if (symbol.of !== undefined && symbol.kind !== 'trigger') continue
      if (symbol.half) shown.push(symbol)
      if (symbol.line <= chunk.start) break
    }
    const out: RelatedHalf[] = []
    for (const own of shown.reverse()) {
      const found: Array<{ at: RelatedHalf; near: number }> = []
      for (const other of this.halves.get(halfKey(own)) ?? []) {
        for (const symbol of other.symbols) {
          if (!symbol.half || symbol.half === own.half || halfKey(symbol) !== halfKey(own)) continue
          // already in the hit's own text
          if (other === file && symbol.line >= chunk.start && symbol.line <= chunk.end) continue
          const [a, b] = [own.schema?.toLowerCase(), symbol.schema?.toLowerCase()]
          if (a !== undefined && b !== undefined && a !== b) continue
          const near = (a !== undefined && a === b ? 10_000 : 0) + (other === file ? 5_000 : sharedFolders(file.rel, other.rel))
          found.push({ at: { name: symbol.name, half: symbol.half, path: other.rel, line: symbol.line }, near })
        }
      }
      const nearest = Math.max(0, ...found.map(f => f.near))
      for (const { at } of found.filter(f => f.near === nearest).sort((x, y) => (x.at.path < y.at.path ? -1 : x.at.path > y.at.path ? 1 : x.at.line - y.at.line))) {
        if (out.length < MAX_RELATED && !out.some(o => o.path === at.path && o.line === at.line)) out.push(at)
      }
    }
    return out
  }

  /** The code file of a page that `chunk` is in, or the pages of a code file, at the routine or control both name. */
  private relatedFiles(file: FileData, chunk: ChunkData): RelatedHalf[] {
    const page = isDotnetPage(file.rel)
    const others = page ? [this.codeFileOf(file)] : [...(this.pages.get(baseName(file.rel).toLowerCase()) ?? [])].filter(p => this.codeFileOf(p) === file)
    // a routine before a control: the page names both, the code file defines the routine
    const shown = file.symbols
      .filter(s => s.line >= chunk.start && s.line <= chunk.end && s.kind !== 'class')
      .sort((a, b) => Number(a.kind === 'control') - Number(b.kind === 'control'))
      .map(s => s.name.toLowerCase())
    return others
      .filter(other => other !== undefined)
      .sort((a, b) => (a.rel < b.rel ? -1 : 1))
      .slice(0, MAX_RELATED)
      .map(other => {
        const named = new Map([...other.symbols].reverse().filter(s => s.kind !== 'class').map(s => [s.name.toLowerCase(), s] as const))
        const both = shown.find(name => named.has(name))
        const at = both === undefined ? other.symbols.find(s => s.kind === 'class') : named.get(both)
        return { name: baseName(file.rel), half: page ? 'code' as const : 'page' as const, path: other.rel, line: at?.line ?? 1 }
      })
  }

  private codeFileOf(page: FileData): FileData | undefined {
    for (const path of codeFilesOf(page.rel, codeFileIn(page))) {
      const file = this.codeFiles.get(path.toLowerCase())
      if (file && file !== page) return file
    }
    return undefined
  }

  // ==========================================================================
  // Persistence
  // ==========================================================================

  private cachePath(): string | null {
    return this.cacheDir ? join(this.cacheDir, indexCacheFileName(this.root)) : null
  }

  private scheduleSave(): void {
    if (!this.cacheDir || this.disposed) return
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.save()
    }, 5000)
    this.saveTimer.unref?.()
  }

  /** Writes the index to the cache folder now (compacting the term dictionary). */
  async save(): Promise<void> {
    const path = this.cachePath()
    if (!path) return
    const remap = new Map<number, number>()
    const terms: string[] = []
    const mapId = (id: number) => {
      let next = remap.get(id)
      if (next === undefined) {
        next = terms.length
        terms.push(this.terms[id]!)
        remap.set(id, next)
      }
      return next
    }
    const data: PersistedIndex = {
      version: INDEX_FORMAT_VERSION,
      root: this.root,
      truncated: this.truncated,
      terms,
      g: [...this.found].map(([rel, f]) => [rel, f.reason, f.size, f.mtimeMs] as [string, ContentReason, number, number]),
      files: [...this.files.values()].map(file => ({
        p: file.rel,
        s: file.size,
        m: file.mtimeMs,
        y: file.symbols.map((s): PersistedSymbol => {
          const { name, kind, line, ...more } = s
          return Object.keys(more).length > 0 ? [name, kind, line, more] : [name, kind, line]
        }),
        c: file.chunks.map(chunk => {
          // Remapped ids must stay sorted for binary search
          const pairs = [...chunk.termIds].map((id, i) => [mapId(id), chunk.tfs[i]!] as const).sort((a, b) => a[0] - b[0])
          return [chunk.start, chunk.end, chunk.length, pairs.map(p => p[0]), pairs.map(p => p[1])] as [number, number, number, number[], number[]]
        }),
      })),
    }
    try {
      await mkdir(this.cacheDir!, { recursive: true })
      const tmp = `${path}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify(data))
      await rename(tmp, path)
    } catch (err) {
      this.logger.warn('[codebase-index] could not save index:', err instanceof Error ? err.message : String(err))
    }
  }

  private async load(): Promise<void> {
    const path = this.cachePath()
    if (!path) return
    let data: PersistedIndex
    try {
      data = JSON.parse(await readFile(path, 'utf8')) as PersistedIndex
    } catch {
      return
    }
    if (data?.version !== INDEX_FORMAT_VERSION || data.root !== this.root || !Array.isArray(data.files) || !Array.isArray(data.terms)) return
    const idMap = data.terms.map(term => this.termId(term))
    for (const file of data.files) {
      const symbols = file.y.map(([name, kind, line, more]): CodeSymbol => ({ name, kind, line, ...more }))
      this.addFile({
        rel: file.p,
        size: file.s,
        mtimeMs: file.m,
        symbols,
        worded: this.wordedOf(symbols),
        chunks: file.c.map(([start, end, length, ids, tfs]) => {
          const pairs = ids.map((id, i) => [idMap[id]!, tfs[i]!] as const).sort((a, b) => a[0] - b[0])
          return {
            start,
            end,
            length,
            termIds: Uint32Array.from(pairs.map(p => p[0])),
            tfs: Uint16Array.from(pairs.map(p => p[1])),
          }
        }),
        pathTermIds: new Set(pathTerms(file.p).map(t => this.termId(t))),
      })
    }
    for (const [rel, reason, size, mtimeMs] of Array.isArray(data.g) ? data.g : []) this.found.set(rel, { reason, size, mtimeMs })
    this.truncated = !!data.truncated
    this.logger.info(`[codebase-index] loaded ${data.files.length} files for ${this.root} from cache`)
  }
}
