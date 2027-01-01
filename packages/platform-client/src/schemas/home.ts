/**
 * The first page of an organisation: what waits for the signed-in person in all products, the agents at work for them,
 * what they did last, what others did in the last day, and what is ready to use (docs/cloud/home.md).
 *
 * GET /api/v1/orgs/:orgId/home     orgs.home.get     org.read (session)
 * GET /api/v1/orgs/:orgId/setup    orgs.setup.get    org.update (session)
 *
 * The answer holds only what the person may open on the pages it links to. Nothing is stored for it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CLOUD_RUN_STATUSES } from './limits-and-names.ts'
import { SETUP_HANDOVERS_SHOWN, SetupHandover } from './setup-handovers.ts'
import { SpecPhaseSchema } from './specs-approvals.ts'
import { SpecDocumentKindSchema } from './specs.ts'
import { WORK_ITEM_PR_CHECKS, WORK_ITEM_PR_REVIEWS } from './specs-work-items.ts'

export const ORG_HOME_LIMITS = {
  /** Entries of `waiting` in the answer; `waitingTotal` counts the rest too. */
  waiting: 12,
  running: 6,
  recent: 6,
  today: 6,
  /** How far back `today` looks. */
  todayHours: 24,
} as const

const Name = z.string().max(200)
const Title = z.string().max(300)
const ProjectFields = { projectKey: z.string().max(16), projectName: Name }
const SpecFields = { ...ProjectFields, specSlug: z.string().max(200), specName: Name }

/** Where a chat or a thread of a cloud workspace is. */
const ChatFields = { workspaceId: Id, runnerProjectId: z.string().max(200).nullable(), threadId: z.string().max(200).nullable() }

/** One thing that goes on only when the person has done something. `at`: since when it waits. */
export const OrgHomeWaiting = z.discriminatedUnion('kind', [
  /** A part of a spec whose approval was asked of the person, or of somebody they stand in for. */
  z.strictObject({ kind: z.literal('approval'), at: Timestamp, ...SpecFields, phase: SpecPhaseSchema, askedBy: Name.nullable(), standsInFor: Name.nullable() }),
  /** A Studio release: `approve` for a second person, `sign` for whoever may publish it. */
  z.strictObject({ kind: z.literal('release'), at: Timestamp, step: z.enum(['approve', 'sign']), studioProjectId: Id, releaseId: Id, name: Name, version: z.string().max(300), askedBy: Name.nullable() }),
  /** An agent at work on a task of the person's stopped to ask them something. */
  z.strictObject({ kind: z.literal('run'), at: Timestamp, runId: Id, title: Title, itemKey: z.string().max(32).nullable(), ...ProjectFields, ...ChatFields }),
  /** A thread of a workspace of theirs waits for an answer. */
  z.strictObject({ kind: z.literal('chat'), at: Timestamp, title: Name.nullable(), ...ChatFields }),
  /** An agent finished a task of the person's with a pull request that is still open. */
  z.strictObject({ kind: z.literal('pull_request'), at: Timestamp, runId: Id, title: Title, itemKey: z.string().max(32).nullable(), ...ProjectFields, url: z.string().max(2048), checks: z.enum(WORK_ITEM_PR_CHECKS).nullable(), review: z.enum(WORK_ITEM_PR_REVIEWS).nullable() }),
  /** Questions somebody sent them. */
  z.strictObject({ kind: z.literal('questions'), at: Timestamp, ...ProjectFields, setId: Id, title: Title, waiting: z.number().int().min(1), dueOn: z.iso.date() }),
  /** An automation wants to use a tool that a person has to allow. */
  z.strictObject({ kind: z.literal('automation'), at: Timestamp, ...ProjectFields, automationId: Id, runId: Id, name: Name, tool: z.string().max(64), expiresAt: Timestamp }),
  /** People who ask to be let in (for whoever may invite): how many, who has waited longest (`name` null: gave none), since when. */
  z.strictObject({ kind: z.literal('join_requests'), at: Timestamp, people: z.number().int().min(1), name: Name.nullable(), email: z.string().max(320) }),
  /** Viewers who ask for the role Editor (for whoever may change roles), in the same way. */
  z.strictObject({ kind: z.literal('role_requests'), at: Timestamp, people: z.number().int().min(1), name: Name.nullable(), email: z.string().max(320) }),
  /** People who ask for more of a budget that they decide about (CTL-2): how many requests, and the one that has waited longest. */
  z.strictObject({ kind: z.literal('budget_requests'), at: Timestamp, requests: z.number().int().min(1), name: Name.nullable(), amountUsd: z.number().min(0) }),
  /** Somebody answered in a conversation of theirs on a document. */
  z.strictObject({ kind: z.literal('comments'), at: Timestamp, ...ProjectFields, specSlug: z.string().max(200).nullable(), documentKind: SpecDocumentKindSchema, documentName: Name.nullable(), title: Name, threads: z.number().int().min(1), threadId: Id }),
])

