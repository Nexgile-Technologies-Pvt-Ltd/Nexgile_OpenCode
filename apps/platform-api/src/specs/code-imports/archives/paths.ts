/**
 * Where a file of an archive goes (RPO-17). An archive is a list of names that somebody wrote, so a name is never used as
 * it is: it is taken apart, and what comes out is a path below the folder, or why there is none.
 *
 * Nothing is ever written to a disk here, but the paths become a repository that others check out, so a name that Git
 * refuses, or takes for its own folder, does not get in either.
 */
import type { LeftOutReason } from './failure.ts'

export const PATH_CHARS = 1_000
const NAME_BYTES = 255
const DEPTH = 100

/** Folders of version control systems and of macOS's archive program: what they hold is theirs, not the code. */
const SYSTEM_FOLDERS: ReadonlySet<string> = new Set(['.svn', '.hg', '.bzr', '_darcs', 'CVS', '$tf', '__MACOSX'])
/** Letters that some file systems ignore in a name. */
const IGNORED_LETTERS = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g
/** `.git` as Git's own checks know it: any case, Windows' short name, with dots, blanks or a stream behind it. */
const GIT_FOLDER = /^(?:\.git|git~\d+)[ .]*(?::.*)?$/i
/** The same for `.gitmodules`, which may be a file and never a link. */
const GIT_MODULES = /^(?:\.gitmodules|gitmod~\d+|gi7eba~\d+)[ .]*(?::.*)?$/i

export const isGitFolder = (name: string): boolean => GIT_FOLDER.test(name.replace(IGNORED_LETTERS, ''))
export const isGitModules = (name: string): boolean => GIT_MODULES.test(name.replace(IGNORED_LETTERS, ''))

export type Place =
  | { path: string }
  /** The folder itself. */
  | { path: '' }
  | { outside: true }
  /** `at`: what is left out, a whole folder when it is one. */
  | { leftOut: LeftOutReason; at: string }

/** `name` with `/` between its parts, and whether it starts at the root of a disk. */
function parts(name: string): { parts: string[]; absolute: boolean } {
  const plain = name.replaceAll('\\', '/')
  return { parts: plain.split('/').filter((p) => p !== '' && p !== '.'), absolute: plain.startsWith('/') || /^[A-Za-z]:/.test(plain) }
}

/** What a list may show of a name that is not usable: no control characters, not longer than a path. */
export const shownName = (name: string): string => name.replace(/\p{Cc}/gu, '\ufffd').slice(0, PATH_CHARS)

/** The path below the folder that `name` means. */
export function placeOf(name: string): Place {
  const { parts: all, absolute } = parts(name)
  if (absolute) return { outside: true }
  const path: string[] = []
  for (const part of all) {
    if (part !== '..') path.push(part.normalize('NFC'))
    else if (path.pop() === undefined) return { outside: true }
  }
  const system = path.findIndex((p) => SYSTEM_FOLDERS.has(p) || isGitFolder(p))
  if (system >= 0) return { leftOut: 'system', at: shownName(path.slice(0, system + 1).join('/')) }
  const whole = path.join('/')
  if (whole.length > PATH_CHARS || path.length > DEPTH || path.some((p) => /\p{Cc}/u.test(p) || Buffer.byteLength(p) > NAME_BYTES)) return { leftOut: 'name', at: shownName(whole) }
  return { path: whole }
}

/** Links followed one after the other before they are taken for a circle, as Linux does. */
const HOPS = 40

/**
 * Whether following the link at `path` stays below the folder, step by step as a file system goes: through the other
 * links on its way too. A link to nothing, and links in a circle, lead nowhere, so not out.
 */
export function linkStaysInside(path: string, links: ReadonlyMap<string, string>): boolean {
  const at = path.split('/').slice(0, -1)
  const first = parts(links.get(path) ?? '')
  if (first.absolute) return false
  const todo = first.parts.reverse()
  for (let hops = 0; todo.length > 0; ) {
    const next = todo.pop()!
    if (next === '..') {
      if (at.pop() === undefined) return false
      continue
    }
    at.push(next)
    const through = links.get(at.join('/').normalize('NFC'))
    if (through === undefined) continue
    if (++hops > HOPS) return true
    const target = parts(through)
    if (target.absolute) return false
    at.pop()
    todo.push(...target.parts.reverse())
  }
  return true
}
