/**
 * What a person puts in as a file (FLW-8): a package, a procedure or a decision table of another program, or something that Studio cannot take.
 *
 * It says everything that a person has to know before anything is stored: which files come in, which stay out and why, and what is wrong with
 * its place. Nothing is guessed, and what is not taken is never unpacked.
 */
import { pathProblem, unreadableBecause, type FileProblem, type PackageFiles } from '../files/index.ts'
import { filePath, PACKAGE_LIMITS, partOfPath } from '../schema/index.ts'
import { BESIDE } from '../release/archive.ts'
import { MOST_FILE_BYTES, NoArchive, type ArchiveEntry, type NoArchiveWhy } from './entries.ts'
import { otherKindOf, type OtherKind } from './kinds.ts'
import { entriesOfTar, isGzip, isTar } from './untar.ts'
import { entriesOfZip, isZip } from './unzip.ts'

/** Why a file of the archive stays out. */
export type LeftWhy =
  /** A package has no file of this name. `message` says which ones it has. */
  | 'no_part'
  | 'link'
  /** Beside the folder of the package. */
  | 'outside'
export interface LeftOut {
  path: string
  why: LeftWhy
  message?: string
}

export interface TakenPackage {
  ok: true
  kind: 'package'
  files: PackageFiles
  /** The folder in the archive that holds the package. Empty: it stands at the top. */
  folder: string
  /** Files whose name was written in another way, in capital letters or with `.yml`. */
  renamed: Array<{ from: string; to: string }>
  left: LeftOut[]
  /** Files that a system or a program keeps for itself: their name begins with a dot, and the like. */
  hidden: number
  /** It was a release. Its signature stays out: what is taken in is tested and released anew. */
  wasRelease: boolean
}
export type NotTaken =
  | { ok: false; why: NoArchiveWhy | 'too_large' | 'empty' }
  /** No file `agent-package.yaml`, and files that no package has. `inside`: a file in it that can be taken in by itself. */
  | { ok: false; why: 'no_package'; inside?: string }
  | { ok: false; why: 'several'; folders: string[] }
  | { ok: false; why: 'other'; what: OtherKind }
  /** Files that nobody could read, all of them with their places. */
  | { ok: false; why: 'files'; problems: FileProblem[] }
/** A file with one drawing or one table. What it says is read by `@nexgile/agent-spec/bpmn` and `/dmn`. */
export interface TakenDrawing {
  ok: true
  kind: 'bpmn' | 'dmn'
  bytes: Uint8Array
}
export type TakenIn = TakenPackage | TakenDrawing | NotTaken

const HEAD = filePath('manifest')
/** Windows and macOS put these beside the files of a person. */
const OF_A_SYSTEM = /^(?:__MACOSX|Thumbs\.db|ehthumbs\.db|desktop\.ini|\$RECYCLE\.BIN|Icon\r)$/i

const isHidden = (path: string): boolean => path.split('/').some((name) => (name.startsWith('.') && name !== '.' && name !== '..') || OF_A_SYSTEM.test(name))
const plainOf = (name: string): string => name.normalize('NFC').replace(/^(?:\.\/)+/, '').replaceAll(/\/{2,}/g, '/')

/** The path that a package has for this file, or null. macOS and Windows do not tell small letters from capital ones, so a person may not know. */
export function ownPath(path: string): string | null {
  if (partOfPath(path) !== null) return path
  const small = path.toLowerCase().replace(/\.yml$/, '.yaml').replace(/\/skill\.md$/, '/SKILL.md')
  return partOfPath(small) !== null ? small : null
}

const wrong = (file: string, message: string, code: FileProblem['code'] = 'wrong_value'): FileProblem => ({ file, path: [], code, message })

/** The folder of a project that has no head yet: Studio keeps such a draft, so it takes it in too. Every file has to be one of a package then. */
function unfinished(paths: readonly string[]): string[] {
  const first = paths[0]?.split('/')[0] ?? ''
  return ['', `${first}/`].filter((folder) => paths.length > 0 && paths.every((path) => path.startsWith(folder) && ownPath(path.slice(folder.length)) !== null)).slice(0, 1)
}

