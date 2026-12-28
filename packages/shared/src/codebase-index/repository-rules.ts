/**
 * What of a repository is its own code (CIX-5): the copied libraries and the generated files that someone committed are
 * left out of the code index, of the code coverage and of the drift lists, by one pure function over the repository's
 * list of files. The runner gives it the files of its worktree, platform-api the tree the Git host lists; both give it
 * the same rule files (`ruleFilesOf`) and the project's setting, so both leave out the same files.
 *
 * The first of these that says something about a file decides:
 *
 *  1. a folder that is never entered (`node_modules`, `.git`: file-rules.ts);
 *  2. `.nexgileignore`, the syntax of `.gitignore`: a pattern leaves the file out, `!pattern` takes it in whatever the
 *     rules below say;
 *  3. the project's setting: the deepest folder with a choice, **Count this folder** or **Leave this folder out**;
 *  4. `.gitattributes`: `linguist-vendored` and `linguist-generated`, on (left out) or off (`-name`, `=false`: the rules
 *     below about copied, or about generated, files do not hold);
 *  5. the folder's name and what is in it: a **copied** folder (`vendor`, `third_party`, …) needs a sign, because a shop
 *     can have a module for its vendors; so does a **built** one (`build`, `bin`, `out`, `target`); a **generated** one
 *     (`dist`, `generated`, …) does not;
 *  6. the file's name (`*.pb.go`, `*.min.js`: `classifyName`);
 *  7. its first five lines, for a comment that says that a generator wrote it (`saysGenerated`). Only the runner reads
 *     files; it reports what it found and `content` brings that to platform-api;
 *  8. its type, its size, and whether its content is text (file-rules.ts) that a reader can use: what Oracle's `wrap`
 *     encoded (CIX-4) is none, whatever a rule or a choice says. The runner reports it with the generated files. Nor is
 *     the pointer that Git holds of a file kept in Git LFS (RPO-11): it counts as too large, whatever its own size is.
 *     The runner finds pointers in the files; in a list of Git's own blobs (`blobs`) `filter=lfs` in `.gitattributes` says it.
 *
 * With `off` (the `specs.code_rules` kill switch) only 1, 2 and 8 hold, and of 6 what held before.
 *
 * Browser-safe and free of Node imports.
 */
import type { CodePage } from './charset.ts'
import { LFS_POINTER_MAX_BYTES } from './git-pointers.ts'
import { canBeMember, canHoldDecisionTable, classifyName, INDEXED_FILE_MAX_BYTES, indexedMaxBytes, leftOutLabel, manyUnknownTypes, readsNamesOnly, skippedDirOf, skippedDirReason, type PathVerdict, type LeftOut } from './file-rules.ts'
import { fileTypeOf } from './file-types.ts'
import { parseAttributeLines, parseIgnoreLines, pathMatches, type AttributeLine, type AttributeState, type IgnoreLine } from './path-patterns.ts'
import { fileExtension, isDatabaseCode, templateLanguage } from './symbols.ts'
import { templateComments } from './template-symbols.ts'

// ── the folders ─────────────────────────────────────────────────────────────

/** Folders that hold copied libraries when they have a sign of it. */
export const COPIED_FOLDERS: ReadonlySet<string> = new Set(['vendor', 'third_party', 'third-party', 'external', 'extern', 'godeps', 'jspm_packages'])
/** Folders that hold what a tool wrote. */
export const GENERATED_FOLDERS: ReadonlySet<string> = new Set(['dist', 'generated', 'gen', '__generated__', 'obj'])
/** Folders that hold what a build wrote when they have a sign of it: people also keep scripts in `bin` and `build`. */
export const BUILT_FOLDERS: ReadonlySet<string> = new Set(['build', 'bin', 'out', 'target'])

/** A licence file, or what a package manager reads of a library. */
const LIBRARY_FILE_RE =
  /^(?:(?:licen[cs]e|copying|unlicense)(?:[._-].*)?|package\.json|bower\.json|composer\.json|cargo\.toml|go\.mod|pom\.xml|setup\.py|pyproject\.toml|package\.swift|.+\.(?:gemspec|podspec|nuspec))$/
/** The list a package manager leaves in its folder of copied libraries, by its path in there. */
const LIBRARY_LISTS: ReadonlySet<string> = new Set(['modules.txt', 'composer/installed.json', 'composer/installed.php', 'godeps.json'])
const MINIFIED_FILE_RE = /[.-]min\.(?:js|mjs|css)$/
/** What a compiler or a bundler writes: minified and compiled files, maps, names with a hash, .NET's lists beside a program. */
const BUILT_FILE_RE =
  /[.-]min\.(?:js|mjs|css)$|\.map$|[.-][0-9a-f]{8,32}(?:\.chunk)?\.(?:js|mjs|css)$|\.(?:deps|runtimeconfig)\.json$|\.(?:exe|dll|so|dylib|class|pyc|o|obj|a|lib|pdb|jar|war|ear|aar|nupkg|wasm)$/

