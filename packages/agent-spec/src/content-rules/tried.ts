/**
 * What came of a text that somebody tried with the rules (SAF-2, docs/agents/content-rules.md#try-the-rules): as the model reads it, and what was
 * found in it, word for word. It goes from a Runtime to Studio and from Studio to the page, and nobody keeps it.
 *
 * The words of kinds, subjects and marks are strings here, because a Runtime can be newer than Studio and know more of them.
 */
import { z } from 'zod'
import { COMPARED_MOST, ComparisonSchema } from './compared.ts'
import { FIT_BY, FIT_RULES, TOPIC_FITS } from './fit.ts'
import { RuleMeasuresSchema } from './judged/measured.ts'
import { FollowSchema, SeveritySchema } from './severity-schema.ts'
import { TriedSentencesSchema } from './tried-sentences.ts'
import { CONTENT_PLACES, CONTENT_RULES } from './words.ts'

export const TRIED_LIMITS = {
  /** Characters of one text. */
  chars: 500_000,
  /** Finds that are named. The others are counted. */
  finds: 200,
  /** Characters of the words of one find. */
  words: 200,
  /** What was said before a text: so many messages, and characters of one of them. */
  before: 20,
  beforeChars: 4_000,
} as const
const L = TRIED_LIMITS

const Word = z.string().max(60).regex(/^[a-z][a-z0-9_-]*$/)
const Name = z.string().max(300)
const Words = z.string().max(L.words + 1)
const Places = z.array(z.enum(CONTENT_PLACES)).min(1).max(CONTENT_PLACES.length)
const Count = z.int().min(1)
/** What the rules of the area say of a find of this kind, where they say how bad it is (GRD-4). */
const howBad = { severity: SeveritySchema.optional(), follows: FollowSchema.optional() }

export const TriedFindSchema = z.discriminatedUnion('what', [
  /** `rule`: the name of a rule that somebody has written; then `kind` is `own`. `server`: a server of the company wants it hidden. */
  z.object({ what: z.literal('value'), kind: Word, rule: Name.nullable(), server: z.literal(true).optional(), words: Words, places: Places, then: z.enum(CONTENT_RULES), count: Count, ...howBad }),
  /** Something that looks like an order to the agent. `words`: null, when nobody can see them. */
  z.object({ what: z.literal('mark'), mark: Word, words: Words.nullable(), places: Places, then: z.enum(['note', 'approval']), count: Count, ...howBad }),
  z.object({ what: z.literal('harm'), harm: Word, level: Word, words: Words.nullable(), places: Places, then: z.enum(['note', 'ask', 'refuse']), count: Count }),
  /** A subject that a model found. */
  z.object({ what: z.literal('topic'), name: Name, places: Places, then: z.enum(['note', 'approval', 'refuse']), ...howBad }),
  /** What a server of the company said. `isAway`: it did not answer, and this is what follows then. */
  z.object({ what: z.literal('server'), name: Name, says: z.enum(['note', 'ask', 'refuse', 'wait']), reason: z.string().max(2_000).nullable(), isAway: z.boolean(), places: Places }),
])
export type TriedFind = z.infer<typeof TriedFindSchema>

/** What nobody could look at here. `rule`: this program is too old to know it. `judged`: the rules in words, which only the model of an area can judge. `name`: the rule, the subject or the server. */
export const TRIED_GAPS = ['names', 'harm', 'pattern', 'topic', 'server', 'picture', 'rule', 'judged'] as const
export const TriedGapSchema = z.object({ gap: z.enum(TRIED_GAPS), name: Name.optional(), why: Word.optional() })
export type TriedGap = z.infer<typeof TriedGapSchema>

/** What was said before the text, the oldest first: a talk is judged as a whole (GRD-5). */
export const TriedBeforeSchema = z.array(z.object({ by: z.enum(['person', 'agent']), text: z.string().max(L.beforeChars) })).max(L.before)
export type TriedBefore = z.infer<typeof TriedBeforeSchema>

