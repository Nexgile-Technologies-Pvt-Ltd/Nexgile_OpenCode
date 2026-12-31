/**
 * Members of an organisation (PLT-04): list, change a role, remove, and leave (removing yourself).
 * Emails are shown only to owners and admins; an editor or viewer gets items without an `email` key.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, Timestamp } from './common.ts'
import { OrgRoleSchema, roleAllows, type OrgRole } from './roles.ts'
import { canWorkInWorkspaces } from './workspace-place.ts'

export const MemberItem = z.strictObject({
  userId: Id,
  displayName: z.string().max(200).nullable(),
  /** Only for owners and admins. */
  email: z.string().max(320).nullable().optional(),
  role: OrgRoleSchema,
  joinedAt: Timestamp,
  /** SGN-10: the last day of the membership, where one was set: it ends by itself. Only for owners and admins, and for oneself. */
  endsOn: z.iso.date().nullable().optional(),
  /**
   * The group of the organisation's identity provider that gave the role (#1147): the next sign-in through the provider sets it again. Absent
   * when somebody chose the role. Only for owners and admins, and for oneself.
   */
  roleGroup: z.string().max(256).optional(),
  /** Present when an administrator lets them approve in Studio, whatever their role (`STUDIO_APPROVER_ACTIONS`). */
  studioApprover: z.literal(true).optional(),
  /** Present when an administrator lets them read the audit log, whatever their role (`AUDITOR_ACTIONS`). */
  auditor: z.literal(true).optional(),
  /** CTL-3: the names of the organisation's own roles that count for them, by themselves or through a group, by name. Absent: none. */
  ownRoles: z.array(z.string().max(200)).max(200).optional(),
  /**
   * CTL-3: what their own roles add to their role where others give them work: they work in workspaces, on projects in Specs, lead all of
   * them as an Admin does, or ask databases. Absent: nothing (`canWorkIn`, `leadsSpecs` say what counts with the role).
   */
  worksIn: z.array(z.enum(['cowork', 'specs', 'all_specs', 'data'])).max(4).optional(),
  /**
   * Present once they deleted their account: they cannot sign in any more, and stay a member for the few days in which support can bring
   * the account back. Nothing can be given to them.
   */
  accountDeleted: z.literal(true).optional(),
})

type WhatTheyMay = { role: OrgRole; worksIn?: readonly ('cowork' | 'specs' | 'all_specs' | 'data')[] | undefined }
/** Whether somebody in the list of members can be given work there, or only look on: a Viewer can through an own role of the organisation. */
export const canWorkIn = (member: WhatTheyMay, where: 'cowork' | 'specs' | 'data'): boolean =>
  (where === 'cowork' ? canWorkInWorkspaces({ role: member.role }) : roleAllows(member.role, where === 'specs' ? 'specs.work' : 'data.ask')) || member.worksIn?.includes(where) === true
/** Whether they count as an Admin in every spec project. */
export const leadsSpecs = (member: WhatTheyMay): boolean => roleAllows(member.role, 'specs.manage') || member.worksIn?.includes('all_specs') === true

export const MembersQuery = z.strictObject({
  /** 1 to 100 members a page (50 by default), ordered by when they joined. */
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(512).optional(),
  /** Only members whose name has this text in it, without case or accents; for owners and admins, whose email has. */
  q: z.string().max(200).optional(),
  /** Only members with this role. */
  role: OrgRoleSchema.optional(),
})

export const MembersPage = Page(MemberItem)

export const MemberParams = z.strictObject({ orgId: Id, userId: Id })

/** SGN-10: a last day is at most this many days away. */
export const MEMBERSHIP_DAYS_MAX = 366

/**
 * `endsOn`: the last day of the membership, or null for none. `studioApprover`: whether they approve in Studio, and `auditor`:
 * whether they read the audit log, both whatever their role.
 */
export const UpdateMemberBody = z
  .strictObject({ role: OrgRoleSchema.optional(), endsOn: z.iso.date().nullable().optional(), studioApprover: z.boolean().optional(), auditor: z.boolean().optional() })
  .refine((b) => Object.values(b).some((value) => value !== undefined), { message: 'give a role, a last day or an extra right' })

export type Member = z.infer<typeof MemberItem>

export const MEMBER_ROUTES = {
  'orgs.members.list': defineRoute({
    id: 'orgs.members.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/members',
    params: z.strictObject({ orgId: Id }),
    query: MembersQuery,
    response: MembersPage,
    auth: 'session_or_token',
    scopes: ['org:read'],
    scope: 'org',
  }),
  'orgs.members.update': defineRoute({
    id: 'orgs.members.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/members/:userId',
    params: MemberParams,
    body: UpdateMemberBody,
    response: MemberItem,
    auth: 'session_or_token',
    scopes: ['members:write'],
    scope: 'org',
  }),
  'orgs.members.remove': defineRoute({
    id: 'orgs.members.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/members/:userId',
    params: MemberParams,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: ['members:write'],
    scope: 'org',
  }),
} as const
