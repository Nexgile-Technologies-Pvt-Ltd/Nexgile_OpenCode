/**
 * RPO-7: long recovery runs (`docs/specs/recovery-runs.md`; service: `apps/platform-api/src/specs/recovery`): the
 * documents of a large product written from its code, area by area, without a person who says "continue". Below
 * `/orgs/:orgId/spec-projects/:projectId/recovery-runs`:
 *
 * GET    /                                 specs.recovery.list         specs.document.read
 * POST   /                                 specs.recovery.create       specs.document.edit (201): plans the areas
 * GET    /:runId                           specs.recovery.get          specs.document.read
 * GET    /:runId/areas                     specs.recovery.areas        specs.document.read
 * GET    /:runId/sources                   specs.recovery.sources      specs.document.read: what it read of what people wrote (SOU-1)
 * GET    /:runId/areas/:areaId/documents   specs.recovery.documents    specs.document.read: what it proposed, in the order to create it
 * PUT    /:runId/budget                    specs.recovery.setBudget    specs.project.manage
 * PUT    /:runId/model                    specs.recovery.setModel     specs.document.edit: the word for its models, while it does not work (TIM-3)
 * POST   /:runId/start, /pause, /continue, /stop                       specs.document.edit
 * PATCH  /:runId/areas/:areaId             specs.recovery.updateArea   specs.document.edit
 * POST   /:runId/areas/:areaId/split       specs.recovery.splitArea    specs.document.edit
 * POST   /:runId/areas/:areaId/merge       specs.recovery.mergeAreas   specs.document.edit
 *
 * OLD-3: the rules of the documents are checked against the code as a part of the run (`specs-rule-verdicts.ts`), and a run of the
 * kind `check` checks the rules that are there already.
 *
 * A project has one run at a time that has not ended. The plan has every file of the connected repositories that counts
 * as code (`specs.designDocs.coverage`) in exactly one area, or leaves it out with a reason. Refusals are 409 `conflict`
 * with `details.reason`, one of `RECOVERY_REFUSALS`; an area that somebody else changed since is 409 `version_conflict`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { DESIGN_MAP_LIMITS, TRACKER_CONNECTION_KINDS } from './limits-and-names.ts'
import { CODE_COVERAGE_ERRORS, COVERAGE_LEFT_OUT_REASONS, LinksElsewhere } from './specs-design-docs.ts'
import { LONG_WORK_KINDS, LONG_WORK_STEPS } from './long-work.ts'
import { ModelWordChoice } from './model-words.ts'
import { RuleVerdictCounts } from './specs-rule-verdicts.ts'

export const RECOVERY_LIMITS = {
  /** Files of one area: what a run plans with, and what a person may choose. */
  filesPerArea: 100,
  filesPerAreaMin: 20,
  filesPerAreaMax: 300,
  /** Areas of one run; the files of any more are left out (`plan_full`). */
  areas: 2_000,
  /** Areas of one answer. */
  areasPage: 200,
  /** Owners that a place of an area names, those with the most files first (RPO-12). */
  areaOwners: 5,
  /** US dollars that one run may cost. */
  budgetMinUsd: 1,
  budgetMaxUsd: 10_000,
  /** WHL-3: the least that a person can let one branch of a tree cost. */
  branchMinUsd: 0.1,
  /** What a run with a tree spends on its reading at most while nobody said what the run may cost: the least and the most, by its files (WHL-1). */
  readingLeastUsd: 2,
  readingMostUsd: 25,
  /** Runs of one project that the list has, the newest first. */
  runsListed: 50,
  /** WHL-6: documents that whoever starts a run leaves out one by one, and whole sources of them. */
  leftOutFiles: 500,
  leftOutSources: 100,
  nameChars: 200,
  reasonChars: 500,
  /** Folders that one reason names, those with the most files first; one with a longer name (in bytes) is not named. */
  leftOutFolders: 10,
  leftOutFolderBytes: 200,
  /** Files that `unused` names, the first by path. */
  leftOutNamed: 20,
  /** What the documents of one area list at most. */
  areaDocuments: 500,
  /** Areas that are worked on at the same time, each in another repository. */
  areasAtOnce: 2,
  /** WHL-3: branches of a tree that write at the same time, also in one repository. */
  branchesAtOnce: 6,
  /** Tries of an area before it counts as failed. */
  tries: 3,
  /** Tries that fail one after another before the run pauses. */
  failuresInARow: 5,
  /** WHL-3: the same of a run with a tree, whose branches fail together when the model does not answer: with the waits between them, about twenty minutes. */
  branchFailuresInARow: 7,
  /** Features that the last job of a run may propose to put together. */
  merges: 60,
  mergeReasonChars: 200,
  /** The part of the budget that is spent when somebody is told of it. */
  budgetTold: 0.8,
  /** Files that `specs.recovery.sources` names, and promises that no code does. */
  sourceFiles: 200,
  onPaper: 500,
} as const

export const RECOVERY_RUN_STATES = [
  /** The areas are being listed. */
  'planning',
  /** WHL-1: helpers read the code and the documents, and one tree of features is made of what they find. */
  'reading',
  /** The plan is there, and nobody started it. */
  'planned',
  'running',
  'paused',
  /** Ended: every area is done, failed or left out; somebody stopped it; no repository could be read to plan it. */
  'done',
  'stopped',
  'failed',
] as const
export type RecoveryRunState = (typeof RECOVERY_RUN_STATES)[number]
export const RECOVERY_ENDED: readonly RecoveryRunState[] = ['done', 'stopped', 'failed']

