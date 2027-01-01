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
 * - persists to disk, so a restart re-reads only files that changed meanwhile,
 * - takes files as far as it has room (`IndexBudget`, `WalkLimits.maxFiles`): the folders the project named first
 *   (`IndexAreas.first`), then the ones nearest the root; a run can add the folders it works on (`IndexAreas.open`).
 *
 * Every mutation runs on one serial queue; a search waits for pending changes first.
 */

import { createHash } from 'node:crypto'
import { createReadStream, lstatSync } from 'node:fs'
import { mkdir, open, rename, rm, stat } from '../utils/guarded-fs-promises.ts'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { CODE_GRAPH_WORK_FOLDER } from '../code-graph/work-folder.ts'
import { redactSecretsInMarkup, redactSecretsInText } from '../utils/redaction.ts'
import { areaFinder } from './areas.ts'
import { charsetLabel, decodeSource, type Charset, type CodePage } from './charset.ts'
import { chunkLines } from './chunker.ts'
import { codeFilesOf, isDotnetPage } from './dotnet-symbols.ts'
import { canHoldDecisionTable, INDEXED_FILE_MAX_BYTES, LeftOutCounter, leftOutLabel, readsNamesOnly, type LeftOut } from './file-rules.ts'
import { fileTypeOf } from './file-types.ts'
import { canBeMember, isMainframeFile, languageIn, wordColumns } from './mainframe-code.ts'
import { Members } from './members.ts'
import { metadataPlatform, metadataWords } from './metadata-symbols.ts'
import { isPlatformFile } from './platform-code.ts'
import { LFS_POINTER_MAX_BYTES, lfsPointerOf } from './git-pointers.ts'
import { readableFile } from './readable.ts'
import { exportLanguageOf, readRules, rulesPieces, rulesSymbols, textOfFile, type RulesLanguage, type RulesPiece, type RulesText } from './readers/index.ts'
import { contentReportOf, isEncodedBy, LFS_LABEL, NO_CODE_RULES, saysGenerated, WRAPPED_LABEL, type CodeRules, type ContentReason, type ContentReport, type RepositoryRules } from './repository-rules.ts'
import { isEncodedFile } from './sql-symbols.ts'
import { extractSymbols, fileExtension, isDatabaseCode, isPhpFile, isReadByLine, type CodeSymbol, type SymbolKind } from './symbols.ts'
import { isVelocity } from './template-symbols.ts'
import { numbersOf, pathTerms, queryIdentifiers, queryTerms, stem, termsOfWord, tokenize, wordsOf } from './tokenize.ts'
import {
  DEFAULT_WALK_LIMITS,
  IgnoreRules,
  looksLikeText,
  walkedFile,
  walkIndexableFiles,
  type WalkLimits,
  type WalkedFile,
} from './walker.ts'
import { TreeWatcher } from './watcher.ts'
import { readProjectFile } from '../agent/core/project-files.ts'

/** Raised when what is read of a file changes (its symbols, its terms, what its first lines say), or the kept copy's form. */
export const INDEX_FORMAT_VERSION = 19
/** A file over this is read after the others, with a turn for the event loop after each `TURN_CHARS` of it (CIX-9). */
const LARGE_FILE_BYTES = INDEXED_FILE_MAX_BYTES
const TURN_CHARS = 200 * 1024
/** What a large file needs in memory at most for each byte of it, before it is read (measured, docs/cloud/code-index.md). */
const LARGE_FILE_NEEDS = 1
/** The kept copy is written and read in pieces of about this many characters. */
const SAVE_PIECE_CHARS = 1_000_000
const MAX_KEPT_WORDS = 20_000
export const BM25_K1 = 1.2
export const BM25_B = 0.75
const MAX_LINE_CHARS = 300
/** The same for a file that is shown in words: a line of it can be a row of a wide table. */
const RULES_LINE_CHARS = 2000
/** Without a working watcher, a search re-checks the tree at most this often. */
const STALE_CHECK_MS = 30_000
/** Once the watcher has started, the tree is checked once more after this long (`startWatching`). */
const WATCH_CATCH_UP_MS = 1_000
/** Most other halves named with a hit: a repository can keep a package once for each release. */
const MAX_RELATED = 3
export const TEST_PATH_RE = /(^|\/)(__tests__|tests?|spec|e2e)\/|\.(test|spec|e2e)\.[a-z]+$/i

export type CodebaseIndexState = 'idle' | 'indexing' | 'ready' | 'error'

export interface CodebaseIndexStatus {
  root: string
  state: CodebaseIndexState
  fileCount: number
  chunkCount: number
  symbolCount: number
  /** There is not room for every file: only the first ones are indexed, those of the areas before the others. */
  truncated: boolean
  /** The files that would be indexed if there were room for all of them. */
  fileTotal: number
  /** While the files are read: how many of them were looked at (HLP-4); absent before they are listed and once all are. */
  progress?: { done: number; total: number }
  /** The folders that come first, with how many of their files are indexed; absent when none were named. */
  areas?: IndexedArea[]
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
  /** The line of the file each of `symbols` is defined on, in their order; absent without any. */
  symbolLines?: number[]
  text: string
  /** The line of the file that each line of `text` is, where the passage leaves lines out (an embedded picture); absent where they follow on `startLine`. */
  textLines?: number[]
  /** The character set the file is in, as people write it; absent for UTF-8 (CIX-9). */
  charset?: string
  /**
   * The text is not the file's own: the file is one of this language (`BPMN`, `DMN`), and the passage says in words what
   * those lines of it hold (CIX-8).
   */
  inWords?: string
  /** Where the other half of the hit's package, type, page or code file is, when the index has it. */
  related?: RelatedHalf[]
  /** Only with `CodebaseSearchOptions.excerpt`: how many of the query's words the passage has, and the line that has one. */
  matched?: number
  line?: number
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
  /** Only files whose path passes. */
  only?: (path: string) => boolean
  /**
   * RPO-5.2: a hit's text is this many lines from the one before the first with a word of the query, and it says which
   * line that is and how many of the words its passage has. A file that is not on the disk is a hit without text.
   */
  excerpt?: number
}

