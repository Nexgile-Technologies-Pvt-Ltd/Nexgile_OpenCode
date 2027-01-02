/**
 * `workflows/<id>.yaml`: how a case is worked on, step by step.
 *
 * What the words mean, for everything that reads a workflow (the picture, the check, the Runtime):
 *
 * - **Order.** A step begins when all steps in `after` are finished. A step without `after` begins after the step that stands before it
 *   in the same list, so a list is a sequence; `after: []` begins at once. `after` names steps of the same list. `stepsBefore` answers it
 *   for each step.
 * - **`when`.** False: the step is skipped. Skipped is finished, and its output is missing.
 * - **Steps inside steps.** `choose`, `parallel`, `each` and `repeat` hold lists of their own. An id is there once in the whole workflow.
 *   What is inside `each` and `repeat` can be used outside only through their `output`, because it is there many times.
 * - **`on_failure`.** What happens when a step has failed for good (after its attempts, a refusal of the gateway, or an approval that
 *   nobody gave). Without it, the run stops as failed. PKG-4 asks for it at every action.
 */
import { z } from 'zod'
import { INFORMATION_CLASSES } from '../classes/schemes.ts'
import { CONTENT_SHAPES, type ContentShape } from '../content-rules/words.ts'
import { FIELD_LIMITS } from '../documents/fields.ts'
import { LANGUAGE_NAMES } from '../expr/languages.ts'
import { type AskMail, endBeforeDeadline, mailForOutside, NeverBySchema, type Outside, QuestionMailSchema, QuestionOutsideSchema, yesInForm } from './asks.ts'
import { checkData } from './data-check.ts'
import { ObjectDataSchema, DataSchemaSchema, type DataSchema, type ObjectData } from './data.ts'
import { type Calculate, CalculateSchema, ToolRefSchema } from './agents.ts'
import { AppVersionSchema } from './calls.ts'
import { FormSchema, type FormField } from './forms.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { CallersSchema, type OfOther, type OfOwn, otherFields, otherProblem } from './others.ts'
import { type ProtectFields, protectFields, protectProblems } from './protect-step.ts'
import { STEP_KINDS, type StepKind } from './step-kinds.ts'
import { DescriptionSchema, DocumentFieldNameSchema, FieldNameSchema, IdSchema, noneTwice, OpenToSchema, RoleSchema, TitleSchema, text } from './text.ts'
import { type AnswerSources, AnswerSourcesSchema } from './answer-sources.ts'
import { SCRIPT_LANGUAGES, type ScriptLanguage, type ScriptLimits, USUAL_SCRIPT_LIMITS } from './script-words.ts'
import { didYouMean, kindMeant } from './unknown-field.ts'
import { AnswerClockSchema, AnswerTimeSchema, DecimalSchema, DurationSchema, ExpressionSchema, JsonSchema, MoneySchema, Sha256Schema, TIME_OR_DURATION_PATTERN, TemplateSchema, TimeZoneSchema, durationMs, giveUpAfterDeadline, type AnswerClock, type Json, type Money } from './values.ts'
import { SiteSchema } from './web.ts'
import { type Workbench, WorkbenchSchema } from './workbench.ts'
import { type AmountsAs, AmountsAsSchema, type JsonLayout, JsonLayoutSchema, kindOfTemplate, KINDS_OF_WAY, type PageRules, PageRulesSchema, TemplateNameSchema, WRITTEN_KINDS, type WrittenBlock, WrittenBlocksSchema, type WrittenColumn, WrittenColumnsSchema, type WrittenKind } from './written-files.ts'

export interface Retry {
  /** All attempts, with the first one. */
  attempts: number
  /** The time before the second attempt. It doubles for each one after it. */
  wait: string
  /** `before_effect` (when nothing is written): only when it is proven that nothing has happened. */
  errors?: 'before_effect' | 'any_error'
}

export type OnFailure =
  /** The run ends as failed. */
  | 'stop'
  /** The run goes on. The output of this step is missing. */
  | 'continue'
  | { steps: Step[]; then: 'stop' | 'continue' }

/** What a step gives to an agent, a read, a rule, an action, a function or a workflow. */
export type StepInput = Record<string, Json>

interface StepBase {
  id: string
  title: string
  description?: string
  after?: string[]
  when?: string
}
interface Failing extends StepBase {
  on_failure?: OnFailure
}
interface Working extends Failing {
  retry?: Retry
  timeout?: string
}

