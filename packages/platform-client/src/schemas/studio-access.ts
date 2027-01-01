/**
 * Who may see and change a project of Studio (ORG-1, docs/agents/project-members.md). A project is for everybody in the organisation, whose
 * role then says what they may do in it, or only for the people and groups that its members page names. A right on a project never gives
 * more than the role in the organisation does. For everybody else a project of some people does not exist: 404, and no list, count or
 * message names it.
 *
 * Groups come from the company's directory, or an Owner or Admin makes them here. Owners and Admins can find each project that is shut to
 * them and let themselves in, with a reason: the project then says so, and whoever manages it is told.
 *
 * Under /api/v1/orgs/:orgId/studio:
 *
 * GET    /projects/:projectId/access                     studio.access.get             studio.project.view
 * PUT    /projects/:projectId/access                     studio.access.open            studio.project.share
 * GET    /projects/:projectId/access/find                studio.access.find            studio.project.share
 * POST   /projects/:projectId/access/people              studio.access.add             studio.project.share
 * PATCH  /projects/:projectId/access/people/:entryId     studio.access.change          studio.project.share
 * DELETE /projects/:projectId/access/people/:entryId     studio.access.remove          studio.project.share
 * GET    /access                                         studio.access.settings        studio.project.view
 * PATCH  /access                                         studio.access.updateSettings  studio.people.manage
 * GET    /access/shut                                    studio.access.shut            studio.people.manage
 * POST   /access/shut/:projectId                         studio.access.letIn           studio.people.manage
 * GET    /groups                                         studio.groups.list            studio.people.manage
 * POST   /groups                                         studio.groups.create          studio.people.manage
 * GET    /groups/:groupId                                studio.groups.get             studio.people.manage
 * GET    /groups/:groupId/find                           studio.groups.find            studio.people.manage
 * PATCH  /groups/:groupId                                studio.groups.update          studio.people.manage
 * DELETE /groups/:groupId                                studio.groups.delete          studio.people.manage
 * PUT    /groups/:groupId/people/:userId                 studio.groups.add             studio.people.manage
 * DELETE /groups/:groupId/people/:userId                 studio.groups.remove          studio.people.manage
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { OrgRoleSchema } from './roles.ts'
import { STUDIO_PROJECT_ACCESS, STUDIO_PROJECT_RIGHTS, StudioPerson, StudioProject } from './studio-projects.ts'
import { studioPeople } from './studio-rights.ts'

export const STUDIO_ACCESS_LIMITS = {
  /** People and groups that one project names. */
  entries: 1_000,
  /** Groups that an organisation makes, and people in one of them. */
  groups: 500,
  groupPeople: 5_000,
  groupName: 100,
  groupDescription: 500,
  /** The record of the organisation keeps it, whose texts are at most this long. */
  reason: 200,
  query: 200,
  /** People and groups that one search answers with. */
  found: 20,
  /** Entries of a list that one answer has. */
  page: 100,
} as const
const L = STUDIO_ACCESS_LIMITS

const Count = z.number().int().min(0)
const line = (max: number) =>
  z
    .string()
    // two groups with the same letters in their names would look the same
    .normalize('NFC')
    .trim()
    .max(max)
    .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
    .refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

/** Somebody, or a group, that a project can name. A group's `people` are those of its members who are in the organisation. */
export const StudioAccessWho = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('person'), id: Id, name: z.string(), email: z.string(), role: OrgRoleSchema }),
  z.strictObject({ kind: z.literal('group'), id: Id, name: z.string(), people: Count }),
  z.strictObject({ kind: z.literal('directory'), id: Id, name: z.string(), people: Count }),
])
export type StudioAccessWho = z.infer<typeof StudioAccessWho>

/** How an entry came to be: the person made the project, somebody added it, or an Owner or Admin let themselves in. */
export const STUDIO_ACCESS_HOW = ['made', 'added', 'took'] as const

