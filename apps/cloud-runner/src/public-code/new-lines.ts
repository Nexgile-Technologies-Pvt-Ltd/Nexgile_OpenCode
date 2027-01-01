/**
 * The new code of a branch as fingerprints (SCN-7, docs/cloud/public-code-check.md): what stands in its files and did not stand in the branch that it goes into.
 *
 * - With `head` a commit is read, as it goes to the Git server; without it the folder as it lies there, with files that Git does not know yet, because
 *   the command that is about to open a pull request often makes the commit too.
 * - Lines that were there before in another file are not new: code that is only moved is nobody's copy.
 * - A fingerprint counts when its lines are new, but for a small rest: a passage of old code around a changed word is no new code.
 *
 * Git runs as for the trust of a checkout: nothing of the repository's settings runs a program, and nothing is fetched.
 */
import { spawn } from 'node:child_process'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_FILE_CHARS, languageOf, isGenerated, printsOf, tokensOf, type Prints } from '@nexgile/shared/public-code/fingerprints'
import { MIN_LINES } from '@nexgile/shared/public-code/compare'
import { wfpOf } from '@nexgile/shared/public-code/wfp'
import { RUNNER_PUBLIC_CODE_LIMITS as LIMITS } from '@nexgile/platform-client/internal'
import { READING_GIT, readingFilesEnv, readingGitEnv } from '../trust/summary.ts'

const GIT_MS = 30_000
const MAX_OUTPUT = 128 * 1024 * 1024
/** The part of a passage's lines that has to be new. */
const NEW_PART = 0.8
/** Lines by which the files of the branch before are found that may hold the same code. */
const LOOK_FOR = { lines: 400, perFile: 4, chars: 25, files: 60 }

export interface NewFile {
  path: string
  /** New lines with something in them. */
  lines: number
  tokens: number
  /** Four numbers for each fingerprint: hash, first line, last line, place. */
  prints: number[]
  /** The text by its lines, to show the first ones of a passage. */
  text: string[]
}
export interface NewCode {
  files: NewFile[]
  /** In the format of an outside service; null: not wanted. */
  wfp: string | null
  leftOut: boolean
}
/** What the branch goes into is not known here, so nobody can say what is new. */
export class NoBase extends Error {
  override name = 'NoBase'
}

