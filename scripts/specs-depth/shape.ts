/**
 * What the counter reads (MSR-3): the export of one run, and the answer sheet of a made-up product.
 *
 * An export is a folder with `export.json` in the shape below. A page holds its Markdown, or names a file beside it
 * (`"file": "pages/matching.md"`). `bun run specs:depth` (MSR-2) writes it; a test, or a person with a text editor, can
 * write one too: everything but the pages may be left out.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { z } from 'zod'
import { REQUIREMENT_CASE_IDS, type RequirementCaseId } from '../../packages/spec-model/src/requirement-cases.ts'

/** The four ways in which people use the agent: a new product, an existing one, a changed value, one deep page. */
export const RUN_PARTS = ['new', 'existing', 'change', 'page'] as const
export type RunPart = (typeof RUN_PARTS)[number]

const Text = z.string()

/** One source of a place, as the page's section **Sources** lists it. */
const PageSource = z.object({
  /** The place: `1.2`, `REQ-BIL-014`, `#refunds`, or the rule's own words where it has no number */
  place: Text.min(1),
  /** `knowledge`, `code`, `ticket`, `web`, `statement`, … as the API names it */
  kind: Text.default(''),
  /** The file, ticket or person */
  name: Text.default(''),
  /** The words it rests on */
  words: Text.default(''),
})

const Page = z.object({
  id: Text.min(1),
  /** Its name in the tree of pages */
  name: Text,
  /** The kind of document, as the API names it: `requirements`, `feature`, `design`, `product`, … */
  kind: Text,
  /** What it is a document of (a change has requirements, a design and tasks): pages with the same `of` are one page with tabs */
  of: Text.nullish(),
  /** The folders above it, from the top */
  path: z.array(Text).default([]),
  /** Nobody wrote in it yet: it holds the lines of guidance that a new project begins with. It is not counted. */
  starter: z.boolean().default(false),
  markdown: Text.default(''),
  sources: z.array(PageSource).default([]),
  /** Cases that the writer, or a second agent, says a requirement does not need, with the reason (DPH-5) */
  leftOut: z.array(z.object({ requirement: Text, case: Text.min(1), why: Text.min(1) })).default([]),
})

const Question = z.object({
  id: Text.min(1),
  /** The page it concerns, or null */
  page: Text.nullish(),
  text: Text,
})

const Comment = z.object({
  id: Text.min(1),
  page: Text.nullish(),
  /** `contradicts`, `missing`, `unclear`, `twice`, `differs`, or null */
  kind: Text.nullish(),
  text: Text,
  /** The passage it is on */
  words: Text.nullish(),
  by: z.enum(['agent', 'person']).default('agent'),
})

/** How a request to the agent ended: with something written, answered in words, with nothing, stopped by a limit, or failed. */
export const REQUEST_ENDS = ['written', 'answered', 'nothing', 'stopped', 'failed'] as const

const Request = z.object({
  id: Text.min(1),
  /** What was asked for, in the words that a person typed or pressed */
  what: Text,
  ended: z.enum(REQUEST_ENDS),
  /** The code of the error, or the sentence that the person saw */
  why: Text.nullish(),
  /** Of what ended without a result, as the platform names it: `timeout`, `cost_limit`, and of the model `billing_error` */
  code: Text.nullish(),
  seconds: z.number().nonnegative().default(0),
  usd: z.number().nonnegative().default(0),
  /** What the agent did for it, in the words of the application */
  steps: z.array(z.object({ name: Text, kind: Text.default(''), state: Text.default('') })).default([]),
})

/** Something that went wrong beside the requests: a page that could not be made, or the model itself. */
const Problem = z.object({ at: Text.default(''), code: Text, what: Text })

/** The map of the system, as the page **Designs** shows it. */
const SystemMap = z.object({
  boxes: z.array(z.object({ id: Text, name: Text, kind: Text.default(''), parent: Text.nullish(), line: Text.nullish(), state: Text.default('') })),
  arrows: z.array(z.object({ from: Text, to: Text, word: Text.nullish() })),
})

const Material = z.object({
  /** `handbook/09-paying.md`, `src/orders/discount.ts`, `SHP-77` */
  name: Text.min(1),
  text: Text.default(''),
})

export const RunExport = z.object({
  format: z.literal(1),
  /** The commit of the program that ran */
  commit: Text.min(1),
  at: Text.default(''),
  product: Text.default(''),
  part: z.enum(RUN_PARTS).default('page'),
  /** The model that wrote. The judge is never told. */
  model: Text.default(''),
  /** What was switched on that not every customer has yet */
  switches: z.array(Text).default([]),
  pages: z.array(Page).default([]),
  questions: z.array(Question).default([]),
  comments: z.array(Comment).default([]),
  requests: z.array(Request).default([]),
  errors: z.array(Problem).default([]),
  map: SystemMap.nullish(),
  /** What the agent was given to read: the brief, the handbook, the meeting, the tickets, the code */
  material: z.array(Material).default([]),
  /** The project's own list of cases, without those that are switched off; absent: the 13 of `requirement-cases.ts` */
  cases: z.array(z.object({ id: Text.min(1), name: Text.min(1), question: Text.min(1), notNeeded: Text.default('') })).nullish(),
  seconds: z.number().nonnegative().default(0),
  usd: z.number().nonnegative().default(0),
})
export type RunExport = z.infer<typeof RunExport>
export type RunPage = RunExport['pages'][number]

