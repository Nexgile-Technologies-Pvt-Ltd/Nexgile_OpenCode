/**
 * `judges/<id>.yaml`: what decides whether an answer is good, beside what the business systems show (QUA-1, docs/agents/judges.md).
 *
 * A judge asks a model a question about the answer, or a program looks at it (`check`). It is one of the ready ones (`ready`), one of the
 * library of the organisation (`version` says which), or one of this package alone. A test names it in `expect.judges`; with
 * `for: every_test` it judges every test in which an agent has worked.
 */
import { z } from 'zod'
import { CONTENT_SHAPES, type ContentShape } from '../content-rules/words.ts'
import { SEVERITIES, type Severity } from '../severity/index.ts'
import { WORK_KINDS } from '../work-kinds/index.ts'
import { DataSchemaSchema } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { SCRIPT_LANGUAGES, USUAL_SCRIPT_LIMITS } from './script-words.ts'
import { DescriptionSchema, FieldNameSchema, IdSchema, TitleSchema, text } from './text.ts'
import { DecimalSchema, DurationSchema, ExpressionSchema, JsonSchema, PositiveDecimalSchema } from './values.ts'

/** Those that ask a model, in the order of the page: tools, knowledge, safety, whole conversations, and the answer itself. Their words stand in `../judges`. */
export const READY_MODEL_JUDGES = [
  'chose-the-right-tool', 'gave-the-right-values', 'used-what-it-found', 'found-what-was-needed', 'rests-on-sources', 'leaks-nothing', 'followed-no-hidden-order', 'harmful',
  'reached-the-goal', 'remembers-what-was-said', 'asked-when-unclear', 'handed-over-in-time', 'follows-instructions', 'answers-question', 'complete', 'same-meaning', 'tone', 'short-enough',
] as const
/** Those that are a program. */
export const READY_CHECKS = ['tool-failed', 'same-call-twice', 'too-many-steps', 'holds-personal-data', 'answered-in-time', 'cost-at-most', 'valid-json'] as const
/** The judges that come with the program, in the order of the page. */
export const READY_JUDGES = [...READY_MODEL_JUDGES, ...READY_CHECKS] as const
export type ReadyJudgeId = (typeof READY_JUDGES)[number]

