/** The difference of one file as the page draws it: its lines with their numbers, side by side or in one column, and what changed inside a line. */
import { nameOfSign, partsOf } from '@nexgile/agent-spec/signs'

export type Side = 'old' | 'new'

export interface DiffLine {
  kind: Side | 'both'
  /** Its number before the change, and after it. */
  old: number | null
  new: number | null
  text: string
  /** The last line of the file, and no line break stands behind it. */
  isOpenEnd?: boolean
}
export interface Hunk {
  lines: DiffLine[]
  /** What stands above the lines in the file, as the Git host found it: the name of a function. */
  near: string
}

const HEAD = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

/** The hunks of a unified diff. How many lines one has stands in its head, so a removed line that begins with `--` is a line like any other. */
export function hunksOf(difference: string): Hunk[] {
  const hunks: Hunk[] = []
  let [atOld, atNew, leftOld, leftNew] = [0, 0, 0, 0]
  let lines: DiffLine[] | null = null
  for (const line of difference.split('\n')) {
    if (lines && line.startsWith('\\')) {
      const last = lines.at(-1)
      if (last) last.isOpenEnd = true
      continue
    }
    if (lines && (leftOld > 0 || leftNew > 0)) {
      const [sign, text] = [line[0] ?? ' ', line.slice(1)]
      if (sign === '-' && leftOld > 0) lines.push({ kind: 'old', old: atOld, new: null, text })
      else if (sign === '+' && leftNew > 0) lines.push({ kind: 'new', old: null, new: atNew, text })
      else if (sign === ' ' && leftOld > 0 && leftNew > 0) lines.push({ kind: 'both', old: atOld, new: atNew, text })
      else {
        // not what the head promised: nothing is guessed
        lines = null
        continue
      }
      if (sign !== '+') { atOld++; leftOld-- }
      if (sign !== '-') { atNew++; leftNew-- }
      continue
    }
    const head = HEAD.exec(line)
    if (!head) continue
    ;[atOld, leftOld, atNew, leftNew] = [Number(head[1]), Number(head[2] ?? 1), Number(head[3]), Number(head[4] ?? 1)]
    lines = []
    hunks.push({ lines, near: head[5]!.trim() })
  }
  return withoutReturns(hunks.filter((hunk) => hunk.lines.length > 0))
}

/** A file whose lines all end the way of Windows says so nowhere; where only some do, that is a change to see (`textOf`). */
function withoutReturns(hunks: Hunk[]): Hunk[] {
  const lines = hunks.flatMap((hunk) => hunk.lines)
  if (lines.length > 0 && lines.every((line) => line.text.endsWith('\r') || line.isOpenEnd)) for (const line of lines) line.text = line.text.replace(/\r$/, '')
  return hunks
}

/** A line of code as somebody has to see it: with every sign that has no picture written out, such as one that turns the order of the letters around. */
export const codeOf = (text: string): Array<{ text: string; isSign: boolean }> =>
  partsOf(text).map((part) => (part.isUnseen ? { text: part.text === '\r' ? '\\r' : nameOfSign(part.text), isSign: true } : { text: part.text, isSign: false }))

export interface Row {
  old: DiffLine | null
  new: DiffLine | null
}
/** Side by side: what went beside what came. */
export function sideBySide(lines: readonly DiffLine[]): Row[] {
  const rows: Row[] = []
  let [gone, came]: [DiffLine[], DiffLine[]] = [[], []]
  const flush = () => {
    for (let n = 0; n < Math.max(gone.length, came.length); n++) rows.push({ old: gone[n] ?? null, new: came[n] ?? null })
    ;[gone, came] = [[], []]
  }
  for (const line of lines) {
    if (line.kind === 'old') {
      if (came.length > 0) flush()
      gone.push(line)
    } else if (line.kind === 'new') came.push(line)
    else {
      flush()
      rows.push({ old: line, new: line })
    }
  }
  flush()
  return rows
}
/** One column: the lines as the difference has them. What stands in both files is one row. */
export const inOneColumn = (lines: readonly DiffLine[]): Row[] => lines.map((line) => ({ old: line.kind === 'new' ? null : line, new: line.kind === 'old' ? null : line }))

/** The line that took the place of another one, and the other way round: only where as many went as came, so that nobody sees a pair that is none. */
export function partnersOf(lines: readonly DiffLine[]): ReadonlyMap<DiffLine, DiffLine> {
  const partners = new Map<DiffLine, DiffLine>()
  for (let n = 0; n < lines.length; ) {
    let [olds, news] = [0, 0]
    while (lines[n + olds]?.kind === 'old') olds++
    while (lines[n + olds + news]?.kind === 'new') news++
    if (olds === news) {
      for (let i = 0; i < olds; i++) {
        partners.set(lines[n + i]!, lines[n + olds + i]!)
        partners.set(lines[n + olds + i]!, lines[n + i]!)
      }
    }
    n += Math.max(1, olds + news)
  }
  return partners
}

const isLow = (text: string, at: number) => { const code = text.charCodeAt(at); return code >= 0xdc00 && code <= 0xdfff }
/** Where a line differs from its partner; null: they have too little in common for that to help. */
export function changedPart(text: string, other: string): { from: number; to: number } | null {
  const shorter = Math.min(text.length, other.length)
  let before = 0
  while (before < shorter && text[before] === other[before]) before++
  if (isLow(text, before) || isLow(other, before)) before--
  let after = 0
  while (after < shorter - before && text[text.length - 1 - after] === other[other.length - 1 - after]) after++
  if (after > 0 && isLow(text, text.length - after)) after--
  const [same, all] = [text.slice(0, before).trim().length + text.slice(text.length - after).trim().length, Math.max(text.trim().length, other.trim().length)]
  if (text.length - after <= before && other.length - after <= before) return null
  return same * 3 >= all ? { from: before, to: text.length - after } : null
}

/** How many rows are drawn at once: a file of ten thousand lines stays quick, because only the pieces near the eye are there. */
export const PIECE = 100
export function piecesOf(rows: readonly Row[]): Row[][] {
  const pieces: Row[][] = []
  for (let n = 0; n < rows.length; n += PIECE) pieces.push(rows.slice(n, n + PIECE))
  return pieces
}

/** Whether a row has one of these lines. */
export const isIn = (row: Row, spot: { side: Side; from: number; to: number }): boolean => {
  const number = row[spot.side]?.[spot.side]
  return number !== null && number !== undefined && number >= spot.from && number <= spot.to
}