/** Why a run is paused. */
export const RECOVERY_PAUSES = [
  'person',
  /** The budget is spent. */
  'budget',
  /** The organisation's limit for long runs of the day is reached; it goes on the next day by itself. */
  'daily_limit',
  /** Several areas failed one after another. */
  'failures',
  /** The agent cannot work: it is turned off, or has no AI connection. */
  'agent_unavailable',
  /** WHL-2: what a person approved first of the tree is written, and the rest waits for them. */
  'part',
  /** TIM-3: the model for the next step is not offered any more, or did not answer for some hours (`model.away` says which). It goes on by itself once it is offered again. */
  'model_away',
] as const
export type RecoveryPause = (typeof RECOVERY_PAUSES)[number]

export const RECOVERY_AREA_STATES = ['waiting', 'running', 'done', 'failed', 'left_out'] as const
export type RecoveryAreaState = (typeof RECOVERY_AREA_STATES)[number]

/**
 * Why files are in no area: the reasons of the code coverage for what is no code, and for what is:
 * - `tests`: tests and what belongs to them; - `covered`: a document describes them already;
 * - `unused`: everything in them is probably never used (`specs.unusedCode`, DBR-8);
 * - `plan_full`: more areas than a run takes.
 */
export const RECOVERY_LEFT_OUT_REASONS = [...COVERAGE_LEFT_OUT_REASONS, 'covered', 'unused', 'plan_full'] as const
export type RecoveryLeftOutReason = (typeof RECOVERY_LEFT_OUT_REASONS)[number]

/** `details.reason` of the 409s of these routes. */
export const RECOVERY_REFUSALS = [
  /** The project has a run that has not ended (`details.runId`, `details.state`). */
  'recovery_active',
  /** No repository is connected. With `specs.full_depth` a run reads what people wrote for the product instead (WHL-7). */
  'recovery_no_repository',
  /** An admin of the project has not said yet what the run may cost. */
  'recovery_no_budget',
  /** Every area is left out, or the plan has none, and there is no page of the design to write either. */
  'recovery_no_areas',
  /** Of a run of the kind `check`: every rule with a line of code is checked already, as it is and with its code of now. */
  'recovery_no_rules',
  /** What the run has spent is as much as its budget. */
  'recovery_budget_spent',
  /** The budget would be less than what the run spent already (`details.spentUsd`). */
  'recovery_budget_below_spent',
  /** The run is not in a state for this (`details.state`). */
  'recovery_state',
  /** The area has started, so its plan stays as it is. */
  'recovery_area_started',
  /** Two areas become one only in one repository, and with at most `filesPerAreaMax` files. */
  'recovery_other_repository',
  'recovery_area_too_large',
  /** WHL-1: its work is cut along its tree: its branches are not divided or put together. */
  'recovery_tree',
  /** DGN-2: a page of the system's design is left out or written again; it has the name and the place of its part, and is never divided or put together. */
  'recovery_page',
  /** TIM-3: the model that the next step needs is not offered (`details.model`), and the run may take no weaker one. */
  'recovery_model_away',
  /** Somebody else changed how the run works meanwhile (`details.word`, `details.mayBeWeaker`). */
  'recovery_model_changed',
  /** WHL-3: the branch has spent its own limit, or would have with this one (`details.spentUsd`). */
  'recovery_branch_budget',
] as const
export type RecoveryRefusal = (typeof RECOVERY_REFUSALS)[number]

/**
 * Why a run failed, or a repository is not in its plan: the reasons of the code coverage; WHL-1's `no_code`: no repository has any code of a
 * product, and nobody wrote anything for it; WHL-7's `no_source`: there is no repository, and nobody wrote anything; or something that should not happen.
 */
export const RECOVERY_ERRORS = [...CODE_COVERAGE_ERRORS, 'no_code', 'no_source', 'internal'] as const
export type RecoveryError = (typeof RECOVERY_ERRORS)[number]

/** What the change of a run was, in the activity and the audit log. */
export const RECOVERY_CHANGES = ['created', 'planned', 'plan_failed', 'budget', 'started', 'paused', 'continued', 'stopped', 'done', 'area_changed', 'area_moved', 'area_left_out', 'area_taken_back', 'area_stopped', 'area_limit', 'area_split', 'areas_merged', 'rule_decided', 'map_drawn', 'tree_changed', 'tree_undone', 'tree_asked', 'tree_answered', 'tree_question_answered', 'tree_documents', 'tree_approved', 'model', 'report_weighed', 'report_ordered', 'report_decided', 'report_taken_back', 'report_asked'] as const
export type RecoveryChange = (typeof RECOVERY_CHANGES)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Person = z.strictObject({ id: Id, name: z.string().nullable() }).nullable()
const Version = z.number().int().min(1)
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { message: 'must be one line' })
    .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

/**
 * A place of an area and how many files the area has there: a folder with everything below it (`src/billing/`), only the
 * files of the folder itself (`src/*`), one file (`src/main.ts`), or the whole repository (`/`).
 */
