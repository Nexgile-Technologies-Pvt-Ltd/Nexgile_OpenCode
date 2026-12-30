/**
 * RUL-1 step 4: where the lines of a piece of evidence are after a push (pure). The words are what counts, not the line
 * numbers: spaces and line breaks never matter (code-evidence.ts), and the numbers of a mainframe's cards are not in the lines it gets
 * (file-text.ts).
 *
 * `followCode` compares the file before and after, line by line (`blockScript`, the diff of the versions page):
 *
 * - **here**: the same words, at the place the lines went to. Of two equal blocks each keeps its own: a place that is
 *   another block's is never taken, so that a change of one of them is seen.
 * - **here, moved**: the lines were taken out and the same words were put in elsewhere in the file. Words that could stand
 *   anywhere (`return false`) are not followed: `isTelling` says from which length on, and asks for more when something
 *   else stands in their old place.
 * - **changed**: other lines stand where they were.
 * - **gone**: nothing does.
 *
 * `addedPlaces` finds words that a push put into another file: the lines its diff added.
 */
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { CODE_EVIDENCE_MAX_CHARS, CODE_EVIDENCE_MAX_LINES, codeFinder, codeSigns, codeText, type CodeFinder, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { blockScript } from '../versions/compare.ts'

/** Signs that words need to be followed to another place when nothing stands where they were, and when something does. */
const TELLING_SIGNS = 12
const TELLING_SIGNS_REPLACED = 40
/** Places of the same words that are looked at in one file. */
const PLACES = 200

export type FollowedCode =
  /** The words stand here now. */
  | { state: 'here'; range: CodeRange }
  /** What stands in their place, at most as many lines as one source may have. */
  | { state: 'changed'; range: CodeRange }
  | { state: 'gone' }

/** One file before and after a push. */
export interface FileChange {
  /** Null when the file of before cannot be read any more (a forced push took the commit away). */
  before: readonly string[] | null
  after: readonly string[]
  /** For each line of before (from 0) where it is after, or -1. */
  readonly mapped: Int32Array | null
  readonly findBefore: CodeFinder | null
  readonly find: CodeFinder
}

export function fileChange(before: readonly string[] | null, after: readonly string[]): FileChange {
  let mapped: Int32Array | null | undefined
  let findBefore: CodeFinder | null | undefined
  let find: CodeFinder | undefined
  return {
    before,
    after,
    get mapped() {
      if (mapped === undefined) mapped = before && mapLines(before, after)
      return mapped
    },
    get findBefore() {
      if (findBefore === undefined) findBefore = before && codeFinder(before)
      return findBefore
    },
    get find() {
      return (find ??= codeFinder(after))
    },
  }
}

function mapLines(before: readonly string[], after: readonly string[]): Int32Array {
  const out = new Int32Array(before.length).fill(-1)
  for (const op of blockScript(before.map(codeSigns), after.map(codeSigns))) if (op.kind === 'same') out[op.a] = op.b
  return out
}

const overlaps = (a: CodeRange, b: CodeRange) => a.from <= b.to && b.from <= a.to
const away = (a: CodeRange, line: number) => Math.abs(a.from - line)
const nearest = (places: readonly CodeRange[], line: number): CodeRange | null => places.reduce<CodeRange | null>((best, p) => (best && away(best, line) <= away(p, line) ? best : p), null)

/** Whether words say enough to be found again elsewhere: more is needed when other lines stand where they were. */
export const isTelling = (words: string, replaced: boolean): boolean => codeSigns(words).length >= (replaced ? TELLING_SIGNS_REPLACED : TELLING_SIGNS)

/** The places of the words after the push that are not those of another equal block (one that `at` is not). */
function freePlaces(file: FileChange, words: string, at: CodeRange | null): CodeRange[] {
  const places = file.find(words, PLACES)
  const { mapped, findBefore } = file
  if (places.length === 0 || !mapped || !findBefore) return places
  const taken = new Set<number>()
  for (const other of findBefore(words, PLACES)) {
    if (at && overlaps(other, at)) continue
    for (let line = other.from; line <= other.to; line++) if (mapped[line - 1]! >= 0 && codeSigns(file.before![line - 1]!) !== '') taken.add(mapped[line - 1]! + 1)
  }
  return places.filter((p) => {
    for (let line = p.from; line <= p.to; line++) if (taken.has(line)) return false
    return true
  })
}

/** Where the words stand after the push when no place of theirs is known, nearest to `line`: new places only, when the file of before is there. */
export const newPlace = (file: FileChange, words: string, line = 0): CodeRange | null => nearest(freePlaces(file, words, null), line)

/** The lines that stand where `at` was, from the lines around it that stayed; null when there are none. */
function regionOf(file: FileChange, at: CodeRange): CodeRange | null {
  const mapped = file.mapped!
  const said = (line: number) => codeSigns(file.before![line]!) !== ''
  // the nearest lines with words that stayed, from the range's own first and last line outwards
  let above = at.from - 1
  while (above >= 0 && !(mapped[above]! >= 0 && said(above))) above--
  let below = at.to - 1
  while (below < mapped.length && !(mapped[below]! >= 0 && said(below))) below++
  let from = above < 0 ? 0 : above === at.from - 1 ? mapped[above]! : mapped[above]! + 1
  let to = below >= mapped.length ? file.after.length - 1 : below === at.to - 1 ? mapped[below]! : mapped[below]! - 1
  // lines beside the range changed too: they stand first and last, one for one, when there are enough
  const skippedAbove = above === at.from - 1 ? 0 : at.from - 1 - above - 1
  const skippedBelow = below === at.to - 1 ? 0 : below - (at.to - 1) - 1
  if (to - from + 1 > skippedAbove + skippedBelow) {
    from += skippedAbove
    to -= skippedBelow
  }
  while (from <= to && codeSigns(file.after[from]!) === '') from++
  while (to >= from && codeSigns(file.after[to]!) === '') to--
  if (from > to) return null
  const range = { from: from + 1, to: Math.min(to, from + CODE_EVIDENCE_MAX_LINES - 1) + 1 }
  while (range.to > range.from && codeText(file.after, range).length > CODE_EVIDENCE_MAX_CHARS) range.to--
  return range
}

/** Whether a place fits one source: a formatter can make more lines of the same words. */
export const fits = (range: CodeRange) => range.to - range.from < CODE_EVIDENCE_MAX_LINES

/** As many lines of a place as one source may have. */
export const clipped = (range: CodeRange): CodeRange => ({ from: range.from, to: Math.min(range.to, range.from + CODE_EVIDENCE_MAX_LINES - 1) })

/** Where the lines `at` of the file before, which hold `words`, are after the push. */
export function followCode(file: FileChange, words: string, at: CodeRange): FollowedCode {
  const { mapped, before, after } = file
  const here = (range: CodeRange): FollowedCode => (fits(range) ? { state: 'here', range } : { state: 'changed', range: clipped(range) })
  if (!mapped || !before) {
    // nothing to compare with: the very same lines, else the nearest place of the words
    const place = nearest(file.find(words, PLACES), at.from)
    return place ? here(place) : { state: 'gone' }
  }
  const want = codeSigns(words)
  let first = at.from - 1
  let last = Math.min(at.to, before.length) - 1
  while (first < last && codeSigns(before[first]!) === '') first++
  while (last > first && codeSigns(before[last]!) === '') last--
  if (first <= last && mapped[first]! >= 0 && mapped[last]! >= mapped[first]!) {
    const stayed = { from: mapped[first]! + 1, to: mapped[last]! + 1 }
    if (codeSigns(codeText(after, stayed)) === want) return here(stayed)
  }
  const region = regionOf(file, at)
  const free = freePlaces(file, words, at)
  const inPlace = region && free.find((p) => overlaps(p, region))
  if (inPlace) return here(inPlace)
  if (isTelling(words, region !== null)) {
    const elsewhere = nearest(free, region?.from ?? at.from)
    if (elsewhere) return here(elsewhere)
  }
  return region ? { state: 'changed', range: region } : { state: 'gone' }
}

// ── the diff of another file ────────────────────────────────────────────────

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/

/**
 * Finds words in what a diff added to the file at `path`: the lines after the push that hold them, one of them new at least. The words are
 * those of a file as it is kept (file-text.ts), and what a diff shows of a mainframe's program may be too little to say how its cards are
 * read: its lines are looked through as they are too.
 */
export function addedPlaces(patch: string, path: string): CodeFinder {
  const hunks: Array<{ start: number; added: Set<number>; find: CodeFinder }> = []
  let start = 0
  let lines: string[] = []
  let added = new Set<number>()
  const close = () => {
    if (added.size > 0) {
      const code = cardCode(path, lines).lines
      for (const all of new Set([code, lines])) hunks.push({ start, added, find: codeFinder(all) })
    }
    lines = []
    added = new Set()
  }
  for (const line of patch.split('\n')) {
    const head = HUNK.exec(line)
    if (head) {
      close()
      start = Number(head[1])
    } else if (line.startsWith('+')) {
      lines.push(line.slice(1))
      added.add(lines.length)
    } else if (line.startsWith(' ')) lines.push(line.slice(1))
  }
  close()
  return (quote, max = PLACES) => {
    const out: CodeRange[] = []
    for (const h of hunks) {
      for (const p of h.find(quote, max)) {
        let isNew = false
        for (let line = p.from; line <= p.to; line++) if (h.added.has(line)) isNew = true
        if (isNew && out.length < max) out.push({ from: h.start + p.from - 1, to: h.start + p.to - 1 })
      }
    }
    return out
  }
}
