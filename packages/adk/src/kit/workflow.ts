/**
 * A workflow in code. The function that describes it is called once, when the package is built: each call of `w.agent`, `w.rule`,
 * `w.action` and the others writes one step down, in the order of the calls. Nothing waits and nothing runs here, so a workflow stays data:
 * the canvas can show it, and the Runtime can continue it after a week.
 *
 * So `if` and a loop of JavaScript decide when the package is built, not in a run. A loop that makes ten steps is fine. A decision about
 * a value of the case is the step `choose`.
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import { askShape, type DataSchema, type Outside, type FormField } from '@nexgile/agent-spec/schema'
import { type AgentEntry, type AnswerSourcesSpec, sourcesOf } from './agent.ts'
import { askingOf, type MailSpec, type NeverBy, type QuestionMailWords, type QuestionOutsideSpec } from './asks.ts'
import { dataOf, list, objectOf, optional, type AnswerClock, type DecimalText, type Day, type Described, type Duration, type Field, type Fields, type FieldSpec, type HoldsOf, type OptionalNames, type PersonNames, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, makeEntry, needs, only, said, titleOf, type Compiler, type Entry, type Money, type Ref, type Role } from './entry.ts'
import { conditionText, describing, expressionText, isExpr, itemsOf, namedValue, passedOn, pathOf, root, runRoot, schemaOfValue, templateText, touch, type AnyExpr, type Condition, type ExprOf, type IntegerExpr, type Language, type ListExpr, type NamedExpr, type ObjectExpr, type RunExpr, type SpecOf, type TextExpr, type UnknownExpr, type ValueFor } from './expr.ts'
import { isKept, keptOf, WAY_FIELDS, type GivenByWay, type Kept, type KeptWay } from './kept.ts'
import { givenByKeeping, KEEPING_FIELDS, keepingFields, type KeepEach, type KeepOne, type KeptDocument } from './kept-documents.ts'
import type { With as WithMore } from './list-types.ts'
import {
  givenByProtecting, PROTECT_FIELDS, protectFields, type CheckedSignature, type CheckingSignature, type Decrypted, type Decrypting, type Encrypted, type Encrypting, type ProtectMethod, type SignedValue, type Signing,
} from './protected.ts'
import type { ActionEntry, ReadEntry, RuleEntry, Sent } from './map.ts'
import { isOther, writtenOther, type OtherWorkflow } from './others.ts'
import { CLASSIFY_FIELDS, classifyFields, IMPROVE_FIELDS, improveFields, RANK_FIELDS, rankFields, type Classified, type Classifying, type Improved, type Improving, type Ranked, type Ranking } from './scores.ts'
import type { ScriptEntry } from './scripts.ts'
import { BROWSER_FIELDS, COMPUTER_FIELDS, computerFields, type ComputerWork, type WorkedOn } from './computers.ts'
import { WORKBENCH_CHECKS_FIELDS, WORKBENCH_FIELDS, WORKBENCH_NETWORK_FIELDS, WORKBENCH_REPOSITORY_FIELDS, WORKBENCH_WORK_FIELDS, workbenchFields, type WorkbenchSpec, type WorkbenchWork, type WorkedAt } from './workbenches.ts'
import { PLAN_FIELDS, planFields, type Planned, type Planning } from './plans.ts'
import { callerPlace, sayPlace, type CodePlace } from './place.ts'
import { givenByWriting, WRITTEN_FIELDS, writtenFields, type FileFromRows, type FileOfData, type FileWithPlaces, type WrittenFile } from './written-files.ts'

export const WORKFLOW_FIELDS = ['title', 'description', 'timeZone', 'case', 'triggers', 'input', 'kept', 'deadline', 'openTo', 'budget', 'onFailure', 'safeAgain', 'decidesAbout'] as const
export const TRIGGER_FIELDS = ['id', 'title', 'kind', 'openTo', 'caseKey', 'about', 'from', 'limit', 'proof', 'cron', 'timeZone', 'whenMissed', 'connection', 'start', 'version', 'with', 'input', 'thanks', 'sameLetter', 'tryAgain'] as const
export const TRY_AGAIN_FIELDS = ['times', 'pause', 'longer', 'notAfter', 'errors', 'tellEach'] as const
/** What every step can say beside what it does. */
export const STEP_OPTIONS = ['title', 'description', 'after', 'when', 'onFailure', 'retry', 'timeout'] as const
export const STEP_FIELDS = {
  ask: ['to', 'question', 'form', 'deadline', 'standIn', 'giveUp', 'clock', 'neverBy', 'mail', 'outside'],
  choose: ['branches', 'otherwise'],
  branch: ['title', 'when', 'steps'],
  parallel: ['branches', 'atOnce'],
  each: ['atOnce', 'max'],
  repeat: ['max'],
  wait: ['for', 'until', 'event', 'key', 'deadline', 'output'],
  data: ['only'],
  rows: ['sheet', 'header', 'language', 'where'],
  column: ['heading', 'column', 'type', 'optional'],
  code: ['connection', 'function', 'version', 'with', 'output'],
  remember: WAY_FIELDS,
  keepInKnowledge: KEEPING_FIELDS,
  ...PROTECT_FIELDS,
  writeFile: WRITTEN_FIELDS,
  classify: CLASSIFY_FIELDS,
  rank: RANK_FIELDS,
  improve: IMPROVE_FIELDS,
  plan: PLAN_FIELDS,
  computer: COMPUTER_FIELDS,
  browser: BROWSER_FIELDS,
  workbench: WORKBENCH_WORK_FIELDS,
  bench: WORKBENCH_FIELDS,
  network: WORKBENCH_NETWORK_FIELDS,
  repository: WORKBENCH_REPOSITORY_FIELDS,
  checks: WORKBENCH_CHECKS_FIELDS,
  end: ['id', 'title', 'description', 'after', 'when', 'state', 'message'],
  retry: ['attempts', 'wait', 'errors'],
  formField: ['id', 'label', 'kind', 'help', 'required', 'options', 'min', 'max', 'maxLength', 'maxBytes', 'types', 'reading'],
} as const

/** When a run fails, it is tried again as a whole. Nothing is done twice: when that is not sure, a person is asked. */
export interface TryAgain {
  /** How often, after the first run: up to 10. */
  times: number
  /** Between the end of a run that failed and the next one. 30 minutes when nothing is written. */
  pause?: Duration
  /** Each pause is twice as long as the one before, up to a day. */
  longer?: boolean
  /** No try begins later: a time of the day such as `'06:00'`, or a duration such as `'4h'`. */
  notAfter?: string
  /** Which failures. A system that was away and a time that was up when nothing is written. What a rule or a person has refused is never tried again. */
  errors?: readonly ('system_away' | 'time_up' | 'any')[]
  /** The operators hear of each try that failed, and not only after the last one. */
  tellEach?: boolean
}

type Trigger =
  | {
      id: string
      title?: string
      kind: 'manual'
      /** Who may use this start beside the operators and builders of the area: `[role('employee')]`. These people see their own runs and no others. */
      openTo?: readonly Role[]
      caseKey?: string
      limit?: { atOnce?: number; perHour?: number }
    }
  | { id: string; title?: string; kind: 'api'; caseKey?: string; /** What a start is about, such as the number of the order: '${input.order}'. */ about?: string; /** Who has sent it: '${input.email}'. Runs that wait in line take turns by it. */ from?: string; limit?: { atOnce?: number; perHour?: number; /** The most runs in a row about the same thing. */ inARow?: number; /** The most starts in an hour from the same sender. Those after them are held until a person has looked. */ perSender?: number } }
  | { id: string; title?: string; kind: 'event'; /** How the sender shows who it is. */ proof: 'signature' | 'access_key'; caseKey?: string; /** As for a start of the kind "api". */ about?: string; from?: string; /** What becomes of a letter that says nothing but "Thank you!": 'nothing' begins no run with it, and the page Starts counts it. */ thanks?: 'begin' | 'nothing'; /** What becomes of a letter that came over another way within the last two hours, such as to another address of the company, or that a form has sent twice: 'join' puts it to the run that has it, and 'begin' begins a run with each. 'join' when nothing is written. */ sameLetter?: 'join' | 'begin'; limit?: { atOnce?: number; perHour?: number; inARow?: number; perSender?: number }; tryAgain?: TryAgain }
  | {
      id: string
      title?: string
      /** Something has happened at a system of the catalogue of ready connections. */
      kind: 'app'
      /** The connection, as the package calls it. */
      connection: string
      /** What has to happen, by its id in the catalogue: "task-finished". */
      start: string
      /** The version of it with which the package was tested. */
      version: string
      /** What is chosen there, as fixed values: only this project. */
      with?: { readonly [name: string]: Sent }
      /** The input of the run, made of what has happened. A field of the input with the same name there goes in by itself. */
      input?: { readonly [name: string]: Sent } | ((given: { output: UnknownExpr }) => { readonly [name: string]: Sent })
      caseKey?: string
      /** As for a start of the kind "api", beside what the connection says by itself. */
      about?: string
      /** As for a start of the kind "api". For an email the Runtime knows it by itself. */
      from?: string
      /** As for a start of the kind "event". */
      thanks?: 'begin' | 'nothing'
      /** As for a start of the kind "event". */
      sameLetter?: 'join' | 'begin'
      limit?: { atOnce?: number; perHour?: number; inARow?: number; perSender?: number }
      tryAgain?: TryAgain
    }
  | {
      id: string
      title?: string
      kind: 'schedule'
      /** Minute, hour, day of the month, month, day of the week: "0 6 * * 1-5". */
      cron: string
      timeZone?: string
      /** When the program was off at that time: do it once, or never late. */
      whenMissed?: 'once' | 'never'
      /** The input of the run, because nobody gives one. */
      input?: { readonly [name: string]: Sent }
      caseKey?: string
      limit?: { atOnce?: number; perHour?: number }
      tryAgain?: TryAgain
    }

/** One field of the form of a question. The answers are the output of the step, each under the id of its field. */
export type FormFieldSpec =
  | { id: string; label: string; kind: 'choice'; help?: string; required?: boolean; options: readonly { value: string; label: string }[] }
  | { id: string; label: string; kind: 'number'; help?: string; required?: boolean; min?: DecimalText; max?: DecimalText }
  | { id: string; label: string; kind: 'date'; help?: string; required?: boolean; min?: Day; max?: Day }
  | { id: string; label: string; kind: 'text'; help?: string; required?: boolean; maxLength?: number }
  | { id: string; label: string; kind: 'file'; help?: string; required?: boolean; maxBytes?: number; types?: readonly string[]; reading?: 'text' | 'everything' | 'itself' }

