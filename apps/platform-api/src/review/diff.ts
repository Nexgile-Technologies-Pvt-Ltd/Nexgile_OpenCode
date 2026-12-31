/**
 * The difference of a pull request as the automatic review reads it (PRQ-1): the files and patches that the host gives
 * (`GET /repos/{owner}/{repo}/pulls/{n}/files`), line by line, with the number that each line has before and after.
 *
 * - `parsePatch` reads a unified diff. Comments may stand only on lines that it holds (GitHub answers 422 for any
 *   other), so a finding's place is looked up here (`placeOf`), never taken from the model as it is.
 * - `lineMark` is a short digest of one changed line. The marks of the lines that a review read are kept, and the next
 *   review of the pull request reads only what has no mark yet: it holds after a force push and a rebase too, where the
 *   commits before are gone.
 * - `markMoved` finds code that only changed its place, so that nobody pays for reading it again.
 *
 * Pure.
 */
import { createHash } from 'node:crypto'

/** One entry of the host's list of changed files. */
export interface ChangedFile {
  path: string
  /** The name before, when the file was renamed. */
  previousPath: string | null
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged'
  additions: number
  deletions: number
  /** The unified diff, or null when the host gives none (binary, or too large). */
  patch: string | null
}

export interface DiffLine {
  /** `+` came, `-` went, a space stayed. */
  sign: '+' | '-' | ' '
  /** The number in the file before (null for a line that came). */
  oldLine: number | null
  /** The number in the file now (null for a line that went). */
  newLine: number | null
  text: string
  /** It stands somewhere else in the difference with the other sign: the code only changed its place. */
  moved?: boolean
}

export interface Hunk {
  /** What git writes behind the second `@@`: often the function around it. */
  heading: string
  lines: DiffLine[]
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/

/** The hunks of a patch; what does not look like one is left out. */
export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = []
  let hunk: Hunk | null = null
  let oldLine = 0
  let newLine = 0
  const rows = patch.split('\n')
  if (rows.at(-1) === '') rows.pop()
  for (const raw of rows) {
    const head = HUNK.exec(raw)
    if (head) {
      hunk = { heading: head[3]!.trimEnd(), lines: [] }
      hunks.push(hunk)
      oldLine = Number(head[1])
      newLine = Number(head[2])
      continue
    }
    if (!hunk || raw.startsWith('\\')) continue
    const sign = raw[0]
    const text = raw.slice(1).replace(/\r$/, '')
    if (sign === '+') hunk.lines.push({ sign, oldLine: null, newLine: newLine++, text })
    else if (sign === '-') hunk.lines.push({ sign, oldLine: oldLine++, newLine: null, text })
    // some hosts leave out the space of an empty line
    else if (sign === ' ' || raw === '') hunk.lines.push({ sign: ' ', oldLine: oldLine++, newLine: newLine++, text })
  }
  return hunks.filter((h) => h.lines.length > 0)
}

/** A line without the spaces around it: the same line further in is the same line. */
export const plainLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** 10 letters that stand for one changed line of a file. Two lines that differ only in their spaces have the same. */
export const lineMark = (sign: '+' | '-', text: string): string => createHash('sha256').update(sign).update(plainLine(text)).digest('base64url').slice(0, 10)

/** Where a comment stands: `new` is the file now, `old` the file before (a line that went). */
export interface Place {
  side: 'new' | 'old'
  line: number
  /** The first line, when the comment covers several. */
  startLine: number | null
}

const numberOn = (l: DiffLine, side: Place['side']): number | null => (side === 'new' ? l.newLine : l.sign === '-' ? l.oldLine : null)

/** What a finding says of its place: the numbers, and the text of its first line as it was copied. */
export interface SaidPlace {
  line: number
  endLine: number | null
  /** The first line, copied from the file; '' when the answer left it out. */
  quote: string
}

/** How far from the number that the model gave its copied line is looked for first. */
const NEAR = 20

/**
 * Where the lines of `said` stand in the hunks, or null when they are not in the difference. The copied text wins over
 * the number: a model counts badly and copies well. A range that leaves its hunk ends with the hunk, because a host
 * takes a comment only within one.
 */
