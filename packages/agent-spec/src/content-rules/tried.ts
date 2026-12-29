/**
 * What came of a text that somebody tried with the rules (SAF-2, docs/agents/content-rules.md#try-the-rules): as the model reads it, and what was
 * found in it, word for word. It goes from a Runtime to Studio and from Studio to the page, and nobody keeps it.
 *
 * The words of kinds, subjects and marks are strings here, because a Runtime can be newer than Studio and know more of them.
 */
import { z } from 'zod'
import { TriedSentencesSchema } from './tried-sentences.ts'
import { CONTENT_PLACES, CONTENT_RULES } from './words.ts'

export const TRIED_LIMITS = {
  /** Characters of one text. */
  chars: 500_000,
  /** Finds that are named. The others are counted. */
  finds: 200,
  /** Characters of the words of one find. */
  words: 200,
} as const
const L = TRIED_LIMITS

const Word = z.string().max(60).regex(/^[a-z][a-z0-9_-]*$/)
const Name = z.string().max(300)
const Words = z.string().max(L.words + 1)
const Places = z.array(z.enum(CONTENT_PLACES)).min(1).max(CONTENT_PLACES.length)
const Count = z.int().min(1)

export const TriedFindSchema = z.discriminatedUnion('what', [
  /** `rule`: the name of a rule that somebody has written; then `kind` is `own`. `server`: a server of the company wants it hidden. */
  z.object({ what: z.literal('value'), kind: Word, rule: Name.nullable(), server: z.literal(true).optional(), words: Words, places: Places, then: z.enum(CONTENT_RULES), count: Count }),
  /** Something that looks like an order to the agent. `words`: null, when nobody can see them. */
  z.object({ what: z.literal('mark'), mark: Word, words: Words.nullable(), places: Places, then: z.enum(['note', 'approval']), count: Count }),
  z.object({ what: z.literal('harm'), harm: Word, level: Word, words: Words.nullable(), places: Places, then: z.enum(['note', 'ask', 'refuse']), count: Count }),
  /** A subject that a model found. */
  z.object({ what: z.literal('topic'), name: Name, places: Places, then: z.enum(['note', 'approval', 'refuse']) }),
  /** What a server of the company said. `isAway`: it did not answer, and this is what follows then. */
  z.object({ what: z.literal('server'), name: Name, says: z.enum(['note', 'ask', 'refuse', 'wait']), reason: z.string().max(2_000).nullable(), isAway: z.boolean(), places: Places }),
])
export type TriedFind = z.infer<typeof TriedFindSchema>

/** What nobody could look at here. `rule`: this program is too old to know it. `name`: the rule, the subject or the server. */
export const TRIED_GAPS = ['names', 'harm', 'pattern', 'topic', 'server', 'picture', 'rule'] as const
export const TriedGapSchema = z.object({ gap: z.enum(TRIED_GAPS), name: Name.optional(), why: Word.optional() })
export type TriedGap = z.infer<typeof TriedGapSchema>

/** A sign in the text: `person 1`, `account 2`. The second spelling of a person is `1.2`. */
const Sign = z.object({ kind: Word, number: z.string().max(20).regex(/^\d+(?:\.\d+)?$/) })
export const TriedTextSchema = z.object({
  /** What becomes of the text. `wait`: a server of the company is away, and nothing goes on without it. */
  verdict: z.enum(['pass', 'ask', 'refuse', 'wait']),
  /** The next action of the case that changes something waits for a person. */
  raises: z.boolean(),
  /** The text as the model reads it, or as the record keeps it when it goes out: words, and signs in the place of what is hidden. */
  reads: z.array(z.union([z.string(), Sign])),
  found: z.array(TriedFindSchema).max(L.finds),
  /** Finds that are not named any more. */
  more: z.int().min(0),
  gaps: z.array(TriedGapSchema).max(200),
  tookMs: z.number().min(0),
  /** Only when somebody has said what the agent has read. A Runtime of before does not say it. */
  sentences: TriedSentencesSchema.optional(),
})
export type TriedText = z.infer<typeof TriedTextSchema>
