/**
 * WHL-4: a long run while it works, for everybody who may read the project (docs/specs/recovery-runs.md#while-it-works).
 *
 * GET …/recovery-runs/:runId/work         specs.recovery.work.get     specs.document.read
 * GET …/recovery-runs/:runId/work/pages   specs.recovery.work.pages   specs.document.read
 *
 * - `get` is small and is read about every second and a half while somebody looks: who works on what, and what it does now.
 * - `pages` holds the finished pages with what is in them. It is read again when `mark` is another one.
 * - What a helper does is one of `RECOVERY_DOING` and the name of the thing, so that the page says it in its own words: never the name of a
 *   tool. The name is there only for somebody who may open that thing.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { RECOVERY_AREA_STATES, RECOVERY_DOCUMENT_KINDS, RECOVERY_RUN_STATES } from './specs-recovery.ts'

export const RECOVERY_WORK_LIMITS = {
  /** Helpers that have a card; `more` counts the others. */
  cards: 6,
  /** Finished pages of one answer, those that need a person first. */
  pages: 300,
  nameChars: 300,
} as const

/**
 * `line`: it waits for a free machine. `starts`: its answer has begun and it did nothing yet. `code`, `history`, `file`, `tickets`, `page`: it
 * reads that. `look`, `find`: it searches the code, the documents. `rules`: it reads how the project writes. `think`: it has read, and puts
 * together what it will write. `write`: it writes a page (`name`: the feature that has none yet). `note`: it writes down what does not agree.
 * `ask`: it writes down what nobody could say. `compare`: it compares pages. `check`: another agent compares what is written with the code.
 */
export const RECOVERY_DOING = ['line', 'starts', 'code', 'look', 'history', 'file', 'find', 'tickets', 'page', 'rules', 'think', 'write', 'note', 'ask', 'compare', 'check', 'other'] as const
export type RecoveryDoing = (typeof RECOVERY_DOING)[number]

/**
 * `features`: a family of features. `product`: the pages of a new product itself. `overview`, `part`, `piece`: that page of the design. `designs`
 * (DGN-3): how the features of a family work inside. `map`: it looks for the parts that run. `merge`: it looks for the same twice. `rest`: it reads
 * what nobody read. `check`: other agents that look at what was written; all of them have one card, whose id is the run's.
 */
export const RECOVERY_HELPER_KINDS = ['features', 'product', 'overview', 'part', 'piece', 'designs', 'map', 'merge', 'rest', 'check'] as const
export type RecoveryHelperKind = (typeof RECOVERY_HELPER_KINDS)[number]

const Count = z.number().int().min(0)
const Name = z.string().max(RECOVERY_WORK_LIMITS.nameChars)

export const RecoveryHelper = z.strictObject({
  /** The area's id, or the job's for work that has none. */
  id: Id,
  areaId: Id.nullable(),
  /** Of its area, for what is changed there (`specs.recovery.updateArea`); null: it has none. */
  version: z.number().int().min(1).nullable(),
  kind: z.enum(RECOVERY_HELPER_KINDS),
  /** The name of its family or page; null: `kind` says it. */
  name: Name.nullable(),
  /** `left_out` never has a card. */
  state: z.enum(RECOVERY_AREA_STATES),
  /** What it does now; null while it waits, and once it is over. */
  doing: z.strictObject({ what: z.enum(RECOVERY_DOING), name: Name.nullable(), since: Timestamp }).nullable(),
  startedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  /** How long its answers worked until `at`. A pause of the run, and the rest after a try that failed, are not in it. */
  workedMs: Count,
  /** The features that have a page or, for `designs`, a design of it, the pages of the product, or the one page of the design, and how many it is to write (null: nobody knows before). */
  pages: Count,
  wanted: Count.nullable(),
  /** How far it is, in percent: what it read of its code, and its pages. */
  done: z.number().int().min(0).max(100),
  /** Tries that failed, and why the last one did (a code). */
  failed: Count,
  error: z.string().nullable(),
})
export type RecoveryHelper = z.infer<typeof RecoveryHelper>

