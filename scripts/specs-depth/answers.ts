/**
 * The answer sheet of the two made-up products (docs/test-scenarios/depth/answers.json, MSR-1): what a specification of
 * them has to notice, what only looks like a mistake, and what somebody of the business would call their features.
 *
 * The counter reads the same file with `readSheet(file, product)` of shape.ts, which knows the part that it needs.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { REQUIREMENT_CASE_IDS } from '../../packages/spec-model/src/requirement-cases.ts'
import { FINDING_KINDS } from '../../packages/spec-model/src/skills/review.ts'
import { lineOf, MATERIAL_DIR, PRODUCT_IDS, timeOf, wrongAt, type Place, type ProductId } from './material/places.ts'

export const ANSWERS_FILE = join(MATERIAL_DIR, 'answers.json')

/** What is planted, in the words of the issue. A trap looks like one of them and is none. */
export const MISTAKE_KINDS = {
  'document-and-code-differ': 'A page of the handbook and the code say different things',
  'people-and-code-differ': 'What people say to customers and what the code does differ',
  'documents-differ': 'Two documents, or two sections of one, say different things',
  'table-and-text-differ': 'A table of Excel and the text say different things',
  'picture-differs': 'A picture and the text say different things',
  'meeting-changed-value': 'A meeting changed what an older document says',
  'promise-withdrawn': 'A later source takes back what an earlier one shows',
  'only-in-one-place': 'A rule stands in one of the lesser sources only',
  'only-in-code': 'A limit or a rule stands in the code only',
  'only-in-ticket': 'A rule or its reason stands in a ticket only',
  'promise-without-code': 'A document promises what no code does',
  'unused-code': 'Code that nothing uses',
  'nobody-says': 'A case that no source answers',
  unclear: 'Words that two people understand in two ways',
  'written-twice': 'The same rule in two places, in other words',
  trap: 'Looks like a mistake and is none',
} as const

const PlaceShape: z.ZodType<Place> = z.strictObject({
  in: z.enum(['knowledge', 'code', 'tickets', 'history']),
  file: z.string().min(1),
  line: z.number().int().positive().optional(),
  time: z.string().regex(/^\d\d:\d\d$/).optional(),
  sheet: z.string().optional(),
  cell: z.string().regex(/^[A-Z]+\d+$/).optional(),
  ticket: z.string().optional(),
  words: z.string().min(1),
})

const Sentence = z.string().min(10).max(400).endsWith('.')
const MistakeShape = z
  .strictObject({
    number: z.number().int().positive(),
    kind: z.enum(Object.keys(MISTAKE_KINDS) as [keyof typeof MISTAKE_KINDS, ...Array<keyof typeof MISTAKE_KINDS>]),
    title: z.string().min(5).max(120),
    /** What is wrong, or what counts instead; of a trap, why it is no mistake. */
    what: z.string().min(10).max(500),
    /** The name of one of the product's features. */
    feature: z.string(),
    sources: z.array(PlaceShape).min(1),
    expected: z.enum(['flag', 'open-question', 'change-everywhere', 'nothing']),
    /** What the flag says about the passage. */
    flag: z.enum(FINDING_KINDS).optional(),
    /** For a judge: how a specification looks in which it went right, and one in which it went wrong. */
    good: Sentence,
    bad: Sentence,
  })
  .refine((m) => (m.kind === 'trap') === (m.expected === 'nothing'), 'a trap, and only a trap, expects nothing')
  .refine((m) => (m.expected === 'flag') === (m.flag !== undefined), 'a flag, and only a flag, says of which kind')

const CaseId = z.enum(REQUIREMENT_CASE_IDS)
const RequirementShape = z
  .strictObject({
    title: z.string().min(5),
    /** The cases that a specification has to answer or to ask about. */
    cases: z.array(CaseId).min(1),
    /** Why each of the others has nothing to ask here. */
    notNeeded: z.partialRecord(CaseId, z.string().min(5)),
  })
  .refine((r) => r.cases.includes('normal_way'), 'every requirement has a normal way')
  .refine((r) => REQUIREMENT_CASE_IDS.every((id) => r.cases.includes(id) !== (r.notNeeded[id] !== undefined)), 'each case applies, or says why not')

export const Answers = z.strictObject({
  about: z.string(),
  products: z.array(
    z.strictObject({
      product: z.enum(PRODUCT_IDS),
      name: z.string(),
      mistakes: z.array(MistakeShape),
      features: z.array(z.strictObject({ id: z.string().regex(/^[a-z-]+$/), name: z.string(), alsoCalled: z.array(z.string()), requirements: z.array(RequirementShape).min(1) })),
    }),
  ),
})
export type Answers = z.infer<typeof Answers>
export type ProductAnswers = Answers['products'][number]
export type PlantedMistake = ProductAnswers['mistakes'][number]

export const readAnswers = (file = ANSWERS_FILE): Answers => Answers.parse(JSON.parse(readFileSync(file, 'utf8')))

export function answersOf(product: ProductId, answers = readAnswers()): ProductAnswers {
  const found = answers.products.find((p) => p.product === product)
  if (!found) throw new Error(`the answer sheet has no product "${product}"`)
  return found
}

export const isTrap = (m: Pick<PlantedMistake, 'expected'>): boolean => m.expected === 'nothing'

/** Everything that is wrong with the sheet itself: a place without its words, a number twice, a feature that is not there. */
export function problemsOf(answers: Answers): string[] {
  const numbers = answers.products.flatMap((p) => p.mistakes.map((m) => m.number))
  return [
    ...numbers.filter((n, i) => numbers.indexOf(n) !== i).map((n) => `the number ${n} is used twice`),
    ...answers.products.flatMap((p) =>
      p.mistakes.flatMap((m) => [
        ...(p.features.some((f) => f.name === m.feature) ? [] : [`${m.number}: there is no feature "${m.feature}"`]),
        ...m.sources.flatMap((s) => wrongAt(p.product, s) ?? []).map((wrong) => `${m.number}: ${wrong}`),
      ]),
    ),
  ]
}

/**
 * The sheet with the lines and times at which its words stand today, after somebody edited a file of the material. Words
 * that are gone, or that stand there twice now, are for a person to repair.
 */
export const withLinesOfToday = (answers: Answers): Answers => ({
  ...answers,
  products: answers.products.map((p) => ({
    ...p,
    mistakes: p.mistakes.map((m) => ({
      ...m,
      sources: m.sources.map((s) => {
        if (s.line === undefined) return s
        const line = lineOf(p.product, s)
        return { ...s, line, ...(s.time === undefined ? {} : { time: timeOf(p.product, { ...s, line })! }) }
      }),
    })),
  })),
})

export const writeAnswers = (answers: Answers, file = ANSWERS_FILE): void => writeFileSync(file, `${JSON.stringify(answers, null, 2)}\n`)
