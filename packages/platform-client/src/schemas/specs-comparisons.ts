/**
 * RPO-16: the same capability in two or three systems, and where they differ (docs/specs/compare-systems.md; service:
 * `apps/platform-api/src/specs/comparisons`). A system is a project of the organisation. Below
 * `/orgs/:orgId/feature-comparisons`:
 *
 * GET    /candidates?projects=a,b[,c]          specs.comparisons.candidates      features that may be the same, and those refused
 * POST   /look                                 specs.comparisons.look            looks for them again
 * PUT    /pairs                                specs.comparisons.answer          the same, not the same, or not decided any more
 * GET    /                                     specs.comparisons.list            the comparisons the person may read
 * GET    /:comparisonId                        specs.comparisons.get
 * DELETE /:comparisonId                        specs.comparisons.delete          (204)
 * DELETE /:comparisonId/features/:documentId   specs.comparisons.removeFeature
 * POST   /:comparisonId/compare                specs.comparisons.compare         an agent compares their rules
 * GET    /:comparisonId/export.md              specs.comparisons.export          text/markdown
 *
 * Every route is a member's (`org.read`), and only projects count that the person may read: a comparison with a feature of
 * another one, and a request that names one, answers 404. A change takes a role that edits documents on at least one of
 * the projects. A cell of the table is `found`, with the rules and their evidence, `not_found` or `not_compared`: nothing
 * says that a system does not do something.
 *
 * 409 `conflict` with `details.reason`: `together` (the two features are in one comparison: take one out first), `needs_two`
 * (without this feature one system would be left), `nothing_to_compare` (fewer than two of the systems have a rule). 409
 * `job_running` while the agent compares. 422 `limit_reached`: more rules than one comparison takes, or 500 comparisons.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AGENT_JOB_STATUSES } from './specs-agent-jobs.ts'
import { FEATURE_RULE_LIMITS } from './specs-feature-rules.ts'

export const COMPARISON_LIMITS = {
  /** Systems of one look and of one comparison. */
  systems: 3,
  /** Features of one comparison: a system may have two for what is one elsewhere. */
  features: 9,
  /** Pairs that a look keeps, the most alike first. */
  pairs: 200,
  /** Refused pairs that are listed. */
  refusals: 200,
  /** Rules that one comparison takes, and their characters. */
  rules: 300,
  ruleChars: 120_000,
  /** Places in the code that a cell names for each rule. */
  evidence: 5,
  aboutChars: 200,
  noteChars: 500,
  perOrg: 500,
} as const
const L = COMPARISON_LIMITS

/** What speaks for a pair: the same name, texts that mean the same, the same names in the code, the same words. */
export const COMPARISON_REASONS = ['name', 'meaning', 'code', 'words'] as const
export type ComparisonReason = (typeof COMPARISON_REASONS)[number]
export const COMPARISON_ANSWERS = ['same', 'different', 'open'] as const
export type ComparisonAnswer = (typeof COMPARISON_ANSWERS)[number]
export const COMPARISON_CELL_STATES = ['found', 'not_found', 'not_compared'] as const
export type ComparisonCellState = (typeof COMPARISON_CELL_STATES)[number]
export const COMPARISON_REFUSALS = ['together', 'needs_two', 'nothing_to_compare'] as const
export type ComparisonRefusal = (typeof COMPARISON_REFUSALS)[number]
/** What the audit entry `specs.feature_comparison.changed` says happened. */
export const COMPARISON_CHANGES = ['created', 'feature_added', 'feature_removed', 'compare_started', 'compared', 'exported', 'deleted'] as const
export type ComparisonChange = (typeof COMPARISON_CHANGES)[number]

const Count = z.number().int().min(0)
const PersonName = z.string().max(200).nullable()
const Title = z.string().max(300)

export const ComparedProject = z.strictObject({ id: Id, key: z.string().max(20), name: z.string().max(200) })
export type ComparedProject = z.infer<typeof ComparedProject>

export const ComparedFeature = z.strictObject({
  id: Id,
  /** The document's name in its project's address; null for one without. */
  name: z.string().max(200).nullable(),
  title: Title,
  projectId: Id,
})
export type ComparedFeature = z.infer<typeof ComparedFeature>

const Pair = z.tuple([ComparedFeature, ComparedFeature])