export const RecoveryPath = z.strictObject({
  path: z.string().min(1).max(4_100),
  files: Count,
  /** RPO-12: who owns how many of the files, as the repository's CODEOWNERS file had it when the run was planned; not there: nobody is named. */
  owners: z.array(z.strictObject({ name: z.string().min(1).max(255), files: Count })).max(RECOVERY_LIMITS.areaOwners).optional(),
})
export type RecoveryPath = z.infer<typeof RecoveryPath>

/** What a run writes: the page of a feature, its design, or a page of the product itself (WHL-7: of a product without code, before any feature). */
export const RECOVERY_DOCUMENT_KINDS = ['feature', 'system_design', 'product'] as const
export type RecoveryDocumentKind = (typeof RECOVERY_DOCUMENT_KINDS)[number]

/**
 * What a run writes of the design: a page of the system (`SystemPageKind` of `@nexgile/spec-model/design-pages`; a test keeps them equal), or, as
 * `features`, the designs of all features of one area (DGN-3).
 */
export const RECOVERY_PAGE_KINDS = ['overview', 'part', 'piece', 'features'] as const
export type RecoveryPageKind = (typeof RECOVERY_PAGE_KINDS)[number]

/** TIM-3: the model that did a piece of work, and the one that it stood in for while that was away. */
export const RecoveryWorkModel = z.strictObject({ model: z.string(), insteadOf: z.string().nullable(), /** The word of the run then. */ word: ModelWordChoice })
export type RecoveryWorkModel = z.infer<typeof RecoveryWorkModel>

const UsdRange = z.strictObject({ lowUsd: z.number(), highUsd: z.number() })
/** How a run works: its word, and the models behind it. */
export const RecoveryRunModel = z.strictObject({
  /** Null: the run was started before there were words, and takes the default model for everything. */
  word: ModelWordChoice.nullable(),
  /** The person allowed a weaker model while the one for a step is away. */
  mayBeWeaker: z.boolean(),
  /** The models that it began with; one that nothing asked for yet is not there. */
  models: z.strictObject({ strong: z.string().optional(), quick: z.string().optional() }),
  /** The models that it waits for. */
  away: z
    .array(
      z.strictObject({
        model: z.string(),
        kind: z.enum(LONG_WORK_KINDS),
        /** The organisation does not offer it any more, or its provider does not answer. */
        why: z.enum(['not_offered', 'no_answer']),
        since: Timestamp,
        /** When it is asked again; null: a piece of work asks it now, or it has to be offered again first. */
        nextAt: Timestamp.nullable(),
        /** The weaker model that would do the work if the person allowed it; null: there is none. */
        other: z.string().nullable(),
        /** That one does the work meanwhile. */
        isReplaced: z.boolean(),
      }),
    )
    .max(20),
  /** What the whole run costs with each word, while it can be changed. */
  estimates: z.strictObject({ recommended: UsdRange, strong: UsdRange, quick: UsdRange }).optional(),
  /** What each step was done by, in the order of the steps; `count`: pieces of work. */
  did: z.array(RecoveryWorkModel.omit({ word: true }).extend({ step: z.enum(LONG_WORK_STEPS), count: z.number().int().min(1) })).max(200),
})
export type RecoveryRunModel = z.infer<typeof RecoveryRunModel>

export const RecoveryArea = z.strictObject({
  id: Id,
  /** Its place in the order of the run, from 1. */
  position: z.number().int().min(1),
  /** `id` is the connection's; null once the repository is disconnected. */
  repository: z.strictObject({ id: Id.nullable(), fullName: z.string() }),
  name: z.string(),
  paths: z.array(RecoveryPath).max(RECOVERY_LIMITS.filesPerAreaMax),
  files: Count,
  state: z.enum(RECOVERY_AREA_STATES),
  /** What a person wrote when they left it out. */
  reason: z.string().nullable(),
  /** What it cost until now, tries that failed included. */
  costUsd: Usd,
  tries: Count,
  /** Why the last try failed: a code. Of a page that is left out `unchanged`: nobody left it out, its code is as the last run read it (WLK-3). */
  lastError: z.string().nullable(),
  /** The documents it proposed, how many of them a person created, and the questions it asked. */
  documents: Count,
  created: Count,
  questions: Count,
  /** The chat that has them, and whose it is: only the person the agent worked for can open it and create what it proposes. */
  chatId: Id.nullable(),
  chatOf: Person,
  /** The commit its files were read at; of the plan while it waits. */
  commitSha: z.string().nullable(),
  /** Once the run ended: how many of its files changed since; null while that is not known. */
  changedFiles: Count.nullable(),
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  /** TIM-3: the models that wrote it, the last one first; absent: the default model did, or nothing did yet. */
  models: z.array(RecoveryWorkModel).max(20).optional(),
  version: Version,
  /**
   * DGN-2: it is no area of code but a page of the system's design: the overview, a part that runs, or a piece that parts share. `name` is that of
   * its document, `documentId` the document once the project has it, and `suggested` how much was suggested there. Its `files` are 0.
   * DGN-3: or the designs of the features that one area wrote, one document for each: then `name` is that of none of them, and `documentId` null.
   */
  page: z.strictObject({ kind: z.enum(RECOVERY_PAGE_KINDS), name: z.string().max(64), documentId: Id.nullable(), suggested: Count }).optional(),
  /** WHL-3: of a branch of a tree. A page is the text of a feature, or its design. WHL-7: one without a feature writes the pages of the product itself. */
  branch: z
    .strictObject({
      features: Count,
      pages: z.strictObject({ all: Count, written: Count }),
      /** The page that its agent writes now, or writes next. Null: none is left, or nobody goes on with it. */
      now: z.strictObject({ title: z.string(), kind: z.enum(RECOVERY_DOCUMENT_KINDS), /** Some of it is there. */ begun: z.boolean() }).nullable(),
      /** How long its agents worked until now, tries that failed included. */
      workedMs: Count,
      /** What all of it may cost, when a person said so. */
      maxCostUsd: Usd.nullable(),
    })
    .optional(),
})
export type RecoveryArea = z.infer<typeof RecoveryArea>

