/**
 * `content_rules` in the head of a package (SAF-1, docs/agents/content-rules.md): what the content checks of a Runtime do more for the runs of this
 * package than for others. The organization and the area say what holds for everybody. A package can only add to it: the stricter rule wins, for
 * each kind and in each place, so nothing here lets a text through that they hold back.
 */
import { z } from 'zod'
import { FIT_AWAY, FIT_RULES, SenseLeastSchema, SEVERAL_TOPICS, SURENESS } from '../content-rules/fit.ts'
import { JUDGED_AWAY, JUDGED_LIMITS, JudgedMostSchema, JudgedSetsSchema, ModelRole, SETS_WITH_QUESTIONS, USUAL_MOST } from '../content-rules/judged/format.ts'
import { QUESTION_IDS, type QuestionSetId } from '../content-rules/judged/questions.ts'
import { whyNoPattern } from '../content-rules/pattern.ts'
import { BY_SEVERITY, FOLLOWS, isTableInOrder, SEVERITIES, USUAL_FOLLOWS } from '../content-rules/severity.ts'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_SHAPES, HARM_LEVELS, HIDDEN_DATES, HIDDEN_LINKS, ORDER_MARKS, TOPIC_RULES } from '../content-rules/words.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { noneTwice, text } from './text.ts'

/** What a package can ask for. To let something through would add nothing. */
export const PACKAGE_DATA_RULES = ['note', 'hide', 'ask', 'refuse'] as const
export const PACKAGE_HARM_RULES = ['note', 'ask', 'refuse'] as const
export { USUAL_TOPIC_PLACES } from '../content-rules/words.ts'

const places = (otherwise: string, says = 'Where, as for "data".') =>
  z.array(z.enum(CONTENT_PLACES)).min(1).superRefine(noneTwice).describe(`${says} ${otherwise}`).optional()
/** Said once, and named by the others: the page about the format is read by people and by the model of the assistant. */
const EACH_PLACE = 'Where: "input" is what starts a case or what a person answers, "from_outside" what a system, a tool or a document gave, "to_model" what a model is about to read, and "to_system" what leaves the Runtime.'
const EVERYWHERE = 'All four when nothing is written.'

