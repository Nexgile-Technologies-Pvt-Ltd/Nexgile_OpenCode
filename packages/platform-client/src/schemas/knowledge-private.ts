/**
 * KNW-3 (#1942): what a person keeps for themselves in a project ("Only you"), until they publish it (docs/specs/private-area.md):
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/private-area           specs.knowledge.private.get
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/private-area           specs.knowledge.private.open
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/private-area/copies    specs.knowledge.private.copy (201)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/publish                       specs.knowledge.private.publish
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/keep-private                  specs.knowledge.private.keep
 *
 * The area has an id that takes the place of a project's in the knowledge routes (`specs.knowledge.project.list`, `.upload`,
 * `.createNote` and the folders): what is made there is its person's alone, and every other person, whatever their role, gets
 * 404 for it. `publish` makes it a page of the project like any other, whose history starts then. What others could read never
 * goes back: `keep` takes only what nobody but its person has opened yet, and `copy` makes a private copy. These three take a
 * session; a person's own token may ask for the area, open it and write to it with the knowledge routes.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { PersonalDataReason } from './personal-data.ts'
import { KnowledgeFile, KnowledgeName } from './specs-knowledge.ts'

export const PrivateArea = z.strictObject({
  /** The caller's area in the project; null while they never opened one. */
  area: z.strictObject({ id: Id }).nullable(),
  /** False for who may only view in the organisation, and for guests and people with a role on parts of the project: they have none. */
  mayHave: z.boolean(),
})
export type PrivateArea = z.infer<typeof PrivateArea>

export const PrivateAreaOpened = z.strictObject({ area: z.strictObject({ id: Id }) })
export type PrivateAreaOpened = z.infer<typeof PrivateAreaOpened>

/** Where it goes: into the project's knowledge, or, for a page, among its requirements as a feature document of its own. */
export const PrivatePublishPlace = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('knowledge'), folderId: Id.nullable().optional() }),
  z.strictObject({ kind: z.literal('requirements'), /** The feature it goes under; absent or null: the top. */ parentId: Id.nullable().optional() }),
])
export type PrivatePublishPlace = z.infer<typeof PrivatePublishPlace>

export const PrivatePublishBody = z.strictObject({
  to: PrivatePublishPlace,
  /** Another name, when a file of the project has this one (409 `name_taken`). */
  name: KnowledgeName.optional(),
  /** DSI-6, as for a new note: why the personal data in a page is kept (422 `personal_data_found` without it). */
  keepPersonalData: PersonalDataReason.optional(),
})
export type PrivatePublishBody = z.input<typeof PrivatePublishBody>

export const PrivatePublished = z.strictObject({
  /** The project's file, with the id it had; null for a page that became a requirement. */
  file: KnowledgeFile.nullable(),
  /** The new document of a page, whose history starts now; null for a file. */
  documentId: Id.nullable(),
})
export type PrivatePublished = z.infer<typeof PrivatePublished>

export const PrivateCopyBody = z.strictObject({ /** A file of the project, or one of the organisation's own that counts there. */ fileId: Id })
export type PrivateCopyBody = z.infer<typeof PrivateCopyBody>

const PrivateFile = z.strictObject({ file: KnowledgeFile })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FileParams = z.strictObject({ orgId: Id, fileId: Id })
/** A person's own decision, so not one of a script or a model that works with their token. */
const decision = { method: 'POST', idempotency: 'supported', auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_PRIVATE_ROUTES = {
  'specs.knowledge.private.get': defineRoute({ id: 'specs.knowledge.private.get', method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/private-area', params: ProjectParams, response: PrivateArea, auth: 'session_or_token', scopes: ['knowledge:read'], scope: 'org' }),
  /** Makes the area when the person has none; the same again answers the same. 403 for who may have none. */
  'specs.knowledge.private.open': defineRoute({ id: 'specs.knowledge.private.open', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/private-area', params: ProjectParams, response: PrivateAreaOpened, method: 'POST', idempotency: 'supported', auth: 'session_or_token', scopes: ['knowledge:write'], scope: 'org' }),
  /**
   * 409 `conflict` with `details.reason`: `not_ready` (it is still read, was not stored, or waits for a decision about personal data),
   * `open_suggestions` (`details.open` of them are not decided yet), `attached` (it goes with the email it was attached to),
   * `not_a_page` (only a page goes among the requirements), `too_large` (a page above 1 MB), `changed` (it changed meanwhile: again), `not_private`.
   */
  'specs.knowledge.private.publish': defineRoute({ id: 'specs.knowledge.private.publish', path: '/api/v1/orgs/:orgId/knowledge/:fileId/publish', params: FileParams, body: PrivatePublishBody, response: PrivatePublished, ...decision }),
  /** 409 `conflict` with `details.reason`: `opened` (somebody else opened it, or it is not the caller's own new file), `in_use` (something of the project rests on it), `already_private`, `not_ready`, `open_suggestions`, `attached`, `changed`. */
  'specs.knowledge.private.keep': defineRoute({ id: 'specs.knowledge.private.keep', path: '/api/v1/orgs/:orgId/knowledge/:fileId/keep-private', params: FileParams, response: PrivateFile, ...decision }),
  /** 409 `conflict` with `details.reason`: `not_ready`, `already_private`, or `limited` for a file whose original only some people may open. */
  'specs.knowledge.private.copy': defineRoute({ id: 'specs.knowledge.private.copy', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/private-area/copies', params: ProjectParams, body: PrivateCopyBody, response: PrivateFile, status: 201, ...decision }),
} as const