/** A step that was written down. Others use its result, and name it in `after`. */
export interface Step<Output = UnknownExpr> {
  readonly id: string
  /** What the step gives, for the steps after it. */
  readonly output: Output
}

/** A function that writes steps down. What it gives back is passed on to the code that called the step around it. */
type Steps<I extends Shape = Shape, Given = unknown> = (steps: StepBuilder<I>) => Given

export interface StepOptions<I extends Shape = Shape> {
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  description?: string
  /** The steps of the same list that must be finished before. Without it: the step that stands before this one. An empty list: none. */
  after?: readonly (Step<unknown> | string)[]
  /** False: the step is skipped. */
  when?: Condition
  /** What happens when this step fails: stop, continue, or steps of its own and then one of the two. */
  onFailure?: 'stop' | 'continue' | { steps: Steps<I>; then: 'stop' | 'continue' }
}
/** Of a step in which an agent works. */
export interface AgentOptions<I extends Shape = Shape> extends WorkOptions<I> {
  /** Whether every sentence of the answer needs a source, in place of what the file of the agent says: `{ everySentence: true, least: '1' }`. */
  sources?: AnswerSourcesSpec
}
export interface WorkOptions<I extends Shape = Shape> extends StepOptions<I> {
  /** Trying again after a failure. Without it, there is one attempt. An action is only repeated when it is proven that nothing has happened. */
  retry?: { attempts: number; wait: Duration; errors?: 'before_effect' | 'any_error' }
  /** The longest time of one attempt. */
  timeout?: Duration
}

/** What the step of a script can say. */
export interface ScriptOptions<I extends Shape = Shape> extends StepOptions<I> {
  /** Asking for a box again when there was none. Without it, there is one attempt. */
  retry?: { attempts: number; wait: Duration }
}

/** What a step that writes a file can say beside the file. */
export interface WritingOptions<I extends Shape = Shape> extends StepOptions<I> {
  /** Trying again when a PDF could not be made. Without it, there is one attempt. What does not fit into a template will not fit the next time. */
  retry?: { attempts: number; wait: Duration }
}

/** The input that a step gives: each needed field, as a value of the case or a fixed value. Whoever the run works for, the Runtime writes in itself. */
export type With<I extends Shape> = { readonly [Name in Exclude<keyof I, OptionalNames<I> | PersonNames<I>>]: ValueFor<I[Name]> } & { readonly [Name in Exclude<OptionalNames<I>, PersonNames<I>>]?: ValueFor<I[Name]> }

export interface Branch<I extends Shape = Shape, Given = unknown> {
  title?: string
  /** True: this branch is taken. */
  when: Condition
  steps: Steps<I, Given>
}

/** A branch without a condition: its steps, or its steps with a title. */
type Way<I extends Shape, Given = unknown> = Steps<I, Given> | { title?: string; steps: Steps<I, Given> }
/** What the function of a branch gave back: mostly a step of the branch that the code after it needs. */
type GivenBy<W> = W extends (...args: never[]) => infer Given ? Given : W extends { steps: (...args: never[]) => infer Given } ? Given : undefined

type ResultFields = { readonly [field: string]: AnyExpr | string }
type FieldsMade<Made> = { readonly [Name in keyof Made]: SpecOf<Made[Name]> }
/** What later steps can use of a step `data`: all that its function gave back. */
type ResultsOf<Given> = [Given] extends [ResultFields] ? NamedExpr<Given> : UnknownExpr

/** What stands in the cells of a column of a file, as the format calls it. `time` is a day with a time by the clock of the workflow. */
interface CellWords {
  text: 'text'
  whole: 'integer'
  decimal: 'decimal'
  date: 'date'
  time: 'date-time'
  boolean: 'boolean'
}
/** One column of a table in a file. It is found by its `heading`, which is the name of the field when nothing is said, or by its letter. */
export interface ColumnSpec {
  readonly heading?: string
  /** `'C'`, where a heading is missing or is there twice. */
  readonly column?: string
  /** What stands in its cells: `'text'` when nothing is said. */
  readonly type?: keyof CellWords
  /** A cell may be empty. The field is left out then. */
  readonly optional?: true
}
interface FileRowsOptions<Of extends Columns> {
  /** The name of the sheet, or its number among those that Excel shows. The first one when nothing is said. */
  sheet?: string | number
  /** The number of the row with the headings. Without it, the first row that has all of them. */
  header?: number
  /** How numbers are written that stand in the file as a text: `'de'` for 1.234,50. */
  language?: Language
  /** Only the rows in which these columns have this value, or one of this list. The others are passed over while the file is read, so it can have a million rows. */
  where?: { readonly [Name in keyof Of]?: AnyExpr | string }
}
type Columns = { readonly [field: string]: ColumnSpec }
type CellOf<Column extends ColumnSpec> = Column extends { type: infer Type extends keyof CellWords } ? CellWords[Type] : 'text'
/** One row: what is optional may be missing. */
type RowOf<Of extends Columns> = { readonly [Name in keyof Of]: Of[Name] extends { optional: true } ? Field<HoldsOf<CellOf<Of[Name]>>, true> : CellOf<Of[Name]> }

/** The functions that write the results of a step `data` down. A result that is written here can be used by those after it. */
export interface ResultBuilder {
  /**
   * One result with its name. `holds` says what is in it when nobody can know that, such as the value of a text of JSON.
   *
   * @example
   * const large = data.result('large', every.output.where('total', '>', '100'))
   */
  result<const Holds extends FieldSpec>(name: string, value: AnyExpr | string, holds: Holds): ExprOf<Holds>
  result(name: string, value: string): UnknownExpr
  result<Value extends AnyExpr>(name: string, value: Value): Value
  /**
   * A list with fields that are calculated for each item. The item keeps its other fields, or holds `only` the new ones.
   *
   * @example
   * const halves = data.each('halves', large, (invoice) => ({ half: invoice.total.dividedBy('2').rounded(2) }))
   */
  each<Item extends FieldSpec, Made extends ResultFields>(name: string, items: ListExpr<Item>, fields: (item: ExprOf<Item>, index: IntegerExpr) => Made, options: { only: true }): ListExpr<FieldsMade<Made>>
  each<Item extends FieldSpec, Made extends ResultFields>(name: string, items: ListExpr<Item>, fields: (item: ExprOf<Item>, index: IntegerExpr) => Made, options?: { only?: boolean }): ListExpr<WithMore<Item, FieldsMade<Made>>>
  each(name: string, items: UnknownExpr | string, fields: (item: UnknownExpr, index: IntegerExpr) => ResultFields, options?: { only?: boolean }): ListExpr
  /**
   * The rows of an Excel or CSV file as a list, with a field for each column. A cell that is not what its column says stops the step, with its place.
   *
   * @example
   * const lines = data.rows('lines', w.input.file, { part: { heading: 'Part number' }, pieces: { heading: 'Pieces', type: 'whole' } }, { sheet: 'Order' })
   * const prices = data.rows('prices', w.input.prices, { part: {}, price: { type: 'decimal' } }, { where: { part: lines.pick('part') } })
   */
  rows<const Of extends Columns>(name: string, file: TextExpr | UnknownExpr | string, columns: Of, options?: FileRowsOptions<Of>): ListExpr<RowOf<Of>>
}

/** The functions that write steps down. `w` in `workflow(id, spec, (w) => …)`, and `b` inside a branch, a loop or `onFailure`. */
export interface StepBuilder<I extends Shape = Shape> {
  /** The input of the workflow. */
  readonly input: ObjectExpr<I>
  /** The run: its id, its case, and when it started. */
  readonly run: RunExpr

