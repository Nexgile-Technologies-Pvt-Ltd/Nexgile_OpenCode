/**
 * Knowledge files (SAG-02 step 3): files and short Markdown notes a team keeps for its agents, in a spec project or
 * once for the whole organisation. Their text is converted, checked for secrets and indexed; agents and people
 * search it.
 *
 * GET    /api/v1/orgs/:orgId/knowledge                                     specs.knowledge.org.list            knowledge.read (every member)
 * POST   /api/v1/orgs/:orgId/knowledge                                     specs.knowledge.org.upload          knowledge.manage (Owners, Admins; 201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/knowledge/notes                               specs.knowledge.org.createNote      knowledge.manage (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge            specs.knowledge.project.list        knowledge.read (anyone with a role on the project)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge            specs.knowledge.project.upload      knowledge.manage (Editors and above; 201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/notes      specs.knowledge.project.createNote  knowledge.manage (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/search     specs.knowledge.search              knowledge.read (the project's files and the organisation's)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId                             specs.knowledge.get                 knowledge.read
 * PATCH  /api/v1/orgs/:orgId/knowledge/:fileId                             specs.knowledge.update              knowledge.manage (where it is and where it goes)
 * DELETE /api/v1/orgs/:orgId/knowledge/:fileId                             specs.knowledge.delete              knowledge.manage (204)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/retry                       specs.knowledge.retry               knowledge.manage (a failed file; 202)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/download  specs.knowledge.download            knowledge.read (302 to a 5-minute link, as an attachment)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/document                    specs.knowledge.document            knowledge.read (a note's document, made on first open; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/documents/:documentId/knowledge-note          specs.knowledge.note                specs.document.read (the note a knowledge document holds)
 *
 * KB-3: a note is written in the Specs editor, together, with comments, suggestions and versions: its text is a spec
 * document of kind `knowledge` (`documentId`), in the note's project, or for an organisation note in the
 * organisation's knowledge project, a project nobody sees (no list, search or project route shows it). New note makes
 * the document at once; a note written before KB-3 gets it the first time it is opened, with its text unchanged and
 * its history starting there. Every new revision of the document is checked for secrets and indexed again, so
 * `search_knowledge` and `read_knowledge_file` find the text as it is now.
 *
 * Links (step 8): a file linked to a work item or a spec document comes first in that document's agent snippets and is
 * named in the item's brief ("Reference files"). Listing needs read access to the target; adding and removing need
 * `specs.workItem.write` or `specs.document.edit` on it, and `knowledge.read` on the file. A link to a file the
 * caller cannot read is left out of the list.
 *
 * GET    /api/v1/orgs/:orgId/work-items/:key/knowledge-links              specs.knowledge.links.workItem.list
 * POST   /api/v1/orgs/:orgId/work-items/:key/knowledge-links              specs.knowledge.links.workItem.create  (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/documents/:documentId/knowledge-links        specs.knowledge.links.document.list
 * POST   /api/v1/orgs/:orgId/documents/:documentId/knowledge-links        specs.knowledge.links.document.create  (201; Idempotency-Key)
 * DELETE /api/v1/orgs/:orgId/knowledge-links/:linkId                      specs.knowledge.links.delete           (204)
 *
 * An upload names each file (`name`, `contentType`, `sizeBytes`, `sha256`); the answer has one signed upload per file.
 * The browser `PUT`s the bytes there and calls PLT-17's `objects.complete` with the upload's `objectId`; once
 * PLT-17 has checked the object, the file moves from `uploading` to `processing`, then to `ready` (or `refused` when
 * its text holds a secret, `failed` when it cannot be converted). A name the project (or the organisation) already
 * has adds a version. Anyone without read access gets 404, as a member of another organisation does.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { SPEC_PROJECT_KEY_PATTERN, SpecDocumentLockSchema, SpecsActionSchema } from './specs.ts'
import { WorkItemRef } from './specs-work-items.ts'

/**
 * KB-1: images a team keeps as knowledge (screens, whiteboards, diagrams). They are not converted: an image's text is
 * its name and the description its uploader typed, and an agent looks at the image itself with `view_knowledge_image`.
 */
