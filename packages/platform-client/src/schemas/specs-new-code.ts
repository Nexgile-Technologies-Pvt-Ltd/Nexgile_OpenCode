/**
 * New code (RPO-8): files that came to the default branch of a connected repository and that no document of the project
 * links, by folder.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/new-code                      specs.newCode.list      specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/new-code/:folderId/leave-out  specs.newCode.leaveOut  specs.document.edit
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/new-code/:folderId/put-back   specs.newCode.putBack   specs.document.edit
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/new-code/:folderId/link       specs.newCode.link      specs.document.suggest
 * PUT  /api/v1/orgs/:orgId/spec-projects/:projectId/new-code/settings             specs.newCode.settings  specs.project.manage
 *
 * After each push the files it added are compared with the code links of the documents. A folder leaves the list by
 * itself: when a document links it or its files, and when its files are gone from the branch. One that somebody left out,
 * with a reason, stays out when files are added to it, and is listed under `leftOut` until somebody puts it back.
 *
 * `specs.newCode.link` writes the links at the end of a system design document of the project (409 `conflict` with
 * `details.reason`: `nothing_new` when documents link everything by now, `not_linkable` when the folder's name cannot be
 * written as a link). For a person who may edit the document the text is in (`linked`); for one who may only suggest it
 * waits as a suggestion (`suggested`), and the folder stays on the list until somebody accepts it.
 *
 * While the kill switch `specs.new_code` is off the list answers the state `off` with nothing in it, and every other
 * route here answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SPECS_REPOSITORY_PROVIDERS } from './git.ts'

export const NEW_CODE_LIMITS = {
  /** Folders of one answer, and left-out ones. */
  folders: 200,
  /** Files named for one folder. */
  files: 50,
  /** Why a folder was left out. */
  reasonChars: 500,
  /** Files linked one by one, for the files at the root of a repository, which no folder holds. */
  linkedFiles: 50,
  /** The most files and days of the notice about a folder that waits. */
  alertFiles: 1_000,
  alertDays: 365,
} as const

export const NewCodeSettings = z.strictObject({
  /** The weekly summary to the project's Owners and Admins, in a week with something new. */
  weekly: z.boolean(),
  /** A notice about each folder with more than `files` new files without a document for `days` days; null: none. */
  alert: z
    .strictObject({ files: z.number().int().min(0).max(NEW_CODE_LIMITS.alertFiles), days: z.number().int().min(1).max(NEW_CODE_LIMITS.alertDays) })
    .nullable(),
})
export type NewCodeSettings = z.infer<typeof NewCodeSettings>
/** `expected`: what the change was made from. When somebody changed it since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const SetNewCodeSettingsBody = NewCodeSettings.extend({ expected: NewCodeSettings.optional() })
export type SetNewCodeSettingsBody = z.infer<typeof SetNewCodeSettingsBody>
export const DEFAULT_NEW_CODE_SETTINGS: NewCodeSettings = { weekly: true, alert: null }
/** What the form suggests when somebody turns the notice about a folder on. */
export const SUGGESTED_NEW_CODE_ALERT = { files: 10, days: 14 } as const

export const NewCodeFolder = z.strictObject({
  id: Id,
  /** The project's connection, and the repository as its host names it. */
  repositoryId: Id,
  repository: z.string().min(1).max(512),
  provider: z.enum(SPECS_REPOSITORY_PROVIDERS).nullable(),
  /** From the repository's root; empty for the files at the root itself. */
  folder: z.string().max(4096),
  /** New files that no document links. A folder that was left out may have none left. */
  files: z.number().int().min(0),
  /** The first of them, by path. */
  names: z.array(z.string().min(1).max(4096)).max(NEW_CODE_LIMITS.files),
  /** The commit the branch was at when the folder was first seen, and its page on the host. */
  firstCommit: z.string().regex(/^[0-9a-f]{40,64}$/),
  commitUrl: z.string().max(2048).nullable(),
  firstSeenAt: Timestamp,
  lastAddedAt: Timestamp,
  leftOut: z
    .strictObject({
      at: Timestamp,
      /** Null when the person's account is gone. */
      by: z.string().max(200).nullable(),
      reason: z.string().min(1).max(NEW_CODE_LIMITS.reasonChars),
    })
    .nullable(),
})
export type NewCodeFolder = z.infer<typeof NewCodeFolder>

/**
 * `off`: the kill switch is off. `no_repository`: the project has none connected. `no_links`: no document links code yet,
 * so everything would be new; the list starts with the first push after the first link. `ready`: `folders` says it.
 */
export const NEW_CODE_STATES = ['off', 'no_repository', 'no_links', 'ready'] as const
export type NewCodeState = (typeof NEW_CODE_STATES)[number]

export const NewCode = z.strictObject({
  state: z.enum(NEW_CODE_STATES),
  /** The longest waiting first. */
  folders: z.array(NewCodeFolder).max(NEW_CODE_LIMITS.folders),
  /** Folders that are not listed. */
  more: z.number().int().min(0),
  /** The last left out first. */
  leftOut: z.array(NewCodeFolder).max(NEW_CODE_LIMITS.folders),
  settings: NewCodeSettings,
})
export type NewCode = z.infer<typeof NewCode>

export const LeaveOutBody = z.strictObject({ reason: z.string().trim().min(1).max(NEW_CODE_LIMITS.reasonChars) })
export const LinkNewCodeBody = z.strictObject({ documentId: Id })

export const LinkedNewCode = z.strictObject({
  result: z.enum(['linked', 'suggested']),
  documentId: Id,
  suggestionId: Id,
  newCode: NewCode,
})
export type LinkedNewCode = z.infer<typeof LinkedNewCode>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FolderParams = z.strictObject({ orgId: Id, projectId: Id, folderId: Id })

export const SPECS_NEW_CODE_ROUTES = {
  'specs.newCode.list': defineRoute({
    id: 'specs.newCode.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/new-code',
    params: ProjectParams,
    response: NewCode,
    auth: 'session',
    scope: 'org',
  }),
  'specs.newCode.leaveOut': defineRoute({
    id: 'specs.newCode.leaveOut',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/new-code/:folderId/leave-out',
    params: FolderParams,
    body: LeaveOutBody,
    response: NewCode,
    auth: 'session',
    scope: 'org',
  }),
  'specs.newCode.putBack': defineRoute({
    id: 'specs.newCode.putBack',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/new-code/:folderId/put-back',
    params: FolderParams,
    response: NewCode,
    auth: 'session',
    scope: 'org',
  }),
  'specs.newCode.link': defineRoute({
    id: 'specs.newCode.link',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/new-code/:folderId/link',
    params: FolderParams,
    body: LinkNewCodeBody,
    response: LinkedNewCode,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.newCode.settings': defineRoute({
    id: 'specs.newCode.settings',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/new-code/settings',
    params: ProjectParams,
    body: SetNewCodeSettingsBody,
    response: NewCodeSettings,
    auth: 'session',
    scope: 'org',
  }),
} as const
