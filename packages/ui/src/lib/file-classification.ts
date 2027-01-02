/**
 * File type classification for the link interceptor.
 *
 * Classifies file paths by extension to determine whether the app can show
 * an in-app preview overlay, and if so, which type of preview to use.
 * Used by useLinkInterceptor to decide between in-app preview vs. opening externally.
 *
 * What is source, a page, data or a build file comes from the product's one table of file types
 * (`@nexgile/shared/codebase-index/file-types`): a type the code index and the graph read, such as `.proto`, `.erl`,
 * `.cbl` or `Makefile`, opens in the app too. The sets below hold what that table does not have.
 */
import { FILE_TYPES, fileTypeOf } from '@nexgile/shared/codebase-index/file-types'
import { MODEL_FORMATS } from '@nexgile/shared/model-3d/formats'
import { fileNameParts } from './file-name'

/** Preview types that map to specific overlay components */
export type FilePreviewType = 'image' | 'code' | 'markdown' | 'json' | 'text' | 'pdf' | 'model'

export interface FileClassification {
  /** The preview type, or null if no in-app preview is available */
  type: FilePreviewType | null
  /** Whether the file can be previewed in-app */
  canPreview: boolean
}

/**
 * Image formats — rendered in ImagePreviewOverlay via data URL.
 * Only includes formats Chromium can natively decode.
 * HEIC/HEIF and TIFF are excluded — Chromium has no codec for these,
 * so they fall through to system open (external app).
 */
const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif',
])

/** Markdown files — rendered with the Markdown component */
const MARKDOWN_EXTENSIONS = new Set(['md', 'mdx', 'markdown'])

/** JSON files — rendered in JSONPreviewOverlay or code viewer */
const JSON_EXTENSIONS = new Set(['json', 'jsonc', 'json5'])

/** Plain text files — rendered as plaintext in code viewer */
const TEXT_EXTENSIONS = new Set([
  'txt', 'log', 'csv', 'tsv',
  'cfg', 'ini', 'conf',
  'env', 'local', 'development', 'production', // .env.local
  'gitignore', 'gitattributes', 'gitmodules', 'dockerignore', 'editorconfig',
  'npmrc', 'nvmrc', 'prettierrc', 'eslintrc',
  'rtf',
  'jsonl', 'ndjson', 'diff', 'patch', 'lock', 'bzl', 'bazel', 'bazelrc', 'template', 'service',
  'perl', 'makefile',
  'pem', 'crt', 'csr', // certificates as text
])

/** File names whose extension says something else, or nothing */
const TEXT_NAMES = new Set(['go.mod', 'go.sum', 'go.work', 'codeowners', 'authors', 'notice', 'changelog', 'version'])

/** Endings of the table that are something else on a person's computer: `Notes.app` is a program's folder. */
const NOT_TEXT_ON_A_COMPUTER = new Set(['app'])

/** PDF files — rendered in PDFPreviewOverlay via embedded viewer */
const PDF_EXTENSIONS = new Set(['pdf'])

/** 3D models — turned and zoomed in the viewer for models (SHW-8) */
const MODEL_EXTENSIONS: ReadonlySet<string> = new Set(MODEL_FORMATS)

/**
 * External-only file extensions — recognized as file links but opened externally.
 * These are included in FILE_EXTENSIONS_PATTERN so linkify.ts detects them as file paths,
 * but classifyFile() returns canPreview: false so they route to the system opener.
 */
const EXTERNAL_EXTENSIONS = new Set([
  'xlsx', 'xls', 'xlsm', 'xlsb', 'xltx', 'xltm', 'ods',   // Spreadsheets
  'docx', 'doc', 'docm', 'dotx', 'dotm', 'odt',           // Word documents
  'pptx', 'ppt', 'pptm', 'potx', 'ppsx', 'odp',           // Presentations
  'epub', 'eml', 'msg', 'mbox', 'ics', 'vcf',             // Books, mail, dates and people
  'zip', 'tar', 'gz', 'rar', '7z', 'tgz', 'bz2', 'xz', 'zst', 'jar', 'war', 'whl',  // Archives
  'dmg', 'pkg', 'exe', 'msi', 'apk', 'deb', 'rpm', 'iso',  // Installers
  'mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus',      // Audio
  'mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v',              // Video
  'heic', 'heif', 'tiff', 'tif', 'psd', 'eps',            // Images Chromium can't decode
  'parquet', 'sqlite', 'sqlite3', 'db', 'accdb', 'bin', 'dat',  // Data
  'ttf', 'otf', 'woff', 'woff2',    // Letters
])