export interface AgentStep extends Working { kind: 'agent'; agent: string; with?: StepInput; /** In place of what the file of the agent says. */ sources?: AnswerSources }
export interface ReadStep extends Working { kind: 'read'; read: string; with?: StepInput }
export interface RuleStep extends Failing { kind: 'rule'; rule: string; with?: StepInput }
export interface ActionStep extends Working { kind: 'action'; action: string; with?: StepInput }
export interface AskStep extends Failing {
  kind: 'ask'
  to: string
  question: string
  form: FormField[]
  deadline: string
  stand_in?: string
  give_up?: string
  clock?: AnswerClock
  never_by?: string[]
  mail?: AskMail
  outside?: Outside
}
export interface Branch { id: string; title: string; when: string; steps: Step[] }
export interface ChooseStep extends Failing { kind: 'choose'; branches: Branch[]; otherwise?: { title?: string; steps: Step[] } }
export interface ParallelStep extends Failing { kind: 'parallel'; branches: { id: string; title: string; steps: Step[] }[]; at_once?: number }
export interface EachStep extends Failing { kind: 'each'; items: string; at_once: number; max: number; steps: Step[]; output?: StepInput }
export interface RepeatStep extends Failing { kind: 'repeat'; until: string; max: number; steps: Step[]; output?: StepInput }
export interface WaitStep extends Failing {
  kind: 'wait'
  /** Exactly one of these three. */
  for?: string
  until?: string
  event?: string
  /** For an event: only the one with this key. */
  key?: string
  /** For an event: how long to wait. */
  deadline?: string
  /** For an event: what it brings. */
  output?: ObjectData
}
/** What a cell of a table can be. A `time` is a day with a time by the clock of the workflow. */
export const COLUMN_TYPES = ['text', 'whole', 'decimal', 'date', 'time', 'boolean'] as const
export type ColumnType = (typeof COLUMN_TYPES)[number]
/** One column of a table in a file. Found by its heading, which is the name of the field when nothing is written, or by its letter. */
export interface TableColumn {
  heading?: string
  column?: string
  /** `text` when nothing is written. */
  type?: ColumnType
  /** A cell of it may be empty. */
  optional?: true
}
/** Which rows of a file are wanted, and what stands in them. */
export interface FileTable {
  /** Its name, or its number among those that are shown: 1 is the first, and the usual one. */
  sheet?: string | number
  /** The number of the row with the headings. Without it, the first row that has all of them. */
  header?: number
  /** How numbers are written that stand in the file as a text. */
  language?: string
  columns: Record<string, TableColumn>
}
/** One result: what an expression gives, that with its shape, a list in which each item gets fields, or the rows of a file. */
export type DataResult = string | { value: string; schema: DataSchema } | { each: string; fields: Record<string, string>; only?: true } | RowsResult
/** The rows of a file. `where`: only those in which each of these fields has the value of its expression, or one of its list. */
export type RowsResult = { rows_of: string; where?: Record<string, string> } & FileTable
/** Reshapes what is there: joins lists, groups them, turns dates and numbers into another form. It reads and changes nothing outside. */
export interface DataStep extends Failing { kind: 'data'; results: Record<string, DataResult> }
/** A short program of the package, in a sealed box: no network, no secret, no file. It gives a result and changes nothing outside. */
export interface ScriptStep extends Failing {
  kind: 'script'
  language: ScriptLanguage
  /** The id of the file. */
  script: string
  /** The shape of what the script gets. Without it, it gets nothing. */
  input?: ObjectData
  with?: StepInput
  output: DataSchema
  limits?: ScriptLimits
  retry?: Retry
}
/** Writes a file into the case: from a template of the package, from a text in Markdown or from blocks, from a list, or JSON from a value. It changes nothing outside. */
export interface WriteFileStep extends Failing {
  kind: 'write-file'
  /** Its name, without the ending. In one case, a file with the name of an earlier one is the next version of it. */
  name: string
  /** Exactly one of these five. */
  template?: string
  content?: string
  blocks?: WrittenBlock[]
  rows?: string
  value?: Json
  /** Of `rows`: which fields, in this order. */
  columns?: WrittenColumn[]
  /** Of `value`: what the next program expects. A value that does not fit is not written. */
  shape?: DataSchema
  amounts?: AmountsAs
  layout?: JsonLayout
  /** What the places of a template, of a text or of blocks are filled with. */
  with?: StepInput
  as?: WrittenKind
  /** Of a page of HTML. */
  html?: PageRules
  language?: string
  retry?: Retry
}
/** The ways in which a step `write-file` makes a file. */
export const WRITING_WAYS = ['template', 'content', 'blocks', 'rows', 'value'] as const
export type WritingWay = (typeof WRITING_WAYS)[number]
/** The way of a step, or null when it has none or several, as a half-written one. */
export function wayOfWriting(step: Pick<WriteFileStep, WritingWay>): WritingWay | null {
  const given = WRITING_WAYS.filter((way) => step[way] !== undefined)
  return given.length === 1 ? given[0]! : null
}
/** The kinds of files that a step can make in its way, the usual one first. */
export function kindsToWrite(step: Pick<WriteFileStep, WritingWay>): readonly WrittenKind[] {
  const way = wayOfWriting(step)
  if (way === null) return []
  if (way !== 'template') return KINDS_OF_WAY[way]
  const kind = kindOfTemplate(step.template!)
  return kind === null ? [] : KINDS_OF_WAY.template[kind]
}
/** The kind of file that a step makes. */
export const kindToWrite = (step: Pick<WriteFileStep, WritingWay | 'as'>): WrittenKind => step.as ?? kindsToWrite(step)[0] ?? 'docx'
export interface CodeStep extends Working { kind: 'code'; connection: string; function: string; version: string; with?: StepInput; output: DataSchema }
/** What the calls of models of one step may cost together. */
export interface StepBudget { money: Money; tokens?: number }
/** One of the classes between which a step `classify` decides. */
export interface ScoredClass { id: string; title: string; description: string; examples?: string[] }
/** Made with cases that people have marked: an answer with `said` percent was right in `right` percent of them. */
export interface SetRight { cases: number; of: string; points: { said: number; right: number }[] }
/** Decides between classes, with a score for each of them: how sure it is, from 0 to 1. It reads and changes nothing. */
export interface ClassifyStep extends Working {
  kind: 'classify'
  /** What is looked at: a text or data. */
  of: Json
  question?: string
  classes: ScoredClass[]
  /** A role of `models.yaml`. */
  model: string
  /** How often a model is asked that says no probabilities. `USUAL_VOTES` when nothing is written. */
  votes?: number
  set_right?: SetRight
  budget: StepBudget
}
export const USUAL_VOTES = 3
/** Puts the entries of a list in order by what counts, with a score for each one. It reads and changes nothing. */
export interface RankStep extends Working { kind: 'rank'; items: string; by: string; max: number; model: string; at_once?: number; budget: StepBudget }
/** How many groups of a long list are looked at side by side, when the step says nothing. */
export const USUAL_GROUPS_AT_ONCE = 4
/** Who scores the answers of a step `improve`: judges of the package, or a rule that gives a number. */
export type ScoredBy = { judges: string[] } | { rule: string; with?: StepInput; field: string }
/** Lets an agent answer several times, scores each answer and hands on the best one. */
export interface ImproveStep extends Failing {
  kind: 'improve'
  agent: string
  with?: StepInput
  score: ScoredBy
  /** From this score on an answer is good enough, on the scale of the judges or of the rule. */
  good_from: string
  /** How many answers are made side by side. Each time is one round. */
  at_once: number
  /** The most answers of all rounds. */
  max: number
  /** After so many rounds without a better answer it stops. `USUAL_WITHOUT_GAIN` when nothing is written. */
  without_gain?: number
  budget: StepBudget
  timeout?: string
}
export const USUAL_WITHOUT_GAIN = 2
/** Who looks at the first plan before anybody begins. */
export interface PlanApproval { to: string; deadline: string; stand_in?: string; give_up?: string; clock?: AnswerClock }
/** What one worker may use up at most, below what the file of the agent allows. */
export interface WorkerLimits { model?: string; max_model_calls?: number; timeout?: string; budget?: StepBudget }
/** Lets an agent plan its own work: it writes a list of jobs, workers do them side by side, it looks at the results, and at the end it puts them together. */
export interface PlanStep extends Failing {
  kind: 'plan'
  /** It plans, its copies do the work, and it puts the results together: its output is the result. */
  agent: string
  /** What has to come out. A fixed text: what comes from outside stands in `with`. */
  goal: string
  with?: StepInput
  /** What the workers may use. All tools of the agent when nothing is written. */
  tools?: string[]
  /** How many workers work side by side. */
  at_once: number
  /** The most workers of all rounds: each does one piece of work. */
  max: number
  /** How often it makes a plan at most, with the first one. `USUAL_PLANS` when nothing is written. */
  rounds?: number
  worker?: WorkerLimits
  approval?: PlanApproval
  budget: StepBudget
  timeout?: string
}
export const USUAL_PLANS = 3
/** Who signs in on a site: a person who does it once in the browser, or the Runtime with the sign-in that the area keeps for the site. */
export const COMPUTER_SIGN_INS = ['person', 'vault'] as const
export type ComputerSignIn = (typeof COMPUTER_SIGN_INS)[number]
/** The browser of a computer: where it may go, and how it begins. */
export interface ComputerBrowser {
  /** A connection of the kind `web`. */
  connection: string
  sites: string[]
  /** The address with which it begins. */
  start?: string
  sign_in?: ComputerSignIn
  /** Controls that send something and need no question, such as "Search". Never one that buys, deletes or accepts terms. */
  without_asking?: string[]
}
/** Who says yes before something is sent, bought, deleted or accepted, and who gives a code or signs in. */
export interface ComputerAsks { to: string; deadline: string; stand_in?: string; give_up?: string; clock?: AnswerClock }
/** Lets an agent work on a computer of its own, as a person does who has only a page and no interface for programs. It is a sealed box. */
export interface ComputerStep extends Failing {
  kind: 'computer'
  agent: string
  /** What has to be done. A fixed text: what comes from outside stands in `with`. */
  goal: string
  with?: StepInput
  browser: ComputerBrowser
  /** A folder that belongs to the case at the end. Without it, nothing is loaded and no file is written. */
  files?: true
  /** Small programs that work with the folder, without any network. */
  commands?: Calculate
  /** Without it, nobody could say yes: so nothing is ever sent, bought, deleted or accepted. */
  ask?: ComputerAsks
  budget: StepBudget
  /** Without the time it waits for a person. */
  timeout: string
}
/** Lets an agent work on a workbench: a computer of its own with a shell, a folder and named packages, in a sealed box. */
export interface WorkbenchStep extends Failing {
  kind: 'workbench'
  agent: string
  /** What has to be done. A fixed text: what comes from outside stands in `with`. */
  goal: string
  with?: StepInput
  workbench: Workbench
  budget: StepBudget
  /** Without the time it waits for a person. */
  timeout: string
}
/** The ways in which a step `remember` works with a value that the workflow keeps. */
export const REMEMBER_WAYS = ['set', 'add', 'put', 'look', 'forget'] as const
export type RememberWay = (typeof REMEMBER_WAYS)[number]
/** Works with one value that the workflow keeps from one run for the next one (`kept`). It has exactly one of the ways. */
export interface RememberStep extends Failing {
  kind: 'remember'
  /** A name in `kept` of the workflow. */
  name: string
  /** Which one, when each key has a value of its own. The key of `kept` when nothing is written. */
  key?: string
  /** The new value. */
  set?: Json
  /** With `set`: only when this is still the value. */
  only_if?: Json
  /** Adds this to a number. */
  add?: Json
  /** Puts this into a list, when it is not there. */
  put?: Json
  /** `true`: gives the value as it is now. Of a list: whether this is in it. */
  look?: Json
  /** `true`: deletes the value. Of a list: takes this out. */
  forget?: Json
}
/** The ways in which a step `keep-in-knowledge` works with a knowledge base. */
export const KEEPING_WAYS = ['file', 'text', 'look', 'take_out'] as const
export type KeepingWay = (typeof KEEPING_WAYS)[number]
/** Puts a document into a knowledge base, takes one out, or looks whether it is there (docs/agents/knowledge-bases.md). It has exactly one of the ways. */
export interface KeepStep extends Failing {
  kind: 'keep-in-knowledge'
  /** A connection of the kind `knowledge`, which names the base. */
  connection: string
  /** Once for each entry of a list, in one change of the base. The other fields then know `${item}` and `${index}`. */
  items?: string
  /** What the document is, under a name that stays: the next one with the same key replaces it. */
  key: string
  /** What people call it. The name of the file or the key when nothing is written. */
  name?: string
  /** A file of the case. */
  file?: string
  /** Markdown. */
  text?: string
  look?: true
  take_out?: true
  /** What is known about it beside its text, for a search that takes only some documents. */
  fields?: Record<string, Json>
  /** Who may find it. Whoever may search in the base when nothing is written. */
  readers?: string[]
  /** What is hidden before it is kept, such as the names of people. */
  hide?: ContentShape[]
  /** `wait`: until the document can be found, with the time in which the owner of the base looks at it. This holds when nothing is written. */
  then?: 'wait' | 'go_on'
  /** The longest time that it waits. */
  deadline?: string
}
/** Whether the step changes the base, or only looks. */
export const changesBase = (step: Pick<KeepStep, 'look'>): boolean => step.look === undefined
export const waitsForBase = (step: Pick<KeepStep, 'look' | 'then'>): boolean => changesBase(step) && step.then !== 'go_on'
/** Encrypts, decrypts, signs or checks a signature, with a key that the area keeps (docs/agents/protect.md). What was decrypted is hidden from people, from agents and in the record. */
export interface ProtectStep extends Failing, ProtectFields { kind: 'protect' }
interface WorkflowStepBase extends Failing { kind: 'workflow'; workflow: string; connections?: Record<string, string>; with?: StepInput }
/** A workflow of this package. */
export interface OwnWorkflowStep extends WorkflowStepBase, OfOwn {}
/** A workflow of another package, with its own rights, limits and approvals (docs/agents/other-packages.md). `workflow` is its name there. */
export interface OtherWorkflowStep extends WorkflowStepBase, OfOther {}
export type WorkflowStep = OwnWorkflowStep | OtherWorkflowStep
export interface EndStep extends StepBase { kind: 'end'; result: string; state?: 'done' | 'failed'; message?: string }

export type Step =
  | AgentStep | ReadStep | RuleStep | ActionStep | AskStep | ChooseStep | ParallelStep | EachStep | RepeatStep | WaitStep | DataStep | ScriptStep | WriteFileStep | CodeStep
  | ClassifyStep | RankStep | ImproveStep | PlanStep | ComputerStep | WorkbenchStep | RememberStep | KeepStep | ProtectStep | WorkflowStep | EndStep

/** A fixed word and never a reference: neither an agent nor a text of the case chooses an account. */
const ChosenConnectionsSchema = z.record(IdSchema, IdSchema).refine((all) => Object.keys(all).length > 0, 'Name at least one connection, or take it out.')

const withSchema = z.record(FieldNameSchema, JsonSchema).describe('The input: for each field a fixed value or a reference, { invoiceId: "${input.invoiceId}" }.').optional()
const outputMap = z.record(FieldNameSchema, JsonSchema)

const steps = z.lazy(() => StepsSchema).describe('The steps inside.') as unknown as z.ZodType<Step[]>
const branchId = IdSchema.describe('The name of this branch.')

const RetrySchema = z.strictObject({
  attempts: z.int().min(1).max(PACKAGE_LIMITS.attempts).describe('All attempts, with the first one.'),
  wait: DurationSchema.describe('The time before the second attempt. It doubles for each one after it.'),
  errors: z.enum(['before_effect', 'any_error']).describe('"before_effect": only when it is proven that nothing has happened. This holds when nothing is written.').optional(),
})
const ActionRetrySchema = RetrySchema.superRefine((value, ctx) => {
  if (value.errors === 'any_error') ctx.addIssue({ code: 'custom', message: 'An action is only repeated when it is proven that nothing has happened. Write "before_effect", or take "errors" out.', path: ['errors'] })
})

const OnFailureSchema: z.ZodType<OnFailure> = z
  .union([z.enum(['stop', 'continue']), z.strictObject({ steps, then: z.enum(['stop', 'continue']).describe('What comes after these steps.') })], {
    error: 'Say what happens when this step fails: "stop", "continue", or { steps: [...], then: stop }.',
  })
  .describe('What happens when this step fails: "stop", "continue", or steps of its own and then one of the two.')

// The writer of files (src/files) puts new fields into this order: what the step is, then what it does, then what happens around it.
const headFields = {
  id: IdSchema.describe('The name of this step, once in the workflow. Others use it in "${steps.<id>.output}".'),
  title: TitleSchema,
  description: DescriptionSchema.optional(),
}
const orderFields = {
  after: z.array(IdSchema).max(PACKAGE_LIMITS.steps).describe('The steps of the same list that must be finished before. Without it: the step that stands before this one. An empty list: none.').optional(),
  when: ExpressionSchema.describe('False: the step is skipped.').optional(),
}
const on_failure = OnFailureSchema.optional()
const timeout = DurationSchema.describe('The longest time of one attempt.').optional()
const head = <Kind extends StepKind>(kind: Kind) => ({ ...headFields, kind: z.literal(kind), ...orderFields })
const working = { with: withSchema, retry: RetrySchema.describe('Trying again after a failure. Without it, there is one attempt.').optional(), timeout, on_failure }

