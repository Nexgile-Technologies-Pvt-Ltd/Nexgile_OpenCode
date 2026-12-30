/**
 * No line of a text stops the Runtime. One program serves every area in one thread, and what it reads comes from people whom nobody knows: emails, pages, files,
 * messages, and what a model writes, which may begin to repeat one sign and never stop. An expression such as `/x+$/` looks at a run of signs again from each of
 * its signs: a page with a line of 32,000 `[` held everybody up for six seconds, and one of twice the length would for four times as long.
 *
 * What to write instead: `(?<!x)x+$`, which begins only where the run begins, `trimEnd()`, or one look over the text that remembers what it found. Whether an
 * expression with two runs behind each other is slow already on a short text, is tried in `scripts/__tests__/slow-expressions.test.ts`.
 */
const RUNS = [
  '[', '![', '[a](', '[a](<', '[1]', '*', ' **a', '_', ' _a', '`', '``a', '```\n', '\\', '\\"', '"', "'", '<', '<a ', '<!--', '</', '&', '&amp;', '>', '> ', '|', '| a ', '|-', ' ', '\t', '\n', ' \n', '\r\n', '\u00a0', 'a@', '@', 'www.', 'http://',
  '#', ' #', '(', ')', '~', ' ~~a', '-', '- ', '=', '.', '1.', ',', ', ', ';', ':', '/', '{', '{{', '${', '}', '!', '?', '%', '+', '$', '0', '1 ', 'a', 'a ', 'A', 'Ab ', 'ä', 'and ', 'no ',
]
const AROUND = [['', 'x'], ['# a', '\u2028x']] as const
/** So long may a text of 32,000 signs take on any machine: nobody notices it. */
const SHORT_MS = 60

/** Which of these readers of one text takes more than twice as long for twice the text, and on what. Whatever else they say of such a text does not count. */
export function slowOn(readers: Readonly<Record<string, (text: string) => unknown>>): string[] {
  return Object.entries(readers).flatMap(([name, read]) => {
    const msOf = (text: string, times: number): number =>
      Math.min(...Array.from({ length: times }, () => {
        const from = performance.now()
        try {
          read(text)
        } catch {
          // it says that this text is wrong
        }
        return performance.now() - from
      }))
    for (const run of RUNS) {
      for (const [before, behind] of AROUND) {
        const text = (length: number): string => before + run.repeat(Math.ceil(length / run.length)).slice(0, length) + behind
        const told = (ms: number, length: number): string => `${name}: ${Math.round(ms)} ms for ${JSON.stringify(before)} and ${length} signs of ${JSON.stringify(run)}`
        // short ones first: a reader that tries every way to divide a text would never come back from a longer one
        for (const [length, most] of [[500, 10], [2_000, 40]] as const) if (msOf(text(length), 1) > most && msOf(text(length), 5) > most) return [told(msOf(text(length), 1), length)]
        const once = msOf(text(8_000), 1)
        if (once < SHORT_MS / 16) continue
        const long = msOf(text(32_000), 1)
        if (long < SHORT_MS) continue
        // four times the text: 4 times the time, 16 times where each sign looks at all others. The fastest of some: another program on the machine does not count
        const [one, four] = [msOf(text(8_000), 4), msOf(text(32_000), 3)]
        if (four > SHORT_MS && four > one * 9) return [told(four, 32_000)]
      }
    }
    return []
  })
}