/** What `searchKeptIndex` found, and how much of the repository the copy holds. */
export interface KeptIndexSearch extends CodebaseSearchResult {
  /** The files of the index, and whether there were more than it had room for. */
  files: number
  truncated: boolean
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

/** The folders of an index that has no room for all files. */
export interface IndexAreas {
  /** Taken before the others, in this order. */
  first: readonly string[]
  /** Added to what is taken, while a run works on them. */
  open: readonly string[]
}

export interface IndexedArea {
  folder: string
  /** A run works on it; else the project named it. */
  open?: true
  /** The files of it that belong in the index, and those that are in it. */
  files: number
  indexed: number
}

/** How much memory an index may use, as `indexMemory` reckons it. */
export interface IndexBudget {
  bytes: number
  /** On top of that for the folders of a run (`IndexAreas.open`). */
  openBytes: number
  /** So many files are indexed whatever they need. */
  minFiles: number
}

/** Another folder whose kept index says what most files of this one say (RPO-10: a release beside the default branch). */
export interface IndexStart {
  root: string
  /** Whether the file has the same content in both folders. */
  isSame: (rel: string) => boolean
}

export interface CodebaseIndexOptions {
  limits?: Partial<WalkLimits>
  /** The memory the index may use; without it only `limits.maxFiles` holds. `setBudget` changes it. */
  budget?: IndexBudget
  areas?: IndexAreas
  /** The computer has no memory left: the index stops where it is, and its next `refresh` goes on. */
  mustStop?: () => boolean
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
  /** What the index begins with when it has no copy of its own: the files that are the same there are not read again. */
  startFrom?: IndexStart
  /** Where a hit's text comes from; the folder's files without it. */
  read?: (rel: string) => Promise<Buffer | null>
}

interface ChunkData {
  start: number
  end: number
  /** Number of terms (with repeats). */
  length: number
  /** Its terms are at `from` to `to` of the file's `termIds` and `tfs`, sorted by their id. */
  from: number
  to: number
}

interface FileData {
  rel: string
  size: number
  mtimeMs: number
  symbols: CodeSymbol[]
  chunks: ChunkData[]
  /** The terms of all chunks and how often each is in its chunk, one array for the file: thousands of small ones cost more than what is in them. */
  termIds: Uint32Array
  tfs: Uint16Array
  pathTermIds: readonly number[]
  /** Conditions, forms and rules, whose names or texts are sentences: the terms of each, with the names of a form's fields; null without any. */
  worded: Map<CodeSymbol, ReadonlySet<number>> | null
  /** The character set it is in; absent for UTF-8. */
  charset?: Charset
  /** How it was read (`CodebaseIndex.reading`); absent for the usual way. */
  as?: string
  /** Its passages are those of its readable form (`rulesPieces`), one for each, in the same order. */
  inWords?: true
  /** The reader of its type could not read it: it is here as plain text. */
  damaged?: true
}

/** What the content of a file said, and the file it was read of. */
interface FoundContent {
  reason: Exclude<ContentReason, 'damaged' | 'member' | 'names_only'>
  size: number
  mtimeMs: number
  as?: string
}

export type PersistedSymbol = [string, SymbolKind, number] | [string, SymbolKind, number, Pick<CodeSymbol, 'of' | 'half' | 'schema' | 'codeFile' | 'fields' | 'text'>]

/** The first line of the kept copy; every other line is a `PersistedFile`. */
export interface PersistedHeader {
  version: number
  root: string
  truncated: boolean
  terms: string[]
  /** Files that were read and are generated or no text: path, reason, size, modification time, how it was read. */
  g: Array<[string, FoundContent['reason'], number, number, string?]>
  /** How many files follow. */
  files: number
  /** When the index last changed (ms since epoch): a program that starts with this copy still says it. */
  at?: number
}

export interface PersistedFile {
  p: string
  s: number
  m: number
  y: PersistedSymbol[]
  /** Start, end and length of each chunk, its term ids (each as the distance from the one before) and their counts. */
  c: Array<[number, number, number, number[], number[]]>
  e?: Charset
  a?: string
  w?: 1
  d?: 1
}

const NOOP_LOGGER: CodebaseIndexLogger = { info: () => {}, warn: () => {} }

/** A file as hits show it: its own lines, or those of its readable form with the passages they are in. */
type ShownFile = { lines: readonly (string | null)[]; words: readonly (string | null)[]; rules?: undefined } | { lines: readonly string[]; rules: RulesText; pieces: RulesPiece[] }

/** What people write as text themselves: a search shows that, and takes the rules in it as its symbols. */
const AS_WRITTEN: ReadonlySet<RulesLanguage> = new Set(['Drools', 'SAS'])

/** What a search shows of a file of rules instead of its text; undefined where it shows the text. */
const inWords = (read: ReturnType<typeof readRules>): RulesText | undefined =>
  read && 'rules' in read && !AS_WRITTEN.has(read.rules.language) && read.rules.entries.length > 0 ? read.rules : undefined

/** The lines of a readable form, with the credentials in them masked. */
const shownLines = (rules: RulesText): string[] => redactSecretsInText(rules.lines.map(l => l.text).join('\n')).split('\n')

/** Adds the terms of a passage to those of its file, sorted by their id, and says where they are. */
function keepCounts(counts: ReadonlyMap<number, number>, termIds: number[], tfs: number[]): { from: number; to: number } {
  const from = termIds.length
  for (const id of [...counts.keys()].sort((a, b) => a - b)) {
    termIds.push(id)
    tfs.push(Math.min(counts.get(id)!, 65535))
  }
  return { from, to: termIds.length }
}

/** A symbol as a hit names it. */
const symbolLabel = (s: CodeSymbol): string => {
  if (s.kind === 'trigger' && s.of) return `${s.name} on ${s.of}`
  if (s.kind === 'form') return `form ${s.name}`
  if (s.text !== undefined) return `${s.name}${s.of ? ` (${s.of})` : ''}: ${s.text}`
  // `unless …` and `disabled when …` say it themselves
  return s.kind === 'condition' && !/^(?:unless|disabled when|readonly when) /.test(s.name) ? `if ${s.name}` : s.name
}

/**
 * A copy of a piece of a file's text. A slice of a string keeps the whole string it was cut from, so without this the
 * index would hold the text of every file it read.
 */
const ownString = (piece: string): string => Buffer.from(piece, 'utf8').toString('utf8')

function ownSymbol(symbol: CodeSymbol): CodeSymbol {
  const own: CodeSymbol = { ...symbol, name: ownString(symbol.name) }
  if (symbol.of !== undefined) own.of = ownString(symbol.of)
  if (symbol.schema !== undefined) own.schema = ownString(symbol.schema)
  if (symbol.codeFile !== undefined) own.codeFile = ownString(symbol.codeFile)
  if (symbol.fields !== undefined) own.fields = symbol.fields.map(ownString)
  if (symbol.text !== undefined) own.text = ownString(symbol.text)
  return own
}

const NO_AREAS: IndexAreas = { first: [], open: [] }

/** What a term of the dictionary needs in memory; `bytesOf` has the rest. Both measured (docs/cloud/code-index.md). */
const TERM_BYTES = 200

/** What a file in the index needs in memory. */
function bytesOf(file: FileData): number {
  // a rule of a platform's configuration has a text, and the set of its words
  const texts = file.worded ? file.symbols.reduce((n, s) => (s.text === undefined ? n : n + s.text.length * 8), 0) : 0
  return 1_000 + file.chunks.length * 100 + file.symbols.length * 200 + file.termIds.length * 6 + texts
}

/** The lines of a text file, read in pieces. */
export async function* linesOf(path: string): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8')
  let rest = ''
  for await (const bytes of createReadStream(path, { highWaterMark: SAVE_PIECE_CHARS })) {
    const lines = (rest + decoder.write(bytes as Buffer)).split('\n')
    rest = lines.pop()!
    yield* lines
  }
  if (rest) yield rest
}

/** The first lines of a file for `saysGenerated`: a comment of COBOL can have a number in front of it. */
const headOf = (language: string, lines: readonly string[]): readonly string[] =>
  language === 'COBOL' ? wordColumns(language, lines.slice(0, 200)).map(line => line ?? '') : lines

const yieldToEventLoop = () => new Promise<void>(resolve => setImmediate(resolve))

/** What a file defines. A large one gives the event loop a turn after each piece, where its language can be read in pieces. */
async function symbolsOf(rel: string, lines: readonly string[], turn: (() => Promise<void>) | null): Promise<CodeSymbol[]> {
  if (!turn || !isReadByLine(rel)) {
    const all = extractSymbols(rel, lines).map(ownSymbol)
    await turn?.()
    return all
  }
  const out: CodeSymbol[] = []
  for (let from = 0, to = 0; from < lines.length; from = to) {
    for (let chars = 0; to < lines.length && chars < TURN_CHARS; to++) chars += lines[to]!.length + 1
    for (const symbol of extractSymbols(rel, lines.slice(from, to))) out.push(ownSymbol({ ...symbol, line: symbol.line + from }))
    await turn()
  }
  return out
}

/** File name of a root's persisted index inside the cache folder. */
export function indexCacheFileName(root: string): string {
  return `${createHash('sha1').update(root).digest('hex').slice(0, 20)}.json`
}

/**
 * RPO-5.2: searches the kept copy of the index of `root` without loading it: of the files that have a word of the query,
 * only what a hit needs is held, so an index of any size takes little memory. The files themselves need not be on the
 * disk. Null when there is no copy, or none that this version can read to its end.
 */
export async function searchKeptIndex(cacheDir: string, root: string, query: string, options: CodebaseSearchOptions = {}): Promise<KeptIndexSearch | null> {
  return new CodebaseIndex(root, { cacheDir, watch: false }).searchKept(query, options)
}

