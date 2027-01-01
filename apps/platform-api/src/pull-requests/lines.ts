/**
 * Lines of the difference of a pull request, and how they are found again in the difference of a later commit (PRQ-4, PRQ-5): a place keeps a fingerprint of
 * its lines, never the lines.
 *
 * Pure.
 */
import { createHash } from 'node:crypto'
import type { PullRequestPlace } from '@nexgile/platform-client'
import { parsePatch } from '../review/diff.ts'
import type { Change } from './read.ts'

export interface KeptPlace extends PullRequestPlace {
  print: string
}

export type Side = 'old' | 'new'
/** The lines of a file on one side that the difference shows. */
type Lines = Map<number, string>

/** The changed files by their names, with the lines that can be shown. */
export class ChangedLines {
  private readonly byPath = new Map<string, Change>()
  private readonly lines = new Map<string, Record<Side, Lines>>()
  private readonly byEnd = new Map<string, string | null>()
  private readonly firsts = new Map<string, Map<string, number[]>>()
  constructor(files: readonly Change[]) {
    for (const file of files) {
      this.byPath.set(file.path, file)
      const name = file.path.slice(file.path.lastIndexOf('/') + 1)
      this.byEnd.set(name, this.byEnd.has(name) ? null : file.path)
    }
    for (const file of files) if (file.previousPath && !this.byPath.has(file.previousPath)) this.byPath.set(file.previousPath, file)
  }

  /** The file that a name means: its whole path, or the one file with this name. */
  file(said: string): Change | null {
    const path = said.trim().replace(/^`|`$/g, '').replace(/^\.?\//, '')
    const found = this.byPath.get(path) ?? this.byPath.get(path.replace(/^[ab]\//, ''))
    if (found) return found
    const end = this.byEnd.get(path.slice(path.lastIndexOf('/') + 1))
    return end && end.endsWith(`/${path}`) ? this.byPath.get(end)! : null
  }

  of(path: string, side: Side): Lines {
    let both = this.lines.get(path)
    if (!both) {
      both = { old: new Map(), new: new Map() }
      const patch = this.byPath.get(path)?.patch
      for (const hunk of patch ? parsePatch(patch) : []) {
        for (const l of hunk.lines) {
          if (l.oldLine !== null) both.old.set(l.oldLine, l.text)
          if (l.newLine !== null) both.new.set(l.newLine, l.text)
        }
      }
      this.lines.set(path, both)
    }
    return both[side]
  }

  /** The numbers of the lines that begin a print. */
  beginning(path: string, side: Side, print: string): readonly number[] {
    const key = `${side}:${path}`
    let firsts = this.firsts.get(key)
    if (!firsts) {
      this.firsts.set(key, (firsts = new Map()))
      for (const [n, text] of this.of(path, side)) {
        const first = short(text, 6)
        const there = firsts.get(first)
        if (there) there.push(n)
        else firsts.set(first, [n])
      }
    }
    return firsts.get(print.slice(0, 6)) ?? []
  }
}

const short = (text: string, length: number): string => createHash('sha256').update(text).digest('base64url').slice(0, length)
/** Two parts, of the first line and of all: so lines that moved are found without looking at each place of a long file whole. */
export const printOf = (lines: readonly string[]): string => `${short(lines[0]!, 6)}.${short(lines.join('\n'), 16)}`

/** The same lines in the difference of another commit, the nearest ones when they stand there several times. */
export function foundAgain(place: KeptPlace, changed: ChangedLines): KeptPlace | null {
  const file = changed.file(place.path)
  if (!file) return null
  const lines = changed.of(file.path, place.side)
  const length = place.to - place.from
  for (const from of [...changed.beginning(file.path, place.side, place.print)].sort((a, b) => Math.abs(a - place.from) - Math.abs(b - place.from))) {
    const texts: string[] = []
    for (let n = from; n <= from + length && lines.has(n); n += 1) texts.push(lines.get(n)!)
    if (texts.length === length + 1 && printOf(texts) === place.print) return { ...place, path: file.path, from, to: from + length }
  }
  return null
}

// ── the lines that a person marked ───────────────────────────────────────────

/** The lines that somebody marked, with the ones above and below them; null where the difference shows none. */
export interface MarkedLines {
  before: string | null
  lines: readonly string[]
  after: string | null
}

/** Null: not all of them are in the difference. */
export function linesAt({ path, side, from, to }: PullRequestPlace, changed: ChangedLines): MarkedLines | null {
  const lines = changed.of(path, side)
  const texts = Array.from({ length: to - from + 1 }, (_, i) => lines.get(from + i))
  return texts.length > 0 && texts.every((t) => t !== undefined) ? { before: lines.get(from - 1) ?? null, lines: texts as string[], after: lines.get(to + 1) ?? null } : null
}

const NONE = '-'
/** A fingerprint of the lines, and one of each neighbour: a bracket alone in a line stands in many places. */
export const markOf = ({ before, lines, after }: MarkedLines): string => `${printOf(lines)}.${before === null ? NONE : short(before, 6)}.${after === null ? NONE : short(after, 6)}`

/** Lines that say something by themselves: three letters or digits in a row. */
const TELLING = /[\p{L}\p{N}]{3}/u

/**
 * Where the lines of a comment stand in the difference of another commit; null: they are not there any more, or nobody can say which ones they are. A comment at a
 * wrong line is worse than one that asks for its line, so lines that stand in several places need a neighbour that is still the same.
 */
export function markedAgain(place: KeptPlace, changed: ChangedLines): PullRequestPlace | null {
  const file = changed.file(place.path)
  if (!file) return null
  const [first = '', all = '', before = NONE, after = NONE] = place.print.split('.')
  const found = changed.beginning(file.path, place.side, first).flatMap((from) => {
    const at = { path: file.path, side: place.side, from, to: from + place.to - place.from }
    const marked = linesAt(at, changed)
    if (!marked) return []
    const [, , above, below] = markOf(marked).split('.')
    if (printOf(marked.lines) !== `${first}.${all}`) return []
    return [{ at, isTelling: marked.lines.some((l) => TELLING.test(l)), same: Number(above === before) + Number(below === after), away: Math.abs(from - place.from) }]
  }).sort((a, b) => b.same - a.same || a.away - b.away)
  const best = found[0]
  if (!best || (best.same === 0 && (found.length > 1 || !best.isTelling))) return null
  // two places that are as much like it: only the one that did not move is meant
  if (found[1]?.same === best.same && best.same < 2 && best.away > 0) return null
  return best.at
}