export const RecoveryWork = z.strictObject({
  /** The time of the answer: how long something goes on is counted from it, not from the clock of the reader. */
  at: Timestamp,
  /** Another value whenever something of `pages` changed, or of the lines of the report. */
  mark: z.string().max(100),
  state: z.enum(RECOVERY_RUN_STATES),
  /** What it cost until now: an answer counts when it has ended. */
  spentUsd: z.number().min(0),
  /** Rules that agents looked at with the code in hand, of all that the pages have; null: nobody does. */
  rules: z.strictObject({ checked: Count, all: Count }).nullable(),
  /** At most `cards`: those that work, then those that ended last, then those that come next, in the order of the run. */
  helpers: z.array(RecoveryHelper).max(RECOVERY_WORK_LIMITS.cards),
  /** The others, by their state. */
  more: z.strictObject({ waiting: Count, running: Count, done: Count, failed: Count }),
  /** The features of the approved tree that have a page, of all; `all` null: the run has no tree. */
  features: z.strictObject({ written: Count, all: Count.nullable() }),
  /** Of a product without code: its own pages (goals, users, measures, limits) that this run writes, and those that say something. */
  product: z.strictObject({ written: Count, all: Count }).optional(),
})
export type RecoveryWork = z.infer<typeof RecoveryWork>

export const RecoveryWrittenPage = z.strictObject({
  /** The page of the run, whatever becomes of it. */
  id: Id,
  areaId: Id,
  kind: z.enum(RECOVERY_DOCUMENT_KINDS),
  title: z.string(),
  /** Where it is once somebody took it over, by its file name; `documentId` null: it waits at `proposal`. */
  documentId: Id.nullable(),
  name: z.string(),
  proposal: z.strictObject({ messageId: Id, proposalId: z.string() }).nullable(),
  /** `writing`: its helper is still at work, and it can be read, not taken over. `gone`: it was taken over, and deleted since. */
  state: z.enum(['writing', 'waits', 'taken', 'gone']),
  /** Whether the reader may open it as it is now: a page that waits is read by the person for whom the agent works. */
  mayRead: z.boolean(),
  /** The page of the feature whose design this is. */
  of: Id.nullable(),
  requirements: Count,
  criteria: Count,
  /** Of the criteria: what happens when something goes wrong, or a limit is reached. */
  edges: Count,
  /** What does not agree and what nobody could say about it, as long as nobody decided it. */
  differs: Count,
  questions: Count,
  writtenAt: Timestamp,
})
export type RecoveryWrittenPage = z.infer<typeof RecoveryWrittenPage>

export const RecoveryWorkPages = z.strictObject({
  mark: z.string().max(100),
  written: z.strictObject({ features: Count, designs: Count, requirements: Count, criteria: Count, edges: Count, differs: Count }),
  /** Those that need a person first; `more`: how many are left out. */
  pages: z.array(RecoveryWrittenPage).max(RECOVERY_WORK_LIMITS.pages),
  more: Count,
})
export type RecoveryWorkPages = z.infer<typeof RecoveryWorkPages>

/** The same in three numbers, on the home of the project and in its menu: features with a page, all that it writes (null: nobody knows before), helpers at work. */
export const RecoveryWriting = z.strictObject({ written: Count, all: Count.nullable(), helpers: Count })
export type RecoveryWriting = z.infer<typeof RecoveryWriting>

const Params = z.strictObject({ orgId: Id, projectId: Id, runId: Id })
const WORK = '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/work'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_RECOVERY_WORK_ROUTES = {
  'specs.recovery.work.get': defineRoute({ id: 'specs.recovery.work.get', method: 'GET', path: WORK, params: Params, response: RecoveryWork, ...session }),
  'specs.recovery.work.pages': defineRoute({ id: 'specs.recovery.work.pages', method: 'GET', path: `${WORK}/pages`, params: Params, response: RecoveryWorkPages, ...session }),
} as const