/** Part of an index that is kept in another form (`portable/`): some of its files, and what all of it says of the query's words. */
export interface IndexPart {
  /** Of their terms only those of the query, as places in `terms`. */
  files: readonly PersistedFile[]
  terms: readonly string[]
  /** In how many passages of the whole index each of `terms` is. */
  passages: readonly number[]
  chunkCount: number
  totalChunkLength: number
  /** The bytes of a file; null where they were not kept. */
  read(rel: string): Promise<Buffer | null>
  codeRules: Pick<CodeRules, 'codePage' | 'plainFiles'>
}

/** The search of the whole index, over the files that can be in its answer (`portable/read.ts` says which). */
export function searchIndexPart(part: IndexPart, query: string, options: CodebaseSearchOptions = {}): Promise<CodebaseSearchResult> {
  return new CodebaseIndex('', { cacheDir: null, watch: false, codeRules: { choices: [], ...part.codeRules }, read: rel => part.read(rel) }).searchPart(part, query, options)
}

/** The terms of a symbol whose name or text is a sentence (a condition, a form with its fields, a rule); null for any other. */
export function wordedTerms(symbol: Pick<CodeSymbol, 'kind' | 'name' | 'of' | 'fields' | 'text'>): ReadonlySet<string> | null {
  if (symbol.kind === 'condition' || symbol.kind === 'form') return new Set(tokenize([symbol.name, ...(symbol.fields ?? [])].join(' ')))
  return symbol.text === undefined ? null : textTerms(symbol)
}

/** The terms of a symbol with a text: of its name, its text and what it belongs to, numbers included. */
function textTerms(symbol: Pick<CodeSymbol, 'name' | 'of' | 'text'>): ReadonlySet<string> {
  const text = `${symbol.name} ${symbol.of ?? ''} ${symbol.text ?? ''}`
  return new Set([...tokenize(text), ...numbersOf(text)])
}

/** How well a symbol's name is the one that is looked for (in lower case); 0 when it is not. */
export function symbolScore(symbol: Pick<CodeSymbol, 'name' | 'kind' | 'of'>, needle: string): number {
  const name = symbol.name.toLowerCase()
  const of = symbol.of?.toLowerCase()
  if (!needle) return 1
  if (name === needle) return 4
  if (name.startsWith(needle)) return 3
  if (name.includes(needle)) return 2
  // `payroll.net_salary`; and a trigger by its table
  if (of !== undefined && symbol.kind !== 'trigger' && `${of}.${name}`.startsWith(needle)) return `${of}.${name}` === needle ? 4 : 2
  if (of !== undefined && symbol.kind === 'trigger' && of.startsWith(needle)) return of === needle ? 2.5 : 1.5
  return 0
}

/** What identifies a package or type whatever its half: its kind and its name, in no case. */
export const halfKey = (symbol: CodeSymbol): string => `${symbol.kind}:${symbol.name.toLowerCase()}`

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** The base names, in no case, of the files that can hold the code of a page; none for any other file. */
export function pageNames(file: Pick<FileData, 'rel' | 'symbols'>): Set<string> {
  return new Set(isDotnetPage(file.rel) ? codeFilesOf(file.rel, codeFileIn(file)).map(path => baseName(path).toLowerCase()) : [])
}
export const codeFileIn = (page: Pick<FileData, 'symbols'>): string | undefined => page.symbols.find(s => s.codeFile !== undefined)?.codeFile

/** How many folders two paths share from the root. */
function sharedFolders(a: string, b: string): number {
  const [one, two] = [a.split('/'), b.split('/')]
  let n = 0
  while (n < one.length - 1 && n < two.length - 1 && one[n] === two[n]) n++
  return n
}

