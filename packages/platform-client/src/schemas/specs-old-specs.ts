/**
 * RUL-9: all old specs of a folder or a connected source, compared with today's documents over several runs
 * (docs/specs/old-specs.md; service: `apps/platform-api/src/specs/old-specs`). Below
 * `/orgs/:orgId/spec-projects/:projectId/old-specs`:
 *
 * GET    /                      specs.oldSpecs.list      specs.document.read: the plans, and where old specs can be
 * POST   /                      specs.oldSpecs.create    specs.document.edit (201): sorts the files, and costs nothing
 * GET    /:planId               specs.oldSpecs.get       specs.document.read: the plan with its files
 * GET    /:planId/findings      specs.oldSpecs.findings  specs.document.read: what the files say otherwise, or what only they say
 * POST   /:planId/start, /stop  specs.oldSpecs.start …   specs.document.edit
 * DELETE /:planId               specs.oldSpecs.delete    specs.document.edit (204): the open points stay
 *
 * Where the code and the old files differ, by kind, and what is decided about it (OLD-4): `specs-old-differences.ts`.
 *
 * A person sees the files they may read, and nothing of the others: `files` and what is counted are those. 409 `conflict` has
 * `details.reason`: `plan_exists` (`details.planId`), `plan_state`, `too_many_plans`, `no_files`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { DecideOldSpecDifferencesBody, ListOldSpecDifferencesQuery, OldSpecDecided, OldSpecDifferences, OldSpecFileDecisions, OldSpecsOfRule } from './specs-old-differences.ts'
import { OPEN_POINT_STATES } from './specs-open-point-kinds.ts'

export const OLD_SPEC_LIMITS = {
  /** Old files the agent compares in one run. */
  filesPerRun: 10,
  /** Characters of old text one run reads; a longer file goes on in the next one. */
  charsPerRun: 120_000,
  /** OLD-4: rules of the code that one run looks for in the old files, of one plan, and characters of old text that stand in front of it. */
  rulesPerRun: 30,
  rules: 5_000,
  charsForRules: 90_000,
  /** Files of one plan; the ones after that, by name, are left out. */
  files: 1_000,
  /** Plans of one project. */
  plans: 50,
  /** What the runs of one plan may cost, in US dollars. */
  budgetMinUsd: 1,
  budgetMaxUsd: 10_000,
  /** Tries of a file before it counts as failed. */
  tries: 3,
  /** Runs that fail one after another before the plan pauses. */
  failuresInARow: 3,
  /** What one run takes of what a file says otherwise, and of what only it says: each. */
  findingsPerFile: 60,
  quoteChars: 1_000,
  /** Findings of one page. */
  page: 100,
} as const
const L = OLD_SPEC_LIMITS

export const OLD_SPEC_PLAN_STATES = ['draft', 'running', 'paused', 'stopped', 'done'] as const
export type OldSpecPlanState = (typeof OLD_SPEC_PLAN_STATES)[number]
export const OLD_SPEC_PAUSES = [
  'budget',
  /** The organisation's agent jobs reached the limit of the day: it goes on by itself. */
  'daily_limit',
  /** As many proposed open points waited as may. No plan pauses for it any more (OLD-4): one that did goes on by itself. */
  'points',
  'failures',
  /** `error` says why: no AI connection, a switch that is off, or the person who started it may not any more. */
  'agent_unavailable',
] as const
export type OldSpecPause = (typeof OLD_SPEC_PAUSES)[number]
export const OLD_SPEC_VERDICTS = [
  /** Today's documents say otherwise somewhere. */
  'differs',
  'agrees',
  /** Today's documents say nothing about anything it says. */
  'nothing_covered',
  /** A near-copy of another file of the plan: only what the other one does not have was compared. */
  'copy',
  /** Empty, not readable, or kept from the agent by its label: `leftOut` says which. */
  'left_out',
  'failed',
  'waiting',
] as const
export type OldSpecVerdict = (typeof OLD_SPEC_VERDICTS)[number]
export const OLD_SPEC_LEFT_OUT = ['empty', 'unreadable', 'not_ready', 'label'] as const
export type OldSpecLeftOut = (typeof OLD_SPEC_LEFT_OUT)[number]
export const OLD_SPEC_REFUSALS = ['plan_exists', 'plan_state', 'too_many_plans', 'no_files'] as const
export type OldSpecRefusal = (typeof OLD_SPEC_REFUSALS)[number]
/** What the audit entry `specs.old_specs.changed` says happened. */
export const OLD_SPEC_CHANGES = ['created', 'started', 'stopped', 'paused', 'continued', 'compared', 'done', 'deleted', 'decided', 'taken_back'] as const
export type OldSpecChange = (typeof OLD_SPEC_CHANGES)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const FileName = z.strictObject({ id: Id, name: z.string().max(1_000) })