export const RecoveryLeftOut = z.strictObject({
  reason: z.enum(RECOVERY_LEFT_OUT_REASONS),
  files: z.number().int().min(1),
  /** The folders with the most of them; `/`: the repository's own. */
  folders: z.array(z.string()).max(RECOVERY_LIMITS.leftOutFolders),
  /** Of `unused`: its files, the first by path; the page of code that is probably never used has them all. */
  named: z.array(z.string()).max(RECOVERY_LIMITS.leftOutNamed).optional(),
})
export type RecoveryLeftOut = z.infer<typeof RecoveryLeftOut>

export const RecoveryRepository = z.strictObject({
  id: Id,
  fullName: z.string(),
  commitSha: z.string().nullable(),
  /** The files that count as code, and how many of them are in an area. */
  files: Count.nullable(),
  planned: Count.nullable(),
  /** Every other file, one row for each reason. */
  leftOut: z.array(RecoveryLeftOut).max(RECOVERY_LEFT_OUT_REASONS.length),
  /** The host's list was cut, so there may be files the plan does not know. */
  truncated: z.boolean(),
  /** Why it could not be read: it has no areas then. */
  error: z.enum(RECOVERY_ERRORS).nullable(),
})
export type RecoveryRepository = z.infer<typeof RecoveryRepository>

/** What the whole run will cost, as a range; what it spent already is in it. */
export const RecoveryEstimate = z.strictObject({
  lowUsd: Usd,
  highUsd: Usd,
  /** `measured`: from the cost of each file of the areas that are done (`areas` of them); `assumed`: before three are. Of a run that only checks rules (OLD-3): from the cost of 20 rules or more. */
  basis: z.enum(['assumed', 'measured']),
  areas: Count,
})
export type RecoveryEstimate = z.infer<typeof RecoveryEstimate>

/**
 * How long the areas that are left will take, as a range, measured from the areas that ended (`areas` of them). For a run
 * that is paused: from when it goes on.
 */
export const RecoveryTimeLeft = z.strictObject({
  lowMinutes: Count,
  highMinutes: Count,
  areas: Count,
  /** The organisation's limit for the long runs of a day, when it makes the run wait for another day. */
  dailyLimitUsd: Usd.nullable(),
})
export type RecoveryTimeLeft = z.infer<typeof RecoveryTimeLeft>

/** What a person may do with a run now; the web app hides the rest. */
export const RECOVERY_ACTIONS = ['plan', 'start', 'pause', 'continue', 'stop', 'budget', 'model'] as const
export type RecoveryAction = (typeof RECOVERY_ACTIONS)[number]

const Feature = z.strictObject({ name: z.string(), title: z.string() })
/** Two features of different areas that describe the same thing, as the last job of the run found: a person puts them together. */
export const RecoveryMerge = z.strictObject({ keep: Feature, drop: Feature, reason: z.string() })
export type RecoveryMerge = z.infer<typeof RecoveryMerge>
/** `created`: a person created the feature. */
const ShownFeature = Feature.extend({ created: z.boolean() })
export const RecoveryShownMerge = z.strictObject({ keep: ShownFeature, drop: ShownFeature, reason: z.string() })
export type RecoveryShownMerge = z.infer<typeof RecoveryShownMerge>

/** `write`: the agent writes the documents of the code, area by area, and their rules are checked; `check`: rules that are there already are checked (OLD-3). */
export const RECOVERY_RUN_KINDS = ['write', 'check'] as const
export type RecoveryRunKind = (typeof RECOVERY_RUN_KINDS)[number]

/** How the work of a run is cut: `areas`, by the folders of the code; `tree`, along one tree of features that is made first (WHL-1). */
export const RECOVERY_RUN_WAYS = ['areas', 'tree'] as const
export type RecoveryRunWay = (typeof RECOVERY_RUN_WAYS)[number]

const Head = {
  id: Id,
  /** Absent: `write`. */
  kind: z.enum(RECOVERY_RUN_KINDS).optional(),
  /** Absent: `areas`. */
  way: z.enum(RECOVERY_RUN_WAYS).optional(),
  /** WHL-7: the product has no code: the run reads what people wrote for it. */
  isNew: z.literal(true).optional(),
  /** OLD-3: its rules by what came of their check; absent while it has none. */
  rules: RuleVerdictCounts.optional(),
  state: z.enum(RECOVERY_RUN_STATES),
  /** With `paused`. */
  pause: z.enum(RECOVERY_PAUSES).nullable(),
  /** With `failed`: why no repository could be read. */
  error: z.enum(RECOVERY_ERRORS).nullable(),
  /** Areas of code by state. */
  areas: z.strictObject({ waiting: Count, running: Count, done: Count, failed: Count, left_out: Count }),
  /** DGN-2: pages of the system's design by state, which come after the areas; absent: it writes none. */
  pages: z.strictObject({ waiting: Count, running: Count, done: Count, failed: Count, left_out: Count }).optional(),
  /** Files in the areas that are not left out, and in those that are done. */
  files: Count,
  filesDone: Count,
  budgetUsd: Usd.nullable(),
  spentUsd: Usd,
  /** WHL-2: the version of its tree (`specs.recovery.tree.get`); absent while it has none. */
  treeVersion: Version.optional(),
  createdBy: Person,
  startedBy: Person,
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
}

