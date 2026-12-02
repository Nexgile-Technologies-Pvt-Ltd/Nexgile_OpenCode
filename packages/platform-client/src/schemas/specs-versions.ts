/**
 * Versions of spec documents (SPC-06): the history of a document, a project's timeline, and names.
 *
 * GET   /api/v1/orgs/:orgId/documents/:documentId/versions          specs.versions.list      specs.document.read
 * POST  /api/v1/orgs/:orgId/documents/:documentId/versions          specs.versions.create    specs.version.name (201; Idempotency-Key)
 * GET   /api/v1/orgs/:orgId/document-versions/:versionId            specs.versions.get       specs.document.read of its document
 * GET   /api/v1/orgs/:orgId/document-versions/:versionId/download   specs.versions.download  specs.document.read of its document
 * PATCH /api/v1/orgs/:orgId/document-versions/:versionId            specs.versions.rename    specs.version.name
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/versions       specs.versions.timeline  specs.document.read on the project
 *
 * Every kind of version is listed: `auto` (an open document after a pause in its changes), `named` (a person named the
 * current state), `approval` (SPC-07), `import` and `export` (SPC-13), `restore` (the state a restore produced). A
 * version holds the document's Markdown at one revision, who changed the document since the previous version
 * (`authors`) and the kinds of server changes among those changes (`sources`: `agent`, `import`, `restore`, …).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SPEC_MARKDOWN_MEDIA_TYPE, SpecDocumentKindSchema } from './specs.ts'

// `import` in backticks: the browser-safety guard reads a quoted import word followed by a quote as an import statement
export const DOCUMENT_VERSION_KINDS = ['auto', 'named', 'approval', `import`, 'export', 'restore'] as const
export type DocumentVersionKind = (typeof DOCUMENT_VERSION_KINDS)[number]

/** Limits of SPC-06 step 7 and the history pages. */
export const VERSION_LIMITS = {
  nameChars: 100,
  /** Versions one person names or renames in a minute. */
  namesPerMinute: 30,
  pageMax: 100,
} as const

/** A version name: 1 to 100 characters, unique among the document's versions (409 `name_taken`). */
export const VersionName = z.string().trim().min(1).max(VERSION_LIMITS.nameChars)

export const DocumentVersionAuthor = z.strictObject({
  id: Id,
  /** Null once the person's account is gone. */
  name: z.string().max(200).nullable(),
})
export type DocumentVersionAuthor = z.infer<typeof DocumentVersionAuthor>

export const DocumentVersionSummary = z.strictObject({
  id: Id,
  projectId: Id,
  specId: Id.nullable(),
  documentId: Id,
  documentKind: SpecDocumentKindSchema,
  kind: z.enum(DOCUMENT_VERSION_KINDS),
  name: z.string().max(VERSION_LIMITS.nameChars).nullable(),
  /** The document's revision this version holds; null for versions written before SPC-06. */
  revision: z.number().int().min(0).nullable(),
  sizeBytes: z.number().int().min(0),
  createdAt: Timestamp,
  /** Who made it: the person who named, restored or approved; null for an `auto` version (and a deleted account). */
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  namedBy: Id.nullable(),
  namedAt: Timestamp.nullable(),
  /** People whose changes are in this version and not in the previous one. */
  authors: z.array(DocumentVersionAuthor).max(1000),
  /** Kinds of the server changes among them (`agent`, `automation`, `mcp`, `api`, `import`, `restore`, `suggestions`, …). */
  sources: z.array(z.string().max(32)).max(20),
  /** The version a `restore` version copied. */
  restoredFromVersionId: Id.nullable(),
})
export type DocumentVersionSummary = z.infer<typeof DocumentVersionSummary>

export const DocumentVersion = DocumentVersionSummary.extend({
  markdown: z.string().max(524_288),
  markdownSha256: z.string().regex(/^[0-9a-f]{64}$/),
})
export type DocumentVersion = z.infer<typeof DocumentVersion>

export const DocumentVersionPage = z.strictObject({
  items: z.array(DocumentVersionSummary).max(VERSION_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
})
export type DocumentVersionPage = z.infer<typeof DocumentVersionPage>

const PageFields = {
  limit: z.coerce.number().int().min(1).max(VERSION_LIMITS.pageMax).default(25),
  cursor: z.string().min(1).max(512).optional(),
}

/** A document's history, newest first; `named=true` keeps versions that have a name. */
export const ListDocumentVersionsQuery = z.strictObject({
  ...PageFields,
  kind: z.enum(DOCUMENT_VERSION_KINDS).optional(),
  named: z.enum(['true', 'false']).optional(),
})
export type ListDocumentVersionsQuery = z.input<typeof ListDocumentVersionsQuery>

/** A project's timeline, newest first: every document the caller can read, narrowed by these filters. */
export const ProjectVersionTimelineQuery = z.strictObject({
  ...PageFields,
  specId: Id.optional(),
  documentId: Id.optional(),
  /** Versions this person made or is an author of. */
  userId: Id.optional(),
  kind: z.enum(DOCUMENT_VERSION_KINDS).optional(),
  since: Timestamp.optional(),
  until: Timestamp.optional(),
})
export type ProjectVersionTimelineQuery = z.input<typeof ProjectVersionTimelineQuery>

/** Name the document's current state: a `named` version. */
export const CreateDocumentVersionBody = z.strictObject({ name: VersionName })
export type CreateDocumentVersionBody = z.input<typeof CreateDocumentVersionBody>

/** Name or rename a version; `null` removes the name of an `auto` or `named` version. */
export const RenameDocumentVersionBody = z.strictObject({ name: VersionName.nullable() })
export type RenameDocumentVersionBody = z.input<typeof RenameDocumentVersionBody>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const VersionParams = z.strictObject({ orgId: Id, versionId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_VERSIONS_ROUTES = {
  'specs.versions.list': defineRoute({
    id: 'specs.versions.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/versions',
    params: DocumentParams,
    query: ListDocumentVersionsQuery,
    response: DocumentVersionPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.versions.create': defineRoute({
    id: 'specs.versions.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/versions',
    params: DocumentParams,
    body: CreateDocumentVersionBody,
    response: DocumentVersionSummary,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.versions.get': defineRoute({
    id: 'specs.versions.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/document-versions/:versionId',
    params: VersionParams,
    response: DocumentVersion,
    auth: 'session',
    scope: 'org',
  }),
  /** The version's Markdown as a file (`Content-Disposition: attachment; filename="<kind>-<yyyy-mm-dd-hhmm>.md"`). */
  'specs.versions.download': defineRoute({
    id: 'specs.versions.download',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/document-versions/:versionId/download',
    params: VersionParams,
    response: { kind: 'stream', contentTypes: [SPEC_MARKDOWN_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  'specs.versions.rename': defineRoute({
    id: 'specs.versions.rename',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/document-versions/:versionId',
    params: VersionParams,
    body: RenameDocumentVersionBody,
    response: DocumentVersionSummary,
    auth: 'session',
    scope: 'org',
  }),
  'specs.versions.timeline': defineRoute({
    id: 'specs.versions.timeline',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/versions',
    params: ProjectParams,
    query: ProjectVersionTimelineQuery,
    response: DocumentVersionPage,
    auth: 'session',
    scope: 'org',
  }),
} as const
