/**
 * LRN-4: what the nightly automation **Improve our skills** read in a project, and the changes it proposes for a person to decide.
 * LRN-5: deciding (docs/specs/skills.md#better-skills).
 *
 * Below /api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals:
 *
 * GET  /                        specs.skillProposals.list       project.view
 * GET  /:proposalId             specs.skillProposals.get        project.view
 * POST /:proposalId/accept      specs.skillProposals.accept     document.edit, and what the change itself needs
 * POST /:proposalId/go-back     specs.skillProposals.goBack     the same
 * POST /:proposalId/reject      specs.skillProposals.reject     document.edit
 * POST /:proposalId/recommend   specs.skillProposals.recommend  document.comment
 * POST /:proposalId/send        specs.skillProposals.send       document.edit
 * GET  /:proposalId/try         specs.skillProposals.tried      document.edit
 * POST /:proposalId/try         specs.skillProposals.try        document.edit
 *
 * GET  /api/v1/orgs/:orgId/automations/:automationId/reads      specs.automations.reads         automations.read
 *
 * A proposal rests on places: a comment of an agent that people rated or called not a problem, a suggestion they rejected or changed
 * right after, a run that failed or whose change was refused, a chat that its owner shared. A place opens only for a reader who
 * may open it; the others are counted (`hidden`). People are a number, never a name. What a proposal changes is shown against
 * the skill as it is now: `fits` is false once the words that it replaces are gone.
 *
 * Deciding again what one decided already changes nothing; what somebody else decided first answers 409 `already_decided`, with
 * who and when. Accepting a change of a skill needs the `revision` of the skill that the person saw: when it is another one now, 409
 * `stale_revision`, and nothing was changed. An accepted change is a version of the skill like any other (`specs.versions`), so it can be taken
 * back from there at any time; `goBack` does it in one press for `goBackDays`, while nobody changed the skill since (409 `conflict`, reason
 * `changed_since`, else).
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
  /** LRN-5: how long an accepted proposal goes back in one press. */
  goBackDays: 30,
  /** After so many days it is looked whether it helped. */
  helpedDays: 14,
  /** How many accepted proposals one run looks at. */
  checks: 5,
  /** The lines of a change that a list holds. */
  linesShown: 40,
  lineChars: 1000,
} as const