export const RecoveryRunSummary = z.strictObject(Head)
export type RecoveryRunSummary = z.infer<typeof RecoveryRunSummary>

/** `found`: the parts are found, and the agent looks for others before the areas start; `drawing`; `drawn`; `failed`: it could not be drawn, and the run goes on without. */
export const RECOVERY_MAP_STATES = ['found', 'drawing', 'drawn', 'failed'] as const
export type RecoveryMapState = (typeof RECOVERY_MAP_STATES)[number]

/** DGN-1: the map of the system, which a run draws before it writes. */
export const RecoveryRunMap = z.strictObject({
  state: z.enum(RECOVERY_MAP_STATES),
  /** The parts that the code shows, and how many of them only the agent saw. */
  parts: Count,
  concluded: Count,
  /** Suggestions about parts that wait in documents that were there before. */
  suggested: Count,
  /** The overview, and whether this run made it; null until the map is drawn, and when nothing runs. */
  document: z.strictObject({ id: Id, name: z.string().max(64).nullable(), title: z.string().max(400) }).nullable(),
  isDocumentNew: z.boolean(),
  drawnAt: Timestamp.nullable(),
  /** What may be missing: repositories that could not be read, how many the person may not open, and files that do not read as what they are. */
  notRead: LinksElsewhere.shape.notRead,
  hidden: Count,
  broken: z.array(z.strictObject({ repository: z.string().max(512), path: z.string().max(1024) })).max(DESIGN_MAP_LIMITS.broken),
  /** Parts that had no room any more: "Update from the code" goes on with them. */
  left: Count,
  /** DGN-2: pages about parts whose code is gone; each has a suggestion that says so. */
  gone: z.array(z.strictObject({ id: Id, name: z.string().max(64).nullable(), title: z.string().max(400) })).max(50).default([]),
})
export type RecoveryRunMap = z.infer<typeof RecoveryRunMap>

export const RecoveryRun = z.strictObject({
  ...Head,
  filesPerArea: Count,
  /** Files that a document describes already are planned too. */
  withCovered: z.boolean(),
  /** Tests are planned too. */
  withTests: z.boolean(),
  /** Files in which everything is probably never used are planned too. */
  withUnused: z.boolean(),
  /** SOU-1: it reads the project's Knowledge and copied tickets too (`specs.recovery.sources`); absent: only the code. */
  withSources: z.literal(true).optional(),
  /** SOU-1: every area is done, and one answer more reads what no area read. */
  readsRest: z.literal(true).optional(),
  repositories: z.array(RecoveryRepository),
  /** Null while the areas are being listed, and once the run ended. */
  estimate: RecoveryEstimate.nullable(),
  /** Of a run that works or is paused, once three of its areas are done. */
  timeLeft: RecoveryTimeLeft.nullable(),
  /** It works on nothing, because as many workspaces of the organisation run as its plan allows. It goes on by itself. */
  noMachine: z.boolean(),
  /** It works on nothing until then, because its last tries failed; a person who has a part tried again ends the wait. Absent: it does not wait for that. */
  restsUntil: z.string().optional(),
  /** WLK-2: of a run that paused because its budget was used up: the smallest budget with which it goes on. */
  leastBudgetUsd: Usd.optional(),
  /** What its areas proposed and asked, and how many of the documents a person created. */
  documents: Count,
  created: Count,
  questions: Count,
  /** The areas that ended with documents that nobody created yet, and how many documents that is. */
  toReview: z.strictObject({ areas: Count, documents: Count }),
  /** Empty until the areas are done, and when none is needed. */
  merges: z.array(RecoveryShownMerge).max(RECOVERY_LIMITS.merges),
  /** DGN-1: with `specs.full_depth`; absent of a run that draws none. */
  map: RecoveryRunMap.optional(),
  /** TIM-3: with `specs.full_depth` and `specs.model_words`; absent where the words mean nothing. */
  model: RecoveryRunModel.optional(),
  /**
   * WHL-1: how far the reading for its tree is, until the tree is there: the parts of the code and of the documents that are read, of all;
   * `tree`: every part is read, and one agent makes the tree. WLK-1: `compared`: the tree is made, and what was read about its features is held against
   * each other, some features at a time: how many of these groups are done, of all.
   */
  reading: z.strictObject({ step: z.enum(['parts', 'tree']), parts: Count, read: Count, compared: z.strictObject({ done: Count, of: Count }).optional() }).optional(),
  /**
   * WHL-3: how many branches of its tree write at the same time now, at most, and why they are fewer than that: as many workspaces as the plan of the
   * organisation lets run, or what its admins set for the agents' work. Absent: it has no tree, or it has ended.
   */
  atOnce: z.strictObject({ now: z.number().int().min(1), most: z.number().int().min(1), why: z.enum(['plan', 'organisation']).nullable() }).optional(),
  /** Another value whenever one of its areas changed, so that a page reads them again only then. */
  areasMark: z.string(),
  /**
   * BIG-1: null while everything fits into the project. Else how many more features and designs it holds, how many the run
   * proposed that nobody created yet, and the areas to come, each of which proposes one feature or more.
   */
  room: z.strictObject({ features: Count, designs: Count, waitingFeatures: Count, waitingDesigns: Count, areas: Count }).nullable().default(null),
  allowed: z.array(z.enum(RECOVERY_ACTIONS)),
  enabled: z.boolean(),
})
export type RecoveryRun = z.infer<typeof RecoveryRun>

