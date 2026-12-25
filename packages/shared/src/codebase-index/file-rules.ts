/**
 * Which files the codebase index takes, by path alone (no file system), and why it leaves the others out: the folders
 * it never enters, the text formats it reads (`FILE_TYPES`, file-types.ts) and the generated files it leaves out.
 * `walker.ts` applies these with the ignore files and each file's size; platform-api's code coverage (BRN-2) applies
 * them to a repository's tree, where Git already left ignored files out.
 *
 * `classifyPath` (CIX-1) gives every path exactly one verdict: `indexed`, or the first reason that holds, in this order:
 * a folder of its path (`dependency`, `generated` or `ignored`), its name (`lock_file`, `generated`, `ignored`,
 * `binary`), a type the index does not read (`unknown_type`), its size (`too_large`). Two reasons need more than a path
 * and are given by who knows them: `ignored` by an ignore file, and `over_limit` (more files than the index takes), both
 * by the runner (`CodebaseIndex.leftOut`).
 *
 * What a repository says of itself, by the shape of its folders, its rule files and a project's setting (CIX-5), needs
 * its whole list of files: `repository-rules.ts` builds on this file, and is what the index, the coverage and the drift
 * lists ask.
 *
 * Browser-safe and free of Node imports (`@nexgile/shared/codebase-index/file-rules`).
 */
import { FILE_TYPES, fileTypeOf } from './file-types.ts'
import { canBeMember } from './mainframe-code.ts'
import { isMetadataWithoutRules } from './metadata-symbols.ts'
import { fileExtension } from './symbols.ts'
import { TEMPLATE_LANGUAGES } from './template-symbols.ts'

export { FILE_TYPES, fileTypeOf, graphEndings, type FileGroup, type FileType } from './file-types.ts'
export { canBeMember } from './mainframe-code.ts'

/**
 * Why the index left a file out:
 *
 * - `unknown_type`: no type the index reads (counted by extension);
 * - `dependency`: in a folder of downloaded or copied libraries;
 * - `generated`: in a folder of caches or build output, a file a generator, a bundler or a designer wrote, by its name
 *   or by its first lines, or a map or snapshot file;
 * - `binary`: a picture, font, archive, compiled or office file, or text by its name with binary content;
 * - `lock_file`: a package manager's lock file;
 * - `too_large`: a readable type over its limit (`indexedMaxBytes`);
 * - `ignored`: version control and tool settings, keys, what an ignore file names, and the files of a platform's
 *   configuration that hold no rule (`METADATA_LABEL`, CIX-7);
 * - `over_limit`: more files than the index takes;
 * - `setting`: in a folder the project's setting leaves out (CIX-5).
 */
export const LEFT_OUT_REASONS = ['unknown_type', 'dependency', 'generated', 'binary', 'lock_file', 'too_large', 'ignored', 'over_limit', 'setting'] as const
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number]
export type PathVerdict = 'indexed' | LeftOutReason

/** Folders never indexed, ignored or not, with the reason their files are left out for. */
const SKIPPED_DIR_REASONS = new Map<string, 'dependency' | 'generated' | 'ignored'>([
  // libraries a package manager downloads
  ...(['node_modules', 'bower_components', '.venv', 'venv', 'Pods'] as const).map(d => [d, 'dependency'] as const),
  // caches and build output of common tools
  ...([
    '__pycache__', '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.next', '.nuxt', '.svelte-kit', '.turbo',
    '.cache', '.parcel-cache', '.gradle', 'DerivedData', '.dart_tool',
  ] as const).map(d => [d, 'generated'] as const),
  // version control data and the settings of tools
  ...(['.git', '.hg', '.svn', '.jj', '.idea', '.terraform', '.nexgile', '.claude'] as const).map(d => [d, 'ignored'] as const),
])

/** Folders never indexed, ignored or not (dependencies, VCS data, caches, build output of common tools). */
export const ALWAYS_SKIPPED_DIRS: ReadonlySet<string> = new Set(SKIPPED_DIR_REASONS.keys())

/** Text formats worth indexing, from the table. */
const INDEXED_EXTENSIONS = new Set(FILE_TYPES.filter(t => t.index).flatMap(t => t.extensions))

/** File names worth indexing whatever their extension, from the table. */
const INDEXED_FILENAMES = new Set(FILE_TYPES.filter(t => t.index).flatMap(t => t.names ?? []))