/** What an agent does with the text: it works on all of it, on the part about its topics, or on nothing. `wait`: nobody could say what it is about, and the rules want to know that first. */
export const TRIED_AGENT = ['all', 'part', 'none', 'wait'] as const
export type TriedAgent = (typeof TRIED_AGENT)[number]
const Share = z.number().min(0).max(1)
/** Whether an agent works on the text at all (GRD-5, docs/agents/only-these-topics.md). Only for a text that comes in, and only with such a rule. */
export const TriedFitSchema = z.object({
  agent: z.enum(TRIED_AGENT),
  /** Null: no rule asks for it. `sure`: from `least` on nobody means anything by the text. `why`: what it is, also when it is fine. */
  sense: z.object({ sure: Share, why: Word, least: z.string().max(10), then: z.enum(FIT_RULES) }).nullable(),
  /** Null: no rule asks for it, or the text has no sense and nobody looked. */
  topics: z.object({
    is: z.enum(TOPIC_FITS),
    by: z.enum(FIT_BY).nullable(),
    sure: Share.nullable(),
    /** With `is: talk`: the text answers a question of the agent, or it is about the talk itself. */
    talk: z.enum(['answer', 'words']).nullable(),
    /** One for each thing that the person wants. `called`: what a model calls it. `not_sure`: of a topic, and not surely enough. */
    parts: z.array(z.object({ topics: z.array(Name).max(40), called: z.string().max(60), sure: Share, is: z.enum(['allowed', 'not_sure', 'foreign']) })).max(20),
    then: z.enum(FIT_RULES).nullable(),
    /** Why nobody has said it. */
    without: Word.nullable(),
  }).nullable(),
  /** What the person reads. Null: only that the text was not taken, or the answer of the agent. */
  says: z.string().max(4_000).nullable(),
})
export type TriedFit = z.infer<typeof TriedFitSchema>

/** What a model has judged by the rules in words (GRD-4, docs/agents/checks-by-a-model.md). */
export const TriedJudgedSchema = z.object({
  /** The worst first. `question`: of a ready one. Null: somebody has written the rule. `words`: those that weigh in the sentence, as they stand in it. `why`: in the words of the model. */
  rules: z.array(z.object({
    name: Name, question: Name.nullable(), sets: z.array(Word).max(50), severity: SeveritySchema, then: FollowSchema, sentence: z.string().max(2_000), words: z.string().max(2_000).nullable(), why: z.string().max(2_000).nullable(), places: Places,
  })).max(L.finds),
  /** For how many rules it was asked. */
  asked: z.int().min(0),
  /** Why it did not judge all of the text, and what follows from that. Null: it did. */
  without: z.object({ why: Word, then: z.enum(['go_on', 'ask', 'wait', 'refuse']) }).nullable(),
  calls: z.int().min(0),
  costUsd: z.string().max(40).regex(/^\d+(?:\.\d+)?$/),
  tookMs: z.number().min(0),
})
export type TriedJudged = z.infer<typeof TriedJudgedSchema>

/** A sign in the text: `person 1`, `account 2`. The second spelling of a person is `1.2`. */
/** `shown`: what a model may know of a hidden date: another day, or only its year (GRD-7). */
const Sign = z.object({ kind: Word, number: z.string().max(20).regex(/^\d+(?:\.\d+)?$/), shown: z.string().max(60).optional() })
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
  /** Only for a text that comes in, and with a rule about topics or sense. A Runtime of before does not say it. */
  fit: TriedFitSchema.optional(),
  /** Only where a rule in words holds for the text. A Runtime of before does not say it. */
  judged: TriedJudgedSchema.optional(),
  /** Only when somebody asked how often the model is right, and then nothing else here says anything. A Runtime of before does not say it. */
  measured: RuleMeasuresSchema.optional(),
  /** Only when somebody asked what the services of clouds find beside our own check (GRD-7), one for each service, and then nothing else here says anything. A Runtime of before does not say it. */
  compared: z.array(ComparisonSchema).max(COMPARED_MOST).optional(),
})
export type TriedText = z.infer<typeof TriedTextSchema>
