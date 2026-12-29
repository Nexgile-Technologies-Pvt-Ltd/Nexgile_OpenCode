/**
 * Whether every sentence of a text that somebody tries rests on what an agent has read (SAF-5, docs/agents/sources-of-answers.md#try-it): a part of
 * `TriedText`. The whole text comes back in pieces, so that a page shows it as it was written, with a sign behind each sentence.
 */
import { z } from 'zod'
import { type HeldAnswer, percentOf, type ReadSource } from '../claims/index.ts'
import { BELOW } from '../schema/answer-sources.ts'
import { type SourcesRule, sourcesRuleOf } from './sources.ts'

export const TRIED_SENTENCES_LIMITS = {
  /** Characters of what the agent has read. */
  readChars: 200_000,
  /** Sentences that are named, with the words between them. The words of the others are one piece at the end. */
  sentences: 1_000,
  /** Characters of one passage. */
  quote: 1_000,
} as const
const L = TRIED_SENTENCES_LIMITS
const Count = z.int().min(0)
const Name = z.string().max(500)

export const TriedSentencesSchema = z.object({
  claims: Count,
  held: Count,
  /** Those of `claims` that nobody has compared. */
  unknown: Count,
  percent: z.int().min(0).max(100),
  /** What holds with these rules: so many sentences need a source, "0.8", and this follows with fewer. */
  least: z.string().max(10),
  below: z.enum(BELOW),
  /** Why nobody has compared the others. `not_here`: only a Runtime has a model for it. */
  without: z.string().max(60).nullable(),
  /** The text in its order. `nothing`: it claims nothing, or stands between two sentences. */
  pieces: z.array(z.object({ text: z.string(), is: z.enum(['held', 'none', 'nothing', 'unknown']), missing: z.array(z.string().max(500)).max(100), says: z.string().max(2_000), by: z.array(Count).max(50) })).max(2 * L.sentences + 1),
  /** Those that `by` names, by their place in this list. `title`: empty when nobody has given it a name. */
  passages: z.array(z.object({ title: Name, place: Name, quote: z.string().max(L.quote) })),
})
export type TriedSentences = z.infer<typeof TriedSentencesSchema>

const cut = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`)

/** `reveal`: puts the values that were hidden from the model back, for the person who has written them. */
export async function triedSentences(text: string, { claims, share, problem, passages }: HeldAnswer, sources: readonly ReadSource[], rule: SourcesRule | null, reveal: (tried: TriedSentences) => Promise<TriedSentences> = async (tried) => tried): Promise<TriedSentences> {
  const { least, below } = rule ?? sourcesRuleOf({})
  const places = new Map<number, number>()
  const named: TriedSentences['passages'] = []
  const placeOf = (number: number): number => {
    const { source, place, text: quote } = passages.get(number)!
    if (!places.has(number)) places.set(number, named.push({ title: sources[source]!.title, place, quote }) - 1)
    return places.get(number)!
  }
  const pieces: TriedSentences['pieces'] = []
  const quiet = (words: string): void => {
    if (words === '') return
    const last = pieces.at(-1)
    if (last?.is === 'nothing') last.text += words
    else pieces.push({ text: words, is: 'nothing', missing: [], says: '', by: [] })
  }
  let at = 0
  for (const { start, end, is, missing, says, by } of claims.slice(0, L.sentences)) {
    quiet(text.slice(at, start))
    at = end
    if (is === 'nothing') quiet(text.slice(start, end))
    else pieces.push({ text: text.slice(start, end), is, missing: missing.slice(0, 100), says, by: by.slice(0, 50).map(placeOf) })
  }
  quiet(text.slice(at))
  const shown = await reveal({ ...share, unknown: claims.filter(({ is }) => is === 'unknown').length, percent: percentOf(share, least), least, below, without: problem, pieces, passages: named })
  return {
    ...shown,
    pieces: shown.pieces.map((one) => ({ ...one, missing: one.missing.map((part) => cut(part, 500)), says: cut(one.says, 2_000) })),
    passages: shown.passages.map(({ title, place, quote }) => ({ title: cut(title, 500), place: cut(place, 500), quote: cut(quote, L.quote) })),
  }
}
