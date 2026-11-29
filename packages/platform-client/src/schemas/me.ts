/**
 * The signed-in person (PLT-03): who they are, the CSRF token of cookie mode, and their sessions. PLT-04 adds
 * `memberships` and `currentOrgId` to `me.get`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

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
})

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
} as const