  /**
   * An agent works on the case.
   *
   * @example
   * const facts = w.agent('read-letter', reader, { letter: w.input.letter }, { retry: { attempts: 2, wait: '10s', errors: 'any_error' } })
   */
  agent<AI extends Shape, AO extends Shape>(id: string, agent: Ref<AgentEntry<AI, AO>>, ...rest: {} extends With<AI> ? [input?: With<AI>, options?: AgentOptions<I>] : [input: With<AI>, options?: AgentOptions<I>]): Step<ObjectExpr<AO>>
  /**
   * Reads from a business system.
   *
   * @example
   * const found = w.read('invoice', getInvoice, { invoiceId: facts.output.invoiceId })
   */
  read<RI extends Shape, RO extends FieldSpec>(id: string, read: Ref<ReadEntry<RI, RO>>, ...rest: {} extends With<RI> ? [input?: With<RI>, options?: WorkOptions<I>] : [input: With<RI>, options?: WorkOptions<I>]): Step<ExprOf<RO>>
  /**
   * A rule decides.
   *
   * @example
   * const verdict = w.rule('decide', refundAllowed, { amount: facts.output.amount, status: found.output.status })
   */
  rule<RI extends Shape, RO extends Shape>(id: string, rule: Ref<RuleEntry<RI, RO>>, input: With<RI>, options?: StepOptions<I>): Step<ObjectExpr<RO>>
  /**
   * Changes something in a business system, through the gateway: with its key, its limit, its approval and its check.
   *
   * @example
   * w.action('book-now', bookRefund, { invoiceId: facts.output.invoiceId, amount: facts.output.amount }, { onFailure: 'stop' })
   */
  action<AI extends Shape, AO extends Shape>(id: string, action: Ref<ActionEntry<AI, AO>>, input: With<AI>, options?: WorkOptions<I>): Step<ObjectExpr<AO>>
  /**
   * Asks a person. The answers are the output of the step, each under the id of its field. "mail" holds the words of the email, and
   * "outside" people outside the company who may answer. With "enough" there, the output has two fields more: `reached` says whether enough have
   * said yes, and `answers` what each of them has said. "neverBy" are those who must not answer, because it is about them: `neverBy: [input.employee]`.
   *
   * @example
   * const answer = w.ask('ask-finance', { to: role('finance-lead'), question: `What happens with ${facts.output.invoiceId}?`, form: [{ id: 'note', label: 'What now?', kind: 'text', required: true }], deadline: '48h' })
   */
  ask(id: string, question: { to: Role; question: string | AnyExpr; form: readonly FormFieldSpec[]; deadline: Duration; standIn?: Role; giveUp?: Duration; clock?: AnswerClock; neverBy?: NeverBy; mail?: MailSpec<QuestionMailWords>; outside?: QuestionOutsideSpec } & StepOptions<I>): Step
  /**
   * Decides which way the case goes, with one condition: "yes" when it is true, "no" when it is not.
   * What the function of a branch gives back is there afterwards under the name of the branch: so the code after it can use a step of a branch.
   *
   * @example
   * const allowed = w.choose('allowed', verdict.output.allowed, {
   *   yes: (b) => b.action('book', bookRefund, { invoiceId: facts.output.invoiceId, amount: facts.output.amount }, { onFailure: 'stop' }),
   *   no: (b) => b.end('refused', { message: `You do not get the money back. ${answer.output.note}` }),
   * })
   * // what the branch gave back is there after the step: allowed.yes.output.refundId
   */
  choose<Yes, No = undefined>(id: string, when: Condition, ways: { yes: Steps<I, Yes>; no?: Steps<I, No> }, options?: StepOptions<I>): Step<never> & { readonly yes: Yes; readonly no: No }
  /**
   * Decides which way the case goes, with branches by name: the first one that is true is taken, and "otherwise" when none is.
   * What the function of a branch gives back is there afterwards under the name of the branch.
   *
   * @example
   * w.choose('size', {
   *   branches: { large: { when: facts.output.amount.above('500'), steps: (b) => b.end('too-large') } },
   *   otherwise: (b) => b.end('small'),
   * })
   */
  choose<const Branches extends { readonly [id: string]: Branch<I> }, Otherwise = undefined>(
    id: string,
    ways: { branches: Branches; otherwise?: Way<I, Otherwise> } & StepOptions<I>,
  ): Step<never> & { readonly branches: { readonly [Name in keyof Branches]: GivenBy<Branches[Name]> }; readonly otherwise: Otherwise }
  /**
   * Does all branches, side by side. What the function of a branch gives back is there afterwards under the name of the branch.
   *
   * @example
   * const look = w.parallel('look', {
   *   branches: {
   *     invoice: (b) => b.read('look-invoice', getInvoice, { invoiceId: facts.output.invoiceId }),
   *     refund: (b) => b.read('look-refund', getRefund, { invoiceId: facts.output.invoiceId }),
   *   },
   * })
   * // what each branch gave back: look.branches.invoice.output.status
   */
  parallel<const Branches extends { readonly [id: string]: Way<I> }>(id: string, ways: { branches: Branches; atOnce?: number } & StepOptions<I>): Step<never> & { readonly branches: { readonly [Name in keyof Branches]: GivenBy<Branches[Name]> } }
  /**
   * Does the steps for each item of a list. What the function gives back is what each item gives.
   *
   * @example
   * w.each('refunds', every.output, { atOnce: 1, max: 50 }, (b, item) => {
   *   const done = b.action('book-each', bookRefund, { invoiceId: item.id, amount: item.total })
   *   return { refundId: done.output.refundId }
   * })
   */
  each<Item extends FieldSpec>(id: string, items: ListExpr<Item> | UnknownExpr | string, limits: { atOnce: number; max: number } & StepOptions<I>, steps: (steps: StepBuilder<I>, item: ExprOf<Item>, index: IntegerExpr) => void | { readonly [name: string]: Sent }): Step
  /**
   * Does the steps again until the condition is true. The function gives back that condition, and what the last round gives.
   *
   * @example
   * w.repeat('wait-for-payment', { max: 10 }, (b) => {
   *   const now = b.read('look-again', getInvoice, { invoiceId: facts.output.invoiceId })
   *   return { until: now.output.status.is('paid') }
   * })
   */
  repeat(id: string, limits: { max: number } & StepOptions<I>, steps: (steps: StepBuilder<I>) => { until: Condition; output?: { readonly [name: string]: Sent } }): Step
  /**
   * Waits: for a time, until a moment, or for an event.
   *
   * @example
   * w.wait('cool-off', { for: '2d' })
   */
  wait<const O extends Shape = {}>(id: string, what: ({ for: Duration } | { until: AnyExpr | string } | { event: string; key: AnyExpr | string; deadline: Duration; output?: Described<O> }) & StepOptions<I>): Step<ObjectExpr<O>>
  /**
   * Reshapes what is there: puts lists together, groups them, writes days and numbers in another form. It reads and changes nothing outside.
   * What the function gives back are the results that later steps use. One that another result needs is written down before, with `data.result`
   * or `data.each`.
   *
   * @example
   * const open = w.data('open', (data) => {
   *   const large = data.result('large', every.output.where('total', '>', '100').sortedBy('total', 'down'))
   *   return { large, total: large.sum('total'), table: large.asCsv('id = Invoice, total = Amount', { separator: ';', language: 'de' }) }
   * })
   * // what it gave back is there after the step: open.output.total
   */
  data<Given>(id: string, results: (data: ResultBuilder) => Given, options?: StepOptions<I>): Step<ResultsOf<Given>>
  /**
   * Runs a script of the package in a sealed box: a few lines of Python or JavaScript, without a network and without a secret. It is only
   * tried again when no box could be had, because a mistake of the script comes again each time.
   *
   * @example
   * const late = w.script('days-late', daysLate, { due: delivery.output.due, came: delivery.output.came })
   */
  script<SI extends Shape, SO extends FieldSpec>(id: string, script: Ref<ScriptEntry<SI, SO>>, ...rest: {} extends With<SI> ? [input?: With<SI>, options?: ScriptOptions<I>] : [input: With<SI>, options?: ScriptOptions<I>]): Step<ExprOf<SO>>
  /**
   * Writes a value as JSON for another program, in the shape that it expects. A value that does not fit is not written, and the message names each place.
   *
   * @example
   * w.writeFile('data', { name: 'Refund', value: { id: facts.output.invoiceId, amount: facts.output.amount }, shape: { id: 'text', amount: 'decimal' } })
   */
  writeFile(id: string, what: FileOfData & WritingOptions<I>): Step<WrittenFile>
  /**
   * Writes a list as a table: a file of Excel, CSV, or a page of HTML. Each entry is one row.
   *
   * @example
   * w.writeFile('table', { name: 'Invoices', rows: every.output, columns: [{ field: 'id', heading: 'Invoice' }, { field: 'total' }], as: 'csv', language: 'de' })
   */
  writeFile<Item extends FieldSpec>(id: string, what: FileFromRows<Item> & WritingOptions<I>): Step<WrittenFile>
  /**
   * Writes a file of Word, Excel or PowerPoint, a page of HTML, a file of XML, a PDF, or a text: from a template of the package, from Markdown, or from
   * blocks such as headings, figures, tables and pictures. A program fills in the values, and no model does. A file that is written again under the same name in the same case is its next version.
   *
   * @example
   * const letter = w.writeFile('letter', { name: `Refund ${facts.output.invoiceId}`, template: refundLetter, with: { invoice: facts.output.invoiceId, amount: facts.output.amount }, as: 'pdf', language: 'en' })
   * // it gives letter.output.file, .name and .version, and beside a PDF .madeFrom, which is the file of Word
   * w.writeFile('note', { name: 'Note', content: 'Invoice **{{invoice}}**: {{amount}} go back.', with: { invoice: facts.output.invoiceId, amount: facts.output.amount } })
   */
  writeFile<const What extends FileWithPlaces>(id: string, what: What & WritingOptions<I>): Step<WrittenFile<What>>
  /**
   * Lets an agent work on a computer of its own, as a person does who has only a page: a browser that opens the named sites and nothing else, a
   * folder, and small programs for its files. It is a sealed box. A person sees the page before it sends, buys, deletes or accepts something.
   *
   * @example
   * const prices = w.computer('prices', buyer, { supplier: 'Nordwind Parts' }, {
   *   goal: 'Fetch the price of every article and write them into prices.csv.',
   *   browser: { connection: 'portal', sites: ['portal.example.com'], start: 'https://portal.example.com/prices', signIn: 'vault' },
   *   files: true, ask: { to: role('purchasing'), deadline: '4h' }, budget: { money: money('1.00', 'EUR') }, timeout: '15m',
   * })
   * w.end('no-prices', { when: prices.output.files.length().is(0) })
   */
  computer<AI extends Shape, AO extends Shape>(id: string, agent: Ref<AgentEntry<AI, AO>>, input: With<AI>, how: ComputerWork & Omit<StepOptions<I>, 'timeout'>): Step<WorkedOn<AO>>
  /**
   * Lets an agent work at a computer of its own with a shell: it runs commands, writes files, installs the named packages and hands out what is
   * finished. It is a sealed box that reaches only what stands here and what the area allows. People watch each command, stop it and take it over.
   *
   * @example
   * const repaired = w.workbench('repaired', clerk, { delivery: w.input.file }, {
   *   goal: 'Unpack the delivery, repair the files that do not fit with a script, and hand out a table of them and the script.',
   *   workbench: { image: 'python', network: { connection: 'computers', packages: { pypi: ['pandas'] } }, keep: '14d', ask: { to: role('data-team'), deadline: '4h' } },
   *   budget: { money: money('2.00', 'EUR') }, timeout: '30m',
   * })
   * w.end('nothing-to-repair', { when: repaired.output.files.length().is(0) })
   * // with Git repositories in its folder. What the agent makes goes out by actions that people approve
   * w.workbench('repair', repairer, {}, {
   *   goal: 'Repair the mistake and open a pull request.',
   *   workbench: { image: 'node', repositories: [{ connection: 'code', repository: w.input.repository }], checks: { within: '2h', tries: 3 }, keep: '14d' },
   *   budget: { money: money('3.00', 'EUR') }, timeout: '3d',
   * })
   */
  workbench<AI extends Shape, AO extends Shape, const Bench extends WorkbenchSpec>(id: string, agent: Ref<AgentEntry<AI, AO>>, input: With<AI>, how: WorkbenchWork<Bench> & Omit<StepOptions<I>, 'timeout'>): Step<WorkedAt<AO, Bench>>
  /**
   * Calls a function of the company that only reads or calculates.
   *
   * @example
   * const score = w.code('score', { connection: 'worker', function: 'riskScore', version: '3', with: { amount: facts.output.amount }, output: { score: 'integer' } })
   */
  code<const O extends FieldSpec>(id: string, call: { connection: string; function: string; version: string; with?: { readonly [name: string]: Sent }; output: O } & WorkOptions<I>): Step<ExprOf<O>>
  /**
   * Says which class something belongs to, and how sure that is: a score from 0 to 1. A model is asked several times, each time with the classes
   * in another order. Look at the score before the workflow goes on without a person.
   *
   * @example
   * const about = w.classify('about', w.input.letter, {
   *   classes: {
   *     refund: { title: 'Money back', description: 'The customer wants money back.', examples: ['The lamp came broken.'] },
   *     other: { title: 'Something else', description: 'Everything else.' },
   *   },
   *   model: 'small',
   *   budget: { money: money('0.02', 'EUR') },
   * })
   * w.end('not-sure', { when: about.output.score.below('0.8') })
   */
  classify<const What extends Classifying>(id: string, of: Sent, what: What & WorkOptions<I>): Step<Classified<What['classes'], What>>
  /**
   * Puts a list in the order of what counts, with a score and a reason for each entry. The order in which the list came does not matter.
   *
   * @example
   * const urgent = w.rank('urgent', every.output, { by: 'The invoice with the most money first.', max: 100, model: 'small', budget: { money: money('0.10', 'EUR') } })
   * // urgent.output.best is the first one, and urgent.output.entries are all of them
   */
  rank<Item extends FieldSpec>(id: string, items: ListExpr<Item> | UnknownExpr | string, how: Ranking & WorkOptions<I>): Step<Ranked<Item>>
  /**
   * Lets an agent answer several times until one answer is good enough, and hands on the best one. Judges or a rule score each answer, and the
   * next round gets the best one so far with what was missing in it. The budget holds for all of it.
   *
   * @example
   * const reply = w.improve('reply', writer, { letter: w.input.letter }, {
   *   score: { judges: [goodReply] }, goodFrom: '4.5', atOnce: 2, max: 6, budget: { money: money('0.60', 'EUR') },
   * })
   * w.end('needs-a-person', { when: reply.output.score.below('4.5') })
   */
  improve<AI extends Shape, AO extends Shape, RI extends Shape, RO extends Shape>(id: string, agent: Ref<AgentEntry<AI, AO>>, input: With<AI>, how: Improving<AO, RI, RO> & StepOptions<I>): Step<Improved<AO>>
  /**
   * Lets an agent plan its own work: it writes a list of jobs, workers do them side by side, it looks at what has come of them, and at the end
   * puts everything together. The plan stands in the record of the run. The workers are copies of the agent and may never do more than it.
   *
   * @example
   * const overview = w.plan('overview', bookkeeper, { customerId: w.input.customerId }, {
   *   goal: 'One overview with a line for each open invoice.', tools: [listInvoices, getInvoice], atOnce: 8, max: 40,
   *   worker: { model: 'small', maxModelCalls: 8 }, budget: { money: money('2.00', 'EUR') },
   * })
   * w.end('not-whole', { when: overview.output.complete.not() })
   */
  plan<AI extends Shape, AO extends Shape>(id: string, agent: Ref<AgentEntry<AI, AO>>, input: With<AI>, how: Planning & StepOptions<I>): Step<Planned<AO>>
  /**
   * Works with one value that the workflow keeps from one run for the next one: writes it, adds to it, puts something into a list, looks at
   * it as it is now, or forgets it. It does one of these at one moment, however many runs do it at the same time.
   *
   * @example
   * const seenBefore = w.remember('seen-before', seen, { put: w.input.letterId })
   * w.end('done-already', { when: seenBefore.output.wasThere })
   * const now = w.remember('now', lastLetter, { look: true })
   * // only when no other run has written it meanwhile
   * w.remember('keep-last', lastLetter, { set: w.input.number, onlyIf: now.output.value })
   */
  remember<K extends Kept, const W extends KeptWay<K>>(id: string, what: K, way: W & StepOptions<I>): Step<GivenByWay<K, W>>
  /**
   * Puts a document into a knowledge base of the company: a file of the case, or a text. The next run finds it, and the next document with the
   * same key replaces it. Reading, viruses, hidden orders and the rules for content are checked as by hand, and the owner of the base says yes when
   * the base asks for it. The page of the base names the packages that may bring documents.
   *
   * @example
   * const solved = w.keepInKnowledge('solved', {
   *   connection: 'solutions', key: `ticket-${w.input.ticket}`, name: `Solution of ticket ${w.input.ticket}`,
   *   text: `# What did not work\n\n${w.input.problem}\n\n# What helped\n\n${w.input.solution}`, hide: ['name', 'email'], deadline: '5d',
   * })
   * // solved.output.address leads a person to it
   */
  keepInKnowledge<const What extends KeepOne>(id: string, what: What & StepOptions<I>): Step<KeptDocument<What>>
  /**
   * The same for each entry of a list, in one change of the base: at most 200 documents. A function says the document of one entry.
   *
   * @example
   * w.keepInKnowledge('old-ones', { connection: 'solutions', items: w.input.outdated, document: (ticket) => ({ key: `ticket-${ticket}` }), takeOut: true })
   */
  keepInKnowledge<Item extends FieldSpec, const What extends KeepEach<Item>>(id: string, what: What & { items: ListExpr<Item> | UnknownExpr | string } & StepOptions<I>): Step<KeptDocument<What>>
  /**
   * Encrypts a value, some fields of it, or a file, with a key of the area. What comes out says with which key, so it can be opened after the key
   * was renewed too.
   *
   * @example
   * const rows = w.encrypt('lock', { value: w.input.people, fields: ['iban'], way: 'aes-256-gcm', key: 'salary-table', boundTo: `salaries ${w.input.month}` })
   * w.encrypt('for-bank', { file: w.input.table, way: 'openpgp', key: 'bank-pgp', signWith: 'salary-pgp', fileName: `Bank ${w.input.month}.csv.pgp` })
   */
  encrypt<const What extends Encrypting>(id: string, what: What & StepOptions<I>): Step<Encrypted<What>>
  /**
   * Opens a value, some fields of it, or a file. What was in it is hidden: not in the record, not in the log, and people see it only with the right for
   * it. An agent reads what `agentsMayRead` names, and a sign in place of everything else.
   *
   * @example
   * const salaries = w.decrypt('open', { file: w.input.salaries, way: 'openpgp', key: 'salary-pgp', signedBy: 'provider-pgp', agentsMayRead: ['Personnel number'] })
   * w.data('sums', (data) => ({ people: data.rows('people', salaries.output.file, { number: { heading: 'Personnel number' }, gross: { heading: 'Gross', type: 'decimal' } }) }))
   */
  decrypt<const What extends Decrypting>(id: string, what: What & StepOptions<I>): Step<Decrypted<What>>
  /**
   * Signs a value, each item of a list, or a file. An object is signed as JSON with its fields in the order of the alphabet and without spaces.
   *
   * @example
   * const signed = w.sign('seal', { value: w.input.receipt, way: 'ed25519', key: 'our-signature', layout: { as: 'jws' } })
   * w.data('told', () => ({ signature: signed.output.signature }))
   */
  sign<const What extends Signing>(id: string, what: What & StepOptions<I>): Step<SignedValue<What>>
  /**
   * Looks whether a signature is right. A wrong one is no failure: the step says it, and the workflow decides.
   *
   * @example
   * const right = w.checkSignature('is-right', { value: w.input.receipt, signature: w.input.signature, way: 'hmac-sha256', key: 'bank-signature', layout: { as: 'hex' } })
   * w.end('refused', { when: right.output.valid.not(), state: 'failed', message: 'The signature of the bank is not right.' })
   */
  checkSignature<const What extends CheckingSignature>(id: string, what: What & StepOptions<I>): Step<CheckedSignature<What>>
  /**
   * Does another workflow of the package as one step.
   *
   * @example
   * w.workflow('refund-it', refund, { letterId: w.input.letterId, letter: w.input.letter })
   */
  workflow<WI extends Shape>(id: string, workflow: Ref<WorkflowEntry<WI>>, input: With<WI>, options?: StepOptions<I> & ChosenConnections): Step
  /**
   * Does a workflow of another package as one step: `otherWorkflow()` says which one, and what this package expects of it. It runs with its
   * own rights, limits and approvals, and only its result comes back.
   *
   * @example
   * const check = w.workflow('check-customer', checkCustomer, { customerId: w.input.customerId, amount: w.input.total }, { onFailure: 'stop' })
   * // what this package expects back, and nothing else
   * w.end('pays-first', { when: check.output.onAccount.is(false) })
   */
  workflow<WI extends Shape, WO extends Shape>(id: string, workflow: OtherWorkflow<WI, WO>, input: With<WI>, options?: StepOptions<I> & ChosenConnections): Step<ObjectExpr<WO>>
  /**
   * The case ends here. `result` says how, in one word.
   *
   * @example
   * w.end('risky', { when: score.output.score.above(80), state: 'failed', message: `The refund for ${facts.output.invoiceId} needs a person.` })
   */
  end(result: string, options?: { id?: string; title?: string; description?: string; after?: readonly (Step<unknown> | string)[]; when?: Condition; state?: 'done' | 'failed'; message?: string | AnyExpr }): void
}

