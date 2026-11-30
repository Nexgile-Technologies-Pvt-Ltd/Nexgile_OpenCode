/**
 * Stored objects (PLT-17 step 7): the generic routes around an upload a consumer started with its own route (for
 * example SAG-02's knowledge upload), and the storage usage of an organisation.
 *
 * POST /api/v1/orgs/:orgId/objects/:objectId/complete       objects.complete        the person who started the upload
 * GET  /api/v1/orgs/:orgId/objects/:objectId                objects.get             the object class's read rule
 * GET  /api/v1/orgs/:orgId/objects/:objectId/download-url   objects.downloadUrl     the object class's read rule
 * GET  /api/v1/me/objects/:objectId/download-url            me.objects.downloadUrl  the owner of a personal export
 * GET  /api/v1/orgs/:orgId/storage/usage                    storage.usage           owners and admins (usage.read)
 *
 * Anyone else gets 404. A download link is a signed URL of the storage service, valid a few minutes (24 hours for an
 * export); it always downloads as an attachment.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const OBJECT_STATES = ['pending', 'verifying', 'ready', 'rejected', 'deleting'] as const
export const ObjectStateSchema = z.enum(OBJECT_STATES)
export type ObjectStateName = z.infer<typeof ObjectStateSchema>

/** An object class name (`knowledge`, `export`, …; docs/cloud/object-storage.md). */
export const ObjectClassName = z.string().regex(/^[a-z_]{1,40}$/).max(40)

export const ObjectSummary = z.strictObject({
  id: Id,
  class: ObjectClassName,
  /** The person's file name, cleaned of paths and control characters. */
  fileName: z.string().max(255),
  contentType: z.string().max(255),
  sizeBytes: z.number().int().min(0),
  state: ObjectStateSchema,
  createdAt: Timestamp,
})
export type ObjectSummary = z.infer<typeof ObjectSummary>

export const ObjectCompleted = z.strictObject({ object: z.strictObject({ id: Id, state: ObjectStateSchema }) })

export const DownloadLink = z.strictObject({
  /** A signed URL of the storage service. */
  url: z.string().max(8192),
  expiresAt: Timestamp,
})
export type DownloadLink = z.infer<typeof DownloadLink>

export const StorageUsage = z.strictObject({
  /** Bytes that count toward the limit (pending, verifying and ready objects of classes that count). */
  bytes: z.number().int().min(0),
  /** `storage.bytes.max`; null: no limit. */
  limit: z.number().int().min(0).nullable(),
  /** Every class with pending, verifying or ready objects, counting toward the limit or not. */
  byClass: z.array(z.strictObject({ class: ObjectClassName, bytes: z.number().int().min(0), objects: z.number().int().min(0) })).max(100),
})
export type StorageUsage = z.infer<typeof StorageUsage>

const OrgObjectParams = z.strictObject({ orgId: Id, objectId: Id })

export const OBJECT_ROUTES = {
  'objects.complete': defineRoute({
    id: 'objects.complete',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/objects/:objectId/complete',
    params: OrgObjectParams,
    response: ObjectCompleted,
    auth: 'session_or_token',
    scope: 'org',
    idempotency: 'supported',
  }),
  'objects.get': defineRoute({
    id: 'objects.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/objects/:objectId',
    params: OrgObjectParams,
    response: ObjectSummary,
    auth: 'session_or_token',
    scope: 'org',
  }),
  'objects.downloadUrl': defineRoute({
    id: 'objects.downloadUrl',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/objects/:objectId/download-url',
    params: OrgObjectParams,
    response: DownloadLink,
    auth: 'session_or_token',
    scope: 'org',
  }),
  'me.objects.downloadUrl': defineRoute({
    id: 'me.objects.downloadUrl',
    method: 'GET',
    path: '/api/v1/me/objects/:objectId/download-url',
    params: z.strictObject({ objectId: Id }),
    response: DownloadLink,
    auth: 'session_or_token',
    scope: 'user',
  }),
  'storage.usage': defineRoute({
    id: 'storage.usage',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/storage/usage',
    params: z.strictObject({ orgId: Id }),
    response: StorageUsage,
    auth: 'session_or_token',
    scope: 'org',
  }),
} as const