const branchList = <T extends z.ZodType<{ id: string }>>(branch: T) =>
  z.array(branch).min(1).max(PACKAGE_LIMITS.branches).superRefine((branches, ctx) => {
    const seen = new Set<string>()
    branches.forEach(({ id }, index) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `The id "${id}" is there twice in these branches.`, path: [index, 'id'] })
      seen.add(id)
    })
  })

/** A map with at least and at most so many entries. */
const atMost = <T extends z.ZodType<Record<string, unknown>>>(map: T, least: number, most: number, what: string): T =>
  map.superRefine((value, ctx) => {
    const count = Object.keys(value).length
    if (count < least) ctx.addIssue({ code: 'custom', message: `Write at least one of the ${what}.` })
    if (count > most) ctx.addIssue({ code: 'custom', message: `These are ${count} ${what}. At most ${most} are possible.` })
  }).meta({ minProperties: least, maxProperties: most })

/** The rows of a sheet of Excel, which has no more. */
const MOST_SHEET_ROWS = 1_048_576

const TableColumnSchema: z.ZodType<TableColumn> = z.strictObject({
  heading: z.string().trim().min(1).max(255).describe('What stands above the column. The name of the field when nothing is written.').optional(),
  column: z.string().regex(/^[A-Z]{1,3}$/, 'The letter of a column is written like "C" or "AB".').describe('Its letter, where a heading is missing or is there twice.').optional(),
  type: z.enum(COLUMN_TYPES).describe('What stands in its cells: text (when nothing is written), whole, decimal, date, time (a day with a time) or boolean.').optional(),
  optional: z.literal(true).describe('True: a cell may be empty. The field is left out then.').optional(),
}).refine(({ heading, column }) => heading === undefined || column === undefined, 'A column is found by its heading or by its letter. Write one of them.')

const DataResultSchema: z.ZodType<DataResult> = z
  .union(
    [
      ExpressionSchema.describe('An expression: "group_sum(${steps.look.output.lines}, "plant", "amount")".'),
      z.strictObject({
        value: ExpressionSchema.describe('An expression whose type nobody knows before, such as "parse_json(${input.body})".'),
        schema: DataSchemaSchema.describe('The shape that it has to have. Fields that are not named here are left out.'),
      }),
      z.strictObject({
        each: ExpressionSchema.describe('The list. Inside, "${item}" is one of its items and "${index}" its place, from 0.'),
        fields: atMost(z.record(FieldNameSchema, ExpressionSchema), 1, PACKAGE_LIMITS.resultFields, 'fields').describe('What each item gets: a new field, or one that is written in another way.'),
        only: z.literal(true).describe('True: an item has these fields and no others.').optional(),
      }),
      z.strictObject({
        rows_of: ExpressionSchema.describe('A file: "${input.order}". Its rows become a list. It is an Excel workbook, or a table that is written as text (CSV).'),
        sheet: z.union([z.string().trim().min(1).max(31), z.int().min(1).max(1000)], { error: 'A sheet is its name, or its number: 1 is the first.' }).describe('The name of the sheet, or its number among those that Excel shows. The first one when nothing is written.').optional(),
        header: z.int().min(1).max(MOST_SHEET_ROWS).describe('The number of the row with the headings. Without it, the first row that has all of them.').optional(),
        language: z.enum(LANGUAGE_NAMES as [string, ...string[]]).describe('How numbers are written that stand in the file as a text: "de" for 1.234,50. Without it: 1234.50.').optional(),
        columns: atMost(z.record(FieldNameSchema, TableColumnSchema), 1, PACKAGE_LIMITS.resultFields, 'columns').describe('The columns that are needed. Each one becomes a field of the item.'),
        where: atMost(z.record(FieldNameSchema, ExpressionSchema), 1, PACKAGE_LIMITS.resultFields, 'fields').describe('Only the rows in which each of these fields has this value, or one of this list: { part: "pick(${steps.order.output.lines}, \\"part\\")" }. The others are passed over while the file is read, so it can be much longer than the list that comes out.').optional(),
      }).superRefine(({ columns, where }, ctx) => {
        for (const field of Object.keys(where ?? {})) if (!Object.hasOwn(columns, field)) ctx.addIssue({ code: 'custom', message: `There is no field "${field}" among the columns.${didYouMean(field, Object.keys(columns))}`, path: ['where', field] })
      }),
    ],
    { error: 'A result is an expression, { value, schema } for something whose shape has to be said, { each, fields } for a list whose items get new fields, or { rows_of, columns } for the rows of a file.' },
  )
  .meta({ id: 'DataResult' })

/** The words of a form in another language name fields and choices that the form has. */
const wordsOfTheForm = ({ form, mail }: { form: readonly FormField[]; mail?: AskMail }, ctx: z.core.$RefinementCtx<unknown>) => {
  for (const [language, words] of Object.entries(mail?.texts ?? {})) {
    for (const [id, { options }] of Object.entries(words?.fields ?? {})) {
      const field = form.find((one) => one.id === id)
      const at = ['mail', 'texts', language, 'fields', id]
      if (!field) ctx.addIssue({ code: 'custom', message: `The form has no field "${id}".${didYouMean(id, form.map((one) => one.id))}`, path: at })
      else for (const value of Object.keys(options ?? {})) if (field.kind !== 'choice' || !field.options.some((one) => one.value === value)) ctx.addIssue({ code: 'custom', message: `The field "${id}" has no choice "${value}".${didYouMean(value, field.kind === 'choice' ? field.options.map((one) => one.value) : [])}`, path: [...at, 'options', value] })
    }
  }
}

/** Of a list whose entries have an id: none is there twice. */
const eachOnce = (what: string) => (list: readonly { id: string }[], ctx: z.core.$RefinementCtx<unknown>) => {
  const seen = new Set<string>()
  list.forEach(({ id }, index) => {
    if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `The id "${id}" is there twice in these ${what}.`, path: [index, 'id'] })
    seen.add(id)
  })
}

const stepBudget = (words: string) =>
  z
    .strictObject({
      money: MoneySchema.describe('What the calls of models may cost in this step.'),
      tokens: z.int().min(1).max(PACKAGE_LIMITS.tokens).describe('Tokens of this step, read and written.').optional(),
    })
    .describe(words)

const percent = z.int().min(0).max(100)
const SetRightSchema = z
  .strictObject({
    cases: z.int().min(1).max(1_000_000).describe('How many marked cases it was made from.'),
    of: Sha256Schema.describe('The digest of the question, the classes and the model that were measured. When they are others now, the check says that the scores have to be measured again.'),
    points: z
      .array(z.strictObject({ said: percent.describe('The score that the model said, in percent.'), right: percent.describe('How many percent of these answers were right.') }))
      .min(1)
      .max(PACKAGE_LIMITS.scorePoints)
      .superRefine((points, ctx) => {
        points.forEach(({ said, right }, index) => {
          const before = points[index - 1]
          if (before && said <= before.said) ctx.addIssue({ code: 'custom', message: `These points go from the lowest score to the highest. ${said} stands behind ${before.said}.`, path: [index, 'said'] })
          if (before && right < before.right) ctx.addIssue({ code: 'custom', message: `A higher score never stands for a lower share. ${right} stands behind ${before.right}.`, path: [index, 'right'] })
        })
      })
      .describe('What a score stands for. Between two points it goes in a straight line, and outside of them it stays.'),
  })
  .describe('What a score of the model is worth, as it was measured with cases that people have marked. Studio writes it. Without it, a score is what the model says, and most models are too sure of themselves.')

const ScoredBySchema: z.ZodType<ScoredBy> = z
  .union(
    [
      z.strictObject({ judges: z.array(IdSchema).min(1).max(PACKAGE_LIMITS.judgesOfStep).superRefine(noneTwice).describe('Files in judges/. Of several, the mean counts.') }),
      z.strictObject({
        rule: IdSchema.describe('A file in ontology/rules/ that gives a number.'),
        with: z.record(FieldNameSchema, JsonSchema).describe('The input of the rule. "${output.letter}" is a field of the answer that is scored.').optional(),
        field: FieldNameSchema.describe('The field of its output with the number. More is better.'),
      }),
    ],
    { error: 'Say who scores an answer: { judges: [...] } with files in judges/, or { rule, with, field } with a rule that gives a number.' },
  )
  .meta({ id: 'ScoredBy' })

const ClassifySchema = z.strictObject({
  ...head('classify'),
  of: JsonSchema.describe('What is looked at: a text or data, "${input.letter}" or { subject: "${input.subject}", text: "${input.text}" }.'),
  question: text({ max: PACKAGE_LIMITS.judgeQuestion }).describe('What the classes answer: "What does the customer want?" Without it, the title of the step is the question.').optional(),
  classes: z
    .array(
      z.strictObject({
        id: IdSchema.describe('What the step gives as "class": order.'),
        title: TitleSchema,
        description: text({ max: PACKAGE_LIMITS.description }).describe('What belongs to it, and what does not: "The customer wants to buy something. A question about a price is no order."'),
        examples: z.array(text({ max: PACKAGE_LIMITS.quote })).min(1).max(PACKAGE_LIMITS.classExamples).describe('Made-up texts that belong to it.').optional(),
      }),
    )
    .min(2, 'With one class there is nothing to decide. Write at least two: the other one can be "Something else".')
    .max(PACKAGE_LIMITS.classes, `At most ${PACKAGE_LIMITS.classes} classes are possible. Decide in two steps: first between groups, then within one.`)
    .superRefine(eachOnce('classes'))
    .describe('The classes. One of them is the result, so one is for what fits nowhere else.'),
  model: IdSchema.describe('The role of the model in models.yaml, such as "small".'),
  votes: z.int().min(1).max(PACKAGE_LIMITS.votes).describe(`How often the model is asked, each time with the classes in another order. The mean is the score. When nothing is written: ${USUAL_VOTES} times, and twice when the vendor of the model says how likely its words are.`).optional(),
  set_right: SetRightSchema.optional(),
  budget: stepBudget('What this step may cost. It ends before the call that would pass it.'),
  retry: working.retry,
  timeout,
  on_failure,
})

/** What of a step `classify` decides about a class, without what it looks at and what it may cost. Fields that are not of it are left out. */
export const ClassesSchema = ClassifySchema.pick({ title: true, question: true, classes: true, model: true, votes: true }).strip()
export type Classes = z.output<typeof ClassesSchema>

