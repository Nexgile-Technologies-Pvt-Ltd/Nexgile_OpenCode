/**
 * A viewer asks for the role Editor, instead of being told to "ask an administrator" without a way to do it
 * (docs/cloud/organisations-and-roles.md#asking-for-the-role-editor).
 *
 * For the signed-in member:
 * GET  /api/v1/orgs/:orgId/role-request                     orgs.roleRequest.get
 * POST /api/v1/orgs/:orgId/role-request                     orgs.roleRequest.make
 *
 * For whoever may change roles (`member.role.update`):
 * GET  /api/v1/orgs/:orgId/role-requests                    orgs.roleRequests.list
 * POST /api/v1/orgs/:orgId/role-requests/:requestId/accept  orgs.roleRequests.accept
 * POST /api/v1/orgs/:orgId/role-requests/:requestId/decline orgs.roleRequests.decline
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'

const OrgParams = z.strictObject({ orgId: Id })
const RequestParams = z.strictObject({ orgId: Id, requestId: Id })

/** How long a request stays open when nobody decides on it. */
export const ROLE_REQUEST_DAYS = 30
/** How long after a declined request the person can ask again. */
export const ROLE_REQUEST_AGAIN_DAYS = 7
export const ROLE_REQUEST_NOTE_MAX = 500

/**
 * What the person can do now. `none`: they are an editor or more already. `group`: their role comes from this group of the
 * company's directory, which would take a role given here away again. `open`: they may ask. `waiting`: they asked `at`, and
 * nobody has decided. `declined`: an administrator declined `at`; they may ask again `from`.
 */
export const RoleAsk = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('none') }),
  z.strictObject({ state: z.literal('group'), group: z.string().max(256) }),
  z.strictObject({ state: z.literal('open') }),
  z.strictObject({ state: z.literal('waiting'), at: Timestamp }),
  z.strictObject({ state: z.literal('declined'), at: Timestamp, from: Timestamp }),
])
export type RoleAsk = z.infer<typeof RoleAsk>

export const RoleAskResponse = z.strictObject({
  ask: RoleAsk,
  /** The names of owners and administrators, who decide: a few of those who have one. */
  administrators: z.array(z.string().max(200)).max(3),
})
export type RoleAskResponse = z.infer<typeof RoleAskResponse>

/** A line to the administrators, such as what the person wants to work on. */
export const MakeRoleRequestBody = z.strictObject({ note: z.string().trim().min(1).max(ROLE_REQUEST_NOTE_MAX).optional() })

/** A viewer who asks for the role Editor. */
export const RoleRequest = z.strictObject({
  id: Id,
  userId: Id,
  email: z.string().max(320).nullable(),
  name: z.string().max(200).nullable(),
  note: z.string().max(ROLE_REQUEST_NOTE_MAX).nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
})
export type RoleRequest = z.infer<typeof RoleRequest>

export const ROLE_REQUEST_ROUTES = {
  'orgs.roleRequest.get': defineRoute({
    id: 'orgs.roleRequest.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/role-request',
    params: OrgParams,
    response: RoleAskResponse,
    auth: 'session',
    scope: 'org',
  }),
  /**
   * Asks; asking again while nobody has decided changes nothing. 409 `conflict` (`reason`: `not_needed` for an editor or
   * more, `role_from_group`, `declined` with `from`).
   */
  'orgs.roleRequest.make': defineRoute({
    id: 'orgs.roleRequest.make',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/role-request',
    params: OrgParams,
    body: MakeRoleRequestBody,
    response: RoleAskResponse,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  /** The open requests of people who are viewers now, the oldest first. */
  'orgs.roleRequests.list': defineRoute({
    id: 'orgs.roleRequests.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/role-requests',
    params: OrgParams,
    query: PageQuery,
    response: Page(RoleRequest),
    auth: 'session',
    scope: 'org',
  }),
  /**
   * The person is an editor from now on, and is told by email. 404 `not_found` for a request that is not open any more, or
   * of somebody who is no viewer any more; 409 `conflict` (`role_from_group`) when a group gives them their role by now.
   */
  'orgs.roleRequests.accept': defineRoute({
    id: 'orgs.roleRequests.accept',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/role-requests/:requestId/accept',
    params: RequestParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  /** The person sees that they were declined where they asked, and can ask again after 7 days. */
  'orgs.roleRequests.decline': defineRoute({
    id: 'orgs.roleRequests.decline',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/role-requests/:requestId/decline',
    params: RequestParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
