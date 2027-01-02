/**
 * CTL-3: roles that an organisation puts together itself (docs/cloud/roles.md), behind `cloud.own_roles`.
 *
 * GET    /api/v1/orgs/:orgId/roles                            roles.list         role.manage   token scope roles:write
 * POST   /api/v1/orgs/:orgId/roles                            roles.create       role.manage   token scope roles:write
 * PATCH  /api/v1/orgs/:orgId/roles/:roleId                    roles.update       role.manage   token scope roles:write
 * DELETE /api/v1/orgs/:orgId/roles/:roleId                    roles.delete       role.manage   token scope roles:write
 * GET    /api/v1/orgs/:orgId/roles/:roleId/holders            roles.holders      role.manage   token scope roles:write
 * POST   /api/v1/orgs/:orgId/roles/:roleId/holders            roles.give         role.manage   token scope roles:write
 * DELETE /api/v1/orgs/:orgId/roles/:roleId/holders/:grantId   roles.take         role.manage   token scope roles:write
 * GET    /api/v1/orgs/:orgId/roles/:roleId/candidates         roles.candidates   role.manage   a person only
 * GET    /api/v1/orgs/:orgId/members/:userId/rights           orgs.members.rights   org.read for oneself, role.manage for others
 *
 * A role adds its rights to what a person may do by their built-in role; several add up. Nobody gives a right that they do not have: 403
 * `forbidden` with `details: { reason: 'right_missing', rights }`. `expectedVersion` is the `version` that the page read: another one answers 409
 * `conflict` with `details: { reason: 'version_conflict', currentVersion }`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { RIGHT_IDS } from './rights.ts'
import { OrgRoleSchema } from './roles.ts'
import { OlderWorkspaces } from './workspaces.ts'

export const OWN_ROLE_LIMITS = {
  /** Roles of an organisation. */
  roles: 200,
  /** Signs of a name, and of what a role is for. */
  name: 200,
  description: 1000,
  /** Holders on a page, and how many get a role in one step. */
  page: 50,
  give: 100,
  /** What a search for somebody to give a role to finds. */
  found: 10,
} as const

/** The built-in roles as this page shows them: the four of `memberships.role`, and the two rights that a member of any role can have besides. */
export const BUILT_IN_ROLES = ['owner', 'admin', 'editor', 'viewer', 'auditor', 'studio_approver'] as const
export type BuiltInRole = (typeof BUILT_IN_ROLES)[number]
export const BuiltInRole = z.enum(BUILT_IN_ROLES)