const STEP_SCHEMAS = [
  z.strictObject({ ...head('agent'), agent: IdSchema.describe('A file in agents/.'), sources: AnswerSourcesSchema.describe('Whether every sentence of the answer has to rest on what the agent has read. It holds for this step in place of what the file of the agent says, and has the same fields as there.').optional(), ...working }),
  z.strictObject({ ...head('read'), read: IdSchema.describe('A file in ontology/reads/.'), ...working }),
  z.strictObject({ ...head('rule'), rule: IdSchema.describe('A file in ontology/rules/.'), with: withSchema, on_failure }),
  z.strictObject({
    ...head('action'),
    action: IdSchema.describe('A file in ontology/actions/.'),
    ...working,
    retry: ActionRetrySchema.describe('Trying again when it is proven that nothing has happened. Without it, there is one attempt.').optional(),
    on_failure: OnFailureSchema.describe('What happens when the action fails or nobody knows whether it happened. The check of the whole package asks for it.').optional(),
  }),
  z
    .strictObject({
      ...head('ask'),
      to: RoleSchema.describe('Who is asked: "role:finance-lead".'),
      question: TemplateSchema.describe('What the person reads.'),
      form: FormSchema.describe('What the person fills in. The answers are the output of this step.'),
      deadline: AnswerTimeSchema.describe('After this time the stand-in is asked too.'),
      stand_in: RoleSchema.describe('Who is asked when nobody answered before the deadline.').optional(),
      give_up: AnswerTimeSchema.describe('After this time the step fails. Twice the deadline when nothing is written.').optional(),
      clock: AnswerClockSchema.optional(),
      never_by: NeverBySchema.optional(),
      mail: QuestionMailSchema.optional(),
      outside: QuestionOutsideSchema.optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      giveUpAfterDeadline(value, ctx)
      mailForOutside(value, ctx)
      endBeforeDeadline(value, ctx)
      wordsOfTheForm(value, ctx)
      yesInForm(value, ctx)
    }),
  z.strictObject({
    ...head('choose'),
    branches: branchList(z.strictObject({ id: branchId, title: TitleSchema, when: ExpressionSchema.describe('True: this branch is taken.'), steps })).describe('The first branch whose "when" is true is taken.'),
    otherwise: z.strictObject({ title: TitleSchema.optional(), steps: z.union([steps, z.tuple([])]).describe('The steps inside, or an empty list.') }).describe('What happens when no branch fits. Write "steps: []" when nothing has to be done.').optional(),
    on_failure,
  }),
  z.strictObject({
    ...head('parallel'),
    branches: branchList(z.strictObject({ id: branchId, title: TitleSchema, steps })).describe('All of them are done, side by side.'),
    at_once: z.int().min(1).max(PACKAGE_LIMITS.atOnce).describe('The most branches at the same time. All when nothing is written.').optional(),
    on_failure,
  }),
  z.strictObject({
    ...head('each'),
    items: ExpressionSchema.describe('The list: "${steps.find.output.invoices}". Inside, "${item}" is one of them and "${index}" its place, from 0.'),
    at_once: z.int().min(1).max(PACKAGE_LIMITS.atOnce).describe('The most items at the same time. 1 does one after the other.'),
    max: z.int().min(1).max(100_000).describe('The most items. A longer list is an error, never a part of the work.'),
    steps,
    output: outputMap.describe('What each item gives: { refundId: "${steps.book.output.refundId}" }.').optional(),
    on_failure,
  }),
  z.strictObject({
    ...head('repeat'),
    until: ExpressionSchema.describe('True: this was the last round.'),
    max: z.int().min(1).max(PACKAGE_LIMITS.rounds).describe('The most rounds. A loop without an end is not possible.'),
    steps,
    output: outputMap.describe('What the last round gives.').optional(),
    on_failure,
  }),
  z
    .strictObject({
      ...head('wait'),
      for: DurationSchema.describe('Wait this long: "2d".').optional(),
      until: ExpressionSchema.describe('Wait until this moment: "${steps.plan.output.date}".').optional(),
      event: IdSchema.describe('Wait for this event.').optional(),
      key: ExpressionSchema.describe('For an event: only the one with this key.').optional(),
      deadline: DurationSchema.describe('For an event: how long to wait. After it the step fails.').optional(),
      output: ObjectDataSchema.describe('For an event: what it brings.').optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      const given = (['for', 'until', 'event'] as const).filter((field) => value[field] !== undefined)
      if (given.length !== 1) ctx.addIssue({ code: 'custom', message: `A "wait" has exactly one of "for", "until" and "event". ${given.length === 0 ? 'None is there.' : `Here are ${given.map((field) => `"${field}"`).join(' and ')}.`}` })
      if (value.event !== undefined) {
        if (value.key === undefined) ctx.addIssue({ code: 'custom', message: 'Say which event belongs to this case: "key".', path: ['key'] })
        if (value.deadline === undefined) ctx.addIssue({ code: 'custom', message: 'Say how long to wait for the event: "deadline".', path: ['deadline'] })
      } else {
        for (const field of ['key', 'deadline', 'output'] as const) if (value[field] !== undefined) ctx.addIssue({ code: 'custom', message: `"${field}" belongs to a "wait" for an event.`, path: [field] })
      }
    }),
  z.strictObject({
    ...head('data'),
    results: atMost(z.record(FieldNameSchema, DataResultSchema), 1, PACKAGE_LIMITS.results, 'results').describe('Each result with its name. A later step uses it as "${steps.<id>.output.<name>}", and so does another result of this step.'),
    on_failure,
  }),
  z
    .strictObject({
      ...head('script'),
      language: z.enum(SCRIPT_LANGUAGES).describe('The language of the program: "python" is Python 3.12, "javascript" is JavaScript in Node.js 24.'),
      script: IdSchema.describe('A file in scripts/: "days-late" is scripts/days-late.py, or scripts/days-late.js for JavaScript. It has a function "run" that gets the input and gives the result.'),
      input: ObjectDataSchema.describe('The shape of what the script gets. Without it, it gets nothing.').optional(),
      with: withSchema,
      output: DataSchemaSchema.describe('The shape of what the script gives. Fields that are not named here are left out.'),
      limits: z
        .strictObject({
          seconds: z.int().min(1).max(PACKAGE_LIMITS.scriptSeconds).describe(`The longest time. ${USUAL_SCRIPT_LIMITS.seconds} when nothing is written.`).optional(),
          memory_mb: z.int().min(PACKAGE_LIMITS.scriptLeastMemoryMb).max(PACKAGE_LIMITS.scriptMemoryMb).describe(`The most memory, in MB. ${USUAL_SCRIPT_LIMITS.memory_mb} when nothing is written.`).optional(),
        })
        .describe('What the script may have at most. A script that needs more is ended, and the step fails with the name of the limit.')
        .optional(),
      retry: RetrySchema.omit({ errors: true }).describe('Trying again when no box could be had. A mistake of the script itself comes again each time, so it is not tried again.').optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      if (value.with !== undefined && Object.keys(value.with).length > 0 && value.input === undefined) ctx.addIssue({ code: 'custom', message: 'Say which shape the input of the script has: "input".', path: ['input'] })
    }),
  z
    .strictObject({
      ...head('write-file'),
      name: TemplateSchema.describe('What the file is called, without its ending: "Letter to ${input.supplier}". In one case, a file with the name of an earlier one is the next version of it.'),
      template: TemplateNameSchema.describe('A file in templates/: "claim.docx", "differences.xlsx", "report.pptx", "product.html" or "order.xml". Its places, such as {{invoice.number}}, are filled from "with".').optional(),
      content: text({ max: PACKAGE_LIMITS.writtenContent }).describe('In place of a template: the document itself, as Markdown. It has the same places as a template.').optional(),
      blocks: WrittenBlocksSchema.describe('In place of a template: the document as a list of blocks: headings, texts, figures, tables and pictures. Their words have the same places as a template.').optional(),
      rows: ExpressionSchema.describe('In place of a template: a list, "${steps.compare.output.differences}". It becomes a table with a row for each entry.').optional(),
      columns: WrittenColumnsSchema.describe('Of "rows": which fields of an entry are written, in this order. Without it, all of them.').optional(),
      value: JsonSchema.describe('In place of a template: what stands in a file of JSON, "${steps.sum.output}" or an object with such values.').optional(),
      shape: DataSchemaSchema.describe('Of "value": the shape that the next program expects. Its fields come in this order, and what it does not name is left out. A value that does not fit is not written.').optional(),
      amounts: AmountsAsSchema.optional(),
      layout: JsonLayoutSchema.optional(),
      with: z.record(FieldNameSchema, JsonSchema).describe('What the places are filled with: { invoice: "${steps.read.output.invoice}" }.').optional(),
      as: z.enum(WRITTEN_KINDS).describe('The kind of the file. Without it, a template stays what it is, a text becomes a file of Word, blocks a page of HTML, a list a file of Excel, and a value JSON. "jsonl" is JSON with one entry of a list in each line. With "pdf" there is a PDF, and the file that it was made of.').optional(),
      html: PageRulesSchema.describe('Of a page of HTML: what it may have beside its words.').optional(),
      language: z.enum(LANGUAGE_NAMES as [string, ...string[]]).describe('How numbers and dates are written: "de" for 1.234,50 and 28.12.2026. Without it, they stand there as in the data: 1234.50 and 2026-12-28.').optional(),
      retry: RetrySchema.omit({ errors: true }).describe('Trying again when a PDF could not be made. All other files are written by the Runtime itself, and what does not fit into a template will not fit the next time.').optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      const given = WRITING_WAYS.filter((way) => value[way] !== undefined)
      if (given.length !== 1) {
        ctx.addIssue({ code: 'custom', message: `A "write-file" has exactly one of "template", "content", "blocks", "rows" and "value". ${given.length === 0 ? 'None is there.' : `Here are ${given.map((way) => `"${way}"`).join(' and ')}.`}` })
        return
      }
      const kinds = kindsToWrite(value)
      if (value.as !== undefined && kinds.length > 0 && !kinds.includes(value.as)) ctx.addIssue({ code: 'custom', message: `From ${{ template: `the template "${value.template}"`, content: 'a text', blocks: 'blocks', rows: 'a list', value: 'a value' }[given[0]!]} comes a file of the kind ${kinds.map((kind) => `"${kind}"`).join(', ').replace(/, ([^,]*)$/, ' or $1')}, and not "${value.as}".`, path: ['as'] })
      if (value.columns !== undefined && value.rows === undefined) ctx.addIssue({ code: 'custom', message: '"columns" belongs to "rows".', path: ['columns'] })
      if (value.with !== undefined && value.rows !== undefined) ctx.addIssue({ code: 'custom', message: 'A list has no places that would be filled. Take "with" out, or write a template with a part {{#lines}} … {{/lines}}.', path: ['with'] })
      const [way, kind] = [given[0]!, kindToWrite(value)]
      if (value.with !== undefined && way === 'value') ctx.addIssue({ code: 'custom', message: 'A value has no places that would be filled. Write what belongs into the file under "value".', path: ['with'] })
      if (way === 'value' && value.shape === undefined) ctx.addIssue({ code: 'custom', message: 'Say which shape the next program expects: "shape".', path: ['shape'] })
      if (kind === 'jsonl' && value.shape !== undefined && value.shape.type !== 'array') ctx.addIssue({ code: 'custom', message: 'A file of the kind "jsonl" has one line for each entry of a list, so its shape is a list: "type: array".', path: ['shape', 'type'] })
      for (const field of ['shape', 'amounts', 'layout'] as const) if (value[field] !== undefined && way !== 'value') ctx.addIssue({ code: 'custom', message: `"${field}" belongs to "value".`, path: [field] })
      if (value.layout !== undefined && kind === 'jsonl') ctx.addIssue({ code: 'custom', message: 'Each entry stands in one line of a file of the kind "jsonl". Take "layout" out.', path: ['layout'] })
      if (value.language !== undefined && (way === 'value' || kind === 'xml')) ctx.addIssue({ code: 'custom', message: `A program reads a file of the kind "${kind}", so numbers and dates stand there as in the data. Take "language" out.`, path: ['language'] })
      if (value.html !== undefined && kind !== 'html') ctx.addIssue({ code: 'custom', message: `"html" belongs to a file of the kind "html", and this is one of the kind "${kind}".`, path: ['html'] })
      else if (value.html?.scripts !== undefined && way !== 'template') ctx.addIssue({ code: 'custom', message: 'Only a template of the package can bring scripts.', path: ['html', 'scripts'] })
      if (value.retry !== undefined && kindToWrite(value) !== 'pdf') ctx.addIssue({ code: 'custom', message: '"retry" belongs to a PDF. What else a step writes comes out the same each time.', path: ['retry'] })
    }),
  z.strictObject({
    ...head('code'),
    connection: IdSchema.describe('A connection of the kind "worker" in connections.yaml.'),
    function: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The name of a function that only reads or calculates. One that changes something is an action.'),
    version: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The version of the function, in quotes.'),
    output: DataSchemaSchema.describe('The shape of what the function gives.'),
    ...working,
  }),
  ClassifySchema,
  z.strictObject({
    ...head('rank'),
    items: ExpressionSchema.describe('The list: "${steps.find.output.claims}".'),
    by: text({ max: PACKAGE_LIMITS.rankBy }).describe('What counts: "First the claims where somebody cannot work. Then the ones with the most money."'),
    max: z.int().min(1).max(PACKAGE_LIMITS.ranked).describe('The most entries. A longer list is an error, never a part of the work.'),
    model: IdSchema.describe('The role of the model in models.yaml, such as "small".'),
    at_once: z.int().min(1).max(PACKAGE_LIMITS.atOnce).describe(`How many groups of a long list are looked at side by side. ${USUAL_GROUPS_AT_ONCE} when nothing is written.`).optional(),
    budget: stepBudget('What this step may cost. It ends before the call that would pass it.'),
    retry: working.retry,
    timeout,
    on_failure,
  }),
  z
    .strictObject({
      ...head('improve'),
      agent: IdSchema.describe('A file in agents/. It is asked several times, so it only reads ("mode: read").'),
      with: withSchema,
      score: ScoredBySchema.describe('Who scores each answer.'),
      good_from: DecimalSchema.describe('From this score on an answer is good enough, as text: "4.5". It is on the scale of the judges or of the rule. Judges with different scales are counted in percent.'),
      at_once: z.int().min(1).max(PACKAGE_LIMITS.candidates).describe('How many answers are made side by side, which is one round. The next round gets the best answer so far, with what was missing in it.'),
      max: z.int().min(1).max(PACKAGE_LIMITS.candidates).describe('The most answers of all rounds.'),
      without_gain: z.int().min(1).max(PACKAGE_LIMITS.candidates).describe(`It stops after so many rounds without a better answer. ${USUAL_WITHOUT_GAIN} when nothing is written.`).optional(),
      budget: stepBudget('What all answers and their scores may cost together. When it is used up, the best answer so far goes on.'),
      timeout: DurationSchema.describe('The longest time of one answer, without the time it waits for a person.').optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      if (value.at_once > value.max) ctx.addIssue({ code: 'custom', message: `A round has ${value.at_once} answers, and at most ${value.max} are made. Write ${value.max} or less.`, path: ['at_once'] })
    }),
  z
    .strictObject({
      ...head('plan'),
      agent: IdSchema.describe('A file in agents/, without helpers. It writes the plan, its workers do the jobs with its instructions, and it puts the results together: what its "output" says is the result.'),
      goal: text({ max: PACKAGE_LIMITS.goal })
        .refine((goal) => !goal.includes('${'), 'The goal is a fixed text. Give what is different in each case in "with": the agent and its workers read it there.')
        .describe('What has to come out, for whoever makes the plan: "Work out an offer for each part in the request."'),
      with: withSchema,
      tools: z.array(ToolRefSchema).max(PACKAGE_LIMITS.tools).superRefine(noneTwice).describe('What the workers may use, out of the tools of the agent: "read:get-price". Left out: all of them. An empty list: they only think.').optional(),
      at_once: z.int().min(1).max(PACKAGE_LIMITS.planWorkers).describe('How many workers work side by side.'),
      max: z.int().min(1).max(PACKAGE_LIMITS.plannedJobs).describe('The most workers of all rounds. Each does one piece of work, and a plan that needs more is refused.'),
      rounds: z.int().min(1).max(PACKAGE_LIMITS.planRounds).describe(`How often it makes a plan at most. After each one it looks at the results, and may change what is not done yet. ${USUAL_PLANS} when nothing is written, and 1 never changes it.`).optional(),
      worker: z
        .strictObject({
          model: IdSchema.describe('The role of the model in models.yaml, such as "small". Left out: the model of the agent.').optional(),
          max_model_calls: z.int().min(1).max(PACKAGE_LIMITS.modelCalls).describe('The most calls of a model.').optional(),
          timeout: DurationSchema.describe('The longest time, without the time it waits for a person.').optional(),
          budget: stepBudget('What it may cost.').optional(),
        })
        .describe('What one worker may use up. What the file of the agent says holds too, so this only makes it less.')
        .optional(),
      approval: z
        .strictObject({
          to: RoleSchema.describe('Who looks at the plan: "role:sales-lead".'),
          deadline: AnswerTimeSchema.describe('After this time the stand-in is asked too.'),
          stand_in: RoleSchema.describe('Who is asked when nobody answered before the deadline.').optional(),
          give_up: AnswerTimeSchema.describe('After this time the step fails. Twice the deadline when nothing is written.').optional(),
          clock: AnswerClockSchema.optional(),
        })
        .superRefine(giveUpAfterDeadline)
        .describe('A person looks at the first plan before anybody begins, and can have it changed. Without it, the work begins at once.')
        .optional(),
      budget: stepBudget('What the plans, all workers and the result may cost together. A part of it is kept for the result: when the rest is used up, nobody else begins, and what is there is put together.'),
      timeout: DurationSchema.describe('The longest time of the whole step, without the time it waits for a person. When it is up, nobody else begins, and what is there is put together.').optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      if (value.at_once > value.max) ctx.addIssue({ code: 'custom', message: `${value.at_once} workers side by side are more than all that may work, which are ${value.max}. Write ${value.max} or less.`, path: ['at_once'] })
    }),
  z
    .strictObject({
      ...head('computer'),
      agent: IdSchema.describe('A file in agents/, without helpers. It works on the computer with its instructions, its model and its tools, and what its "output" says is the result.'),
      goal: text({ max: PACKAGE_LIMITS.goal })
        .refine((goal) => !goal.includes('${'), 'The goal is a fixed text. Give what is different in each case in "with": the agent reads it there.')
        .describe('What has to be done: "Fetch the price of every article from the price list, and write them into prices.csv."'),
      with: withSchema,
      browser: z
        .strictObject({
          connection: IdSchema.describe('A connection of the kind "web" in connections.yaml. The settings of the area say there which sites may be opened at all.'),
          sites: z.array(SiteSchema).min(1).max(PACKAGE_LIMITS.sitesOfComputer).superRefine(noneTwice).describe('Nothing else is ever opened, also no picture and no file: ["portal.example.com"]. "*.example.com" is everything below it.'),
          start: TemplateSchema.describe('The address with which it begins: "https://portal.example.com/prices". Without it, the agent opens the first page itself.').optional(),
          sign_in: z.enum(COMPUTER_SIGN_INS).describe('"person": somebody signs in once, in this browser. "vault": the area keeps the sign-in of the site, and the agent never sees it. Without it, nobody signs in.').optional(),
          without_asking: z
            .array(text({ max: PACKAGE_LIMITS.title, lines: 'one' }))
            .min(1)
            .max(PACKAGE_LIMITS.withoutAsking)
            .superRefine(noneTwice)
            .describe('Buttons that send something and need no question, by their words on the page: ["Search"]. One that buys, deletes or accepts terms is always asked about.')
            .optional(),
        })
        .describe('Where its browser may go.'),
      files: z.literal(true, { error: 'Write "files: true", or leave it out.' }).describe('It has a folder: what the browser loads and what the agent writes is in it, and at the end its files belong to the case. Without it, no file is loaded or written.').optional(),
      commands: CalculateSchema.describe('It writes small programs in Python for the files of its folder. They run in a second box, without any network.').optional(),
      ask: z
        .strictObject({
          to: RoleSchema.describe('Who is asked: "role:purchasing".'),
          deadline: AnswerTimeSchema.describe('After this time the stand-in is asked too.'),
          stand_in: RoleSchema.describe('Who is asked when nobody answered before the deadline.').optional(),
          give_up: AnswerTimeSchema.describe('After this time the step fails. Twice the deadline when nothing is written.').optional(),
          clock: AnswerClockSchema.optional(),
        })
        .superRefine(giveUpAfterDeadline)
        .describe('Who sees the page and says yes, each time before something is sent, bought, deleted or accepted. They also give a code, and they can take over. Without it, the agent only reads: whatever would send something is refused.')
        .optional(),
      budget: stepBudget('What the work may cost. It ends before the call that would pass it.'),
      timeout: DurationSchema.describe('The longest time of the work, without the time it waits for a person.'),
      on_failure,
    })
    .superRefine((value, ctx) => {
      if (value.commands && !value.files) ctx.addIssue({ code: 'custom', message: 'The programs work with the files of the folder. Write "files: true" too, or take "commands" out.', path: ['commands'] })
      if (value.browser.sign_in === 'person' && !value.ask) ctx.addIssue({ code: 'custom', message: 'A person signs in here. Say in "ask" who it is.', path: ['browser', 'sign_in'] })
      if (value.browser.without_asking && !value.ask) ctx.addIssue({ code: 'custom', message: 'Without "ask", nothing is sent at all. Say in "ask" who is asked about everything else, or take this out.', path: ['browser', 'without_asking'] })
    }),
  z.strictObject({
    ...head('workbench'),
    agent: IdSchema.describe('A file in agents/, without helpers and without a "workbench" of its own. It works with its instructions, its model and its tools beside those of the workbench, and what its "output" says is the result.'),
    goal: text({ max: PACKAGE_LIMITS.goal })
      .refine((goal) => !goal.includes('${'), 'The goal is a fixed text. Give what is different in each case in "with": the agent reads it there.')
      .describe('What has to be done: "Unpack the delivery, find the files that do not fit, repair them with a script, and hand out a table and the script."'),
    with: withSchema,
    workbench: WorkbenchSchema.describe('What its computer is like: what is installed, what it may reach, how much it may use, and how long its folder is kept. The files of the input lie in /work/given.'),
    budget: stepBudget('What the calls of the model may cost. The work ends before the call that would pass it.'),
    timeout: DurationSchema.describe('The longest time of the work, without the time it waits for a person.'),
    on_failure,
  }),
  z
    .strictObject({
      ...head('remember'),
      name: IdSchema.describe('What it works with: a name in "kept" of this workflow.'),
      key: ExpressionSchema.describe('Which one, when each key has a value of its own: "${item.customer}". Without it, the key that stands in "kept" counts.').optional(),
      set: JsonSchema.describe('The new value: "${steps.letters.output.last}".').optional(),
      only_if: JsonSchema.describe('For "set": only when this is still the value, such as "${kept.last-letter}". When another run has changed it meanwhile, this step fails and nothing is written over.').optional(),
      add: JsonSchema.describe('Adds this to a number: 1. Several runs at the same time all count.').optional(),
      put: JsonSchema.describe('Puts this into a list when it is not there. The step then says in "wasThere" whether it was.').optional(),
      look: JsonSchema.describe('true: gives the value as it is now. For a list: says whether this is in it, "${item.number}".').optional(),
      forget: JsonSchema.describe('true: deletes the value. For a list: takes this out of it.').optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      const given = REMEMBER_WAYS.filter((way) => value[way] !== undefined)
      if (given.length !== 1) ctx.addIssue({ code: 'custom', message: `A "remember" has exactly one of ${REMEMBER_WAYS.slice(0, -1).map((way) => `"${way}"`).join(', ')} and "forget". ${given.length === 0 ? 'None is there.' : `Here are ${given.map((way) => `"${way}"`).join(' and ')}.`}` })
      if (value.only_if !== undefined && value.set === undefined) ctx.addIssue({ code: 'custom', message: '"only_if" belongs to "set".', path: ['only_if'] })
    }),
  z
    .strictObject({
      ...head('keep-in-knowledge'),
      connection: IdSchema.describe('The knowledge base: a connection of the kind "knowledge" in connections.yaml.'),
      items: ExpressionSchema.describe(`A list, when there is more than one document: "\${steps.minutes.output.topics}". The other fields then use "\${item}" and "\${index}". At most ${PACKAGE_LIMITS.keptDocuments} entries.`).optional(),
      key: TemplateSchema.describe('What the document is, under a name that stays: "ticket-${input.number}". The next one with the same key replaces it.'),
      name: TemplateSchema.describe('What people call the document: "Solution of ticket ${input.number}". Without it, the name of the file or the key.').optional(),
      file: ExpressionSchema.describe('A file of the case: "${steps.contract.output.file}".').optional(),
      text: TemplateSchema.describe('What stands in the document, in Markdown: "${steps.solution.output.text}".').optional(),
      look: z.literal(true, { error: 'Write "look: true", or leave it out.' }).describe('true: only looks whether the document is there.').optional(),
      take_out: z.literal(true, { error: 'Write "take_out: true", or leave it out.' }).describe('true: takes the document out of the base.').optional(),
      fields: atMost(z.record(DocumentFieldNameSchema, JsonSchema.refine((value) => !Array.isArray(value) || value.length <= FIELD_LIMITS.values, `A field of a document has at most ${FIELD_LIMITS.values} values.`)), 1, FIELD_LIMITS.fields, 'fields').describe('What is known about the document beside its text, for a search that takes only some documents: { country: "${input.country}" }.').optional(),
      readers: z.array(RoleSchema).min(1).max(PACKAGE_LIMITS.openTo).superRefine(noneTwice).describe('Who may find it: ["role:legal"]. Without it, everybody who may search in the base.').optional(),
      hide: z.array(z.enum(CONTENT_SHAPES)).min(1).superRefine(noneTwice).describe('What is hidden before the document is kept: [name, email]. Of a file, its text is then kept, and not the file.').optional(),
      then: z.enum(['wait', 'go_on']).describe('"wait": the run waits until the document can be found, also when the owner of the base has to say yes first. "go_on": it goes on at once. "wait" when nothing is written.').optional(),
      deadline: DurationSchema.describe('How long it waits at most. After it the step fails, and the document still comes into the base. Without it, the time of the run counts.').optional(),
      on_failure,
    })
    .superRefine((value, ctx) => {
      const given = KEEPING_WAYS.filter((way) => value[way] !== undefined)
      if (given.length !== 1) ctx.addIssue({ code: 'custom', message: `A "keep-in-knowledge" has exactly one of "file", "text", "look" and "take_out". ${given.length === 0 ? 'None is there.' : `Here are ${given.map((way) => `"${way}"`).join(' and ')}.`}` })
      if (given.length === 1 && value.file === undefined && value.text === undefined) {
        for (const field of ['name', 'fields', 'readers', 'hide'] as const) if (value[field] !== undefined) ctx.addIssue({ code: 'custom', message: `"${field}" belongs to a document that comes into the base: to "file" or "text".`, path: [field] })
      }
      for (const field of ['then', 'deadline'] as const) if (value.look !== undefined && value[field] !== undefined) ctx.addIssue({ code: 'custom', message: `Who only looks has the answer at once. Take "${field}" out.`, path: [field] })
      if (value.then === 'go_on' && value.deadline !== undefined) ctx.addIssue({ code: 'custom', message: 'A step that goes on at once waits for nothing. Take "deadline" out, or write "then: wait".', path: ['deadline'] })
    }),
  z.strictObject({ ...head('protect'), ...protectFields, on_failure }).superRefine(protectProblems),
  z
    .strictObject({
      ...head('workflow'),
      package: otherFields.package,
      release: otherFields.release,
      workflow: IdSchema.describe('Another file in workflows/, or with "package" the name of a workflow of that package.'),
      expects: otherFields.expects,
      connections: ChosenConnectionsSchema.describe('Which of several connections of the area the other run works with, where it has more than one under a name of the package: { supplier: south }. Without it, those of this run, and of another package the usual ones.').optional(),
      with: withSchema,
      on_failure,
    })
    .superRefine((value, ctx) => {
      const problem = otherProblem(value)
      if (problem) ctx.addIssue({ code: 'custom', ...problem })
    }),
  z.strictObject({
    ...head('end'),
    result: IdSchema.describe('How the case ended, in one word: "booked", "refused".'),
    state: z.enum(['done', 'failed']).describe('"done" when nothing is written. A refusal by a rule is done, not failed.').optional(),
    message: TemplateSchema.describe('A sentence for the person who reads the run.').optional(),
  }),
] as const

