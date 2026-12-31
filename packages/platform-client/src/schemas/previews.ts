/**
 * Preview addresses (SHW-1, docs/cloud/previews.md): an app that runs in a workspace gets an address of its own,
 * `https://brave-otter-41.<preview domain>/`, which people of the organisation open after they signed in.
 *
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.create   the workspace's owner or an editor
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.list     everybody on the workspace's access list
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId   previews.end      the workspace's owner or an editor
 * POST   /api/v1/me/previews/open                                          previews.open     the signed-in person who came to an address
 *
 * The addresses themselves are answered by the previews door (apps/platform-api/src/modules/previews/door.ts), on a
 * domain that has nothing of the platform.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The longest age of an address, and the usual one, in days (`PLATFORM_PREVIEWS_DAYS` lowers both). */
export const PREVIEW_MAX_DAYS = 7
/** Addresses of one workspace at once. */
export const PREVIEWS_PER_WORKSPACE = 20

/** `org`: every member of the organisation. `workspace`: the people on the workspace's access list. */
export const PREVIEW_AUDIENCES = ['org', 'workspace'] as const
export type PreviewAudience = (typeof PREVIEW_AUDIENCES)[number]

/** Why an address does not work any more. `creator_left`: who made it may no longer change the workspace. */
export const PREVIEW_END_REASONS = ['person', 'expired', 'chat_deleted', 'workspace_deleted', 'creator_left'] as const
export type PreviewEndReason = (typeof PREVIEW_END_REASONS)[number]

/** The first part of an address: two words and a number. */
export const PREVIEW_NAME = /^[a-z]{2,20}-[a-z]{2,20}-[0-9]{2,6}$/
export const PreviewName = z.string().max(48).regex(PREVIEW_NAME, 'must be the name of a preview, such as brave-otter-41')

/** A path of the app with its query and fragment, as the visitor asked for it. */
export const PreviewPath = z.string().min(1).max(4_000).startsWith('/')

export const Preview = z.strictObject({
  id: Id,
  workspaceId: Id,
  name: z.string().max(48),
  url: z.string().max(400),
  port: z.number().int(),
  /** The chat whose app it is; null for the project's own Run. */
  sessionId: z.string().max(200).nullable(),
  /** The chat's name when the address was made. */
  title: z.string().max(200).nullable(),
  audience: z.enum(PREVIEW_AUDIENCES),
  /** The app gets each visitor's name, signed. */
  namesVisitors: z.boolean(),
  createdBy: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  endedAt: Timestamp.nullable(),
  endReason: z.enum(PREVIEW_END_REASONS).nullable(),
})
export type Preview = z.infer<typeof Preview>

export const CreatePreviewRequest = z.strictObject({
  /** The port the app listens on, 1024 to 65535. */
  port: z.number().int().min(1024).max(65_535),
  /** The chat it is shared from: its own app is meant before another one on the same port. */
  sessionId: z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, 'must be the id of a chat').optional(),
  audience: z.enum(PREVIEW_AUDIENCES).default('org'),
  namesVisitors: z.boolean().default(false),
  days: z.number().int().min(1).max(PREVIEW_MAX_DAYS).optional(),
})
export type CreatePreviewRequest = z.input<typeof CreatePreviewRequest>

export const PreviewResponse = z.strictObject({ preview: Preview })
export type PreviewResponse = z.infer<typeof PreviewResponse>

export const PreviewList = z.strictObject({ previews: z.array(Preview).max(PREVIEWS_PER_WORKSPACE) })
export type PreviewList = z.infer<typeof PreviewList>

export const OpenPreviewRequest = z.strictObject({
  name: PreviewName,
  path: PreviewPath.default('/'),
  /** The person read whose preview it is (the answer `first`) and goes on. */
  seen: z.boolean().default(false),
})
export type OpenPreviewRequest = z.input<typeof OpenPreviewRequest>

/** Whose preview it is, for somebody who may know. */
const Whose = { person: z.string().max(200).nullable(), organization: z.string().max(200) }

export const OpenPreviewResponse = z.discriminatedUnion('state', [
  /** Go there: the address has a code that works once, for a minute. */
  z.strictObject({ state: z.literal('open'), url: z.string().max(6_000) }),
  /** The first visit: say whose it is, then ask again with `seen`. */
  z.strictObject({ state: z.literal('first'), ...Whose, address: z.string().max(400), title: z.string().max(200).nullable(), namesVisitors: z.boolean() }),
  /** The person is in the organisation, and it was not shared with them. */
  z.strictObject({ state: z.literal('ask'), ...Whose }),
])
export type OpenPreviewResponse = z.infer<typeof OpenPreviewResponse>

const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })

export const PREVIEW_ROUTES = {
  /** The same app twice gives the same address: the one that is there. */
  'previews.create': defineRoute({
    id: 'previews.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/previews',
    params: WorkspaceParams,
    body: CreatePreviewRequest,
    response: PreviewResponse,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['workspaces:write'],
  }),
  /** The addresses that work now, the newest first. */
  'previews.list': defineRoute({
    id: 'previews.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/previews',
    params: WorkspaceParams,
    response: PreviewList,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['workspaces:read'],
  }),
  /** Ends it at once, for everybody who has it open too. Asked again, it answers the same. */
  'previews.end': defineRoute({
    id: 'previews.end',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId',
    params: z.strictObject({ orgId: Id, workspaceId: Id, previewId: Id }),
    response: PreviewResponse,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['workspaces:write'],
  }),
  /** 404 for a name that never was, one that ended, and one of an organisation that the person is not in: the same answer. */
  'previews.open': defineRoute({
    id: 'previews.open',
    method: 'POST',
    path: '/api/v1/me/previews/open',
    body: OpenPreviewRequest,
    response: OpenPreviewResponse,
    auth: 'session',
    scope: 'user',
  }),
} as const