/** The share of a folder's files that must be minified or built for that to be a sign. */
const SIGN_SHARE = 0.1
/** Libraries that must have a licence or a package file for that to be a sign. */
const SIGN_LIBRARIES = 2
/** Built files a folder needs at least: one program in `bin` is a tool someone keeps there. */
const SIGN_BUILT_FILES = 2

/** What shows that a folder is copied or generated. */
export const FOLDER_SIGNS = ['name', 'library_list', 'libraries', 'minified', 'built'] as const
export type FolderSign = (typeof FOLDER_SIGNS)[number]

interface FolderFacts {
  kind: 'copied' | 'generated' | 'built'
  files: number
  minified: number
  built: number
  /** The folders below it with a licence or package file, until there are enough. */
  libraries: Set<string>
  list: boolean
}

function kindOf(name: string): FolderFacts['kind'] | null {
  return COPIED_FOLDERS.has(name) ? 'copied' : GENERATED_FOLDERS.has(name) ? 'generated' : BUILT_FOLDERS.has(name) ? 'built' : null
}

function signOf(f: FolderFacts): FolderSign | null {
  if (f.kind === 'generated') return 'name'
  if (f.kind === 'built') return f.built >= SIGN_BUILT_FILES && f.built >= f.files * SIGN_SHARE ? 'built' : null
  if (f.list) return 'library_list'
  if (f.libraries.size >= SIGN_LIBRARIES) return 'libraries'
  return f.minified > 0 && f.minified >= f.files * SIGN_SHARE ? 'minified' : null
}

// ── the rule files and the setting ──────────────────────────────────────────

export const IGNORE_FILE = '.nexgileignore'
export const ATTRIBUTES_FILE = '.gitattributes'

/** The file that makes a folder one of Drools' projects, with the folder that its rules are below (`$1`, '' or with a slash behind). */
const RULE_PROJECT_RE = /^((?:.*\/)?)META-INF\/kmodule\.xml$/

/** At most this many rule files of a repository are read, the ones nearest its root first, each up to this size. */
export const RULE_FILES_MAX = 40
export const RULE_FILE_MAX_BYTES = 64 * 1024
/** Lines used of all ignore files together, and of all attribute files. */
const RULE_LINES_MAX = 1_000

/** A rule file and its text. */
export interface RuleFile {
  path: string
  text: string
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const depthOf = (path: string): number => path.split('/').length

/** Whether a file's name says that it holds rules. */
export function isRuleFile(path: string): boolean {
  const name = nameOf(path)
  return name === IGNORE_FILE || name === ATTRIBUTES_FILE
}

/** The rule files to read among a repository's files. */
export function ruleFilesOf(paths: Iterable<string>): string[] {
  const found: string[] = []
  for (const path of paths) if (isRuleFile(path) && skippedDirOf(path) === null) found.push(path)
  return found.sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : 1)).slice(0, RULE_FILES_MAX)
}

/** What a project chose for a folder of a repository. */
export type FolderChoiceKind = 'count' | 'leave_out'

export interface FolderChoice {
  /** From the repository's root, with forward slashes, without one at its ends. */
  folder: string
  choice: FolderChoiceKind
}

/** What a project says of a repository's code: its folder choices, and whether the rules are switched off. */
export interface CodeRules {
  choices: readonly FolderChoice[]
  off?: boolean
  /** The character set of the repository's mainframe files, where the project named one (CIX-9). */
  codePage?: CodePage
  /** CIX-9 is switched off: no file over 512 KB is read, and every file is read as UTF-8. */
  plainFiles?: boolean
}

export const NO_CODE_RULES: CodeRules = { choices: [] }

export const FOLDER_PATH_MAX_CHARS = 1_000

/** A folder's path as a choice keeps it, or null when it is none of a repository (absolute, `..`, the root itself). */
export function cleanFolderPath(raw: string): string | null {
  const path = raw.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '')
  if (!path || path.length > FOLDER_PATH_MAX_CHARS || /[\u0000-\u001f\u007f]/.test(path)) return null
  return path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git') ? path : null
}

// ── the first lines of a file ───────────────────────────────────────────────

/** How many lines `saysGenerated` looks at. */
export const GENERATED_HEADER_LINES = 5
const HEADER_LINE_CHARS = 500