export const StepSchema: z.ZodType<Step> = z
  .discriminatedUnion('kind', STEP_SCHEMAS as unknown as readonly [z.ZodObject<{ kind: z.ZodLiteral<StepKind> }>], {
    error: (issue) => (issue.code === 'invalid_union' && (issue.input as { kind?: unknown } | null)?.kind !== undefined ? `The kind of a step is one of ${STEP_KINDS.map((kind) => `"${kind}"`).join(', ')}.${kindMeant(issue.input, STEP_KINDS)}` : undefined),
  })
  .meta({ id: 'Step' }) as unknown as z.ZodType<Step>

export const StepsSchema: z.ZodType<Step[]> = z.array(StepSchema).min(1).max(PACKAGE_LIMITS.steps)

// --- Triggers ---------------------------------------------------------------------------------------------------------------------------

const triggerName = {
  id: IdSchema.describe('The name of this start.'),
  title: TitleSchema.optional(),
}
const limitFields = {
  at_once: z.int().min(1).max(10_000).describe('The most runs at the same time.').optional(),
  per_hour: z.int().min(1).max(1_000_000).describe('The most starts in an hour.').optional(),
}
const triggerFields = {
  case_key: ExpressionSchema.describe('The key of the case for this start, when it is another one than in "case".').optional(),
  limit: z.strictObject(limitFields).describe('Above it, starts wait in line.').optional(),
}
/** For the starts where another program begins the work: it may answer what a run has done, or the run has done it itself. */
const byPrograms = {
  about: ExpressionSchema
    .describe('What a start is about, when something begins it again and again: the number of the order, "${input.order}". With it the Runtime sees when a run begins because of the work of the run before. A ready connection says it by itself.')
    .optional(),
  from: ExpressionSchema
    .describe('Who has sent what begins the run: "${input.email}". Runs that wait in line take turns by it, so that one sender with very many holds up nobody else. For an email of a ready connection the Runtime knows it by itself.')
    .optional(),
  limit: z
    .strictObject({
      ...limitFields,
      in_a_row: z.int().min(1).max(100_000).describe('The most runs in a row about the same thing, when each begins soon after the work of the one before. The next one waits until a person has looked. 20 when nothing is written.').optional(),
      per_sender: z.int().min(1).max(100_000).describe('The most starts in an hour from the same sender. Those after them are held until a person has looked. Without it, nobody is held because of this.').optional(),
    })
    .describe('Above it, starts wait in line, or for a person.')
    .optional(),
}
/** What a letter does that says nothing but thanks (docs/agents/only-thanks.md). */
export const WITH_THANKS = ['begin', 'nothing'] as const
/** What one letter does that comes to two addresses of the company (docs/agents/the-same-letter.md). */
export const WITH_SAME_LETTER = ['join', 'begin'] as const
/** For the starts over which a letter of a person can come. */
const byLetters = {
  thanks: z.enum(WITH_THANKS).describe('What becomes of a letter that says nothing but "Thank you!". "nothing": it begins no run, and the page Starts counts it. "begin": it begins one, like any other. "begin" when nothing is written.').optional(),
  same_letter: z.enum(WITH_SAME_LETTER).describe('What becomes of a letter that came over another way within the last two hours, such as to another address of the company, or that a form has sent twice within two minutes. "join": it stands with the run that has it, and begins none. "begin": each one begins a run. "join" when nothing is written.').optional(),
}
/** The most tries after the first run. */
export const MOST_TRIES_AGAIN = 10
export const TRIED_FAILURES = ['system_away', 'time_up', 'any'] as const
/** How often a run is tried again as a whole when it failed. */
export interface TryAgain {
  times: number
  pause?: string
  longer?: boolean
  not_after?: string
  errors?: (typeof TRIED_FAILURES)[number][]
  tell_each?: boolean
}
const PAUSE_MS = { least: 10_000, most: 24 * 3_600_000 }
const TryAgainSchema: z.ZodType<TryAgain> = z
  .strictObject({
    times: z.int().min(1).max(MOST_TRIES_AGAIN).describe('How often it is tried again after the first run.'),
    pause: DurationSchema.superRefine((value, ctx) => {
      const ms = durationMs(value)
      if (ms !== null && (ms < PAUSE_MS.least || ms > PAUSE_MS.most)) ctx.addIssue({ code: 'custom', message: 'A pause is between "10s" and "24h".' })
    }).describe('The time between the end of a run that failed and the next try. 30 minutes when nothing is written.').optional(),
    longer: z.boolean().describe('Each pause is twice as long as the one before, up to a day.').optional(),
    not_after: z
      .string()
      .regex(TIME_OR_DURATION_PATTERN, 'Write a time of the day such as "06:00", or a duration such as "4h".')
      .describe('No try begins later: "06:00" is the next time that a clock shows it, and "4h" counts from the time for which the first run was planned.')
      .optional(),
    errors: z
      .array(z.enum(TRIED_FAILURES))
      .min(1)
      .max(TRIED_FAILURES.length)
      .refine((all) => new Set(all).size === all.length, 'One of them is there twice.')
      .describe('Which failures are tried again: "system_away", "time_up", or "any". The first two when nothing is written. What a rule or a person has refused is never tried again.')
      .optional(),
    tell_each: z.boolean().describe('The operators hear of each try that failed, and not only after the last one.').optional(),
  })
  .describe('When the run fails, it is tried again as a whole. Nothing is done twice, and when that is not sure, a person is asked.')
  .meta({ id: 'TryAgain' })