export const KNOWLEDGE_IMAGE_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export type KnowledgeImageContentType = (typeof KNOWLEDGE_IMAGE_CONTENT_TYPES)[number]

/** The content types a knowledge file may have (PLT-17's `knowledge` object class; anything else is 415). */
export const KNOWLEDGE_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/markdown',
  'text/plain',
  'text/html',
  ...KNOWLEDGE_IMAGE_CONTENT_TYPES,
] as const
export type KnowledgeContentType = (typeof KNOWLEDGE_CONTENT_TYPES)[number]
export const KnowledgeContentTypeSchema = z.enum(KNOWLEDGE_CONTENT_TYPES)

/** Whether a knowledge file of this type is an image (KB-1). */
export function isKnowledgeImageType(contentType: string): contentType is KnowledgeImageContentType {
  return (KNOWLEDGE_IMAGE_CONTENT_TYPES as readonly string[]).includes(contentType)
}

/**
 * KB-1.3: what the Knowledge page previews inline: a PDF (drawn by pdf.js in the page), an image, Markdown (as elements,
 * never HTML) and HTML (in WEB-13's isolated frame, on the frames origin). Other types are downloaded.
 */
export type KnowledgePreviewKind = 'pdf' | 'image' | 'markdown' | 'html'

/** The preview of a file of this type, or null for one that is not previewed. */
export function knowledgePreviewKind(contentType: string): KnowledgePreviewKind | null {
  if (contentType === 'application/pdf') return 'pdf'
  if (contentType === 'text/markdown') return 'markdown'
  if (contentType === 'text/html') return 'html'
  return isKnowledgeImageType(contentType) ? 'image' : null
}

/** KB-1.3: a version larger than this is not previewed (413 `payload_too_large`): the page offers its download. */
export const KNOWLEDGE_PREVIEW_MAX_BYTES = 20 * 1024 * 1024

/** KB-1.3: a preview's bytes always come as this type, never the file's own, so the browser never draws them itself. */
export const KNOWLEDGE_PREVIEW_MEDIA_TYPE = 'application/octet-stream'

/** What a person sees of a file (`deleted` files are gone from every answer). */
export const KNOWLEDGE_FILE_STATUSES = ['uploading', 'processing', 'ready', 'refused', 'failed'] as const
export type KnowledgeFileStatus = (typeof KNOWLEDGE_FILE_STATUSES)[number]

/** Why a file is `failed`: the converter's time, text or memory limit, a file it cannot read, or an upload PLT-17 refused. */
export const KNOWLEDGE_FAILED_REASONS = ['timeout', 'too_large', 'convert_error', 'upload_rejected'] as const
export type KnowledgeFailedReason = (typeof KNOWLEDGE_FAILED_REASONS)[number]

export const KNOWLEDGE_NAME_MAX_CHARS = 255
/** Files of one upload request. */
export const KNOWLEDGE_FILES_PER_REQUEST = 20
/** A note is at most 200 KB of Markdown (UTF-8). */
export const KNOWLEDGE_NOTE_MAX_BYTES = 200 * 1024
/** KB-1: an image is at most 20 MB (413 `payload_too_large` above), whatever KNOWLEDGE_FILE_MAX_BYTES allows other files. */
export const KNOWLEDGE_IMAGE_MAX_BYTES = 20 * 1024 * 1024
/** KB-1: the description an uploader types for a file (an image's searchable text), at most 2,000 characters. */
export const KNOWLEDGE_DESCRIPTION_MAX_CHARS = 2000
export const KNOWLEDGE_SEARCH_QUERY_MAX_CHARS = 500
export const KNOWLEDGE_SEARCH_MAX_HITS = 20
export const KNOWLEDGE_SEARCH_DEFAULT_HITS = 8