export const RecoveryRunList = z.strictObject({
  items: z.array(RecoveryRunSummary).max(RECOVERY_LIMITS.runsListed),
  enabled: z.boolean(),
  /** May plan a run, and may say what one may cost. */
  mayPlan: z.boolean(),
  maySetBudget: z.boolean(),
})
export type RecoveryRunList = z.infer<typeof RecoveryRunList>

export const RecoveryAreaPage = z.strictObject({ items: z.array(RecoveryArea).max(RECOVERY_LIMITS.areasPage), next: z.number().int().min(1).nullable() })
export type RecoveryAreaPage = z.infer<typeof RecoveryAreaPage>

/** A document that an area proposed: the page creates it from its proposal (`specs.agentChats.apply`). */
export const RecoveryDocument = z.strictObject({
  kind: z.enum(RECOVERY_DOCUMENT_KINDS),
  name: z.string(),
  title: z.string(),
  /** The name of the feature it goes under. */
  parent: z.string().nullable(),
  created: z.boolean(),
  /** The title of the feature that the last job of the run would keep in place of it. */
  sameAs: z.string().nullable(),
  /** OLD-3: how many of its rules the run still checks against the code. What it corrects goes into the document by itself only until it is created. */
  rulesOpen: Count.default(0),
  /** Where its proposal is; null: the chat was deleted. */
  chatId: Id.nullable(),
  chatOf: Person,
  messageId: Id,
  proposalId: z.string(),
})
export type RecoveryDocument = z.infer<typeof RecoveryDocument>
/** Every feature after the one it goes under. */
export const RecoveryDocuments = z.strictObject({ items: z.array(RecoveryDocument).max(RECOVERY_LIMITS.areaDocuments) })
export type RecoveryDocuments = z.infer<typeof RecoveryDocuments>

/** SOU-1: what became of a file that people wrote in a run. `partly`: some of its chapters were read. */
export const RECOVERY_READ_STATES = ['read', 'partly', 'not_read'] as const
export type RecoveryReadState = (typeof RECOVERY_READ_STATES)[number]

/** Why a file was not read. */
export const RECOVERY_NOT_READ = [
  /** Whoever started the run left it out, or the agent of the tree saw that it is about another product. */
  'left_out',
  /** The run has not come to it yet. */
  'waiting',
  /** It says nothing about now: a newer file is in its place, somebody withdrew it, its time is over or has not begun. */
  'replaced',
  'withdrawn',
  'ended',
  'not_yet',
  /** Its text could not be read, or is being read; `held`: nobody can open it before somebody decides about the personal data in it. */
  'unreadable',
  'in_work',
  'held',
  /** The person that the run works for may not open it. */
  'not_theirs',
  /** Its label keeps it from the model. */
  'kept',
  /** No answer opened it. */
  'not_opened',
] as const
export type RecoveryNotRead = (typeof RECOVERY_NOT_READ)[number]

export const RECOVERY_FILE_KINDS = ['document', 'table', 'slides', 'drawing', 'picture', 'email', 'recording', 'transcript', 'note'] as const
export type RecoveryFileKind = (typeof RECOVERY_FILE_KINDS)[number]

export const RecoverySourceFile = z.strictObject({
  id: Id,
  name: z.string(),
  kind: z.enum(RECOVERY_FILE_KINDS),
  /** The day it is from, as it says itself (`dated`), else the day it was changed last. */
  day: z.iso.date(),
  dated: z.boolean(),
  pages: z.number().int().min(1).nullable(),
  seconds: z.number().min(0).nullable(),
  /** How far it is believed: a draft and a conversation less than what counts. */
  counts: z.enum(['approved', 'working', 'conversation', 'draft']),
  state: z.enum(RECOVERY_READ_STATES),
  /** With `not_read`. */
  why: z.enum(RECOVERY_NOT_READ).nullable(),
  /** With `partly`: its chapters, and those that were read. */
  chapters: z.strictObject({ all: Count, read: Count }).nullable(),
})
export type RecoverySourceFile = z.infer<typeof RecoverySourceFile>

export const RecoverySourceTickets = z.strictObject({ id: Id, kind: z.enum(TRACKER_CONNECTION_KINDS), key: z.string(), name: z.string(), tickets: Count, /** Those that an answer opened. */ read: Count })
export type RecoverySourceTickets = z.infer<typeof RecoverySourceTickets>

