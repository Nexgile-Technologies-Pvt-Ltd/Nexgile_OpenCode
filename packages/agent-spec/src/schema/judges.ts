/**
 * `judges/<id>.yaml`: what decides whether an answer is good, beside what the business systems show (QUA-1, docs/agents/judges.md).
 *
 * A judge asks a model a question about the answer, or a program looks at it (`check`). It is one of the ready ones (`ready`), one of the
 * library of the organisation (`version` says which), or one of this package alone. A test names it in `expect.judges`; with
 * `for: every_test` it judges every test in which an agent has worked.
 */
import { z } from 'zod'
import { DataSchemaSchema } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, IdSchema, TitleSchema, text } from './text.ts'
import { DecimalSchema, ExpressionSchema, JsonSchema } from './values.ts'

/** The judges that come with the program, in the order of the page. Their words stand in `../judges/ready.ts`. */
export const READY_JUDGES = ['follows-instructions', 'rests-on-sources', 'answers-question', 'tone', 'same-meaning', 'complete', 'harmful'] as const
export type ReadyJudgeId = (typeof READY_JUDGES)[number]

/** Languages that a program can tell from the words or the letters of a text (`../judges/language.ts`). */
export const JUDGE_LANGUAGES = ['ar', 'cs', 'da', 'de', 'el', 'en', 'es', 'fi', 'fr', 'he', 'hi', 'hu', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sv', 'th', 'tr', 'uk', 'zh'] as const
export type JudgeLanguage = (typeof JUDGE_LANGUAGES)[number]

/** What a model that judges sees beside the answer. */
export const JUDGE_SEES = ['input', 'instructions', 'sources'] as const
export type JudgeSees = (typeof JUDGE_SEES)[number]

const line = text({ max: PACKAGE_LIMITS.judgeLine, lines: 'one' })
const Count = z.int().min(0).max(PACKAGE_LIMITS.documentText)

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
  ])
  .superRefine((check, ctx) => {
    const wrong = (message: string, path: string[] = []) => ctx.addIssue({ code: 'custom', message, path })
    if (check.kind === 'length' && check.min === undefined && check.max === undefined) wrong('Write "min", "max" or both.')
    if (check.kind === 'number' && check.min === undefined && check.max === undefined) wrong('Write "min", "max" or both.')
    if (check.kind === 'length' && check.min !== undefined && check.max !== undefined && check.min > check.max) wrong('"min" is larger than "max", so no answer would be right.', ['min'])
    if (check.kind === 'number' && check.min !== undefined && check.max !== undefined && Number(check.min) > Number(check.max)) wrong('"min" is larger than "max", so no answer would be right.', ['min'])
    if (check.kind === 'tool' && (check.min ?? (check.max === 0 ? 0 : 1)) > (check.max ?? PACKAGE_LIMITS.toolCalls)) wrong('"min" is larger than "max", so no answer would be right.', ['min'])
    if (check.kind === 'order' && new Set(check.tools).size !== check.tools.length) wrong('A tool stands here twice. Its first use counts.', ['tools'])
  })
  .meta({ id: 'JudgeCheck' })
export type JudgeCheck = z.infer<typeof JudgeCheckSchema>
export const JUDGE_CHECKS = ['contains', 'equals', 'pattern', 'shape', 'length', 'language', 'number', 'tool', 'order'] as const satisfies ReadonlyArray<JudgeCheck['kind']>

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

export const JudgeExampleSchema = z.strictObject({
  answer: text({ max: PACKAGE_LIMITS.quote }).describe('A made-up answer.'),
  result: z.int().min(0).max(100).describe('What the judge says to it, on its scale.'),
  because: line.describe('Why.').optional(),
})
export type JudgeExample = z.infer<typeof JudgeExampleSchema>

const OF_A_MODEL = ['sees', 'scale', 'examples'] as const
const OF_EVERY_MODEL = ['good_from', 'model', 'judges', 'own_model'] as const

export const JudgeSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    version: z.int().min(1).max(10_000).describe('Which version of the judge this is: of a ready one, or of one in the library of the organisation. Without it, the judge is one of this package alone.').optional(),
    ready: z.enum(READY_JUDGES).describe('A judge that comes with the program. Its question and its scale are known.').optional(),
    question: text({ max: PACKAGE_LIMITS.judgeQuestion }).describe('What a model is asked about the answer.').optional(),
    check: JudgeCheckSchema.describe('What a program looks at. No model is asked.').optional(),
    sees: z.array(z.enum(JUDGE_SEES)).max(JUDGE_SEES.length).describe('What the model sees beside the answer: the input, what the agent was told, and what it has read. The input when nothing is written.').optional(),
    scale: JudgeScaleSchema.describe('How the judge counts: "yes_no", "percent", "points" with one point for each, or "levels" with what each one means.').optional(),
    good_from: z.int().min(1).max(100).describe('From which result on the answer is good. Without it, all points, or yes.').optional(),
    model: IdSchema.describe('The role of the model that judges. "judge" when nothing is written.').optional(),
    judges: z.int().min(1).max(2).describe('How many judge. 2: a third one is asked when they differ, and the middle one counts.').optional(),
    own_model: z.literal('allowed').describe('The model that wrote the answer may judge it. Without this field it never does.').optional(),
    examples: z.array(JudgeExampleSchema).min(1).max(PACKAGE_LIMITS.judgeExamples).describe('Answers with their result, good ones and bad ones.').optional(),
    of: ExpressionSchema.describe('What is judged: "${output.letter}", or "${steps.write.output.letter}" for what an agent wrote in the middle of a workflow. Without this field, the whole output.').optional(),
    for: z.enum(['every_test', 'named']).describe('"every_test": every test in which an agent works. "named": only the tests that name this judge. "named" when nothing is written.').optional(),
  })
  .superRefine((judge, ctx) => {
    const wrong = (message: string, path: Array<string | number> = []) => ctx.addIssue({ code: 'custom', message, path })
    const kinds = (['ready', 'question', 'check'] as const).filter((field) => judge[field] !== undefined)
    if (kinds.length !== 1) return wrong('Say how it is judged: exactly one of "ready", "question" and "check".')
    const known = kinds[0] === 'question' ? [] : [...OF_A_MODEL, ...(kinds[0] === 'check' ? OF_EVERY_MODEL : [])].filter((field) => judge[field] !== undefined)
    for (const field of known) wrong(kinds[0] === 'check' ? 'A program needs no such field. It belongs to a judge that asks a model.' : 'A ready judge has this already. To change it, write a judge of your own with "question".', [field])
    if (kinds[0] === 'ready' && judge.version === undefined) wrong('Say which version of the ready judge it is: "version: 1".', ['version'])
    if (kinds[0] !== 'question') return
    const { scale } = judge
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