/** A task an agent does in the cloud now. */
export const OrgHomeRun = z.strictObject({
  runId: Id,
  title: Title,
  itemKey: z.string().max(32).nullable(),
  ...ProjectFields,
  /** Who gave the task to the agent; `mine` when it was the person. */
  startedBy: Name.nullable(),
  mine: z.boolean(),
  status: z.enum(CLOUD_RUN_STATUSES),
  startedAt: Timestamp,
  spentUsd: z.number().min(0),
  limitUsd: z.number().min(0),
  /** The agents built something and it cost nothing: nobody entered a price for the model, so the cost is not known and the limit stops nothing. */
  withoutPrice: z.boolean(),
  /** Whether the person can open the agent's conversation. */
  mayOpen: z.boolean(),
  ...ChatFields,
})

/** What the person worked on last. */
export const OrgHomeRecent = z.discriminatedUnion('kind', [
  /** `document`: the one that they worked on last; null when nothing of theirs was in a document. */
  z.strictObject({ kind: z.literal('spec'), at: Timestamp, ...SpecFields, document: SpecPhaseSchema.nullable() }),
  z.strictObject({ kind: z.literal('agent'), at: Timestamp, studioProjectId: Id, name: Name }),
  z.strictObject({ kind: z.literal('chat'), at: Timestamp, title: Name, workspaceId: Id, sessionId: z.string().max(200).nullable(), runnerProjectId: z.string().max(200).nullable() }),
])

const Person = { userId: Id, person: Name }
/** What another member did in the last day: the last thing of each, on what the person may see. */
export const OrgHomeToday = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('approved'), at: Timestamp, ...Person, ...SpecFields, phase: SpecPhaseSchema }),
  z.strictObject({ kind: z.literal('started'), at: Timestamp, ...Person, ...SpecFields }),
  z.strictObject({ kind: z.literal('wrote'), at: Timestamp, ...Person, ...SpecFields }),
  z.strictObject({ kind: z.literal('commented'), at: Timestamp, ...Person, ...SpecFields }),
  z.strictObject({ kind: z.literal('released'), at: Timestamp, ...Person, studioProjectId: Id, name: Name }),
  z.strictObject({ kind: z.literal('changed_agent'), at: Timestamp, ...Person, studioProjectId: Id, name: Name }),
  z.strictObject({ kind: z.literal('joined'), at: Timestamp, ...Person }),
])

/** Which model answers: the organisation's own connection, the one Nexgile starts everybody with, or none yet. */
export const ORG_AI_MODELS = ['own', 'starter', 'none'] as const
export const OrgAiModel = z.enum(ORG_AI_MODELS)

/**
 * Who invited the person, in their first week: with what they were invited to see, until they have worked on it; without
 * it, until they have worked on anything. `mayWrite`: they can change it, not only read it.
 */
