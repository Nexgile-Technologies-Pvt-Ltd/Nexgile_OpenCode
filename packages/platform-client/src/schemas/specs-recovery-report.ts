/**
 * WHL-5: the report at the end of a long run (docs/specs/recovery-runs.md#the-report; service:
 * `apps/platform-api/src/specs/recovery/report.ts`). Below `/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/report`:
 *
 * GET    /            specs.recovery.report.get      specs.document.read
 * POST   /decisions   specs.recovery.report.decide   specs.document.edit: decides one line, or opens it again
 * POST   /questions   specs.recovery.report.ask      specs.document.edit: asks people of the project about lines
 * PATCH  /order       specs.recovery.report.order    specs.document.edit: gives a line another place, says what it costs when it is wrong, or that it asks something of its own
 * POST   /changes     specs.recovery.report.change   specs.document.edit (202): has the agent write a decision on a page, as suggestions
 * POST   /order       specs.recovery.report.weigh    specs.document.edit (202): has the agent weigh the lines that nobody weighed yet
 *
 * - It is counted from what the run left at the moment it is read, so a decision that was made on a page, at an open point or in the chat of an
 *   area stands in it. Nothing of it is the text of a model, but for the sentence why a line is costly.
 * - There is one for each run that writes documents, once it has started (409 `conflict`, `report_not_ready` before): while it goes on, what it found
 *   until then can be read and decided. The file of it, and the weighing of its lines, wait until the run has ended or is paused.
 * - A line that rests on a file which the reader may not open is not in it: `closed` says how many.
 * - What a person decides or asks becomes an open point of the project (`specs.openPoints`), so it is one thing here and there.
 * - Refusals are 409 `conflict` with `details.reason`, one of `RECOVERY_REPORT_REFUSALS`; a line that somebody else changed since is 409
 *   `version_conflict` with `details.current`, the line as it is now.
 *
 * Switch `specs.full_depth`: while off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { WaitingFlagPassage } from './knowledge-text.ts'
import { RuleVerdictCounts } from './specs-rule-verdicts.ts'
import { RECOVERY_DOCUMENT_KINDS, RECOVERY_LEFT_OUT_REASONS, RecoveryRunModel } from './specs-recovery.ts'
import { RECOVERY_NO_FEATURE_REASONS, RECOVERY_TREE_LIMITS, RecoveryOrder } from './specs-recovery-tree.ts'
import { linesOfText } from './specs-open-point-words.ts'

export const RECOVERY_REPORT_LIMITS = {
  /** Lines of one report, the most costly first; `more` says how many there are beside them. */
  lines: 1_000,
  /** Lines that are asked about at once. */
  asks: 100,
  /** Characters of a line's question, of one thing that is said about it, and of why it is costly. */
  titleChars: 600,
  sideChars: 1_200,
  reasonChars: 200,
  /** Characters of a decision and of why it was made. */
  decisionChars: 1_000,
  whyChars: 1_000,
  sides: 6,
  /** Places that one side names. */
  sidePlaces: 10,
  /** Things that a part of the report names; `count` says how many there are. */
  named: 10,
  options: 10,
  /** Pages that one line may be about. */
  pages: 10,
  /** Days in which somebody who is asked should answer. */
  askDays: 14,
} as const
const L = RECOVERY_REPORT_LIMITS

/** Equal to `REPORT_LINE_KINDS` and `REPORT_COSTS` of `@nexgile/spec-model/run-report-order`; a test keeps them so. */
export const RECOVERY_REPORT_KINDS = ['contradicts', 'differs', 'only_on_paper', 'only_in_code', 'twice', 'missing', 'unclear'] as const
export type RecoveryReportKind = (typeof RECOVERY_REPORT_KINDS)[number]
export const RECOVERY_REPORT_COSTS = ['safety', 'law', 'money', 'often'] as const
export type RecoveryReportCost = (typeof RECOVERY_REPORT_COSTS)[number]

/** `differs`: what people wrote and the code do not agree. `nobody`: neither the code nor a source says it. */
export const RECOVERY_REPORT_GROUPS = ['differs', 'nobody'] as const
export type RecoveryReportGroup = (typeof RECOVERY_REPORT_GROUPS)[number]
export const RECOVERY_REPORT_STATES = ['open', 'asked', 'decided'] as const
export type RecoveryReportState = (typeof RECOVERY_REPORT_STATES)[number]