/** For the starts where nobody waits for the answer: a person sees a failure at once, and a program asks for it in its request. */
const byItself = { try_again: TryAgainSchema.optional() }

const triggerHead = <Kind extends 'manual' | 'api' | 'event' | 'app' | 'schedule'>(kind: Kind) => ({ ...triggerName, kind: z.literal(kind), ...triggerFields })

const CRON_FIELD = /^(\*|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/[0-9]+)?(,(\*|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/[0-9]+)?)*$/
const CRON_RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]] as const
const CRON_NAMES = [null, null, null, ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']] as const

/** What is wrong with the five fields of a schedule, or null. */
export function cronProblem(value: string): string | null {
  const example = 'Write five fields: minute, hour, day of the month, month, day of the week. "0 6 * * 1-5" is at six on every working day.'
  const fields = value.trim().split(/ +/)
  if (fields.length !== 5 || !fields.every((field) => CRON_FIELD.test(field))) return example
  const names = ['minute', 'hour', 'day of the month', 'month', 'day of the week']
  for (const [index, field] of fields.entries()) {
    const [low, high] = CRON_RANGES[index]!
    for (const part of field.split(',')) {
      const [range = '', every] = part.split('/')
      if (every !== undefined && (Number(every) < 1 || Number(every) > high)) return `"/${every}" is not possible for the ${names[index]}. ${example}`
      if (range === '*') continue
      const numbers = range.split('-').map((word) => (/^[0-9]+$/.test(word) ? Number(word) : (CRON_NAMES[index]?.findIndex((known) => known === word.toUpperCase()) ?? -1) + (index === 3 ? 1 : 0)))
      if (numbers.some((number, place) => number < low || number > high || (!/^[0-9]+$/.test(range.split('-')[place]!) && number === (index === 3 ? 0 : -1)))) return `"${range}" is not possible for the ${names[index]}, which goes from ${low} to ${high}. ${example}`
      if (numbers.length === 2 && numbers[0]! > numbers[1]!) return `"${range}" goes backwards. ${example}`
    }
  }
  return null
}

export const TriggerSchema = z
  .discriminatedUnion(
    'kind',
    [
      z.strictObject({
        ...triggerHead('manual'),
        open_to: OpenToSchema
          .describe('Who may use this start beside the operators and builders of the area: [role:employee]. These people see their own runs and no others.')
          .optional(),
      }),
      z.strictObject({ ...triggerHead('api'), ...byPrograms }),
      z.strictObject({
        ...triggerHead('event'),
        ...byPrograms,
        ...byLetters,
        ...byItself,
        proof: z.enum(['signature', 'access_key']).describe('How the sender shows who it is: a signature over time and body, or an access key.'),
      }),
      z.strictObject({
        ...triggerHead('app'),
        ...byPrograms,
        ...byLetters,
        ...byItself,
        connection: IdSchema.describe('A ready connection of connections.yaml, of the kind "app".'),
        start: IdSchema.describe('What has to happen over there, by its id in the catalogue: "task-finished".'),
        version: AppVersionSchema.describe('The version of it with which the package was tested, in quotes.'),
        with: z.record(FieldNameSchema, JsonSchema).describe('What is chosen there, as fixed values: only this project. The catalogue says what can be chosen.').optional(),
        input: z
          .record(FieldNameSchema, JsonSchema)
          .describe('The input of the run, made of what has happened: "${output.title}". A field of the input that has the same name there goes in by itself.')
          .optional(),
      }),
      z.strictObject({
        ...triggerHead('schedule'),
        ...byItself,
        cron: z
          .string()
          .superRefine((value, ctx) => {
            const problem = cronProblem(value)
            if (problem) ctx.addIssue({ code: 'custom', message: problem })
          })
          .describe('Minute, hour, day of the month, month, day of the week: "0 6 * * 1-5".'),
        time_zone: TimeZoneSchema.describe('The time zone of the schedule, when it is another one than that of the workflow.').optional(),
        when_missed: z.enum(['once', 'never']).describe('When the program was off at that time: do it once, or never late. "once" when nothing is written.').optional(),
        input: z.record(FieldNameSchema, JsonSchema).describe('The input of the run, because nobody gives one.').optional(),
      }),
    ],
    { error: (issue) => (issue.code === 'invalid_union' && (issue.input as { kind?: unknown } | null)?.kind !== undefined ? `A workflow starts by "manual", "api", "event", "app" or "schedule".${kindMeant(issue.input, ['manual', 'api', 'event', 'app', 'schedule'])}` : undefined) },
  )
  .meta({ id: 'Trigger' })
export type Trigger = z.infer<typeof TriggerSchema>
export type AppTrigger = Extract<Trigger, { kind: 'app' }>

// --- The workflow -----------------------------------------------------------------------------------------------------------------------

/**
 * What a workflow keeps from one run for the next one (docs/agents/kept-values.md): a value with a shape, or a long list that only answers
 * whether something is in it. Exactly one of `schema` and `entries`.
 */
export interface KeptValue {
  description?: string
  schema?: DataSchema
  entries?: DataSchema
  /** What it is before the first run. */
  begin?: Json
  /** Each key has a value of its own. */
  key?: string
  keep: string
}

/** An array whose items are texts or numbers can take one more, too. */
export const itemsOfKept = ({ schema, entries }: KeptValue): DataSchema | null => entries ?? (schema?.type === 'array' ? schema.items : null)

export interface Workflow {
  id: string
  title: string
  description?: string
  time_zone: string
  case: { key: string; keep?: string; again?: { open?: AgainOpen; over?: AgainOver; ignore?: string[] }; class?: string }
  triggers: Trigger[]
  input: ObjectData
  kept?: Record<string, KeptValue>
  steps: Step[]
  output?: StepInput
  deadline: string
  /** What all agents of one case may cost together. */
  budget?: { money: Money; tokens?: number }
  on_failure?: { steps: Step[] }
  decides_about?: DecidesAbout
  /** The names of the packages that may call it. Without it, only this package can. */
  open_to?: string[]
  /** Left out: a try begins only while nothing was changed outside. */
  safe_again?: SafeAgain
}

/**
 * What becomes of a start whose case has a run already, when it brings something else than the run began with (#2215): a second letter about the same invoice. `tell`: it stands with the
 * run, and whoever has to say yes reads it first. `wait`: the same, and the run waits until a person has looked. `nothing`: as if it had not come.
 */
export const AGAIN_OPEN = ['tell', 'wait', 'nothing'] as const
export type AgainOpen = (typeof AGAIN_OPEN)[number]
/** The same, when that run is over. `begin`: a new run of the case begins with it. */
export const AGAIN_OVER = ['tell', 'begin', 'nothing'] as const
export type AgainOver = (typeof AGAIN_OVER)[number]

/** How a run that failed can be done again although it has changed something outside. */
export const SAFE_AGAIN = ['from_start', 'from_failed_step'] as const
export type SafeAgain = (typeof SAFE_AGAIN)[number]

/** This workflow decides about a person, such as a customer who wants money back. Each of its runs has a decision record (CNS-5). */
export interface DecidesAbout {
  /** Who it is, for the people who work with the record: "the customer who wrote the letter". */
  person: string
  review: {
    by: string
    /** For the person: how to ask, and until when. */
    how: string
  }
}

const KeptValueSchema: z.ZodType<KeptValue> = z
  .strictObject({
    description: DescriptionSchema.optional(),
    schema: DataSchemaSchema.describe('The shape of the value.').optional(),
    entries: DataSchemaSchema.describe('The shape of one entry of a long list, a text or a whole number. The list takes up to a million of them, keeps only a digest of each one, and answers whether something is in it.').optional(),
    begin: JsonSchema.describe('What it is before the first run: 0. Without it there is no value then, and "is_missing(${kept.last-letter})" is true.').optional(),
    key: ExpressionSchema.describe('Each key has a value of its own: "${input.customerId}". Without it there is one value for all runs.').optional(),
    keep: DurationSchema.describe('For how long, such as "400d", counted from its last change. After it, the value is gone. Of a long list each entry has its own time.'),
  })
  .superRefine((value, ctx) => {
    if ((value.schema === undefined) === (value.entries === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'Say what is kept: either "schema" for a value, or "entries" for a long list that only answers whether something is in it.' })
      return
    }
    if (value.entries && !isKeptItem(value.entries)) ctx.addIssue({ code: 'custom', message: 'An entry of a long list is a text or a whole number.', path: ['entries', 'type'] })
    if (value.schema && holdsFile(value.schema)) ctx.addIssue({ code: 'custom', message: 'A file belongs to the case in which somebody gave it, and is deleted with it. Keep its number in your system, or what you have read in it.', path: ['schema'] })
    if (value.begin === undefined) return
    if (value.entries) ctx.addIssue({ code: 'custom', message: 'A long list begins empty. Take "begin" out.', path: ['begin'] })
    else for (const problem of checkData(value.schema!, value.begin)) ctx.addIssue({ code: 'custom', message: problem.message, path: ['begin', ...problem.path] })
  })
