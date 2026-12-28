/** What is different between two versions of a file (FIL-4), line by line as a person reads them (`DocumentReader.lines`). */
import { replacedParts } from '@nexgile/agent-spec/merge'

export type ComparedPart =
  /** Lines in both, beside a difference. */
  | { kind: 'same'; lines: string[] }
  /** So many more lines in both, which say nothing about a difference. */
  | { kind: 'left_out'; count: number }
  /** The lines that went, and those that stand in their place. One of the two can be empty. `leftOut`: so many more on both sides belong to it. */
  | { kind: 'changed'; before: string[]; after: string[]; leftOut: number }

export interface Compared {
  /** How many places are different. */
  changes: number
  /** From the first difference on, as many as there is room for. */
  parts: ComparedPart[]
  /** So many differences have no part, because there are too many. */
  more: number
  /** The two have so little in common that nobody finds a difference in it. */
  isOther: boolean
}

export interface CompareOptions {
  /** So many lines stand before and behind a difference. */
  around: number
  /** So many differences, and so many lines on each side of one. */
  most: { changes: number; lines: number }
}

export function compareLines(before: readonly string[], after: readonly string[], { around, most }: CompareOptions): Compared {
  const found = replacedParts(before, after)
  if (!found) return { changes: 0, parts: [], more: 0, isOther: true }
  const parts: ComparedPart[] = []
  const shown = found.slice(0, most.changes)
  /** Up to here, `before` is told. */
  let at = 0
  for (const { from, to, start, end } of shown) {
    addSame(parts, before.slice(at, from), { first: at === 0 ? 0 : around, last: around })
    const [went, came] = [before.slice(from, to), after.slice(start, end)]
    parts.push({ kind: 'changed', before: went.slice(0, most.lines), after: came.slice(0, most.lines), leftOut: Math.max(0, went.length - most.lines) + Math.max(0, came.length - most.lines) })
    at = to
  }
  if (found.length > 0 && shown.length === found.length) addSame(parts, before.slice(at), { first: around, last: 0 })
  return { changes: found.length, parts, more: found.length - shown.length, isOther: false }
}

/** `first`: so many lines belong to the difference before them, and `last` to the one that comes. */
function addSame(parts: ComparedPart[], lines: readonly string[], { first, last }: { first: number; last: number }): void {
  if (lines.length === 0) return
  const add = (some: readonly string[]) => some.length > 0 && parts.push({ kind: 'same', lines: [...some] })
  // one line less would need a line that says so
  if (lines.length <= first + last + 1) return void add(lines)
  add(lines.slice(0, first))
  parts.push({ kind: 'left_out', count: lines.length - first - last })
  add(last === 0 ? [] : lines.slice(-last))
}