/** For a step that starts another workflow. */
export interface ChosenConnections {
  /**
   * Which of several connections of the area it works with, where the area has more than one under a name of the package: `{ supplier: 'south' }`.
   * Left out: those of this run, and for a workflow of another package the usual ones.
   */
  connections?: Readonly<Record<string, string>>
}

export interface WorkflowSpec<I extends Shape> {
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  description?: string
  /** The time zone, by its place: Europe/Berlin. */
  timeZone: string
  /** One piece of business work. The same case is not started twice. */
  case: { /** What makes two starts the same case. */ key: string | ((values: { input: ObjectExpr<I> }) => AnyExpr | string); /** For this time, the same key gives the run that is there. 30 days when nothing is written. */ keep?: Duration; /** What becomes of something else that comes for the same case, such as a second letter: while its run is open, and when it is over. */ again?: { open?: 'tell' | 'wait' | 'nothing'; over?: 'tell' | 'begin' | 'nothing'; /** Fields of the input that are nothing new alone, such as the time at which something was sent. */ ignore?: readonly (keyof I & string)[] }; /** The class of its information for the rules of the organisation: one that every case has, such as 'protected', or the field that says it. */ class?: InformationClass | ((values: { input: ObjectExpr<I> }) => AnyExpr) }
  /** What starts it. Without it, only other workflows use it. */
  triggers?: readonly Trigger[]
  /** What is known at the start. */
  input: Described<I>
  /** What it keeps from one run for the next one: `kept('last-letter', …)`. The step `remember` works with it. */
  kept?: readonly Kept[]
  /** The packages that may use this workflow as a step, by their names: `['new-offer']`. Without it, no other package can. It runs with the rights, limits and approvals of this package, and only what it gives back goes there. */
  openTo?: readonly string[]
  /** After this time the case is overdue: the run ends, and "onFailure" is done. */
  deadline: Duration
  /** What all agents of one case may cost together. Without it, only the budget of each agent counts. */
  budget?: { money: Money; tokens?: number }
  /** What is done when the run fails or is overdue. */
  onFailure?: Steps<I>
  /**
   * How a run that failed can be tried again although it has changed something outside: `'from_start'`, because the systems take the same work
   * twice without harm, or `'from_failed_step'`, which goes on where it failed. Without it, that is only done while nothing was changed outside.
   */
  safeAgain?: 'from_start' | 'from_failed_step'
  /** Only for a workflow that decides about a person. Then each run has a decision record, and each "end" says in "message" what was decided. */
  decidesAbout?: { /** Who it is, for the people who work here: "the customer who wrote the letter". */ person: string; review: { /** Who can look at the decision again, and change it. */ by: Role; /** How the person asks for that, and until when. */ how: string } }
}

