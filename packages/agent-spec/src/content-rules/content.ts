/** What an area says about texts, as people write it: in the settings file, on a page, and in the rules of an organisation. */
import { z } from 'zod'
import { OnlyTopicsSchema, SenseSchema } from './fit.ts'
import { CLASS_LIMITS, ClassRulesSchema } from '../classes/index.ts'
import { JudgedSchema } from './judged/format.ts'
import { QUESTION_IDS } from './judged/questions.ts'
import { whyNoPattern } from './pattern.ts'
import { FollowSchema, SeveritySchema } from './severity-schema.ts'
import { BY_SEVERITY, isTableInOrder, SEVERITIES } from './severity.ts'
import { BelowEmailsSchema } from './below-emails.ts'
import { MessagesRuleSchema } from './messages-to-one.ts'
import { SourcesRuleSchema, WorkRuleSchema } from './sources.ts'
import {
  CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, FILE_EXTRA_RULES, FILE_EXTRAS, HARM_ANSWERS, HARM_LEVELS, HARM_RULES, harmLevels, HIDDEN_DATES, HIDDEN_LINKS, isInOrder, LONGEST_READABLE, MARK_RULES, ORDER_MARKS, OUTSIDE_FAILS, READABLE_MOST,
  KINDS_FOR_PEOPLE, TOPIC_RULES,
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
  /** `by_severity`: what the table under `severity.then` says for its severity (GRD-4). */
  then: z.enum([...CONTENT_RULES, BY_SEVERITY]).default('hide'),
  places: partly(CONTENT_PLACES, z.enum(CONTENT_RULES)).optional(),
  severity: SeveritySchema.optional(),
}
const needsSeverity = { message: `is "${BY_SEVERITY}", and no "severity" stands beside it`, path: ['then'] }
const saysHowBad = ({ then, severity }: { then?: unknown; severity?: unknown }): boolean => then !== BY_SEVERITY || severity !== undefined
const needsOne = [({ words, pattern }: { words?: unknown; pattern?: unknown }) => words !== undefined || pattern !== undefined, 'needs "words" or "pattern"'] as const
/** Words and a pattern of somebody's own, which are found beside the kinds that the Runtime knows. */
export const OwnRuleSchema = z.strictObject(ownFields).refine(...needsOne).refine(saysHowBad, needsSeverity)
/** The same in the rules of an organisation. `secret`: who only reads the rules sees the name, and not what is looked for. */
export const OrganizationOwnRuleSchema = z.strictObject({ ...ownFields, secret: z.boolean().optional() }).refine(...needsOne).refine(saysHowBad, needsSeverity)

/** A subject that nobody shall hear or speak about. The model with the role `judge` says whether a text is about it. */
export const TopicSchema = z.strictObject({
  name: OwnName,
  about: z.string().trim().refine((sentence) => sentence.length >= 10, 'needs a sentence that says what belongs to it').max(1_000, 'has more than 1,000 characters'),
  places: z.array(z.enum(CONTENT_PLACES)).min(1).optional(),
  then: z.enum([...TOPIC_RULES, BY_SEVERITY]).default('refuse'),
  severity: SeveritySchema.optional(),
}).refine(saysHowBad, needsSeverity)

/** How bad a find is, and what follows from it (GRD-4): one table for every rule that says `by_severity`, and for all that a model judges. */
export const SeverityRulesSchema = z.strictObject({
  then: partly(SEVERITIES, FollowSchema).refine((table) => isTableInOrder(table), 'treats a worse find with less care than one of a smaller severity').optional(),
  /** Who decides where a person is asked. */
  asks: Role.optional(),
  /** Another severity than the usual one, of a kind of value, a mark or a ready question. */
  of: partly([...CONTENT_SHAPES, ...ORDER_MARKS, ...QUESTION_IDS], SeveritySchema).refine((of) => Object.keys(of).length > 0, 'names nothing').optional(),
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
  shownToPeople: z.array(z.enum(KINDS_FOR_PEOPLE)).refine((kinds) => new Set(kinds).size === kinds.length, 'names a kind twice').optional(),
  /** What a rule hides of these kinds is kept nowhere, not encrypted either: its sign stays, and nobody can put the value back (GRD-1). */
  notKept: z.array(z.enum(CONTENT_SHAPES)).refine((kinds) => new Set(kinds).size === kinds.length, 'names a kind twice').optional(),
  /** What is left to read of a hidden date and a hidden link (GRD-7). Without it: nothing. */
  hiddenAs: z.strictObject({ date: z.enum(HIDDEN_DATES).optional(), link: z.enum(HIDDEN_LINKS).optional() }).refine((as) => Object.keys(as).length > 0, 'names nothing').optional(),
  outsideCheckFails: z.enum(OUTSIDE_FAILS).optional(),
  /** What follows before a file goes to somebody outside with something in it that stands on none of its pages (#2215). */
  filesToOutside: partly(FILE_EXTRAS, z.enum(FILE_EXTRA_RULES)).optional(),
  harm: HarmSchema.nullable().optional(),
  /** Every sentence of an answer rests on a source (SAF-5). An empty one asks for 80 % and a person. */
  sources: SourcesRuleSchema.optional(),
  /** What an answer says was done, or will be done, is held against what was really done. An empty one asks a person. */
  whatWasDone: WorkRuleSchema.optional(),
  /** Every question and every wish of whoever wrote is in the answer. An empty one asks a person. */
  everyQuestion: WorkRuleSchema.optional(),
  /** So many messages of agents one person gets within 24 hours, from all of them together. An empty one: three, and from the fourth on a person decides. */
  messagesToOne: MessagesRuleSchema.optional(),
  /** What stands below each email: which company writes. The words of an area take the place of those of the organisation. */
  belowEmails: BelowEmailsSchema.optional(),
  /** The topics that an agent speaks about, and what it says about everything else (GRD-5). */
  onlyTopics: OnlyTopicsSchema.optional(),
  /** What becomes of a text by which nobody means anything (GRD-5). An empty one asks again in a friendly way. */
  sense: SenseSchema.optional(),
  severity: SeverityRulesSchema.optional(),
  /** What the model of the area judges: the questions of laws and standards, and rules in words (GRD-4). */
  judged: JudgedSchema.optional(),
  /** Which models read a text of a class such as PROTECTED, where it may go, and who sees it (GRD-3). */
  classes: ClassRulesSchema.optional(),
}
/** What happens with personal data, keys and hidden orders in texts, and with texts that can hurt people. */
export const ContentSchema = z.strictObject({
  ...contentFields,
  /** Several, when a page of the Runtime was written on top of the settings file: a text has to belong to a topic of each list. */
  onlyTopics: z.union([OnlyTopicsSchema, z.array(OnlyTopicsSchema).min(1).max(5)]).optional(),
  /** Several, when some questions are asked in other places than the others. */
  judged: z.union([JudgedSchema, z.array(JudgedSchema).min(1).max(20)]).optional(),
  /** Several, when a page of the Runtime was written on top of the settings file: each of them has to be kept. */
  classes: z.union([ClassRulesSchema, z.array(ClassRulesSchema).min(1).max(CLASS_LIMITS.lists)]).optional(),
})
export type Content = z.input<typeof ContentSchema>
/** The same, for the rules of an organisation. */
export const OrganizationContentSchema = z.strictObject({ ...contentFields, own: z.array(OrganizationOwnRuleSchema).max(OWN_MOST).refine(...eachNameOnce).optional() })
