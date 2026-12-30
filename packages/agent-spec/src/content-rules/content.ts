/** What an area says about texts, as people write it: in the settings file, on a page, and in the rules of an organisation. */
import { z } from 'zod'
import { OnlyTopicsSchema, SenseSchema } from './fit.ts'
import { whyNoPattern } from './pattern.ts'
import { SourcesRuleSchema } from './sources.ts'
import {
  CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, HARM_ANSWERS, HARM_LEVELS, HARM_RULES, harmLevels, isInOrder, LONGEST_READABLE, MARK_RULES, ORDER_MARKS, OUTSIDE_FAILS, READABLE_MOST,
  SHAPES_FOR_PEOPLE, TOPIC_RULES,
} from './words.ts'

const partly = <K extends string, T extends z.ZodType>(names: readonly K[], value: T) => z.strictObject(Object.fromEntries(names.map((name) => [name, value.optional()])) as Record<K, z.ZodOptional<T>>)

/** The name of a role of people, such as `operator`. */
const Role = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a role: small letters, digits and "-", at most 64')
/** The name stands in the record, in questions to people and in what a model reads. */
export const OwnName = z.string().trim().min(1, 'is missing').max(80, 'has more than 80 characters').regex(/^[^\p{C}"[\]<>]*$/u, 'is one line without quotes, square brackets and < >')
export const eachNameOnce = [(list: ReadonlyArray<{ name: string }>) => new Set(list.map(({ name }) => name)).size === list.length, 'has the same name twice'] as const
export const OWN_MOST = 50
export const TOPICS_MOST = 20

const ownFields = {
  name: OwnName,
  words: z.array(z.string().trim().refine((word) => word.length >= 2, 'needs at least 2 characters').max(200, 'has more than 200 characters')).min(1).max(500).optional(),
  pattern: z.string().min(1).superRefine((source, ctx) => {
    const why = whyNoPattern(source)
    if (why !== null) ctx.addIssue({ code: 'custom', message: why, input: undefined })
  }).optional(),
  then: z.enum(CONTENT_RULES).default('hide'),
  places: partly(CONTENT_PLACES, z.enum(CONTENT_RULES)).optional(),
}
const needsOne = [({ words, pattern }: { words?: unknown; pattern?: unknown }) => words !== undefined || pattern !== undefined, 'needs "words" or "pattern"'] as const
/** Words and a pattern of somebody's own, which are found beside the kinds that the Runtime knows. */
export const OwnRuleSchema = z.strictObject(ownFields).refine(...needsOne)
/** The same in the rules of an organisation. `secret`: who only reads the rules sees the name, and not what is looked for. */
export const OrganizationOwnRuleSchema = z.strictObject({ ...ownFields, secret: z.boolean().optional() }).refine(...needsOne)

/** A subject that nobody shall hear or speak about. The model with the role `judge` says whether a text is about it. */
export const TopicSchema = z.strictObject({
  name: OwnName,
  about: z.string().trim().refine((sentence) => sentence.length >= 10, 'needs a sentence that says what belongs to it').max(1_000, 'has more than 1,000 characters'),
  places: z.array(z.enum(CONTENT_PLACES)).min(1).optional(),
  then: z.enum(TOPIC_RULES).default('refuse'),
})

/** One rule for every level, or one from a level on: `medium: refuse` lets a low one through. */
const HarmRuleSchema = z.union([z.enum(HARM_RULES), partly(HARM_LEVELS, z.enum(HARM_RULES)).refine((levels) => Object.keys(levels).length > 0, 'names no level').refine((levels) => isInOrder(harmLevels(levels)), 'treats a worse text with less care than one of a lower level')], {
  error: `is one of ${HARM_RULES.join(', ')}, or one of them for each of ${HARM_LEVELS.join(', ')}`,
})
const LONGEST_ANSWER = 2_000
const AnswerText = z.string().trim().refine((text) => text.length >= 20, 'has fewer than 20 characters: somebody reads it who may be in danger').max(LONGEST_ANSWER)
/** Hate, threats, sexual content and self-harm (SAF-4). An empty one looks for self-harm alone. */
export const HarmSchema = z.strictObject({
  places: partly(CONTENT_PLACES, partly(CONTENT_HARMS, HarmRuleSchema)).optional(),
  away: z.enum(['wait', 'go_on']).optional(),
  /** One text for everybody, or one for each language: `de`, `en`, and `any` for all others. */
  says: partly(HARM_ANSWERS, z.preprocess((given) => (typeof given === 'string' ? { any: given } : given), z.record(z.string().regex(/^(?:[a-z]{2,3}|any)$/, 'is not a language, such as de, en or any'), AnswerText).refine((texts) => Object.keys(texts).length > 0, 'has no text'))).optional(),
  tell: z.array(Role).max(20).refine((roles) => roles.length > 0, 'names nobody').optional(),
})

const contentFields = {
  places: partly(CONTENT_PLACES, partly(CONTENT_SHAPES, z.enum(CONTENT_RULES))).optional(),
  marks: partly(ORDER_MARKS, z.enum(MARK_RULES)).optional(),
  own: z.array(OwnRuleSchema).max(OWN_MOST).refine(...eachNameOnce).optional(),
  topics: z.array(TopicSchema).max(TOPICS_MOST).refine(...eachNameOnce).optional(),
  readable: z.array(z.string().trim().min(2, 'has fewer than 2 characters').max(LONGEST_READABLE, `has more than ${LONGEST_READABLE} characters`)).max(READABLE_MOST).optional(),
  shownToPeople: z.array(z.enum(SHAPES_FOR_PEOPLE)).refine((kinds) => new Set(kinds).size === kinds.length, 'names a kind twice').optional(),
  /** What a rule hides of these kinds is kept nowhere, not encrypted either: its sign stays, and nobody can put the value back (GRD-1). */
  notKept: z.array(z.enum(CONTENT_SHAPES)).refine((kinds) => new Set(kinds).size === kinds.length, 'names a kind twice').optional(),
  outsideCheckFails: z.enum(OUTSIDE_FAILS).optional(),
  harm: HarmSchema.nullable().optional(),
  /** Every sentence of an answer rests on a source (SAF-5). An empty one asks for 80 % and a person. */
  sources: SourcesRuleSchema.optional(),
  /** The topics that an agent speaks about, and what it says about everything else (GRD-5). */
  onlyTopics: OnlyTopicsSchema.optional(),
  /** What becomes of a text by which nobody means anything (GRD-5). An empty one asks again in a friendly way. */
  sense: SenseSchema.optional(),
}
/** What happens with personal data, keys and hidden orders in texts, and with texts that can hurt people. */
export const ContentSchema = z.strictObject({
  ...contentFields,
  /** Several, when a page of the Runtime was written on top of the settings file: a text has to belong to a topic of each list. */
  onlyTopics: z.union([OnlyTopicsSchema, z.array(OnlyTopicsSchema).min(1).max(5)]).optional(),
})
export type Content = z.input<typeof ContentSchema>
/** The same, for the rules of an organisation. */
export const OrganizationContentSchema = z.strictObject({ ...contentFields, own: z.array(OrganizationOwnRuleSchema).max(OWN_MOST).refine(...eachNameOnce).optional() })