export interface WorkflowEntry<I extends Shape = Shape> extends Entry<'workflows'> {
  // named again and first: when an entry of another kind is given, TypeScript then says which kind it is and which one is asked for
  readonly part: 'workflows'
  readonly input: I
}

/**
 * How a case is worked on, step by step. The function writes the steps down in the order of its calls, and what it gives back is the
 * output of the workflow.
 *
 * @example
 * export const refund = workflow('refund', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.letterId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { letterId: 'text', letter: 'text' }, deadline: '10d' }, (w) => {
 *   const facts = w.agent('read-letter', reader, { letter: w.input.letter })
 *   const found = w.read('invoice', getInvoice, { invoiceId: facts.output.invoiceId })
 *   const verdict = w.rule('decide', refundAllowed, { amount: facts.output.amount, status: found.output.status })
 *   w.choose('allowed', verdict.output.allowed, {
 *     yes: (b) => { b.action('book', bookRefund, { invoiceId: facts.output.invoiceId, amount: facts.output.amount }, { onFailure: 'stop' }); b.end('booked') },
 *     no: (b) => b.end('refused'),
 *   })
 *   return { invoiceId: facts.output.invoiceId }
 * })
 */
export function workflow<const I extends Shape>(id: string, spec: WorkflowSpec<I>, steps: (steps: StepBuilder<I>) => void | { readonly [name: string]: Sent }): WorkflowEntry<I> {
  return makeEntry('workflows', id, { input: spec?.input as I }, (compiler) => {
    needs(spec, 'timeZone', 'case', 'input', 'deadline')
    only(spec, 'A workflow', WORKFLOW_FIELDS)
    if (typeof steps !== 'function') throw new DescriptionError('The third argument of workflow() is the function that writes the steps down: (w) => { w.agent(…); w.end(…) }.')
    const input = () => root('input', spec.input, `the input of the workflow "${id}"`)
    const remembered = keptOf(spec.kept, id, input)
    const whole = new Whole(id, spec.input, compiler, remembered.all)
    if (!isGroup(spec.case)) throw new DescriptionError('"case" says what makes two starts the same case: { key: ({ input }) => input.letterId }.')
    only(spec.case, '"case"', ['key', 'keep', 'again', 'class'])
    const key = typeof spec.case.key === 'function' ? expressionText(describing(() => (spec.case.key as (values: object) => unknown)({ input: input() }), touch), 'case.key') : spec.case.key
    const ofClass = spec.case.class
    const main = whole.list(['steps'], steps)
    const failure = spec.onFailure === undefined ? undefined : { steps: whole.list(['on_failure', 'steps'], spec.onFailure, 'onFailure').steps }
    if (spec.budget !== undefined && !isGroup(spec.budget)) throw new DescriptionError(`"budget" says what one case may cost: { money: money('2.00', 'EUR') }.`)
    if (spec.budget) only(spec.budget, '"budget"', ['money', 'tokens'])
    const about = spec.decidesAbout
    if (about) only(about, '"decidesAbout"', ['person', 'review'])
    const { again } = spec.case
    if (again) only(again, '"again" of the case', ['open', 'over', 'ignore'])
    return said({
      id,
      title: spec.title ?? titleOf(id),
      description: spec.description,
      time_zone: spec.timeZone,
      case: said({ key, keep: spec.case.keep, again: again && said({ open: again.open, over: again.over, ignore: again.ignore }), class: typeof ofClass === 'function' ? expressionText(describing(() => ofClass({ input: input() }), touch), 'case.class') : ofClass }),
      open_to: spec.openTo,
      triggers: (spec.triggers ?? []).map(triggerOf),
      input: objectOf(spec.input),
      kept: remembered.written,
      steps: main.steps,
      output: main.result === undefined ? undefined : passedOn(main.result, 'the output of the workflow'),
      deadline: spec.deadline,
      budget: spec.budget && said({ money: spec.budget.money && { ...spec.budget.money }, tokens: spec.budget.tokens }),
      on_failure: failure,
      safe_again: spec.safeAgain,
      decides_about: about && { person: about.person, review: about.review && { ...about.review } },
    })
  })
}

function triggerOf(trigger: Trigger, index: number): unknown {
  if (!isGroup(trigger)) throw new DescriptionError(`triggers[${index}] says what starts the workflow: { id: 'by-hand', kind: 'manual' }.`)
  only(trigger, 'A trigger', TRIGGER_FIELDS)
  const { id, title, kind, openTo, caseKey, about, from, limit, proof, cron, timeZone, whenMissed, connection, start, version, with: chosen, input: given, thanks, sameLetter, tryAgain } = trigger as Record<string, unknown>
  if (limit !== undefined) only(limit as object, 'The limit of a trigger', ['atOnce', 'perHour', 'inARow', 'perSender'])
  const { atOnce, perHour, inARow, perSender } = (limit ?? {}) as { atOnce?: number; perHour?: number; inARow?: number; perSender?: number }
  const where = `triggers[${index}].input`
  const input = typeof given === 'function' ? describing(() => (given as (values: object) => unknown)({ output: root('output', undefined, 'what has happened') }), (value) => passedOn(value, where)) : given
  return said({
    id, title, kind, open_to: openTo, case_key: caseKey, limit: limit === undefined ? undefined : said({ at_once: atOnce, per_hour: perHour, in_a_row: inARow, per_sender: perSender }), about, from, thanks, same_letter: sameLetter, proof, cron, time_zone: timeZone, when_missed: whenMissed,
    connection, start, version, with: chosen === undefined ? undefined : passedOn(chosen, `triggers[${index}].with`), input: input === undefined ? undefined : passedOn(input, where), try_again: tryAgain === undefined ? undefined : againOf(tryAgain),
  })
}

function againOf(value: unknown): unknown {
  if (!isGroup(value)) throw new DescriptionError('"tryAgain" says how often a run that failed is tried again: { times: 3, pause: \'30m\' }.')
  only(value, '"tryAgain"', TRY_AGAIN_FIELDS)
  const { times, pause, longer, notAfter, errors, tellEach } = value as unknown as TryAgain
  return said({ times, pause, longer, not_after: notAfter, errors, tell_each: tellEach })
}

type Path = (string | number)[]

/** What a step can say that does no work itself: no "retry" and no "timeout". */
const FAILING = STEP_OPTIONS.filter((name) => name !== 'retry' && name !== 'timeout')
/** What has a time of its own. */
const BOXED = STEP_OPTIONS.filter((name) => name !== 'timeout')
/** An answer is made again by the next round, and not by a "retry". */
const IMPROVING = STEP_OPTIONS.filter((name) => name !== 'retry')

/** One workflow while it is written down: every id is there once, and each step remembers its line. */
class Whole {
  private readonly places = new Map<string, CodePlace | null>()
  /** The lists that are being written, from the outside to the inside. Only the innermost one takes steps. */
  private readonly open: Builder[] = []
  /** The results that are being written, if any. */
  private calculating: ResultList | null = null
  readonly id: string
  readonly input: Fields
  readonly compiler: Compiler
  readonly kept: ReadonlyMap<string, Kept>

  constructor(id: string, input: Fields, compiler: Compiler, kept: ReadonlyMap<string, Kept>) {
    this.id = id
    this.input = input
    this.compiler = compiler
    this.kept = kept
  }

  /** Calls a function of the project that writes steps down, and gives the steps and what the function gave back. */
  list(path: Path, write: unknown, what = 'steps', ...more: unknown[]): { steps: unknown[]; result: unknown; given: unknown } {
    if (typeof write !== 'function') throw new DescriptionError(`"${what}" is a function that writes steps down: (b) => { b.end('refused') }.`)
    const builder = new Builder(this, path)
    this.open.push(builder)
    let result: unknown
    try {
      result = describing(() => (write as (...args: unknown[]) => unknown)(builder, ...more), touch)
    } finally {
      this.open.pop()
    }
    if (result instanceof Promise) throw new DescriptionError(`The function of "${what}" is "async" or gives a promise. A workflow is written down at once and waits for nothing: take "async" and "await" out. What takes time in a run is a step.`)
    return { steps: builder.steps, given: result, result: isGroup(result) && !('id' in result && 'output' in result) ? result : undefined }
  }

  /** Calls the function that writes the results of a step `data` down. A step has no place in it. */
  resultsOf(list: ResultList, write: (data: ResultList) => unknown): Record<string, unknown> {
    this.calculating = list
    try {
      const given = describing(() => {
        const made = write(list)
        // said before the values that it took are looked at: they are in the promise
        if (made instanceof Promise) throw new DescriptionError('The function of a step "data" is "async" or gives a promise. A workflow is written down at once and waits for nothing: take "async" and "await" out.')
        return made
      }, touch)
      list.give(given)
    } finally {
      this.calculating = null
    }
    if (list.shapes.size === 0) throw new DescriptionError('The function of a step "data" gives back at least one result: return { total: w.input.lines.sum(\'price\') }.')
    return list.results
  }

  /** A step for a list of steps, in the function that writes this list. */
  claim(id: string, place: CodePlace | null, builder: Builder): void {
    if (this.calculating) throw new DescriptionError(`The step "${id}" is written inside the function that gives the results of a step "data". Results are calculated there and no step is done: write it before or after that step.`)
    // a step written with the builder of the list around it would stand after the branch, and not in it
    if (this.open.at(-1) !== builder) {
      throw new DescriptionError(
        this.open.includes(builder)
          ? `The step "${id}" is written inside the function of a branch, a loop or "onFailure", with the steps of the list around it. So it would stand after that step and not in it. Use the argument of the inner function: (b) => { b.read(…) }.`
          : `The step "${id}" is written after the function that describes its list has ended. Every step is written while that function runs: keep nothing of "w" or "b" for later.`,
      )
    }
    if (typeof id !== 'string') throw new DescriptionError(`The first argument of a step is its id, a text such as "read-letter". This is ${id === null ? 'null' : typeof id}.`)
    if (this.places.has(id)) throw new DescriptionError(`The id "${id}" is there twice in this workflow: at ${sayPlace(this.places.get(id)!)} and at ${sayPlace(place)}. Every step has its own, also inside other steps. In a loop, put the number of the round into the id: \`look-\${index}\`.`)
    this.places.set(id, place)
  }
}