/** Every ending of the table by itself: one that is here and not indexed stays an unknown type. */
const BY_LAST_PART = new Set(FILE_TYPES.flatMap(t => t.extensions))

/** Generated files that would drown real code in search results. */
const LOCK_FILENAMES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock',
  'poetry.lock', 'composer.lock', 'gemfile.lock', 'go.sum', 'uv.lock', 'pipfile.lock', 'chart.lock',
])

/** Source maps and test snapshots: no code, whatever a repository says of them. */
const MAP_OR_SNAPSHOT_RE = /\.(?:map|snap)$/
/** Minified scripts and styles. */
const MINIFIED_RE = /\.min\.(?:js|css)$/
/**
 * Files a tool writes, by name (CIX-5): minified ones of any type, the output of protocol buffers (`*.pb.go`,
 * `*_pb2.py`, `*.pb.cc`, `*_pb.js`), of Dart's and .NET's generators (`*.g.dart`, `*.g.cs`), of whatever writes
 * `*.generated.*`, and the half of a .NET form that its designer writes (`*.designer.cs`). Other languages have no
 * designer files: `theme.designer.ts` is someone's own.
 */
const GENERATED_NAME_RE = new RegExp([
  String.raw`\.min\.[a-z]{1,8}$`,
  String.raw`\.generated\.[a-z0-9]{1,12}$`,
  String.raw`\.designer\.(?:cs|vb|fs)$`,
  String.raw`\.g(?:\.i)?\.(?:cs|vb)$`,
  String.raw`\.(?:g|freezed)\.dart$`,
  String.raw`\.pb(?:\.gw)?\.go$|\.pb\.(?:cc|h)$|_pb2(?:_grpc)?\.pyi?$|_pb\.(?:js|d\.ts)$`,
].join('|'))

/** Settings of version control, editors and package managers: no code, and one in nearly every repository. */
const TOOL_FILENAMES = new Set([
  '.gitignore', '.gitattributes', '.gitmodules', '.gitkeep', '.keep', '.mailmap', '.git-blame-ignore-revs', '.hgignore', '.nexgileignore',
  '.dockerignore', '.npmignore', '.eslintignore', '.prettierignore', '.stylelintignore', '.helmignore', '.vercelignore', '.gcloudignore',
  '.editorconfig', '.npmrc', '.nvmrc', '.node-version', '.python-version', '.ruby-version', '.tool-versions', '.yarnrc', '.prettierrc',
  '.eslintrc', '.babelrc', '.browserslistrc', '.ds_store',
])

/** Environment files (`.env`, `.env.local`) and keys: they hold secrets, so nothing reads them. */
const SECRET_NAME_RE = /^\.env(?:\.|$)|\.(?:pem|key|crt|cer|der|csr|p8|p12|pfx|jks|keystore|kdbx|gpg|asc)$/

/** The endings of templates: `.env.erb`, `.env.template` and `server.key.j2` make a file of secrets, and are left out as it is (CIX-3). */
const TEMPLATE_EXTENSIONS = new Set(FILE_TYPES.filter(t => TEMPLATE_LANGUAGES.includes(t.language) || t.language === 'Text template').flatMap(t => t.extensions))

/** What is known not to be text, by extension. */
const BINARY_EXTENSIONS = new Set([
  // pictures and drawings
  'png', 'jpg', 'jpeg', 'jpe', 'jfif', 'gif', 'bmp', 'ico', 'icns', 'cur', 'webp', 'avif', 'heic', 'heif', 'tif', 'tiff', 'psd', 'ai', 'eps', 'xcf',
  'tga', 'dds', 'ktx', 'exr', 'hdr', 'svgz', 'sketch', 'fig', 'xd', 'vsd', 'vsdx',
  // fonts
  'ttf', 'otf', 'ttc', 'woff', 'woff2', 'eot', 'pfb',
  // archives and packages
  'zip', 'gz', 'tgz', 'tar', 'bz2', 'xz', 'zst', 'lz4', '7z', 'rar', 'jar', 'war', 'ear', 'aar', 'nupkg', 'snupkg', 'vsix', 'whl', 'egg', 'gem',
  'apk', 'aab', 'ipa', 'dmg', 'iso', 'deb', 'rpm', 'msi', 'cab', 'crx', 'xpi',
  // compiled files
  'exe', 'dll', 'so', 'dylib', 'a', 'lib', 'o', 'obj', 'ko', 'pdb', 'class', 'pyc', 'pyo', 'pyd', 'wasm', 'bin', 'elc', 'beam', 'node', 'dex', 'ilk', 'pch',
  // office documents
  'pdf', 'doc', 'docx', 'dotx', 'xls', 'xlsx', 'xlsm', 'xlsb', 'ppt', 'pptx', 'pps', 'ppsx', 'odt', 'ods', 'odp', 'one', 'mpp', 'pages', 'numbers',
  // sound and video
  'mp3', 'mp4', 'm4a', 'm4v', 'wav', 'ogg', 'oga', 'ogv', 'flac', 'aac', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'flv', 'mpg', 'mpeg', 'mid',
  // 3D models and data files of programs
  'glb', 'fbx', 'blend', 'db', 'sqlite', 'sqlite3', 'mdb', 'accdb', 'mdf', 'ldf', 'pkl', 'parquet', 'npy', 'npz', 'onnx', 'h5', 'swf',
])

