/**
 * Preview addresses (SHW-1 and SHW-2, docs/cloud/previews.md): an app that runs in a workspace gets an address of its own,
 * `https://brave-otter-41.<preview domain>/`, which the people whom it was shared with open.
 *
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.create     the workspace's owner or an editor
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.list       everybody on the workspace's access list
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/apps         previews.apps       the same: the apps that run now
 * PATCH  /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId   previews.update     the workspace's owner or an editor
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId   previews.end        the same
 * GET    /api/v1/orgs/:orgId/previews                                      previews.listAll    administrators: every open one
 * POST   /api/v1/orgs/:orgId/previews/end                                  previews.endMany    the same
 * GET    /api/v1/orgs/:orgId/preview-rules                                 previews.rules      the same: who may share with whom, and for how long
 * PUT    /api/v1/orgs/:orgId/preview-rules                                 previews.saveRules  the same
 * POST   /api/v1/me/previews/open                                          previews.open       the signed-in person who came to an address
 * POST   /api/v1/previews/unlock                                           previews.unlock     somebody without an account, with the password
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

/** People whom one address names. */
export const PREVIEW_PEOPLE_MAX = 50

/**
 * Who opens it, from few to many. The people on the workspace's access list always do, and each wider one adds to them: `people`: whom the address
 * names, in the organisation. `org`: every member. `public`: whoever has the address and its password, without an account.
 */
export const PREVIEW_AUDIENCES = ['workspace', 'people', 'org', 'public'] as const
export type PreviewAudience = (typeof PREVIEW_AUDIENCES)[number]

/** How far somebody may share: that far and every narrower one. */
export const PREVIEW_REACHES = ['nobody', ...PREVIEW_AUDIENCES] as const
export type PreviewReach = (typeof PREVIEW_REACHES)[number]

/** Whom somebody may share with who may go as far as `reach`. */
export const audiencesWithin = (reach: PreviewReach): PreviewAudience[] => PREVIEW_AUDIENCES.slice(0, PREVIEW_REACHES.indexOf(reach))

/** Of an address without an account in front: whoever has it can try. */
export const PREVIEW_PASSWORD_MIN = 10
export const PreviewPassword = z.string().min(PREVIEW_PASSWORD_MIN).max(200)

/** Why an address does not work any more. `creator_left`: who made it may no longer change the workspace. `rules`: the organisation's rules do not allow it any more. */
export const PREVIEW_END_REASONS = ['person', 'expired', 'chat_deleted', 'workspace_deleted', 'creator_left', 'rules'] as const
export type PreviewEndReason = (typeof PREVIEW_END_REASONS)[number]

/** The first part of an address: two words and a number. */
export const PREVIEW_NAME = /^[a-z]{2,20}-[a-z]{2,20}-[0-9]{2,6}$/
export const PreviewName = z.string().max(48).regex(PREVIEW_NAME, 'must be the name of a preview, such as brave-otter-41')

/** A path of the app with its query and fragment, as the visitor asked for it. */
export const PreviewPath = z.string().min(1).max(4_000).startsWith('/')

const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })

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
  /** The branch it showed when it was shared. */
  branch: z.string().max(300).nullable(),
  audience: z.enum(PREVIEW_AUDIENCES),
  /** With `people`: whom. */
  people: z.array(Person).max(PREVIEW_PEOPLE_MAX),
  /** The app gets each visitor's name, signed. */
  namesVisitors: z.boolean(),
  /** The address stands in the text of the thread's pull request. */
  inPullRequest: z.boolean(),
  createdBy: Person.nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  endedAt: Timestamp.nullable(),
  endReason: z.enum(PREVIEW_END_REASONS).nullable(),
  /** Counts its changes: who changes it says which one they saw. */
  revision: z.number().int(),
})
export type Preview = z.infer<typeof Preview>

