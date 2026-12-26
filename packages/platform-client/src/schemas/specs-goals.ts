/**
 * The goals of a project and the requirements that serve them (SCP-14, docs/specs/goals.md). A goal is a line of a product
 * document that begins with an ID (`GOAL-3: Clinics can order by phone`); the server reads it from the text, and keeps
 * what it was when it changes. When a goal changes or goes, the requirements that served it are listed until somebody
 * decides about each: it is kept (with a goal), it needs another text, or it is dropped.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/goals                           specs.goals.get           document.read: the goals, their changes, how many requirements serve each
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/goals/requirements              specs.goals.requirements  document.read: ?view=, ?goalId=, ?specId=
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/goals/requirements              specs.goals.decide        document.edit: links, answers and decisions, for one or many
 * PUT  /api/v1/orgs/:orgId/spec-projects/:projectId/goals/changes/:changeId/reason  specs.goals.explain       document.edit: why a goal changed
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/goals/work                      specs.goals.work          document.read: open work items that are only for dropped requirements
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/goals/work                      specs.goals.decideWork    workItem.write: cancel them, or keep them
 * GET  /api/v1/orgs/:orgId/documents/:documentId/goals                              specs.goals.document      document.read: the goals beside the requirements of a document
 *
 * A project without a goal that has an ID answers empty lists. A group is applied to what is still as the person saw it;
 * the rest is counted as `skipped`. 409 `stale_revision`: the goal somebody chose has other words now (`goal_changed`) or
 * is gone (`goal_gone`), or a reason was written meanwhile (`changed`). 403 `feature_disabled` for a change while
 * `specs.goals` is off.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { SCOPE_IMPORTANCE, ScopePlace } from './specs-scope.ts'
import { WORK_ITEM_STATUSES } from './specs-work-items.ts'

export const GOALS_LIMITS = {
  /** Goals of one project; kept in step with `GOAL_LIMITS` of `@nexgile/spec-model/goals`. */
  goals: 200,
  wordsChars: 2_000,
  /** Goals that one requirement serves. */
  perRequirement: 10,
  /** Requirements in one list, and in one decision. */
  listed: 500,
  /** The newest changes of a goal that an answer names. */
  changes: 20,
  reasonChars: 1_000,
  /** Why the agent proposes a link. */
  linkReasonChars: 500,
  /** Open work items an answer names for one requirement, and in one decision. */
  itemsPerRequirement: 20,
  work: 200,
  titleChars: 300,
} as const
const L = GOALS_LIMITS

const Words = z.string().max(L.wordsChars * 2)
const PersonName = z.string().max(200).nullable()
const Title = z.string().max(L.titleChars * 2)
const GoalNumber = z.number().int().min(1).max(999_999)
const Count = z.number().int().min(0)

export const GoalChange = z.strictObject({
  id: Id,
  /** The words before; null: the goal is new, or came back. */
  was: Words.nullable(),
  /** The words after; null: the goal is gone. */
  now: Words.nullable(),
  /** Who wrote it; null for a change without a person (an import) and for somebody who is gone. */
  byName: PersonName,
  at: Timestamp,
  reason: z.string().max(L.reasonChars * 2).nullable(),
  reasonByName: PersonName,
  reasonAt: Timestamp.nullable(),
})
export type GoalChange = z.infer<typeof GoalChange>

export const GoalCounts = z.strictObject({
  /** Requirements that serve the goal as it reads now. */
  serves: Count,
  /** Requirements that served it before it changed or went, about which nobody decided yet. */
  open: Count,
  /** Of those: they need another text. */
  change: Count,
  /** Of those: they are dropped. */
  dropped: Count,
  /** Links the agent proposed that wait for a person. */
  proposed: Count,
})
export type GoalCounts = z.infer<typeof GoalCounts>

export const SpecGoal = z.strictObject({
  id: Id,
  number: GoalNumber,
  /** Its words now, or its last ones when it is gone. */
  words: Words,
  isGone: z.boolean(),
  /** The document that has it; null when it is gone. */
  document: z.strictObject({ id: Id, name: z.string().max(200).nullable(), title: z.string().max(4_000), line: z.number().int().min(1) }).nullable(),
  /** The ID begins another goal too: the first one counts. */
  isRepeated: z.boolean(),
  counts: GoalCounts,
  /** Newest first. */
  changes: z.array(GoalChange).max(L.changes),
})
export type SpecGoal = z.infer<typeof SpecGoal>