const baseNameOf = (relPath: string) => relPath.slice(relPath.lastIndexOf('/') + 1).toLowerCase()

/**
 * How far the names of generated files count: minified files, maps and snapshots only (`minified`: by a path alone), all
 * of them (`all`: by a repository's rules), or maps and snapshots only (`none`: someone said that the file counts).
 */
export type GeneratedNames = 'all' | 'minified' | 'none'

/** A decision table of Drools by its name; in a project of Drools other workbooks can be one too (`RepositoryRules`). */
const DECISION_TABLE_RE = /\.drl\.(?:xlsx|csv)$/
/** Processes and decisions that are kept as `.xml` and say so in their name. */
const RULES_XML_RE = /\.(?:bpmn\d*|dmn)\.xml$/

/**
 * A solution of Power Platform by the name that its export gives it (DBR-9): the solution's, its version, and whether it is
 * managed: `Purchasing_1_2_0_5.zip`, `Purchasing_1_2_0_5_managed.zip`. No other package is opened for the index.
 */
const SOLUTION_RE = /_\d+(?:_\d+){1,3}(?:_managed)?\.zip$/
/** An update set of ServiceNow, and the contents of a table of SAP, by the names that their exports give them. */
const EXPORT_RE = /^sys_remote_update_set.*\.xml$|\.tabu\.json$/

/**
 * Which classes of a Java system stand for an interface: a file with the interface's full name, `META-INF/services/java.sql.Driver`.
 * Nothing in the code names these classes, and the name's last part is no extension.
 */
const JAVA_SERVICES_RE = /(?:^|\/)META-INF\/services\/[A-Za-z_$][\w$.]*$/

/** Whether a decision table of Drools can be in a file with this ending. */
export const canHoldDecisionTable = (relPath: string): boolean => /\.(?:xlsx|csv)$/i.test(relPath)

/** The verdict of a file's name alone, without its folders and its size. */
export function classifyName(relPath: string, generated: GeneratedNames = 'minified'): PathVerdict {
  const base = baseNameOf(relPath)
  if (DECISION_TABLE_RE.test(base) || SOLUTION_RE.test(base)) return 'indexed'
  if (LOCK_FILENAMES.has(base)) return 'lock_file'
  if (MAP_OR_SNAPSHOT_RE.test(base)) return 'generated'
  if (generated === 'all' ? GENERATED_NAME_RE.test(base) : generated === 'minified' && MINIFIED_RE.test(base)) return 'generated'
  if (INDEXED_FILENAMES.has(base) || JAVA_SERVICES_RE.test(relPath)) return 'indexed'
  if (isMetadataWithoutRules(base)) return 'ignored'
  const ext = fileExtension(base)
  if (INDEXED_EXTENSIONS.has(ext)) return TEMPLATE_EXTENSIONS.has(ext) && SECRET_NAME_RE.test(base.slice(0, -ext.length - 1)) ? 'ignored' : 'indexed'
  if (TOOL_FILENAMES.has(base) || SECRET_NAME_RE.test(base)) return 'ignored'
  if (BINARY_EXTENSIONS.has(ext)) return 'binary'
  // by an ending of two parts (`app.src`), or a build file's name with something behind it (`Dockerfile.mme`)
  return !BY_LAST_PART.has(ext) && fileTypeOf(base, ext)?.index ? 'indexed' : 'unknown_type'
}