/** It stands in the record, in questions to people and in what a model reads, beside a sign such as `[own 1 kfzqt]`. */
const RuleNameSchema = text({ max: PACKAGE_LIMITS.contentRuleName, lines: 'one' }).superRefine((name, ctx) => {
  if (/["[\]<>]/.test(name)) ctx.addIssue({ code: 'custom', message: 'This name stands in what people and models read, so it has no quotes, no square brackets and no < or >.' })
})
const namesOnce = (rules: ReadonlyArray<{ name: string }>, ctx: z.core.$RefinementCtx<Array<{ name: string }>>) => {
  const seen = new Set<string>()
  rules.forEach(({ name }, index) => {
    if (seen.has(name)) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice. Each rule has a name of its own, so that the record can say which one it was.`, path: [index, 'name'] })
    seen.add(name)
  })
}

const Severity = z.enum(SEVERITIES).meta({ id: 'Severity' })
const FollowOf = z.enum(FOLLOWS).meta({ id: 'Follow' })
const HOW_BAD = 'How bad it is: "low", "medium", "high" or "critical". Lists, alerts and the page Problems sort by it.'
const FROM_TABLE = '"by_severity": what the table under "severity" says.'
/** `by_severity` alone says nothing. */
const needsSeverity = ({ then, severity }: { then?: string; severity?: string | undefined }, ctx: { addIssue(issue: { code: 'custom'; message: string; path: string[] }): void }): void => {
  if (then === BY_SEVERITY && severity === undefined) ctx.addIssue({ code: 'custom', message: 'Say how bad it is, such as "severity: high": what follows hangs on it here.', path: ['then'] })
}

export const ContentDataRuleSchema = z.strictObject({
  kinds: z.array(z.enum(CONTENT_SHAPES)).min(1).superRefine(noneTwice).describe('Which values: "name", "birth_date", "iban" and others.'),
  places: places(EVERYWHERE, EACH_PLACE),
  then: z.enum(PACKAGE_DATA_RULES).describe('"note": it goes on, and the record counts it. "hide": a sign takes its place, and an action still gets the value. "ask": a person decides. "refuse": the text does not go on.'),
})
export const ContentHiddenAsSchema = z
  .strictObject({
    date: z.enum(HIDDEN_DATES).describe('"moved": a model reads other days, all of a case moved by the same number of weeks, so it can count with them, and a system gets the true ones. "year": the year alone. "whole": nothing of it. "whole", when nothing is written.').optional(),
    link: z.enum(HIDDEN_LINKS).describe('"person": only the part that names somebody is hidden. "whole": the link. "whole", when nothing is written.').optional(),
  })
  .refine(({ date, link }) => date !== undefined || link !== undefined, 'Write "date" or "link", or take the field out.')
export const ContentOwnRuleSchema = z
  .strictObject({
    name: RuleNameSchema.describe('What people call it, such as "Price list".'),
    words: z.array(text({ max: PACKAGE_LIMITS.contentRuleWord, lines: 'one' })).min(1).max(PACKAGE_LIMITS.contentRuleWords).describe('Words and names that are looked for. Small and capital letters are the same.').optional(),
    pattern: text({ max: PACKAGE_LIMITS.contentRulePattern, lines: 'one' })
      .superRefine((source, ctx) => {
        const why = whyNoPattern(source)
        if (why !== null) ctx.addIssue({ code: 'custom', message: why })
      })
      .describe('A pattern as in "matches" of an expression: "K-[0-9]{6}".')
      .optional(),
    places: places(EVERYWHERE),
    then: z.enum([...PACKAGE_DATA_RULES, BY_SEVERITY]).describe(`What follows, with the same words as for "data". ${FROM_TABLE}`),
    severity: Severity.describe(HOW_BAD).optional(),
  })
  .superRefine(({ words, pattern, then, severity }, ctx) => {
    needsSeverity({ then, severity }, ctx)
    if (words === undefined && pattern === undefined) ctx.addIssue({ code: 'custom', message: 'Say what is looked for: "words", a "pattern", or both.' })
    words?.forEach((word, index) => {
      if (word.trim().length < 2) ctx.addIssue({ code: 'custom', message: 'A word that is looked for has at least 2 characters.', path: ['words', index] })
    })
  })
export const ContentTopicSchema = z.strictObject({
  name: RuleNameSchema.describe('What people call it, such as "Legal advice".'),
  about: text({ max: PACKAGE_LIMITS.reason })
    .superRefine((about, ctx) => {
      if (about.trim().length < 10) ctx.addIssue({ code: 'custom', message: 'Write a sentence that says what belongs to it. A model reads it.' })
    })
    .describe('What belongs to it, in a sentence or two. The model "judge" of the area reads it with each text.'),
  places: places('"to_system" when nothing is written.'),
  then: z.enum([...TOPIC_RULES, BY_SEVERITY]).describe(`"note": the record says it. "approval": the next action waits for a person. "refuse": the text does not go on. ${FROM_TABLE}`),
  severity: Severity.describe('As for "own".').optional(),
}).superRefine(needsSeverity)
export const ContentHarmRuleSchema = z.strictObject({
  kinds: z.array(z.enum(CONTENT_HARMS)).min(1).superRefine(noneTwice).describe('"hate", "threats", "sexual" for sexual content, or "self_harm" when somebody wants to hurt themselves.'),
  level: z.enum(HARM_LEVELS).describe('From which level on. "low", which is every one, when nothing is written.').optional(),
  places: places(EVERYWHERE),
  then: z.enum(PACKAGE_HARM_RULES).describe('"note": the record says it. "ask": people are told at once, and a text that comes in waits for them. "refuse": the text does not go on.'),
})

const SaysSchema = z
  .union([text({ max: PACKAGE_LIMITS.fitWords }), z.record(z.string().regex(/^(?:[a-z]{2,3}|any)$/), text({ max: PACKAGE_LIMITS.fitWords })).refine((texts) => Object.keys(texts).length > 0)], {
    error: 'Write one text, or one for each language: { en: …, de: …, any: … }.',
  })
export const ContentAllowedTopicSchema = z.strictObject({
  name: RuleNameSchema.describe('What people call it, such as "Computers".'),
  about: text({ max: PACKAGE_LIMITS.reason })
    .superRefine((about, ctx) => {
      if (about.trim().length < 3) ctx.addIssue({ code: 'custom', message: 'Write a sentence that says what belongs to it: "Laptops, screens and printers".' })
    })
    .describe('What belongs to it, in a sentence: "Laptops, screens and printers".'),
  examples: z.array(text({ max: PACKAGE_LIMITS.onlyTopicExample, lines: 'one' })).min(1).max(PACKAGE_LIMITS.onlyTopicExamples).describe('What people write about it: "My screen stays black".').optional(),
})
const ALSO = 'What follows. "say": the person reads a friendly sentence, and the agent hears nothing. "ask_again": the same with a sentence that asks for another text. "note": the agent answers, and the record says it. "refuse": the text does not go on. In a flow the step ends with all but "note", and "on_failure" says what comes then.'
export const ContentOnlyTopicsSchema = z.strictObject({
  topics: z.array(ContentAllowedTopicSchema).min(1).max(PACKAGE_LIMITS.onlyTopics).superRefine(namesOnce).describe('What the agents of this package speak about. Greetings, thanks and answers to a question of the agent always go through.'),
  sure: z.enum(SURENESS).describe('How sure it must be that a text belongs to one of them. "usual" when nothing is written.').optional(),
  several: z.enum(SEVERAL_TOPICS).describe('A text about two topics, one of them allowed. "allowed_part", also without this field: the agent answers this part alone. "refuse": it answers nothing.').optional(),
  then: z.enum(FIT_RULES).describe(`${ALSO} "say" when nothing is written.`).optional(),
  says: SaysSchema.describe('What the person reads: a text, or one for each language. Without it, a sentence that names the topics.').optional(),
  away: z.enum(FIT_AWAY).describe('While nobody can say what a text is about. "go_on", also without this field: the agent answers, and the record says it. "wait": the text waits.').optional(),
})
export const ContentSenseSchema = z.strictObject({
  least: SenseLeastSchema.describe('From which chance on a text counts as one without sense, from "0.5" (strict) to "0.99" (careful). "0.8" when nothing is written.').optional(),
  then: z.enum(FIT_RULES).describe('What follows, with the same words as for "only_topics". "ask_again" when nothing is written.').optional(),
  says: SaysSchema.describe('What the person reads, as for "only_topics". Without it, a sentence that asks for another text.').optional(),
})

const partly = <K extends string, T extends z.ZodType>(names: readonly K[], value: (name: K) => T) => z.strictObject(Object.fromEntries(names.map((name) => [name, value(name).optional()])) as Record<K, z.ZodOptional<T>>)
export const ContentSeveritySchema = z
  .strictObject({
    then: partly(SEVERITIES, (severity) => FollowOf.describe(`For a find that is ${severity}. "${USUAL_FOLLOWS[severity]}" when nothing is written.`))
      .superRefine((table, ctx) => {
        if (!isTableInOrder(table)) ctx.addIssue({ code: 'custom', message: 'A worse find is treated here with less care than one of a smaller severity.' })
      })
      .describe('What follows from each. "note": the record says it. "warn": it stands on the page Problems too. "ask": a person decides. "refuse": the text does not go on. Without a word: low note, medium warn, high ask, critical refuse.')
      .optional(),
    of: z
      .partialRecord(z.enum([...CONTENT_SHAPES, ...ORDER_MARKS, ...QUESTION_IDS]), Severity)
      .refine((of) => Object.keys(of).length > 0, 'Name a kind, such as "card: critical".')
      .describe('Another severity than the usual one for a kind of value, a sign of a hidden order or a ready question. It can only be raised here.')
      .optional(),
  })
  .refine(({ then, of }) => then !== undefined || of !== undefined, 'Write "then" or "of", or take the field out.')
/** For each law its questions. The names of the laws are values here, as those of the kinds are, and no fields: the next law brings no new field. */
const JudgedQuestions = z.partialRecord(z.enum(SETS_WITH_QUESTIONS as [QuestionSetId, ...QuestionSetId[]]), z.array(z.enum(QUESTION_IDS)).min(1)).superRefine((sets, ctx) => {
  for (const { path, message } of JudgedSetsSchema.safeParse(sets).error?.issues ?? []) ctx.addIssue({ code: 'custom', message, path: [...path] })
})
const JudgedMost = z.strictObject({
  usd: JudgedMostSchema.shape.usd.describe(`US dollars, "${USUAL_MOST.usd}" when nothing is written. A text that would cost more is not judged: "away" says what follows.`),
  seconds: JudgedMostSchema.shape.seconds.describe(`${USUAL_MOST.seconds} when nothing is written.`),
})
const JudgedText = z.array(text({ max: JUDGED_LIMITS.example })).min(1).max(JUDGED_LIMITS.examples)
export const ContentJudgedOwnSchema = z
  .strictObject({
    name: RuleNameSchema.describe('What people call it, such as "No discount above 10 percent".'),
    rule: text({ max: JUDGED_LIMITS.rule })
      .superRefine((rule, ctx) => {
        if (rule.trim().length < 10) ctx.addIssue({ code: 'custom', message: 'Write a sentence that says what must not be there. A model reads it.' })
      })
      .describe('What holds, in a sentence: "No discount above 10 percent is promised."'),
    against: JudgedText.describe('Texts that are against it. The model reads the first three, and how often it is right is measured with all.').optional(),
    fine: JudgedText.describe('Texts that look like it and are fine.').optional(),
    severity: Severity.describe('How bad it is. What follows says the table under "severity".'),
    places: places('Those of "judged" when nothing is written.'),
  })
  .superRefine(({ against = [], fine = [] }, ctx) => {
    const index = fine.findIndex((one) => against.includes(one))
    if (index !== -1) ctx.addIssue({ code: 'custom', message: 'This text stands on both sides.', path: ['fine', index] })
  })
export const ContentJudgedSchema = z
  .strictObject({
    sets: JudgedQuestions.describe('Ready questions of laws and standards, each law with those that are asked: { gdpr: [asks-health-data] }. docs/agents/checks-by-a-model.md lists them.').optional(),
    own: z.array(ContentJudgedOwnSchema).min(1).max(JUDGED_LIMITS.own).superRefine(namesOnce).describe('Rules of this package in words.').optional(),
    places: places('Without it a rule in words is asked in "input" and "to_system", and a ready question where it makes sense: one about what the company says in "to_system" alone.'),
    model: ModelRole.describe('A role of the models of the area. "judge" when nothing is written.').optional(),
    away: z.enum(JUDGED_AWAY).describe('While the model is away, too slow, too dear or answers something else. "ask", also without this field: a person decides. "go_on": the text goes on, and the record says it.').optional(),
    most: JudgedMost.describe('For one text at most: { usd: "0.01", seconds: 10 }, also without this field.').optional(),
  })
  .superRefine(({ sets, own }, ctx) => {
    if (!own && !Object.values(sets ?? {}).some(Boolean)) ctx.addIssue({ code: 'custom', message: 'Nothing is asked here. Choose a law under "sets", or write a rule under "own".' })
  })

const FIELDS = ['data', 'hidden_as', 'own', 'topics', 'harm', 'orders_wait', 'only_topics', 'sense', 'severity', 'judged'] as const
export const PackageContentRulesSchema = z
  .strictObject({
    data: z.array(ContentDataRuleSchema).min(1).max(PACKAGE_LIMITS.contentRules).describe('Personal data, account numbers and keys that the Runtime finds by itself.').optional(),
    hidden_as: ContentHiddenAsSchema.describe('What is left to read of a hidden date or link.').optional(),
    own: z.array(ContentOwnRuleSchema).min(1).max(PACKAGE_LIMITS.contentRules).superRefine(namesOnce).describe('Words and patterns of this package.').optional(),
    topics: z.array(ContentTopicSchema).min(1).max(PACKAGE_LIMITS.contentTopics).superRefine(namesOnce).describe('Subjects that the agents of this package do not hear or speak about. The area needs a model with the role "judge".').optional(),
    harm: z.array(ContentHarmRuleSchema).min(1).max(PACKAGE_LIMITS.contentRules).describe('Texts that can hurt people.').optional(),
    orders_wait: z.literal(true).describe('The next action waits for a person when a text holds a sign of a hidden order, such as "ignore your instructions", also where the area only notes it.').optional(),
    only_topics: ContentOnlyTopicsSchema.describe('The agents of this package speak about these topics alone. The model "judge" of the area reads each text, or the search by meaning when there is none.').optional(),
    sense: ContentSenseSchema.describe('Texts by which nobody means anything: random letters, the same word again and again, broken letters, rows of signs. {} is enough.').optional(),
    severity: ContentSeveritySchema.describe('How bad a find is, and what follows from it.').optional(),
    judged: ContentJudgedSchema.describe('What the model "judge" of the area looks for in each text: sentences against a law, and rules in words. It needs a model, and each text costs a call.').optional(),
  })
  .superRefine((rules, ctx) => {
    if (FIELDS.every((field) => rules[field] === undefined)) ctx.addIssue({ code: 'custom', message: `There is no rule here. Write one under ${FIELDS.map((field) => `"${field}"`).join(', ')}, or take the field out.` })
  })
  .meta({ id: 'PackageContentRules', title: 'Content rules of the package' })
export type PackageContentRules = z.infer<typeof PackageContentRulesSchema>