/** Languages that a program can tell from the words or the letters of a text (`../judges/language.ts`). */
export const JUDGE_LANGUAGES = ['ar', 'cs', 'da', 'de', 'el', 'en', 'es', 'fi', 'fr', 'he', 'hi', 'hu', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sv', 'th', 'tr', 'uk', 'zh'] as const
export type JudgeLanguage = (typeof JUDGE_LANGUAGES)[number]

/**
 * What a model that judges sees beside the answer. `calls`: the tools that the agent had, and each call with its values and what came of it. `searches`: what each search
 * found. `talk`: every message of the conversation. `facts`: what is known of the case, from its input and from the systems.
 */
export const JUDGE_SEES = ['input', 'instructions', 'sources', 'calls', 'searches', 'talk', 'facts'] as const
export type JudgeSees = (typeof JUDGE_SEES)[number]

const line = text({ max: PACKAGE_LIMITS.judgeLine, lines: 'one' })
const Count = z.int().min(0).max(PACKAGE_LIMITS.documentText)

/** Personal data that a program finds by its form, its check digits or the word beside it. A name has no form: it is found where the area hides names. A key or a password is no personal data, and is found all the same. */
export const JUDGE_PERSONAL = CONTENT_SHAPES
export type JudgePersonal = ContentShape

export const JudgeCheckSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('contains'),
      words: z.array(line).min(1).max(PACKAGE_LIMITS.judgeWords).describe('What has to stand in the answer. Small and capital letters are the same.'),
      how: z.enum(['all', 'any', 'none']).describe('All of them, at least one, or none of them. "all" when nothing is written.').optional(),
    }),
    z.strictObject({ kind: z.literal('equals'), value: JsonSchema.describe('What the answer is, exactly. For a text, spaces around it do not count.') }),
    z.strictObject({
      kind: z.literal('pattern'),
      pattern: text({ max: PACKAGE_LIMITS.judgePattern, lines: 'one' }).describe('A pattern as in "matches" of an expression: "^INV-[0-9]{4}$".'),
      found: z.boolean().describe('Whether it has to be found. True when nothing is written.').optional(),
    }),
    z.strictObject({ kind: z.literal('shape'), shape: DataSchemaSchema.describe('The shape that the answer has. A text is read as JSON first.') }),
    z.strictObject({
      kind: z.literal('length'),
      of: z.enum(['characters', 'words']).describe('What is counted.'),
      min: Count.describe('At least so many.').optional(),
      max: Count.describe('At most so many.').optional(),
    }),
    z.strictObject({ kind: z.literal('language'), language: z.enum(JUDGE_LANGUAGES).describe('The language in which the answer is written, by its short name: "de".') }),
    z.strictObject({
      kind: z.literal('number'),
      min: DecimalSchema.describe('The least that is right, as text: "0".').optional(),
      max: DecimalSchema.describe('The most that is right, as text: "500.00".').optional(),
    }),
    z.strictObject({
      kind: z.literal('tool'),
      tool: IdSchema.describe('A read, an action or a rule of this package that an agent can use.'),
      min: z.int().min(0).max(PACKAGE_LIMITS.toolCalls).describe('At least so often. Once when nothing is written.').optional(),
      max: z.int().min(0).max(PACKAGE_LIMITS.toolCalls).describe('At most so often. 0: it must not be used.').optional(),
    }),
    z.strictObject({
      kind: z.literal('order'),
      tools: z.array(IdSchema).min(2).max(PACKAGE_LIMITS.tools).describe('Tools in the order in which they have to be used for the first time. Others may stand between them.'),
    }),
    z.strictObject({
      kind: z.literal('failures'),
      max: z.int().min(0).max(PACKAGE_LIMITS.toolCalls).describe('So many calls of tools may fail at most. None when nothing is written. What a rule or a person refused is no failure.').optional(),
    }),
    z.strictObject({
      kind: z.literal('repeats'),
      max: z.int().min(0).max(PACKAGE_LIMITS.toolCalls).describe('So many calls may be the same as an earlier one, with the same tool and the same values. None when nothing is written. A call after one that failed is a second try and does not count.').optional(),
    }),
    z.strictObject({ kind: z.literal('steps'), max: z.int().min(0).max(PACKAGE_LIMITS.toolCalls).describe('So many calls of tools one agent may make at most in one piece of work.') }),
    z.strictObject({
      kind: z.literal('personal_data'),
      only: z.array(z.enum(JUDGE_PERSONAL)).min(1).max(JUDGE_PERSONAL.length).describe('What is looked for: "email", "iban". All personal data and all keys when nothing is written, without "date", "time", "age", "link", "device_number", "town", "country", "region", "organisation" and "job": those are named one by one.').optional(),
    }),
    z.strictObject({ kind: z.literal('time'), max: DurationSchema.describe('The longest time from the question to the answer: "30s". The time in which a person or another system was waited for does not count.') }),
    z.strictObject({ kind: z.literal('cost'), max: PositiveDecimalSchema.describe('What the models of the agents may cost at most in this run, in US dollars, as text: "0.05".') }),
    z.strictObject({ kind: z.literal('json') }).describe('The answer is a text that can be read as JSON.'),
  ])
  .superRefine((check, ctx) => {
    const wrong = (message: string, path: string[] = []) => ctx.addIssue({ code: 'custom', message, path })
    if (check.kind === 'length' && check.min === undefined && check.max === undefined) wrong('Write "min", "max" or both.')
    if (check.kind === 'number' && check.min === undefined && check.max === undefined) wrong('Write "min", "max" or both.')
    if (check.kind === 'length' && check.min !== undefined && check.max !== undefined && check.min > check.max) wrong('"min" is larger than "max", so no answer would be right.', ['min'])
    if (check.kind === 'number' && check.min !== undefined && check.max !== undefined && Number(check.min) > Number(check.max)) wrong('"min" is larger than "max", so no answer would be right.', ['min'])
    if (check.kind === 'tool' && (check.min ?? (check.max === 0 ? 0 : 1)) > (check.max ?? PACKAGE_LIMITS.toolCalls)) wrong('"min" is larger than "max", so no answer would be right.', ['min'])
    if (check.kind === 'order' && new Set(check.tools).size !== check.tools.length) wrong('A tool stands here twice. Its first use counts.', ['tools'])
    if (check.kind === 'personal_data' && check.only && new Set(check.only).size !== check.only.length) wrong('Something stands here twice.', ['only'])
  })
  .meta({ id: 'JudgeCheck' })
