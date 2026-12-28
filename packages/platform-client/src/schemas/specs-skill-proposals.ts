/**
 * LRN-4: what the nightly automation **Improve our skills** read in a project, and the changes it proposes for a person to decide
 * (docs/specs/skills.md#proposals).
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals                      specs.skillProposals.list    project.view
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId          specs.skillProposals.get     project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/reject   specs.skillProposals.reject  document.edit
 * GET  /api/v1/orgs/:orgId/automations/:automationId/reads                               specs.automations.reads      automations.read
 *
 * A proposal rests on places: a comment of an agent that people rated or called not a problem, a suggestion they rejected or changed
 * right after, a run that failed or whose change was refused, a chat that its owner shared. A place opens only for a reader who
 * may open it; the others are counted (`hidden`). People are a number, never a name. What a proposal changes is shown against
 * the skill as it is now: `fits` is false once the words that it replaces are gone.
 *
 * Rejecting again what one rejected already changes nothing; what somebody else decided first answers 409 `already_decided`, with
 * who and when.
 */
import { z } from 'zod'
import { AUTOMATION_LIMITS } from '../automations.ts'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { SKILL_MAX_BYTES } from './specs-skills.ts'

export const SKILL_LEARNING_LIMITS = {
  /** How far back a run looks. */
  days: 30,
  /** The newest places of each kind that a run reads. */
  placesPerKind: 200,
  /** The places of one page the agent reads. */
  placesPerPage: 25,
  /** The characters of the words of one place, and of a page. */
  placeChars: 1500,
  pageChars: 24_000,
  /** The patterns one run may note. */
  patterns: 10,
  /** A proposal's evidence: this many places, of at least this many people or this many days. */
  minPlaces: 3,
  minPeople: 2,
  minDays: 2,
  /** What a project gets in one night, counted back over so many hours. */
  perNight: 3,
  nightHours: 20,
  /** Proposals that wait for a person: with so many, no run makes more. */
  waiting: 15,
  /** The one sentence about what was seen. */
  sawChars: 300,
  /** One change of a skill: how many places of its text, and the characters it adds in all. */
  edits: 5,
  addedChars: 2000,
  /** A new skill's text. */
  newSkillChars: 8000,
  /** What a person says with a rejection. */
  reasonChars: 500,
} as const

export const SKILL_PROPOSAL_KINDS = ['change_skill', 'new_skill', 'new_automation', 'remove_skill', 'remove_automation'] as const
export type SkillProposalKind = (typeof SKILL_PROPOSAL_KINDS)[number]

export const SKILL_PROPOSAL_STATES = ['waits', 'accepted', 'rejected', 'taken_back'] as const
export type SkillProposalState = (typeof SKILL_PROPOSAL_STATES)[number]

/** What a run reads, in the order of a page: chats that people shared, rated comments, findings, suggestions, runs. */
export const LEARNING_PLACE_KINDS = ['chat', 'rating', 'finding', 'suggestion', 'run'] as const
export type LearningPlaceKind = (typeof LEARNING_PLACE_KINDS)[number]

/** What happened there: a suggestion was rejected or changed right after, a run failed or a person sent it back. */
export const LEARNING_PLACE_EVENTS = ['shared', 'not_useful', 'not_a_problem', 'rejected', 'changed', 'failed', 'sent_back'] as const
export type LearningPlaceEvent = (typeof LEARNING_PLACE_EVENTS)[number]

const Count = z.number().int().min(0)

/** How many places of a kind there were in the time looked at, and how many of them the run could read (the newest). */
export const LearningCounts = z.strictObject(
  Object.fromEntries(LEARNING_PLACE_KINDS.map((k) => [k, z.strictObject({ found: Count, read: Count })])) as Record<LearningPlaceKind, z.ZodObject<{ found: typeof Count; read: typeof Count }>>,
)
export type LearningCounts = z.infer<typeof LearningCounts>

/** Where a place opens, for a reader who may open it. */
export const LearningPlaceTarget = z.discriminatedUnion('type', [
  /** A chat on a work item. */
  z.strictObject({ type: z.literal('item'), itemKey: z.string().max(40), shareId: Id }),
  z.strictObject({
    type: z.literal('document'),
    documentId: Id,
    kind: z.string().max(40),
    /** The spec it belongs to; null for a document of the project, which has a name. */
    specSlug: z.string().max(200).nullable(),
    name: z.string().max(200).nullable(),
    /** The comment thread, or the suggestion. */
    threadId: Id.nullable(),
    suggestionId: Id.nullable(),
  }),
  z.strictObject({ type: z.literal('run'), automationId: Id, runId: Id }),
  /** A run in the cloud, on its work item. */
  z.strictObject({ type: z.literal('cloud_run'), itemKey: z.string().max(40) }),
])
export type LearningPlaceTarget = z.infer<typeof LearningPlaceTarget>

export const LearningPlace = z.strictObject({
  kind: z.enum(LEARNING_PLACE_KINDS),
  event: z.enum(LEARNING_PLACE_EVENTS),
  at: Timestamp,
  /** The chat's, the document's or the automation's name. */
  title: z.string().max(400),
  target: LearningPlaceTarget,
})
export type LearningPlace = z.infer<typeof LearningPlace>