/** What a file or a ticket promises, and no code does. */
export const RecoveryPromise = z.strictObject({
  id: Id,
  /** In one sentence, as the agent wrote it. */
  says: z.string(),
  /** Its words there. */
  quote: z.string(),
  /** The page of the file at `version` opens at these words by the promise's own `id`, as a passage (`knowledge.text`). */
  file: z.strictObject({ id: Id, name: z.string(), version: z.number().int().min(1).nullable(), headings: z.array(z.string()) }).nullable(),
  ticket: z.strictObject({ key: z.string(), comment: z.number().int().min(1).nullable(), url: z.url().nullable() }).nullable(),
  /** The area that looked for it; null: the answer that read what no area read. */
  area: z.string().nullable(),
})
export type RecoveryPromise = z.infer<typeof RecoveryPromise>

/** What a run reads beside the code, as the person who asks may see it: what they may not open is only counted. */
export const RecoverySources = z.strictObject({
  /** WLK-1, of a product without code: what people wrote for it in the project itself, which its tree was made of: its pages, its description, their answers in Get started. */
  written: z.array(z.strictObject({ kind: z.enum(['page', 'description', 'answers']), name: z.string().min(1).max(300) })),
  /** Those that were read first, and in the order in which they are believed. */
  files: z.array(RecoverySourceFile).max(RECOVERY_LIMITS.sourceFiles),
  moreFiles: Count,
  /** Files that the person who asks may not open, and how many of them the run read. */
  closed: z.strictObject({ files: Count, read: Count }),
  tickets: z.array(RecoverySourceTickets),
  onPaper: z.array(RecoveryPromise).max(RECOVERY_LIMITS.onPaper),
  moreOnPaper: Count,
  /** Promises of files that the person may not open. */
  closedOnPaper: Count,
})
export type RecoverySources = z.infer<typeof RecoverySources>

const Budget = z.number().min(RECOVERY_LIMITS.budgetMinUsd).max(RECOVERY_LIMITS.budgetMaxUsd).multipleOf(0.01)

/** WHL-6: documents of Knowledge that the run does not read: files, each with its newer versions, and sources with every file that comes from them. */
export const RecoveryLeaveOut = z.strictObject({ files: z.array(Id).max(RECOVERY_LIMITS.leftOutFiles), sources: z.array(Id).max(RECOVERY_LIMITS.leftOutSources) })
export type RecoveryLeaveOut = z.infer<typeof RecoveryLeaveOut>

const CREATE_PLAN = ['filesPerArea', 'withCovered', 'withTests', 'withUnused', 'repositoryIds', 'leaveOut'] as const
export const CreateRecoveryRunBody = z.strictObject({
  /** `check`: reads the rules that no agent read as they are, with their code of now, and plans no areas. `write` when absent. */
  kind: z.enum(RECOVERY_RUN_KINDS).optional(),
  filesPerArea: z.number().int().min(RECOVERY_LIMITS.filesPerAreaMin).max(RECOVERY_LIMITS.filesPerAreaMax).optional(),
  withCovered: z.boolean().optional(),
  withTests: z.boolean().optional(),
  withUnused: z.boolean().optional(),
  /** Only these connected repositories; all of them when absent. */
  repositoryIds: z.array(Id).min(1).max(200).optional(),
  leaveOut: RecoveryLeaveOut.optional(),
  /** Only an admin of the project may give it (403 `forbidden`). */
  budgetUsd: Budget.optional(),
  /** TIM-3: how hard the work is; Recommended when absent. Both mean nothing while the words are switched off. */
  model: ModelWordChoice.optional(),
  mayBeWeaker: z.boolean().optional(),
}).refine((b) => b.kind !== 'check' || CREATE_PLAN.every((key) => b[key] === undefined), { message: `a run that checks rules has no areas: it takes none of ${CREATE_PLAN.join(', ')}` })
export type CreateRecoveryRunBody = z.infer<typeof CreateRecoveryRunBody>

export const SetRecoveryBudgetBody = z.strictObject({ budgetUsd: Budget })
export type SetRecoveryBudgetBody = z.infer<typeof SetRecoveryBudgetBody>

/** TIM-3: how a run works that does not work now. What it did stays as it is. `was`: what the person saw; 409 `recovery_model_changed` when it is another by now. */
export const SetRecoveryModelBody = z
  .strictObject({
    word: ModelWordChoice.optional(),
    mayBeWeaker: z.boolean().optional(),
    was: z.strictObject({ word: ModelWordChoice.nullable(), mayBeWeaker: z.boolean() }),
  })
  .refine((b) => b.word !== undefined || b.mayBeWeaker !== undefined, { message: 'names nothing to change' })
export type SetRecoveryModelBody = z.infer<typeof SetRecoveryModelBody>