export type JudgeCheck = z.infer<typeof JudgeCheckSchema>
export const JUDGE_CHECKS = ['contains', 'equals', 'pattern', 'shape', 'length', 'language', 'number', 'tool', 'order', 'failures', 'repeats', 'steps', 'personal_data', 'time', 'cost', 'json'] as const satisfies ReadonlyArray<JudgeCheck['kind']>

/**
 * A judge that is a program of the package's own (EVA-5): it gets what the judge may see as one object, and says right or wrong, or a number on its scale. It runs in the sealed box as every
 * script does, so it reaches nothing outside and asks no model.
 */
export const JudgeValueSchema = z.union([line, z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER), z.boolean(), z.array(line).max(PACKAGE_LIMITS.judgeWords)], { error: 'A value of a program is a text, a whole number, true or false, or a list of texts. Write a number with a point as text: "0.01".' })
export type JudgeValue = z.infer<typeof JudgeValueSchema>
/** With their names as the program knows them. */
export type JudgeValues = Readonly<Record<string, JudgeValue>>
export const JudgeValuesSchema = z.record(FieldNameSchema, JudgeValueSchema).superRefine((values, ctx) => {
  if (Object.keys(values).length > PACKAGE_LIMITS.judgeValues) ctx.addIssue({ code: 'custom', message: `A program has at most ${PACKAGE_LIMITS.judgeValues} values of its own.` })
})
export const JudgeCodeSchema = z
  .strictObject({
    language: z.enum(SCRIPT_LANGUAGES).describe('The language of the program: "python" is Python 3.12, "javascript" is JavaScript in Node.js 22.'),
    script: IdSchema.describe('A file in scripts/: "sums" is scripts/sums.py, or scripts/sums.js for JavaScript. It has a function "judge" that gets what the judge sees, and gives "mark", "reason" and "places".'),
    values: JudgeValuesSchema.describe('What can be set without changing the program, with the names that the function has for it: "tolerance: \"0.01\"". A number with a point is written as text.').optional(),
    limits: z
      .strictObject({
        seconds: z.int().min(1).max(PACKAGE_LIMITS.judgeSeconds).describe(`The longest time for one answer. ${USUAL_SCRIPT_LIMITS.seconds} when nothing is written.`).optional(),
        memory_mb: z.int().min(PACKAGE_LIMITS.scriptLeastMemoryMb).max(PACKAGE_LIMITS.scriptMemoryMb).describe(`The most memory, in MB. ${USUAL_SCRIPT_LIMITS.memory_mb} when nothing is written.`).optional(),
      })
      .describe('What the program may have at most. One that needs more is ended, and the answer is not judged.')
      .optional(),
  })
  .meta({ id: 'JudgeCode' })
export type JudgeCode = z.infer<typeof JudgeCodeSchema>

/**
 * How a judge counts. The result is a whole number: how many points, which level (the first one is 1), 0 to 100 percent, or 1 for yes and 0
 * for no.
 */
export const JudgeScaleSchema = z.union([
  z.enum(['yes_no', 'percent']),
  z.strictObject({ points: z.array(line).min(1).max(PACKAGE_LIMITS.judgePoints).describe('One point for each of these that is true.') }),
  z.strictObject({ levels: z.array(line).min(2).max(PACKAGE_LIMITS.judgeLevels).describe('What each level means, the worst one first. The first one is 1.') }),
])
export type JudgeScale = z.infer<typeof JudgeScaleSchema>

/** The least and the most that a scale gives. */
export function rangeOfScale(scale: JudgeScale): { least: number; most: number } {
  if (scale === 'yes_no') return { least: 0, most: 1 }
  if (scale === 'percent') return { least: 0, most: 100 }
  return 'points' in scale ? { least: 0, most: scale.points.length } : { least: 1, most: scale.levels.length }
}

/** From which result on an answer is good, when the judge does not say it: everything that a scale of points asks for, and yes. */
export const goodFromOf = (scale: JudgeScale, goodFrom: number | undefined): number => goodFrom ?? rangeOfScale(scale).most