const ids = (after: readonly (Step<unknown> | string)[] | undefined): string[] | undefined => after?.map((step) => (typeof step === 'string' ? step : step.id))

class Builder {
  readonly steps: unknown[] = []
  private readonly whole: Whole
  private readonly path: Path

  constructor(whole: Whole, path: Path) {
    this.whole = whole
    this.path = path
  }

  get input() {
    return root('input', this.whole.input, `the input of the workflow "${this.whole.id}"`)
  }
  get run() {
    return runRoot()
  }

  private add<More extends object = {}>(id: string, kind: string, options: StepOptions | WorkOptions | undefined, fields: (path: Path) => object, output: () => unknown, known: readonly string[] = STEP_OPTIONS, more?: () => More): Step<never> & More {
    const place = callerPlace()
    this.whole.claim(id, place, this)
    const path = [...this.path, this.steps.length]
    this.whole.compiler.note(path, place)
    const given = (options ?? {}) as WorkOptions
    if (!isGroup(given as unknown)) throw new DescriptionError(`The options of the step "${id}" are an object: { title: 'Read the letter', retry: { attempts: 2, wait: '10s' } }.`)
    only(given, `The step "${id}" (${kind})`, known)
    if (given.retry) only(given.retry, `"retry" of the step "${id}"`, STEP_FIELDS.retry)
    const failure = given.onFailure as 'stop' | 'continue' | { steps: unknown; then: 'stop' | 'continue' } | undefined
    if (isGroup(failure)) only(failure, `"onFailure" of the step "${id}"`, ['steps', 'then'])
    const inside = fields(path)
    this.steps.push(said({
      id,
      title: given.title ?? titleOf(id),
      description: given.description,
      kind,
      after: ids(given.after),
      when: given.when === undefined ? undefined : conditionText(given.when, `"when" of the step "${id}"`),
      ...inside,
      retry: given.retry && said({ ...given.retry }),
      timeout: given.timeout,
      on_failure: isGroup(failure) ? { steps: this.whole.list([...path, 'on_failure', 'steps'], failure.steps, `onFailure.steps of the step "${id}"`).steps, then: failure.then } : failure,
    }))
    let made: unknown
    // "output" is not counted among the fields of the step: a step can be given back by a function, and a "choose" has no output to read
    const step = Object.defineProperty({ id, ...more?.() }, 'output', { get: () => (made ??= output()), enumerable: false })
    return Object.freeze(step) as Step<never> & More
  }

  private target(kind: 'agent' | 'read' | 'rule' | 'action' | 'workflow', id: string, ref: Ref<Entry>, input: unknown, options: WorkOptions | undefined, output: (entry: never) => unknown, own: readonly string[] = [], more: () => object = () => ({})): Step<never> {
    const part = `${kind}s` as 'agents'
    const entry = this.whole.compiler.use(ref, `the ${kind} of the step "${id}"`, part)
    // a rule decides at once and another workflow has its own steps: neither is tried again, and neither has a time of its own
    const known = kind === 'rule' || kind === 'workflow' ? FAILING : [...STEP_OPTIONS, ...own]
    return this.add(id, kind, options, () => said({ [kind]: entry.id, ...more(), with: input === undefined ? undefined : passedOn(input, `the input of the step "${id}"`) }), () => output(entry as never), known)
  }

  private out(id: string, schema: unknown, of: string): unknown {
    return root(`steps.${id}.output`, schema as never, `the output of the step "${id}" (${of})`)
  }

  agent(id: string, ref: Ref<AgentEntry>, input?: unknown, options?: AgentOptions) {
    return this.target('agent', id, ref, input, options, (entry: AgentEntry) => this.out(id, objectOf(entry.output), `the agent "${entry.id}"`), ['sources'], () => (options?.sources === undefined ? {} : { sources: sourcesOf(options.sources, `"sources" of the step "${id}"`) }))
  }
  read(id: string, ref: Ref<ReadEntry>, input?: unknown, options?: WorkOptions) {
    return this.target('read', id, ref, input, options, (entry: ReadEntry) => this.out(id, dataOf(entry.output), `the read "${entry.id}"`))
  }
  rule(id: string, ref: Ref<RuleEntry>, input: unknown, options?: StepOptions) {
    return this.target('rule', id, ref, input, options, (entry: RuleEntry) => this.out(id, objectOf(entry.output), `the rule "${entry.id}"`))
  }
  action(id: string, ref: Ref<ActionEntry>, input: unknown, options?: WorkOptions) {
    return this.target('action', id, ref, input, options, (entry: ActionEntry) => this.out(id, entry.output ? objectOf(entry.output) : { type: 'object', properties: {} }, `the action "${entry.id}"`))
  }
  workflow(id: string, ref: Ref<WorkflowEntry> | OtherWorkflow, input: unknown, given: StepOptions & ChosenConnections = {}) {
    const { connections, ...options } = given
    if (isOther(ref)) {
      if (ref.kind !== 'workflow') throw new DescriptionError(`The step "${id}" starts a workflow, and "${ref.id}" of "${ref.package}" is an agent. An agent of another package is a helper: team: { helpers: [otherAgent('${ref.package}', …)] }.`)
      const { output = { type: 'object', properties: {} } } = writtenOther(ref).expects as { output?: unknown }
      return this.add(id, 'workflow', options, () => said({ ...writtenOther(ref), connections, with: input === undefined ? undefined : passedOn(input, `the input of the step "${id}"`) }), () => this.out(id, output, `the workflow "${ref.id}" of "${ref.package}"`), FAILING)
    }
    return this.target('workflow', id, ref, input, options, (entry: WorkflowEntry) => this.out(id, undefined, `the workflow "${entry.id}"`), [], () => ({ connections }))
  }

  ask(id: string, question: Record<string, unknown> & StepOptions) {
    if (!isGroup(question)) throw new DescriptionError(`The step "${id}" asks a person: { to: role('finance-lead'), question: '…', form: [{ id: 'note', label: 'What now?', kind: 'text' }], deadline: '48h' }.`)
    needs(question, 'to', 'question', 'form', 'deadline')
    const { to, question: words, form, deadline, standIn, giveUp, clock, neverBy, mail, outside, ...options } = question
    if (!Array.isArray(form)) throw new DescriptionError(`"form" of the step "${id}" is a list of fields: [{ id: 'note', label: 'What now?', kind: 'text' }].`)
    const fields = form.map((field: Record<string, unknown>, index) => {
      if (!isGroup(field)) throw new DescriptionError(`form[${index}] of the step "${id}" is a field: { id: 'note', label: 'What now?', kind: 'text' }.`)
      only(field, `A field of the form of the step "${id}"`, STEP_FIELDS.formField)
      const { maxLength, maxBytes, options: choices, ...rest } = field
      return said({ ...rest, options: Array.isArray(choices) ? choices.map((choice) => ({ ...choice })) : choices, max_length: maxLength, max_bytes: maxBytes })
    })
    return this.add(id, 'ask', options, () => said({ to, question: templateText(words, `"question" of the step "${id}"`), form: fields, deadline, stand_in: standIn, give_up: giveUp, clock, ...askingOf({ mail, outside, neverBy }, true) }), () => {
      let shape: unknown
      try {
        shape = askShape({ form: fields as unknown as FormField[], outside: isGroup(outside) ? (outside as Pick<Outside, 'enough' | 'yes'>) : undefined })
      } catch {
        shape = undefined
      }
      return this.out(id, shape, 'the answers of the person')
    }, FAILING)
  }

  choose(id: string, first: unknown, second?: unknown, third?: StepOptions) {
    const long = isGroup(first) && 'branches' in first
    const { branches, otherwise, ...options } = (long ? first : (third ?? {})) as { branches?: Record<string, Branch>; otherwise?: unknown } & StepOptions
    if (!long) {
      if (!isGroup(second) || typeof second.yes !== 'function') throw new DescriptionError(`The step "${id}" decides: w.choose('${id}', condition, { yes: (b) => …, no: (b) => … }), or w.choose('${id}', { branches: { name: { when: condition, steps: (b) => … } }, otherwise: (b) => … }).`)
      only(second, `The ways of the step "${id}"`, ['yes', 'no'])
    } else if (!isGroup(branches)) throw new DescriptionError(`"branches" of the step "${id}" are branches by name: { large: { when: condition, steps: (b) => … } }.`)
    const list: [string, Branch][] = long ? Object.entries(branches!) : [['yes', { when: first as Condition, steps: (second as { yes: Steps }).yes }]]
    const other = long ? otherwise : (second as { no?: Steps }).no
    const given: { branches: Record<string, unknown>; otherwise: unknown } = { branches: {}, otherwise: undefined }
    const inside = (path: Path, name: string | null, steps: unknown, what: string): unknown[] => {
      const made = this.whole.list(path, steps, what)
      if (name === null) given.otherwise = made.given
      else given.branches[name] = made.given
      return made.steps
    }
    return this.add(id, 'choose', options, (path) => {
      const written = list.map(([name, branch], index) => {
        if (!isGroup(branch)) throw new DescriptionError(`The branch "${name}" of the step "${id}" says when it is taken and what is done: { when: condition, steps: (b) => … }.`)
        needs(branch, 'when', 'steps')
        only(branch, `The branch "${name}" of the step "${id}"`, STEP_FIELDS.branch)
        // the condition is written before the steps of the branch: it cannot know them
        const when = conditionText(branch.when, `"when" of the branch "${name}" of the step "${id}"`)
        return { id: name, title: branch.title ?? titleOf(name), when, steps: inside([...path, 'branches', index, 'steps'], name, branch.steps, `the steps of the branch "${name}"`) }
      })
      if (isGroup(other)) only(other, `"otherwise" of the step "${id}"`, ['title', 'steps'])
      const rest = other === undefined ? undefined : isGroup(other) ? said({ title: other.title, steps: inside([...path, 'otherwise', 'steps'], null, other.steps, `"otherwise" of the step "${id}"`) }) : { steps: inside([...path, 'otherwise', 'steps'], null, other, `"${long ? 'otherwise' : 'no'}" of the step "${id}"`) }
      return said({ branches: written, otherwise: rest })
    }, () => noOutput(id, 'choose'), FAILING, () => (long ? given : { yes: given.branches.yes, no: given.otherwise }))
  }