/** Where a comment starts, in the languages the index reads. */
const COMMENT_START_RE = /^(?:\/\/+[!/]?|\/\*+!?|\*+(?!\/)|<!--+|<%--|@\*|#+!?|--+|;+|%+|"""|'''|'|\{-+|\(\*+|::|rem\b|dnl\b|!|\.\.\s)\s*/i
const BLOCK_OPEN_RE = /\/\*|<!--|<%--|@\*|\{-|\(\*|"""|'''/g
const BLOCK_CLOSE: Record<string, string> = { '/*': '*/', '<!--': '-->', '<%--': '--%>', '@*': '*@', '{-': '-}', '(*': '*)', '"""': '"""', "'''": "'''" }

const SUBJECT = 'files?|code|class(?:es)?|modules?|headers?|sources?|clients?|stubs?|bindings?|types?|typings|definitions?|scripts?|config(?:uration)?|projects?|parsers?|lexers?|interfaces?|documents?|pages?|content|this'
/** "Generated by …" and "auto-generated" as a file says it of itself, not "ids are generated by the database". */
const GENERATED_BY_RE = new RegExp(
  String.raw`^(?:(?:this|the|these)\s+)?(?:(?:[\w.$/-]+\s+){0,2}?(?:${SUBJECT})\s+)?(?:(?:is|was|are|were|has been|have been)\s+)?(?:an?\s+)?(?:automatically\s+|auto-?\s?)?generated\s+by\b`,
  'i',
)
const AUTO_GENERATED_RE = new RegExp(
  String.raw`^<?\s*(?:(?:this|the|these)\s+)?(?:(?:[\w.$/-]+\s+){0,2}?(?:${SUBJECT})\s+)?(?:(?:is|was|are|were|has been|have been)\s+)?(?:an?\s+)?auto-?generated\b`,
  'i',
)
const DO_NOT_EDIT_RE = /\bDO NOT EDIT\b/
const AT_GENERATED_RE = /(?:^|\s)@generated\b/
/** What Eclipse's editors for `.properties` files write on top of the texts that people type in them: the product's own words. */
const TYPED_IN_EDITOR_RE = /\bgenerated by (?:eclipse messages editor|resourcebundle editor)\b/i

const typeOf = (path: string) => {
  const name = nameOf(path).toLowerCase()
  return fileTypeOf(name, fileExtension(name))
}

/** Prose: only a comment nobody sees counts there, because a heading starts as a comment of other languages does. */
const isProse = (path: string): boolean => typeOf(path)?.group === 'document' || /\.html?$/i.test(path)

/**
 * Files whose header says that a tool wrote them and that are still what a reader needs: a database's schema, which
 * every tool exports with such a line, and Rails' copy of it.
 */
const isSchemaDump = (path: string): boolean => {
  const type = typeOf(path)
  return type?.language === 'SQL' || type?.language === 'PL/SQL' || nameOf(path) === 'schema.rb'
}

/** Whether the header of the file at `path` can say that it is generated (`saysGenerated` reads it). */
export const hasGeneratedHeader = (path: string): boolean => !isSchemaDump(path)

/** Whether a line of a comment says that a tool wrote the file; the characters in front of its words (`* ----`) do not count. */
function isGeneratedNote(line: string): boolean {
  const words = line.replace(/^[\s*#=~-]+/, '')
  if (TYPED_IN_EDITOR_RE.test(words)) return false
  return GENERATED_BY_RE.test(words) || AUTO_GENERATED_RE.test(words) || DO_NOT_EDIT_RE.test(words) || AT_GENERATED_RE.test(words)
}

/**
 * Whether a comment in the first five lines of `path` says that a tool wrote the file. In a template only a comment of
 * the template's own language does: `# Generated by the installer` is a line of the file that the template makes.
 */
export function saysGenerated(path: string, lines: readonly string[]): boolean {
  if (!hasGeneratedHeader(path)) return false
  const template = templateLanguage(path)
  if (template !== undefined) {
    const header = lines.slice(0, GENERATED_HEADER_LINES).map(line => line.slice(0, HEADER_LINE_CHARS))
    return templateComments(template, header).some(isGeneratedNote)
  }
  const prose = isProse(path)
  let closes: string | null = null
  for (const raw of lines.slice(0, GENERATED_HEADER_LINES)) {
    let line = raw.slice(0, HEADER_LINE_CHARS).replace(/^\uFEFF/, '').trim()
    if (closes === null) line = line.replace(/^<\?(?:php|xml[^>]*\?>)\s*/i, '')
    const inside = closes !== null
    const start = COMMENT_START_RE.exec(line)?.[0]
    if (inside || (start !== undefined && (!prose || start.startsWith('<!--')))) {
      if (isGeneratedNote(line.slice(start?.length ?? 0))) return true
    }
    for (let at = 0; ;) {
      if (closes !== null) {
        const end = line.indexOf(closes, at)
        if (end < 0) break
        at = end + closes.length
        closes = null
      }
      BLOCK_OPEN_RE.lastIndex = at
      const open = BLOCK_OPEN_RE.exec(line)
      if (!open) break
      at = open.index + open[0].length
      closes = BLOCK_CLOSE[open[0]]!
    }
  }
  return false
}

// ── what the runner found in the files ──────────────────────────────────────

/**
 * The reasons that need a file's bytes or its checkout. `unknown_type`: the file has the ending of a readable type and
 * is none (a `.vm` that is no template, CIX-3). `pointer`: it is the pointer of a file kept in Git LFS (RPO-11). Three
 * leave nothing out: with `damaged` the reader of the file's type could not read it, and it is indexed as plain text (CIX-8,
 * `LeftOut.asText`); `member` takes a file in whose name does not say what it is (CIX-6, `canBeMember`), and `names_only`
 * is such a file of which only the names are read.
 */
export const CONTENT_REASONS = ['generated', 'binary', 'too_large', 'unknown_type', 'pointer', 'damaged', 'member', 'names_only'] as const
export type ContentReason = (typeof CONTENT_REASONS)[number]

/** The label of the files that are too large because they are kept in Git LFS, and that only their pointers are there of. */
export const LFS_LABEL = 'Git LFS'

/**
 * HLP-4: whether what was left out may be code that somebody asks about: files there was no room for, files that are too
 * large (what Git LFS keeps is none), or many of a type that nothing reads (`manyUnknownTypes`, without the files that have
 * no extension, such as CODEOWNERS). Pictures, downloaded libraries, generated files, lock files and what a project leaves
 * out on purpose are no missing code.
 */
export const leavesCodeOut = (read: number, leftOut: LeftOut<string>): boolean =>
  leftOut.groups.some(g => g.reason === 'over_limit' || (g.reason === 'too_large' && g.label !== LFS_LABEL)) ||
  manyUnknownTypes(read, { ...leftOut, groups: leftOut.groups.filter(g => g.label !== '') })

/** The label of the generated files that Oracle's `wrap` encoded (CIX-4); no generated folder has this name. */
export const WRAPPED_LABEL = 'wrapped'

/**
 * Whether "generated", said of the content of the file at `path`, means encoded by Oracle: no header is asked of such a
 * file (`hasGeneratedHeader`), so nothing else can have said it.
 */
export const isEncodedBy = (path: string, reason: ContentReason | undefined): boolean => reason === 'generated' && isDatabaseCode(path)

/** What only the runner can see of a file; undefined when it has nothing to say. */
export interface ContentFacts {
  reasonOf(path: string): ContentReason | undefined
}

/** The runner's report of those files: paths by reason; one that ends with `/` stands for every file of that folder. */
export type ContentReport = Partial<Record<ContentReason, readonly string[]>>

/** The facts of a report. */
export function contentFactsOf(report: ContentReport): ContentFacts {
  const files = new Map<string, ContentReason>()
  const folders = new Map<string, ContentReason>()
  for (const reason of CONTENT_REASONS) {
    for (const path of report[reason] ?? []) {
      if (path.endsWith('/')) folders.set(path.slice(0, -1), reason)
      else files.set(path, reason)
    }
  }
  return {
    reasonOf(path) {
      const own = files.get(path)
      if (own || folders.size === 0) return own
      for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
        const above = folders.get(path.slice(0, i))
        if (above) return above
      }
      return undefined
    },
  }
}

/**
 * The report of `found`: a folder of `all` (every file of the repository) whose files all have the same reason becomes
 * one row. At most `max` rows, the ones that stand for the most files first; `cut` says that some did not fit.
 */
export function contentReportOf(found: ReadonlyMap<string, ContentReason>, all: Iterable<string>, max: number): { report: ContentReport; cut: boolean } {
  if (found.size === 0) return { report: {}, cut: false }
  const total = new Map<string, number>()
  const same = new Map<string, number>()
  const add = (map: Map<string, number>, path: string, prefix: string) => {
    for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
      const key = prefix + path.slice(0, i)
      map.set(key, (map.get(key) ?? 0) + 1)
    }
  }
  for (const path of all) add(total, path, '')
  for (const [path, reason] of found) add(same, path, `${reason}:`)
  const rows = new Map<string, { reason: ContentReason; path: string; files: number }>()
  for (const [path, reason] of found) {
    let row = path
    for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
      const folder = path.slice(0, i)
      if (same.get(`${reason}:${folder}`) !== total.get(folder)) break
      row = `${folder}/`
    }
    const seen = rows.get(row)
    if (seen) seen.files++
    else rows.set(row, { reason, path: row, files: 1 })
  }
  const ordered = [...rows.values()].sort((a, b) => b.files - a.files || (a.path < b.path ? -1 : 1))
  const report: Partial<Record<ContentReason, string[]>> = {}
  for (const row of ordered.slice(0, max)) (report[row.reason] ??= []).push(row.path)
  return { report, cut: ordered.length > max }
}

// ── the rules of a repository ───────────────────────────────────────────────

/** What decided about a file. `type` is its name, type, size or bytes. */
export const RULE_CAUSES = ['always', 'ignore_file', 'setting', 'attributes', 'folder', 'file_name', 'header', 'type'] as const
export type RuleCause = (typeof RULE_CAUSES)[number]

export interface RuleVerdict {
  verdict: PathVerdict
  /** It is indexed as plain text only: the reader of its type could not read it (CIX-8), or reads its names only (CIX-6). */
  asText?: true
  /** What tells the files of the reason apart, never a path (`LeftOutGroup.label`); null when nothing does. */
  label: string | null
  /** What left the file out; null when it is counted. */
  cause: RuleCause | null
  /** The folder the cause speaks of (`always`, `setting`, `folder`), from the repository's root. */
  folder?: string
}

export interface RepositoryRulesInput {
  /** Every file of the repository (no submodule, no symbolic link), relative to its root. */
  files: Iterable<string>
  /** The texts of `ruleFilesOf(files)`, without those over `RULE_FILE_MAX_BYTES`. */
  ruleFiles?: readonly RuleFile[]
  rules?: CodeRules
  /** What the runner found in the files. */
  content?: ContentFacts
  /** The files are Git's own blobs, not a checkout's: of a file kept in Git LFS the blob is its pointer. */
  blobs?: boolean
  /** Tests: one limit for the size of every file, instead of its type's. */
  maxBytes?: number
}

/** A folder's name as a label: 100 characters at most (`LeftOutGroup.label`), never half of one. */
const shortLabel = (name: string): string => (name.length <= 100 ? name : name.slice(0, 100).replace(/[\ud800-\udbff]$/, ''))

const IN_LFS = 'filter=lfs'
const ATTRIBUTES = ['linguist-vendored', 'linguist-generated', IN_LFS] as const
type Attribute = (typeof ATTRIBUTES)[number]

/** The rules of one file, at the folder it is in. */
interface RuleLayer<L> {
  folder: string
  depth: number
  lines: L[]
}

/** What holds for every file of a folder, from its path. */
interface FolderState {
  skipped: string | null
  skippedPath: string
  /** The last ignore rule that said something of the folder or one above it. */
  ignored: boolean | null
  choice: FolderChoice | null
  /** The highest folder above the file that is copied, and the one that is generated. */
  copied: { folder: string; name: string } | null
  generated: { folder: string; name: string } | null
  attributes: RuleLayer<AttributeLine<Attribute>>[]
}

/** A folder that a rule or a choice speaks of, for the project's setting. */
export interface RuleFolder {
  /** '' for the repository's root. */
  path: string
  /** Counted by a choice, or why its files are left out. */
  verdict: PathVerdict
  cause: RuleCause
  sign: FolderSign | null
  /** Files left out here (or, for a counted folder, its files). */
  files: number
  /** Those of them that would be counted without the rules. */
  code: number
  /** Only some files of the folder, not the whole of it. */
  partial: boolean
  /** The choice the project made for this very folder; with the cause `ignore_file` it does not hold. */
  choice: FolderChoiceKind | null
}

/**
 * The rules of one repository, made from its whole list of files. Asking for a verdict reads nothing.
 */
export class RepositoryRules {
  private readonly maxBytes: number | null
  private readonly off: boolean
  private readonly content: ContentFacts | undefined
  private readonly blobs: boolean
  private readonly choices: ReadonlyMap<string, FolderChoice>
  private readonly ignores: RuleLayer<IgnoreLine>[] = []
  private readonly attributes: RuleLayer<AttributeLine<Attribute>>[] = []
  private readonly folders = new Map<string, FolderState>()
  /** The folders of Drools' projects: a workbook in one of them can be a decision table (CIX-8). */
  private readonly ruleRoots: string[] = []
  /** The folders whose name and content say that they are copied or generated, with the sign. */
  private readonly signs = new Map<string, { kind: FolderFacts['kind']; sign: FolderSign }>()

  constructor(input: RepositoryRulesInput) {
    this.maxBytes = input.maxBytes ?? (input.rules?.plainFiles ? INDEXED_FILE_MAX_BYTES : null)
    this.off = input.rules?.off === true
    this.content = this.off ? undefined : input.content
    this.blobs = input.blobs === true
    this.choices = new Map(this.off ? [] : (input.rules?.choices ?? []).map(c => [c.folder, c]))
    let ignoreLines = 0
    let attributeLines = 0
    // nearest the root first, as `ruleFilesOf` lists them, so that both sides cut at the same line
    for (const file of [...(input.ruleFiles ?? [])].sort((a, b) => depthOf(a.path) - depthOf(b.path) || (a.path < b.path ? -1 : 1))) {
      const folder = folderOf(file.path)
      const depth = folder ? depthOf(folder) : 0
      if (nameOf(file.path) === IGNORE_FILE) {
        // letters of either case, as the index has read this file from the start
        const lines = parseIgnoreLines(file.text, true).slice(0, RULE_LINES_MAX - ignoreLines)
        ignoreLines += lines.length
        if (lines.length > 0) this.ignores.push({ folder, depth, lines })
      } else if (!this.off) {
        const lines = parseAttributeLines(file.text, ATTRIBUTES).slice(0, RULE_LINES_MAX - attributeLines)
        attributeLines += lines.length
        if (lines.length > 0) this.attributes.push({ folder, depth, lines })
      }
    }
    if (this.off) return
    this.readSigns(input.files)
    for (const path of input.files) if (RULE_PROJECT_RE.test(path)) this.ruleRoots.push(path.replace(RULE_PROJECT_RE, '$1'))
  }

  /** The verdict on the file at `path` of `size` bytes, or null when its size is not known. */
  verdict(path: string, size: number | null): RuleVerdict {
    const at = this.folder(folderOf(path))
    if (at.skipped !== null) return { verdict: skippedDirReason(at.skipped), label: at.skipped, cause: 'always', folder: at.skippedPath }
    const ignored = this.ignores.length > 0 ? this.ignoredOf(path, false, at.ignored) : null
    if (ignored) return { verdict: 'ignored', label: IGNORE_FILE, cause: 'ignore_file' }
    if (this.off) return this.byType(path, size, 'minified')
    if (ignored === false) return this.byType(path, size, 'none')
    if (at.choice) {
      if (at.choice.choice === 'count') return this.byType(path, size, 'none')
      return { verdict: 'setting', label: shortLabel(nameOf(at.choice.folder)), cause: 'setting', folder: at.choice.folder }
    }
    const said = at.attributes.length > 0 ? this.attributesOf(path, at.attributes) : null
    const vendored = said?.['linguist-vendored'] ?? null
    const generated = said?.['linguist-generated'] ?? null
    if (vendored) return { verdict: 'dependency', label: ATTRIBUTES_FILE, cause: 'attributes' }
    if (generated) return { verdict: 'generated', label: ATTRIBUTES_FILE, cause: 'attributes' }
    const copied = vendored === false ? null : at.copied
    const built = generated === false ? null : at.generated
    // both: the one nearer the root holds the other
    if (copied && (!built || copied.folder.length <= built.folder.length)) return { verdict: 'dependency', label: copied.name, cause: 'folder', folder: copied.folder }
    if (built) return { verdict: 'generated', label: built.name, cause: 'folder', folder: built.folder }
    const byType = this.byType(path, size, generated === false ? 'none' : 'all')
    if (byType.verdict === 'indexed' && generated === null && this.content?.reasonOf(path) === 'generated') return { verdict: 'generated', label: null, cause: 'header' }
    return byType
  }

  /**
   * Whether the content of the file at `path`, whose name does not say what it is (`canBeMember`), decides about it: no
   * folder, rule file or choice leaves it out, and the rules are on.
   */
  asksContent(path: string): boolean {
    if (this.off) return false
    const { cause } = this.verdict(path, null)
    return cause === null || cause === 'type'
  }

  /** Whether the first lines of a file that is counted so far decide about it: nothing above them said that it counts. */
  asksHeader(path: string): boolean {
    if (this.off || !hasGeneratedHeader(path)) return false
    const at = this.folder(folderOf(path))
    if (at.choice || (this.ignores.length > 0 && this.ignoredOf(path, false, at.ignored) === false)) return false
    return at.attributes.length === 0 || (this.attributesOf(path, at.attributes)['linguist-generated'] ?? null) === null
  }

  /**
   * Whether a folder holds nothing that is counted, whatever is in it: a folder that is never entered, or one that an
   * ignore file, the setting or its own shape leaves out while nothing below it says otherwise. The index does not
   * watch it.
   */
  leavesOutFolder(path: string): boolean {
    const at = this.folder(path)
    if (at.skipped !== null || at.ignored) return true
    if (this.off || at.ignored === false || at.choice?.choice === 'count') return false
    if (!at.choice && !at.copied && !at.generated) return false
    const below = `${path}/`
    const speaksBelow = (folder: string) => folder === path || folder.startsWith(below)
    for (const folder of this.choices.keys()) if (speaksBelow(folder) && folder !== path) return false
    // a pattern of an ignore file or of the attributes can take single files back in
    if (this.ignores.some(l => l.lines.some(line => line.negate))) return false
    return at.choice !== null || !this.attributes.some(l => l.lines.some(line => line.states['linguist-vendored'] === false || line.states['linguist-generated'] === false))
  }

  /**
   * Whether adding or removing the file at `path` can change the verdict on other files: it is a rule file, or a sign of
   * the folder it is in. With `exactly` every file of such a folder counts, because a sign can be a share of its files.
   */
  isSign(path: string, exactly = false): boolean {
    if (isRuleFile(path)) return true
    if (this.off) return false
    if (RULE_PROJECT_RE.test(path)) return true
    const names = path.toLowerCase().split('/')
    const name = names.pop()!
    const kinds = names.map(kindOf)
    if (!kinds.some(k => k === 'copied' || k === 'built')) return false
    return exactly || LIBRARY_FILE_RE.test(name) || BUILT_FILE_RE.test(name) || name === 'modules.txt' || /^installed\.(?:json|php)$/.test(name) || name === 'godeps.json'
  }

  /**
   * The folders that the rules or the project's choices speak of among `files`, the ones with the most files first. A
   * verdict on single files (attributes, an ignore file, names and headers) is shown at the highest folder whose files
   * all have it, else at the file's own folder (`partial`).
   */
  ruleFolders(files: Iterable<{ path: string; size: number | null }>): RuleFolder[] {
    const total = new Map<string, number>()
    const single = new Map<string, number>()
    const rows = new Map<string, RuleFolder>()
    const loose: Array<{ path: string; verdict: PathVerdict; cause: RuleCause; code: boolean }> = []
    const counted = [...this.choices.values()].filter(c => c.choice === 'count')
    const add = (map: Map<string, number>, path: string, prefix = '') => {
      for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
        const key = prefix + path.slice(0, i)
        map.set(key, (map.get(key) ?? 0) + 1)
      }
    }
    const isCode = (path: string, size: number | null) => skippedDirOf(path) === null && this.byType(path, size, 'minified').verdict === 'indexed'
    const row = (path: string, verdict: PathVerdict, cause: RuleCause, code: boolean, partial = false) => {
      const key = `${cause}:${verdict}:${path}`
      let r = rows.get(key)
      if (!r) {
        rows.set(key, (r = { path, verdict, cause, sign: cause === 'folder' ? (this.signs.get(path)?.sign ?? null) : null, files: 0, code: 0, partial, choice: cause === 'setting' ? (this.choices.get(path)?.choice ?? null) : null }))
      }
      r.files++
      if (code) r.code++
    }
    for (const { path, size } of files) {
      add(total, path)
      const v = this.verdict(path, size)
      if (v.cause !== 'ignore_file') for (const c of counted) if (path.startsWith(`${c.folder}/`)) row(c.folder, 'indexed', 'setting', isCode(path, size))
      if (v.cause === null || v.cause === 'type') continue
      const code = isCode(path, size)
      if (v.folder !== undefined) {
        row(v.folder, v.verdict, v.cause, code)
        continue
      }
      loose.push({ path, verdict: v.verdict, cause: v.cause, code })
      add(single, path, `${v.cause}:`)
    }
    for (const f of loose) {
      let whole: string | null = null
      for (let i = f.path.lastIndexOf('/'); i > 0; i = f.path.lastIndexOf('/', i - 1)) {
        const folder = f.path.slice(0, i)
        if (single.get(`${f.cause}:${folder}`) !== total.get(folder)) break
        whole = folder
      }
      row(whole ?? folderOf(f.path), f.verdict, f.cause, f.code, whole === null)
    }
    // a choice for a folder that has no file any more still shows, so that it can be taken back
    for (const c of this.choices.values()) {
      const ignored = rows.get(`ignore_file:ignored:${c.folder}`)
      if (ignored && !ignored.partial) {
        // an ignore file that came after the choice holds instead of it: one row, with the choice to take back
        ignored.choice = c.choice
        continue
      }
      const verdict = c.choice === 'count' ? 'indexed' : 'setting'
      if (!rows.has(`setting:${verdict}:${c.folder}`)) rows.set(`setting:${verdict}:${c.folder}`, { path: c.folder, verdict, cause: 'setting', sign: null, files: 0, code: 0, partial: false, choice: c.choice })
    }
    return [...rows.values()].sort((a, b) => b.files - a.files || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.cause < b.cause ? -1 : 1))
  }

  /** The largest file at `path` that is read. */
  maxBytesOf(path: string): number {
    return this.maxBytes ?? indexedMaxBytes(path)
  }

  private byType(path: string, size: number | null, names: 'all' | 'minified' | 'none'): RuleVerdict {
    const named = classifyName(path, names)
    const found = this.content?.reasonOf(path)
    const verdict = (named === 'binary' || named === 'unknown_type') && (this.isInRuleProject(path) || (found !== undefined && canBeMember(path))) ? 'indexed' : named
    if (verdict === 'generated' && names === 'all' && classifyName(path, 'none') !== 'generated') return { verdict, label: null, cause: 'file_name' }
    if (verdict !== 'indexed') return { verdict, label: verdict === 'unknown_type' || verdict === 'ignored' ? leftOutLabel(path, verdict) : null, cause: 'type' }
    if (isEncodedBy(path, found)) return { verdict: 'generated', label: WRAPPED_LABEL, cause: 'type' }
    if (found === 'unknown_type') return { verdict: found, label: leftOutLabel(path, found), cause: 'type' }
    if (found === 'pointer' || this.isPointer(path, size)) return { verdict: 'too_large', label: LFS_LABEL, cause: 'type' }
    if ((size !== null && size > this.maxBytesOf(path)) || found === 'too_large') return { verdict: 'too_large', label: null, cause: 'type' }
    if (found === 'binary') return { verdict: 'binary', label: null, cause: 'type' }
    return { verdict, label: null, cause: null, ...(found === 'damaged' || found === 'names_only' || readsNamesOnly(path) ? { asText: true } : {}) }
  }

  /** Whether the file at `path` can be a decision table of a Drools project: its content says whether it is one. */
  private isInRuleProject(path: string): boolean {
    return this.ruleRoots.length > 0 && canHoldDecisionTable(path) && this.ruleRoots.some(root => path.startsWith(root))
  }

  /** Whether Git's blob at `path` is a pointer: `.gitattributes` keeps the file in Git LFS, and the blob is as small as one. */
  private isPointer(path: string, size: number | null): boolean {
    if (!this.blobs || (size !== null && size >= LFS_POINTER_MAX_BYTES)) return false
    const { attributes } = this.folder(folderOf(path))
    return attributes.length > 0 && this.attributesOf(path, attributes)[IN_LFS] === true
  }

  /** Counts, for each folder with one of the names, what could be a sign of it. */
  private readSigns(files: Iterable<string>): void {
    const facts = new Map<string, FolderFacts>()
    /** The folders with one of the names above a file, by the file's folder; null in a folder that is never entered. */
    const candidates = new Map<string, string[] | null>()
    const candidatesOf = (folder: string): string[] | null => {
      let found = candidates.get(folder)
      if (found !== undefined) return found
      if (!folder) found = []
      else if (skippedDirOf(`${folder}/`) !== null) found = null
      else {
        const parent = candidatesOf(folderOf(folder))
        const kind = kindOf(nameOf(folder).toLowerCase())
        if (parent && kind) {
          facts.set(folder, { kind, files: 0, minified: 0, built: 0, libraries: new Set(), list: false })
          found = [...parent, folder]
        } else found = parent
      }
      candidates.set(folder, found)
      return found
    }
    for (const path of files) {
      const folder = folderOf(path)
      const above = candidatesOf(folder)
      if (!above || above.length === 0) continue
      const name = nameOf(path).toLowerCase()
      const library = LIBRARY_FILE_RE.test(name)
      const minified = MINIFIED_FILE_RE.test(name)
      const built = BUILT_FILE_RE.test(name)
      for (const candidate of above) {
        const f = facts.get(candidate)!
        f.files++
        if (minified) f.minified++
        if (built) f.built++
        if (f.kind !== 'copied') continue
        // a licence of the folder itself says nothing of what is in it
        if (library && folder !== candidate && f.libraries.size < SIGN_LIBRARIES) f.libraries.add(folder)
        if (LIBRARY_LISTS.has(path.slice(candidate.length + 1).toLowerCase())) f.list = true
      }
    }
    for (const [folder, f] of facts) {
      const sign = signOf(f)
      if (sign) this.signs.set(folder, { kind: f.kind, sign })
    }
  }

  private folder(path: string): FolderState {
    let state = this.folders.get(path)
    if (state) return state
    if (!path) {
      state = { skipped: null, skippedPath: '', ignored: null, choice: null, copied: null, generated: null, attributes: this.attributes.filter(a => a.folder === '') }
    } else {
      const above = this.folder(folderOf(path))
      const name = nameOf(path)
      const skipped = above.skipped ?? skippedDirOf(`${name}/`)
      const sign = this.signs.get(path)
      const own = this.attributes.filter(a => a.folder === path)
      state = {
        skipped,
        skippedPath: above.skipped !== null ? above.skippedPath : path,
        ignored: skipped === null && this.ignores.length > 0 ? this.ignoredOf(path, true, above.ignored) : null,
        choice: this.choices.get(path) ?? above.choice,
        copied: above.copied ?? (sign?.kind === 'copied' ? { folder: path, name } : null),
        generated: above.generated ?? (sign && sign.kind !== 'copied' ? { folder: path, name } : null),
        attributes: own.length > 0 ? [...above.attributes, ...own] : above.attributes,
      }
    }
    this.folders.set(path, state)
    return state
  }

  /** What the ignore files say of a path in a folder they say `above` of: a folder left out stays so, as in Git. */
  private ignoredOf(path: string, isDir: boolean, above: boolean | null): boolean | null {
    if (above) return true
    const names = path.toLowerCase().split('/')
    for (let l = this.ignores.length - 1; l >= 0; l--) {
      const layer = this.ignores[l]!
      if (layer.folder && !path.startsWith(`${layer.folder}/`)) continue
      for (let i = layer.lines.length - 1; i >= 0; i--) {
        const line = layer.lines[i]!
        if (pathMatches(line.pattern, names, layer.depth, isDir, true)) return !line.negate
      }
    }
    return above
  }

  /** The last word of the attribute files of a file's folders on each attribute. */
  private attributesOf(path: string, layers: readonly RuleLayer<AttributeLine<Attribute>>[]): Partial<Record<Attribute, AttributeState>> {
    const said: Partial<Record<Attribute, AttributeState>> = {}
    const names = path.split('/')
    let open: number = ATTRIBUTES.length
    for (let l = layers.length - 1; l >= 0 && open > 0; l--) {
      const layer = layers[l]!
      for (let i = layer.lines.length - 1; i >= 0 && open > 0; i--) {
        const line = layer.lines[i]!
        if (ATTRIBUTES.every(a => a in said || !(a in line.states))) continue
        if (!pathMatches(line.pattern, names, layer.depth, false)) continue
        for (const a of ATTRIBUTES) {
          if (a in said || !(a in line.states)) continue
          said[a] = line.states[a]!
          open--
        }
      }
    }
    return said
  }
}
