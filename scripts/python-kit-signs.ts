/**
 * Writes `sdks/python/src/nexgile_adk/_signs.py`: which signs belong to which set of packages/agent-spec/src/signs/sets.ts.
 *
 *   bun scripts/python-kit-signs.ts
 *
 * Both kits write the same bytes for the same text only when both know the same sets, and Python 3.11 to 3.13 know three older versions of
 * Unicode. Run it again after a change of the sets, or when Bun comes with a newer Unicode: `python-kit.test.ts` says when.
 */
import { join } from 'node:path'
import * as sets from '../packages/agent-spec/src/signs/sets.ts'

export const SIGNS_FILE = join(import.meta.dir, '../sdks/python/src/nexgile_adk/_signs.py')
const LAST = 0x10ffff

/** `7f-9f`, `ad`: from the first to the last one, in hexadecimal numbers. */
function rangesOf(set: string): string[] {
  const isIn = new RegExp(`^${set}$`, 'u')
  const ranges: string[] = []
  let from = -1
  for (let code = 0; code <= LAST + 1; code++) {
    const is = code <= LAST && isIn.test(String.fromCodePoint(code))
    if (is && from === -1) from = code
    if (is || from === -1) continue
    ranges.push(from === code - 1 ? from.toString(16) : `${from.toString(16)}-${(code - 1).toString(16)}`)
    from = -1
  }
  return ranges
}

function inLines(words: string[]): string {
  const lines = ['']
  for (const word of words) {
    if (lines.at(-1)!.length + word.length >= 130) lines.push('')
    lines.push(`${lines.pop()!} ${word}`.trimStart())
  }
  return lines.join('\n')
}

export function signsFile(): string {
  const tables = Object.entries(sets).map(([name, set]) => `${name} = _signs("""\n${inLines(rangesOf(set))}\n""")\n`)
  return `"""The sets of signs of packages/agent-spec/src/signs/sets.ts, in Unicode ${process.versions.unicode}.

Written by \`\`bun scripts/python-kit-signs.ts\`\`: do not change it by hand.
"""

from __future__ import annotations

from bisect import bisect_right


class Signs:
    """A set of signs, as the first and the last one of each range."""

    def __init__(self, ranges: list[tuple[int, int]]) -> None:
        self._first = [first for first, _ in ranges]
        self._last = [last for _, last in ranges]

    def __contains__(self, sign: str) -> bool:
        at = bisect_right(self._first, ord(sign)) - 1
        return at >= 0 and ord(sign) <= self._last[at]


def _signs(text: str) -> Signs:
    ranges = [word.split("-") for word in text.split()]
    return Signs([(int(ends[0], 16), int(ends[-1], 16)) for ends in ranges])


${tables.join('')}`
}

if (import.meta.main) {
  await Bun.write(SIGNS_FILE, signsFile())
  console.log(SIGNS_FILE)
}