/** Where old specs can be: a folder with the folders in it, or a connected source. */
export const OldSpecPlace = z.strictObject({
  kind: z.enum(['folder', 'source']),
  id: Id,
  /** The folder with the ones above it, the uppermost first; of a source its name. */
  path: z.array(z.string().max(400)).min(1).max(20),
  /** The organisation's own, not the project's. */
  organisation: z.boolean(),
  files: Count,
})
export type OldSpecPlace = z.infer<typeof OldSpecPlace>

const planHead = {
  id: Id,
  /** What the folder or the source was called when the plan was made. */
  name: z.string().max(400),
  kind: z.enum(['folder', 'source']).nullable(),
  state: z.enum(OLD_SPEC_PLAN_STATES),
  pause: z.enum(OLD_SPEC_PAUSES).nullable(),
  error: z.string().max(80).nullable(),
  createdAt: Timestamp,
  /** The files by verdict: together they are all files of the plan that the person may read. */
  counts: z.strictObject(Object.fromEntries(OLD_SPEC_VERDICTS.map((v) => [v, Count])) as Record<OldSpecVerdict, typeof Count>),
} as const

export const OldSpecPlanHead = z.strictObject(planHead)
export type OldSpecPlanHead = z.infer<typeof OldSpecPlanHead>

export const OldSpecFile = z.strictObject({
  id: Id,
  file: FileName,
  verdict: z.enum(OLD_SPEC_VERDICTS),
  leftOut: z.enum(OLD_SPEC_LEFT_OUT).nullable(),
  /** The agent compares it now. */
  comparing: z.boolean(),
  /** Null: the person may not read that one, or it is gone. */
  copyOf: FileName.nullable(),
  differs: Count,
  onlyOld: Count,
  /** Statements the agent named without words that are in the file: nobody can check them. */
  unproven: Count,
  /** How far a long file was compared, 0 to 100; null: whole, or not begun. */
  part: z.number().int().min(0).max(100).nullable(),
  error: z.string().max(80).nullable(),
  comparedAt: Timestamp.nullable(),
  /** REG-3: marked as replaced. */
  replaced: z.boolean(),
  /** The person may say what state the file is in (`specs.knowledge.state.set`). */
  mayMark: z.boolean(),
})
export type OldSpecFile = z.infer<typeof OldSpecFile>

export const OldSpecPlan = z.strictObject({
  ...planHead,
  budgetUsd: Usd.nullable(),
  spentUsd: Usd,
  runs: Count,
  /** Runs that are left, and what they will cost: null when nothing is left. `measured`: as the runs before did; a first guess until three of them ended. */
  estimate: z.strictObject({ runs: Count, files: Count, rules: Count, lowUsd: Usd, highUsd: Usd, measured: z.boolean().default(false) }).nullable(),
  createdBy: Person.nullable(),
  startedBy: Person.nullable(),
  startedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  files: z.array(OldSpecFile).max(L.files),
  /** Files that were added since they were sorted last, or have other words by now: what Continue takes in. */
  newFiles: Count,
  /** Files past the limit of a plan. */
  tooMany: Count,
  /** Statements that no document has: in how many the agent found code that does it, code that does otherwise, no code, and could not look. */
  onlyOld: z.strictObject({ found: Count, otherwise: Count, notFound: Count, notLooked: Count }),
  /** Differences whose open point could not be made. */
  withoutPoint: Count,
  /**
   * OLD-4: the rules of the code, without technical code, that are looked for in the old files once all of them are compared:
   * how many there are, of how many it is known what the files say, and how many failed. Null: this direction is switched off.
   */
  rules: z.strictObject({ all: Count, looked: Count, failed: Count }).nullable(),
  allowed: z.array(z.enum(['start', 'stop', 'delete'])).max(3),
})
export type OldSpecPlan = z.infer<typeof OldSpecPlan>

export const OldSpecPlans = z.strictObject({
  plans: z.array(OldSpecPlanHead).max(L.plans),
  places: z.array(OldSpecPlace).max(2_000),
  enabled: z.boolean(),
  mayRun: z.boolean(),
})
export type OldSpecPlans = z.infer<typeof OldSpecPlans>

/** The files that say the same, near-copies of each other, with where each says it. */
const FindingFile = z.strictObject({ ...FileName.shape, headingPath: z.array(z.string().max(1_000)).max(50) })

export const OldSpecFinding = z.strictObject({
  id: Id,
  kind: z.enum(['differs', 'only_old']),
  /** The question both answer; null of what only the old file says. */
  title: z.string().max(300).nullable(),
  /** What the old file says, in its words. */
  quote: z.string().max(L.quoteChars),
  files: z.array(FindingFile).min(1).max(L.files),
  /** What today's document says. `document` null: it was deleted. */
  today: z
    .strictObject({
      document: z.strictObject({ id: Id, kind: z.string().max(40), name: z.string().max(200).nullable(), title: z.string().max(4_000), specSlug: z.string().max(200).nullable(), specTitle: z.string().max(4_000).nullable() }).nullable(),
      quote: z.string().max(L.quoteChars).nullable(),
      heading: z.string().max(300).nullable(),
    })
    .nullable(),
  /** The open point; `waiting`: it is being made; `refused`: none could be made. */
  point: z
    .strictObject({ state: z.enum(['waiting', 'made', 'refused']), number: Count.nullable(), status: z.enum(OPEN_POINT_STATES).nullable(), error: z.string().max(80).nullable() })
    .nullable(),
  code: z
    .strictObject({
      state: z.enum(['found', 'otherwise', 'not_found', 'not_looked']),
      places: z.array(z.strictObject({ repository: z.string().max(512), path: z.string().max(1_024), from: z.number().int().min(1), to: z.number().int().min(1), commit: z.string().max(64), url: z.string().max(2_048).nullable() })).max(5),
    })
    .nullable(),
})
export type OldSpecFinding = z.infer<typeof OldSpecFinding>

