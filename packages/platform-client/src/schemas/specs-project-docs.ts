/**
 * Product and steering documents of a spec project (SPC-08 step 2): the documents a project keeps next to its specs,
 * exported by SPC-13 to `<steering_root>/<name>.md` so the desktop agent reads them as steering files.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/documents               specs.projectDocs.list        specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/documents               specs.projectDocs.create      specs.spec.create (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/documents/starter-set   specs.projectDocs.starterSet  specs.spec.create
 * PATCH  /api/v1/orgs/:orgId/documents/:documentId                            specs.projectDocs.update      specs.document.edit
 * DELETE /api/v1/orgs/:orgId/documents/:documentId                            specs.projectDocs.delete      specs.spec.delete (restorable 30 days)
 *
 * A document's `name` is its file name in the repository without `.md`: unique in the project across product and
 * steering documents and the export files of system design documents (409 `name_taken`), and fixed once the
 * document has been exported (409 `name_locked`). Its text is written only by live editing (SPC-02).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The kinds this API creates (system design documents are SPC-09's). */
export const PROJECT_DOC_KINDS = ['product', 'steering'] as const
export type ProjectDocKindName = (typeof PROJECT_DOC_KINDS)[number]
export const ProjectDocKindSchema = z.enum(PROJECT_DOC_KINDS)

/** The spec name rule (`@nexgile/spec-model/project-docs` `PROJECT_DOC_NAME_PATTERN`; a test keeps them equal). */
export const PROJECT_DOC_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

/** Steering inclusion modes (`@nexgile/spec-model/steering/types`). */
export const STEERING_INCLUSIONS = ['always', 'fileMatch', 'manual', 'auto'] as const
export const SteeringInclusionSchema = z.enum(STEERING_INCLUSIONS)

/** The starter documents (`STARTER_PROJECT_DOCS`), in the order the Product page lists them. */
export const STARTER_PROJECT_DOC_NAMES = ['product', 'tech', 'structure', 'problem', 'users', 'measures', 'constraints'] as const
export const StarterProjectDocNameSchema = z.enum(STARTER_PROJECT_DOC_NAMES)

export const ProjectDocName = z.string().regex(PROJECT_DOC_NAME_PATTERN, { message: 'must be 1 to 64 lower-case letters, digits and dashes, starting with a letter or digit' })

const ONE_LINE = /^[^\p{Cc}]*$/u
const TitleText = z.string().trim().min(1).max(200).regex(ONE_LINE, { message: 'must not contain control characters' })

/** The front matter as the desktop reads it once the document is exported. */
export const ProjectDocFrontMatter = z.strictObject({
  inclusion: SteeringInclusionSchema,
  fileMatchPattern: z.array(z.string().max(4096)).max(200).nullable(),
  description: z.string().max(16_384).nullable(),
  /** The `#name` it answers to, when not its file name. */
  name: z.string().max(80).nullable(),
  /** True when the front matter is too large or complex to edit in the panel (over 16 KB, or an alias expansion). */
  complex: z.boolean(),
})

export const ProjectDocumentSummary = z.strictObject({
  id: Id,
  projectId: Id,
  kind: ProjectDocKindSchema,
  name: z.string().max(64),
  title: z.string().max(200),
  revision: z.number().int().min(1),
  sizeBytes: z.number().int().min(0),
  /** Characters of the body that reach a chat (`STEERING_FILE_MAX_CHARS` cuts at 16,000). */
  promptChars: z.number().int().min(0),
  frontMatter: ProjectDocFrontMatter,
  lock: z.enum(['none', 'approved']),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const ProjectDocumentList = z.strictObject({
  items: z.array(ProjectDocumentSummary).max(1000),
})

export const ListProjectDocsQuery = z.strictObject({
  kind: ProjectDocKindSchema.optional(),
})

export const CreateProjectDocBody = z.strictObject({
  kind: ProjectDocKindSchema,
  name: ProjectDocName,
  title: TitleText,
  /** A starter document whose text the new document starts with; else front matter and the title. */
  template: StarterProjectDocNameSchema.optional(),
})

export const StarterSetResult = z.strictObject({
  /** Names of the documents this call created, in the starter set's order (empty when all existed). */
  created: z.array(StarterProjectDocNameSchema).max(STARTER_PROJECT_DOC_NAMES.length),
})

export const UpdateProjectDocBody = z
  .strictObject({
    title: TitleText.optional(),
    name: ProjectDocName.optional(),
  })
  .refine((body) => body.title !== undefined || body.name !== undefined, { message: 'title or name is required' })

export type ProjectDocumentSummary = z.infer<typeof ProjectDocumentSummary>
export type ProjectDocumentList = z.infer<typeof ProjectDocumentList>
export type CreateProjectDocBody = z.infer<typeof CreateProjectDocBody>
export type StarterSetResult = z.infer<typeof StarterSetResult>
export type UpdateProjectDocBody = z.infer<typeof UpdateProjectDocBody>
export type ProjectDocFrontMatter = z.infer<typeof ProjectDocFrontMatter>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

export const SPECS_PROJECT_DOCS_ROUTES = {
  'specs.projectDocs.list': defineRoute({
    id: 'specs.projectDocs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/documents',
    params: ProjectParams,
    query: ListProjectDocsQuery,
    response: ProjectDocumentList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.create': defineRoute({
    id: 'specs.projectDocs.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/documents',
    params: ProjectParams,
    body: CreateProjectDocBody,
    response: ProjectDocumentSummary,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.starterSet': defineRoute({
    id: 'specs.projectDocs.starterSet',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/documents/starter-set',
    params: ProjectParams,
    response: StarterSetResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.update': defineRoute({
    id: 'specs.projectDocs.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/documents/:documentId',
    params: DocumentParams,
    body: UpdateProjectDocBody,
    response: ProjectDocumentSummary,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectDocs.delete': defineRoute({
    id: 'specs.projectDocs.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/documents/:documentId',
    params: DocumentParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
