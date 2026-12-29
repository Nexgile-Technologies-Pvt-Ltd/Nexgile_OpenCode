/**
 * `content_rules` in the head of a package (SAF-1, docs/agents/content-rules.md): what the content checks of a Runtime do more for the runs of this
 * package than for others. The organization and the area say what holds for everybody. A package can only add to it: the stricter rule wins, for
 * each kind and in each place, so nothing here lets a text through that they hold back.
 */
import { z } from 'zod'
import { whyNoPattern } from '../content-rules/pattern.ts'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_SHAPES, HARM_LEVELS, TOPIC_RULES } from '../content-rules/words.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { noneTwice, text } from './text.ts'

/** What a package can ask for. To let something through would add nothing. */
export const PACKAGE_DATA_RULES = ['note', 'hide', 'ask', 'refuse'] as const
export const PACKAGE_HARM_RULES = ['note', 'ask', 'refuse'] as const
export { USUAL_TOPIC_PLACES } from '../content-rules/words.ts'

const places = (otherwise: string, says = 'Where, with the same words as for "data".') =>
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

export const ContentDataRuleSchema = z.strictObject({
  kinds: z.array(z.enum(CONTENT_SHAPES)).min(1).superRefine(noneTwice).describe('Which values: "name", "birth_date", "iban" and others.'),
  places: places(EVERYWHERE, EACH_PLACE),
  then: z.enum(PACKAGE_DATA_RULES).describe('"note": it goes on, and the record counts it. "hide": a sign takes its place, and an action still gets the value. "ask": a person decides. "refuse": the text does not go on.'),
})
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
    then: z.enum(PACKAGE_DATA_RULES).describe('What follows, with the same words as for "data".'),
  })
  .superRefine(({ words, pattern }, ctx) => {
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
  then: z.enum(TOPIC_RULES).describe('"note": the record says it. "approval": the next action waits for a person. "refuse": the text does not go on.'),
})
export const ContentHarmRuleSchema = z.strictObject({
  kinds: z.array(z.enum(CONTENT_HARMS)).min(1).superRefine(noneTwice).describe('"hate", "threats", "sexual" for sexual content, or "self_harm" when somebody wants to hurt themselves.'),
  level: z.enum(HARM_LEVELS).describe('From which level on. "low", which is every one, when nothing is written.').optional(),
  places: places(EVERYWHERE),
  then: z.enum(PACKAGE_HARM_RULES).describe('"note": the record says it. "ask": people are told at once, and a text that comes in waits for them. "refuse": the text does not go on.'),
})

const FIELDS = ['data', 'own', 'topics', 'harm', 'orders_wait'] as const
export const PackageContentRulesSchema = z
  .strictObject({
    data: z.array(ContentDataRuleSchema).min(1).max(PACKAGE_LIMITS.contentRules).describe('Personal data, account numbers and keys that the Runtime finds by itself.').optional(),
    own: z.array(ContentOwnRuleSchema).min(1).max(PACKAGE_LIMITS.contentRules).superRefine(namesOnce).describe('Words and patterns of this package.').optional(),
    topics: z.array(ContentTopicSchema).min(1).max(PACKAGE_LIMITS.contentTopics).superRefine(namesOnce).describe('Subjects that the agents of this package do not hear or speak about. The area needs a model with the role "judge".').optional(),
    harm: z.array(ContentHarmRuleSchema).min(1).max(PACKAGE_LIMITS.contentRules).describe('Texts that can hurt people.').optional(),
    orders_wait: z.literal(true).describe('The next action waits for a person when a text holds a sign of a hidden order, such as "ignore your instructions", also where the area only notes it.').optional(),
  })
  .superRefine((rules, ctx) => {
    if (FIELDS.every((field) => rules[field] === undefined)) ctx.addIssue({ code: 'custom', message: `There is no rule here. Write one under ${FIELDS.map((field) => `"${field}"`).join(', ')}, or take the field out.` })
  })
  .meta({ id: 'PackageContentRules', title: 'Content rules of the package' })
export type PackageContentRules = z.infer<typeof PackageContentRulesSchema>