const holdsFile = (schema: DataSchema): boolean => (schema.type === 'object' ? Object.values(schema.properties).some(holdsFile) : schema.type === 'array' ? holdsFile(schema.items) : schema.type === 'string' && schema.format === 'file')
const isKeptItem = (schema: DataSchema): boolean => (schema.type === 'string' && schema.format !== 'file') || schema.type === 'integer'

export const WorkflowSchema: z.ZodType<Workflow> = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    time_zone: TimeZoneSchema,
    case: z
      .strictObject({
        key: ExpressionSchema.describe('What makes two starts the same case: "${input.invoiceId}". One value, because an expression does not put texts together.'),
        keep: DurationSchema.describe('For this time, the same key gives the run that is there. 30 days when nothing is written.').optional(),
        again: z
          .strictObject({
            open: z.enum(AGAIN_OPEN).describe('While the run is open. "tell": it stands with the run, and whoever has to say yes reads it first. "wait": the same, and the run waits before its next step until an operator has looked. "nothing": as if it had not come. "tell" when nothing is written.').optional(),
            over: z.enum(AGAIN_OVER).describe('When the run is over. "tell": it stands with the run, and the page Problems says that nobody has read it. "begin": a new run of the case begins with it. "nothing": as if it had not come. "tell" when nothing is written.').optional(),
            ignore: z.array(FieldNameSchema).min(1).max(PACKAGE_LIMITS.fields).superRefine(noneTwice).describe('Fields of the input that are nothing new alone, such as the time at which something was sent or the number of an email.').optional(),
          })
          .describe('What becomes of something else that comes for the same case, such as a second letter about the same invoice. Exactly the same once more is never something else.')
          .optional(),
        class: z.union([z.enum(INFORMATION_CLASSES), ExpressionSchema]).describe('The class of its information, for the rules of the organisation: one that every case has, such as "protected", or the field that says it, such as "${input.class}". A marking in the texts of the case counts too: the higher one holds. What is no class counts as the highest that a rule names.').optional(),
      })
      .describe('One piece of business work. The same case is not started twice.'),
    triggers: z
      .array(TriggerSchema)
      .max(PACKAGE_LIMITS.triggers)
      .superRefine((triggers, ctx) => {
        const seen = new Set<string>()
        triggers.forEach(({ id }, index) => {
          if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `The id "${id}" is there twice in the triggers.`, path: [index, 'id'] })
          seen.add(id)
        })
      })
      .describe('What starts it. An empty list for a workflow that only other workflows use.'),
    input: ObjectDataSchema.describe('What is known at the start.'),
    kept: atMost(z.record(IdSchema, KeptValueSchema), 1, PACKAGE_LIMITS.keptValues, 'values')
      .describe('What this workflow keeps from one run for the next one, by its name. A step of the kind "remember" changes it, and "${kept.last-letter}" is the value as this run has found it when it began.')
      .optional(),
    steps: StepsSchema.describe('One after the other, unless "after" says something else.'),
    output: outputMap.describe('What the workflow gives: { refundId: "${steps.book.output.refundId}" }.').optional(),
    deadline: DurationSchema.describe('After this time the case is overdue: the run ends, and "on_failure" is done.'),
    budget: z
      .strictObject({
        money: MoneySchema.describe('What the calls of models may cost in one case.'),
        tokens: z.int().min(1).max(PACKAGE_LIMITS.tokens).describe('Tokens of one case, read and written.').optional(),
      })
      .describe('What all agents of one case may cost together, also those of the workflows that a step starts. Without it, only the budget of each agent counts.')
      .optional(),
    on_failure: z.strictObject({ steps }).describe('What is done when the run fails or is overdue.').optional(),
    open_to: CallersSchema.describe('The packages that may use this workflow as a step, by their names: [offers]. It runs with the rights, limits and approvals of this package, and only what stands in "output" goes back. Without it, no other package can.').optional(),
    safe_again: z
      .enum(SAFE_AGAIN)
      .describe('How a run that failed can be tried again although it has changed something outside: "from_start", because the systems take the same work twice without harm, or "from_failed_step", which goes on where it failed. Without it, it is only tried again while nothing was changed outside.')
      .optional(),
    decides_about: z
      .strictObject({
        person: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('Who it is, for the people who work here: "the customer who wrote the letter".'),
        review: z
          .strictObject({
            by: RoleSchema.describe('Who can look at the decision again, and change it: "role:finance-head".'),
            how: text({ max: PACKAGE_LIMITS.reason }).describe('How the person asks for that, and until when. The person reads these words.'),
          })
          .describe('A decision about a person can be looked at again by another person.'),
      })
      .describe('Only for a workflow that decides about a person. Then each run has a decision record: what was decided, why, with which data, and how to ask for a review. The "message" of each "end" says to the person what was decided.')
      .optional(),
  })
  .superRefine((workflow, ctx) => {
    const { properties } = (workflow as Workflow).input
    ;(workflow as Workflow).case.again?.ignore?.forEach((field, index) => {
      if (!Object.hasOwn(properties, field)) ctx.addIssue({ code: 'custom', message: `The input has no field "${field}".${didYouMean(field, Object.keys(properties))}`, path: ['case', 'again', 'ignore', index] })
    })
    const seen = new Set<string>()
    let count = 0
    walkSteps(workflow as Workflow, (step, path) => {
      count++
      if (seen.has(step.id)) ctx.addIssue({ code: 'custom', message: `The id "${step.id}" is there twice in this workflow. Every step has its own, also inside other steps.`, path: [...path, 'id'] })
      seen.add(step.id)
    })
    if ((workflow as Workflow).decides_about) {
      let ends = 0
      walkSteps(workflow as Workflow, (step, path) => {
        if (step.kind !== 'end') return
        ends++
        if (step.message === undefined) ctx.addIssue({ code: 'custom', message: 'This workflow decides about a person ("decides_about"). Say to this person in "message" what was decided.', path: [...path, 'message'] })
      })
      if (ends === 0) ctx.addIssue({ code: 'custom', message: 'A workflow that decides about a person needs a step of the kind "end" with a "message" that says what was decided.', path: ['decides_about'] })
    }
    if (count > PACKAGE_LIMITS.steps) ctx.addIssue({ code: 'custom', message: `This workflow has ${count} steps, with those inside other steps. At most ${PACKAGE_LIMITS.steps} are possible. Move some of them into a workflow of their own.`, path: ['steps'] })
  })
  .meta({ id: 'Workflow', title: 'Workflow' }) as unknown as z.ZodType<Workflow>