export const ComparisonCandidate = z.strictObject({
  features: Pair,
  /** 0 to 1. */
  score: z.number().min(0).max(1),
  why: z.array(z.enum(COMPARISON_REASONS)).max(COMPARISON_REASONS.length),
  /** Tables and routes that both have in their code. */
  shared: z.array(z.string().max(300)).max(10),
})
export type ComparisonCandidate = z.infer<typeof ComparisonCandidate>

export const RefusedPair = z.strictObject({ features: Pair, byName: PersonName, at: Timestamp })
export type RefusedPair = z.infer<typeof RefusedPair>

export const ComparisonLook = z.strictObject({
  state: z.enum(['looking', 'done', 'failed']),
  error: z.string().max(80).nullable(),
  /** Features of these projects, and those the language model has read. */
  features: Count,
  read: Count,
  /** Whether the look goes by what the texts mean, or by words and names alone. */
  isByMeaning: z.boolean(),
  byName: PersonName,
  at: Timestamp,
})
export type ComparisonLook = z.infer<typeof ComparisonLook>

export const ComparisonCandidates = z.strictObject({
  enabled: z.boolean(),
  /** Whether this person may look and answer. */
  mayChange: z.boolean(),
  projects: z.array(ComparedProject).max(L.systems),
  /** Null: nobody looked in these projects together. */
  look: ComparisonLook.nullable(),
  /** Neither refused nor together in a comparison that this person sees. */
  pairs: z.array(ComparisonCandidate).max(L.pairs),
  refused: z.array(RefusedPair).max(L.refusals),
})
export type ComparisonCandidates = z.infer<typeof ComparisonCandidates>

const Job = z.strictObject({ id: Id, projectId: Id, status: z.enum(AGENT_JOB_STATUSES), errorCode: z.string().max(40).nullable(), byName: PersonName, at: Timestamp, /** The person who asked, or somebody who manages the project it runs in. */ mayStop: z.boolean() })

export const ComparedSystem = z.strictObject({ project: ComparedProject, features: z.array(ComparedFeature.extend({ rules: Count, /** False: it came after the last comparison. */ isCompared: z.boolean() })).max(L.features) })
export type ComparedSystem = z.infer<typeof ComparedSystem>

export const ComparedEvidence = z.strictObject({
  repository: z.string().max(300),
  path: z.string().max(4_096),
  lineFrom: z.number().int().min(1),
  lineTo: z.number().int().min(1),
  /** The lines on the repository's host, where it has an address for them. */
  url: z.string().max(8_192).nullable(),
  /** The lines are others now, or gone. */
  isOld: z.boolean(),
})
export type ComparedEvidence = z.infer<typeof ComparedEvidence>

export const ComparedRuleOfCell = z.strictObject({
  id: Id,
  documentId: Id,
  ref: z.string().max(80).nullable(),
  /** The words of now. */
  text: z.string().max(FEATURE_RULE_LIMITS.ruleChars),
  /** Since they were compared: `reworded`, or `gone` from the document. */
  since: z.enum(['reworded', 'gone']).nullable(),
  evidence: z.array(ComparedEvidence).max(L.evidence),
  moreEvidence: Count,
})
export type ComparedRuleOfCell = z.infer<typeof ComparedRuleOfCell>

export const ComparisonRow = z.strictObject({
  id: Id,
  about: z.string().max(L.aboutChars),
  /** Null: one system alone says something, or a feature was taken out since. */
  result: z.enum(['same', 'different']).nullable(),
  note: z.string().max(L.noteChars).nullable(),
  /** One for each system, in their order. */
  cells: z.array(z.strictObject({ projectId: Id, state: z.enum(COMPARISON_CELL_STATES), rules: z.array(ComparedRuleOfCell) })).max(L.systems),
})
export type ComparisonRow = z.infer<typeof ComparisonRow>

export const FeatureComparison = z.strictObject({
  id: Id,
  enabled: z.boolean(),
  mayChange: z.boolean(),
  /** Whether the agent can be asked: somebody who edits documents, two systems, and none at work. */
  mayCompare: z.boolean(),
  systems: z.array(ComparedSystem).max(L.systems),
  job: Job.nullable(),
  comparedAt: Timestamp.nullable(),
  comparedByName: PersonName,
  rows: z.array(ComparisonRow),
  /** Rules that are in no row: they came later, or the agent left them out. */
  left: z.array(z.strictObject({ projectId: Id, id: Id, documentId: Id, ref: z.string().max(80).nullable(), text: z.string().max(FEATURE_RULE_LIMITS.ruleChars) })).max(L.rules),
  moreLeft: Count,
  createdByName: PersonName,
  createdAt: Timestamp,
})
export type FeatureComparison = z.infer<typeof FeatureComparison>