function packageIn(entries: readonly ArchiveEntry[]): TakenIn {
  const all = entries.filter(({ kind }) => kind !== 'folder').map((entry) => ({ entry, path: plainOf(entry.name) }))
  if (all.length === 0) return { ok: false, why: 'empty' }
  // A name that leads out of its folder is no mistake of a person: such a file is not looked at any further
  const leaving = all.filter(({ path }) => path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').includes('..'))
  if (leaving.length > 0) return { ok: false, why: 'files', problems: leaving.slice(0, 100).map(({ path }) => wrong(path, pathProblem(path)!)) }

  const seen = all.filter(({ path }) => !isHidden(path))
  const found = seen.filter(({ path, entry }) => entry.kind === 'file' && ownPath(path.slice(path.lastIndexOf('/') + 1)) === HEAD).map(({ path }) => path.slice(0, path.lastIndexOf('/') + 1))
  const heads = found.length > 0 ? found : unfinished(seen.map(({ path }) => path))
  if (heads.length === 0) {
    const inside = seen.find(({ path }) => /\.(?:bpmn|dmn)$/i.test(path))?.path
    return { ok: false, why: 'no_package', ...(inside !== undefined && { inside }) }
  }
  const depth = (folder: string) => folder.split('/').length
  const top = Math.min(...heads.map(depth))
  const folders = [...new Set(heads.filter((folder) => depth(folder) === top))]
  if (folders.length > 1) return { ok: false, why: 'several', folders: folders.map((folder) => folder.slice(0, -1)) }
  const folder = folders[0]!

  const left: LeftOut[] = []
  const renamed: TakenPackage['renamed'] = []
  const taken = new Map<string, { entry: ArchiveEntry; from: string }>()
  const problems: FileProblem[] = []
  for (const { path: whole, entry } of seen) {
    if (!whole.startsWith(folder)) {
      left.push({ path: whole, why: 'outside' })
      continue
    }
    const from = whole.slice(folder.length)
    const path = ownPath(from)
    if (entry.kind !== 'file') left.push({ path: from, why: 'link' })
    else if (path === null) left.push({ path: from, why: 'no_part', message: pathProblem(from) ?? '' })
    else if (taken.has(path)) problems.push(wrong(from, taken.get(path)!.from === from ? 'This file is in the archive twice.' : `"${taken.get(path)!.from}" is there as well. The two are one file of the package.`))
    else {
      taken.set(path, { entry, from })
      if (path !== from) renamed.push({ from, to: path })
    }
  }

  if (taken.size > PACKAGE_LIMITS.files) problems.push(wrong('', `A package has at most ${PACKAGE_LIMITS.files} files. Here are ${taken.size}.`, 'too_large'))
  const size = [...taken.values()].reduce((sum, { entry }) => sum + entry.size, 0)
  if (size > PACKAGE_LIMITS.packageBytes) problems.push(wrong('', `A package has at most ${PACKAGE_LIMITS.packageBytes} bytes (20 MB). Here are ${size}.`, 'too_large'))
  // What is too large is not unpacked
  if (problems.length > 0) return { ok: false, why: 'files', problems }
  const files = new Map<string, Uint8Array>()
  for (const [path, { entry, from }] of taken) {
    if (entry.size > PACKAGE_LIMITS.fileBytes) problems.push(wrong(from, `A file has at most ${PACKAGE_LIMITS.fileBytes} bytes (1 MB). This one has ${entry.size}.`, 'too_large'))
    else {
      const bytes = entry.read()
      files.set(path, bytes)
      problems.push(...unreadableBecause(path, bytes).map((problem) => ({ ...problem, file: from })))
    }
  }
  if (problems.length > 0) return { ok: false, why: 'files', problems }
  const beside = new Set(Object.keys(BESIDE).map((path) => `${folder}${path}`))
  return { ok: true, kind: 'package', files, folder: folder.slice(0, -1), renamed, left, hidden: all.length - seen.length, wasRelease: all.some(({ path }) => beside.has(path)) }
}

/** `name`: how the file is called on the person's machine. It decides nothing where the bytes say what the file is. */
export function takeIn(name: string, file: Uint8Array): TakenIn {
  if (file.length === 0) return { ok: false, why: 'empty' }
  if (file.length > MOST_FILE_BYTES) return { ok: false, why: 'too_large' }
  try {
    const what = otherKindOf(name, file)
    if (what === 'bpmn' || what === 'dmn') return { ok: true, kind: what, bytes: file }
    if (isZip(file)) {
      const entries = entriesOfZip(file)
      // The programs of an office write zip files too
      if (entries.some((entry) => entry.name === '[Content_Types].xml' || entry.name === 'mimetype')) return { ok: false, why: 'other', what: 'office' }
      return packageIn(entries)
    }
    if (isGzip(file) || isTar(file)) return packageIn(entriesOfTar(file))
    return what === null ? { ok: false, why: 'other', what: 'unknown' } : { ok: false, why: 'other', what }
  } catch (error) {
    if (error instanceof NoArchive) return { ok: false, why: error.why }
    throw error
  }
}