/** Words put in for others in a skill. `find` empty: added at the end. */
export const SkillEdit = z.strictObject({ find: z.string(), put: z.string() })
export type SkillEdit = z.infer<typeof SkillEdit>

export const SkillProposalChange = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('change_skill'),
    edits: z.array(SkillEdit).min(1).max(SKILL_LEARNING_LIMITS.edits),
    /** Whether the words that it replaces stand in the skill as it is now. */
    fits: z.boolean(),
    /** The skill's text now, and with the change (null when it no longer fits, or the skill is gone). */
    before: z.string().max(SKILL_MAX_BYTES).nullable(),
    after: z.string().max(SKILL_MAX_BYTES * 2).nullable(),
  }),
  z.strictObject({ kind: z.literal('new_skill'), skillName: z.string().max(64), markdown: z.string().max(SKILL_MAX_BYTES) }),
  z.strictObject({
    kind: z.literal('new_automation'),
    instructions: z.string().max(AUTOMATION_LIMITS.agentInstructionsChars),
    schedule: z.strictObject({ cron: z.string().max(100), timezone: z.string().max(100) }),
  }),
  z.strictObject({ kind: z.literal('remove_skill') }),
  z.strictObject({ kind: z.literal('remove_automation') }),
])
export type SkillProposalChange = z.infer<typeof SkillProposalChange>

export const SkillProposalSummary = z.strictObject({
  id: Id,
  kind: z.enum(SKILL_PROPOSAL_KINDS),
  /** The skill or automation it is about; for something new, the name it would get. */
  name: z.string().max(300),
  /** The skill or automation, while it is there (null for something new). */
  skillId: Id.nullable(),
  automationId: Id.nullable(),
  /** What the agent saw, in one sentence without numbers. */
  saw: z.string().max(600),
  /** The places behind it, by kind: how many of how many that were read. */
  seen: z.array(z.strictObject({ kind: z.enum(LEARNING_PLACE_KINDS), places: Count, of: Count })).max(LEARNING_PLACE_KINDS.length),
  places: Count,
  people: Count,
  days: Count,
  /** Whom a new automation is for: the person who shared all the chats behind it (null: nobody in particular). */
  forUser: z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable(),
  state: z.enum(SKILL_PROPOSAL_STATES),
  reason: z.string().max(1000).nullable(),
  /** Who decided (null name: a deleted account). */
  decidedBy: z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() }).nullable(),
  decidedAt: Timestamp.nullable(),
  createdAt: Timestamp,
})
export type SkillProposalSummary = z.infer<typeof SkillProposalSummary>

export const SkillProposal = SkillProposalSummary.extend({
  change: SkillProposalChange,
  evidence: z.array(LearningPlace).max(SKILL_LEARNING_LIMITS.placesPerKind * LEARNING_PLACE_KINDS.length),
  /** Places that the reader may not open, or that are gone (a chat is not shared any more). */
  hidden: Count,
  /** The reader may decide about it. */
  canDecide: z.boolean(),
})
export type SkillProposal = z.infer<typeof SkillProposal>

export const SkillProposalsQuery = PageQuery.extend({
  /** `waits` when left out; `decided` is every other state. */
  state: z.enum(['waits', 'decided']).default('waits'),
})
export const SkillProposals = Page(SkillProposalSummary).extend({ waiting: Count, canDecide: z.boolean() })
export type SkillProposals = z.infer<typeof SkillProposals>

export const RejectSkillProposalBody = z.strictObject({
  reason: z.string().trim().min(1).max(SKILL_LEARNING_LIMITS.reasonChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
})
export type RejectSkillProposalBody = z.input<typeof RejectSkillProposalBody>

/** What one run of **Improve our skills** read. */
export const LearningRead = z.strictObject({
  runId: Id,
  at: Timestamp,
  from: Timestamp,
  counts: LearningCounts,
  /** How many of those places the agent was given before it ended. */
  handed: Count,
  /** The shared chats among them; those that are not shared any more are only counted. */
  chats: z.array(z.strictObject({ title: z.string().max(400), itemKey: z.string().max(40), shareId: Id })).max(SKILL_LEARNING_LIMITS.placesPerKind),
  chatsGone: Count,
  patterns: Count,
  proposals: Count,
})
export type LearningRead = z.infer<typeof LearningRead>

const ProposalParams = z.strictObject({ orgId: Id, projectId: Id, proposalId: Id })

export const SPECS_SKILL_PROPOSAL_ROUTES = {
  'specs.skillProposals.list': defineRoute({
    id: 'specs.skillProposals.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: SkillProposalsQuery,
    response: SkillProposals,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skillProposals.get': defineRoute({
    id: 'specs.skillProposals.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId',
    params: ProposalParams,
    response: SkillProposal,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skillProposals.reject': defineRoute({
    id: 'specs.skillProposals.reject',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/reject',
    params: ProposalParams,
    body: RejectSkillProposalBody,
    response: SkillProposal,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.reads': defineRoute({
    id: 'specs.automations.reads',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automations/:automationId/reads',
    params: z.strictObject({ orgId: Id, automationId: Id }),
    query: PageQuery,
    response: Page(LearningRead),
    auth: 'session',
    scope: 'org',
  }),
} as const
