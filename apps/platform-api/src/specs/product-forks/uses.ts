/**
 * Where a name whose value is different between a product and its fork is used (docs/specs/product-forks.md). Pure.
 *
 * The agent reads the lines that differ and a few around them. `MAX_WAITING = 40` alone does not say what 40 counts: days,
 * pages, money. The lines of the same file that use the name say it, and they are often far below.
 */
import type { ForkUse } from '@nexgile/spec-model/fork-differences'
import type { DifferenceHunk } from '../feature-rechecks/differences.ts'

/** Lines shown for one name, and for one file. */
export const USES = { ofName: 3, ofFile: 20 } as const

/** A name that a line gives a value: `MAX_DAYS = 14`, `const maxDays: number = 14`, `limit := 5`. `==`, `=>` and `<=` give none. */
const GIVES = /(?:^|[\s(])([A-Za-z_$][\w$]{2,})\s*(?::\s*[^=:]{1,60}?)?\s*:?=(?![=>~])/
/** The same in COBOL and PL/I: `05 WS-MAX-WAITING PIC 9(3) VALUE 40.`, `DCL MAX_WAITING FIXED BIN INIT(40);`. */
const GIVES_OLD = /(?:^|\s)([A-Z][\w$#@-]{2,})\s.*\b(?:VALUE|INIT)\b/i

const named = (line: string): string | null => (GIVES.exec(line) ?? GIVES_OLD.exec(line))?.[1] ?? null

/** The lines, the same on both sides and not shown by a hunk, that use a name whose value a changed line gives. */
export function usesOfChanged(base: readonly string[], fork: readonly string[], hunks: ReadonlyArray<Pick<DifferenceHunk, 'lines' | 'numbers'>>): ForkUse[] {
  const names = new Set(hunks.flatMap((h) => h.lines.flatMap((l) => (l.startsWith(' ') ? [] : (named(l.slice(1)) ?? [])))))
  if (names.size === 0) return []
  const shown = [0, 1].map((side) => new Set(hunks.flatMap((h) => h.numbers.flatMap((n) => n[side] ?? []))))
  const uses = new Map<number, ForkUse>()
  for (const name of names) {
    const word = new RegExp(`(?<![\\w$-])${name.replace(/[$]/g, '\\$&')}(?![\\w$-])`)
    const linesOf = (lines: readonly string[], side: 0 | 1) => lines.flatMap((line, i) => (shown[side]!.has(i + 1) || !word.test(line) ? [] : [{ number: i + 1, line }]))
    const ofBase = linesOf(base, 0)
    let count = 0
    for (const { number, line } of linesOf(fork, 1)) {
      if (count === USES.ofName || uses.size === USES.ofFile) break
      const at = ofBase.findIndex((b) => b.line.trim() === line.trim())
      if (at < 0) continue
      const [there] = ofBase.splice(at, 1)
      count++
      uses.set(number, { line, numbers: [there!.number, number] })
    }
  }
  return [...uses.values()].sort((a, b) => a.numbers[1] - b.numbers[1])
}