/** Whether a file name looks like an indexable text file (before reading it). */
export function isIndexableFileName(relPath: string): boolean {
  return classifyName(relPath) === 'indexed'
}

export function isAlwaysSkippedDir(name: string): boolean {
  return ALWAYS_SKIPPED_DIRS.has(name)
}

/** Files larger than this are not indexed: data, settings, pages and documents, whose large ones are exports and dumps. */
export const INDEXED_FILE_MAX_BYTES = 512 * 1024
/**
 * The same for source code (CIX-9), whose largest file is often the most important one of an old system, for the
 * metadata of Salesforce, where one file can hold an object with all its rules (CIX-7), for processes and decision
 * tables (CIX-8), for the exports of platforms, where one file holds everything that was set up (DBR-9), and for the
 * members of a mainframe's libraries (CIX-6), whose names do not say what they are.
 */
export const SOURCE_FILE_MAX_BYTES = 4 * 1024 * 1024

/** The largest file at `relPath` that the index reads, by its type. PL/SQL is data's language, and its packages are programs. */
export function indexedMaxBytes(relPath: string): number {
  const base = baseNameOf(relPath)
  const type = fileTypeOf(base, fileExtension(base))
  return type?.group === 'source' || type?.language === 'PL/SQL' || type?.language === 'Salesforce metadata' || base.endsWith('-meta.xml')
    || RULES_XML_RE.test(base) || base.endsWith('.xlsx') || SOLUTION_RE.test(base) || EXPORT_RE.test(base) || canBeMember(base)
    ? SOURCE_FILE_MAX_BYTES
    : INDEXED_FILE_MAX_BYTES
}

/** The first folder of a path that is never entered; null when none is. */
export function skippedDirOf(relPath: string): string | null {
  for (let from = 0, to = relPath.indexOf('/'); to >= 0; from = to + 1, to = relPath.indexOf('/', from)) {
    const dir = relPath.slice(from, to)
    if (ALWAYS_SKIPPED_DIRS.has(dir)) return dir
  }
  return null
}

/** The reason of an always skipped folder's files. */
export const skippedDirReason = (dir: string): 'dependency' | 'generated' | 'ignored' => SKIPPED_DIR_REASONS.get(dir)!

/**
 * The verdict on the file at `relPath` (forward slashes, relative to the repository root) of `size` bytes, or null when
 * the size is not known: `indexed`, or why it is left out (see the file comment).
 */
export function classifyPath(relPath: string, size: number | null, maxBytes: number = indexedMaxBytes(relPath)): PathVerdict {
  const dir = skippedDirOf(relPath)
  if (dir !== null) return skippedDirReason(dir)
  const verdict = classifyName(relPath)
  return verdict === 'indexed' && size !== null && size > maxBytes ? 'too_large' : verdict
}

/**
 * Whether the index takes the file at `relPath`: no folder of its path is always skipped and its name is an indexable
 * text file's. Its size is checked apart (`indexedMaxBytes`).
 */
export function isIndexedPath(relPath: string): boolean {
  return classifyPath(relPath, null) === 'indexed'
}

// ── counting what was left out ──────────────────────────────────────────────

/** Files left out for one reason; `label` says which of them (`leftOutLabel`), null when nothing tells them apart. */
export interface LeftOutGroup<R extends string = LeftOutReason> {
  reason: R
  label: string | null
  files: number
}

export interface LeftOut<R extends string = LeftOutReason> {
  /** Every file left out. */
  files: number
  /** By reason and label, the largest first; what does not fit is added up per reason under a null label. */
  groups: LeftOutGroup<R>[]
  /** Files that are in the index all the same, but whose code or rules are not read; absent without any. */
  asText?: ReadAsText[]
}

/**
 * Files that are searched as plain text, by their type (`asTextLabel`): its reader could not read them (CIX-8: a process
 * or a decision table that is damaged or names other documents), or reads the names in them only (CIX-6: assembler,
 * `NAMES_ONLY_LABEL`).
 */
export interface ReadAsText {
  label: string
  files: number
}

/** The type of a file that is read as plain text, for whoever counts such files. */
export const asTextLabel = (relPath: string): string => fileTypeOf('', fileExtension(relPath))?.language ?? (canBeMember(relPath) ? NAMES_ONLY_LABEL : '')

