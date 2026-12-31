/**
 * What an agent is there for (GRD-5, docs/agents/only-these-topics.md): the topics that it speaks about, with a friendly sentence for everything else,
 * and what becomes of a text by which nobody means anything. The words and the forms of both rules, how two levels are put together, and which of two
 * lets more through. What they do is in the Runtime.
 */
import { z } from 'zod'

/** What follows, from what lets the most through to what lets the least. With `say` and `ask_again` the person reads a friendly sentence, and the agent hears nothing. */
export const FIT_RULES = ['note', 'say', 'ask_again', 'refuse'] as const
export type FitRule = (typeof FIT_RULES)[number]
/** `say` and `ask_again` are two sentences for the same end. */
const STRICT: Readonly<Record<FitRule, number>> = { note: 0, say: 1, ask_again: 1, refuse: 2 }

/** How sure it must be that a text belongs to one of the topics. */
export const SURENESS = ['loose', 'usual', 'strict'] as const
export type Sureness = (typeof SURENESS)[number]
export const SURE_ENOUGH: Readonly<Record<Sureness, number>> = { loose: 0.25, usual: 0.5, strict: 0.8 }

/** A text about two topics, one of them allowed: the agent answers this part alone, or nothing. */
export const SEVERAL_TOPICS = ['allowed_part', 'refuse'] as const
export type SeveralTopics = (typeof SEVERAL_TOPICS)[number]

/** While nobody can say what a text is about: the agent answers and the record says so, or the text waits. */
export const FIT_AWAY = ['go_on', 'wait'] as const
export type FitAway = (typeof FIT_AWAY)[number]

/** What a text is, held against the topics: about the talk itself, all of it about them, a part of it, nothing of it. `unknown`: nobody could say it. */
export const TOPIC_FITS = ['talk', 'all', 'part', 'none', 'unknown'] as const
export type TopicFit = (typeof TOPIC_FITS)[number]
/** Who has said it: a program for the usual short words, the model `judge` of the area, or the search by meaning. */
export const FIT_BY = ['program', 'model', 'meaning'] as const
export type FitBy = (typeof FIT_BY)[number]

/** Why a text says nothing. */
export const SENSELESS = ['random', 'repeated', 'broken', 'signs', 'pictures'] as const
export type Senseless = (typeof SENSELESS)[number]
/** Why a text that looks strange is fine. */
export const SENSIBLE = ['short', 'number', 'code', 'table', 'data', 'name', 'words'] as const
export type Sensible = (typeof SENSIBLE)[number]

export const FIT_LIMITS = {
  topics: 20,
  /** Characters of the sentence that says what belongs to a topic. */
  about: 1_000,
  examples: 10,
  example: 300,
  /** Characters of what the person reads. */
  says: 2_000,
} as const
const L = FIT_LIMITS

/** A sentence for everybody (`any`), or one for each language. */
export type FitWords = Readonly<Record<string, string>>

export type AllowedTopic = {
  name: string
  /** What belongs to it, in a sentence or two. */
  about: string
  /** What people write about it. */
  examples: readonly string[]
}

export type OnlyTopics = {
  topics: readonly AllowedTopic[]
  sure: Sureness
  several: SeveralTopics
  then: FitRule
  /** Null: a sentence that names the topics. */
  says: FitWords | null
  away: FitAway
}

export type SenseRule = {
  /** From which chance on a text counts as one without sense: "0.8". Less finds more. */
  least: string
  then: FitRule
  /** Null: a sentence that asks for another text. */
  says: FitWords | null
}

/** Texts for a page that shows what the rule about sense stops: what the small model of the Runtime says about them (`content-checks/sense/__tests__/examples.test.ts` compares). */
export const SENSE_EXAMPLES: ReadonlyArray<{ text: string; sure: number; why: Senseless | Sensible }> = [
  { text: 'asdkj qwe asdkj qwe', sure: 0.99, why: 'random' },
  { text: 'Ã¼Ã¤Ã¶ Ã¼Ã¤', sure: 0.96, why: 'broken' },
  { text: '😀😀😀😀😀😀😀😀', sure: 0.89, why: 'pictures' },
  { text: 'Ã¼ber Ã¤ltere GerÃ¤te', sure: 0.71, why: 'broken' },
  { text: 'SKU-4711/BX', sure: 0, why: 'number' },
  { text: 'ok', sure: 0, why: 'short' },
]
/** How often the search by meaning was right about the 200 messages of our test set (docs/agents/only-these-topics.md#who-decides). Measured by hand, with an open model. */
export const TOPICS_BY_MEANING = { right: 184, of: 200 } as const

/** What the agent reads later in the place of a message that did not go on. */
export const NOT_HEARD = {
  off_topic: '[This message was about something else than your topics and is left out here.]',
  no_sense: '[This message said nothing and is left out here.]',
} as const

/** Careful is 0.99, and strict is 0.5. */
export const USUAL_SENSE_LEAST = '0.8'
export const SenseLeastSchema = z.string().regex(/^0\.[5-9]\d?$/, { error: 'Write a number from 0.5 to 0.99 in quotes: "0.8". With a higher one fewer texts are stopped.' })

