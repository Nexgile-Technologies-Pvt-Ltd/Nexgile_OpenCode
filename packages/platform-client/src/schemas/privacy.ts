/**
 * Data and privacy (OPS-07): deleting your account and restoring a deleted organisation. Deleting an organisation is
 * PLT-04's `DELETE /api/v1/orgs/:orgId` (schemas/orgs.ts), whose answer carries the deletion request.
 *
 * DELETE /api/v1/me                       me.delete       session, a sign-in within 5 minutes
 * POST   /api/v1/orgs/:orgId/restore      orgs.restore    owner, a sign-in within 5 minutes, before hardDeleteAfter
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { OrgParams } from './orgs.ts'

/** How long a deleted organisation or account can be restored before its data is deleted (OPS-07 step 2). */
export const DELETION_GRACE_DAYS = 7

export const DeleteMeResponse = z.strictObject({
  /** The deletion request; its tombstone (ids and times, no name or email) stays after the account is gone. */
  requestId: Id,
  /** When the deletion job deletes the account's data (within 30 days of the request at the latest). */
  hardDeleteAfter: Timestamp,
})

/** `details` of 409 `sole_owner`: the organisations the person is the only owner of, which have other members. */
export const SoleOwnerDetails = z.strictObject({
  orgs: z.array(z.strictObject({ id: Id, name: z.string().max(80) })).max(1000),
})

export const RestoreOrgResponse = z.strictObject({
  /** The organisation's id; it is usable again at once. */
  orgId: Id,
  /** The deletion request that was cancelled. */
  requestId: Id,
})

export type DeleteMe = z.infer<typeof DeleteMeResponse>
export type SoleOwner = z.infer<typeof SoleOwnerDetails>
export type RestoreOrg = z.infer<typeof RestoreOrgResponse>

export const PRIVACY_ROUTES = {
  'me.delete': defineRoute({
    id: 'me.delete',
    method: 'DELETE',
    path: '/api/v1/me',
    response: DeleteMeResponse,
    status: 202,
    auth: 'session',
    scope: 'user',
  }),
  'orgs.restore': defineRoute({
    id: 'orgs.restore',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/restore',
    params: OrgParams,
    response: RestoreOrgResponse,
    auth: 'session',
    scope: 'org',
  }),
} as const