export const SpecGoals = z.strictObject({
  /** False while the switch `specs.goals` is off: then nothing can be changed. */
  enabled: z.boolean(),
  /** By number; those that are gone only while a requirement or a change is left of them. */
  goals: z.array(SpecGoal),
  /** Requirements of the project, and those of them that serve no goal. */
  requirements: Count,
  withoutGoal: Count,
  /** Requirements of all goals together, each counted once. */
  open: Count,
  proposed: Count,
  change: Count,
  dropped: Count,
  /** Open work items that are only for dropped requirements and that nobody decided about. */
  work: Count,
})
export type SpecGoals = z.infer<typeof SpecGoals>

/** `serves`: as the goal reads now. `open`: the goal changed or is gone. */
export const GOAL_LINK_STATES = ['proposed', 'serves', 'open', 'change', 'dropped'] as const
export const GoalLinkState = z.enum(GOAL_LINK_STATES)
export type GoalLinkState = z.infer<typeof GoalLinkState>

export const GoalLink = z.strictObject({
  id: Id,
  goalId: Id,
  number: GoalNumber,
  state: GoalLinkState,
  /** Whether no document has the goal any more. */
  isGone: z.boolean(),
  /** Why the agent proposed it; empty for a link of a person. */
  reason: z.string().max(L.linkReasonChars * 2),
  decided: z.strictObject({ byName: PersonName, at: Timestamp }).nullable(),
  /** For `change`: the requirement has another text than when somebody said that it needs one. */
  isTextChanged: z.boolean(),
})
export type GoalLink = z.infer<typeof GoalLink>

export const GoalRequirement = z.strictObject({
  /** Names it inside one answer. */
  key: z.string().max(240),
  documentId: Id,
  specId: Id,
  specSlug: z.string().max(200),
  specTitle: z.string().max(4_000),
  anchor: z.string().max(200),
  title: Title,
  importance: z.enum(SCOPE_IMPORTANCE).nullable(),
  links: z.array(GoalLink),
  /** Its open work items: how many, and the first of them. */
  openItems: Count,
  items: z.array(z.strictObject({ id: Id, key: z.string().max(40), title: Title })).max(L.itemsPerRequirement),
})
export type GoalRequirement = z.infer<typeof GoalRequirement>

/** What a list holds: requirements with a link in that state, or with none (`without`). */
export const GOAL_VIEWS = [...GOAL_LINK_STATES, 'without'] as const
export type GoalView = (typeof GOAL_VIEWS)[number]
export const GoalRequirementsQuery = z.strictObject({ view: z.enum(GOAL_VIEWS), goalId: Id.optional(), specId: Id.optional() })
export type GoalRequirementsQuery = z.infer<typeof GoalRequirementsQuery>

export const GoalRequirements = z.strictObject({
  /** In the order of the specs and of their texts. */
  items: z.array(GoalRequirement).max(L.listed),
  total: Count,
})
export type GoalRequirements = z.infer<typeof GoalRequirements>

const LinkIds = z.array(Id).min(1).max(L.listed)
/** A goal with the words the person read: a goal that says something else by now is not what they chose. */
const Chosen = { goalId: Id, words: z.string().max(L.wordsChars * 2) }

export const DecideGoalsBody = z.discriminatedUnion('action', [
  /** These requirements serve the goal. */
  z.strictObject({ action: z.literal('link'), ...Chosen, places: z.array(ScopePlace).min(1).max(L.listed) }),
  /** They do not serve it (any more). */
  z.strictObject({ action: z.literal('unlink'), linkIds: LinkIds }),
  /** What the agent proposed is right, or is not. */
  z.strictObject({ action: z.literal('accept'), linkIds: LinkIds }),
  z.strictObject({ action: z.literal('decline'), linkIds: LinkIds }),
  /** Of links in the state `from`: the requirement stays, for this goal. */
  z.strictObject({ action: z.literal('keep'), from: GoalLinkState.exclude(['proposed']), ...Chosen, linkIds: LinkIds }),
  /** The requirement needs another text. */
  z.strictObject({ action: z.literal('change'), from: GoalLinkState.exclude(['proposed', 'serves']), linkIds: LinkIds }),
  /** The requirement is dropped: it becomes "not now". */
  z.strictObject({ action: z.literal('drop'), from: GoalLinkState.exclude(['proposed', 'serves']), linkIds: LinkIds }),
  /** Nobody decided yet: takes `change` and `drop` back. */
  z.strictObject({ action: z.literal('reopen'), from: GoalLinkState.extract(['change', 'dropped']), linkIds: LinkIds }),
])
export type DecideGoalsBody = z.input<typeof DecideGoalsBody>

export const GoalsDecided = z.strictObject({
  done: Count,
  /** Those that were not as the person saw them any more: somebody else decided, or the requirement is gone. */
  skipped: Count,
})
export type GoalsDecided = z.infer<typeof GoalsDecided>