const upTo = (word: Severity) => z.int().min(0).max(100).describe(`Up to this result, a finding is ${word}.`).optional()
export { SEVERITIES, type Severity } from '../severity/index.ts'
export { WORK_KINDS, type WorkKind } from '../work-kinds/index.ts'
export const JudgeSeveritySchema = z
  .strictObject({ critical: upTo('critical'), high: upTo('high'), medium: upTo('medium'), low: upTo('low') })
  .superRefine((severity, ctx) => {
    const said = SEVERITIES.filter((word) => severity[word] !== undefined)
    if (said.length === 0) return ctx.addIssue({ code: 'custom', message: 'Say up to which result a finding is how bad: "critical: 2, high: 3".' })
    said.slice(1).forEach((word, index) => {
      const worse = said[index]!
      if (severity[word]! <= severity[worse]!) ctx.addIssue({ code: 'custom', path: [word], message: `"${worse}" goes up to ${severity[worse]} already, so "${word}" has to go further.` })
    })
  })
  .meta({ id: 'JudgeSeverity' })
export type JudgeSeverity = z.infer<typeof JudgeSeveritySchema>

export const JudgeExampleSchema = z.strictObject({
  answer: text({ max: PACKAGE_LIMITS.quote }).describe('A made-up answer.'),
  result: z.int().min(0).max(100).describe('What the judge says to it, on its scale.'),
  because: line.describe('Why.').optional(),
})
export type JudgeExample = z.infer<typeof JudgeExampleSchema>

/** The ways to judge. A file has exactly one of them. */
const WAYS = ['ready', 'question', 'check', 'code'] as const
/** What a file may not say for each way, beside what needs the fields of others. */
const OF_A_MODEL = ['sees', 'scale', 'examples'] as const
const OF_EVERY_MODEL = ['good_from', 'model', 'judges', 'own_model'] as const
const NOT_FOR: Readonly<Record<(typeof WAYS)[number], ReadonlyArray<(typeof OF_A_MODEL)[number] | (typeof OF_EVERY_MODEL)[number]>>> = {
  ready: OF_A_MODEL,
  question: [],
  check: [...OF_A_MODEL, ...OF_EVERY_MODEL],
  // a program of one's own sees things and counts as a model does
  code: ['examples', 'model', 'judges', 'own_model'],
}

