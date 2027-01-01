/**
 * An agent gets better from what went wrong in its real work (QUA-5, docs/agents/improve.md): a connected Runtime puts together what went wrong in the
 * same way, then it writes a change for one of these groups and tries it, and a person takes the change over as a new version, or says no and why.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/improve, all of it behind the switch `studio.gaps.qua`:
 *
 * GET    /                          studio.improve.page     studio.project.view   what goes wrong most, what was tried and what people said to it
 * POST   /looks                     studio.improve.look     studio.package.edit   look at what goes wrong now
 * POST   /changes                   studio.improve.start    studio.package.edit   a change for one group, or one that a person has written, is tried
 * GET    /changes/:changeId         studio.improve.get      studio.project.view   one of them, with everything that was tried
 * POST   /orders/:orderId/stop      studio.improve.stop     studio.package.edit   stops a look or a change
 * POST   /changes/:changeId/take    studio.improve.take     studio.package.edit   people only: it becomes the next version of the project
 * POST   /changes/:changeId/refuse  studio.improve.refuse   studio.package.edit   people only: no, and why
 * DELETE /decisions/:decisionId     studio.improve.allow    studio.package.edit   people only: what was refused may be proposed again
 *
 * What was tried is an `ImproveState` of `@nexgile/agent-spec/improve`, which the Runtime writes and the page reads. This package does not know the
 * format of agents, so it comes through as it is, and so do the edits of a change. What was tried is deleted after 30 days. What people said stays.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioBranchName } from './studio-branches.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

/** The first ones are `IMPROVE_LIMITS` and `CHANGE_LIMITS` of `@nexgile/agent-spec/improve`. */
export const STUDIO_IMPROVE_LIMITS = {
  /** Work that is looked at goes back so far. */
  days: 90,
  ways: 5,
  /** US dollars. */
  usd: 500,
  edits: 5,
  /** Characters with which a person says why not. */
  why: 500,
  /** Decisions of a project that are kept, the newest first. */
  decided: 300,
  /** Changes that the page lists, the newest of each group. */
  changes: 200,
  /** Days after which what was tried is deleted. */
  keptDays: 30,
} as const
const L = STUDIO_IMPROVE_LIMITS

const Count = z.number().int().min(0)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
/** The most that something may cost, in US dollars. */
const MostUsd = z.string().regex(/^\d{1,3}(?:\.\d{1,2})?$/, 'is an amount in US dollars, such as "1.50"').refine((usd) => Number(usd) > 0 && Number(usd) <= L.usd, `is more than 0 and at most ${L.usd}`)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const Area = z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9-]*$/, 'is a name: small letters, digits and "-"')
/** Read with `EditsSchema`. */
const Edits = z.array(z.record(z.string(), z.unknown())).min(1).max(L.edits)

/** What most likely has to change. The last four are nothing that a change can repair by itself. */
export const STUDIO_WRONG_CAUSES = ['instructions', 'example', 'limit', 'document', 'rule', 'system', 'other'] as const
export type StudioWrongCause = (typeof STUDIO_WRONG_CAUSES)[number]

export const STUDIO_IMPROVE_STATES = ['waiting', 'running', 'done', 'failed', 'stopped'] as const
export type StudioImproveState = (typeof STUDIO_IMPROVE_STATES)[number]

/** An area with real work that lets what went wrong there be used, and where it is tried. */
export const StudioImprovePlace = z.strictObject({
  runtimeId: Id,
  name: z.string(),
  area: z.string(),
  testArea: z.string(),
  isThere: z.boolean(),
  /** A release of this package works there. */
  hasPackage: z.boolean(),
})
export type StudioImprovePlace = z.infer<typeof StudioImprovePlace>

/** What says that something went wrong. */
export const STUDIO_WRONG_SIGNS = ['low_score', 'mark', 'repair', 'said_no', 'test', 'error', 'asked_again', 'handed_over'] as const
export type StudioWrongSign = (typeof STUDIO_WRONG_SIGNS)[number]
const Counts = z.strictObject(Object.fromEntries(STUDIO_WRONG_SIGNS.map((sign) => [sign, Count])) as Record<StudioWrongSign, typeof Count>)
/** `WrongGroup` of `@nexgile/agent-spec/improve`. */
export const StudioWrongGroup = z.strictObject({
  id: Id,
  name: z.string(),
  cause: z.enum(STUDIO_WRONG_CAUSES),
  cases: Count,
  from: Counts,
  agent: z.string().nullable(),
  since: z.strictObject({ version: z.string(), isNew: z.boolean() }).nullable(),
  last: z.string(),
  /** What became of it (`studio.findings.get`). Null: Studio has none of it, as of a group that a Runtime of before has told. */
  findingId: Id.nullable(),
})
export type StudioWrongGroup = z.infer<typeof StudioWrongGroup>