  parallel(id: string, ways: { branches: Record<string, unknown>; atOnce?: number } & StepOptions) {
    if (!isGroup(ways) || !isGroup(ways.branches)) throw new DescriptionError(`The step "${id}" does several things side by side: w.parallel('${id}', { branches: { invoice: (b) => …, customer: (b) => … } }).`)
    const { branches, atOnce, ...options } = ways
    const given: Record<string, unknown> = {}
    return this.add(id, 'parallel', options, (path) => said({
      branches: Object.entries(branches).map(([name, branch], index) => {
        if (isGroup(branch)) only(branch, `The branch "${name}" of the step "${id}"`, ['title', 'steps'])
        const made = this.whole.list([...path, 'branches', index, 'steps'], isGroup(branch) ? branch.steps : branch, `the branch "${name}" of the step "${id}"`)
        given[name] = made.given
        return { id: name, title: (isGroup(branch) ? (branch.title as string | undefined) : undefined) ?? titleOf(name), steps: made.steps }
      }),
      at_once: atOnce,
    }), () => noOutput(id, 'parallel'), FAILING, () => ({ branches: given }))
  }

  each(id: string, items: unknown, limits: { atOnce: number; max: number } & StepOptions, steps: unknown) {
    if (!isGroup(limits)) throw new DescriptionError(`The step "${id}" says how many items it takes: w.each('${id}', list, { atOnce: 1, max: 50 }, (b, item) => …).`)
    needs(limits, 'atOnce', 'max')
    const { atOnce, max, ...options } = limits
    // what one item is: the shape of the items of the list, when a schema says it
    const list = itemsOf(items)
    return this.add(id, 'each', options, (path) => {
      const text = expressionText(items, `the list of the step "${id}"`)
      const inside = this.whole.list([...path, 'steps'], steps as Steps, `the steps of "${id}"`, root('item', list as never, `one item of the step "${id}"`), root('index', { type: 'integer' } as never, 'the place of the item'))
      return said({ items: text, at_once: atOnce, max, steps: inside.steps, output: inside.result === undefined ? undefined : passedOn(inside.result, `what each item of "${id}" gives`) })
    }, () => this.out(id, undefined, 'what its items gave'), FAILING)
  }

  repeat(id: string, limits: { max: number } & StepOptions, steps: unknown) {
    if (!isGroup(limits)) throw new DescriptionError(`The step "${id}" says how many rounds it makes at most: w.repeat('${id}', { max: 10 }, (b) => ({ until: condition })).`)
    needs(limits, 'max')
    const { max, ...options } = limits
    return this.add(id, 'repeat', options, (path) => {
      const inside = this.whole.list([...path, 'steps'], steps as Steps, `the steps of "${id}"`)
      const result = inside.result as { until?: unknown; output?: unknown } | undefined
      if (!result || result.until === undefined) throw new DescriptionError(`The function of the step "${id}" gives back when the last round was: return { until: look.output.status.is('paid') }.`)
      only(result, `What the function of the step "${id}" gives back`, ['until', 'output'])
      return said({ until: conditionText(result.until, `"until" of the step "${id}"`), max, steps: inside.steps, output: result.output === undefined ? undefined : passedOn(result.output, `what the last round of "${id}" gives`) })
    }, () => this.out(id, undefined, 'what its last round gave'), FAILING)
  }

  wait(id: string, what: Record<string, unknown> & StepOptions) {
    if (!isGroup(what)) throw new DescriptionError(`The step "${id}" waits: { for: '2d' }, { until: a moment of the case }, or { event: 'payment', key: …, deadline: '7d' }.`)
    const { for: time, until, event, key, deadline, output, ...options } = what
    const shape = output === undefined ? undefined : objectOf(output as Fields)
    return this.add(id, 'wait', options, () => said({
      for: time,
      until: until === undefined ? undefined : expressionText(until, `"until" of the step "${id}"`),
      event,
      key: key === undefined ? undefined : expressionText(key, `"key" of the step "${id}"`),
      deadline,
      output: shape,
    }), () => this.out(id, shape, 'what the event brought'), FAILING)
  }

  data(id: string, results: unknown, options?: StepOptions) {
    if (typeof results !== 'function') throw new DescriptionError(`The step "${id}" has a function that gives its results: w.data('${id}', (data) => ({ total: w.input.lines.sum('price') })).`)
    const written = new ResultList(id)
    return this.add(id, 'data', options, () => ({ results: this.whole.resultsOf(written, results as (data: ResultList) => unknown) }), () => this.out(id, { type: 'object', properties: Object.fromEntries(written.shapes) }, 'its results'), FAILING)
  }

  script(id: string, ref: Ref<ScriptEntry>, input?: unknown, options?: ScriptOptions) {
    const entry = this.whole.compiler.use(ref, `the script of the step "${id}"`, 'python', 'javascript')
    const { limits } = entry
    return this.add(id, 'script', options, () => said({
      language: entry.part, script: entry.id, input: objectOf(entry.input), output: dataOf(entry.output),
      with: input === undefined ? undefined : passedOn(input, `the input of the step "${id}"`),
      limits: limits && said({ seconds: limits.seconds, memory_mb: limits.memoryMb }),
    }), () => this.out(id, dataOf(entry.output), `the script "${entry.id}"`), BOXED)
  }

  writeFile(id: string, what: Record<string, unknown> & WritingOptions) {
    if (!isGroup(what)) throw new DescriptionError(`The step "${id}" says which file it writes: { name: 'Letter', template: claimLetter, with: { order: w.input.order } }.`)
    only(what, `The step "${id}" (write-file)`, [...WRITTEN_FIELDS, ...BOXED])
    const options = Object.fromEntries(Object.entries(what).filter(([name]) => !(WRITTEN_FIELDS as readonly string[]).includes(name)))
    return this.add(id, 'write-file', options, () => writtenFields(id, what, this.whole.compiler), () => this.out(id, objectOf(givenByWriting(what.as)), 'the file that it wrote'), BOXED)
  }

  code(id: string, call: Record<string, unknown> & WorkOptions) {
    if (!isGroup(call)) throw new DescriptionError(`The step "${id}" calls a function: { connection: 'worker', function: 'riskScore', version: '3', output: { score: 'integer' } }.`)
    needs(call, 'connection', 'function', 'version', 'output')
    const { connection, function: name, version, with: input, output, ...options } = call
    const schema = dataOf(output as FieldSpec)
    return this.add(id, 'code', options, () => said({ connection, function: name, version, output: schema, with: input === undefined ? undefined : passedOn(input, `the input of the step "${id}"`) }), () => this.out(id, schema, `the function "${String(name)}"`))
  }

  /** What the step itself says, without what every step can say. */
  private scored(id: string, kind: 'classify' | 'rank' | 'improve' | 'plan' | 'computer' | 'workbench', how: Record<string, unknown>, own: readonly string[], known: readonly string[], write: () => { fields: object; output: unknown }) {
    only(how, `The step "${id}" (${kind})`, [...own, ...known])
    const { fields, output } = write()
    const options = Object.fromEntries(Object.entries(how).filter(([name]) => !own.includes(name)))
    return this.add(id, kind, options, () => fields, () => this.out(id, output, kind === 'plan' ? 'what it has put together' : kind === 'computer' ? 'its answer with the files of its folder' : kind === 'workbench' ? 'its answer with the files that it handed out' : 'its answer with the score'), known)
  }
  classify(id: string, of: unknown, what: Record<string, unknown>) {
    if (!isGroup(what)) throw new DescriptionError(`The step "${id}" decides between classes: w.classify('${id}', w.input.letter, { classes: { … }, model: 'small', budget: … }).`)
    return this.scored(id, 'classify', what, CLASSIFY_FIELDS, STEP_OPTIONS, () => classifyFields(id, of, what))
  }
  rank(id: string, items: unknown, how: Record<string, unknown>) {
    if (!isGroup(how)) throw new DescriptionError(`The step "${id}" says what counts: w.rank('${id}', list, { by: 'The dearest one first.', max: 100, model: 'small', budget: … }).`)
    return this.scored(id, 'rank', how, RANK_FIELDS, STEP_OPTIONS, () => rankFields(id, items, how))
  }
  improve(id: string, ref: Ref<AgentEntry>, input: unknown, how: Record<string, unknown>) {
    if (!isGroup(how)) throw new DescriptionError(`The step "${id}" says when an answer is good enough: w.improve('${id}', writer, { letter: w.input.letter }, { score: { judges: [goodLetter] }, goodFrom: '4.5', atOnce: 2, max: 6, budget: … }).`)
    return this.scored(id, 'improve', how, IMPROVE_FIELDS, IMPROVING, () => improveFields(id, this.whole.compiler.use(ref, `the agent of the step "${id}"`, 'agents'), input, how, this.whole.compiler))
  }
  plan(id: string, ref: Ref<AgentEntry>, input: unknown, how: Record<string, unknown>) {
    if (!isGroup(how)) throw new DescriptionError(`The step "${id}" says what has to be there at the end: w.plan('${id}', writer, { request: w.input.request }, { goal: 'One offer with a price for each part.', atOnce: 8, max: 40, budget: … }).`)
    return this.scored(id, 'plan', how, PLAN_FIELDS, IMPROVING, () => planFields(id, this.whole.compiler.use(ref, `the agent of the step "${id}"`, 'agents'), input, how, this.whole.compiler))
  }
  computer(id: string, ref: Ref<AgentEntry>, input: unknown, how: Record<string, unknown>) {
    if (!isGroup(how)) throw new DescriptionError(`The step "${id}" says what has to be done and where: w.computer('${id}', buyer, {}, { goal: 'Fetch all prices.', browser: { connection: 'portal', sites: ['portal.example.com'] }, budget: …, timeout: '15m' }).`)
    return this.scored(id, 'computer', how, COMPUTER_FIELDS, IMPROVING, () => computerFields(id, this.whole.compiler.use(ref, `the agent of the step "${id}"`, 'agents'), input, how))
  }

  workbench(id: string, ref: Ref<AgentEntry>, input: unknown, how: Record<string, unknown>) {
    if (!isGroup(how)) throw new DescriptionError(`The step "${id}" says what has to be done and at which computer: w.workbench('${id}', clerk, {}, { goal: 'Repair the files.', workbench: { image: 'python', keep: '14d' }, budget: …, timeout: '30m' }).`)
    return this.scored(id, 'workbench', how, WORKBENCH_WORK_FIELDS, IMPROVING, () => workbenchFields(id, this.whole.compiler.use(ref, `the agent of the step "${id}"`, 'agents'), input, how))
  }