/** `paper`: what people wrote holds. `code`: what the code does holds. `other`: something else, in words. `nothing`: there is nothing to decide. */
export const RECOVERY_REPORT_CHOICES = ['paper', 'code', 'other', 'nothing'] as const
export type RecoveryReportChoice = (typeof RECOVERY_REPORT_CHOICES)[number]

/** `details.reason` of the 409s. */
export const RECOVERY_REPORT_REFUSALS = [
  /** The run goes on, is not started, or writes no documents (`details.state`). */
  'report_not_ready',
  /** The line is not in the report any more: the code does it after all, or what it rests on is gone. */
  'report_line_gone',
  /** It is decided where it stands: at its sentence, in the list of the run's rules, or by putting two features together. */
  'report_line_elsewhere',
  /** Not everybody of the project may open the file that says it, so nobody can be asked about it here. */
  'report_line_closed',
  /** No other line asks the same: there is nothing to take apart. */
  'report_line_alone',
  /** Every line is weighed, or the agent is weighing them. */
  'report_weighed',
  /** Nobody decided the line, there was nothing to decide, or it is not about that page, or nobody took the page over. */
  'report_nothing_to_change',
  /** The agent is writing a decision on the page already. */
  'report_changing',
] as const
export type RecoveryReportRefusal = (typeof RECOVERY_REPORT_REFUSALS)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Person = z.strictObject({ id: Id, name: z.string().nullable() })
/** `promise:…`, `question:…`: what it is and which one. */
const LineId = z.string().min(3).max(200).regex(/^[a-z]+:[\w:.~-]+$/)

/** Who says something about a line: a file of Knowledge, a ticket, the code, a page of the specs, or the agent about what it saw. */
export const RECOVERY_REPORT_SIDES = ['file', 'ticket', 'code', 'page', 'agent'] as const
export const RecoveryReportSide = z.strictObject({
  who: z.enum(RECOVERY_REPORT_SIDES),
  /** The file's name, the ticket's key, the place in the code. */
  name: z.string().max(4_200).nullable(),
  /** What it says; null: nothing about it. */
  says: z.string().max(L.sideChars).nullable(),
  /** The chapters of the file, from the top. */
  headings: z.array(z.string()).max(50),
  /** Of a file: it opens at these words, by the promise or the comment that has them, or by the flag of a page that waits (`<page>.<number>`). */
  file: z.strictObject({ id: Id, version: z.number().int().min(1).nullable(), passage: z.union([Id, WaitingFlagPassage]).nullable() }).nullable(),
  url: z.string().max(8_000).nullable(),
  /** WLK-2: of what the agent saw in the tree: the places that it names, each where it opens. `says` has their names. */
  places: z.array(z.strictObject({ name: z.string().max(4_200), fileId: Id.nullable(), url: z.string().max(8_000).nullable() })).max(L.sidePlaces).optional(),
})
export type RecoveryReportSide = z.infer<typeof RecoveryReportSide>