async function git(cwd: string, args: readonly string[], opts: { input?: string; most?: number; env?: NodeJS.ProcessEnv } = {}): Promise<{ code: number | null; out: Buffer; isCut: boolean }> {
  return new Promise((done) => {
    const parts: Buffer[] = []
    let size = 0
    let isCut = false
    const child = spawn('git', [...READING_GIT, '-c', 'core.quotePath=false', '-C', cwd, ...args], { env: opts.env ?? readingGitEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
    const timer = setTimeout(() => { isCut = true; child.kill('SIGKILL') }, GIT_MS)
    child.stdout.on('data', (part: Buffer) => {
      size += part.length
      if (size > (opts.most ?? MAX_OUTPUT)) { isCut = true; child.kill('SIGKILL') } else parts.push(part)
    })
    child.on('error', () => { clearTimeout(timer); done({ code: null, out: Buffer.concat(parts), isCut }) })
    child.on('close', (code) => { clearTimeout(timer); done({ code, out: Buffer.concat(parts), isCut }) })
    child.stdin.on('error', () => undefined)
    child.stdin.end(opts.input ?? '')
  })
}

const isName = (name: string): boolean => name.length <= 255 && !/^-|[\s:~^?*[\\\u0000-\u001f\u007f]|\.\.|@\{/.test(name)
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

/** The commit from which the branch goes its own way. */
async function forkPoint(cwd: string, base: string | undefined, head: string): Promise<string> {
  const name = base?.replace(/^(?:refs\/heads\/|origin\/)/, '')
  const candidates = [...(name && isName(name) ? [`refs/remotes/origin/${name}`, `refs/heads/${name}`] : []), 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master']
  for (const ref of candidates) {
    const { code, out } = await git(cwd, ['merge-base', ref, head])
    const commit = out.toString().trim()
    if (code === 0 && COMMIT.test(commit)) return commit
  }
  throw new NoBase('The branch that the change goes into is not known here.')
}

interface Changed {
  path: string
  blob: string
  isAdded: boolean
  /** Not a link, and not the folder of another repository. */
  isFile: boolean
}

/** `git diff --raw -z`: one entry for each file, in the order of the patch. */
function readRaw(out: string): Changed[] {
  const parts = out.split('\0')
  const files: Changed[] = []
  for (let i = 0; i < parts.length - 1;) {
    const m = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([A-Z])\d*$/.exec(parts[i++]!)
    if (!m) break
    const [, mode, blob, how] = m as unknown as [string, string, string, string]
    if (how === 'R' || how === 'C') i++
    const path = parts[i++]!
    files.push({ path, blob, isAdded: how === 'A', isFile: mode.startsWith('100') })
  }
  return files
}

/** The lines that each file of a patch without context adds: pairs of a first line and a number. */
function addedLines(patch: string): Array<Array<[from: number, count: number]>> {
  const files: Array<Array<[number, number]>> = []
  let left = 0
  for (const line of patch.split('\n')) {
    // inside a passage every line begins with its sign, so that a line of the code is never taken for one of the patch
    if (left > 0) { if (!line.startsWith('\\')) left--; continue }
    if (line.startsWith('diff --git ')) { files.push([]); continue }
    const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (!m) continue
    const added = m[3] === undefined ? 1 : Number(m[3])
    left = (m[1] === undefined ? 1 : Number(m[1])) + added
    if (added) files.at(-1)?.push([Number(m[2]), added])
  }
  return files
}

/** The texts of blobs, by their names. What is not here is left out. */
async function blobs(cwd: string, names: readonly string[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  if (!names.length) return texts
  const { out } = await git(cwd, ['cat-file', '--batch'], { input: `${[...new Set(names)].join('\n')}\n` })
  for (let at = 0; at < out.length;) {
    const end = out.indexOf(10, at)
    if (end < 0) break
    const m = /^([0-9a-f]+) (\w+) (\d+)$/.exec(out.toString('latin1', at, end))
    at = end + 1
    if (!m) continue
    const size = Number(m[3])
    if (m[2] === 'blob' && size <= MAX_FILE_CHARS && at + size <= out.length) texts.set(m[1]!, out.toString('utf8', at, at + size))
    at += size + 1
  }
  return texts
}

/** A file of the folder. Only a file itself: a link could lead out of the repository. */
async function readHere(top: string, path: string): Promise<string | null> {
  try {
    const file = join(top, path)
    const about = await lstat(file)
    return about.isFile() && about.size <= MAX_FILE_CHARS ? await readFile(file, 'utf8') : null
  } catch {
    return null
  }
}

/** The fingerprints of files of the branch before that hold lines of the new code. */
async function hadBefore(cwd: string, base: string, files: ReadonlyArray<{ text: string[]; isNew: Uint8Array }>): Promise<Set<number>> {
  const had = new Set<number>()
  const wanted = new Set<string>()
  for (const { text, isNew } of files) {
    const long = text.flatMap((line, i) => { const t = line.trim(); return isNew[i + 1] && t.length >= LOOK_FOR.chars && t.length <= 300 ? [t] : [] }).sort((a, b) => b.length - a.length)
    // from the longest ones on, some from all over the file
    for (let i = 0; i < Math.min(LOOK_FOR.perFile, long.length); i++) wanted.add(long[Math.floor((i * long.length) / (LOOK_FOR.perFile * 2))]!)
    if (wanted.size >= LOOK_FOR.lines) break
  }
  if (!wanted.size) return had
  const { out } = await git(cwd, ['grep', '-c', '-F', '-I', '-z', '--full-name', '-f', '-', base], { input: `${[...wanted].join('\n')}\n` })
  // `<commit>:<path>\0<lines>\n`
  const found = [...out.toString().matchAll(/(?:^|\n)[^\0\n]*?:([^\0]+)\0(\d+)/g)].map((m) => ({ path: m[1]!, lines: Number(m[2]) })).filter((f) => languageOf(f.path))
  const paths = found.sort((a, b) => b.lines - a.lines).slice(0, LOOK_FOR.files).map((f) => f.path)
  if (!paths.length) return had
  const { out: listed } = await git(cwd, ['ls-tree', '-z', '--full-tree', base, '--', ...paths])
  const names = listed.toString().split('\0').flatMap((line) => { const m = /^100\d{3} blob ([0-9a-f]+)\t([\s\S]+)$/.exec(line); return m ? [{ blob: m[1]!, path: m[2]! }] : [] })
  const texts = await blobs(cwd, names.map((n) => n.blob))
  for (const { blob, path } of names) {
    const text = texts.get(blob)
    if (text !== undefined) for (const hash of printsOf(tokensOf(text, languageOf(path)!), { all: true }).hash) had.add(hash)
  }
  return had
}

/** `cwd`: any folder of the checkout. */
export async function newCode(cwd: string, opts: { base?: string; head?: string; withWfp?: boolean }): Promise<NewCode> {
  const { out: topOut } = await git(cwd, ['rev-parse', '--show-toplevel'])
  const top = topOut.toString().replace(/\n$/, '')
  if (!top) throw new NoBase('This folder is no checkout.')
  const { head } = opts
  if (head !== undefined && !COMMIT.test(head)) throw new NoBase('This is no commit.')
  const base = await forkPoint(top, opts.base, head ?? 'HEAD')
  const range = [base, ...(head ? [head] : [])]
  const common = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all', '-M', '-l2000']
  // a commit holds its files as Git keeps them, and the folder holds them as they are written
  const env = head ? readingGitEnv() : await readingFilesEnv(top)
  const [raw, patch, unknown] = await Promise.all([
    git(top, ['diff', '--raw', '-z', '--no-abbrev', '--diff-filter=ACMR', ...common, ...range, '--'], { env }),
    git(top, ['diff', '-p', '-U0', '--diff-filter=CMR', ...common, ...range, '--'], { env }),
    head ? null : git(top, ['ls-files', '--others', '--exclude-standard', '-z']),
  ])
  if (raw.code !== 0 && !raw.isCut) throw new NoBase('Git could not compare the branch.')
  let leftOut = raw.isCut || patch.isCut
  const changed = readRaw(raw.out.toString())
  const added = addedLines(patch.out.toString())
  const entries: Array<Changed & { added: Array<[number, number]> | null }> = []
  let nth = 0
  for (const file of changed) entries.push({ ...file, added: file.isAdded ? null : (added[nth++] ?? []) })
  for (const path of unknown?.out.toString().split('\0') ?? []) if (path) entries.push({ path, blob: '', isAdded: true, isFile: true, added: null })

  const code = entries.filter((e) => e.isFile && languageOf(e.path) && (e.added === null || e.added.length > 0))
  const texts = head ? await blobs(top, code.map((e) => e.blob)) : null
  const files: Array<{ path: string; text: string[]; isNew: Uint8Array; prints: Prints; tokens: number }> = []
  for (const { path, blob, added: ranges } of code) {
    const text = texts ? (texts.get(blob) ?? null) : await readHere(top, path)
    if (text === null) { leftOut = true; continue }
    if (isGenerated(path, text)) continue
    const lines = text.split('\n')
    const isNew = new Uint8Array(lines.length + 2)
    if (ranges === null) isNew.fill(1)
    else for (const [from, count] of ranges) isNew.fill(1, from, from + count)
    const tokens = tokensOf(text, languageOf(path)!)
    files.push({ path, text: lines, isNew, prints: printsOf(tokens), tokens: tokens.count })
  }

  const had = await hadBefore(top, base, files)
  const out: NewCode = { files: [], wfp: opts.withWfp ? '' : null, leftOut }
  let room = LIMITS.prints
  for (const { path, text, isNew, prints, tokens } of files) {
    const upTo = new Uint32Array(isNew.length + 1)
    for (let i = 1; i < isNew.length; i++) upTo[i] = upTo[i - 1]! + isNew[i]!
    const kept: number[] = []
    for (let i = 0; i < prints.hash.length; i++) {
      const [from, to] = [prints.from[i]!, prints.to[i]!]
      if ((upTo[to]! - upTo[from - 1]!) / (to - from + 1) < NEW_PART) continue
      if (had.has(prints.hash[i]!)) { isNew.fill(0, from, to + 1); continue }
      kept.push(prints.hash[i]!, from, to, prints.token[i]!)
    }
    const lines = text.reduce((sum, line, i) => sum + (isNew[i + 1] && line.trim() ? 1 : 0), 0)
    if (lines < MIN_LINES) continue
    if (out.files.length >= LIMITS.files || kept.length / 4 > room) { out.leftOut = true; continue }
    room -= kept.length / 4
    if (out.wfp !== null) {
      // the lines that were there before stay empty, so that the numbers of the others are right and nothing of them goes out
      const wfp = wfpOf(`${out.files.length}${/\.[A-Za-z0-9]{1,10}$/.exec(path)?.[0] ?? ''}`, text.map((line, i) => (isNew[i + 1] ? line : '')).join('\n'))
      if (out.wfp.length + wfp.length > LIMITS.wfpChars) out.leftOut = true
      else out.wfp += wfp
    }
    out.files.push({ path, lines, tokens, prints: kept, text })
  }
  return out
}
