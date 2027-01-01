/** The lines of a difference that somebody marks, to write beside them or to ask about them (PRQ-5): with the pointer, with a finger, and with the keys. */
import { PULL_REQUEST_REVIEW_LIMITS as L } from '@nexgile/platform-client'
import { inOneColumn, sideBySide, type Hunk, type Row, type Side } from '../difference'

/** Of one line, as the platform takes it. */
const LONGEST = 20_000

/** Lines of one side that stand in one piece of the difference. `anchor`: where somebody began; `active`: where they are. */
export interface Marked {
  side: Side
  anchor: number
  active: number
}
export interface Lines {
  side: Side
  from: number
  to: number
}
export const linesOf = ({ side, anchor, active }: Marked): Lines => ({ side, from: Math.min(anchor, active), to: Math.max(anchor, active) })
export const markOne = (side: Side, line: number): Marked => ({ side, anchor: line, active: line })

/** The piece that shows this line; null: none does. */
const pieceOf = (hunks: readonly Hunk[], side: Side, line: number): Hunk | null => hunks.find((hunk) => hunk.lines.some((one) => one[side] === line)) ?? null

/** Marks from where somebody began up to this line. The other side, another piece and too many lines begin anew there. */
export function extended(hunks: readonly Hunk[], marked: Marked | null, side: Side, line: number): Marked {
  if (!marked || marked.side !== side || Math.abs(line - marked.anchor) >= L.lines) return markOne(side, line)
  const piece = pieceOf(hunks, side, line)
  return piece !== null && piece === pieceOf(hunks, side, marked.anchor) ? { ...marked, active: line } : markOne(side, line)
}

/** One row up or down, as the page draws them; with `isMore` the lines on the way are marked too. Null: there is none. */
export function moved(hunks: readonly Hunk[], isSideBySide: boolean, marked: Marked, by: 1 | -1, isMore: boolean): Marked | null {
  const { side, active } = marked
  if (isMore) {
    const next = extended(hunks, marked, side, active + by)
    return pieceOf(hunks, side, active + by) && next.anchor === marked.anchor ? next : null
  }
  const rows: Row[] = hunks.flatMap((hunk) => (isSideBySide ? sideBySide(hunk.lines) : inOneColumn(hunk.lines)))
  const at = rows.findIndex((row) => row[side]?.[side] === active)
  const row = at < 0 ? undefined : rows[at + by]
  if (!row) return null
  // a line that did not change is one of the file as it is now
  const kept = isSideBySide && row[side] ? side : row.new ? 'new' : 'old'
  return markOne(kept, row[kept]![kept]!)
}

/** Where the changes begin: the first line that came, or the first that went when none came. */
function changesOf(hunks: readonly Hunk[]): Array<{ at: number; end: number; marked: Marked }> {
  const lines = hunks.flatMap((hunk) => hunk.lines)
  const changes: Array<{ at: number; end: number; marked: Marked }> = []
  const heads = new Set(hunks.map((hunk) => hunk.lines[0]))
  for (let n = 0; n < lines.length; n++) {
    if (lines[n]!.kind === 'both') continue
    let end = n
    while (lines[end + 1] && lines[end + 1]!.kind !== 'both' && !heads.has(lines[end + 1])) end++
    const run = lines.slice(n, end + 1)
    const first = run.find((line) => line.kind === 'new') ?? run[0]!
    const side = first.kind === 'new' ? 'new' : 'old'
    changes.push({ at: n, end, marked: markOne(side, first[side]!) })
    n = end
  }
  return changes
}
/** The next change of a file, or the one before; from nowhere, its first or its last one. Null: there is none. */
export function changeBeside(hunks: readonly Hunk[], marked: Marked | null, by: 1 | -1): Marked | null {
  const changes = changesOf(hunks)
  if (!marked) return (by === 1 ? changes[0] : changes.at(-1))?.marked ?? null
  const at = hunks.flatMap((hunk) => hunk.lines).findIndex((line) => line[marked.side] === marked.active)
  return (by === 1 ? changes.find((one) => one.at > at) : changes.filter((one) => one.end < at).at(-1))?.marked ?? null
}

/** What stands in these lines, with the ones above and below them: how the platform finds them again when a newer commit came. Null: not all are shown. */
export function wordsAt(hunks: readonly Hunk[], { side, from, to }: Lines): { lines: string[]; before: string | null; after: string | null } | null {
  const texts = new Map(hunks.flatMap((hunk) => hunk.lines.flatMap((line) => (line[side] === null ? [] : [[line[side], line.text.replace(/\r$/, '')] as const]))))
  const all = Array.from({ length: to - from + 1 }, (_, n) => texts.get(from + n))
  if (all.length === 0 || all.some((line) => line === undefined)) return null
  // lines without an end are in no file that somebody reads: their beginnings are enough
  const longest = all.reduce((sum, line) => sum + line!.length, 0) > L.lineChars ? Math.floor(L.lineChars / all.length) : LONGEST
  const short = (line: string | undefined) => line?.slice(0, longest) ?? null
  return { lines: all.map((line) => short(line)!), before: texts.get(from - 1)?.slice(0, LONGEST) ?? null, after: texts.get(to + 1)?.slice(0, LONGEST) ?? null }
}
