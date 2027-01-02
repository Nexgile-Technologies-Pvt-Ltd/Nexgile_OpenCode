/**
 * Passing on what somebody looks after (SGN-9, docs/specs/handover.md): specs they wrote most of, work items, open
 * points, approval steps, automations that run as them, connections, workspaces and more, before and after they leave
 * the organisation.
 *
 * For the organisation's owners and admins (`member.remove`), over every project:
 *
 * GET    /api/v1/orgs/:orgId/handover                 handover.org.people     who left something nobody looks after
 * GET    /api/v1/orgs/:orgId/handover/:from           handover.org.things     what a person looks after, or left
 * POST   /api/v1/orgs/:orgId/handover/:from           handover.org.passOn     to one person or nobody, for each kind;
 *                                                                             `remove` also removes the member
 *
 * For the Owners and Admins of a project (`specs.members.manage`), in that project alone:
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/handover         handover.project.people
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/handover/:from   handover.project.things
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/handover/:from   handover.project.passOn
 *
 * For the person who was asked to look after a connection, which nobody gets without saying yes:
 *
 * GET    /api/v1/orgs/:orgId/handover-requests               handover.requests.list
 * POST   /api/v1/orgs/:orgId/handover-requests/:requestId    handover.requests.answer
 *
 * `:from` is a person's id, or `deleted`: what people left whose account is gone. `left=true` asks for what a person who
 * still is a member no longer looks after and nobody took yet; for anybody else there is nothing but that.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/**
 * The kinds of things, in the order they are shown. A module that adds something a person looks after adds its kind
 * here and its functions in `apps/platform-api/src/handover/kinds/`.
 */
export const HANDOVER_KINDS = [
  'project',
  'spec',
  'feature',
  'design',
  'work_item',
  'open_point',
  'assumption',
  'approval_step',
  'change_request',
  'review_request',
  /** Whom they stand in for while that person is away (SGN-8). `ref` is its last day. */
  'deputy',
  'demand',
  'term',
  'theme',
  'bug',
  'test_case',
  'test_run',
  'test_to_run',
  'urgent_fix',
  'difference',
  'parity_check',
  'cutover_step',
  'closing_point',
  'feature_retirement',
  'merge_row',
  'rule_check',
  /** A finding of the page Security (SCN-1). Its title is the name of the repository: not everybody who hands work on may see findings. */
  'code_finding',
  /** A source of the company map that they are responsible for (CMP-3). */
  'company_source',
  'security_contact',
  'request_contact',
  'saved_view',
  'automation',
  'approval_template',
  'standard',
  'standard_rule',
  /** What somebody answers for in Studio. `id` of an agent is `<project>:<agent>`; `ref` its project, or the platform on which it runs. */
  'studio_agent',
  'studio_outside_agent',
  'studio_skill',
  'studio_decision_table',
  'studio_test_set',
  'knowledge_file',
  'connection',
  'workspace',
] as const
export type HandoverKind = (typeof HANDOVER_KINDS)[number]
export const HandoverKindSchema = z.enum(HANDOVER_KINDS)

/** Kinds that run with a person's rights: the new person says yes first. */
export const HANDOVER_CONFIRMED_KINDS = ['automation', 'connection'] as const satisfies readonly HandoverKind[]

/** Why something stayed where it was. */
export const HANDOVER_REFUSALS = [
  /** The new person has no role on the project. */
  'no_role',
  /** Their role on the project is too low for it. */
  'role_too_low',
  /** Only an owner or admin of the organisation can look after it. */
  'not_org_admin',
  /** The view-only role of the organisation cannot. */
  'org_viewer',
  /** The approval policy does not let them approve. */
  'may_not_approve',
  /** Jira sets who has the work item: it changes in its ticket. */
  'set_in_tracker',
  /** A workspace changes hands only after its owner left. */
  'still_member',
  /** Only an Owner of the project, or an owner or admin of the organisation, gives it on. */
  'owners_only',
  /** It takes somebody: "nobody" is no answer for it. */
  'needs_somebody',
  /** Something of the thing itself refuses: a policy that would have too few people, tools the person may not use. */
  'refused',
] as const
export type HandoverRefusal = (typeof HANDOVER_REFUSALS)[number]

export const HANDOVER_LIMITS = {
  /** Things of one kind an answer names; `count` has them all. */
  shown: 20,
  /** Things of one kind passed on in one action. */
  perKind: 1000,
  /** People an answer lists. */
  people: 200,
} as const

const Person = z.strictObject({ userId: Id, name: z.string().nullable() })
const ProjectRef = z.strictObject({ id: Id, key: z.string(), name: z.string() })

export const HandoverPerson = z.strictObject({
  /** Null: the people whose account is gone, together. */
  userId: Id.nullable(),
  name: z.string().nullable(),
  count: z.number().int().min(1),
  /** Since when nobody looks after the oldest of it. */
  since: Timestamp,
})
export type HandoverPerson = z.output<typeof HandoverPerson>
export const HandoverPeople = z.strictObject({ items: z.array(HandoverPerson) })
export type HandoverPeople = z.output<typeof HandoverPeople>

export const HandoverThing = z.strictObject({
  id: z.string(),
  /** Null: the caller may not read it. */
  title: z.string().nullable(),
  /** How pages name it: `BIL-12`, `OP-3`, a spec's short name. Of a connection what it leads to: `ai`, `git:gitlab`, `knowledge:jira_cloud`. */
  ref: z.string().nullable(),
  project: ProjectRef.nullable(),
  /** Asked, and they did not answer yet. */
  asked: Person.nullable(),
})
export type HandoverThing = z.output<typeof HandoverThing>

