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
 * current state), `approval` (SPC-07), `import` and `export` (SPC-13), `restore` (the state a restore produced),
 * `baseline` (SCP-4: a release of the project was frozen while the text was newer than its last version). A
 * version holds the document's Markdown at one revision, who changed the document since the previous version
 * (`authors`) and the kinds of server changes among those changes (`sources`: `agent`, `import`, `restore`, …), and
 * the reader's own agent chats whose suggestions it took in (`agentChats`, AGT-2.4).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { SPEC_CONTRACT_MAX_BYTES, SPEC_DOCUMENT_NAME_CHARS, SPEC_MARKDOWN_MEDIA_TYPE, SpecDocumentKindSchema } from './specs.ts'
import { AcceptRestrictedQuery } from './specs-restricted.ts'

// `import` in backticks: the browser-safety guard reads a quoted import word followed by a quote as an import statement
export const DOCUMENT_VERSION_KINDS = ['auto', 'named', 'approval', `import`, 'export', 'restore', 'baseline'] as const
export type DocumentVersionKind = (typeof DOCUMENT_VERSION_KINDS)[number]

/** Limits of SPC-06 step 7 and the history pages. */
export const VERSION_LIMITS = {
  nameChars: 100,
  /** Versions one person names or renames in a minute. */
  namesPerMinute: 30,
  /** Compares one person asks for in a minute. */
  comparesPerMinute: 60,
  /** Restores one person makes in a minute (of a document, or of a spec to a point in time). */
  restoresPerMinute: 10,
  pageMax: 100,
  /** AGT-2.4: the most Ask the agent chats a version keeps (`agentChats`). */
  agentChats: 20,
  /** BIG-3: of the pages that one press took over with a page, those that its history names (`takenWith`). */
  takenWithNames: 3,
} as const

/** A version name: 1 to 100 characters, unique among the document's versions (409 `name_taken`). */
export const VersionName = z.string().trim().min(1).max(VERSION_LIMITS.nameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).refine(isOneLine, { message: ONE_LINE_MESSAGE })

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
  /**
   * AGT-2.4: the reader's own Ask the agent chats whose suggestions this version took in (the changes of source
   * `agent`). A chat is its person's alone, so nobody else's chats are named here; absent from servers before AGT-2.4.
   */
  agentChats: z.array(Id).max(VERSION_LIMITS.agentChats).optional(),
  /** The version a `restore` version copied. */
  restoredFromVersionId: Id.nullable(),
  /** LRN-5: the proposal of **Improve our skills** that this version of a skill came from, or went back; absent for every other. */
  skillProposalId: Id.optional(),
  /** BIG-3: of the version that the agent's text came with: how many other pages the same press took over, and the names of the first. Absent when it came alone. */
  takenWith: z.strictObject({ others: z.number().int().min(1), names: z.array(z.string().max(200)).min(1).max(VERSION_LIMITS.takenWithNames) }).optional(),
})
export type DocumentVersionSummary = z.infer<typeof DocumentVersionSummary>