export const StudioAccessEntry = z.strictObject({
  id: Id,
  who: StudioAccessWho,
  may: z.enum(STUDIO_PROJECT_RIGHTS),
  /** What of it the role of the person does not allow. Empty for a group: it depends on who is in it. */
  roleForbids: z.array(z.enum(STUDIO_PROJECT_RIGHTS)),
  how: z.enum(STUDIO_ACCESS_HOW),
  /** Why an Owner or Admin let themselves in. */
  reason: z.string().nullable(),
  by: StudioPerson.nullable(),
  at: Timestamp,
})
export type StudioAccessEntry = z.infer<typeof StudioAccessEntry>

export const StudioProjectAccess = z.strictObject({
  access: z.enum(STUDIO_PROJECT_ACCESS),
  /** Whoever manages the project first, then by name. */
  entries: z.array(StudioAccessEntry),
  /** Whether the person may change anything here. */
  mayManage: z.boolean(),
  /** Where others can still see something of the project when it is shut: the repository that it is connected with, and the app store. */
  elsewhere: z.strictObject({ repository: z.string().nullable(), store: z.boolean() }),
  limit: Count,
})
export type StudioProjectAccess = z.infer<typeof StudioProjectAccess>

/** Why somebody gives or takes a right. It is never needed, and stays in the audit log. */
export const StudioRightWhy = line(L.reason).min(1).optional()
/** What a request without other fields can say. */
export const StudioRightWhyOnly = z.strictObject({ reason: StudioRightWhy }).optional()

/** `was`: what the person saw. 409 `changed_meanwhile` when it is not so any more. */
export const StudioAccessOpen = z.strictObject({ access: z.enum(STUDIO_PROJECT_ACCESS), was: z.enum(STUDIO_PROJECT_ACCESS), reason: StudioRightWhy })
export type StudioAccessOpen = z.input<typeof StudioAccessOpen>

export const STUDIO_ACCESS_KINDS = ['person', 'group', 'directory'] as const
export const StudioAccessAdd = z.strictObject({ kind: z.enum(STUDIO_ACCESS_KINDS), id: Id, may: z.enum(STUDIO_PROJECT_RIGHTS), reason: StudioRightWhy })
export type StudioAccessAdd = z.input<typeof StudioAccessAdd>
export const StudioAccessChange = z.strictObject({ may: z.enum(STUDIO_PROJECT_RIGHTS), was: z.enum(STUDIO_PROJECT_RIGHTS), reason: StudioRightWhy })
export type StudioAccessChange = z.input<typeof StudioAccessChange>

export const StudioAccessFindQuery = z.strictObject({ q: z.string().trim().max(L.query).default('') })
export const StudioAccessFound = z.strictObject({
  /** `may`: what it may on the project already, by an entry of its own. */
  found: z.array(z.strictObject({ who: StudioAccessWho, may: z.enum(STUDIO_PROJECT_RIGHTS).nullable() })).max(L.found),
  more: z.boolean(),
})
export type StudioAccessFound = z.infer<typeof StudioAccessFound>

export const StudioAccessSettings = z.strictObject({ newProjects: z.enum(STUDIO_PROJECT_ACCESS) })
export type StudioAccessSettings = z.infer<typeof StudioAccessSettings>

const PageQuery = { q: z.string().trim().max(L.query).default(''), offset: z.coerce.number().int().min(0).max(100_000).default(0) }

/** A project that is shut to the Owner or Admin who asks. */
export const StudioShutProject = z.strictObject({
  id: Id,
  title: z.string(),
  /** Who manages it: people and groups by name. Nobody: they have all left. */
  managers: z.array(z.string()),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  deletedAt: Timestamp.nullable(),
})
export type StudioShutProject = z.infer<typeof StudioShutProject>
export const StudioShutProjects = z.strictObject({ projects: z.array(StudioShutProject).max(L.page), total: Count })
export type StudioShutProjects = z.infer<typeof StudioShutProjects>
export const StudioLetIn = z.strictObject({ may: z.enum(STUDIO_PROJECT_RIGHTS), reason: line(L.reason).min(1) })
export type StudioLetIn = z.input<typeof StudioLetIn>