const Reason = z
  .string()
  .trim()
  .max(L.reasonChars)
  .regex(/^[^\p{Cc}\u2028\u2029]*$/u, { message: 'must be one line without control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
  .nullable()
  .transform((s) => (s ? s : null))
/** `was`: the reason the person saw. */
export const ExplainGoalBody = z.strictObject({ reason: Reason, was: z.string().max(L.reasonChars * 2).nullable() })
export type ExplainGoalBody = z.input<typeof ExplainGoalBody>

export const GoalWorkItem = z.strictObject({
  id: Id,
  key: z.string().max(40),
  title: Title,
  status: z.enum(WORK_ITEM_STATUSES),
  /** Of a status of the project's own; null: the built-in one. */
  statusName: z.string().max(200).nullable(),
  assigneeName: PersonName,
  version: z.number().int().min(1),
  /** The dropped requirements it is for. */
  requirements: z.array(z.strictObject({ documentId: Id, specSlug: z.string().max(200), specTitle: z.string().max(4_000), anchor: z.string().max(200), title: Title })),
})
export type GoalWorkItem = z.infer<typeof GoalWorkItem>
export const GoalWork = z.strictObject({
  items: z.array(GoalWorkItem).max(L.work),
  total: Count,
  /** Open work items that are for a dropped requirement and for another one too: they stay. */
  shared: Count,
})
export type GoalWork = z.infer<typeof GoalWork>
export const DecideGoalWorkBody = z.strictObject({
  action: z.enum(['cancel', 'keep']),
  items: z.array(z.strictObject({ id: Id, version: z.number().int().min(1) })).min(1).max(L.work),
})
export type DecideGoalWorkBody = z.infer<typeof DecideGoalWorkBody>
export const GoalWorkDecided = z.strictObject({
  done: Count,
  /** Changed since the person looked, not open any more, or not only for dropped requirements any more. */
  skipped: Count,
  /** Items that stay because other open items stand under them. */
  withSubtasks: z.array(z.string().max(40)).max(L.work),
})
export type GoalWorkDecided = z.infer<typeof GoalWorkDecided>

export const DocumentGoals = z.strictObject({
  enabled: z.boolean(),
  /** Empty for a project without a goal that has an ID. */
  goals: z.array(
    z.strictObject({
      id: Id,
      number: GoalNumber,
      words: Words,
      isGone: z.boolean(),
      /** This document has the goal, or had it last. */
      isHere: z.boolean(),
      /** Requirements of the project (of a requirements document: its own) about which nobody decided yet. */
      open: Count,
    }),
  ),
  /** Of a requirements document: those of its requirements that have a link; none for another document. */
  items: z.array(z.strictObject({ anchor: z.string().max(200), title: Title, links: z.array(GoalLink) })),
})
export type DocumentGoals = z.infer<typeof DocumentGoals>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/goals'

export const SPECS_GOALS_ROUTES = {
  'specs.goals.get': defineRoute({ id: 'specs.goals.get', method: 'GET', path: base, params: ProjectParams, response: SpecGoals, auth: 'session', scope: 'org' }),
  'specs.goals.requirements': defineRoute({ id: 'specs.goals.requirements', method: 'GET', path: `${base}/requirements`, params: ProjectParams, query: GoalRequirementsQuery, response: GoalRequirements, auth: 'session', scope: 'org' }),
  'specs.goals.decide': defineRoute({ id: 'specs.goals.decide', method: 'POST', path: `${base}/requirements`, params: ProjectParams, body: DecideGoalsBody, response: GoalsDecided, auth: 'session', scope: 'org' }),
  'specs.goals.explain': defineRoute({
    id: 'specs.goals.explain',
    method: 'PUT',
    path: `${base}/changes/:changeId/reason`,
    params: z.strictObject({ orgId: Id, projectId: Id, changeId: Id }),
    body: ExplainGoalBody,
    response: GoalChange,
    auth: 'session',
    scope: 'org',
  }),
  'specs.goals.work': defineRoute({ id: 'specs.goals.work', method: 'GET', path: `${base}/work`, params: ProjectParams, response: GoalWork, auth: 'session', scope: 'org' }),
  'specs.goals.decideWork': defineRoute({ id: 'specs.goals.decideWork', method: 'POST', path: `${base}/work`, params: ProjectParams, body: DecideGoalWorkBody, response: GoalWorkDecided, auth: 'session', scope: 'org' }),
  'specs.goals.document': defineRoute({
    id: 'specs.goals.document',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/goals',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: DocumentGoals,
    auth: 'session',
    scope: 'org',
  }),
} as const