/** Why a file name is refused (400 `validation_failed`), or null: 1 to 255 characters, no `/`, `\` or control characters. */
export function knowledgeNameProblem(name: string): string | null {
  if (name.length < 1 || name.length > KNOWLEDGE_NAME_MAX_CHARS) return `must be 1 to ${KNOWLEDGE_NAME_MAX_CHARS} characters`
  if (name.trim() !== name || name.trim().length === 0) return 'must not start or end with spaces'
  if (/[/\\]/.test(name)) return 'must not contain / or \\'
  // C0 and C1 control characters, and the line and paragraph separators
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(name)) return 'must not contain control characters'
  if (name === '.' || name === '..') return 'must not be . or ..'
  return null
}

export const KnowledgeName = z
  .string()
  .max(KNOWLEDGE_NAME_MAX_CHARS)
  .superRefine((name, ctx) => {
    const problem = knowledgeNameProblem(name)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, { message: 'must be 64 lower-case hex characters' })

export const KnowledgeFile = z.strictObject({
  id: Id,
  /** null: one of the organisation's own files. */
  projectId: Id.nullable(),
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  kind: z.enum(['file', 'note']),
  status: z.enum(KNOWLEDGE_FILE_STATUSES),
  currentVersion: z.number().int().min(1),
  /** The current version's type and size. */
  contentType: KnowledgeContentTypeSchema,
  sizeBytes: z.number().int().min(0),
  /** KB-1: what the uploader typed about the file (an image's searchable text with its name), or null. */
  description: z.string().max(KNOWLEDGE_DESCRIPTION_MAX_CHARS).nullable(),
  /** A `refused` file: the secret check's rule and the line it matched (never the value). */
  refused: z.strictObject({ rule: z.string().max(100), line: z.number().int().min(0) }).nullable(),
  failedReason: z.enum(KNOWLEDGE_FAILED_REASONS).nullable(),
  /** null once that person's account is deleted ("Deleted user"). */
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /**
   * KB-3: a note's document in the Specs editor (`specs.knowledge.document`), where its text lives and is edited; null
   * for a file, and for a note written before KB-3 that nobody has opened since.
   */
  documentId: Id.nullable(),
})
export type KnowledgeFile = z.infer<typeof KnowledgeFile>

export const KnowledgeVersion = z.strictObject({
  version: z.number().int().min(1),
  contentType: KnowledgeContentTypeSchema,
  sizeBytes: z.number().int().min(0),
  sha256: Sha256,
  uploadedBy: Id.nullable(),
  uploadedAt: Timestamp,
  /** Whether its bytes are stored and checked, so the download route can hand out a link. */
  downloadable: z.boolean(),
})
export type KnowledgeVersion = z.infer<typeof KnowledgeVersion>

export const KnowledgeFileDetail = z.strictObject({
  file: KnowledgeFile,
  /** Newest first. */
  versions: z.array(KnowledgeVersion).max(1000),
})
export type KnowledgeFileDetail = z.infer<typeof KnowledgeFileDetail>

export const KnowledgeUploadFile = z.strictObject({
  name: KnowledgeName,
  /** One of `KNOWLEDGE_CONTENT_TYPES` (415 `unsupported_media_type` otherwise). */
  contentType: z.string().min(1).max(255),
  /** At least 1 byte; above KNOWLEDGE_FILE_MAX_BYTES (an image: KNOWLEDGE_IMAGE_MAX_BYTES) answers 413 `payload_too_large`. */
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: Sha256,
  /**
   * KB-1: an image only (400 for another type): what it shows, in the uploader's words, its searchable text with its
   * name (an image has no text of its own). A new version without one keeps the file's description.
   */
  description: z.string().trim().min(1).max(KNOWLEDGE_DESCRIPTION_MAX_CHARS).optional(),
})

export const KnowledgeUploadBody = z.strictObject({
  files: z.array(KnowledgeUploadFile).min(1).max(KNOWLEDGE_FILES_PER_REQUEST),
})
export type KnowledgeUploadBody = z.infer<typeof KnowledgeUploadBody>

export const KnowledgeUpload = z.strictObject({
  fileId: Id,
  /** The object to complete with `objects.complete` once the bytes are sent. */
  objectId: Id,
  version: z.number().int().min(1),
  url: z.string().max(8192),
  method: z.literal('PUT'),
  headers: z.record(z.string().max(100), z.string().max(1024)),
  expiresAt: Timestamp,
})
export type KnowledgeUpload = z.infer<typeof KnowledgeUpload>

export const KnowledgeUploadResult = z.strictObject({
  files: z.array(KnowledgeFile).max(KNOWLEDGE_FILES_PER_REQUEST),
  uploads: z.array(KnowledgeUpload).max(KNOWLEDGE_FILES_PER_REQUEST),
})
export type KnowledgeUploadResult = z.infer<typeof KnowledgeUploadResult>

export const KnowledgeNoteBody = z.strictObject({
  name: KnowledgeName,
  /** Markdown, at most 200 KB as UTF-8. Shown without raw HTML. */
  markdown: z.string().min(1).max(KNOWLEDGE_NOTE_MAX_BYTES),
})
export type KnowledgeNoteBody = z.infer<typeof KnowledgeNoteBody>

export const KnowledgeFileResult = z.strictObject({ file: KnowledgeFile })

export const KnowledgeListQuery = PageQuery.extend({
  /** Part of the name, any case. */
  query: z.string().min(1).max(KNOWLEDGE_NAME_MAX_CHARS).optional(),
})
export type KnowledgeListQuery = z.input<typeof KnowledgeListQuery>

export const KnowledgeFilePage = Page(KnowledgeFile)
export type KnowledgeFilePage = z.infer<typeof KnowledgeFilePage>

export const KnowledgeUpdateBody = z
  .strictObject({
    name: KnowledgeName.optional(),
    /** A project of the organisation, or null for the organisation's own files. */
    projectId: Id.nullable().optional(),
    /**
     * KB-1: an image's description (400 for another type), null to remove it. The image's text changes with it, so
     * a Ready or Refused image is converted again (`processing`); one still uploading or processing answers 409.
     */
    description: z.string().trim().min(1).max(KNOWLEDGE_DESCRIPTION_MAX_CHARS).nullable().optional(),
  })
  .refine((b) => b.name !== undefined || b.projectId !== undefined || b.description !== undefined, { message: 'name, projectId or description is required' })
export type KnowledgeUpdateBody = z.infer<typeof KnowledgeUpdateBody>

export const KnowledgeSearchQuery = z.strictObject({
  q: z.string().trim().min(1).max(KNOWLEDGE_SEARCH_QUERY_MAX_CHARS),
  limit: z.coerce.number().int().min(1).max(KNOWLEDGE_SEARCH_MAX_HITS).default(KNOWLEDGE_SEARCH_DEFAULT_HITS),
})
export type KnowledgeSearchQuery = z.input<typeof KnowledgeSearchQuery>

export const KnowledgeHit = z.strictObject({
  fileId: Id,
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  version: z.number().int().min(1),
  /** null: one of the organisation's own files. */
  projectId: Id.nullable(),
  headingPath: z.array(z.string().max(1000)).max(50),
  /** The passage, its secrets redacted. */
  snippet: z.string().max(20_000),
  score: z.number().min(0),
})
export type KnowledgeHit = z.infer<typeof KnowledgeHit>

export const KnowledgeSearchResult = z.strictObject({ hits: z.array(KnowledgeHit).max(KNOWLEDGE_SEARCH_MAX_HITS) })
export type KnowledgeSearchResult = z.infer<typeof KnowledgeSearchResult>

/** What a knowledge file can be linked to (step 8). */
export const KNOWLEDGE_LINK_TARGET_TYPES = ['work_item', 'document'] as const
export type KnowledgeLinkTargetType = (typeof KNOWLEDGE_LINK_TARGET_TYPES)[number]
/** Links of one work item or document (`limit_reached`, `details.limit`: `knowledge_links`). */
export const KNOWLEDGE_LINKS_PER_TARGET = 50

export const KnowledgeLink = z.strictObject({
  id: Id,
  fileId: Id,
  /** The file's name and state now. */
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  status: z.enum(KNOWLEDGE_FILE_STATUSES),
  /** The file's project; null for an organisation file. */
  projectId: Id.nullable(),
  targetType: z.enum(KNOWLEDGE_LINK_TARGET_TYPES),
  targetId: Id,
  createdAt: Timestamp,
})
export type KnowledgeLink = z.infer<typeof KnowledgeLink>

export const KnowledgeLinkBody = z.strictObject({ fileId: Id })
export type KnowledgeLinkBody = z.infer<typeof KnowledgeLinkBody>

export const KnowledgeLinkResult = z.strictObject({ link: KnowledgeLink })
export const KnowledgeLinkList = z.strictObject({ links: z.array(KnowledgeLink).max(KNOWLEDGE_LINKS_PER_TARGET) })
export type KnowledgeLinkList = z.infer<typeof KnowledgeLinkList>

/** KB-3: the title of a note's document, its name cut to the 200 characters a document's title holds. */
export const KNOWLEDGE_NOTE_TITLE_MAX_CHARS = 200

/**
 * KB-3: a note and its document, for the note's page in the editor. `allowed` is what the person may do on the
 * document (their role on its project: an organisation note's are read for every member, and edit, comment, suggest
 * and version for Owners and Admins); `manage` whether they may rename, move or delete the note (`knowledge.manage`).
 */
export const KnowledgeNoteDocument = z.strictObject({
  file: KnowledgeFile,
  document: z.strictObject({
    id: Id,
    kind: z.literal('knowledge'),
    title: z.string().min(1).max(KNOWLEDGE_NOTE_TITLE_MAX_CHARS),
    lock: SpecDocumentLockSchema,
    /** The project the document lives in: the note's, or the organisation's knowledge project. */
    projectId: Id,
  }),
  /** The note's project, or null for one of the organisation's own notes. */
  project: z.strictObject({ id: Id, key: z.string().regex(SPEC_PROJECT_KEY_PATTERN), name: z.string().max(200) }).nullable(),
  allowed: z.array(SpecsActionSchema).max(50),
  manage: z.boolean(),
})
export type KnowledgeNoteDocument = z.infer<typeof KnowledgeNoteDocument>

const OrgParams = z.strictObject({ orgId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FileParams = z.strictObject({ orgId: Id, fileId: Id })
const ItemLinkParams = z.strictObject({ orgId: Id, key: WorkItemRef })
const DocumentLinkParams = z.strictObject({ orgId: Id, documentId: Id })
const LinkParams = z.strictObject({ orgId: Id, linkId: Id })
const VersionParams = z.strictObject({ orgId: Id, fileId: Id, version: z.coerce.number().int().min(1).max(1_000_000) })

export const SPECS_KNOWLEDGE_ROUTES = {
  'specs.knowledge.org.list': defineRoute({
    id: 'specs.knowledge.org.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge',
    params: OrgParams,
    query: KnowledgeListQuery,
    response: KnowledgeFilePage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.org.upload': defineRoute({
    id: 'specs.knowledge.org.upload',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge',
    params: OrgParams,
    body: KnowledgeUploadBody,
    response: KnowledgeUploadResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.org.createNote': defineRoute({
    id: 'specs.knowledge.org.createNote',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/notes',
    params: OrgParams,
    body: KnowledgeNoteBody,
    response: KnowledgeFileResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 2 * KNOWLEDGE_NOTE_MAX_BYTES,
  }),
  'specs.knowledge.project.list': defineRoute({
    id: 'specs.knowledge.project.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge',
    params: ProjectParams,
    query: KnowledgeListQuery,
    response: KnowledgeFilePage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.project.upload': defineRoute({
    id: 'specs.knowledge.project.upload',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge',
    params: ProjectParams,
    body: KnowledgeUploadBody,
    response: KnowledgeUploadResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.project.createNote': defineRoute({
    id: 'specs.knowledge.project.createNote',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/notes',
    params: ProjectParams,
    body: KnowledgeNoteBody,
    response: KnowledgeFileResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 2 * KNOWLEDGE_NOTE_MAX_BYTES,
  }),
  'specs.knowledge.search': defineRoute({
    id: 'specs.knowledge.search',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/search',
    params: ProjectParams,
    query: KnowledgeSearchQuery,
    response: KnowledgeSearchResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.get': defineRoute({
    id: 'specs.knowledge.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId',
    params: FileParams,
    response: KnowledgeFileDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.update': defineRoute({
    id: 'specs.knowledge.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId',
    params: FileParams,
    body: KnowledgeUpdateBody,
    response: KnowledgeFileResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.delete': defineRoute({
    id: 'specs.knowledge.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId',
    params: FileParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.retry': defineRoute({
    id: 'specs.knowledge.retry',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/retry',
    params: FileParams,
    response: KnowledgeFileResult,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.download': defineRoute({
    id: 'specs.knowledge.download',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/download',
    params: VersionParams,
    response: { kind: 'redirect' },
    auth: 'session',
    scope: 'org',
  }),
  /**
   * KB-1.3: the bytes of a version for the Knowledge page's inline preview, through platform-api (object storage takes
   * no browser reads). Only a PDF, an image, Markdown or HTML (`knowledgePreviewKind`; another type answers 415
   * `unsupported_media_type`), at most KNOWLEDGE_PREVIEW_MAX_BYTES (413 `payload_too_large`), always as
   * `application/octet-stream` with `attachment` and `no-store`. 403 `feature_disabled` while `specs.knowledge_previews`
   * is off.
   */
  'specs.knowledge.preview': defineRoute({
    id: 'specs.knowledge.preview',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/preview',
    params: VersionParams,
    response: { kind: 'stream', contentTypes: [KNOWLEDGE_PREVIEW_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  /**
   * KB-3: the note's document, made the first time a note written before KB-3 is opened (its text unchanged; the first
   * version of its history is `import`). Anyone who reads the note may open it; 409 `conflict` for a file (reason
   * `not_a_note`) or a note whose text was not stored (`not_stored`); 403 `feature_disabled` while
   * `specs.knowledge_documents` is off (for a note that has no document yet).
   */
  'specs.knowledge.document': defineRoute({
    id: 'specs.knowledge.document',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/document',
    params: FileParams,
    response: KnowledgeNoteDocument,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  /** KB-3: the note a knowledge document holds (404 for another document, or one the person cannot read). */
  'specs.knowledge.note': defineRoute({
    id: 'specs.knowledge.note',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/knowledge-note',
    params: DocumentLinkParams,
    response: KnowledgeNoteDocument,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.links.workItem.list': defineRoute({
    id: 'specs.knowledge.links.workItem.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/knowledge-links',
    params: ItemLinkParams,
    response: KnowledgeLinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.links.workItem.create': defineRoute({
    id: 'specs.knowledge.links.workItem.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/knowledge-links',
    params: ItemLinkParams,
    body: KnowledgeLinkBody,
    response: KnowledgeLinkResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.links.document.list': defineRoute({
    id: 'specs.knowledge.links.document.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/knowledge-links',
    params: DocumentLinkParams,
    response: KnowledgeLinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.links.document.create': defineRoute({
    id: 'specs.knowledge.links.document.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/knowledge-links',
    params: DocumentLinkParams,
    body: KnowledgeLinkBody,
    response: KnowledgeLinkResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.links.delete': defineRoute({
    id: 'specs.knowledge.links.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge-links/:linkId',
    params: LinkParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