export const ListedComparison = z.strictObject({
  id: Id,
  systems: z.array(z.strictObject({ project: ComparedProject, features: z.array(ComparedFeature).max(L.features) })).max(L.systems),
  isRunning: z.boolean(),
  comparedAt: Timestamp.nullable(),
  /** Rows of its table, those where the systems differ, and those with a rule of one system alone. */
  rows: Count,
  different: Count,
  onlyInOne: Count,
  createdAt: Timestamp,
})
export type ListedComparison = z.infer<typeof ListedComparison>
export const ComparisonList = z.strictObject({ enabled: z.boolean(), items: z.array(ListedComparison).max(L.perOrg) })
export type ComparisonList = z.infer<typeof ComparisonList>

const LowerId = Id.transform((v) => v.toLowerCase())
const ProjectIds = z
  .array(LowerId)
  .min(2)
  .max(L.systems)
  .refine((v) => new Set(v).size === v.length, { message: 'must name each project once' })

export const ComparisonProjectsQuery = z.strictObject({
  /** Two or three projects, separated by commas. */
  projects: z
    .string()
    .max(200)
    .transform((v) => v.split(','))
    .pipe(ProjectIds),
})
export type ComparisonProjectsQuery = z.infer<typeof ComparisonProjectsQuery>
export const LookForSameBody = z.strictObject({ projects: ProjectIds })
export type LookForSameBody = z.infer<typeof LookForSameBody>
export const AnswerPairBody = z.strictObject({
  /** Feature documents of two projects. */
  features: z.tuple([LowerId, LowerId]).refine(([a, b]) => a !== b, { message: 'must be two features' }),
  answer: z.enum(COMPARISON_ANSWERS),
})
export type AnswerPairBody = z.infer<typeof AnswerPairBody>
export const AnsweredPair = z.strictObject({ /** The comparison the two are in now; null for any other answer than `same`. */ comparisonId: Id.nullable() })
export type AnsweredPair = z.infer<typeof AnsweredPair>

const OrgParams = z.strictObject({ orgId: Id })
const Params = z.strictObject({ orgId: Id, comparisonId: Id })
const base = '/api/v1/orgs/:orgId/feature-comparisons'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_COMPARISON_ROUTES = {
  'specs.comparisons.candidates': defineRoute({ id: 'specs.comparisons.candidates', method: 'GET', path: `${base}/candidates`, params: OrgParams, query: ComparisonProjectsQuery, response: ComparisonCandidates, ...session }),
  'specs.comparisons.look': defineRoute({ id: 'specs.comparisons.look', method: 'POST', path: `${base}/look`, params: OrgParams, body: LookForSameBody, response: ComparisonCandidates, idempotency: 'supported', ...session }),
  'specs.comparisons.answer': defineRoute({ id: 'specs.comparisons.answer', method: 'PUT', path: `${base}/pairs`, params: OrgParams, body: AnswerPairBody, response: AnsweredPair, ...session }),
  'specs.comparisons.list': defineRoute({ id: 'specs.comparisons.list', method: 'GET', path: base, params: OrgParams, response: ComparisonList, ...session }),
  'specs.comparisons.get': defineRoute({ id: 'specs.comparisons.get', method: 'GET', path: `${base}/:comparisonId`, params: Params, response: FeatureComparison, ...session }),
  'specs.comparisons.delete': defineRoute({ id: 'specs.comparisons.delete', method: 'DELETE', path: `${base}/:comparisonId`, params: Params, response: z.undefined(), status: 204, ...session }),
  'specs.comparisons.removeFeature': defineRoute({
    id: 'specs.comparisons.removeFeature',
    method: 'DELETE',
    path: `${base}/:comparisonId/features/:documentId`,
    params: Params.extend({ documentId: Id }),
    response: FeatureComparison,
    ...session,
  }),
  'specs.comparisons.compare': defineRoute({ id: 'specs.comparisons.compare', method: 'POST', path: `${base}/:comparisonId/compare`, params: Params, response: FeatureComparison, idempotency: 'supported', ...session }),
  'specs.comparisons.export': defineRoute({ id: 'specs.comparisons.export', method: 'GET', path: `${base}/:comparisonId/export.md`, params: Params, response: { kind: 'stream', contentTypes: ['text/markdown'] }, ...session }),
} as const