export function placeOf(hunks: readonly Hunk[], said: SaidPlace): Place | null {
  const wanted = plainLine(said.quote)
  const length = said.endLine !== null && said.endLine > said.line ? said.endLine - said.line : 0
  type Spot = { hunk: Hunk; index: number; side: Place['side']; line: number }
  const spots: Spot[] = []
  for (const hunk of hunks) {
    for (const [index, l] of hunk.lines.entries()) {
      for (const side of ['new', 'old'] as const) {
        const line = numberOn(l, side)
        if (line !== null) spots.push({ hunk, index, side, line })
      }
    }
  }
  const textOf = (s: Spot): string => plainLine(s.hunk.lines[s.index]!.text)
  const distance = (s: Spot): number => Math.abs(s.line - said.line) + (s.side === 'old' ? 0.5 : 0)
  const nearest = (list: Spot[]): Spot | null => list.reduce<Spot | null>((best, s) => (best === null || distance(s) < distance(best) ? s : best), null)
  let start: Spot | null
  if (wanted.length > 0) {
    const same = spots.filter((s) => textOf(s) === wanted)
    // a bracket alone stands everywhere: such a line counts only where the number is about right
    start = nearest(wanted.length >= 4 ? same : same.filter((s) => distance(s) <= NEAR))
    // half a line, or a line with a few words around it
    start ??= wanted.length >= 8 ? nearest(spots.filter((s) => distance(s) <= NEAR && textOf(s).length >= 8 && (textOf(s).includes(wanted) || wanted.includes(textOf(s))))) : null
  } else start = null
  start ??= spots.find((s) => s.side === 'new' && s.line === said.line) ?? null
  if (!start) return null
  if (length === 0) return { side: start.side, line: start.line, startLine: null }
  let end = start.line
  for (const l of start.hunk.lines.slice(start.index + 1)) {
    const line = numberOn(l, start.side)
    if (line === null) continue
    if (line > start.line + length) break
    end = line
  }
  return end > start.line ? { side: start.side, line: end, startLine: start.line } : { side: start.side, line: start.line, startLine: null }
}

/** The lines that a place covers, in order. */
export function linesAt(hunks: readonly Hunk[], place: Place): DiffLine[] {
  const first = place.startLine ?? place.line
  return hunks.flatMap((h) => h.lines).filter((l) => {
    const line = numberOn(l, place.side)
    return line !== null && line >= first && line <= place.line
  })
}

/** Fewer lines than this in a row are the same by chance. */
const MOVED_MIN_LINES = 5
const MOVED_MIN_LETTERS = 60
/** Of a line that stands in many places only so many are tried. */
const MOVED_TRIES = 12

/**
 * Marks the lines that left one place and came to another as they were (`moved`): at least five filled lines in a row.
 * Spaces before a line may differ. Works over all files of the pull request.
 */
export function markMoved(files: ReadonlyArray<{ hunks: Hunk[] }>): void {
  /** Runs of one sign without a gap, empty lines left out. */
  const runs = (sign: '+' | '-'): DiffLine[][] => {
    const found: DiffLine[][] = []
    for (const { hunks } of files) {
      for (const h of hunks) {
        let run: DiffLine[] = []
        for (const l of h.lines) {
          if (l.sign === sign) run.push(l)
          else if (l.sign === ' ' && run.length > 0) {
            found.push(run)
            run = []
          }
        }
        if (run.length > 0) found.push(run)
      }
    }
    return found.map((run) => run.filter((l) => plainLine(l.text) !== '')).filter((run) => run.length >= MOVED_MIN_LINES)
  }
  const went = runs('-')
  if (went.length === 0) return
  const places = new Map<string, Array<{ run: number; at: number }>>()
  for (const [run, lines] of went.entries()) {
    for (const [at, l] of lines.entries()) {
      const key = plainLine(l.text)
      const list = places.get(key)
      if (!list) places.set(key, [{ run, at }])
      else if (list.length < MOVED_TRIES) list.push({ run, at })
    }
  }
  for (const came of runs('+')) {
    let i = 0
    while (i < came.length) {
      let best = 0
      let from: { run: number; at: number } | null = null
      for (const p of places.get(plainLine(came[i]!.text)) ?? []) {
        const lines = went[p.run]!
        let n = 0
        while (i + n < came.length && p.at + n < lines.length && !lines[p.at + n]!.moved && plainLine(came[i + n]!.text) === plainLine(lines[p.at + n]!.text)) n++
        if (n > best) {
          best = n
          from = p
        }
      }
      const letters = came.slice(i, i + best).reduce((sum, l) => sum + plainLine(l.text).length, 0)
      if (from && best >= MOVED_MIN_LINES && letters >= MOVED_MIN_LETTERS) {
        for (let n = 0; n < best; n++) {
          came[i + n]!.moved = true
          went[from.run]![from.at + n]!.moved = true
        }
        i += best
      } else i++
    }
  }
}
