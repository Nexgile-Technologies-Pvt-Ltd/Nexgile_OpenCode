/**
 * Finds a case that no row of a table covers. A row is a box: for each axis (an input) it allows some of its parts. The search gives the
 * axis that most rows ask about one part after the other, keeps the rows that still fit, and is done with a part as soon as one of them
 * asks nothing more.
 *
 * Whether boxes cover a space completely is a hard question in general: some tables would need more steps than any computer has. So the
 * search has a budget, and says when it ended before the answer. A table that a person can read needs a small part of it.
 */
import { and, type Bits, countBits, isEmpty, isWithin, keyOf, without } from './bits.ts'

/** One input for the search. */
export interface CoverAxis {
  /** For each part the rows that allow it. */
  readonly parts: readonly Bits[]
}

/** The place that no row covers: for each axis that matters one part. An axis that is not in it can be anything. */
export type Hole = Map<number, number>

export class Budget {
  left: number
  constructor(work: number) {
    this.left = work
  }
}

/** More covered sets than this are not compared with a new one. */
const MOST_COMPARED = 24

/**
 * `within` names the parts of each axis that are asked about, and `null` stands for all of them. `rows` are the rows that may cover them.
 * The answer is a hole, `covered`, or `unknown` when the budget is used up.
 */
export function findHole(axes: readonly CoverAxis[], within: ReadonlyArray<readonly number[] | null>, rows: Bits, budget: Budget): Hole | 'covered' | 'unknown' {
  const parts = axes.map((axis, index) => within[index] ?? axis.parts.map((_, part) => part))
  if (parts.some((all) => all.length === 0)) return 'covered'
  const size = rows.length
  /** For each axis the rows that allow all its parts: they ask nothing about it. */
  const full = axes.map((axis, index) => {
    budget.left -= parts[index]!.length * size
    return parts[index]!.reduce((all, part) => and(all, axis.parts[part]!), rows)
  })
  const covered = new Set<string>()

  const look = (axesLeft: readonly number[], fitting: Bits): Hole | 'covered' | 'unknown' => {
    if (isEmpty(fitting)) return new Map()
    if (budget.left < 0) return 'unknown'
    budget.left -= axesLeft.length * size + 20
    let asksNothing: Bits = fitting
    let next = -1
    let most = 0
    const asked: number[] = []
    for (const axis of axesLeft) {
      asksNothing = and(asksNothing, full[axis]!)
      const rowsThatAsk = without(fitting, full[axis]!)
      if (isEmpty(rowsThatAsk)) continue
      asked.push(axis)
      // many rows that ask are worth more, many parts to go through are worth less: measured with tables of random ranges
      const worth = countBits(rowsThatAsk) / Math.sqrt(parts[axis]!.length)
      if (worth > most) [next, most] = [axis, worth]
    }
    if (!isEmpty(asksNothing)) return 'covered'
    const key = `${asked.join()}:${keyOf(fitting)}`
    if (covered.has(key)) return 'covered'

    const kinds = new Map<string, { part: number; rows: Bits; count: number }>()
    budget.left -= parts[next]!.length * size * 2
    for (const part of parts[next]!) {
      const left = and(fitting, axes[next]!.parts[part]!)
      const kind = keyOf(left)
      if (!kinds.has(kind)) kinds.set(kind, { part, rows: left, count: countBits(left) })
    }
    const others = asked.filter((axis) => axis !== next)
    const done: Bits[] = []
    // the part with the fewest rows first: a hole is most likely there, and what covers few rows covers more of them too
    for (const { part, rows: left } of [...kinds.values()].sort((a, b) => a.count - b.count)) {
      if (done.some((smaller) => isWithin(smaller, left))) continue
      const found = look(others, left)
      if (found === 'unknown') return found
      if (found !== 'covered') return found.set(next, part)
      if (done.length < MOST_COMPARED) done.push(left)
    }
    covered.add(key)
    return 'covered'
  }
  return look(axes.map((_, index) => index), rows)
}
