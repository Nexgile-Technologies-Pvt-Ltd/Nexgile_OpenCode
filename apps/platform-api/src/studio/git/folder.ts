/**
 * The folder of a package in a repository (STU-11), without a database and without a host: which of its files are the package's, what
 * changed between two states of it, and texts whose lines end differently on Windows.
 */
import { wholeText } from '@nexgile/db'
import { pathProblem, wordsOf } from '@nexgile/agent-spec/files'
import { PACKAGE_PARTS, partOfPath } from '@nexgile/agent-spec/schema'
import type { GitTreeEntry } from '../../specs/repo-sync/git-host.ts'

/** Tells Git to keep the ends of lines, so that a package is the same bytes on Windows: without it, a checkout there can change every line. */
export const ATTRIBUTES_FILE = '.gitattributes'
export const ATTRIBUTES_TEXT = '# The same bytes on every computer: a release is signed for them.\n* text=auto eol=lf\n'

export interface Folder {
  /** The files of the package: path in the folder to blob. */
  files: Map<string, string>
  /** Paths of the package that are no files: a link, or another repository. */
  links: string[]
  /** What else is in the folder. Nobody touches it. */
  others: string[]
  hasAttributes: boolean
}

export const inFolder = (folder: string, path: string): string => (folder === '' ? path : `${folder}/${path}`)

export function folderOf(entries: readonly GitTreeEntry[], folder: string): Folder {
  const out: Folder = { files: new Map(), links: [], others: [], hasAttributes: false }
  const before = folder === '' ? '' : `${folder}/`
  for (const { path: full, type, mode, sha } of entries) {
    if (type === 'tree' || !full.startsWith(before)) continue
    const path = full.slice(before.length)
    if (path === ATTRIBUTES_FILE) out.hasAttributes = true
    else if (pathProblem(path) !== null) out.others.push(path)
    else if (type === 'commit' || mode === '120000') out.links.push(path)
    else out.files.set(path, sha)
  }
  out.links.sort()
  out.others.sort()
  return out
}

/** What is new or another blob in `after`, and what is gone. */
export function changedBlobs(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): { changed: string[]; gone: string[] } {
  return { changed: [...after.keys()].filter((path) => before.get(path) !== after.get(path)).sort(), gone: [...before.keys()].filter((path) => !after.has(path)).sort() }
}

/** `text` with the ends of lines that `like` has, when all lines of `like` end the same way. */
export function withLineEndsOf(text: string, like: string): string {
  const [all, windows] = [like.split('\n').length - 1, like.split('\r\n').length - 1]
  if (all === 0) return text
  if (windows === 0) return text.replaceAll('\r\n', '\n')
  return windows === all ? text.replace(/\r?\n/g, '\r\n') : text
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
/** What a project holds of a file. A file of a skill can be of any kind, and a template is one of Word, Excel or PowerPoint: `wordsOf` keeps their bytes. Null for others that are no text. */
export function textOf(path: string, bytes: Uint8Array): string | null {
  const part = partOfPath(path)?.part
  if (part && PACKAGE_PARTS[part].format === 'file') return wordsOf(bytes)
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}

/** The first line of a commit's text, as the sentence of a version. */
export function sentenceOf(message: string, max: number): string {
  const line = (message.trimStart().split(/\r?\n/, 1)[0] ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()
  return line.length <= max ? line : `${wholeText(line.slice(0, max - 1)).trimEnd()}…`
}