export const OrgHomeWelcome = z.strictObject({
  invitedBy: Name.nullable(),
  start: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('spec'), mayWrite: z.boolean(), ...SpecFields }),
    z.strictObject({ kind: z.literal('agent'), mayWrite: z.boolean(), studioProjectId: Id, name: Name }),
    z.strictObject({ kind: z.literal('document'), mayWrite: z.boolean(), ...ProjectFields, documentKind: SpecDocumentKindSchema, documentId: Id, docName: Name, name: Name }),
  ]).nullable(),
})

export const OrgHomeResponse = z.strictObject({
  /** Null for whoever was not invited lately. Absent from an older server. */
  welcome: OrgHomeWelcome.nullable().optional(),
  waiting: z.array(OrgHomeWaiting).max(ORG_HOME_LIMITS.waiting),
  waitingTotal: z.number().int().min(0),
  running: z.array(OrgHomeRun).max(ORG_HOME_LIMITS.running),
  recent: z.array(OrgHomeRecent).max(ORG_HOME_LIMITS.recent),
  today: z.array(OrgHomeToday).max(ORG_HOME_LIMITS.today),
  facts: z.strictObject({
    aiModel: OrgAiModel,
    repositories: z.number().int().min(0),
    /** What an agent may spend on a task when nobody says otherwise. */
    taskLimitUsd: z.number().positive(),
    /** Nobody entered a price for the model that a task uses unless somebody chooses another one: no limit in dollars stops it. */
    withoutPrice: z.boolean(),
    /** An owner or administrator who can help; null when the person is the only one. */
    helper: Name.nullable(),
  }),
  /** This person can ask the sources of the organisation for a number, without a workspace (Ask of the company map, USE-10). Left out where that is not so. */
  asks: z.literal(true).optional(),
})

/** What is set up in an organisation, for whoever can do it. */
export const OrgSetupResponse = z.strictObject({
  aiModel: OrgAiModel,
  people: z.strictObject({ members: z.number().int().min(1), invited: z.number().int().min(0) }),
  /** `not_in_plan`: the plan has no company sign-in. `domain`: a domain is confirmed, and people still sign in on their own. */
  signIn: z.enum(['not_in_plan', 'off', 'domain', 'on']),
  git: z.strictObject({ connections: z.number().int().min(0), repositories: z.number().int().min(0) }),
  limits: z.strictObject({
    /** Somebody has looked at the AI rules and saved them. */
    policySaved: z.boolean(),
    taskLimitUsd: z.number().positive(),
    dayLimitUsd: z.number().positive(),
    /** As in `facts`: neither of the two limits stops the usual model. */
    withoutPrice: z.boolean(),
  }),
  /** The steps that colleagues have now, or have the link to, and those that ended or were finished in the last days (`SETUP_HANDOVER_KEPT_DAYS`). */
  handovers: z.array(SetupHandover).max(SETUP_HANDOVERS_SHOWN),
})

export type OrgHome = z.infer<typeof OrgHomeResponse>
export type OrgHomeWaitingEntry = z.infer<typeof OrgHomeWaiting>
export type OrgHomeRunEntry = z.infer<typeof OrgHomeRun>
export type OrgHomeRecentEntry = z.infer<typeof OrgHomeRecent>
export type OrgHomeTodayEntry = z.infer<typeof OrgHomeToday>
export type OrgHomeWelcomeEntry = z.infer<typeof OrgHomeWelcome>
export type OrgSetup = z.infer<typeof OrgSetupResponse>

const OrgParams = z.strictObject({ orgId: Id })

export const HOME_ROUTES = {
  'orgs.home.get': defineRoute({
    id: 'orgs.home.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/home',
    params: OrgParams,
    response: OrgHomeResponse,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.setup.get': defineRoute({
    id: 'orgs.setup.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/setup',
    params: OrgParams,
    response: OrgSetupResponse,
    auth: 'session',
    scope: 'org',
  }),
} as const