export const RecoveryReportLine = z.strictObject({
  id: LineId,
  /** What a person saw of it: a decision names it, and another one answers 409 `version_conflict`. */
  seen: z.string().max(100),
  /** One higher with each change that a person makes at its place in the list, or at why it is costly. */
  version: z.number().int().min(0),
  group: z.enum(RECOVERY_REPORT_GROUPS),
  kind: z.enum(RECOVERY_REPORT_KINDS),
  /** The question, or the sentence that nothing bears out. */
  title: z.string().max(L.titleChars),
  sides: z.array(RecoveryReportSide).max(L.sides),
  /** What the documents say until somebody decides; null: nothing. */
  now: z.string().max(L.sideChars).nullable(),
  /** The page it is about. `documentId` null: nobody took it over yet, or it was deleted since. */
  page: z
    .strictObject({
      title: z.string(),
      kind: z.enum(RECOVERY_DOCUMENT_KINDS),
      documentId: Id.nullable(),
      name: z.string().nullable(),
      isGone: z.boolean(),
      /** Where it waits to be taken over; null once it was, or while nobody wrote it. */
      proposal: z.strictObject({ messageId: Id, proposalId: z.string() }).nullable(),
    })
    .nullable(),
  /** The part of the product that it was found in. */
  about: z.string().nullable(),
  /** The answers that the agent offers, the one it recommends first. */
  options: z
    .array(
      z.strictObject({
        id: z.string().max(100),
        label: z.string(),
        isRecommended: z.boolean(),
        /** Of a line that is `waiting`: `keeps`, the text stays; `writes`, the sentence is `line` as soon as somebody decides so. Without it nobody wrote the words yet. */
        text: z.discriminatedUnion('is', [z.strictObject({ is: z.literal('keeps') }), z.strictObject({ is: z.literal('writes'), line: z.string().max(L.sideChars) })]).optional(),
      }),
    )
    .max(L.options),
  /** What it costs when it is wrong, and why; `weighedBy` null: guessed by rules, and nobody said why. */
  costs: z.array(z.enum(RECOVERY_REPORT_COSTS)).max(RECOVERY_REPORT_COSTS.length),
  reason: z.string().max(L.reasonChars).nullable(),
  weighedBy: z.enum(['agent', 'person']).nullable(),
  /** A person gave it its place in the list. */
  isMoved: z.boolean(),
  /** The report of the run before did not have it; false as well in the first one. */
  isNew: z.boolean(),
  /** The line of the list that asks the same: this one is shown there, and is in no number. Null: it stands in the list. */
  sameAs: LineId.nullable(),
  state: z.enum(RECOVERY_REPORT_STATES),
  asked: z.strictObject({ person: Person, at: Timestamp }).nullable(),
  decision: z
    .strictObject({
      choice: z.enum(RECOVERY_REPORT_CHOICES).nullable(),
      /** What holds; null: there was nothing to decide. */
      text: z.string().nullable(),
      why: z.string().nullable(),
      by: Person.nullable(),
      at: Timestamp.nullable(),
      /** Where: here, at its open point, in the chat of its area, in the list of the run's rules, in the list of features, at its sentence on the page, or in the report of an earlier run. */
      where: z.enum(['here', 'point', 'chat', 'rules', 'features', 'page', 'before']),
    })
    .nullable(),
  /** The open point that it became. */
  point: z.number().int().min(1).nullable(),
  /**
   * `decide`: it is decided here. `waiting`: here too, and the answer goes into the text of a page that nobody took over yet, at the sentence that it is
   * about. Else where it is: at its sentence (`flag`), in the run's rules, or the features.
   */
  does: z.enum(['decide', 'waiting', 'flag', 'rules', 'features']),
  /** The comment in which a flag is decided, on the page of the line. Null for one on a page that nobody took over yet, and for every other line. */
  threadId: Id.nullable(),
  /** Who may know it: whoever owns the code, or brought the file. */
  mayKnow: Person.nullable(),
  /**
   * The pages on which the agent can write what is decided: those that the line may be about. `documentId`: somebody took it over, and the agent
   * suggests the change there. Null: it waits (`pageId`, the page of the run), and the agent writes into its draft.
   */
  pages: z.array(z.strictObject({ title: z.string(), documentId: Id.nullable(), pageId: Id.nullable() })).max(L.pages),
  /** What the agent did with the decision: null when nobody asked for it. */
  change: z
    .strictObject({
      state: z.enum(['working', 'done', 'failed']),
      /** It is in the text of a page that waits: nobody has to accept it. */
      isWritten: z.boolean(),
      /** Changes that it made or suggested on the page, and suggestions that nobody accepted or rejected yet. None at all: the page says it already. */
      suggested: Count,
      waiting: Count,
      /** Why it failed: one of `AGENT_JOB_ERRORS`. */
      error: z.string().max(80).nullable(),
    })
    .nullable(),
})
export type RecoveryReportLine = z.infer<typeof RecoveryReportLine>

/** Why a run ended before everything was written: a person, a limit, failures, or some of its areas failed; null: it did all. */
export const RECOVERY_REPORT_EARLY = ['person', 'budget', 'daily_limit', 'failures', 'agent_unavailable', 'part', 'model_away', 'areas_failed'] as const
export type RecoveryReportEarly = (typeof RECOVERY_REPORT_EARLY)[number]

/** What nobody wrote or checked. */
export const RECOVERY_REPORT_MISSING = [
  'areas_waiting',
  'areas_failed',
  /** Repositories that could not be read, or only in part. */
  'repositories',
  /** Files of Knowledge that nobody read. */
  'files',
  /** Rules that were not compared with the code. */
  'rules',
  /** Pages whose requirements the second agent did not go through to the end, as when the budget was used up. */
  'cases',
  /** Pages that wait with more flags than the lines of the report: what the second agent asks, and what it could not settle. */
  'flags',
  /** Pages with a heading and nothing below it. */
  'sections',
] as const
export type RecoveryReportMissing = (typeof RECOVERY_REPORT_MISSING)[number]