  remember(id: string, what: unknown, way: Record<string, unknown> & StepOptions) {
    const named = isKept(what) ? `"${what.name}"` : 'it'
    if (!isKept(what)) throw new DescriptionError(`The step "${id}" works with something that the workflow keeps, and this is ${inWords(what)}. Describe it before the workflow: const lastLetter = kept('last-letter', { holds: 'integer', keep: '400d' }). Then: w.remember('${id}', lastLetter, { look: true }).`)
    if (this.whole.kept.get(what.name) !== what) throw new DescriptionError(`The step "${id}" works with ${named}, and the workflow "${this.whole.id}" does not keep it. Name it in the workflow: kept: [${[...this.whole.kept.keys(), what.name].map(asVariable).join(', ')}].`)
    if (!isGroup(way)) throw new DescriptionError(`The step "${id}" says what it does with ${named}: { look: true }, { set: value }, { add: 1 }, { put: value } or { forget: true }.`)
    only(way, `The step "${id}" (remember)`, [...WAY_FIELDS, ...FAILING])
    const { key, set, onlyIf, add, put, look, forget, ...options } = way
    const ways = Object.entries({ set, add, put, look, forget }).filter(([, value]) => value !== undefined)
    if (ways.length !== 1) throw new DescriptionError(`The step "${id}" does one thing with ${named}: { look: true }, { set: value }, { add: 1 }, { put: value } or { forget: true }. ${ways.length === 0 ? 'None is there.' : `Here are ${ways.map(([name]) => `"${name}"`).join(' and ')}.`}`)
    const given = (name: string, value: unknown) => (value === undefined ? undefined : passedOn(value, `"${name}" of the step "${id}"`))
    return this.add(id, 'remember', options, () => said({
      name: what.name,
      key: key === undefined ? undefined : expressionText(key, `"key" of the step "${id}"`),
      set: given('set', set),
      only_if: given('onlyIf', onlyIf),
      add: given('add', add),
      put: given('put', put),
      look: given('look', look),
      forget: given('forget', forget),
    }), () => this.out(id, givenByRemember(what, { put, look, forget }), `what it did with ${named}`), FAILING)
  }

  keepInKnowledge(id: string, what: Record<string, unknown> & StepOptions) {
    if (!isGroup(what)) throw new DescriptionError(`The step "${id}" says which document it keeps, and in which base: { connection: 'solutions', key: 'ticket-7', text: '# What helped' }.`)
    only(what, `The step "${id}" (keep-in-knowledge)`, [...KEEPING_FIELDS, ...FAILING])
    const options = Object.fromEntries(Object.entries(what).filter(([name]) => !(KEEPING_FIELDS as readonly string[]).includes(name)))
    return this.add(id, 'keep-in-knowledge', options, () => keepingFields(id, what), () => this.out(id, objectOf(givenByKeeping(what)), 'what it did with the knowledge base'), FAILING)
  }

  /** The step `protect`, by what it does. */
  private protect(method: ProtectMethod, id: string, what: Record<string, unknown> & StepOptions) {
    if (!isGroup(what)) throw new DescriptionError(`The step "${id}" says what it works on, in which way and with which key: { value: w.input.receipt, way: 'aes-256-gcm', key: 'receipts' }.`)
    const known = PROTECT_FIELDS[method] as readonly string[]
    only(what, `The step "${id}" (${method})`, [...known, ...FAILING])
    const options = Object.fromEntries(Object.entries(what).filter(([name]) => !known.includes(name)))
    return this.add(id, 'protect', options, () => protectFields(id, method, what), () => this.out(id, givenByProtecting(method, what), 'what it did with a key'), FAILING)
  }
  encrypt(id: string, what: Record<string, unknown> & StepOptions) {
    return this.protect('encrypt', id, what)
  }
  decrypt(id: string, what: Record<string, unknown> & StepOptions) {
    return this.protect('decrypt', id, what)
  }
  sign(id: string, what: Record<string, unknown> & StepOptions) {
    return this.protect('sign', id, what)
  }
  checkSignature(id: string, what: Record<string, unknown> & StepOptions) {
    return this.protect('checkSignature', id, what)
  }

  end(result: string, options: Record<string, unknown> = {}) {
    if (!isGroup(options)) throw new DescriptionError(`The options of an end are an object: b.end('refused', { message: 'You do not get the money back.' }).`)
    only(options, `The end "${result}"`, STEP_FIELDS.end)
    const { id = result, state, message, ...rest } = options
    this.add(id as string, 'end', rest, () => said({ result, state, message: message === undefined ? undefined : templateText(message, `"message" of the end "${result}"`) }), () => undefined, STEP_FIELDS.end)
  }
}

/** `last-letter` as the name of a constant: `lastLetter`. */
const asVariable = (name: string) => name.replace(/-+([a-z0-9]?)/g, (_, letter: string) => letter.toUpperCase())

/** The shape of what a step `remember` gives. */
function givenByRemember(what: Kept, { put, look, forget }: { put?: unknown; look?: unknown; forget?: unknown }): Fields {
  const isWhole = (look ?? forget ?? true) === true
  if (!('holds' in what) || !(put !== undefined || isWhole)) return { wasThere: 'boolean' }
  if (put !== undefined) return { value: what.holds, wasThere: 'boolean' }
  return { ...(forget === undefined && { value: what.holds }), ...(look === undefined && { before: what.holds }) }
}

/** The results of one step `data`, in the order in which they are written down. */
const WORD_OF_CELL: CellWords = { text: 'text', whole: 'integer', decimal: 'decimal', date: 'date', time: 'date-time', boolean: 'boolean' }

class ResultList {
  readonly results: Record<string, unknown> = {}
  readonly shapes = new Map<string, DataSchema | undefined>()
  private readonly step: string

  constructor(step: string) {
    this.step = step
  }

  private write(name: string, value: unknown, schema: DataSchema | undefined, of?: unknown): unknown {
    if (typeof name !== 'string') throw new DescriptionError(`The first argument of a result is its name, a text such as "lines". This is ${name === null ? 'null' : typeof name}.`)
    if (this.shapes.has(name)) throw new DescriptionError(`The step "${this.step}" has two results that are called "${name}". Each one has a name of its own.`)
    this.results[name] = value
    this.shapes.set(name, schema)
    return namedValue(this.pathTo(name), of, schema, `the result "${name}" of the step "${this.step}"`)
  }
  private pathTo(name: string): string {
    return `steps.${this.step}.output.${name}`
  }

  result(name: string, value: unknown, holds?: FieldSpec): unknown {
    const text = expressionText(value, `The result "${name}" of the step "${this.step}"`)
    const schema = holds === undefined ? undefined : dataOf(holds)
    return this.write(name, schema ? { value: text, schema } : text, schema ?? schemaOfValue(value), value)
  }

  each(name: string, items: unknown, fields: unknown, options: { only?: boolean } = {}): unknown {
    const what = `the result "${name}" of the step "${this.step}"`
    if (typeof fields !== 'function') throw new DescriptionError(`For ${what} a function says what is calculated for each item: data.each('${name}', list, (item) => ({ total: item.quantity.times(item.price) })).`)
    if (!isGroup(options)) throw new DescriptionError(`The options of ${what} are an object: { only: true }.`)
    only(options, `The result "${name}" of the step "${this.step}"`, STEP_FIELDS.data)
    const item = itemsOf(items)
    const made: unknown = describing(() => (fields as (item: unknown, index: unknown) => unknown)(root('item', item as never, `one item of ${what}`), root('index', { type: 'integer' } as never, 'the place of the item')), touch)
    if (!isGroup(made) || isExpr(made)) throw new DescriptionError(`The function of ${what} gives back fields by name: (item) => ({ total: item.quantity.times(item.price) }).`)
    const known = Object.entries(made)
    const kept = options.only || item?.type !== 'object' ? {} : item.properties
    // the new fields are named and the others are not known when nobody has said what an item holds
    const schema = options.only || item?.type === 'object' ? { type: 'object' as const, properties: { ...kept, ...Object.fromEntries(known.map(([field, value]) => [field, schemaOfValue(value)])) } as Record<string, DataSchema> } : undefined
    const written = Object.fromEntries(known.map(([field, value]) => [field, expressionText(value, `The field "${field}" of ${what}`)]))
    return this.write(name, said({ each: expressionText(items, `The list of ${what}`), fields: written, only: options.only }), schema && { type: 'array', items: schema }, items)
  }

  rows(name: string, file: unknown, columns: unknown, options: Record<string, unknown> = {}): unknown {
    const what = `The result "${name}" of the step "${this.step}"`
    if (!isGroup(columns) || !Object.values(columns).every(isGroup)) throw new DescriptionError(`${what} needs its columns by the names of their fields: data.rows('${name}', file, { part: { heading: 'Part number' }, pieces: { type: 'whole' } }).`)
    if (!isGroup(options)) throw new DescriptionError(`The options of the result "${name}" are an object: { sheet: 'Order' }.`)
    only(options, what, STEP_FIELDS.rows)
    const read = Object.fromEntries(Object.entries(columns as Columns).map(([field, column]) => {
      only(column, `The column "${field}" of the result "${name}"`, STEP_FIELDS.column)
      return [field, { ...column }]
    }))
    const { sheet, header, language, where } = options
    if (where !== undefined && (!isGroup(where) || isExpr(where))) throw new DescriptionError(`"where" of the result "${name}" says by the names of the columns what stands in them: { part: lines.pick('part') }.`)
    const wanted = where && Object.fromEntries(Object.entries(where).map(([field, value]) => [field, expressionText(value, `The value of "${field}" in "where" of the result "${name}"`)]))
    const cells = Object.entries(read).map(([field, { type = 'text', optional: isOptional }]): [string, FieldSpec] => [field, isOptional ? optional(WORD_OF_CELL[type] ?? 'text') : (WORD_OF_CELL[type] ?? 'text')])
    return this.write(name, said({ rows_of: expressionText(file, `The file of the result "${name}"`), sheet, header, language, columns: read, where: wanted }), dataOf(list(Object.fromEntries(cells))), file)
  }

  /** What the function gave back: what has no name yet gets it now. */
  give(given: unknown): void {
    if (given === undefined) return
    if (!isGroup(given) || isExpr(given)) throw new DescriptionError(`The function of the step "${this.step}" gives back its results by name: return { lines, plants }.`)
    for (const [name, value] of Object.entries(given)) if (pathOf(value) !== this.pathTo(name)) this.result(name, value)
  }
}

function noOutput(id: string, kind: string): never {
  throw new DescriptionError(`The step "${id}" (${kind}) gives nothing itself. Use the output of a step inside it, and ask with isMissing() whether that step was done.`)
}