export const RightIdSchema = z.enum(RIGHT_IDS as readonly [(typeof RIGHT_IDS)[number], ...(typeof RIGHT_IDS)[number][]])
const Rights = z.array(RightIdSchema).max(RIGHT_IDS.length)
/** Rights in an answer. A newer server can know more of them than whoever reads it, who leaves those out (`isRight`). */
export const GivenRights = z.array(z.string().max(100)).max(500)
const Version = z.number().int().min(1).max(2_147_483_647)
const Name = z.string().trim().min(1).max(OWN_ROLE_LIMITS.name).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** Line breaks are kept, every other control character is refused. */
const Description = z.string().trim().max(OWN_ROLE_LIMITS.description).refine((v) => isOneLine(v.replaceAll('\n', '')), { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const PersonName = z.strictObject({ id: Id, name: z.string().max(200) })

/** Who has a role: people themselves, groups, and service tokens; `reach` counts each person once, however they have it. */
const Holders = z.strictObject({ people: z.number().int().min(0), groups: z.number().int().min(0), tokens: z.number().int().min(0), reach: z.number().int().min(0) })

export const OwnRole = z.strictObject({
  id: Id,
  name: z.string().max(OWN_ROLE_LIMITS.name),
  description: z.string().max(OWN_ROLE_LIMITS.description),
  /** The name of the role that it was taken from; null: from nothing. */
  madeFrom: z.string().max(OWN_ROLE_LIMITS.name).nullable(),
  rights: GivenRights,
  /** Rights that came after the role was saved last. They are off. */
  newRights: GivenRights,
  version: Version,
  holders: Holders,
  createdBy: PersonName.nullable(),
  createdAt: Timestamp,
  updatedBy: PersonName.nullable(),
  updatedAt: Timestamp,
})
export type OwnRole = z.infer<typeof OwnRole>

export const OwnRoleList = z.strictObject({
  builtIn: z.array(z.strictObject({ id: BuiltInRole, rights: GivenRights, people: z.number().int().min(0) })).length(BUILT_IN_ROLES.length),
  /** By name. */
  own: z.array(OwnRole).max(OWN_ROLE_LIMITS.roles),
  /** The rights that whoever asks has, and so can give to others. */
  mine: GivenRights,
  limit: z.number().int().min(1),
  /** Workspaces in which an older version runs, whose agents do not ask for every right; none without an own role. Absent from a platform of before. */
  older: OlderWorkspaces.optional(),
})
export type OwnRoleList = z.infer<typeof OwnRoleList>

/** `person` and `token` by their ids; `group`: made in the organisation; `directory`: from the company's directory. */
export const ROLE_HOLDER_KINDS = ['person', 'group', 'directory', 'token'] as const
export type RoleHolderKind = (typeof ROLE_HOLDER_KINDS)[number]
export const RoleHolderKind = z.enum(ROLE_HOLDER_KINDS)

const Who = {
  kind: RoleHolderKind,
  id: Id,
  name: z.string().max(400),
  /** A person's address. */
  email: z.string().max(320).nullable(),
  /** The people of a group. */
  people: z.number().int().min(0).nullable(),
  /** The built-in role of a person or a token. */
  role: OrgRoleSchema.nullable(),
}
export const RoleHolder = z.strictObject({
  /** To take the role away; null for a built-in role, which is changed on the page of the people. */
  grantId: Id.nullable(),
  ...Who,
  by: PersonName.nullable(),
  at: Timestamp.nullable(),
})
export type RoleHolder = z.infer<typeof RoleHolder>
export const RoleHolders = z.strictObject({ items: z.array(RoleHolder).max(OWN_ROLE_LIMITS.page), total: z.number().int().min(0), nextOffset: z.number().int().min(1).nullable() })
export type RoleHolders = z.infer<typeof RoleHolders>

export const RoleCandidate = z.strictObject({
  ...Who,
  /** They have it already. */
  has: z.boolean(),
})
export type RoleCandidate = z.infer<typeof RoleCandidate>
export const RoleCandidates = z.strictObject({ found: z.array(RoleCandidate).max(OWN_ROLE_LIMITS.found), more: z.boolean() })

export const CreateRoleBody = z.strictObject({
  name: Name,
  description: Description.default(''),
  /** The role that its rights were taken from, for the page to say: a built-in one, or the id of an own one. */
  madeFrom: z.union([BuiltInRole, Id]).nullable().default(null),
  /** What a right takes along is added. */
  rights: Rights,
})
export const UpdateRoleBody = z
  .strictObject({ expectedVersion: Version, name: Name.optional(), description: Description.optional(), rights: Rights.optional() })
  .refine((b) => b.name !== undefined || b.description !== undefined || b.rights !== undefined, { message: 'needs name, description or rights' })

/** What those who have a deleted role get: nothing in its place, or another role. Without it a role that somebody has is not deleted (409 `role_in_use`). */
export const DeleteRoleQuery = z.strictObject({
  expectedVersion: z.coerce.number().int().min(1).max(2_147_483_647),
  instead: z.union([z.literal('nothing'), Id]).optional(),
})
export const GiveRoleBody = z.strictObject({
  to: z.array(z.strictObject({ kind: RoleHolderKind, id: Id })).min(1).max(OWN_ROLE_LIMITS.give),
  /**
   * For people: this role in place of what they have now. Their built-in role becomes Viewer, and the own roles that they have themselves (not through a
   * group) are taken away, in the same step.
   */
  only: z.boolean().default(false),
})
export const GiveRoleAnswer = z.strictObject({ given: z.number().int().min(0) })

/** Where a right comes from: the built-in role, what an administrator gave besides, an own role, or an own role through a group. */
export const MEMBER_RIGHT_SOURCES = ['role', 'auditor', 'studio_approver', 'own_role', 'group'] as const
const RightSource = z.strictObject({
  via: z.enum(MEMBER_RIGHT_SOURCES),
  /** The own role. */
  role: z.strictObject({ id: Id, name: z.string().max(OWN_ROLE_LIMITS.name) }).nullable(),
  /** The group that they are in. */
  group: z.strictObject({ id: Id, name: z.string().max(400), fromDirectory: z.boolean() }).nullable(),
})
export const MemberRights = z.strictObject({
  userId: Id,
  role: OrgRoleSchema,
  /** The own roles that count for them, by name, and how they have each. */
  roles: z.array(z.strictObject({ id: Id, name: z.string().max(OWN_ROLE_LIMITS.name), direct: z.boolean(), groups: z.array(z.string().max(400)).max(100) })).max(OWN_ROLE_LIMITS.roles),
  /** Every right that they have, in the order of the list, with everything that gives it. One that is not here they do not have. */
  rights: z.array(z.strictObject({ right: z.string().max(100), from: z.array(RightSource).min(1).max(1000) })).max(500),
})
export type MemberRights = z.infer<typeof MemberRights>

const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, roleId: Id })
const Search = z.string().trim().max(200).default('')
const token = { auth: 'session_or_token', scope: 'org', scopes: ['roles:write'] } as const