const order = {
  id: Id,
  runtime: z.strictObject({ id: Id, name: z.string() }),
  /** The one with the real work. */
  area: z.string(),
  testArea: z.string(),
  usd: Usd,
  costUsd: Usd,
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
  state: z.enum(STUDIO_IMPROVE_STATES),
  /** Why it failed. */
  message: z.string().nullable(),
}

export const StudioWrongLook = z.strictObject({
  ...order,
  days: Count,
  /** Only at the work of this agent. Null: of all of them. */
  agent: z.string().nullable(),
  /** Studio has begun it, because somebody has said how often (`studio.watches.set`). */
  isByItself: z.boolean(),
  /** How many cases somebody has looked at, of how many. Null: nobody knows yet. */
  progress: z.strictObject({ looked: Count, of: Count }).nullable(),
  /** `end`: `money`, when the money was used up, `no_model`, when the model did not answer. Then `waiting` says how many nobody has looked at. */
  report: z.strictObject({ end: z.enum(['all', 'money', 'no_model']), looked: Counts, groups: z.array(StudioWrongGroup), /** More of them, which the list has no place for. Left out: none. */ moreGroups: Count.optional(), alone: Count, waiting: Count, unreadable: Count }).nullable(),
})
export type StudioWrongLook = z.infer<typeof StudioWrongLook>

const GroupOfChange = z.strictObject({ id: Id, name: z.string(), cause: z.enum(STUDIO_WRONG_CAUSES), cases: Count })
/** What only a person can add. */
export const STUDIO_MISSING_KINDS = ['document', 'rule', 'system', 'tool'] as const
export type StudioMissingKind = (typeof STUDIO_MISSING_KINDS)[number]
/** `at`: the entry of the package where it is missing, such as `read:find-rules`. */
const Missing = z.strictObject({ kind: z.enum(STUDIO_MISSING_KINDS), what: z.string(), at: z.string().optional() })

export const StudioImproveDecision = z.strictObject({
  id: Id,
  changeId: Id,
  group: GroupOfChange,
  decision: z.enum(['taken', 'refused']),
  /** Read with `EditsSchema`. Null: something was `missing`. */
  edits: Edits.nullable(),
  missing: Missing.nullable(),
  /** Why the person said no. */
  reason: z.string().nullable(),
  /** The version that it became. */
  version: Version.nullable(),
  /**
   * The branch in which it became that version. Null: in this one. `id` is null when the branch is gone. `arrivedIn`: the version of this one that has it, since the branch was brought in.
   * Gone before that: nobody has it, and it can be decided again.
   */
  branch: z.strictObject({ id: Id.nullable(), name: z.string(), arrivedIn: Version.nullable() }).nullable(),
  by: StudioPerson.nullable(),
  at: Timestamp,
})
export type StudioImproveDecision = z.infer<typeof StudioImproveDecision>

export const STUDIO_IMPROVE_ENDS = ['all', 'money', 'no_way', 'no_model', 'no_cases'] as const
export const STUDIO_IMPROVE_VERDICTS = ['better', 'worse', 'same', 'unknown', 'missing'] as const

export const StudioImproveChange = z.strictObject({
  ...order,
  /** The version that it changes. */
  version: Version,
  group: GroupOfChange,
  ways: Count,
  /** A person has written it. */
  isOwn: z.boolean(),
  /** Studio has let it be tried, because the finding is severe enough. */
  isByItself: z.boolean(),
  ended: z.enum(STUDIO_IMPROVE_ENDS).nullable(),
  verdict: z.enum(STUDIO_IMPROVE_VERDICTS).nullable(),
  decision: z.enum(['taken', 'refused']).nullable(),
})
export type StudioImproveChange = z.infer<typeof StudioImproveChange>

export const StudioImprove = z.strictObject({
  /** The name of the package. Null: the project has none that can be read, so nobody knows its work. */
  package: z.string().nullable(),
  places: z.array(StudioImprovePlace),
  /** The newest look, while it is under way or when it came to no end. */
  now: StudioWrongLook.nullable(),
  /** The newest look with a result. */
  look: StudioWrongLook.nullable(),
  /** The newest change of each group, the newest first. */
  changes: z.array(StudioImproveChange),
  /** The newest first. */
  decisions: z.array(StudioImproveDecision),
  /** The newest version of the project. */
  newestVersion: Version,
})
export type StudioImprove = z.infer<typeof StudioImprove>

