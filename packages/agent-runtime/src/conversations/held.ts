/** Which sentences of an answer have a source (SAF-5), as the person reads it who talks with the agent. */
import type { HeldInAnswer } from '../agent-step/index.ts'
import type { HeldPassage, HeldSentence, HeldSource } from '../contracts/index.ts'

/** The places of the sentences are those in the text that this person reads. */
export interface HeldPart extends Omit<HeldInAnswer, 'passages'> {
  /**
   * `quote`: only what the person said themselves. What a document or a system says opens at its source, which asks again whether this person may
   * read it, and `mark` finds the passage there. Null in all other cases.
   */
  passages: Array<Omit<HeldPassage, 'quote'> & { quote: string | null }>
}

/** What the instructions of an agent say is for whoever builds it. */
const isInside = ({ kind }: HeldSource): boolean => kind === 'package'
const isOwn = ({ kind }: HeldSource): boolean => kind === 'person'

/** `read`: a text with the values that this person may see. `placeOf`: where a place in the kept text stands in the one that they read. */
export async function heldPart({ sentences, passages, sources, asked, ...share }: HeldInAnswer, read: (text: string) => Promise<string>, placeOf: (at: number) => Promise<number>): Promise<HeldPart> {
  const shown: HeldSentence[] = []
  for (const { start, end, missing, says, ...one } of sentences) shown.push({ ...one, start: await placeOf(start), end: await placeOf(end), missing: await Promise.all(missing.map(read)), ...(says !== undefined && { says: await read(says) }) })
  return {
    ...share,
    ...(asked && { asked: await Promise.all(asked.map(async (one) => ({ ...one, quote: await read(one.quote), says: await read(one.says) }))) }),
    sentences: shown,
    passages: await Promise.all(passages.map(async ({ source, place, quote, mark }) => ({ source, mark, place: isInside(sources[source]!) ? '' : await read(place), quote: isOwn(sources[source]!) ? await read(quote) : null }))),
    sources: await Promise.all(sources.map(async (one) => ({ ...one, title: isInside(one) ? '' : await read(one.title) }))),
  }
}
