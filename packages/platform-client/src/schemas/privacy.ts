/**
 * Data and privacy (OPS-07): deleting your account and restoring a deleted organisation. Deleting an organisation is
 * PLT-04's `DELETE /api/v1/orgs/:orgId` (schemas/orgs.ts), whose answer carries the deletion request.
 *
 * DELETE /api/v1/me                       me.delete       session, a sign-in within 5 minutes
 * POST   /api/v1/orgs/:orgId/restore      orgs.restore    owner, a sign-in within 5 minutes, before hardDeleteAfter
 *
 * Exports (OPS-07 step 5): an archive of an organisation's data (owners and admins, 5 a day per organisation) or of
 * a person's own data across their organisations. Each is built by the `privacy.export` job; its download link is
 * issued only to the person who asked, and the archive is deleted 7 days after it was made.
 *
 * POST   /api/v1/orgs/:orgId/exports             orgs.exports.create   org.export (owner, admin)
 * GET    /api/v1/orgs/:orgId/exports             orgs.exports.list     org.export
 * GET    /api/v1/orgs/:orgId/exports/:exportId   orgs.exports.get      org.export
 * POST   /api/v1/me/export                       me.export.create      session
 * GET    /api/v1/me/export                       me.export.list        session
 * GET    /api/v1/me/export/:exportId             me.export.get         session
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

export const EXPORT_KINDS = ['org', 'personal'] as const
/** `expired`: the archive was deleted 7 days after it was made. */
export const EXPORT_STATUSES = ['queued', 'running', 'ready', 'failed', 'expired'] as const
/** How long an export's archive is kept (PLT-17's `export` and `personal_export` classes). */
export const EXPORT_RETENTION_DAYS = 7
/** Exports an organisation may start in 24 hours (the route's rate limit). */
export const ORG_EXPORTS_PER_DAY = 5
/** Personal exports a person may start in 24 hours. */
export const PERSONAL_EXPORTS_PER_DAY = 5

export const CreateExportResponse = z.strictObject({ exportId: Id })

export const DataExportSchema = z.strictObject({
  exportId: Id,
  kind: z.enum(EXPORT_KINDS),
  status: z.enum(EXPORT_STATUSES),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
  /** Whether the caller asked for it: only they get `url`. */
  requestedByMe: z.boolean(),
  /**
   * `ready`, for the person who asked (`GET` of one export only): the download link of the archive (a zip file), valid
   * for 24 hours, until `urlExpiresAt`. PLT-17's download-url route of the object gives a new one.
   */
  url: z.url().max(8192).optional(),
  urlExpiresAt: Timestamp.optional(),
  /** `ready`: the archive's object (PLT-17), for `objects.downloadUrl` or `me.objects.downloadUrl`. */
  objectId: Id.optional(),
  /** `ready`: the archive's file name (`nexgile-export-<org-slug>-<yyyy-mm-dd>.zip`). */
  fileName: z.string().max(255).optional(),
  /** `ready`: when the archive is deleted; `expired`: when it was. */
  expiresAt: Timestamp.optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  /** `ready`: what the archive holds, by part, as its `manifest.json` says. */
  counts: z.record(z.string().max(64), z.number().int().nonnegative()).optional(),
  /** `failed`: why, in a few words (never a secret). */
  error: z.string().max(500).optional(),
})

export const ExportListResponse = z.strictObject({ exports: z.array(DataExportSchema).max(50) })

export const OrgExportParams = z.strictObject({ orgId: Id, exportId: Id })
export const MyExportParams = z.strictObject({ exportId: Id })

export type DataExport = z.infer<typeof DataExportSchema>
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
    idempotency: 'supported',
  }),
  'orgs.exports.create': defineRoute({
    id: 'orgs.exports.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/exports',
    params: OrgParams,
    response: CreateExportResponse,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'orgs.exports.list': defineRoute({
    id: 'orgs.exports.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/exports',
    params: OrgParams,
    response: ExportListResponse,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.exports.get': defineRoute({
    id: 'orgs.exports.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/exports/:exportId',
    params: OrgExportParams,
    response: DataExportSchema,
    auth: 'session',
    scope: 'org',
  }),
  'me.export.create': defineRoute({
    id: 'me.export.create',
    method: 'POST',
    path: '/api/v1/me/export',
    response: CreateExportResponse,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'user',
  }),
  'me.export.list': defineRoute({
    id: 'me.export.list',
    method: 'GET',
    path: '/api/v1/me/export',
    response: ExportListResponse,
    auth: 'session',
    scope: 'user',
  }),
  'me.export.get': defineRoute({
    id: 'me.export.get',
    method: 'GET',
    path: '/api/v1/me/export/:exportId',
    params: MyExportParams,
    response: DataExportSchema,
    auth: 'session',
    scope: 'user',
  }),
} as const