export const CreatePreviewRequest = z.strictObject({
  /** The port the app listens on, 1024 to 65535. */
  port: z.number().int().min(1024).max(65_535),
  /** The chat it is shared from: its own app is meant before another one on the same port. */
  sessionId: z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, 'must be the id of a chat').optional(),
  /** Without it: everybody in the organisation, or as far as the person may share. */
  audience: z.enum(PREVIEW_AUDIENCES).optional(),
  /** With `people`: their user ids. */
  people: z.array(Id).max(PREVIEW_PEOPLE_MAX).optional(),
  /** With `public`. It is not shown again. */
  password: PreviewPassword.optional(),
  namesVisitors: z.boolean().default(false),
  inPullRequest: z.boolean().default(false),
  days: z.number().int().min(1).max(PREVIEW_MAX_DAYS).optional(),
})
export type CreatePreviewRequest = z.input<typeof CreatePreviewRequest>

/** What is left out stays. `days`: from now on. 409 (`changed_meanwhile`) when it is not at `revision` any more. */
export const UpdatePreviewRequest = z.strictObject({
  revision: z.number().int().optional(),
  audience: z.enum(PREVIEW_AUDIENCES).optional(),
  people: z.array(Id).max(PREVIEW_PEOPLE_MAX).optional(),
  password: PreviewPassword.optional(),
  namesVisitors: z.boolean().optional(),
  inPullRequest: z.boolean().optional(),
  days: z.number().int().min(1).max(PREVIEW_MAX_DAYS).optional(),
}).refine((body) => Object.entries(body).some(([key, value]) => key !== 'revision' && value !== undefined), 'names nothing to change')
export type UpdatePreviewRequest = z.input<typeof UpdatePreviewRequest>

export const PreviewResponse = z.strictObject({ preview: Preview })
export type PreviewResponse = z.infer<typeof PreviewResponse>

export const PreviewList = z.strictObject({
  previews: z.array(Preview).max(PREVIEWS_PER_WORKSPACE),
  /** Whom this person may share an app of the workspace with, and for how many days at most. Empty: with nobody. */
  may: z.strictObject({ audiences: z.array(z.enum(PREVIEW_AUDIENCES)), days: z.number().int() }),
})
export type PreviewList = z.infer<typeof PreviewList>

/** An app that answers in the workspace now. */
export const PreviewApp = z.strictObject({
  port: z.number().int(),
  sessionId: z.string().max(200).nullable(),
  title: z.string().max(200).nullable(),
  command: z.string().max(500).nullable(),
})
export type PreviewApp = z.infer<typeof PreviewApp>
export const PreviewAppList = z.strictObject({ apps: z.array(PreviewApp).max(200) })
export type PreviewAppList = z.infer<typeof PreviewAppList>

/** Every open address of the organisation, for its administrators. */
export const OrgPreview = z.strictObject({
  ...Preview.shape,
  workspaceName: z.string().max(200),
  /** Who opened it, the last ones first: three of them, and how many there are. */
  visitors: z.array(Person).max(3),
  visitorCount: z.number().int(),
  /** How often the password let somebody in who has no account. */
  guestVisits: z.number().int(),
})
export type OrgPreview = z.infer<typeof OrgPreview>
export const ORG_PREVIEWS_PAGE = 50
export const OrgPreviewList = z.strictObject({ previews: z.array(OrgPreview).max(ORG_PREVIEWS_PAGE), total: z.number().int(), nextCursor: z.string().max(200).nullable() })
export type OrgPreviewList = z.infer<typeof OrgPreviewList>

/** Which ones to end: these, all of one person, or all. */
export const EndPreviewsRequest = z.union([
  z.strictObject({ ids: z.array(Id).min(1).max(100) }),
  z.strictObject({ createdBy: Id }),
  z.strictObject({ all: z.literal(true) }),
])
export type EndPreviewsRequest = z.infer<typeof EndPreviewsRequest>
export const EndPreviewsResponse = z.strictObject({ ended: z.number().int() })