/** LRN-5: a try of the skill as it is and as it would be on questions that people asked before. */
export const SKILL_TRY_LIMITS = {
  questions: 5,
  questionChars: 4000,
  answerChars: 20_000,
  /** What one answer may cost, in US dollars. */
  answerCostUsd: 0.2,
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

/** Why a proposal cannot be accepted by the reader as it is: `not_yours` is a new automation for somebody else. */
export const SKILL_PROPOSAL_HINDERS = ['no_right', 'not_yours', 'no_longer_fits', 'gone', 'name_taken'] as const
export type SkillProposalHinder = (typeof SKILL_PROPOSAL_HINDERS)[number]

/** A line that the change brings or takes out. */
export const ChangedLine = z.strictObject({ mark: z.enum(['added', 'taken_out']), text: z.string().max(SKILL_LEARNING_LIMITS.lineChars) })
export type ChangedLine = z.infer<typeof ChangedLine>

/** In how many places of each kind it was seen, and of how many that were read. */
export const LearningSeen = z.array(z.strictObject({ kind: z.enum(LEARNING_PLACE_KINDS), places: Count, of: Count })).max(LEARNING_PLACE_KINDS.length)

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
  seen: LearningSeen,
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
  /**
   * The lines that it changes, as far as a list holds them: of a skill as it is now (once it is decided, as it was then), or of the text of
   * something new. `linesLeft` counts the others.
   */
  lines: z.array(ChangedLine).max(SKILL_LEARNING_LIMITS.linesShown),
  linesLeft: Count,
  /** When a new automation would run. */
  schedule: z.strictObject({ cron: z.string().max(100), timezone: z.string().max(100) }).nullable(),
  /** The skill's revision that `lines` are about: accepting a change of it names this. */
  revision: Count.nullable(),
  /** The address of what it is about or made, while that is there. */
  skillName: z.string().max(200).nullable(),
  madeAutomationId: Id.nullable(),
  canAccept: z.boolean(),
  hinder: z.enum(SKILL_PROPOSAL_HINDERS).nullable(),
  /** People who may not accept it and think that somebody should. */
  recommended: z.strictObject({ people: Count, byMe: z.boolean() }),
  canRecommend: z.boolean(),
  /** A new automation for one person: when they were told, and whether the reader may tell them. */
  sentAt: Timestamp.nullable(),
  canSend: z.boolean(),
  /** Until when it goes back in one press; null when it does not (any more). */
  goBackUntil: Timestamp.nullable(),
  /** Two weeks after it was accepted: how often the same was seen again, of how many places that were read since. */
  helped: z.strictObject({ at: Timestamp, seen: LearningSeen }).nullable(),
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

/** `revision`: the skill as the person saw it, for a change of it (400 without). */
export const AcceptSkillProposalBody = z.strictObject({ revision: Count.optional() })
export type AcceptSkillProposalBody = z.input<typeof AcceptSkillProposalBody>
export const RecommendSkillProposalBody = z.strictObject({ recommend: z.boolean() })
export type RecommendSkillProposalBody = z.input<typeof RecommendSkillProposalBody>
const Nothing = z.strictObject({})

/** One answer of a try: it waits for its turn, the agent works on it, it is there, or it failed (with the code of its agent job). */
export const SkillTryAnswer = z.strictObject({
  state: z.enum(['waits', 'works', 'done', 'failed']),
  text: z.string().max(SKILL_TRY_LIMITS.answerChars).nullable(),
  errorCode: z.string().max(100).nullable(),
})
export type SkillTryAnswer = z.infer<typeof SkillTryAnswer>

const TryQuestion = {
  no: z.number().int().min(1).max(SKILL_TRY_LIMITS.questions),
  /** The first question of a chat that somebody shared; null once the chat is not shared any more. */
  chat: z.strictObject({ title: z.string().max(400), itemKey: z.string().max(40), shareId: Id }).nullable(),
  question: z.string().max(SKILL_TRY_LIMITS.questionChars).nullable(),
}
export const SkillTry = z.strictObject({
  id: Id,
  startedAt: Timestamp,
  startedBy: z.string().max(200).nullable(),
  running: z.boolean(),
  /** The skill's text was changed since, or the change does not fit it any more. */
  outdated: z.boolean(),
  /** What the answers cost so far, in US dollars. */
  costUsd: z.number().min(0),
  questions: z.array(z.strictObject({ ...TryQuestion, now: SkillTryAnswer, changed: SkillTryAnswer })).max(SKILL_TRY_LIMITS.questions),
})
export type SkillTry = z.infer<typeof SkillTry>

export const SkillTryView = z.strictObject({
  /** The questions that a try would ask, each with the skill as it is and as it would be. */
  questions: z.array(z.strictObject(TryQuestion)).max(SKILL_TRY_LIMITS.questions),
  /** What it costs at most, in US dollars. */
  maxCostUsd: z.number().min(0),
  /** Why it cannot be tried: nobody shared a chat, it does not fit any more, it is decided, it is no skill, or the project's agent cannot work now. */
  hinder: z.enum(['no_questions', 'no_longer_fits', 'decided', 'no_skill', 'agent_not_ready']).nullable(),
  /** The newest try. */
  last: SkillTry.nullable(),
})
export type SkillTryView = z.infer<typeof SkillTryView>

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
  'specs.skillProposals.accept': defineRoute({
    id: 'specs.skillProposals.accept',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/accept',
    params: ProposalParams,
    body: AcceptSkillProposalBody,
    response: SkillProposal,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.skillProposals.goBack': defineRoute({
    id: 'specs.skillProposals.goBack',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/go-back',
    params: ProposalParams,
    body: Nothing,
    response: SkillProposal,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.skillProposals.recommend': defineRoute({
    id: 'specs.skillProposals.recommend',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/recommend',
    params: ProposalParams,
    body: RecommendSkillProposalBody,
    response: SkillProposal,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.skillProposals.send': defineRoute({
    id: 'specs.skillProposals.send',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/send',
    params: ProposalParams,
    body: Nothing,
    response: SkillProposal,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.skillProposals.tried': defineRoute({
    id: 'specs.skillProposals.tried',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/try',
    params: ProposalParams,
    response: SkillTryView,
    auth: 'session',
    scope: 'org',
  }),
  'specs.skillProposals.try': defineRoute({
    id: 'specs.skillProposals.try',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/skill-proposals/:proposalId/try',
    params: ProposalParams,
    body: Nothing,
    response: SkillTryView,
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
