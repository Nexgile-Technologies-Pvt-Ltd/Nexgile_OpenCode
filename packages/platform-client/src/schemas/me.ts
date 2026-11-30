/**
 * The signed-in person (PLT-03): who they are, the CSRF token of cookie mode, and their sessions; their
 * organisations and the session's current organisation (PLT-04).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Slug, Timestamp } from './common.ts'
import { OrgRoleSchema } from './roles.ts'

export const MembershipItem = z.strictObject({
  orgId: Id,
  slug: Slug,
  name: z.string().max(80),
  role: OrgRoleSchema,
  /** Present while an operator has suspended the organisation (OPS-13): its routes answer 403 `org_suspended`. */
  suspended: z.literal(true).optional(),
})

export const MeResponse = z.strictObject({
  user: z.strictObject({
    id: Id,
    email: z.string().max(320).nullable(),
    emailVerified: z.boolean(),
    displayName: z.string().max(200).nullable(),
  }),
  /** Send it as `X-CSRF-Token` on POST, PUT, PATCH and DELETE in cookie mode. New at every sign-in. */
  csrfToken: z.string().min(1).max(512),
  session: z.strictObject({
    id: Id,
    createdAt: Timestamp,
    /** When the session ends if it is not used before then (the idle limit, never past the absolute limit). */
    expiresAt: Timestamp,
  }),
  /** The person's organisations, by name (PLT-04). */
  memberships: z.array(MembershipItem).max(1000),
  /** The organisation this session last chose (`PUT /api/v1/me/current-org`), or null. */
  currentOrgId: Id.nullable(),
})

export const CurrentOrgBody = z.strictObject({ orgId: Id })
export const CurrentOrgResponse = z.strictObject({ currentOrgId: Id })

export const SessionItem = z.strictObject({
  id: Id,
  createdAt: Timestamp,
  lastSeenAt: Timestamp,
  userAgent: z.string().max(512).nullable(),
  /** The network the session was started from: a /24 for IPv4, a /48 for IPv6; never the full address. */
  ipPrefix: z.string().max(64).nullable(),
  /** The session of this request. */
  current: z.boolean(),
})

export const SessionsResponse = z.strictObject({
  /** The person's active sessions, most recently used first (at most 100). */
  items: z.array(SessionItem).max(100),
})

export const SessionParams = z.strictObject({ sessionId: Id })

export const RevokeOthersResponse = z.strictObject({
  /** How many other active sessions were ended. */
  revoked: z.number().int().min(0),
})

export type Me = z.infer<typeof MeResponse>
export type SessionListItem = z.infer<typeof SessionItem>
export type Membership = z.infer<typeof MembershipItem>

export const ME_ROUTES = {
  'me.get': defineRoute({
    id: 'me.get',
    method: 'GET',
    path: '/api/v1/me',
    response: MeResponse,
    auth: 'session',
    scope: 'user',
  }),
  'me.sessions.list': defineRoute({
    id: 'me.sessions.list',
    method: 'GET',
    path: '/api/v1/me/sessions',
    response: SessionsResponse,
    auth: 'session',
    scope: 'user',
  }),
  'me.sessions.revoke': defineRoute({
    id: 'me.sessions.revoke',
    method: 'DELETE',
    path: '/api/v1/me/sessions/:sessionId',
    params: SessionParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'user',
  }),
  'me.sessions.revokeOthers': defineRoute({
    id: 'me.sessions.revokeOthers',
    method: 'POST',
    path: '/api/v1/me/sessions/revoke-others',
    response: RevokeOthersResponse,
    auth: 'session',
    scope: 'user',
  }),
  'me.currentOrg.set': defineRoute({
    id: 'me.currentOrg.set',
    method: 'PUT',
    path: '/api/v1/me/current-org',
    body: CurrentOrgBody,
    response: CurrentOrgResponse,
    auth: 'session',
    scope: 'user',
  }),
} as const