/** Who may share with whom, and for how long. */
export const PreviewRules = z.strictObject({
  /** The owner of a workspace. */
  owners: z.enum(PREVIEW_REACHES),
  /** Its editors. */
  editors: z.enum(PREVIEW_REACHES),
  days: z.number().int().min(1).max(PREVIEW_MAX_DAYS),
})
export type PreviewRules = z.infer<typeof PreviewRules>
export const PREVIEW_RULES: PreviewRules = { owners: 'org', editors: 'org', days: PREVIEW_MAX_DAYS }
export const SavePreviewRulesRequest = PreviewRules.extend({ revision: z.number().int().optional() })
export type SavePreviewRulesRequest = z.infer<typeof SavePreviewRulesRequest>
export const PreviewRulesResponse = z.strictObject({
  rules: PreviewRules,
  /** 0: the usual ones. 409 (`changed_meanwhile`) for whoever changes another one than they saw. */
  revision: z.number().int(),
  /** What the installation allows at most. */
  mostDays: z.number().int(),
  /** Addresses that went further than the new rules and ended with them. */
  ended: z.number().int(),
})
export type PreviewRulesResponse = z.infer<typeof PreviewRulesResponse>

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

export const UnlockPreviewRequest = z.strictObject({ name: PreviewName, password: z.string().min(1).max(200), path: PreviewPath.default('/'), seen: z.boolean().default(false) })
export type UnlockPreviewRequest = z.input<typeof UnlockPreviewRequest>
/** 403 `wrong_password` for a wrong one, for a name that never was, and for an address that takes none: the same answer. */
export const UnlockPreviewResponse = z.discriminatedUnion('state', [OpenPreviewResponse.options[0], OpenPreviewResponse.options[1]])
export type UnlockPreviewResponse = z.infer<typeof UnlockPreviewResponse>

const OrgParams = z.strictObject({ orgId: Id })
const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const PreviewParams = z.strictObject({ orgId: Id, workspaceId: Id, previewId: Id })

export const PREVIEW_ROUTES = {
  /** The same app twice gives the same address: the one that is there. 409 (`already_shared`) when that one is shared with others than asked for now. */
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
  /** 409 `workspace_not_running` when the workspace does not run. */
  'previews.apps': defineRoute({
    id: 'previews.apps',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/previews/apps',
    params: WorkspaceParams,
    response: PreviewAppList,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['workspaces:read'],
  }),
  /** Who opens it, until when, and whether it stands in the pull request. Whoever may not open it any more is out within seconds. */
  'previews.update': defineRoute({
    id: 'previews.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId',
    params: PreviewParams,
    body: UpdatePreviewRequest,
    response: PreviewResponse,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['workspaces:write'],
    idempotency: 'supported',
  }),
  /** Ends it at once, for everybody who has it open too. Asked again, it answers the same. */
  'previews.end': defineRoute({
    id: 'previews.end',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId',
    params: PreviewParams,
    response: PreviewResponse,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['workspaces:write'],
    idempotency: 'supported',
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
  /** Every address that works now, the newest first. `search`: the chat, the branch, the name or the person. */
  'previews.listAll': defineRoute({
    id: 'previews.listAll',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/previews',
    params: OrgParams,
    query: z.strictObject({ search: z.string().trim().max(100).optional(), cursor: z.string().max(200).optional() }),
    response: OrgPreviewList,
    auth: 'session',
    scope: 'org',
  }),
  'previews.endMany': defineRoute({
    id: 'previews.endMany',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/previews/end',
    params: OrgParams,
    body: EndPreviewsRequest,
    response: EndPreviewsResponse,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'previews.rules': defineRoute({
    id: 'previews.rules',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/preview-rules',
    params: OrgParams,
    response: PreviewRulesResponse,
    auth: 'session',
    scope: 'org',
  }),
  /** What goes further than the new rules ends with them. */
  'previews.saveRules': defineRoute({
    id: 'previews.saveRules',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/preview-rules',
    params: OrgParams,
    body: SavePreviewRulesRequest,
    response: PreviewRulesResponse,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  /** For an address that is shared with whoever has its password. */
  'previews.unlock': defineRoute({
    id: 'previews.unlock',
    method: 'POST',
    path: '/api/v1/previews/unlock',
    body: UnlockPreviewRequest,
    response: UnlockPreviewResponse,
    auth: 'public',
    scope: 'none',
  }),
} as const