export const StudioGroup = z.strictObject({
  id: Id,
  /** From the company's directory: only the directory changes it. */
  fromDirectory: z.boolean(),
  name: z.string(),
  description: z.string(),
  people: Count,
  /** Projects that name it. */
  projects: Count,
  /** Business units of Studio that it is in. What is counted here and below goes with the group when it is deleted. */
  units: Count,
  /** Budgets that it has, own roles that it holds, sets of rules that hold for it, and chats that are shared with it at this moment. */
  budgets: Count,
  roles: Count,
  ruleSets: Count,
  chats: Count,
  createdAt: Timestamp,
})
export type StudioGroup = z.infer<typeof StudioGroup>
export const StudioGroupList = z.strictObject({ groups: z.array(StudioGroup).max(L.page), total: Count, limit: Count })
export type StudioGroupList = z.infer<typeof StudioGroupList>
export const StudioGroupPerson = z.strictObject({ id: Id, name: z.string(), email: z.string(), role: OrgRoleSchema, by: StudioPerson.nullable(), at: Timestamp.nullable() })
export type StudioGroupPerson = z.infer<typeof StudioGroupPerson>
export const StudioGroupDetail = z.strictObject({ group: StudioGroup, people: z.array(StudioGroupPerson).max(L.page), total: Count })
export type StudioGroupDetail = z.infer<typeof StudioGroupDetail>
/** People of the organisation whom a search finds, for a group: whether they are in it already. */
export const StudioGroupFound = z.strictObject({ found: z.array(z.strictObject({ who: StudioAccessWho, isIn: z.boolean() })).max(L.found), more: z.boolean() })
export type StudioGroupFound = z.infer<typeof StudioGroupFound>
export const StudioGroupNew = z.strictObject({ name: line(L.groupName).min(1), description: line(L.groupDescription).default('') })
export type StudioGroupNew = z.input<typeof StudioGroupNew>
export const StudioGroupChange = z
  .strictObject({
    name: line(L.groupName).min(1).optional(), description: line(L.groupDescription).optional(),
    /** What the person saw of what they change. When somebody else has changed it since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    was: z.strictObject({ name: z.string().max(L.groupName).optional(), description: z.string().max(L.groupDescription).optional() }).optional(),
  })
  .refine((body) => body.name !== undefined || body.description !== undefined, 'needs a name or a description')
export type StudioGroupChange = z.input<typeof StudioGroupChange>

const STUDIO = '/api/v1/orgs/:orgId/studio'
const OF_PROJECT = `${STUDIO}/projects/:projectId/access` as const
const ENTRY = `${OF_PROJECT}/people/:entryId` as const
const SHUT = `${STUDIO}/access/shut` as const
const GROUPS = `${STUDIO}/groups` as const
const GROUP = `${GROUPS}/:groupId` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofEntry = z.strictObject({ orgId: Id, projectId: Id, entryId: Id })
const ofGroup = z.strictObject({ orgId: Id, groupId: Id })
const inGroup = z.strictObject({ orgId: Id, groupId: Id, userId: Id })

export const STUDIO_ACCESS_ROUTES = {
  'studio.access.get': defineRoute({ ...studioPeople('members'), id: 'studio.access.get', method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioProjectAccess }),
  'studio.access.open': defineRoute({ ...studioPeople('members'), id: 'studio.access.open', method: 'PUT', repeatable: true, path: OF_PROJECT, params: ofProject, body: StudioAccessOpen, response: StudioProjectAccess }),
  'studio.access.find': defineRoute({ ...studioPeople('members'), id: 'studio.access.find', method: 'GET', path: `${OF_PROJECT}/find`, params: ofProject, query: StudioAccessFindQuery, response: StudioAccessFound }),
  'studio.access.add': defineRoute({ ...studioPeople('members'), id: 'studio.access.add', method: 'POST', path: `${OF_PROJECT}/people`, params: ofProject, body: StudioAccessAdd, response: StudioProjectAccess, idempotency: 'supported' }),
  'studio.access.change': defineRoute({ ...studioPeople('members'), id: 'studio.access.change', method: 'PATCH', repeatable: true, path: ENTRY, params: ofEntry, body: StudioAccessChange, response: StudioProjectAccess }),
  'studio.access.remove': defineRoute({ ...studioPeople('members'), id: 'studio.access.remove', method: 'DELETE', repeatable: true, path: ENTRY, params: ofEntry, body: StudioRightWhyOnly, response: z.undefined(), status: 204 }),
  'studio.access.settings': defineRoute({ ...studioPeople('members'), id: 'studio.access.settings', method: 'GET', path: `${STUDIO}/access`, params: ofOrg, response: StudioAccessSettings }),
  'studio.access.updateSettings': defineRoute({ ...studioPeople('members'), id: 'studio.access.updateSettings', method: 'PATCH', repeatable: true, path: `${STUDIO}/access`, params: ofOrg, body: StudioAccessSettings, response: StudioAccessSettings }),
  'studio.access.shut': defineRoute({ ...studioPeople('members'), id: 'studio.access.shut', method: 'GET', path: SHUT, params: ofOrg, query: z.strictObject(PageQuery), response: StudioShutProjects }),
  'studio.access.letIn': defineRoute({ ...studioPeople('members'), id: 'studio.access.letIn', method: 'POST', path: `${SHUT}/:projectId`, params: ofProject, body: StudioLetIn, response: StudioProject, idempotency: 'supported' }),
  'studio.groups.list': defineRoute({ ...studioPeople('members'), id: 'studio.groups.list', method: 'GET', path: GROUPS, params: ofOrg, query: z.strictObject(PageQuery), response: StudioGroupList }),
  'studio.groups.create': defineRoute({ ...studioPeople('members'), id: 'studio.groups.create', method: 'POST', path: GROUPS, params: ofOrg, body: StudioGroupNew, response: StudioGroupDetail, status: 201, idempotency: 'supported' }),
  'studio.groups.get': defineRoute({ ...studioPeople('members'), id: 'studio.groups.get', method: 'GET', path: GROUP, params: ofGroup, query: z.strictObject(PageQuery), response: StudioGroupDetail }),
  'studio.groups.find': defineRoute({ ...studioPeople('members'), id: 'studio.groups.find', method: 'GET', path: `${GROUP}/find`, params: ofGroup, query: StudioAccessFindQuery, response: StudioGroupFound }),
  'studio.groups.update': defineRoute({ ...studioPeople('members'), id: 'studio.groups.update', method: 'PATCH', repeatable: true, path: GROUP, params: ofGroup, body: StudioGroupChange, response: StudioGroup }),
  'studio.groups.delete': defineRoute({ ...studioPeople('members'), id: 'studio.groups.delete', method: 'DELETE', repeatable: true, path: GROUP, params: ofGroup, body: StudioRightWhyOnly, response: z.undefined(), status: 204 }),
  'studio.groups.add': defineRoute({ ...studioPeople('members'), id: 'studio.groups.add', method: 'PUT', repeatable: true, path: `${GROUP}/people/:userId`, params: inGroup, body: StudioRightWhyOnly, response: StudioGroup }),
  'studio.groups.remove': defineRoute({ ...studioPeople('members'), id: 'studio.groups.remove', method: 'DELETE', repeatable: true, path: `${GROUP}/people/:userId`, params: inGroup, body: StudioRightWhyOnly, response: z.undefined(), status: 204 }),
} as const