/** The type of whose files only the names are read (`FileType.namesOnly`); of the members without an ending no other is read so. */
export const NAMES_ONLY_LABEL = 'Assembler'

/** Whether only the names in the file at `relPath` are read, by its ending. */
export const readsNamesOnly = (relPath: string): boolean => fileTypeOf('', fileExtension(relPath))?.namesOnly === true

/** Groups kept in one answer. */
export const LEFT_OUT_GROUPS = 40
/** The share of a repository's files of unknown type from which its coverage gets a note beside the figure. */
export const UNKNOWN_TYPE_NOTE_SHARE = 0.05

/** The label of what a platform's configuration has without a rule: page layouts, translations, the lines beside each class. */
export const METADATA_LABEL = 'metadata'

const LABEL_EXTENSION_RE = /^[\p{L}\p{N}_+-]{1,24}$/u

/**
 * What tells the files of one reason apart, never a path: for `unknown_type` the extension with its dot (`.xyz`), or
 * '' for a name without a usable one; for a reason a folder gives, that folder's name (`node_modules`); `METADATA_LABEL`
 * for a platform's files without a rule; else null.
 */
export function leftOutLabel(relPath: string, reason: LeftOutReason): string | null {
  if (reason === 'unknown_type') {
    const ext = fileExtension(relPath)
    return LABEL_EXTENSION_RE.test(ext) ? `.${ext}` : ''
  }
  const folder = reason === 'dependency' || reason === 'generated' || reason === 'ignored' ? skippedDirOf(relPath) : null
  return folder ?? (reason === 'ignored' && isMetadataWithoutRules(baseNameOf(relPath)) ? METADATA_LABEL : null)
}

/** Adds up what was left out, by reason and label. */
export class LeftOutCounter<R extends string = LeftOutReason> {
  private readonly groups = new Map<string, LeftOutGroup<R>>()
  private readonly asText = new Map<string, number>()
  private total = 0

  /** Counts a file that is not left out, but read as plain text. */
  addAsText(relPath: string): void {
    const label = asTextLabel(relPath)
    this.asText.set(label, (this.asText.get(label) ?? 0) + 1)
  }

  add(reason: R, label: string | null): void {
    this.total++
    const key = `${reason}\u0000${label === null ? '' : `=${label}`}`
    const group = this.groups.get(key)
    if (group) group.files++
    else this.groups.set(key, { reason, label, files: 1 })
  }

  /** The largest groups first; with more than `limit`, the smallest are added up per reason under a null label. */
  result(limit = LEFT_OUT_GROUPS): LeftOut<R> {
    const all = [...this.groups.values()].sort(byFiles)
    const asText = [...this.asText].map(([label, files]) => ({ label, files })).sort((a, b) => b.files - a.files || (a.label < b.label ? -1 : 1))
    const beside = asText.length > 0 ? { asText } : {}
    if (all.length <= limit) return { files: this.total, groups: all.map(g => ({ ...g })), ...beside }
    // the rows that name something leave room for one row of the rest per reason
    const reasons = new Set(all.map(g => g.reason)).size
    const kept: LeftOutGroup<R>[] = []
    const rest = new Map<R, LeftOutGroup<R>>()
    for (const g of all) {
      if (g.label !== null && kept.length < limit - reasons) kept.push({ ...g })
      else {
        const r = rest.get(g.reason)
        if (r) r.files += g.files
        else rest.set(g.reason, { reason: g.reason, label: null, files: g.files })
      }
    }
    return { files: this.total, groups: [...kept, ...rest.values()].sort(byFiles), ...beside }
  }
}

function byFiles(a: LeftOutGroup<string>, b: LeftOutGroup<string>): number {
  if (a.files !== b.files) return b.files - a.files
  if (a.reason !== b.reason) return a.reason < b.reason ? -1 : 1
  return (a.label ?? '') < (b.label ?? '') ? -1 : 1
}

/**
 * Whether so many of a repository's files are of unknown type that its coverage says less than it seems: more than 5 %
 * of all its files (`counted` ones and those left out).
 */
export function manyUnknownTypes(counted: number, leftOut: LeftOut<string>): boolean {
  const unknown = leftOut.groups.reduce((n, g) => (g.reason === 'unknown_type' ? n + g.files : n), 0)
  return unknown > (counted + leftOut.files) * UNKNOWN_TYPE_NOTE_SHARE
}