// --- Going through the steps ------------------------------------------------------------------------------------------------------------

export type StepPath = (string | number)[]

/** The lists of steps inside a step, each with its place under the step. */
export function listsInside(step: Step): { steps: Step[]; path: StepPath }[] {
  const lists: { steps: Step[]; path: StepPath }[] = []
  if (step.kind === 'choose' || step.kind === 'parallel') step.branches.forEach((branch, index) => lists.push({ steps: branch.steps, path: ['branches', index, 'steps'] }))
  if (step.kind === 'choose' && step.otherwise) lists.push({ steps: step.otherwise.steps, path: ['otherwise', 'steps'] })
  if (step.kind === 'each' || step.kind === 'repeat') lists.push({ steps: step.steps, path: ['steps'] })
  if (step.kind !== 'end' && typeof step.on_failure === 'object') lists.push({ steps: step.on_failure.steps, path: ['on_failure', 'steps'] })
  return lists
}

/** The workflow of this package that a step starts. Null: it starts none, or one of another package. */
export const ownWorkflowOf = (step: Step): string | null => (step.kind === 'workflow' && step.package === undefined ? step.workflow : null)

/** The agent that works in this step, or null. */
export const agentOfStep = (step: Step): string | null => (step.kind === 'agent' || step.kind === 'improve' || step.kind === 'plan' || step.kind === 'computer' || step.kind === 'workbench' ? step.agent : null)

/** Goes through every step of a workflow, those inside others too, in the order of the file. `list` is the list in which the step stands. */
export function walkSteps(workflow: Pick<Workflow, 'steps' | 'on_failure'>, visit: (step: Step, path: StepPath, list: Step[]) => void): void {
  const walk = (list: Step[], path: StepPath) => {
    list.forEach((step, index) => {
      visit(step, [...path, index], list)
      for (const inside of listsInside(step)) walk(inside.steps, [...path, index, ...inside.path])
    })
  }
  walk(workflow.steps, ['steps'])
  if (workflow.on_failure) walk(workflow.on_failure.steps, ['on_failure', 'steps'])
}

/** The workflow itself, and those that its steps start, by their ids. One that is not there is left out. */
export function workflowsOf(workflows: Readonly<Record<string, Workflow>>, id: string): ReadonlyMap<string, Workflow> {
  const found = new Map<string, Workflow>()
  const add = (one: string): void => {
    if (found.has(one) || !Object.hasOwn(workflows, one)) return
    const workflow = workflows[one]!
    found.set(one, workflow)
    walkSteps(workflow, (step) => {
      const inside = ownWorkflowOf(step)
      if (inside !== null) add(inside)
    })
  }
  add(id)
  return found
}

/**
 * Compares two places in a run of `workflow`: steps in the order of the file, and those of an `each` in the order of its list, so `book/2` comes
 * before `book/10`. `pay/1>book` is the step `book` of the run that the step `pay/1` has started.
 */
export function byPlace(workflows: Readonly<Record<string, Pick<Workflow, 'steps' | 'on_failure'>>>, workflow: string): (a: string, b: string) => number {
  type Known = { number: number; starts: string | null }
  const known = new Map<string, Map<string, Known>>()
  const stepsOf = (id: string): Map<string, Known> => {
    const steps = new Map<string, Known>()
    if (Object.hasOwn(workflows, id)) walkSteps(workflows[id]!, (step) => void steps.set(step.id, { number: steps.size, starts: ownWorkflowOf(step) }))
    known.set(id, steps)
    return steps
  }
  const numbered = (place: string): string => {
    let inside: string | null = workflow
    return place.split('>').map((key) => {
      const [id = '', ...loops] = key.split('/')
      const step: Known | undefined = inside === null ? undefined : (known.get(inside) ?? stepsOf(inside)).get(id)
      inside = step?.starts ?? null
      return [step?.number ?? id, ...loops].join('/')
    }).join('/')
  }
  return (a, b) => IN_NUMBERS.compare(numbered(a), numbered(b))
}
const IN_NUMBERS = new Intl.Collator('en', { numeric: true })

/** For each step of one list, the ids of the steps that must be finished before: `after`, or the step that stands before it. */
export function stepsBefore(list: readonly Step[]): Map<string, readonly string[]> {
  return new Map(list.map((step, index) => [step.id, step.after ?? (index === 0 ? [] : [list[index - 1]!.id])]))
}

/**
 * Gives for each step of one list everything that is finished before it: the steps in its `after`, and all that these waited for. What was
 * found for one step is kept for the others, because 200 steps that each name all earlier ones have millions of ways back. A name that is
 * not in the list is given like any other, and in a circle a step stands before itself.
 */
export function finishedBefore(list: readonly Step[]): (id: string) => ReadonlySet<string> {
  const before = stepsBefore(list)
  const known = new Map<string, ReadonlySet<string>>()
  return (id) => {
    const kept = known.get(id)
    if (kept) return kept
    const all = new Set<string>()
    const open = [...(before.get(id) ?? [])]
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (all.has(next)) continue
      all.add(next)
      const behind = known.get(next)
      if (behind) for (const one of behind) all.add(one)
      else open.push(...(before.get(next) ?? []))
    }
    known.set(id, all)
    return all
  }
}
