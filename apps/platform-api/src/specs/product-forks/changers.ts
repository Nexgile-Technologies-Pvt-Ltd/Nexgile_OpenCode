/**
 * RPO-15 step 2: which side changed each line that differs, in a file that both sides changed since they parted. Pure.
 *
 * That both files are other files than the one of before says little: a fork that only formats its files anew has changed
 * every one of them, and then each step that the product went on would be called "both changed it". So the file of the last
 * commit that both have is compared with each side as the sides are with each other (`feature-rechecks/differences.ts`), and
 * a line is judged by whether it was there before:
 *
 * - a line that only the base has now came to the base, or was there before and the fork took it away or changed it;
 * - a line that only the fork has now came to the fork, or was there before and the base took it away or changed it.
 */
import type { ForkCause } from '@nexgile/platform-client'
import { comparedLines, differencesWith, type DifferenceHunk, type FilePair } from '../feature-rechecks/differences.ts'

/** Who changed each line of a hunk; null for a line that both sides have, or that one only writes differently. */
export type Changers = ReadonlyArray<'base' | 'fork' | null>

/** Both when each changed a line; null when nobody did. */
export function causeOfLines(changers: Iterable<'base' | 'fork' | null>): ForkCause | null {
  const sides = new Set([...changers].filter((c) => c !== null))
  return sides.size === 2 ? 'both' : ([...sides][0] ?? null)
}

/** A file of before, by the path that it had. */
export interface FileBefore {
  path: string
  lines: readonly string[]
}

/** What a line says, wherever a formatter puts the bracket at its end. */
const saidIn = (lines: readonly string[], path: string): string[] => comparedLines(lines, path).map((s) => s.replace(/(?<![(){}[\]])[(){}[\]]+$/, ''))

interface Since {
  /** The numbers of the lines that a side got. */
  came: ReadonlySet<number>
  /** What the lines say that it does not have any more. */
  gone: ReadonlySet<string>
}

/** What a side did with a file since then. `differing`: the numbers of the lines that the other side does not have. */
function sinceThen(was: FileBefore, path: string, lines: readonly string[], differing: readonly number[]): Since {
  const hunks = differencesWith([{ previousPath: was.path, path, before: was.lines, after: lines }]).changed.flatMap((c) => c.difference.hunks)
  const numbered = (sign: '-' | '+', side: 0 | 1) => hunks.flatMap((h) => h.lines.flatMap((l, i) => (l[0] === sign ? [h.numbers[i]![side]!] : [])))
  const came = new Set(numbered('+', 1))
  // Of a block that was put in beside one like it, a comparison may take the last line of the one for that of the other. The
  // two comparisons need not do the same: such a line is known by one that reads the same, which came and which both have.
  const signs = comparedLines(lines, path)
  const isDiffering = new Set(differing)
  const spare = Map.groupBy([...came].filter((n) => !isDiffering.has(n)), (n) => signs[n - 1]!)
  for (const n of differing) if (!came.has(n) && spare.get(signs[n - 1]!)?.pop() !== undefined) came.add(n)
  const before = saidIn(was.lines, was.path)
  return { came, gone: new Set(numbered('-', 0).map((n) => before[n - 1]!)) }
}

/**
 * Who changed the lines of each hunk between a base and a fork that both have the file. A line that one side only writes
 * differently may stand among lines that somebody changed: nobody changed it, unless there is nothing else in its hunk.
 */
export function changersOf(pair: FilePair, was: FileBefore, hunks: readonly DifferenceHunk[]): Changers[] {
  const differing = (sign: '-' | '+', side: 0 | 1) => hunks.flatMap((h) => h.lines.flatMap((l, i) => (l[0] === sign ? [h.numbers[i]![side]!] : [])))
  const [base, fork] = [
    { ...sinceThen(was, pair.previousPath!, pair.before!, differing('-', 0)), says: saidIn(pair.before!, pair.previousPath!) },
    { ...sinceThen(was, pair.path!, pair.after!, differing('+', 1)), says: saidIn(pair.after!, pair.path!) },
  ]
  return hunks.map((h) => {
    const changers = (isSure: boolean): Changers =>
      h.lines.map((line, i) => {
        if (line[0] === ' ') return null
        const [name, own, other, otherName] = line[0] === '-' ? (['base', base, fork, 'fork'] as const) : (['fork', fork, base, 'base'] as const)
        const at = h.numbers[i]![line[0] === '-' ? 0 : 1]!
        if (own.came.has(at)) return name
        return !isSure || other.gone.has(own.says[at - 1]!) ? otherName : null
      })
    const sure = changers(true)
    return sure.some((c) => c !== null) ? sure : changers(false)
  })
}