const Named = z.array(z.string()).max(L.named)
/** What is no part of the documents on purpose. */
export const RecoveryReportLeftOut = z.strictObject({
  why: z.enum([...new Set([...RECOVERY_LEFT_OUT_REASONS, ...RECOVERY_NO_FEATURE_REASONS, 'person', 'known'] as const)] as [string, ...string[]]),
  /** What it is, in a few words, or why a person left it out. `known`: a feature that the last run knew, and made no page of. */
  text: z.string().max(600).nullable(),
  files: Count,
  names: Named,
})
export type RecoveryReportLeftOut = z.infer<typeof RecoveryReportLeftOut>

const GroupCount = z.strictObject({ open: Count, asked: Count, decided: Count })

export const RecoveryReport = z.strictObject({
  runId: Id,
  projectId: Id,
  /** The name of the project. */
  product: z.string(),
  /** The reader may not read the whole project: it is the report of the pages that they may open, without the numbers of the rest and without the code. */
  isPart: z.boolean(),
  /** WHL-7: of a product that nobody had built when the run began: there was no code that a document could contradict. */
  newProduct: z.literal(true).optional(),
  /** While it works there is a report as well, of what is written until now: the page of the run shows its lines (WHL-4). */
  state: z.enum(['running', 'done', 'stopped', 'paused', 'failed']),
  early: z.enum(RECOVERY_REPORT_EARLY).nullable(),
  /** Null while the run is only paused. */
  endedAt: Timestamp.nullable(),
  /** Minutes in which something worked on it; null: nothing did. */
  minutes: Count.nullable(),
  /** What it cost, the order of its lines with it; null: the model has no known price. */
  costUsd: Usd.nullable(),
  written: z.strictObject({
    features: Count,
    designs: Count,
    /** Pages about the product as a whole: its goals, its users, what it leaves out. */
    products: Count,
    requirements: Count,
    criteria: Count,
    /** Of `criteria`: what happens when something goes wrong or a limit is reached. */
    edges: Count,
    /** Parts of the system on the map that the run drew; null: it drew none. */
    parts: Count.nullable(),
    /** Pages that somebody took over, those that wait for a person, and those that were taken over and deleted since: these are in no other number. */
    taken: Count,
    waiting: Count,
    gone: Count,
  }),
  /** TIM-3: which model did what; absent: the default model did everything. */
  models: RecoveryRunModel.shape.did.optional(),
  /** Rules beside the code; null: none was compared. */
  checked: RuleVerdictCounts.nullable(),
  missing: z.array(z.strictObject({ what: z.enum(RECOVERY_REPORT_MISSING), count: z.number().int().min(1), names: Named })).max(RECOVERY_REPORT_MISSING.length),
  leftOut: z.array(RecoveryReportLeftOut).max(100),
  /** WLK-2: what the run noticed and nobody has to decide; absent: nothing. `products`: files of Knowledge about another product, which it read again where a person said so. */
  odd: z
    .strictObject({
      orders: z.array(RecoveryOrder).max(RECOVERY_TREE_LIMITS.orders),
      products: z.array(z.strictObject({ fileId: Id, file: z.string(), name: z.string(), why: z.string(), isUsed: z.boolean() })).max(RECOVERY_TREE_LIMITS.read),
    })
    .optional(),
  counts: z.strictObject({ differs: GroupCount, nobody: GroupCount }),
  /** Those that are open the most costly first, then those that somebody was asked, then those that are decided. */
  lines: z.array(RecoveryReportLine).max(L.lines),
  more: Count,
  /** Lines that rest on files which the reader may not open. */
  closed: Count,
  /** The run before, and how many lines are new since its report; null: this is the first one. */
  before: z.strictObject({ runId: Id, endedAt: Timestamp, fresh: Count }).nullable(),
  /** How the lines got their order: by rules, and the agent weighs them now; all are weighed; or it could not (`error`). */
  order: z.strictObject({ state: z.enum(['guessed', 'working', 'weighed', 'failed']), error: z.string().max(80).nullable() }),
  /** What tests for all criteria would cost; null: not known. */
  testsUsd: Usd.nullable(),
  allowed: z.array(z.enum(['decide', 'ask', 'order'])),
})
export type RecoveryReport = z.infer<typeof RecoveryReport>

/** A run that left a report. */
export const RecoveryReportRun = z.strictObject({ runId: Id, createdAt: Timestamp, endedAt: Timestamp.nullable() })
export type RecoveryReportRun = z.infer<typeof RecoveryReportRun>
/** Those of a project, the newest first: for somebody with a part of the project those that wrote a page which they may open. */
export const RecoveryReportRuns = z.strictObject({ items: z.array(RecoveryReportRun).max(50) })
export type RecoveryReportRuns = z.infer<typeof RecoveryReportRuns>