export const DocumentVersion = DocumentVersionSummary.extend({
  markdown: z.string().max(SPEC_CONTRACT_MAX_BYTES),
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
export const RenameDocumentVersionBody = z.strictObject({
  name: VersionName.nullable(),
  /** What the person saw: when somebody else wrote something else since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`. */
  was: z.strictObject({ name: z.string().max(1000).nullable() }).optional(),
})
export type RenameDocumentVersionBody = z.input<typeof RenameDocumentVersionBody>

/** A version of the document, or `current` (its Markdown copy now). */
export const VersionRef = z.union([z.literal('current'), Id])
export type VersionRef = z.infer<typeof VersionRef>

export const CompareVersionsQuery = z.strictObject({ from: VersionRef, to: VersionRef })
export type CompareVersionsQuery = z.input<typeof CompareVersionsQuery>

/** One side of a compare: a version, or the document's current text (`versionId` null). */
export const VersionCompareSide = z.strictObject({
  versionId: Id.nullable(),
  kind: z.enum(DOCUMENT_VERSION_KINDS).nullable(),
  name: z.string().max(VERSION_LIMITS.nameChars).nullable(),
  revision: z.number().int().min(0).nullable(),
  createdAt: Timestamp.nullable(),
  lineCount: z.number().int().min(0),
})
export type VersionCompareSide = z.infer<typeof VersionCompareSide>

/** A line of a changed region: kept, removed (only in `from`) or added (only in `to`), with its line numbers in the whole texts. */
export const VersionCompareLine = z.strictObject({
  kind: z.enum(['same', 'added', 'removed']),
  text: z.string(),
  oldNo: z.number().int().min(1).optional(),
  newNo: z.number().int().min(1).optional(),
})
export type VersionCompareLine = z.infer<typeof VersionCompareLine>

/** The blocks of one side of a changed region, with the line they start on and how many lines they hold. */
export const VersionCompareRange = z.strictObject({
  startLine: z.number().int().min(1),
  lineCount: z.number().int().min(0),
  blocks: z.array(z.string()),
})

/** A run of top-level blocks that differ, between blocks that are equal on both sides. */
export const VersionCompareHunk = z.strictObject({
  from: VersionCompareRange,
  to: VersionCompareRange,
  lines: z.array(VersionCompareLine),
})
export type VersionCompareHunk = z.infer<typeof VersionCompareHunk>

export const VersionCompareStats = z.strictObject({
  /** Lines only in `to`, lines only in `from`, and lines changed in place (a removed line paired with an added one). */
  addedLines: z.number().int().min(0),
  removedLines: z.number().int().min(0),
  changedLines: z.number().int().min(0),
  changedBlocks: z.number().int().min(0),
})
export type VersionCompareStats = z.infer<typeof VersionCompareStats>

export const VersionCompare = z.strictObject({
  documentId: Id,
  from: VersionCompareSide,
  to: VersionCompareSide,
  hunks: z.array(VersionCompareHunk),
  stats: VersionCompareStats,
})
export type VersionCompare = z.infer<typeof VersionCompare>

/** Restore over the revision the person saw (409 `stale_revision` when the document moved on). */
export const RestoreVersionBody = z.strictObject({ revision: z.number().int().min(0) })
export type RestoreVersionBody = z.input<typeof RestoreVersionBody>

export const RestoreVersionResult = z.strictObject({
  documentId: Id,
  /** The document's revision after the restore. */
  revision: z.number().int().min(0),
  /** The version of the text before the restore ("Before restore"): restoring it undoes this restore. */
  beforeVersionId: Id,
  /** The `restore` version: the text the restore produced. */
  restoreVersionId: Id,
})
export type RestoreVersionResult = z.infer<typeof RestoreVersionResult>

export const SpecRestorePreviewQuery = z.strictObject({ at: Timestamp })
export type SpecRestorePreviewQuery = z.input<typeof SpecRestorePreviewQuery>

/** What restoring the spec to `at` does to one document: take `version`, or stay as it is (and why). */
export const SpecRestoreDocument = z.strictObject({
  documentId: Id,
  documentKind: SpecDocumentKindSchema,
  /** An API contract's file name; absent for a spec's Markdown document. */
  documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).optional(),
  /** The document's current revision (send it back in the restore). */
  revision: z.number().int().min(0),
  action: z.enum(['restore', 'unchanged']),
  /** `same_text`: the version at that time holds the current text; `no_version`: the document has no version that old. */
  reason: z.enum(['same_text', 'no_version']).nullable(),
  /** The latest version whose text was written at or before `at`. */
  version: DocumentVersionSummary.nullable(),
})
export type SpecRestoreDocument = z.infer<typeof SpecRestoreDocument>

export const SpecRestorePreview = z.strictObject({
  specId: Id,
  at: Timestamp,
  documents: z.array(SpecRestoreDocument),
})
export type SpecRestorePreview = z.infer<typeof SpecRestorePreview>

/** Restore every changed document of the spec to its version at `at`, over the revisions of the preview: all or none. */
export const SpecRestoreBody = z.strictObject({
  at: Timestamp,
  revisions: z.record(Id, z.number().int().min(0)),
})
export type SpecRestoreBody = z.input<typeof SpecRestoreBody>

export const SpecRestoreResult = z.strictObject({
  specId: Id,
  at: Timestamp,
  /** The documents restored (the unchanged ones are not listed). */
  documents: z.array(RestoreVersionResult),
})
export type SpecRestoreResult = z.infer<typeof SpecRestoreResult>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const SpecParams = z.strictObject({ orgId: Id, specId: Id })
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
    query: AcceptRestrictedQuery,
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
  /** Two versions of one document (or a version and `current`), as the runs of blocks that differ. */
  'specs.versions.compare': defineRoute({
    id: 'specs.versions.compare',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/compare',
    params: DocumentParams,
    query: CompareVersionsQuery,
    response: VersionCompare,
    auth: 'session',
    scope: 'org',
  }),
  /** The document becomes this version for everyone ("Before restore" first, so it can be undone). */
  'specs.versions.restore': defineRoute({
    id: 'specs.versions.restore',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/document-versions/:versionId/restore',
    params: VersionParams,
    body: RestoreVersionBody,
    response: RestoreVersionResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.versions.restoreToPreview': defineRoute({
    id: 'specs.versions.restoreToPreview',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/restore-to',
    params: SpecParams,
    query: SpecRestorePreviewQuery,
    response: SpecRestorePreview,
    auth: 'session',
    scope: 'org',
  }),
  'specs.versions.restoreTo': defineRoute({
    id: 'specs.versions.restoreTo',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/restore-to',
    params: SpecParams,
    body: SpecRestoreBody,
    response: SpecRestoreResult,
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