export const LanguageKey = z.string().regex(/^(?:[a-z]{2,3}|any)$/, 'is not a language, such as de, en or any')

/** The name of a topic stands in the record and in what a model reads. */
const TopicName = z.string().trim().min(1, 'is missing').max(80, 'has more than 80 characters').regex(/^[^\p{C}"[\]<>]*$/u, 'is one line without quotes, square brackets and < >')
const Says = z.preprocess(
  (given) => (typeof given === 'string' ? { any: given } : given),
  z.record(LanguageKey, z.string().trim().min(2, 'is missing').max(L.says, `has more than ${L.says} characters`)).refine((texts) => Object.keys(texts).length > 0, 'has no text'),
)

export const AllowedTopicSchema = z.strictObject({
  name: TopicName,
  about: z.string().trim().refine((sentence) => sentence.length >= 3, 'needs a sentence that says what belongs to it').max(L.about, `has more than ${L.about.toLocaleString('en')} characters`),
  examples: z.array(z.string().trim().min(2, 'has fewer than 2 characters').max(L.example, `has more than ${L.example} characters`)).max(L.examples, `has more than ${L.examples}`).optional(),
})
export const OnlyTopicsSchema = z.strictObject({
  topics: z.array(AllowedTopicSchema).min(1, 'names no topic').max(L.topics, `has more than ${L.topics}`).refine((list) => new Set(list.map(({ name }) => name.toLowerCase())).size === list.length, 'has the same name twice'),
  sure: z.enum(SURENESS).optional(),
  several: z.enum(SEVERAL_TOPICS).optional(),
  then: z.enum(FIT_RULES).optional(),
  says: Says.optional(),
  away: z.enum(FIT_AWAY).optional(),
})
export const SenseSchema = z.strictObject({ least: SenseLeastSchema.optional(), then: z.enum(FIT_RULES).optional(), says: Says.optional() })

type WrittenWords = string | Readonly<Record<string, string>>
const wordsOf = (says: WrittenWords | undefined): FitWords | null => (says === undefined ? null : typeof says === 'string' ? { any: says } : says)

export interface WrittenOnlyTopics {
  topics: ReadonlyArray<{ name: string; about: string; examples?: readonly string[] }>
  sure?: Sureness
  several?: SeveralTopics
  then?: FitRule
  says?: WrittenWords
  away?: FitAway
}
/** With the usual word for what nobody has written. */
export const onlyTopicsOf = ({ topics, sure = 'usual', several = 'allowed_part', then = 'say', says, away = 'go_on' }: WrittenOnlyTopics): OnlyTopics => ({
  topics: topics.map(({ name, about, examples = [] }) => ({ name: name.trim(), about: about.trim(), examples: examples.map((one) => one.trim()) })), sure, several, then, says: wordsOf(says), away,
})
export const senseRuleOf = ({ least = USUAL_SENSE_LEAST, then = 'ask_again', says }: { least?: string; then?: FitRule; says?: WrittenWords }): SenseRule => ({ least, then, says: wordsOf(says) })

// ── two levels ──────────────────────────────────────────────────────────────

const stricterRule = (a: FitRule, b: FitRule): FitRule => (STRICT[b] > STRICT[a] ? b : a)
/** Of a list of rules what follows is what the strictest of them says. */
export const strictestOf = (rules: readonly FitRule[]): FitRule => rules.reduce(stricterRule, 'note')

/** A text has to belong to a topic of each list, so all of them stay. `other`: the one that is written on top, whose words the person reads. */
export function joinOnlyTopics(one: readonly OnlyTopics[], other: readonly OnlyTopics[]): OnlyTopics[] {
  const kept = one.filter((list) => !other.some((larger) => asksAsMuch(list, larger)))
  return [...kept, ...other.filter((list, at) => ![...kept, ...other.slice(0, at)].some((larger) => asksAsMuch(list, larger)))]
}

export function joinSenseRules(one: SenseRule | null, other: SenseRule | null): SenseRule | null {
  if (!one || !other) return one ?? other
  return { least: Number(one.least) < Number(other.least) ? one.least : other.least, then: STRICT[one.then] > STRICT[other.then] ? one.then : other.then, says: other.says ?? one.says }
}

/** Whether `is` lets through nothing that `was` holds back: the same topics or fewer of them, and nothing milder about them. */
export function asksAsMuch(was: OnlyTopics, is: OnlyTopics): boolean {
  return (
    is.topics.every((topic) => was.topics.some(({ about }) => about === topic.about)) && SURENESS.indexOf(is.sure) >= SURENESS.indexOf(was.sure) && SEVERAL_TOPICS.indexOf(is.several) >= SEVERAL_TOPICS.indexOf(was.several) &&
    STRICT[is.then] >= STRICT[was.then] && FIT_AWAY.indexOf(is.away) >= FIT_AWAY.indexOf(was.away)
  )
}
/** What `is` lets through and `was` does not. */
export function looserSense(was: SenseRule | null, is: SenseRule | null): Array<'all' | 'least' | 'then'> {
  if (!was) return []
  if (!is) return ['all']
  return [...(Number(is.least) > Number(was.least) ? ['least' as const] : []), ...(STRICT[is.then] < STRICT[was.then] ? ['then' as const] : [])]
}