export const UpdateRecoveryAreaBody = z
  .strictObject({
    version: Version,
    name: oneLine(RECOVERY_LIMITS.nameChars).optional(),
    /** Left out, or taken back into the run; also one that failed is tried again so. */
    leftOut: z.boolean().optional(),
    reason: oneLine(RECOVERY_LIMITS.reasonChars).optional(),
    /** The area it comes after; null: it is the first of those that have not started. */
    after: Id.nullable().optional(),
    /** WHL-3: what a branch of a tree may cost in all, also while its agent works; null: as much as the run leaves it. */
    maxCostUsd: z.number().min(RECOVERY_LIMITS.branchMinUsd).max(RECOVERY_LIMITS.budgetMaxUsd).nullable().optional(),
    /** WHL-3: stops the agent of a branch that is being written. The other branches go on. */
    stopped: z.literal(true).optional(),
  })
  .refine((b) => b.name !== undefined || b.leftOut !== undefined || b.after !== undefined || b.maxCostUsd !== undefined || b.stopped !== undefined, { message: 'names nothing to change' })
  .refine((b) => b.stopped === undefined || (b.name === undefined && b.leftOut === undefined && b.after === undefined && b.maxCostUsd === undefined), { path: ['stopped'], message: 'goes with nothing else' })
  .refine((b) => b.reason === undefined || b.leftOut === true, { path: ['reason'], message: 'is only for an area that is left out' })
export type UpdateRecoveryAreaBody = z.infer<typeof UpdateRecoveryAreaBody>

export const SplitRecoveryAreaBody = z.strictObject({
  version: Version,
  /** The places that become an area of their own; at least one stays. */
  paths: z
    .array(z.string().min(1).max(4_100))
    .min(1)
    .max(RECOVERY_LIMITS.filesPerAreaMax)
    .refine((p) => new Set(p).size === p.length, { message: 'names one twice' }),
})
export type SplitRecoveryAreaBody = z.infer<typeof SplitRecoveryAreaBody>

export const MergeRecoveryAreasBody = z.strictObject({ version: Version, /** The area that becomes part of this one. */ areaId: Id, areaVersion: Version })
export type MergeRecoveryAreasBody = z.infer<typeof MergeRecoveryAreasBody>

export const RecoveryAreasQuery = z.strictObject({
  state: z.enum(RECOVERY_AREA_STATES).optional(),
  repositoryId: Id.optional(),
  /** The areas after this position: `next` of the answer before. */
  after: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(RECOVERY_LIMITS.areasPage).optional(),
})

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const RunParams = ProjectParams.extend({ runId: Id })
const AreaParams = RunParams.extend({ areaId: Id })
const RUNS = '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs'
const RUN = `${RUNS}/:runId` as const
const AREA = `${RUN}/areas/:areaId` as const
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_RECOVERY_ROUTES = {
  'specs.recovery.list': defineRoute({ id: 'specs.recovery.list', method: 'GET', path: RUNS, params: ProjectParams, response: RecoveryRunList, ...session }),
  'specs.recovery.create': defineRoute({ id: 'specs.recovery.create', method: 'POST', path: RUNS, params: ProjectParams, body: CreateRecoveryRunBody, response: RecoveryRun, status: 201, idempotency: 'supported', ...session }),
  'specs.recovery.get': defineRoute({ id: 'specs.recovery.get', method: 'GET', path: RUN, params: RunParams, response: RecoveryRun, ...session }),
  'specs.recovery.areas': defineRoute({ id: 'specs.recovery.areas', method: 'GET', path: `${RUN}/areas`, params: RunParams, query: RecoveryAreasQuery, response: RecoveryAreaPage, ...session }),
  'specs.recovery.sources': defineRoute({ id: 'specs.recovery.sources', method: 'GET', path: `${RUN}/sources`, params: RunParams, response: RecoverySources, ...session }),
  'specs.recovery.documents': defineRoute({ id: 'specs.recovery.documents', method: 'GET', path: `${AREA}/documents`, params: AreaParams, response: RecoveryDocuments, ...session }),
  'specs.recovery.setBudget': defineRoute({ id: 'specs.recovery.setBudget', method: 'PUT', path: `${RUN}/budget`, params: RunParams, body: SetRecoveryBudgetBody, response: RecoveryRun, ...session }),
  'specs.recovery.setModel': defineRoute({ id: 'specs.recovery.setModel', method: 'PUT', path: `${RUN}/model`, params: RunParams, body: SetRecoveryModelBody, response: RecoveryRun, ...session }),
  'specs.recovery.start': defineRoute({ id: 'specs.recovery.start', method: 'POST', path: `${RUN}/start`, params: RunParams, response: RecoveryRun, ...session }),
  'specs.recovery.pause': defineRoute({ id: 'specs.recovery.pause', method: 'POST', path: `${RUN}/pause`, params: RunParams, response: RecoveryRun, ...session }),
  'specs.recovery.continue': defineRoute({ id: 'specs.recovery.continue', method: 'POST', path: `${RUN}/continue`, params: RunParams, response: RecoveryRun, ...session }),
  'specs.recovery.stop': defineRoute({ id: 'specs.recovery.stop', method: 'POST', path: `${RUN}/stop`, params: RunParams, response: RecoveryRun, ...session }),
  'specs.recovery.updateArea': defineRoute({ id: 'specs.recovery.updateArea', method: 'PATCH', path: AREA, params: AreaParams, body: UpdateRecoveryAreaBody, response: RecoveryArea, ...session }),
  'specs.recovery.splitArea': defineRoute({ id: 'specs.recovery.splitArea', method: 'POST', path: `${AREA}/split`, params: AreaParams, body: SplitRecoveryAreaBody, response: RecoveryArea, ...session }),
  'specs.recovery.mergeAreas': defineRoute({ id: 'specs.recovery.mergeAreas', method: 'POST', path: `${AREA}/merge`, params: AreaParams, body: MergeRecoveryAreasBody, response: RecoveryArea, ...session }),
} as const
