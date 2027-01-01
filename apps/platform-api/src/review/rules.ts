/**
 * The rules of a team for its reviews (PRQ-2): files with the name `REVIEW.md`, at the top of the repository and in folders. Which of them holds for a
 * changed file, how much of them one review gets, and whether a rule that an answer names stands there. Pure; `rules-source.ts` reads them.
 */
import { foldersFrom } from './patterns.ts'

export const RULES_FILE = 'REVIEW.md'

/**
 * `read`: all of it. `cut`: it is longer than what is read, so the end is missing. `too_large`: nothing of it. `link`: it points to another file. `not_text`:
 * it is none. `empty`: nothing stands in it.
 */
export type RuleFileState = 'read' | 'cut' | 'too_large' | 'link' | 'not_text' | 'empty'

export interface RuleFile {
  path: string
  state: RuleFileState
  text: string
  /** Its Git blob: the same one at the next commit is not read again. */
  sha: string | null
}

export const RULES_LIMITS = {
  /** A larger file is not fetched. */
  fileBytes: 1_000_000,
  /** So much of one file is read: about 8,000 tokens. */
  fileChars: 32_000,
  /** What one review gets of all of them. */
  reviewChars: 40_000,
  /** Files of one branch, and folders in which one is looked for where the host cannot list them. */
  files: 200,
  folders: 40,
} as const

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** Whether a file with rules holds for another file: it stands in its folder or in one above it. */
export const holdsFor = (rulePath: string, path: string): boolean => {
  const folder = folderOf(rulePath)
  return folder === '' || path.startsWith(`${folder}/`)
}

const depth = (path: string): number => path.split('/').length

/** The folders in which rules for these files can stand: the root, then each one above a file, the nearest to the root first. */
export function foldersOf(paths: readonly string[]): string[] {
  const all = new Set<string>([''])
  for (const path of paths) for (const folder of foldersFrom(path)) all.add(folder)
  return [...all].sort((a, b) => (a === '' ? 0 : depth(a)) - (b === '' ? 0 : depth(b)) || (a < b ? -1 : 1))
}

/** The start of a text up to the end of a line. */
function startOf(text: string, chars: number): string {
  if (text.length <= chars) return text
  const start = text.slice(0, chars)
  const line = start.lastIndexOf('\n')
  return (line > chars / 2 ? start.slice(0, line) : start).toWellFormed()
}

/** What is kept of a file. */
export function ruleFileOf(path: string, sha: string | null, text: string | null): RuleFile {
  if (text === null) return { path, sha, state: 'too_large', text: '' }
  if (text.includes('\0')) return { path, sha, state: 'not_text', text: '' }
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd()
  if (clean.trim() === '') return { path, sha, state: 'empty', text: '' }
  return clean.length <= RULES_LIMITS.fileChars ? { path, sha, state: 'read', text: clean } : { path, sha, state: 'cut', text: startOf(clean, RULES_LIMITS.fileChars) }
}

export interface RulesForReview {
  files: Array<{ path: string; folder: string; text: string }>
  /** What the review says of them: which it got, and which it did not get whole. `no_room`: others took the place. */
  said: Array<{ path: string; state: RuleFileState | 'no_room' }>
}

/**
 * The rules that hold for one of the changed files, the root's first and the nearest last. When they are longer than what a review gets, the short ones stay
 * whole, and the longest one loses its end.
 */
export function rulesFor(files: readonly RuleFile[], changed: readonly string[]): RulesForReview {
  const those = files.filter((f) => changed.some((path) => holdsFor(f.path, path))).sort((a, b) => depth(a.path) - depth(b.path) || (a.path < b.path ? -1 : 1))
  const given = new Map<string, string>()
  let room: number = RULES_LIMITS.reviewChars
  for (const f of [...those].filter((x) => x.text !== '').sort((a, b) => a.text.length - b.text.length)) {
    const text = startOf(f.text, Math.max(0, room))
    // the beginning of a sentence helps nobody
    if (text.length < f.text.length && text.length < 200) continue
    given.set(f.path, text)
    room -= text.length
  }
  return {
    files: those.flatMap((f) => (given.has(f.path) ? [{ path: f.path, folder: folderOf(f.path), text: given.get(f.path)! }] : [])),
    said: those.map((f) => ({ path: f.path, state: f.text === '' ? f.state : !given.has(f.path) ? 'no_room' : given.get(f.path)!.length < f.text.length ? 'cut' : f.state })),
  }
}

/** A line as it is compared: without what Markdown puts around it. */
const plain = (line: string): string => line.replace(/^\s*(?:[-*+>]|\d+[.)]|#{1,6})\s+/, '').replace(/^\[[ xX]\]\s+/, '').replace(/[*_`"'“”„‘’«»]/g, '').replace(/\s+/g, ' ').replace(/[.;:,!\s]+$/, '').trim().toLowerCase()
const shown = (line: string): string => line.trim().replace(/^(?:[-*+>]|\d+[.)]|#{1,6})\s+/, '').replace(/^\[[ xX]\]\s+/, '').trim()

/** The rule that an answer names, as it stands in a file that holds for the finding's file, the nearest one first; null: there is no such line. */
export function ruleNamed(files: readonly { path: string; text: string }[], path: string, said: string | null): { rule: string; path: string } | null {
  const wanted = said === null ? '' : plain(said)
  if (wanted.length < 3) return null
  const those = files.filter((f) => holdsFor(f.path, path)).sort((a, b) => depth(b.path) - depth(a.path))
  const lines = those.flatMap((f) => f.text.split('\n').flatMap((line) => (plain(line) === '' ? [] : [{ path: f.path, line, plain: plain(line) }])))
  const found =
    lines.find((l) => l.plain === wanted) ??
    // an answer that copied only a part of a long line, or two lines as one
    lines.find((l) => wanted.length >= 12 && l.plain.includes(wanted)) ??
    lines.find((l) => l.plain.length >= 12 && wanted.includes(l.plain))
  return found ? { rule: [...shown(found.line)].slice(0, 500).join(''), path: found.path } : null
}

