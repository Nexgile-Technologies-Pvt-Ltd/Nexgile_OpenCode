/**
 * Find and replace in files for the Search view (E2-3, KR-11).
 *
 * Search runs the bundled ripgrep in the folder (cwd = root, so include/exclude globs are
 * relative to it) and parses its JSON output. Replace finds the matches again with ripgrep,
 * checks each one against the file's current bytes, and splices the replacements in by byte
 * offset, so line endings, encodings of the untouched text and multi-byte characters stay as
 * they were. Regex replacements are expanded by ripgrep itself (`--replace`), so `$1` means
 * exactly what it means in the regex dialect that found the match.
 */

import { spawn } from 'child_process'
import { constants, existsSync } from '@nexgile/shared/utils/guarded-fs'
import { type FileHandle, realpath, stat } from '@nexgile/shared/utils/guarded-fs-promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'path'
import {
  WORKBENCH_SEARCH_MAX_FILES,
  WORKBENCH_SEARCH_MAX_RESULTS,
  type WorkbenchReplaceFileResult,
  type WorkbenchReplaceRequest,
  type WorkbenchReplaceResult,
  type WorkbenchReplaceTarget,
  type WorkbenchSearchMatch,
  type WorkbenchSearchQuery,
  type WorkbenchSearchResult,
} from '@nexgile/shared/protocol'
import { openJudged, overwrite } from '../handlers/allowed-files'
import { isSensitivePath, validateFilePath } from '../handlers/utils'
import { decodeBytes, formLabel, missingCharacters, readTextBytes, UTF8, writeTextBytes } from '@nexgile/shared/utils/text-file'

/** Hard ceilings, whatever the client asks for. */
const HARD_MAX_RESULTS = 20_000
const HARD_MAX_FILES = 5_000
/** Replace looks further than one page of results: "Replace All" means all. */
const REPLACE_MAX_RESULTS = 50_000
const REPLACE_MAX_FILES = 5_000
const DEFAULT_TIMEOUT_MS = 20_000
/** Files larger than this are skipped (the editor does not open them either). */
const MAX_FILE_SIZE = '5M'
/** So little that the hit itself is still in sight where the list stands at its narrowest, beside a chat. */
const PREVIEW_BEFORE = 24
const PREVIEW_AFTER = 200
const PREVIEW_LINE = 400
const PREVIEW_LINES_PER_FILE = 20
/** Paths per ripgrep call when naming files explicitly (Windows command lines are short). */
const PATHS_PER_CALL = 100

export interface TextSearchControl {
  signal?: AbortSignal
  timeoutMs?: number
}

/** A match with what replace needs and the client never sees. */
interface FoundMatch extends WorkbenchSearchMatch {
  byteStart: number
  /** The bytes that matched, to see whether the file still has them */
  matched: Buffer
  /** The whole line, without its line ending */
  lineText: string
  /** Position among ripgrep's matches on the line (empty ones included) */
  subIndex: number
}

interface FoundFile {
  path: string
  relativePath: string
  matches: FoundMatch[]
}

