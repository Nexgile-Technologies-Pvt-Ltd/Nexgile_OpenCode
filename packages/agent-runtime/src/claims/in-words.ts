/**
 * Which sentences of an answer have no source, in words: for chat programs, files and other programs, where no color can say it (SAF-5). One that says that
 * something was done, and nothing shows it, has words of its own (docs/agents/sources-of-answers.md#what-was-done).
 */
import type { DeedKind, HeldAsk, HeldSentence } from '../contracts/index.ts'

type Held = { sentences: ReadonlyArray<Pick<HeldSentence, 'start' | 'end' | 'is' | 'deed'>> } | null | undefined

/** A place in a text behind which words are missing. `kind`: no source says the sentence, nothing shows that it was done, or nothing shows that somebody will do it. */
export interface Unsourced {
  at: number
  kind: 'said' | DeedKind
}
/** What stands behind a sentence of each kind. */
export type UnsourcedWords = Record<Unsourced['kind'], string>

/** Where a mark stands behind each sentence without a source: before the last bar of a row in a table, and before the break of a line. */
export const unsourcedIn = (text: string, held: Held): Unsourced[] =>
  (held?.sentences ?? [])
    .filter(({ is }) => is === 'none' || is === 'unknown')
    .map(({ start, end, deed }): Unsourced => ({ at: start + (/^([\s\S]*?\S)?(?=\s*$|[ \t]*\|\s*$)/u.exec(text.slice(start, end))?.[0].length ?? end - start), kind: deed ?? 'said' }))

/** What was asked and is not in the answer (docs/agents/sources-of-answers.md#what-was-asked): it has no place in the text, so it stands below it. */
export const leftOutIn = (held: { asked?: ReadonlyArray<Pick<HeldAsk, 'says' | 'is'> & { quote: string | null }> | undefined } | null | undefined): string[] =>
  (held?.asked ?? []).flatMap(({ is, says, quote }) => (is === 'left_out' ? [(says || quote || '').replace(/\s+/gu, ' ').trim()] : [])).filter((one) => one !== '')

/** The text with `words` behind each sentence that has no source, for whoever reads it where no color can say it. */
export function withWords(text: string, places: readonly Unsourced[], words: UnsourcedWords): string {
  let [marked, from] = ['', 0]
  for (const { at, kind } of places) {
    marked += `${text.slice(from, at)} ${words[kind]}`
    from = at
  }
  return marked + text.slice(from)
}