/** The place of `value`, or of the first larger one, between `lo` and `hi` of `array`. */
function lowerBound(array: Uint32Array, value: number, lo: number, hi: number): number {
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
  private readonly startFrom: IndexStart | null
  private readonly readBytes: (rel: string) => Promise<Buffer | null>
  /** The rules of the folder as it was listed last; null before the first list. */
  private rules: RepositoryRules | null = null

  // Term dictionary
  private readonly termIds = new Map<string, number>()
  private readonly terms: string[] = []
  /** Chunk-level document frequency, by term id. */
  private df = new Uint32Array(1024)
  private readonly wordIds = new Map<string, readonly number[]>()

  private readonly files = new Map<string, FileData>()
  /** Files whose content says that they are generated or no text. The index takes a generated one when it counts. */
  private readonly found = new Map<string, FoundContent>()
  /** Which of the files whose names do not say what they are are mainframe code (CIX-6). */
  private readonly members: Members
  /** The files that hold a half of a package or type, by `halfKey`. */
  private readonly halves = new Map<string, Set<FileData>>()
  /** .NET's code files by their path, and the pages by the base name of each file that can hold their code; no case. */
  private readonly codeFiles = new Map<string, FileData>()
  private readonly pages = new Map<string, Set<FileData>>()
  private chunkCount = 0
  private totalChunkLength = 0
  private symbolCount = 0

  private budget: IndexBudget | null
  private areas: IndexAreas
  private readonly mustStop: () => boolean
  /** What the files in the index need, in bytes (`bytesOf`). */
  private heldBytes = 0
  /** How many files that belong in the index it had no room for; with a budget, also which (it can move them in). */
  private pastCount = 0
  /** How far the files are read; only while they are. */
  private progress: { done: number; total: number } | undefined
  private past: ReadonlySet<string> = new Set()
  private areaCounts: IndexedArea[] = []
  /** The last check ended before its last file, because the computer had no memory left. */
  private cutShort = false
  /** The folder holds more files or folders than are listed. */
  private listCut = false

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
    this.members = new Members(root)
    this.limits = { ...DEFAULT_WALK_LIMITS, ...options.limits }
    this.cacheDir = options.cacheDir ?? null
    this.watchEnabled = options.watch ?? true
    this.watchDebounceMs = options.watchDebounceMs ?? 250
    this.logger = options.logger ?? NOOP_LOGGER
    this.tracked = options.tracked ?? false
    this.codeRules = options.codeRules ?? NO_CODE_RULES
    this.startFrom = options.startFrom ?? null
    this.readBytes = options.read ?? (rel => readProjectFile(join(this.root, rel)))
    this.budget = options.budget ?? null
    this.areas = options.areas ?? NO_AREAS
    this.mustStop = options.mustStop ?? (() => false)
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
      fileTotal: this.files.size + this.pastCount,
      ...(this.progress ? { progress: { ...this.progress } } : {}),
      ...(this.areaCounts.length > 0 ? { areas: this.areaCounts.map(a => ({ ...a })) } : {}),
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
    const said = (r: CodeRules) => JSON.stringify([r.choices, r.off === true, r.codePage ?? null, r.plainFiles === true])
    if (said(rules) === said(this.codeRules)) return false
    this.codeRules = rules
    return true
  }

  /** The folders that come first from now on; returns whether they are new. The next `refresh` applies them, as above. */
  setAreas(areas: IndexAreas): boolean {
    if (JSON.stringify([areas.first, areas.open]) === JSON.stringify([this.areas.first, this.areas.open])) return false
    this.areas = areas
    return true
  }

  /**
   * The memory the index may use from now on; returns whether the next `refresh` has something to do about it: the index
   * needs more than that, or files that had no room before get some.
   */
  setBudget(budget: IndexBudget): boolean {
    const before = this.budget
    this.budget = budget
    if (before === null || (before.bytes === budget.bytes && before.openBytes === budget.openBytes && before.minFiles === budget.minFiles)) return false
    return this.pastCount > 0 || this.memoryBytes > budget.bytes
  }

  /** The last check ended early for want of memory: the next `refresh` goes on. */
  get isCutShort(): boolean {
    return this.cutShort
  }

  /** What the index needs in memory, as reckoned from what it holds. */
  get memoryBytes(): number {
    return this.heldBytes + this.terms.length * TERM_BYTES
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
      const held = this.files.get(file.path)
      if (held && (held.damaged || readsNamesOnly(file.path) || this.members.reasonOf(file.path) === 'names_only')) counter.addAsText(file.path)
      if (held) continue
      const said = this.rules?.verdict(file.path, file.size)
      if (said && said.verdict !== 'indexed') {
        counter.add(said.verdict, said.label)
        continue
      }
      // Counted by everything but its content, and still not in the index: that content, the file limit, or a checkout
      // larger than Git's blob (LFS)
      const content = this.found.get(file.path)?.reason
      if (content === 'pointer') counter.add('too_large', LFS_LABEL)
      else counter.add(content ?? (this.isPast(file.path) ? 'over_limit' : 'too_large'), isEncodedBy(file.path, content) ? WRAPPED_LABEL : content === 'unknown_type' ? leftOutLabel(file.path, content) : null)
    }
    return counter.result()
  }

  /**
   * What only this index can say of the files of `tracked`, for platform-api, which counts from the host's list
   * (`contentFactsOf`): the generated and the binary ones by their content, those whose checkout is over the size limit
   * while Git's blob is not, those that are read as plain text because they are damaged, and the members of a mainframe's
   * libraries. At most `max` rows.
   */
  contentReport(tracked: readonly TrackedFile[], max: number): { report: ContentReport; cut: boolean } {
    const found = new Map<string, ContentReason>()
    for (const file of tracked) {
      const known = this.found.get(file.path)?.reason
      if (known) found.set(file.path, known)
      else if (this.files.get(file.path)?.damaged) found.set(file.path, 'damaged')
      else if (!this.files.has(file.path) && !this.isPast(file.path) && this.rules?.verdict(file.path, file.size).verdict === 'indexed') found.set(file.path, 'too_large')
      else {
        const member = this.members.reasonOf(file.path)
        if (member && !this.codeRules.off) found.set(file.path, member)
      }
    }
    return contentReportOf(found, tracked.map(f => f.path), max)
  }

  /** Whether the index had no room for this file, or never got to its folder. */
  private isPast(path: string): boolean {
    return this.listCut || (this.budget ? this.past.has(path) : this.pastCount > 0)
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

  /** Whether the index holds this file (relative to the root, forward slashes). */
  has(path: string): boolean {
    return this.files.has(path)
  }

  async searchSymbols(text: string, limit = 20): Promise<CodebaseSymbolMatch[]> {
    await this.ensureReady()
    this.watcher?.flush()
    await this.settle()
    return this.symbolsNow(text, limit)
  }

  /** The same from the index as it is now, as `searchNow`. */
  symbolsNow(text: string, limit = 20, only?: (path: string) => boolean): CodebaseSymbolMatch[] {
    const needle = text.trim().toLowerCase()
    const scored: Array<{ match: CodebaseSymbolMatch; score: number }> = []
    for (const file of this.files.values()) {
      if (only && !only(file.rel)) continue
      for (const symbol of file.symbols) {
        if (symbol.kind === 'heading') continue
        const score = symbolScore(symbol, needle)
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
    const walk = await walkIndexableFiles(this.root, this.ignores, this.limits, this.codeRules, this.areas.first, this.members)
    this.rules = walk.rules
    this.listCut = walk.truncated
    const listed = new Set(walk.paths)
    let changed = 0
    for (const rel of [...this.files.keys()]) if (!listed.has(rel) && this.removeFile(rel)) changed++
    for (const rel of [...this.found.keys()]) if (!listed.has(rel)) this.found.delete(rel)
    try {
      changed += await this.take(walk.paths)
    } finally {
      this.progress = undefined
    }
    this.truncated = walk.truncated || this.pastCount > 0
    this.lastFullCheck = Date.now()
    if (changed > 0) this.touched()
    // The watcher learns about folders that appeared since it started
    for (const dir of walk.dirs) this.watcher?.addDir(dir)
    return { dirs: walk.dirs }
  }

  /**
   * Takes `paths` into the index in their order until there is no room, then those a run works on, and drops the rest.
   * What stays is not read again. While something new is read, what comes last goes first, so the index never needs more
   * than its budget on the way. Returns how many files came, changed or went.
   */
  private async take(paths: readonly string[]): Promise<number> {
    const open = this.areas.open.length > 0 ? areaFinder(this.areas.open) : null
    const isOpen = (rel: string) => open !== null && open(rel) < this.areas.open.length
    let changed = 0
    let looked = 0
    let read = 0
    let count = 0
    let bytes = 0
    /** The last file of `paths` that can still make room. */
    let last = paths.length - 1
    this.cutShort = false
    const progress = { done: 0, total: paths.length }
    this.progress = progress
    /** Large files that are read when all others are, so that these are found meanwhile; each keeps its place and its room. */
    const later: WalkedFile[] = []
    /** Brings one file in line, or puts it off; false when the computer has no memory left for it. */
    const bring = async (rel: string, i: number): Promise<boolean> => {
      const file = await walkedFile(this.root, rel, this.rules!.maxBytesOf(rel))
      if (++looked % 500 === 0) await yieldToEventLoop()
      if (!file) {
        this.found.delete(rel)
        if (this.removeFile(rel)) changed++
        progress.done++
        return true
      }
      if (this.upToDate(file)) {
        progress.done++
        return true
      }
      if (file.size > LARGE_FILE_BYTES) {
        later.push(file)
        return true
      }
      if (read % 25 === 0 && this.mustStop()) return false
      for (; last > i && this.isOverfull(); last--) if (!isOpen(paths[last]!) && this.removeFile(paths[last]!)) changed++
      await this.indexFile(file)
      changed++
      progress.done++
      if (++read % 25 === 0) await yieldToEventLoop()
      return true
    }

    let next = 0
    for (; next < paths.length && !this.isFull(count, bytes); next++) {
      if (!(await bring(paths[next]!, next))) {
        this.cutShort = true
        break
      }
      const needs = this.needsOf(paths[next]!, later)
      if (needs === null) continue
      count++
      bytes += needs
    }

    const past = new Set<string>()
    this.pastCount = 0
    let openBytes = 0
    for (let i = next; i < paths.length; i++) {
      const rel = paths[i]!
      if (!this.cutShort && isOpen(rel) && count < this.limits.maxFiles && openBytes < (this.budget?.openBytes ?? Number.POSITIVE_INFINITY)) {
        if (!(await bring(rel, i))) this.cutShort = true
        const needs = this.needsOf(rel, later)
        if (needs !== null) {
          count++
          openBytes += needs
          continue
        }
      } else if (!this.cutShort && this.removeFile(rel)) {
        changed++
      }
      // What its content left out is no file that had no room
      const known = this.found.get(rel)
      if (this.files.has(rel) || (known && !this.takes(rel, known.reason))) continue
      this.pastCount++
      if (this.budget) past.add(rel)
    }
    for (const file of later) {
      if (this.cutShort || this.mustStop()) {
        // what it held before stays until there is memory to read it again
        this.cutShort = true
        if (this.files.has(file.rel)) continue
        this.pastCount++
        if (this.budget) past.add(file.rel)
        continue
      }
      await this.indexFile(file)
      changed++
      progress.done++
    }
    this.past = past
    this.wordIds.clear()
    this.countAreas(paths)
    return changed
  }

  /** What the file at `rel` needs in memory, or is taken to need when it is the last one put off; null when it is neither. */
  private needsOf(rel: string, later: readonly WalkedFile[]): number | null {
    const put = later.at(-1)
    if (put?.rel === rel) return put.size * LARGE_FILE_NEEDS
    const held = this.files.get(rel)
    return held ? bytesOf(held) : null
  }

  /** Whether the index takes no more files, with `count` of them that need `bytes`. */
  private isFull(count: number, bytes: number): boolean {
    if (count >= this.limits.maxFiles) return true
    return this.budget !== null && count >= this.budget.minFiles && bytes + this.terms.length * TERM_BYTES >= this.budget.bytes
  }

  /** Whether files have to go before another one comes. */
  private isOverfull(): boolean {
    return this.budget !== null && this.files.size > this.budget.minFiles && this.memoryBytes >= this.budget.bytes + this.budget.openBytes
  }

  private countAreas(paths: readonly string[]): void {
    const counts: IndexedArea[] = [
      ...this.areas.first.map(folder => ({ folder, files: 0, indexed: 0 })),
      ...this.areas.open.map(folder => ({ folder, open: true as const, files: 0, indexed: 0 })),
    ]
    if (counts.length > 0) {
      const [first, open] = [areaFinder(this.areas.first), areaFinder(this.areas.open)]
      for (const rel of paths) {
        const indexed = this.files.has(rel)
        if (!indexed && !this.isPast(rel)) continue
        const at = [this.areas.first.length > 0 ? counts[first(rel)] : undefined, this.areas.open.length > 0 ? counts[this.areas.first.length + open(rel)] : undefined]
        at.forEach((area, k) => {
          // the place past the project's folders is the run's first one
          if (!area || (k === 0 && area.open)) return
          area.files++
          if (indexed) area.indexed++
        })
      }
    }
    // a run's folder that names no repository is told for each one: only where it is there is it an area
    this.areaCounts = counts.filter(area => !area.open || area.files > 0)
  }

  /** Whether the index holds what this file says now: its text, or that its content is none of the repository's code. */
  private upToDate(file: WalkedFile): boolean {
    const known = this.found.get(file.rel)
    if (known && (known.size !== file.size || known.mtimeMs !== file.mtimeMs || !this.isReadAsNow(known.as, known.reason === 'binary'))) return false
    if (known && !this.takes(file.rel, known.reason)) return !this.files.has(file.rel)
    const existing = this.files.get(file.rel)
    return existing !== undefined && existing.size === file.size && existing.mtimeMs === file.mtimeMs && this.isReadAsNow(existing.as, existing.charset !== undefined)
  }

  /** How files are read now: with a code page for those of a mainframe, all as UTF-8 (`plain`), or '' for the usual way. */
  private get reading(): string {
    return this.codeRules.plainFiles ? 'plain' : (this.codeRules.codePage ?? '')
  }

  /** The code page that mainframe files are read in now. */
  private get codePageNow(): CodePage | undefined {
    return this.codeRules.plainFiles ? undefined : this.codeRules.codePage
  }

  /** Whether a file that was read `as` is what it would be now. One in UTF-8 (`other` is false) is the same with any code page. */
  private isReadAsNow(as: string | undefined, other: boolean): boolean {
    return (as ?? '') === this.reading || (as !== 'plain' && !other)
  }

  /** The text of a file (`textOfFile`) and its character set; null when it is no text. */
  private textOf(rel: string, bytes: Buffer): { text: string; charset: Charset } | null {
    let charset: Charset = 'utf-8'
    const text = textOfFile(rel, bytes, () => {
      if (this.codeRules.plainFiles) return looksLikeText(bytes) ? bytes.toString('utf8') : null
      const read = decodeSource(bytes, this.codeRules.codePage)
      if (read) charset = read.charset
      return read && read.text
    })
    return text === null ? null : { text, charset }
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
    const large: WalkedFile[] = []
    const gone = new Set<string>()
    const there: Array<[rel: string, info: import('node:fs').Stats]> = []
    for (const raw of new Set(relPaths)) {
      const rel = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      if (!rel) {
        needsFullCheck = true
        continue
      }
      if (rel === CODE_GRAPH_WORK_FOLDER || rel.startsWith(`${CODE_GRAPH_WORK_FOLDER}/`)) continue
      const base = rel.slice(rel.lastIndexOf('/') + 1)
      if (this.ignores && (base === '.gitignore' || base === '.ignore' || rel === '.git/info/exclude')) {
        this.ignores.clear()
        needsFullCheck = true
        continue
      }
      if (rel === '.git' || rel.startsWith('.git/')) continue
      // A full check reads the whole tree: the other changes of the batch are in it
      if (needsFullCheck) continue
      try {
        there.push([rel, await stat(join(this.root, rel))])
      } catch {
        // Deleted: a file, or a folder with files under it
        gone.add(rel)
        // what had no room may have some now
        if (this.past.size > 0 || this.rules!.isSign(rel, this.tracked)) needsFullCheck = true
      }
    }
    if (gone.size > 0) {
      const place = areaFinder([...gone])
      const isGone = (rel: string) => place(rel) < gone.size
      this.watcher?.removeDirs(isGone)
      // One look at the files for all of them: a commit can take away tens of thousands. The full check does it by itself
      if (!needsFullCheck) {
        for (const key of this.files.keys()) {
          if (!isGone(key)) continue
          this.removeFile(key)
          changed = true
          if (this.rules!.isSign(key, this.tracked)) needsFullCheck = true
        }
        for (const key of this.found.keys()) if (isGone(key)) this.found.delete(key)
      }
    }
    for (const [rel, info] of there) {
      if (needsFullCheck) break
      const rules = this.rules!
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
      if (!ignored && canBeMember(rel) && rules.asksContent(rel)) await this.members.look(rel, this.codePageNow, info)
      if (ignored || rules.verdict(rel, info.size).verdict !== 'indexed') {
        this.found.delete(rel)
        if (existing) {
          this.removeFile(rel)
          changed = true
        }
        continue
      }
      const file = { rel, size: info.size, mtimeMs: info.mtimeMs }
      if (this.upToDate(file)) continue
      // It had no room before, and it changed: it still has none
      if (this.past.has(rel)) continue
      if (!known && (this.past.size > 0 || this.isFull(this.files.size, this.heldBytes))) {
        // A new file can be one of an area, which comes before others: the whole check decides
        if (this.budget) needsFullCheck = true
        else {
          this.pastCount = Math.max(1, this.pastCount)
          this.truncated = true
        }
        continue
      }
      if (file.size > LARGE_FILE_BYTES) {
        large.push(file)
        continue
      }
      await this.indexFile(file)
      changed = true
    }
    // the whole check would read them too
    for (const file of needsFullCheck ? [] : large) {
      await this.indexFile(file)
      changed = true
    }
    if (this.budget && this.memoryBytes > this.budget.bytes + this.budget.openBytes && this.files.size > this.budget.minFiles) needsFullCheck = true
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
      const own = ownString(term)
      this.terms.push(own)
      this.termIds.set(own, id)
    }
    return id
  }

  /** The terms of a word of a file. The same words come again and again, so the last ones are kept while files are read. */
  private wordTermIds(word: string): readonly number[] {
    let ids = this.wordIds.get(word)
    if (ids === undefined) {
      ids = termsOfWord(word).map(term => this.termId(term))
      if (this.wordIds.size >= MAX_KEPT_WORDS) this.wordIds.clear()
      this.wordIds.set(ownString(word), ids)
    }
    return ids
  }

  private async indexFile(file: WalkedFile): Promise<void> {
    let buffer: Buffer
    this.reads++
    try {
      buffer = await readProjectFile(join(this.root, file.rel))
    } catch {
      this.removeFile(file.rel)
      return
    }
    const turn = file.size > LARGE_FILE_BYTES ? yieldToEventLoop : null
    const read = this.textOf(file.rel, buffer)
    await turn?.()
    const lines = read?.text.split(/\r?\n/) ?? null
    const as = this.reading || undefined
    const database = isDatabaseCode(file.rel)
    const rules = read ? readRules(file.rel, read.text) : undefined
    const language = lines ? languageIn(file.rel, lines) : ''
    // a tool draws a process and writes the file: what it says of itself there does not make the rules in it a machine's
    const generated = lines !== null && !rules && (saysGenerated(file.rel, headOf(language, lines)) || (database && isEncodedFile(lines)))
    const extension = fileExtension(file.rel)
    const pointer = buffer.length < LFS_POINTER_MAX_BYTES && lfsPointerOf(buffer.toString('utf8')) !== null
    const otherTable = canHoldDecisionTable(file.rel) && !rules
    // its outputs, which can show people's data, cannot be told from the rest: such a notebook is not even plain text; nor is
    // an export, which names who created and changed everything in it
    const withPeople = rules !== undefined && 'problem' in rules && (extension === 'ipynb' || exportLanguageOf(read!.text) !== undefined)
    const otherType = lines !== null && (otherTable || withPeople || !isPhpFile(file.rel, lines) || (extension === 'vm' ? !isVelocity(lines) : !isPlatformFile(fileTypeOf('', extension)?.language ?? '', lines) || !isMainframeFile(file.rel, lines)))
    const content: FoundContent['reason'] | null = pointer ? 'pointer' : lines === null || (otherTable && extension === 'xlsx') ? 'binary' : otherType ? 'unknown_type' : generated ? 'generated' : null
    if (content) this.found.set(file.rel, { reason: content, size: file.size, mtimeMs: file.mtimeMs, ...(as ? { as } : {}) })
    else this.found.delete(file.rel)
    if (lines === null || (content && !this.takes(file.rel, content))) {
      this.removeFile(file.rel)
      return
    }
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop() // trailing newline
    const words = inWords(rules)
    if (words) {
      this.addInWords(file, words, read!.charset, as)
      return
    }
    const readable = readableFile(file.rel, lines)
    const metadata = metadataPlatform(file.rel, lines) !== undefined
    // the text of a rule is kept: it is read from the lines whose secrets are masked
    const symbols = rules && 'rules' in rules
      ? rulesSymbols(rules.rules).map(ownSymbol)
      : await symbolsOf(file.rel, metadata ? readable.map(line => line ?? '') : lines, turn)
    const worded = metadata ? metadataWords(readable) : wordColumns(language, readable)
    await turn?.()
    const chunks: ChunkData[] = []
    const termIds: number[] = []
    const tfs: number[] = []
    let chars = 0
    for (const range of chunkLines(lines.length, symbols)) {
      if (turn && chars > TURN_CHARS) {
        chars = 0
        await turn()
      }
      const counts = new Map<number, number>()
      let length = 0
      for (let i = range.start - 1; i < range.end; i++) {
        const line = worded[i]
        if (line == null || line.length > 2000) continue // encoded, minified or data lines
        chars += line.length
        for (const word of wordsOf(line)) {
          for (const id of this.wordTermIds(word)) {
            counts.set(id, (counts.get(id) ?? 0) + 1)
            length++
          }
        }
        // the values of rules are searched for
        if (metadata || rules) for (const number of numbersOf(line)) counts.set(this.termId(number), (counts.get(this.termId(number)) ?? 0) + 1)
      }
      // a rule is also found by the words that its text has and its lines have not: `may delete`, `not active`
      if (metadata) {
        for (const symbol of symbols) {
          if (symbol.line < range.start || symbol.line > range.end) continue
          for (const id of [...textTerms(symbol)].map(term => this.termId(term))) if (!counts.has(id)) counts.set(id, 1)
        }
      }
      if (counts.size === 0) continue
      chunks.push({ start: range.start, end: range.end, length, ...keepCounts(counts, termIds, tfs) })
    }
    this.removeFile(file.rel)
    this.addFile({
      rel: file.rel,
      size: file.size,
      mtimeMs: file.mtimeMs,
      symbols,
      chunks,
      termIds: Uint32Array.from(termIds),
      tfs: Uint16Array.from(tfs),
      pathTermIds: this.pathTermIds(file.rel),
      worded: this.wordedOf(symbols),
      ...(read && read.charset !== 'utf-8' ? { charset: read.charset } : {}),
      ...(as ? { as } : {}),
      ...(rules && 'problem' in rules ? { damaged: true } : {}),
    })
  }

  /** Takes a file of rules in: the passages, their words and the symbols of its readable form, at the file's own lines. */
  private addInWords(file: WalkedFile, rules: RulesText, charset: Charset, as: string | undefined): void {
    const chunks: ChunkData[] = []
    const termIds: number[] = []
    const tfs: number[] = []
    const lines = shownLines(rules)
    for (const piece of rulesPieces(rules)) {
      const counts = new Map<number, number>()
      let length = 0
      const add = (id: number) => counts.set(id, (counts.get(id) ?? 0) + 1)
      for (const i of piece.lines) {
        for (const word of wordsOf(lines[i]!)) {
          for (const id of this.wordTermIds(word)) {
            add(id)
            length++
          }
        }
        for (const number of numbersOf(lines[i]!)) add(this.termId(number))
      }
      chunks.push({ start: piece.from, end: piece.to, length, ...keepCounts(counts, termIds, tfs) })
    }
    const symbols = rulesSymbols(rules).map(ownSymbol)
    this.removeFile(file.rel)
    this.addFile({
      rel: file.rel,
      size: file.size,
      mtimeMs: file.mtimeMs,
      symbols,
      chunks,
      termIds: Uint32Array.from(termIds),
      tfs: Uint16Array.from(tfs),
      pathTermIds: this.pathTermIds(file.rel),
      worded: this.wordedOf(symbols),
      ...(charset !== 'utf-8' ? { charset } : {}),
      ...(as ? { as } : {}),
      inWords: true,
    })
  }

  private pathTermIds(rel: string): number[] {
    return [...new Set(pathTerms(rel).map(t => this.termId(t)))]
  }

  private wordedOf(symbols: readonly CodeSymbol[]): FileData['worded'] {
    let out: FileData['worded'] = null
    for (const s of symbols) {
      const terms = wordedTerms(s)
      if (terms) (out ??= new Map()).set(s, new Set([...terms].map(t => this.termId(t))))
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
    this.chunkCount += data.chunks.length
    for (const chunk of data.chunks) this.totalChunkLength += chunk.length
    this.heldBytes += bytesOf(data)
    if (this.df.length < this.terms.length) {
      const wider = new Uint32Array(Math.max(this.terms.length, this.df.length * 2))
      wider.set(this.df)
      this.df = wider
    }
    for (const id of data.termIds) this.df[id]!++
  }

  /** Whether the index had the file. */
  private removeFile(rel: string): boolean {
    const data = this.files.get(rel)
    if (!data) return false
    this.files.delete(rel)
    this.heldBytes -= bytesOf(data)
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
    this.chunkCount -= data.chunks.length
    for (const chunk of data.chunks) this.totalChunkLength -= chunk.length
    for (const id of data.termIds) this.df[id]!--
    return true
  }

  // ==========================================================================
  // Search
  // ==========================================================================

  private idf(id: number): number {
    const n = this.df[id] ?? 0
    return Math.log(1 + (this.chunkCount - n + 0.5) / (n + 0.5))
  }

  private async runSearch(query: string, options: CodebaseSearchOptions): Promise<CodebaseSearchResult> {
    const maxHits = options.maxHits ?? 8
    const maxChars = options.maxChars ?? 24_000
    const maxPerFile = options.maxHitsPerFile ?? 2

    const terms = [...new Set([...queryTerms(query), ...numbersOf(query)])].filter(t => this.df[this.termIds.get(t) ?? -1])
    const identifiers = new Set(queryIdentifiers(query))
    const { excerpt } = options
    if (terms.length === 0 && identifiers.size === 0) return { hits: [], otherFiles: [], terms: [] }

    const ids = terms.map(t => this.termIds.get(t)!)
    const idfs = ids.map(id => this.idf(id))
    const termSet = new Set(terms)
    const wantsTests = /\b(tests?|specs?|e2e)\b/i.test(query)
    const avgLength = this.chunkCount > 0 ? this.totalChunkLength / this.chunkCount : 1

    const candidates: Array<{ file: FileData; chunk: ChunkData; score: number; matched: number }> = []
    for (const file of this.files.values()) {
      if (options.only && !options.only(file.rel)) continue
      for (const chunk of file.chunks) {
        let score = 0
        let matched = 0
        for (let q = 0; q < ids.length; q++) {
          const pos = lowerBound(file.termIds, ids[q]!, chunk.from, chunk.to)
          if (pos >= chunk.to || file.termIds[pos] !== ids[q]) continue
          const tf = file.tfs[pos]!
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
          const words = file.worded?.get(symbol)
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
          if (file.pathTermIds.includes(ids[q]!)) score += 0.3 * idfs[q]!
        }
        if (ids.length > 0) score *= 0.5 + matched / ids.length
        // Prefer the code itself over its tests, unless the question is about tests
        if (!wantsTests && TEST_PATH_RE.test(file.rel)) score *= 0.8
        candidates.push({ file, chunk, score, matched })
      }
    }
    // Equal ones by their place, so that two indexes of a commit answer the same whatever order they read its files in
    candidates.sort((a, b) => b.score - a.score || (a.file.rel < b.file.rel ? -1 : a.file.rel > b.file.rel ? 1 : a.chunk.start - b.chunk.start))

    const hits: CodebaseSearchHit[] = []
    const perFile = new Map<string, number>()
    const shown = new Map<string, ShownFile | null>()
    let chars = 0
    let consumed = 0
    for (const candidate of candidates) {
      if (hits.length >= maxHits || chars >= maxChars) break
      consumed++
      const count = perFile.get(candidate.file.rel) ?? 0
      if (count >= maxPerFile) continue
      let file = shown.get(candidate.file.rel)
      if (file === undefined) shown.set(candidate.file.rel, (file = await this.showFile(candidate.file)))
      if (!file && excerpt === undefined) continue
      const passage = this.passageOf(candidate.file, candidate.chunk, file, termSet, identifiers, excerpt)
      if (!passage) continue
      const { end, line } = passage
      const longest = candidate.file.inWords ? RULES_LINE_CHARS : MAX_LINE_CHARS
      const slice = passage.lines
        .filter(line => line !== null)
        .map(line => (line.length > longest ? `${line.slice(0, longest)}…` : line))
      let text = redactSecretsInMarkup(slice.join('\n'))
      const budget = maxChars - chars
      if (text.length > budget) {
        if (budget < 400) break
        text = `${text.slice(0, budget)}\n…`
      }
      chars += text.length
      perFile.set(candidate.file.rel, count + 1)
      /** What this passage defines, by its label: the line of the first one of each. */
      const defined = new Map<string, number>()
      for (const symbol of candidate.file.symbols) {
        if (symbol.line < candidate.chunk.start || symbol.line > candidate.chunk.end || symbol.kind === 'heading') continue
        const label = symbolLabel(symbol)
        if (!defined.has(label)) defined.set(label, symbol.line)
      }
      const related = [...this.relatedHalves(candidate.file, candidate.chunk), ...this.relatedFiles(candidate.file, candidate.chunk)]
      hits.push({
        path: candidate.file.rel,
        startLine: candidate.chunk.start,
        endLine: end,
        score: Math.round(candidate.score * 100) / 100,
        symbols: [...defined.keys()],
        ...(defined.size > 0 ? { symbolLines: [...defined.values()] } : {}),
        text,
        ...(excerpt === undefined && passage.lines.includes(null) ? { textLines: passage.lines.flatMap((line, i) => (line === null ? [] : [candidate.chunk.start + i])) } : {}),
        ...(candidate.file.charset ? { charset: charsetLabel(candidate.file.charset) } : {}),
        ...(file?.rules ? { inWords: file.rules.language } : {}),
        ...(related.length > 0 ? { related } : {}),
        ...(line !== undefined ? { line, matched: candidate.matched } : {}),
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

  /** A file as hits show it; null when it is not there any more, or is no text. */
  private async showFile(file: FileData): Promise<ShownFile | null> {
    try {
      const bytes = await this.readBytes(file.rel)
      const read = bytes && this.textOf(file.rel, bytes)
      if (!read) return null
      if (!file.inWords) {
        const lines = read.text.split(/\r?\n/)
        const readable = readableFile(file.rel, lines)
        return { lines: readable, words: wordColumns(languageIn(file.rel, lines), readable) }
      }
      const rules = inWords(readRules(file.rel, read.text))
      return rules ? { lines: shownLines(rules), rules, pieces: rulesPieces(rules) } : null
    } catch {
      return null
    }
  }

  /**
   * The lines of a hit and its last line in the file: the whole passage, or with `excerpt` so many lines from the one
   * before `line`, which has a word of the query. Null when the file of rules has changed and the passage is gone.
   */
  private passageOf(file: FileData, chunk: ChunkData, shown: ShownFile | null, terms: ReadonlySet<string>, names: ReadonlySet<string>, excerpt: number | undefined): { lines: readonly (string | null)[]; end: number; line?: number } | null {
    if (shown?.rules) {
      const piece = shown.pieces[file.chunks.indexOf(chunk)]
      if (!piece) return null
      const lines = piece.lines.map(i => shown.lines[i]!)
      if (excerpt === undefined) return { lines, end: chunk.end }
      const at = Math.max(0, lines.findIndex(line => tokenize(line!).some(t => terms.has(t)) || numbersOf(line!).some(t => terms.has(t))))
      const from = Math.max(0, at - 1)
      return { lines: lines.slice(from, from + excerpt), end: chunk.end, line: shown.rules.lines[piece.lines[at]!]!.from }
    }
    const lines = shown?.lines ?? null
    const end = lines ? Math.min(chunk.end, lines.length) : chunk.end
    if (excerpt === undefined) return { lines: (lines ?? []).slice(chunk.start - 1, end), end }
    const line = this.lineOf(file, chunk, shown?.words ?? null, terms, names)
    const from = Math.max(chunk.start, line - 1)
    return { lines: (lines ?? []).slice(from - 1, Math.min(end, from - 1 + excerpt)), end, line }
  }

  /**
   * The line of a passage that has a word of the query: the first one that defines what the query names, by its whole name
   * (`names`) before one of its words, else the first with a word; without the file's text, what the passage defines is all there is to go by, then its start.
   */
  private lineOf(file: FileData, chunk: ChunkData, lines: readonly (string | null)[] | null, terms: ReadonlySet<string>, names: ReadonlySet<string>): number {
    const own = file.symbols.filter(s => s.line >= chunk.start && s.line <= chunk.end)
    const named = own.find(s => names.has(s.name.toLowerCase())) ?? own.find(s => termsOfWord(s.name).some(t => terms.has(t)))
    if (named) return named.line
    for (let at = chunk.start; lines && at <= Math.min(chunk.end, lines.length); at++) {
      const text = lines[at - 1]
      if (text != null && text.length <= 2000 && tokenize(text).some(t => terms.has(t))) return at
    }
    return chunk.start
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

  /** Writes the index to the cache folder (compacting the term dictionary), once the changes before it are in. */
  save(): Promise<void> {
    if (!this.cacheDir) return Promise.resolve()
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    const run = this.queue.then(() => this.write())
    this.queue = run
    return run
  }

  /** Resolves when the kept copy has every change made until now. */
  saved(): Promise<void> {
    return this.saveTimer ? this.save() : this.queue
  }

  /** The kept copy, in pieces: as one text it would need as much memory again as the index. */
  private async write(): Promise<void> {
    const path = this.cachePath()!
    const tmp = `${path}.${process.pid}.tmp`
    try {
      await mkdir(this.cacheDir!, { recursive: true })
      const kept = new Uint32Array(this.terms.length)
      const terms: string[] = []
      for (const file of this.files.values()) {
        for (const id of file.termIds) if (kept[id] === 0) kept[id] = terms.push(this.terms[id]!)
      }
      const header: PersistedHeader = {
        version: INDEX_FORMAT_VERSION,
        root: this.root,
        truncated: this.truncated,
        terms,
        g: [...this.found].map(([rel, f]) => [rel, f.reason, f.size, f.mtimeMs, ...(f.as ? [f.as] : [])] as PersistedHeader['g'][number]),
        files: this.files.size,
        ...(this.updatedAt ? { at: this.updatedAt } : {}),
      }
      const out = await open(tmp, 'w')
      try {
        let piece = `${JSON.stringify(header)}\n`
        for (const file of this.files.values()) {
          piece += `${JSON.stringify(this.persisted(file, kept))}\n`
          if (piece.length < SAVE_PIECE_CHARS) continue
          await out.writeFile(piece)
          piece = ''
        }
        await out.writeFile(piece)
      } finally {
        await out.close()
      }
      await rename(tmp, path)
    } catch (err) {
      this.logger.warn('[codebase-index] could not save index:', err instanceof Error ? err.message : String(err))
      await rm(tmp, { force: true }).catch(() => undefined)
    }
  }

  /** `kept` has the place of each term in the kept copy, from 1. */
  private persisted(file: FileData, kept: Uint32Array): PersistedFile {
    return {
      p: file.rel,
      s: file.size,
      m: file.mtimeMs,
      y: file.symbols.map((s): PersistedSymbol => {
        const { name, kind, line, ...more } = s
        return Object.keys(more).length > 0 ? [name, kind, line, more] : [name, kind, line]
      }),
      c: file.chunks.map(chunk => {
        // The ids are others in the copy, so their order is too
        const pairs: Array<readonly [number, number]> = []
        for (let i = chunk.from; i < chunk.to; i++) pairs.push([kept[file.termIds[i]!]! - 1, file.tfs[i]!])
        pairs.sort((a, b) => a[0] - b[0])
        return [chunk.start, chunk.end, chunk.length, pairs.map(([id], i) => id - (i > 0 ? pairs[i - 1]![0] : 0)), pairs.map(p => p[1])]
      }),
      ...(file.charset ? { e: file.charset } : {}),
      ...(file.as ? { a: file.as } : {}),
      ...(file.inWords ? { w: 1 } : {}),
      ...(file.damaged ? { d: 1 } : {}),
    }
  }

  private async load(): Promise<void> {
    if (!this.cacheDir) return
    const loaded = (await this.loadCopy(this.root, null)) || (this.startFrom ? await this.loadCopy(this.startFrom.root, this.startFrom.isSame) : 0)
    if (loaded > 0) this.logger.info(`[codebase-index] loaded ${loaded} files for ${this.root} from cache`)
  }

  /**
   * Takes the kept copy of the index of `root` in; returns how many files it had. Of another folder's (`isSame`), only the
   * files that have not changed there since, and that are the same here: they get the time they have here.
   */
  private async loadCopy(root: string, isSame: IndexStart['isSame'] | null): Promise<number> {
    // Not awaited: for one file it takes microseconds, and there are many
    const at = (folder: string, rel: string) => lstatSync(join(folder, rel), { throwIfNoEntry: false })
    const here = (rel: string, size: number, mtimeMs: number): number | null => {
      if (isSame === null) return mtimeMs
      const there = isSame(rel) ? at(root, rel) : undefined
      if (there?.size !== size || there.mtimeMs !== mtimeMs) return null
      const own = at(this.root, rel)
      return own?.isFile() && own.size === size ? own.mtimeMs : null
    }
    let ids: number[] | null = null
    let loaded = 0
    try {
      for await (const line of linesOf(join(this.cacheDir!, indexCacheFileName(root)))) {
        if (ids === null) {
          const header = JSON.parse(line) as PersistedHeader
          if (header?.version !== INDEX_FORMAT_VERSION || header.root !== root || !Array.isArray(header.terms)) return 0
          ids = header.terms.map(term => this.termId(term))
          for (const [rel, reason, size, mtimeMs, as] of Array.isArray(header.g) ? header.g : []) {
            const time = here(rel, size, mtimeMs)
            if (time !== null) this.found.set(rel, { reason, size, mtimeMs: time, ...(as ? { as } : {}) })
          }
          this.truncated = !!header.truncated
          if (isSame === null && typeof header.at === 'number') this.updatedAt = header.at
          continue
        }
        const kept = ids
        const file = JSON.parse(line) as PersistedFile
        const time = here(file.p, file.s, file.m)
        if (time === null) continue
        this.addFile(this.restored({ ...file, m: time }, at => kept[at]))
        loaded++
      }
    } catch {
      // No copy, or one that cannot be read any further: the files it does not have are read again
    }
    return loaded
  }

  /** `searchKeptIndex` on an index that was made for it. */
  async searchKept(query: string, options: CodebaseSearchOptions): Promise<KeptIndexSearch | null> {
    const path = this.cachePath()
    if (!path) return null
    const words = new Set([...queryTerms(query), ...numbersOf(query)])
    /** The place of the query's words in the copy's dictionary, with their ids here. */
    const wanted = new Map<number, number>()
    let files: number | null = null
    let read = 0
    try {
      for await (const line of linesOf(path)) {
        if (files === null) {
          const header = JSON.parse(line) as PersistedHeader
          if (header?.version !== INDEX_FORMAT_VERSION || header.root !== this.root || !Array.isArray(header.terms)) return null
          files = header.files
          this.truncated = !!header.truncated
          header.terms.forEach((term, at) => {
            if (words.has(term)) wanted.set(at, this.termId(term))
          })
          if (wanted.size === 0) return { hits: [], otherFiles: [], terms: [], files, truncated: this.truncated }
          continue
        }
        const persisted = JSON.parse(line) as PersistedFile
        read++
        const file = this.restored(persisted, at => wanted.get(at))
        if (file.termIds.length > 0) this.addFile(file)
        else {
          // Its passages count for how rare a word is
          this.chunkCount += file.chunks.length
          for (const chunk of file.chunks) this.totalChunkLength += chunk.length
        }
      }
    } catch {
      return null
    }
    if (files === null || read < files) return null
    return { ...(await this.runSearch(query, options)), files, truncated: this.truncated }
  }

  /** `searchIndexPart` on an index that was made for it. */
  async searchPart(part: IndexPart, query: string, options: CodebaseSearchOptions): Promise<CodebaseSearchResult> {
    const ids = part.terms.map(term => this.termId(term))
    for (const file of part.files) this.addFile(this.restored(file, at => ids[at]))
    if (this.df.length < this.terms.length) this.df = new Uint32Array(this.terms.length)
    ids.forEach((id, i) => { this.df[id] = part.passages[i]! })
    this.chunkCount = part.chunkCount
    this.totalChunkLength = part.totalChunkLength
    return this.runSearch(query, options)
  }

  /** `idOf` gives the id a term of the copy has here; a term without one is left out. */
  private restored(file: PersistedFile, idOf: (at: number) => number | undefined): FileData {
    const symbols = file.y.map(([name, kind, line, more]): CodeSymbol => ({ name, kind, line, ...more }))
    const chunks: ChunkData[] = []
    const termIds: number[] = []
    const tfs: number[] = []
    for (const [start, end, length, steps, counts] of file.c) {
      const from = termIds.length
      const pairs: Array<readonly [number, number]> = []
      let at = 0
      for (let i = 0; i < steps.length; i++) {
        const id = idOf(at += steps[i]!)
        if (id !== undefined) pairs.push([id, counts[i]!])
      }
      pairs.sort((a, b) => a[0] - b[0])
      for (const [id, tf] of pairs) {
        termIds.push(id)
        tfs.push(tf)
      }
      chunks.push({ start, end, length, from, to: termIds.length })
    }
    return {
      rel: file.p,
      size: file.s,
      mtimeMs: file.m,
      symbols,
      chunks,
      termIds: Uint32Array.from(termIds),
      tfs: Uint16Array.from(tfs),
      pathTermIds: this.pathTermIds(file.p),
      worded: this.wordedOf(symbols),
      ...(file.e ? { charset: file.e } : {}),
      ...(file.a ? { as: file.a } : {}),
      ...(file.w ? { inWords: true } : {}),
      ...(file.d ? { damaged: true } : {}),
    }
  }
}