interface FindResult {
  files: FoundFile[]
  totalMatches: number
  limitHit?: WorkbenchSearchResult['limitHit']
  cancelled?: boolean
  error?: string
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

/** Split a comma-separated glob list (commas inside `{a,b}` belong to the glob). */
export function splitGlobs(value: string | undefined): string[] {
  if (!value) return []
  const globs: string[] = []
  let depth = 0
  let current = ''
  for (const ch of value) {
    if (ch === '{') depth += 1
    if (ch === '}') depth = Math.max(0, depth - 1)
    if (ch === ',' && depth === 0) {
      globs.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  globs.push(current)
  return globs
    .map(glob => glob.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter(glob => glob.length > 0 && glob !== '!')
}

/**
 * Include globs as VS Code reads them: a bare name (`src`, `src/`) means that folder's files
 * as well as a file of that name.
 */
function includeGlobs(value: string | undefined): string[] {
  const out: string[] = []
  for (const glob of splitGlobs(value)) {
    const bare = glob.replace(/\/+$/, '')
    if (/[*?[{]/.test(bare)) {
      out.push(glob)
    } else {
      out.push(bare, `${bare}/**`)
    }
  }
  return out
}

function insideGitRepo(dir: string): boolean {
  let current = dir
  for (let i = 0; i < 64; i++) {
    if (existsSync(join(current, '.git'))) return true
    const parent = dirname(current)
    if (parent === current) return false
    current = parent
  }
  return false
}

/** ripgrep flags shared by search and replace (the matcher and which files). Exported for tests. */
export function buildFilterArgs(query: WorkbenchSearchQuery, root: string): string[] {
  const args = ['--no-config', '--crlf', '--max-filesize', MAX_FILE_SIZE, '--color', 'never']
  if (!query.isRegex) args.push('--fixed-strings')
  if (!query.matchCase) args.push('--ignore-case')
  if (query.wholeWord) args.push('--word-regexp')
  // .gitignore applies inside a repository as git sees it; in a plain folder its own
  // .gitignore files still apply (but not ones above it, which belong to something else).
  if (!insideGitRepo(root)) args.push('--no-require-git', '--no-ignore-parent')
  for (const glob of includeGlobs(query.include)) args.push('--glob', glob)
  for (const glob of splitGlobs(query.exclude)) args.push('--glob', glob.startsWith('!') ? glob.slice(1) : `!${glob}`)
  // A session folder holds the transcript and checkpoint snapshots next to the user's files, and the agent's own in
  // folders that start with a dot. Elsewhere such names are searched as in VS Code and as the file list shows them
  // (.github, .nexgile/specs), but not git's own.
  if (existsSync(join(root, 'session.jsonl'))) args.push('--glob', '!/session.jsonl', '--glob', '!/checkpoints/**')
  else args.push('--hidden', '--glob', '!.git')
  return args
}

function clamp(value: number | undefined, fallback: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return fallback
  return Math.min(Math.floor(value), max)
}

// ---------------------------------------------------------------------------
// Running ripgrep
// ---------------------------------------------------------------------------

interface RunOutcome {
  code: number | null
  stderr: string
  stopped: 'limit' | 'timeout' | 'abort' | null
}

/**
 * Run ripgrep and hand each stdout line to `onLine`; returning false stops the process.
 */
function runRipgrep(
  rgPath: string,
  args: string[],
  cwd: string,
  onLine: (line: string) => boolean,
  control: TextSearchControl,
): Promise<RunOutcome> {
  return new Promise((resolvePromise) => {
    if (control.signal?.aborted) {
      resolvePromise({ code: null, stderr: '', stopped: 'abort' })
      return
    }
    const rg = spawn(rgPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stopped: RunOutcome['stopped'] = null
    let stderr = ''
    let buffer = ''
    let settled = false
    const stop = (reason: NonNullable<RunOutcome['stopped']>) => {
      if (stopped) return
      stopped = reason
      rg.kill()
    }
    const timer = setTimeout(() => stop('timeout'), control.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const onAbort = () => stop('abort')
    control.signal?.addEventListener('abort', onAbort)
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      control.signal?.removeEventListener('abort', onAbort)
      resolvePromise({ code, stderr, stopped })
    }

    rg.stdout.setEncoding('utf8')
    rg.stdout.on('data', (chunk: string) => {
      if (stopped) return
      buffer += chunk
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (line && !onLine(line)) {
          stop('limit')
          return
        }
        newline = buffer.indexOf('\n')
      }
    })
    rg.stderr.setEncoding('utf8')
    rg.stderr.on('data', (chunk: string) => {
      if (stderr.length < 4000) stderr += chunk
    })
    rg.on('error', (error) => {
      stderr += error.message
      finish(null)
    })
    rg.on('close', (code) => {
      if (!stopped && buffer) onLine(buffer)
      finish(code)
    })
  })
}

/** ripgrep's own message for a query it could not compile (or another hard failure). */
function ripgrepError(outcome: RunOutcome): string | undefined {
  if (outcome.stopped || outcome.code === 0 || outcome.code === 1) return undefined
  const text = outcome.stderr.trim()
  // "rg: regex parse error:\n    (?:()\n    ^\nerror: unclosed group": only its last line says what to change
  const why = /regex parse error/i.test(text) ? /^error: (.+)$/m.exec(text)?.[1] : undefined
  if (why) return `Not a valid regular expression: ${why}`
  if (!text) return outcome.code == null ? 'ripgrep could not run' : undefined
  // Partial errors (an unreadable file) still exit with 2; only report regex/argument errors.
  if (/regex parse error|error parsing|unrecognized|invalid|not allowed/i.test(text) || outcome.code == null) {
    return text.split('\n').slice(0, 8).join('\n')
  }
  return undefined
}

interface RgText { text?: string; bytes?: string }
interface RgMatchData {
  path: RgText
  lines: RgText
  line_number: number
  absolute_offset: number
  submatches: Array<{ match: RgText; start: number; end: number }>
}

/** ripgrep gives a line that is not UTF-8 as base64. Such a line (Windows-1252, Shift JIS…) is read in its own character set. */
function lineOf(text: RgText | undefined): { bytes: Buffer; decode: (bytes: Buffer) => string } | null {
  if (text?.text != null) return { bytes: Buffer.from(text.text, 'utf8'), decode: bytes => bytes.toString('utf8') }
  if (text?.bytes == null) return null
  const bytes = Buffer.from(text.bytes, 'base64')
  const charset = readTextBytes(bytes)?.form.charset ?? 'utf-8'
  return { bytes, decode: part => decodeBytes(part, charset) }
}

function previewBefore(text: string): string {
  const trimmed = text.trimStart()
  return trimmed.length > PREVIEW_BEFORE ? `…${trimmed.slice(trimmed.length - PREVIEW_BEFORE)}` : trimmed
}

function previewAfter(text: string): string {
  return text.length > PREVIEW_AFTER ? `${text.slice(0, PREVIEW_AFTER)}…` : text
}

/** Turn one ripgrep `match` message into matches (non-empty ones). */
function parseMatch(data: RgMatchData): FoundMatch[] {
  const line = lineOf(data.lines)
  if (!line) return []
  const rawLine = line.decode(line.bytes)
  // The editor drops a UTF-8 byte order mark, so columns on line 1 start after it.
  const bom = data.line_number === 1 && rawLine.charCodeAt(0) === 0xfeff ? 1 : 0
  const lineText = rawLine.replace(/\r?\n$/, '').slice(bom)
  const out: FoundMatch[] = []
  for (const [subIndex, sub] of (data.submatches ?? []).entries()) {
    if (sub.end <= sub.start) continue
    const matched = line.bytes.subarray(sub.start, sub.end)
    const text = line.decode(matched)
    const start = line.decode(line.bytes.subarray(0, sub.start)).length - bom
    out.push({
      line: data.line_number,
      column: start + 1,
      length: text.length,
      text,
      before: previewBefore(lineText.slice(0, start)),
      after: previewAfter(lineText.slice(start + text.length)),
      byteStart: data.absolute_offset + sub.start,
      matched,
      lineText,
      subIndex,
    })
  }
  return out
}

function toRelative(root: string, path: string): string {
  return relative(root, path).split(sep).join('/')
}

/** Find matches under `root`, or only in `paths` (absolute, already checked to be inside it). */
async function findMatches(
  rgPath: string,
  root: string,
  query: WorkbenchSearchQuery,
  limits: { maxResults: number; maxFiles: number; paths?: string[] },
  control: TextSearchControl,
): Promise<FindResult> {
  const files = new Map<string, FoundFile>()
  let totalMatches = 0
  let limitHit: FindResult['limitHit']
  const filterArgs = buildFilterArgs(query, root)

  const onLine = (line: string): boolean => {
    let message: { type: string; data: RgMatchData }
    try {
      message = JSON.parse(line)
    } catch {
      return true
    }
    if (message.type !== 'match') return true
    const relPath = message.data.path?.text
    if (relPath == null) return true
    const path = resolve(root, relPath)
    if (isSensitivePath(path)) return true
    const matches = parseMatch(message.data)
    if (matches.length === 0) return true
    let file = files.get(path)
    if (!file) {
      if (files.size >= limits.maxFiles) {
        limitHit = 'files'
        return false
      }
      file = { path, relativePath: toRelative(root, path), matches: [] }
      files.set(path, file)
    }
    for (const match of matches) {
      if (totalMatches >= limits.maxResults) {
        limitHit = 'results'
        return false
      }
      file.matches.push(match)
      totalMatches += 1
    }
    return true
  }

  const batches = limits.paths
    ? chunk(limits.paths.map(p => relative(root, p) || '.'), PATHS_PER_CALL)
    : [['.']]
  for (const batch of batches) {
    const args = ['--json', ...filterArgs, '--sort', 'path', '--regexp', query.query, '--', ...batch]
    const outcome = await runRipgrep(rgPath, args, root, onLine, control)
    if (outcome.stopped === 'abort') return { files: [], totalMatches: 0, cancelled: true }
    if (outcome.stopped === 'timeout') limitHit = 'timeout'
    const error = ripgrepError(outcome)
    if (error) return { files: [], totalMatches: 0, error }
    if (limitHit) break
  }
  return { files: [...files.values()], totalMatches, limitHit }
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

// Newlines can't travel through ripgrep's line-based `--replace` output: swap them for
// private-use characters and back.
const NL = ''
const CR = ''

/** Fill in `replacement` on each match. Regex replacements are expanded by ripgrep. */
async function attachReplacements(
  rgPath: string,
  root: string,
  query: WorkbenchSearchQuery,
  replacement: string,
  files: FoundFile[],
  control: TextSearchControl,
): Promise<string | undefined> {
  if (!query.isRegex) {
    for (const file of files) for (const match of file.matches) match.replacement = replacement
    return undefined
  }
  // `--only-matching` prints every match on its own line, in the same order as the JSON
  // submatches (empty ones too). Its offsets count the replaced text, so pair by line and order.
  const byLine = new Map<string, string[]>()
  const encoded = replacement.replace(/\n/g, NL).replace(/\r/g, CR)
  const onLine = (line: string): boolean => {
    const nul = line.indexOf('\0')
    if (nul < 0) return true
    const rest = line.slice(nul + 1)
    const colon = rest.indexOf(':')
    if (colon < 0) return true
    const key = `${resolve(root, line.slice(0, nul))}\0${rest.slice(0, colon)}`
    const value = rest.slice(colon + 1).replace(/\r$/, '').split(NL).join('\n').split(CR).join('\r')
    const list = byLine.get(key)
    if (list) list.push(value)
    else byLine.set(key, [value])
    return true
  }
  const filterArgs = buildFilterArgs(query, root)
  for (const batch of chunk(files.map(f => relative(root, f.path)), PATHS_PER_CALL)) {
    const args = [
      ...filterArgs, '--only-matching', '--line-number', '--null', '--no-heading', '--with-filename',
      '--replace', encoded, '--regexp', query.query, '--', ...batch,
    ]
    const outcome = await runRipgrep(rgPath, args, root, onLine, control)
    if (outcome.stopped === 'abort') return 'cancelled'
    const error = ripgrepError(outcome)
    if (error) return error
  }
  for (const file of files) {
    for (const match of file.matches) {
      match.replacement = byLine.get(`${file.path}\0${match.line}`)?.[match.subIndex]
    }
  }
  return undefined
}

function publicMatch(match: FoundMatch): WorkbenchSearchMatch {
  const { byteStart: _b, matched: _m, lineText: _t, subIndex: _i, ...rest } = match
  return rest
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Check the folder to search: an allowed directory (symlinks resolved). Exported for tests. */
export async function resolveSearchRoot(root: string, allowedDirs: string[]): Promise<string> {
  if (typeof root !== 'string' || !root) throw new Error('No folder to search')
  const safe = await validateFilePath(root, allowedDirs)
  const info = await stat(safe).catch(() => null)
  if (!info?.isDirectory()) throw new Error(`Not a folder: ${root}`)
  return safe
}

/**
 * `path` written under `root` when its real file is inside `root`; null otherwise. Exported for tests.
 * `root` keeps the name the caller gave it (resolveSearchRoot), which can be a Windows short name
 * (C:\Users\ADMINI~1\...), another letter case or a link, so both are compared as real paths and the
 * answer is written under `root`, as ripgrep's results are.
 */
export async function resolveInsideRoot(root: string, path: string): Promise<string | null> {
  if (typeof path !== 'string' || !isAbsolute(path)) return null
  const real = await realpath(path).catch(() => null)
  const realRoot = await realpath(root).catch(() => root)
  if (!real || !real.startsWith(realRoot + sep) || isSensitivePath(real)) return null
  return join(root, relative(realRoot, real))
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Search `query.root` (already resolved with resolveSearchRoot). */
export async function searchText(rgPath: string, query: WorkbenchSearchQuery, control: TextSearchControl = {}): Promise<WorkbenchSearchResult> {
  if (!query.query) return { files: [], totalMatches: 0 }
  const root = query.root
  const found = await findMatches(rgPath, root, query, {
    maxResults: clamp(query.maxResults, WORKBENCH_SEARCH_MAX_RESULTS, HARD_MAX_RESULTS),
    maxFiles: clamp(query.maxFiles, WORKBENCH_SEARCH_MAX_FILES, HARD_MAX_FILES),
  }, control)
  if (found.cancelled || found.error) return { files: [], totalMatches: 0, cancelled: found.cancelled, error: found.error }
  if (query.replacement != null && found.files.length > 0) {
    const error = await attachReplacements(rgPath, root, query, query.replacement, found.files, control)
    if (error === 'cancelled') return { files: [], totalMatches: 0, cancelled: true }
    if (error) return { files: [], totalMatches: 0, error }
  }
  return {
    files: found.files.map(file => ({ path: file.path, relativePath: file.relativePath, matches: file.matches.map(publicMatch) })),
    totalMatches: found.totalMatches,
    ...(found.limitHit ? { limitHit: found.limitHit } : {}),
  }
}

function sameTarget(match: FoundMatch, target: WorkbenchReplaceTarget): boolean {
  return match.line === target.line && match.column === target.column && match.text === target.text
}

/** Apply replacements to one line's text (for the preview). */
function replaceInLine(lineText: string, matches: FoundMatch[]): string {
  let out = lineText
  for (const match of [...matches].sort((a, b) => b.column - a.column)) {
    const start = match.column - 1
    out = out.slice(0, start) + (match.replacement ?? '') + out.slice(start + match.length)
  }
  return out
}

function clip(text: string): string {
  return text.length > PREVIEW_LINE ? `${text.slice(0, PREVIEW_LINE)}…` : text
}

const startsWith = (buffer: Buffer, ...mark: number[]): boolean => mark.every((byte, i) => buffer[i] === byte)

/**
 * What ripgrep's positions in a file count in, and the way back to the file's bytes. ripgrep leaves a byte order mark
 * out, and searches a UTF-16 file as UTF-8.
 */
function countedText(buffer: Buffer): { text: Buffer; toFile: (text: Buffer) => Buffer } {
  if (startsWith(buffer, 0xef, 0xbb, 0xbf)) return { text: buffer.subarray(3), toFile: text => Buffer.concat([buffer.subarray(0, 3), text]) }
  if (startsWith(buffer, 0xff, 0xfe) || startsWith(buffer, 0xfe, 0xff)) {
    const read = readTextBytes(buffer)
    if (read?.exact) return { text: Buffer.from(read.text, 'utf8'), toFile: text => writeTextBytes(text.toString('utf8'), read.form) }
  }
  return { text: buffer, toFile: text => text }
}

/**
 * Replace matches under `request.root` (already resolved with resolveSearchRoot), or say what
 * would change (`dryRun`). Every match is found again and checked against the file's bytes.
 */
export async function replaceText(rgPath: string, request: WorkbenchReplaceRequest, control: TextSearchControl = {}): Promise<WorkbenchReplaceResult> {
  const root = request.root
  const result: WorkbenchReplaceResult = { files: [], totalReplacements: 0, skipped: [], staleMatches: 0, ...(request.dryRun ? { dryRun: true } : {}) }
  if (!request.query || typeof request.replacement !== 'string') return result

  // Which files, and which matches in them
  const targetsByPath = new Map<string, WorkbenchReplaceTarget[]>()
  let paths: string[] | undefined
  if (Array.isArray(request.matches) || Array.isArray(request.paths)) {
    const requested = Array.isArray(request.matches) ? request.matches.map(m => m.path) : request.paths!
    const resolved = new Set<string>()
    for (const path of new Set(requested)) {
      const real = await resolveInsideRoot(root, path)
      if (!real) {
        result.skipped.push({ path, reason: 'outsideRoot' })
        continue
      }
      resolved.add(real)
      if (Array.isArray(request.matches)) {
        targetsByPath.set(real, request.matches.filter(m => m.path === path))
      }
    }
    paths = [...resolved]
    if (paths.length === 0) return result
  }

  const unsaved = new Set<string>()
  for (const path of Array.isArray(request.skipPaths) ? request.skipPaths : []) {
    if (typeof path !== 'string') continue
    unsaved.add(path)
    const real = await realpath(path).catch(() => null)
    if (real) unsaved.add(real)
  }

  const found = await findMatches(rgPath, root, request, { maxResults: REPLACE_MAX_RESULTS, maxFiles: REPLACE_MAX_FILES, paths }, control)
  if (found.cancelled) return { ...result, error: 'cancelled' }
  if (found.error) return { ...result, error: found.error }
  if (found.limitHit) result.limitHit = found.limitHit

  // Matches to replace, per file
  const picked: FoundFile[] = []
  for (const file of found.files) {
    if (unsaved.has(file.path)) {
      result.skipped.push({ path: file.path, reason: 'unsaved' })
      continue
    }
    const targets = targetsByPath.get(file.path)
    const matches = targets ? file.matches.filter(m => targets.some(t => sameTarget(m, t))) : file.matches
    if (matches.length > 0) picked.push({ ...file, matches })
  }
  // Picked matches that are no longer where the search saw them (the file was edited since)
  for (const [path, targets] of targetsByPath) {
    if (unsaved.has(path)) continue
    const file = picked.find(f => f.path === path)
    result.staleMatches += Math.max(0, targets.length - (file?.matches.length ?? 0))
  }

  const replacementError = await attachReplacements(rgPath, root, request, request.replacement, picked, control)
  if (replacementError) return { ...result, error: replacementError }

  // The place of the open file is judged again: ripgrep named it a while ago
  const realRoot = await realpath(root).catch(() => root)
  const isInRoot = (place: string) => {
    if (!place.startsWith(realRoot + sep) || isSensitivePath(place)) throw new Error('The file is not in the folder any more')
  }
  for (const file of picked) {
    let open: FileHandle | undefined
    try {
      open = await openJudged(file.path, isInRoot, request.dryRun ? constants.O_RDONLY : constants.O_RDWR)
      const before = await open.stat()
      const { text, toFile } = countedText(await open.readFile())
      const usable = file.matches.filter(m =>
        m.replacement != null && text.subarray(m.byteStart, m.byteStart + m.matched.length).equals(m.matched))
      // The file changed after ripgrep read it: leave it alone rather than patch stale offsets.
      if (usable.length !== file.matches.length) {
        result.skipped.push({ path: file.path, reason: 'changed' })
        continue
      }
      // A replacement goes into the file in the file's own character set
      const form = usable.some(m => /[^\x00-\x7f]/.test(m.replacement!)) ? readTextBytes(text)?.form ?? UTF8 : UTF8
      const replacements = usable.map(m => m.replacement!).join('')
      // A group of a regex that matched characters outside UTF-8 comes back from ripgrep without them
      const lost = replacements.includes('\ufffd') && !request.replacement.includes('\ufffd')
      if (lost || missingCharacters(replacements, form).length > 0) {
        result.skipped.push({ path: file.path, reason: 'characters', message: formLabel(form) ?? 'UTF-8' })
        continue
      }
      const pieces: Buffer[] = []
      let cursor = 0
      for (const match of [...usable].sort((a, b) => a.byteStart - b.byteStart)) {
        if (match.byteStart < cursor) continue
        pieces.push(text.subarray(cursor, match.byteStart), writeTextBytes(match.replacement!, { ...form, mark: false }))
        cursor = match.byteStart + match.matched.length
      }
      pieces.push(text.subarray(cursor))

      const byLine = new Map<number, FoundMatch[]>()
      for (const match of usable) byLine.set(match.line, [...(byLine.get(match.line) ?? []), match])
      const lines = [...byLine.entries()]
        .sort((a, b) => a[0] - b[0])
        .slice(0, PREVIEW_LINES_PER_FILE)
        .map(([line, matches]) => ({ line, before: clip(matches[0]!.lineText), after: clip(replaceInLine(matches[0]!.lineText, matches)) }))

      if (!request.dryRun) {
        const now = await stat(file.path)
        if (now.mtimeMs !== before.mtimeMs || now.size !== before.size) {
          result.skipped.push({ path: file.path, reason: 'changed' })
          continue
        }
        await overwrite(open, toFile(Buffer.concat(pieces)))
      }
      const entry: WorkbenchReplaceFileResult = { path: file.path, relativePath: file.relativePath, replacements: usable.length, lines, moreLines: byLine.size > lines.length }
      result.files.push(entry)
      result.totalReplacements += usable.length
    } catch (error) {
      result.skipped.push({ path: file.path, reason: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      await open?.close()
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Multi-root sessions (E2-10)
// ---------------------------------------------------------------------------

/**
 * Search several folders (already resolved with resolveSearchRoot), one after the other, with
 * the caps shared between them. Each file says which folder it was found in (`root`).
 */
export async function searchTextInRoots(rgPath: string, query: WorkbenchSearchQuery, roots: string[], control: TextSearchControl = {}): Promise<WorkbenchSearchResult> {
  if (roots.length <= 1) {
    const root = roots[0] ?? query.root
    const result = await searchText(rgPath, { ...query, root }, control)
    return { ...result, files: result.files.map(file => ({ ...file, root })) }
  }
  let maxResults = clamp(query.maxResults, WORKBENCH_SEARCH_MAX_RESULTS, HARD_MAX_RESULTS)
  let maxFiles = clamp(query.maxFiles, WORKBENCH_SEARCH_MAX_FILES, HARD_MAX_FILES)
  const merged: WorkbenchSearchResult = { files: [], totalMatches: 0 }
  for (const root of roots) {
    if (maxResults < 1 || maxFiles < 1) {
      merged.limitHit ??= maxResults < 1 ? 'results' : 'files'
      break
    }
    const result = await searchText(rgPath, { ...query, root, maxResults, maxFiles }, control)
    if (result.cancelled || result.error) return { files: [], totalMatches: 0, cancelled: result.cancelled, error: result.error }
    merged.files.push(...result.files.map(file => ({ ...file, root })))
    merged.totalMatches += result.totalMatches
    if (result.limitHit) merged.limitHit ??= result.limitHit
    maxResults -= result.totalMatches
    maxFiles -= result.files.length
  }
  return merged
}

/** Which of `roots` holds `path` (by its real path); null when none does. */
async function rootHolding(roots: string[], path: string): Promise<string | null> {
  for (const root of roots) {
    if (await resolveInsideRoot(root, path)) return root
  }
  return null
}

/**
 * Replace in several folders (already resolved with resolveSearchRoot): the picked matches and
 * files go to the folder that holds them; with neither, every match in every folder.
 */
export async function replaceTextInRoots(rgPath: string, request: WorkbenchReplaceRequest, roots: string[], control: TextSearchControl = {}): Promise<WorkbenchReplaceResult> {
  if (roots.length <= 1) {
    const root = roots[0] ?? request.root
    const result = await replaceText(rgPath, { ...request, root }, control)
    return { ...result, files: result.files.map(file => ({ ...file, root })) }
  }
  const merged: WorkbenchReplaceResult = { files: [], totalReplacements: 0, skipped: [], staleMatches: 0, ...(request.dryRun ? { dryRun: true } : {}) }
  const picksMatches = Array.isArray(request.matches)
  const picksPaths = !picksMatches && Array.isArray(request.paths)
  const byRoot = new Map<string, { matches?: WorkbenchReplaceTarget[]; paths?: string[] }>()
  if (picksMatches || picksPaths) {
    const requested = picksMatches ? request.matches!.map(m => m.path) : request.paths!
    for (const path of new Set(requested)) {
      const root = typeof path === 'string' ? await rootHolding(roots, path) : null
      if (!root) {
        merged.skipped.push({ path, reason: 'outsideRoot' })
        continue
      }
      const entry = byRoot.get(root) ?? {}
      if (picksMatches) entry.matches = [...(entry.matches ?? []), ...request.matches!.filter(m => m.path === path)]
      else entry.paths = [...(entry.paths ?? []), path]
      byRoot.set(root, entry)
    }
  } else {
    for (const root of roots) byRoot.set(root, {})
  }
  const { matches: _matches, paths: _paths, ...rest } = request
  for (const [root, picked] of byRoot) {
    const result = await replaceText(rgPath, { ...rest, ...picked, root }, control)
    merged.files.push(...result.files.map(file => ({ ...file, root })))
    merged.totalReplacements += result.totalReplacements
    merged.skipped.push(...result.skipped)
    merged.staleMatches += result.staleMatches
    if (result.limitHit) merged.limitHit ??= result.limitHit
    if (result.error) {
      merged.error = result.error
      break
    }
  }
  return merged
}