export const StudioImproveChangeLook = z.strictObject({
  change: StudioImproveChange,
  /** Read with `ImproveStateSchema`. Null: nothing is known yet. */
  tried: z.record(z.string(), z.unknown()).nullable(),
  /** The models that worked, by their roles. */
  models: z.record(z.string(), z.string()),
  decision: StudioImproveDecision.nullable(),
  /** The files that the proposal changes, in the newest version. Null: there is no proposal yet, or it changes nothing. */
  files: z.array(z.strictObject({ path: z.string(), before: z.string(), after: z.string() })).nullable(),
  /** The project was changed since so that the proposal does not fit any more. */
  isOutdated: z.boolean(),
  newestVersion: Version,
})
export type StudioImproveChangeLook = z.infer<typeof StudioImproveChangeLook>

export const StudioWrongLookNew = z.strictObject({ runtimeId: Id, area: Area, days: z.number().int().min(1).max(L.days).default(14), usd: MostUsd })
export type StudioWrongLookNew = z.infer<typeof StudioWrongLookNew>

export const StudioImproveChangeNew = z.strictObject({
  /** The newest look with a result, and one of its groups. */
  lookId: Id.optional(),
  group: Id.optional(),
  /** In their place: a finding (EVA-7), whether the newest look has it or not. */
  findingId: Id.optional(),
  version: Version,
  usd: MostUsd,
  /** Ways to say it that are tried. */
  ways: z.number().int().min(1).max(L.ways).default(3),
  /** What a person has written themselves. No model is asked for another one then. */
  own: Edits.optional(),
}).refine(({ lookId, group, findingId }) => (findingId === undefined ? lookId !== undefined && group !== undefined : lookId === undefined && group === undefined), { path: ['findingId'], message: 'Say "findingId", or "lookId" with "group"' })
export type StudioImproveChangeNew = z.infer<typeof StudioImproveChangeNew>

const IMPROVE = '/api/v1/orgs/:orgId/studio/projects/:projectId/improve'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofChange = ofProject.extend({ changeId: Id })

export const STUDIO_IMPROVE_ROUTES = {
  'studio.improve.page': defineRoute({ ...studioRead, id: 'studio.improve.page', method: 'GET', path: IMPROVE, params: ofProject, response: StudioImprove }),
  'studio.improve.look': defineRoute({ ...studioWrite, id: 'studio.improve.look', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${IMPROVE}/looks`, params: ofProject, body: StudioWrongLookNew, response: StudioWrongLook, status: 201, idempotency: 'supported' }),
  'studio.improve.start': defineRoute({ ...studioWrite, id: 'studio.improve.start', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${IMPROVE}/changes`, params: ofProject, body: StudioImproveChangeNew, response: StudioImproveChange, status: 201, idempotency: 'supported' }),
  'studio.improve.get': defineRoute({ ...studioRead, id: 'studio.improve.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${IMPROVE}/changes/:changeId`, params: ofChange, response: StudioImproveChangeLook }),
  'studio.improve.stop': defineRoute({ ...studioWrite, id: 'studio.improve.stop', method: 'POST', repeatable: true, path: `${IMPROVE}/orders/:orderId/stop`, params: ofProject.extend({ orderId: Id }), response: z.undefined(), status: 204 }),
  'studio.improve.take': defineRoute({
    ...studioPeople('assistant'), id: 'studio.improve.take', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${IMPROVE}/changes/:changeId/take`, params: ofChange,
    /** The newest version that the person sees. When there is a newer one, the answer is 409 `changed`. */
    body: z.strictObject({
      newestVersion: Version,
      /** Into another branch of the project: a new one with this name that begins with the newest version, or one that is there, with its newest version that the person sees. Left out: into this one. */
      into: z.union([z.strictObject({ name: StudioBranchName }), z.strictObject({ branchId: Id, version: Version })]).optional(),
    }), response: StudioImproveDecision,
  }),
  'studio.improve.refuse': defineRoute({
    ...studioPeople('assistant'), id: 'studio.improve.refuse', method: 'POST', repeatable: true, path: `${IMPROVE}/changes/:changeId/refuse`, params: ofChange,
    body: z.strictObject({ why: z.string().trim().min(1).max(L.why).refine(noBidiControls, BIDI_CONTROLS_MESSAGE) }), response: StudioImproveDecision,
  }),
  'studio.improve.allow': defineRoute({ ...studioPeople('assistant'), id: 'studio.improve.allow', method: 'DELETE', repeatable: true, path: `${IMPROVE}/decisions/:decisionId`, params: ofProject.extend({ decisionId: Id }), response: z.undefined(), status: 204 }),
} as const