/**
 * Classify a file path by its name to determine preview capability.
 *
 * Priority order when a name matches several (e.g. svg): image > markdown > json > pdf > model > the table > text
 */
export function classifyFile(filePath: string): FileClassification {
  const { name, extension } = fileNameParts(filePath)
  if (IMAGE_EXTENSIONS.has(extension))    return { type: 'image', canPreview: true }
  if (MARKDOWN_EXTENSIONS.has(extension)) return { type: 'markdown', canPreview: true }
  if (JSON_EXTENSIONS.has(extension))     return { type: 'json', canPreview: true }
  if (PDF_EXTENSIONS.has(extension))      return { type: 'pdf', canPreview: true }
  if (MODEL_EXTENSIONS.has(extension))    return { type: 'model', canPreview: true }
  if (TEXT_EXTENSIONS.has(extension) || TEXT_NAMES.has(name)) return { type: 'text', canPreview: true }

  const known = NOT_TEXT_ON_A_COMPUTER.has(extension) ? undefined : fileTypeOf(name, extension)
  if (known) return { type: known.group === 'document' ? 'text' : 'code', canPreview: true }
  return { type: null, canPreview: false }
}

/**
 * Endings that are also a word, a property or a country domain in a sentence (`user.profile`, `node.fs`, `shop.pl`): with
 * no folder in front, such a name in running text is not taken for a file. A link the agent writes itself is not judged
 * by this (`resolveMarkdownLinkTarget`).
 */
const ENDINGS_THAT_ARE_WORDS = new Set([
  'module', 'install', 'theme', 'page', 'component', 'tag', 'master', 'app', 'trigger', 'object', 'flow', 'workflow', 'labels',
  'profile', 'layout', 'email', 'queue', 'config', 'settings', 'properties', 'liquid', 'slim', 'metal', 'elm', 'mustache', 'handlebars',
  'local', 'development', 'production', 'lock', 'template', 'service',
  'msg', 'db', 'bin', 'dat', 'war', 'opus',
  'm', 'mm', 't', 'v', 'ml', 'pl', 'pm', 'tld', 'sc', 'fs', 'ex', 'cu', 'pp', 'inc', 'mac', 'tab', 'typ', 'vm', 'cls', 'cmp', 'evt', 'intf', 'svc', 'sol', 'ctl', 'pas', 'sas',
])

/** Programs whose own name ends like a file, as people write them in a sentence. */
const PROGRAMS_NAMED_LIKE_FILES = /^(?:Node|Vue|React|Angular|Next|Nuxt|Nest|Express|Electron|Ember|Backbone|Knockout|Preact|Alpine|Underscore|Moment|Three|D3|Discord)\.js$/

/** Where a program reads its environment, which a file `staging.env` is not. */
const ENVIRONMENT_OBJECTS = /^(?:process|import\.meta|Bun|Deno)\.env$/

/** Whether a name ends as a file the app knows, or is one of the names without an ending (`Makefile`). */
export function hasFileEnding(path: string): boolean {
  const { name, extension } = fileNameParts(path)
  return KNOWN_ENDINGS.has(extension) || TEXT_NAMES.has(name) || classifyFile(path).canPreview
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Regex alternation of all known file extensions (e.g. "ts|tsx|js|...").
 * Derived from the classification sets above so link detection stays in sync
 * with preview support automatically. `isFileNameInText` judges what it finds.
 */
const KNOWN_ENDINGS: ReadonlySet<string> = new Set([
  ...IMAGE_EXTENSIONS,
  ...FILE_TYPES.flatMap(type => type.extensions),
  ...MARKDOWN_EXTENSIONS,
  ...JSON_EXTENSIONS,
  ...TEXT_EXTENSIONS,
  ...PDF_EXTENSIONS,
  ...MODEL_EXTENSIONS,
  ...EXTERNAL_EXTENSIONS,
])
export const FILE_EXTENSIONS_PATTERN = [...KNOWN_ENDINGS].map(escaped).join('|')

/** Whether a path found by its ending in running text is one: a word (`user.profile`), a program (`Node.js`) or `process.env` is not. */
export function isFileNameInText(path: string): boolean {
  if (/[\\/]/.test(path)) return true
  return !ENDINGS_THAT_ARE_WORDS.has(fileNameParts(path).extension) && !PROGRAMS_NAMED_LIKE_FILES.test(path) && !ENVIRONMENT_OBJECTS.test(path)
}