export const OldSpecFindings = z.strictObject({ findings: z.array(OldSpecFinding).max(L.page), nextCursor: z.string().max(200).nullable() })
export type OldSpecFindings = z.infer<typeof OldSpecFindings>

export const CreateOldSpecPlanBody = z.strictObject({ place: z.strictObject({ kind: z.enum(['folder', 'source']), id: Id }) })
export type CreateOldSpecPlanBody = z.input<typeof CreateOldSpecPlanBody>
/** What all runs of the plan may cost, with those before. */
export const StartOldSpecPlanBody = z.strictObject({ budgetUsd: z.number().min(L.budgetMinUsd).max(L.budgetMaxUsd) })
export type StartOldSpecPlanBody = z.input<typeof StartOldSpecPlanBody>
export const ListOldSpecFindingsQuery = z.strictObject({
  kind: z.enum(['differs', 'only_old']).optional(),
  /** Of one file of the plan (`OldSpecFile.id`). */
  file: Id.optional(),
  code: z.enum(['found', 'otherwise', 'not_found', 'not_looked']).optional(),
  cursor: z.string().min(1).max(200).optional(),
})
export type ListOldSpecFindingsQuery = z.input<typeof ListOldSpecFindingsQuery>

const PLANS = '/api/v1/orgs/:orgId/spec-projects/:projectId/old-specs'
const PLAN = `${PLANS}/:planId`
const OF = '/api/v1/orgs/:orgId/spec-projects/:projectId/old-specs-of'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PlanParams = z.strictObject({ orgId: Id, projectId: Id, planId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_OLD_SPECS_ROUTES = {
  'specs.oldSpecs.list': defineRoute({ id: 'specs.oldSpecs.list', method: 'GET', path: PLANS, params: ProjectParams, response: OldSpecPlans, ...session }),
  'specs.oldSpecs.create': defineRoute({ id: 'specs.oldSpecs.create', method: 'POST', path: PLANS, params: ProjectParams, body: CreateOldSpecPlanBody, response: OldSpecPlan, status: 201, idempotency: 'supported', ...session }),
  'specs.oldSpecs.get': defineRoute({ id: 'specs.oldSpecs.get', method: 'GET', path: PLAN, params: PlanParams, response: OldSpecPlan, ...session }),
  'specs.oldSpecs.findings': defineRoute({ id: 'specs.oldSpecs.findings', method: 'GET', path: `${PLAN}/findings`, params: PlanParams, query: ListOldSpecFindingsQuery, response: OldSpecFindings, ...session }),
  'specs.oldSpecs.start': defineRoute({ id: 'specs.oldSpecs.start', method: 'POST', path: `${PLAN}/start`, params: PlanParams, body: StartOldSpecPlanBody, response: OldSpecPlan, ...session }),
  'specs.oldSpecs.stop': defineRoute({ id: 'specs.oldSpecs.stop', method: 'POST', path: `${PLAN}/stop`, params: PlanParams, response: OldSpecPlan, ...session }),
  'specs.oldSpecs.delete': defineRoute({ id: 'specs.oldSpecs.delete', method: 'DELETE', path: PLAN, params: PlanParams, response: z.undefined(), status: 204, ...session }),
  'specs.oldSpecs.differences': defineRoute({ id: 'specs.oldSpecs.differences', method: 'GET', path: `${PLAN}/differences`, params: PlanParams, query: ListOldSpecDifferencesQuery, response: OldSpecDifferences, ...session }),
  'specs.oldSpecs.decide': defineRoute({ id: 'specs.oldSpecs.decide', method: 'POST', path: `${PLAN}/decisions`, params: PlanParams, body: DecideOldSpecDifferencesBody, response: OldSpecDecided, ...session }),
  'specs.oldSpecs.ofRule': defineRoute({ id: 'specs.oldSpecs.ofRule', method: 'GET', path: `${OF}/rules/:ruleId`, params: z.strictObject({ orgId: Id, projectId: Id, ruleId: Id }), response: OldSpecsOfRule, ...session }),
  'specs.oldSpecs.ofFile': defineRoute({ id: 'specs.oldSpecs.ofFile', method: 'GET', path: `${OF}/files/:fileId`, params: z.strictObject({ orgId: Id, projectId: Id, fileId: Id }), response: OldSpecFileDecisions, ...session }),
} as const