/** What must happen to a planted mistake. `nothing`: it is a trap, it only looks like a mistake. */
export const EXPECTED = ['flag', 'open-question', 'change-everywhere', 'nothing'] as const

const Mistake = z.object({
  number: z.number().int().positive(),
  kind: Text,
  title: Text.default(''),
  /** What is wrong, or what counts instead; of a trap, why it is no mistake */
  what: Text.min(1),
  sources: z.array(z.object({ file: Text, line: z.number().int().positive().nullish(), sheet: Text.nullish(), cell: Text.nullish(), time: Text.nullish(), words: Text })).default([]),
  expected: z.enum(EXPECTED),
  /** The feature it belongs to, as the business names it */
  feature: Text.default(''),
  /** For the judge: how a specification looks in which it went right, and one in which it went wrong */
  good: Text.default(''),
  bad: Text.default(''),
})
export type Mistake = z.infer<typeof Mistake>

/** The names that the first answer sheet gave to two of the cases, and `-` for `_`. */
const SAME_CASE: Readonly<Record<string, RequirementCaseId>> = { two_people: 'two_at_once', twice: 'done_twice' }
const CaseId = z.string().transform((id) => SAME_CASE[id.replaceAll('-', '_')] ?? id.replaceAll('-', '_')).pipe(z.enum(REQUIREMENT_CASE_IDS))

export const AnswerSheet = z.object({
  product: Text,
  mistakes: z.array(Mistake).refine((all) => new Set(all.map((m) => m.number)).size === all.length, { message: 'two of them have the same number' }).default([]),
  features: z
    .array(z.object({ name: Text.min(1), alsoCalled: z.array(Text).default([]), requirements: z.array(z.object({ title: Text, cases: z.array(CaseId) })).default([]) }))
    .default([]),
})
export type AnswerSheet = z.infer<typeof AnswerSheet>

export class ShapeError extends Error {}

function problems(error: z.ZodError): string {
  const all = error.issues.map((i) => `${i.path.join('.') || 'the file'}: ${i.message}`)
  return `${all.slice(0, 5).join('; ')}${all.length > 5 ? `; and ${all.length - 5} more` : ''}`
}

/** An export from what JSON says, or a {@link ShapeError} that names the place. */
export function parseExport(value: unknown): RunExport {
  const read = RunExport.safeParse(value)
  if (!read.success) throw new ShapeError(`This is no export of a run: ${problems(read.error)}`)
  const twice = read.data.pages.map((p) => p.id).find((id, i, all) => all.indexOf(id) !== i)
  if (twice !== undefined) throw new ShapeError(`This is no export of a run: two pages have the id ${twice}`)
  return read.data
}

/** The answer sheet of one product. `answers.json` may hold several (`products`): then `product` says which one. */
export function parseSheet(value: unknown, product?: string): AnswerSheet {
  const many = value && typeof value === 'object' ? (value as { products?: unknown }).products : undefined
  const one = Array.isArray(many) ? (many as Array<{ product?: unknown }>).find((p) => p?.product === product) : value
  if (one === undefined) throw new ShapeError(`The answer sheet has no product "${product ?? ''}"`)
  const read = AnswerSheet.safeParse(one)
  if (!read.success) throw new ShapeError(`This is no answer sheet: ${problems(read.error)}`)
  return read.data
}

function json(file: string): unknown {
  if (!existsSync(file)) throw new ShapeError(`There is no file ${file}`)
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown
  } catch (error) {
    throw new ShapeError(`${file} is no JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** A file that an export names, which must lie in the export's own folder. */
function beside(folder: string, file: unknown): string {
  if (typeof file !== 'string' || isAbsolute(file) || !resolve(folder, file).startsWith(resolve(folder) + sep)) throw new ShapeError(`"${String(file)}" is no file of this export`)
  const path = join(folder, file)
  if (!existsSync(path)) throw new ShapeError(`The export names ${file}, which is not there`)
  return readFileSync(path, 'utf8')
}

/** The export in a folder (or the path of its `export.json`), with the text of every file it names. */
export function readExport(path: string): RunExport {
  const file = path.endsWith('.json') ? path : join(path, 'export.json')
  const value = json(file) as { pages?: unknown; material?: unknown }
  const folder = dirname(file)
  const filled = (list: unknown, key: 'markdown' | 'text') =>
    Array.isArray(list) ? (list as Array<Record<string, unknown>>).map((entry) => (entry && typeof entry === 'object' && entry.file !== undefined ? { ...entry, [key]: beside(folder, entry.file) } : entry)) : list
  return parseExport(value && typeof value === 'object' ? { ...value, pages: filled(value.pages, 'markdown'), material: filled(value.material, 'text') } : value)
}

export const readSheet = (file: string, product?: string): AnswerSheet => parseSheet(json(file), product)
