/** Which sentences of an answer have no source, in words: for chat programs, files and other programs, where no color can say it (SAF-5). */
import type { HeldSentence } from '../contracts/index.ts'

type Held = { sentences: ReadonlyArray<Pick<HeldSentence, 'start' | 'end' | 'is'>> } | null | undefined

/** Where a mark stands behind each sentence without a source: before the last bar of a row in a table, and before the break of a line. */
export const unsourcedIn = (text: string, held: Held): number[] =>
  (held?.sentences ?? []).filter(({ is }) => is === 'none' || is === 'unknown').map(({ start, end }) => start + (/^([\s\S]*?\S)?(?=\s*$|[ \t]*\|\s*$)/u.exec(text.slice(start, end))?.[0].length ?? end - start))

/** The text with `words` behind each sentence that has no source, for whoever reads it where no color can say it. */
export function withWords(text: string, places: readonly number[], words: string): string {
  let [marked, at] = ['', 0]
  for (const place of places) {
    marked += `${text.slice(at, place)} ${words}`
    at = place
  }
  return marked + text.slice(at)
}