export const HandoverGroup = z.strictObject({
  kind: HandoverKindSchema,
  count: z.number().int().min(1),
  /** The first ones, at most `HANDOVER_LIMITS.shown`. */
  items: z.array(HandoverThing),
  /** Whether "nobody" is an answer for it. */
  nobody: z.boolean(),
})
export type HandoverGroup = z.output<typeof HandoverGroup>

export const HandoverThings = z.strictObject({
  person: z.strictObject({ userId: Id.nullable(), name: z.string().nullable(), member: z.boolean() }),
  /** Only the kinds there is something of, in `HANDOVER_KINDS`' order. */
  groups: z.array(HandoverGroup),
})
export type HandoverThings = z.output<typeof HandoverThings>

export const PassOnBody = z
  .strictObject({
    groups: z.array(z.strictObject({ kind: HandoverKindSchema, to: Id.nullable() })).max(HANDOVER_KINDS.length),
    /** What nobody took yet of what a member gave away, instead of what they look after. */
    left: z.boolean().default(false),
    /**
     * Takes them out in the same action, of the organisation or of the project that is asked: what goes to nobody waits on the
     * home page of its project.
     */
    remove: z.boolean().default(false),
  })
  .refine((b) => !(b.left && b.remove), { path: ['remove'], message: 'does not go with left' })
  .refine((b) => new Set(b.groups.map((g) => g.kind)).size === b.groups.length, { path: ['groups'], message: 'names a kind twice' })
export type PassOnBody = z.output<typeof PassOnBody>

export const PassOnResult = z.strictObject({
  /** Things with a new person now. */
  passed: z.number().int(),
  /** Things that wait for the new person's yes. */
  asked: z.number().int(),
  /** Things on the home page of their project, for somebody to take. */
  nobody: z.number().int(),
  /** Things that stayed, and why. */
  stayed: z.array(z.strictObject({ kind: HandoverKindSchema, count: z.number().int().min(1), reason: z.enum(HANDOVER_REFUSALS), project: ProjectRef.nullable() })),
  /** More than one action takes: the same again passes on the rest. */
  more: z.boolean(),
  removed: z.boolean(),
})
export type PassOnResult = z.output<typeof PassOnResult>

export const HandoverRequest = z.strictObject({
  id: Id,
  kind: HandoverKindSchema,
  title: z.string().nullable(),
  /** As in `HandoverThing`: what a connection leads to. */
  ref: z.string().nullable().optional(),
  /** Who looked after it. */
  from: Person.nullable(),
  /** Who asks. */
  by: Person.nullable(),
  at: Timestamp,
})
export type HandoverRequest = z.output<typeof HandoverRequest>
export const HandoverRequests = z.strictObject({ items: z.array(HandoverRequest) })
export const AnswerHandoverBody = z.strictObject({ accept: z.boolean() })

/** `:from`: a person, or everybody whose account is gone. */
export const HANDOVER_DELETED = 'deleted'
const From = z.union([Id, z.literal(HANDOVER_DELETED)])
const Flag = z.union([z.boolean(), z.enum(['true', 'false'])]).transform((v) => v === true || v === 'true')
const ThingsQuery = z.strictObject({ left: Flag.default(false) })

const session = { auth: 'session', scope: 'org' } as const
const ORG = '/api/v1/orgs/:orgId/handover'
const PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId/handover'
const OrgParams = z.strictObject({ orgId: Id })
const OrgFromParams = OrgParams.extend({ from: From })
const ProjectParams = OrgParams.extend({ projectId: Id })
const ProjectFromParams = ProjectParams.extend({ from: From })
const RequestParams = OrgParams.extend({ requestId: Id })

export const HANDOVER_ROUTES = {
  'handover.org.people': defineRoute({ id: 'handover.org.people', method: 'GET', path: ORG, params: OrgParams, response: HandoverPeople, ...session }),
  'handover.org.things': defineRoute({ id: 'handover.org.things', method: 'GET', path: `${ORG}/:from`, params: OrgFromParams, query: ThingsQuery, response: HandoverThings, ...session }),
  'handover.org.passOn': defineRoute({ id: 'handover.org.passOn', method: 'POST', path: `${ORG}/:from`, params: OrgFromParams, body: PassOnBody, response: PassOnResult, idempotency: 'supported', ...session }),
  'handover.project.people': defineRoute({ id: 'handover.project.people', method: 'GET', path: PROJECT, params: ProjectParams, response: HandoverPeople, ...session }),
  'handover.project.things': defineRoute({ id: 'handover.project.things', method: 'GET', path: `${PROJECT}/:from`, params: ProjectFromParams, query: ThingsQuery, response: HandoverThings, ...session }),
  'handover.project.passOn': defineRoute({ id: 'handover.project.passOn', method: 'POST', path: `${PROJECT}/:from`, params: ProjectFromParams, body: PassOnBody, response: PassOnResult, idempotency: 'supported', ...session }),
  'handover.requests.list': defineRoute({ id: 'handover.requests.list', method: 'GET', path: '/api/v1/orgs/:orgId/handover-requests', params: OrgParams, response: HandoverRequests, ...session }),
  'handover.requests.answer': defineRoute({ id: 'handover.requests.answer', method: 'POST', path: '/api/v1/orgs/:orgId/handover-requests/:requestId', params: RequestParams, body: AnswerHandoverBody, response: z.undefined(), status: 204, ...session }),
} as const