export const OWN_ROLE_ROUTES = {
  'roles.list': defineRoute({ id: 'roles.list', method: 'GET', path: '/api/v1/orgs/:orgId/roles', params: Org, response: OwnRoleList, ...token }),
  'roles.create': defineRoute({ id: 'roles.create', method: 'POST', path: '/api/v1/orgs/:orgId/roles', params: Org, body: CreateRoleBody, response: OwnRole, status: 201, idempotency: 'supported', ...token }),
  'roles.update': defineRoute({ id: 'roles.update', method: 'PATCH', path: '/api/v1/orgs/:orgId/roles/:roleId', params: One, body: UpdateRoleBody, response: OwnRole, ...token, idempotency: 'supported' }),
  'roles.delete': defineRoute({ id: 'roles.delete', method: 'DELETE', path: '/api/v1/orgs/:orgId/roles/:roleId', params: One, query: DeleteRoleQuery, response: z.undefined(), status: 204, ...token }),
  'roles.holders': defineRoute({
    id: 'roles.holders',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/roles/:roleId/holders',
    params: z.strictObject({ orgId: Id, roleId: z.union([BuiltInRole, Id]) }),
    query: z.strictObject({ q: Search, offset: z.coerce.number().int().min(0).max(1_000_000).default(0) }),
    response: RoleHolders,
    ...token,
  }),
  'roles.give': defineRoute({ id: 'roles.give', method: 'POST', path: '/api/v1/orgs/:orgId/roles/:roleId/holders', params: One, body: GiveRoleBody, response: GiveRoleAnswer, ...token, idempotency: 'supported' }),
  'roles.take': defineRoute({
    id: 'roles.take',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/roles/:roleId/holders/:grantId',
    params: z.strictObject({ orgId: Id, roleId: Id, grantId: Id }),
    response: z.undefined(),
    status: 204,
    ...token,
  }),
  'roles.candidates': defineRoute({
    id: 'roles.candidates',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/roles/:roleId/candidates',
    params: One,
    query: z.strictObject({ q: Search }),
    response: RoleCandidates,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.members.rights': defineRoute({
    id: 'orgs.members.rights',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/members/:userId/rights',
    params: z.strictObject({ orgId: Id, userId: Id }),
    response: MemberRights,
    auth: 'session',
    scope: 'org',
  }),
} as const