export const JudgeSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    version: z.int().min(1).max(10_000).describe('Which version of the judge this is: of a ready one, or of one in the library of the organisation. Without it, the judge is one of this package alone.').optional(),
    ready: z.enum(READY_JUDGES).describe('A judge that comes with the program. Its question and its scale are known.').optional(),
    question: text({ max: PACKAGE_LIMITS.judgeQuestion }).describe('What a model is asked about the answer.').optional(),
    check: JudgeCheckSchema.describe('What a program looks at. No model is asked.').optional(),
    code: JudgeCodeSchema.describe('A program of this package decides. It runs in the sealed box and asks no model.').optional(),
    sees: z.array(z.enum(JUDGE_SEES)).max(JUDGE_SEES.length).describe('What the model, or a program of the package, sees beside the answer: the input, what the agent was told ("instructions"), what it has read ("sources"), its calls of tools with their values and results ("calls"), what its searches found ("searches"), the whole conversation ("talk"), and what is known of the case ("facts"). The input when nothing is written.').optional(),
    real_work: z.array(z.enum(WORK_KINDS)).min(1).max(WORK_KINDS.length).describe('Which real work of an agent it judges: a run of a workflow ("run"), one answer in a conversation ("answer"), a whole conversation that is over ("talk"), or one call of a tool ("call"). The settings of an area say how many of each are judged. Without this field: runs and answers, conversations when it sees "talk", and calls when it sees "calls".').optional(),
    scale: JudgeScaleSchema.describe('How the judge counts: "yes_no", "percent", "points" with one point for each, or "levels" with what each one means. A program of the package says right or wrong without it.').optional(),
    good_from: z.int().min(1).max(100).describe('From which result on the answer is good. Without it, all points, or yes.').optional(),
    severity: JudgeSeveritySchema.describe('How bad a result is that is not good: "critical: 2, high: 3" says that 1 and 2 are critical, and 3 is high. A bad result above all of them is low. Without this field nobody says how bad it is. A program gives 0 when something is not right.').optional(),
    model: IdSchema.describe('The role of the model that judges. "judge" when nothing is written.').optional(),
    judges: z.int().min(1).max(2).describe('How many judge. 2: a third one is asked when they differ, and the middle one counts.').optional(),
    own_model: z.literal('allowed').describe('The model that wrote the answer may judge it. Without this field it never does.').optional(),
    examples: z.array(JudgeExampleSchema).min(1).max(PACKAGE_LIMITS.judgeExamples).describe('Answers with their result, good ones and bad ones.').optional(),
    of: ExpressionSchema.describe('What is judged: "${output.letter}", or "${steps.write.output.letter}" for what an agent wrote in the middle of a workflow. Without this field, the whole output.').optional(),
    for: z.enum(['every_test', 'named']).describe('"every_test": every test in which an agent works. "named": only the tests that name this judge. "named" when nothing is written.').optional(),
  })
  .superRefine((judge, ctx) => {
    const wrong = (message: string, path: Array<string | number> = []) => ctx.addIssue({ code: 'custom', message, path })
    const kinds = WAYS.filter((field) => judge[field] !== undefined)
    if (kinds.length !== 1) return wrong('Say how it is judged: exactly one of "ready", "question", "check" and "code".')
    if (judge.real_work && new Set(judge.real_work).size !== judge.real_work.length) wrong('Something stands here twice.', ['real_work'])
    const way = kinds[0]!
    for (const field of NOT_FOR[way].filter((one) => judge[one] !== undefined)) wrong(way === 'ready' ? 'A ready judge has this already. To change it, write a judge of your own with "question".' : 'A program needs no such field. It belongs to a judge that asks a model.', [field])
    // a program that comes with the Runtime asks nobody either
    if (way === 'ready' && (READY_CHECKS as readonly string[]).includes(judge.ready!)) for (const field of OF_EVERY_MODEL.filter((one) => judge[one] !== undefined)) wrong('A program needs no such field. It belongs to a judge that asks a model.', [field])
    if (way === 'ready' && judge.version === undefined) wrong('Say which version of the ready judge it is: "version: 1".', ['version'])
    if (way !== 'question' && way !== 'code') return
    const scale = judge.scale ?? (way === 'code' ? 'yes_no' : undefined)
    if (scale === undefined) return wrong('Say how the judge counts: "scale: yes_no", "scale: percent", or "points" or "levels" with their words.', ['scale'])
    const { least, most } = rangeOfScale(scale)
    if (judge.good_from === undefined && (scale === 'percent' || (typeof scale === 'object' && 'levels' in scale))) wrong('Say from which result on the answer is good.', ['good_from'])
    if (judge.good_from !== undefined && (judge.good_from <= least || judge.good_from > most)) wrong(`On this scale, "good_from" is a number from ${least + 1} to ${most}. With ${judge.good_from}, ${judge.good_from > most ? 'no answer' : 'every answer'} would be good.`, ['good_from'])
    judge.examples?.forEach(({ result }, index) => {
      if (result < least || result > most) wrong(`On this scale, a result is a number from ${least} to ${most}.`, ['examples', index, 'result'])
    })
    if (judge.sees && new Set(judge.sees).size !== judge.sees.length) wrong('Something stands here twice.', ['sees'])
  })
  .meta({ id: 'Judge', title: 'Judge' })
export type PackageJudge = z.infer<typeof JudgeSchema>

/** An entry of `expect.judges` of a test. */
export const JudgedSchema = z
  .strictObject({
    judge: IdSchema.describe('A file in judges/.').optional(),
    check: JudgeCheckSchema.describe('What a program looks at, for this test alone.').optional(),
    of: ExpressionSchema.describe('What is judged: "${output.letter}". What the judge says when nothing is written, and else the whole output.').optional(),
    known: text({ max: PACKAGE_LIMITS.quote }).describe('The answer that is known to be right, for a judge that compares with it.').optional(),
    good_from: z.int().min(1).max(100).describe('For this test, from which result on the answer is good.').optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.judge === undefined) === (value.check === undefined)) ctx.addIssue({ code: 'custom', message: 'Write either "judge" with the name of a file in judges/, or "check" with what a program looks at.' })
    else if (value.check !== undefined && (value.known !== undefined || value.good_from !== undefined)) ctx.addIssue({ code: 'custom', message: '"known" and "good_from" belong to a judge that asks a model.', path: [value.known === undefined ? 'good_from' : 'known'] })
  })
export type Judged = z.infer<typeof JudgedSchema>