export const DecideReportLineBody = z
  .strictObject({
    line: LineId,
    seen: z.string().max(100),
    /** `open`: it waits again. */
    choice: z.enum([...RECOVERY_REPORT_CHOICES, 'open']),
    /** Of a question: the answer that the agent offered. */
    optionId: z.string().min(1).max(100).optional(),
    /** What holds, in words. */
    text: linesOfText(L.decisionChars).optional(),
    why: linesOfText(L.whyChars).optional(),
  })
  .refine((b) => b.choice !== 'other' || b.text !== undefined || b.optionId !== undefined, { path: ['text'], message: 'must say what holds' })
  .refine((b) => b.choice === 'other' || b.optionId === undefined, { path: ['optionId'], message: 'belongs to the choice `other` only' })
export type DecideReportLineBody = z.infer<typeof DecideReportLineBody>

export const AskReportLinesBody = z.strictObject({
  asks: z
    .array(z.strictObject({ line: LineId, seen: z.string().max(100), personId: Id }))
    .min(1)
    .max(L.asks)
    .refine((asks) => new Set(asks.map((a) => a.line)).size === asks.length, { message: 'names one twice' }),
})
export type AskReportLinesBody = z.infer<typeof AskReportLinesBody>

export const ChangeReportPageBody = z
  .strictObject({ line: LineId, seen: z.string().max(100), documentId: Id.optional(), pageId: Id.optional() })
  .refine((b) => (b.documentId === undefined) !== (b.pageId === undefined), { message: 'names one page, by `documentId` or by `pageId`' })
export type ChangeReportPageBody = z.infer<typeof ChangeReportPageBody>

export const OrderReportLineBody = z
  .strictObject({
    line: LineId,
    version: z.number().int().min(0),
    /** The line of its group that it comes after; null: it is the first one. */
    after: LineId.nullable().optional(),
    costs: z.array(z.enum(RECOVERY_REPORT_COSTS)).max(RECOVERY_REPORT_COSTS.length).refine((c) => new Set(c).size === c.length, { message: 'names one twice' }).optional(),
    reason: z.string().trim().max(L.reasonChars).nullable().optional(),
    /** It asks something else than the lines that it stands with: it gets its own place. */
    apart: z.literal(true).optional(),
  })
  .refine((b) => b.after !== undefined || b.costs !== undefined || b.reason !== undefined || b.apart !== undefined, { message: 'must change something' })
  .refine((b) => b.apart === undefined || (b.after === undefined && b.costs === undefined && b.reason === undefined), { path: ['apart'], message: 'goes with nothing else' })
  .refine((b) => b.after !== b.line, { path: ['after'], message: 'must be another line' })
export type OrderReportLineBody = z.infer<typeof OrderReportLineBody>

const Params = z.strictObject({ orgId: Id, projectId: Id, runId: Id })
const REPORT = '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/report'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_RECOVERY_REPORT_ROUTES = {
  'specs.recovery.report.runs': defineRoute({ id: 'specs.recovery.report.runs', method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-reports', params: Params.omit({ runId: true }), response: RecoveryReportRuns, ...session }),
  'specs.recovery.report.get': defineRoute({ id: 'specs.recovery.report.get', method: 'GET', path: REPORT, params: Params, response: RecoveryReport, ...session }),
  'specs.recovery.report.decide': defineRoute({ id: 'specs.recovery.report.decide', method: 'POST', path: `${REPORT}/decisions`, params: Params, body: DecideReportLineBody, response: RecoveryReport, idempotency: 'supported', ...session }),
  'specs.recovery.report.ask': defineRoute({ id: 'specs.recovery.report.ask', method: 'POST', path: `${REPORT}/questions`, params: Params, body: AskReportLinesBody, response: RecoveryReport, idempotency: 'supported', ...session }),
  'specs.recovery.report.order': defineRoute({ id: 'specs.recovery.report.order', method: 'PATCH', path: `${REPORT}/order`, params: Params, body: OrderReportLineBody, response: RecoveryReport, ...session }),
  'specs.recovery.report.change': defineRoute({ id: 'specs.recovery.report.change', method: 'POST', path: `${REPORT}/changes`, params: Params, body: ChangeReportPageBody, response: RecoveryReport, status: 202, idempotency: 'supported', ...session }),
  'specs.recovery.report.weigh': defineRoute({ id: 'specs.recovery.report.weigh', method: 'POST', path: `${REPORT}/order`, params: Params, response: RecoveryReport, status: 202, idempotency: 'supported', ...session }),
} as const
