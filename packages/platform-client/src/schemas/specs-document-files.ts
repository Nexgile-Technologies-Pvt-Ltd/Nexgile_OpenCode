/**
 * Word files and PDFs of documents (SGN-3), and the organisation's template for their look.
 *
 * POST   /api/v1/orgs/:orgId/documents/:documentId/files                   specs.documentFiles.createForDocument  specs.document.read of the document, a share too (202)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/document-files       specs.documentFiles.create             specs.document.read on the project (202)
 * GET    /api/v1/orgs/:orgId/document-files/:fileId                        specs.documentFiles.get                the person who asked for it
 * GET    /api/v1/orgs/:orgId/document-files/:fileId/download               specs.documentFiles.download           the same, while they may read what is in it (302)
 * GET    /api/v1/orgs/:orgId/word-template                                 specs.wordTemplate.get                 org.read
 * PUT    /api/v1/orgs/:orgId/word-template?name=…                          specs.wordTemplate.put                 org.update (the Word file as the body)
 * DELETE /api/v1/orgs/:orgId/word-template                                 specs.wordTemplate.delete              org.update (204)
 *
 * A file is made by a job with the rights of the person who asked. It is theirs alone, for `keptDays`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { COMBINED_DOWNLOAD_MODULES, REPO_SYNC_LIMITS } from './specs-repo.ts'
import { SPEC_VARIANT_LIMITS, SpecVariantCode } from './specs-variant-codes.ts'
import { TimeZone } from './workspaces.ts'
import { AcceptRestricted } from './specs-restricted.ts'

export const DOCUMENT_FILE_FORMATS = ['docx', 'pdf'] as const
export type DocumentFileFormat = (typeof DOCUMENT_FILE_FORMATS)[number]

export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const PDF_CONTENT_TYPE = 'application/pdf'
export const DOTX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.template'

/** What a file may hold besides the accepted text. `code_today` (QAL-2): below each place, and as a list, where the code does something else today. */
export const DOCUMENT_FILE_PARTS = ['comments', 'suggestions', 'approvals', 'sources', 'code_today'] as const
export type DocumentFilePart = (typeof DOCUMENT_FILE_PARTS)[number]

export const DOCUMENT_FILE_LIMITS = {
  /** Days a file stays. */
  keptDays: 7,
  /** Files of one person that are waiting or being made. */
  unfinishedPerPerson: 5,
  /** Files one person asks for in an hour. */
  perHour: 60,
  /** Specs, documents and bytes of text of one file, as "Download as one file". */
  specs: REPO_SYNC_LIMITS.specsPerTransfer,
  documents: REPO_SYNC_LIMITS.filesPerTransfer,
  textBytes: REPO_SYNC_LIMITS.archiveBytes,
  /** Bytes of the pictures of one file; past that a picture is named only. */
  pictureBytes: 100 * 1024 * 1024,
} as const

export const WORD_TEMPLATE_LIMITS = {
  /** Bytes of the uploaded Word file. */
  bytes: 10 * 1024 * 1024,
  nameChars: 200,
} as const

export const DOCUMENT_FILE_STATUSES = ['queued', 'working', 'ready', 'failed'] as const
export type DocumentFileStatus = (typeof DOCUMENT_FILE_STATUSES)[number]

/**
 * Why a file was not made: what it is of is gone or no longer theirs to read (`gone`), it is over a limit (`too_large`),
 * it took too long (`timeout`), a PDF has no font for its letters (`no_font`: a Word file can still be made), it has more
 * text than one page holds (`not_one_page`), or it failed otherwise (`failed`).
 */
export const DOCUMENT_FILE_FAILURES = ['gone', 'too_large', 'timeout', 'no_font', 'not_one_page', 'failed'] as const
export type DocumentFileFailure = (typeof DOCUMENT_FILE_FAILURES)[number]

const Options = {
  format: z.enum(DOCUMENT_FILE_FORMATS),
  /** Nothing but the accepted text when left out. */
  include: z.array(z.enum(DOCUMENT_FILE_PARTS)).max(DOCUMENT_FILE_PARTS.length).default([]),
  /** The time zone of the dates in the file. */
  timeZone: TimeZone.default('UTC'),
  /** SCP-10: the text of one variant of the project (one code of each dimension at most), without comments and suggestions: those are about the common text. */
  variant: z.array(SpecVariantCode).min(1).max(SPEC_VARIANT_LIMITS.dimensions).optional(),
  /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
  acceptRestricted: AcceptRestricted,
}

const VARIANT_ALONE = { path: ['include'], message: 'comments and suggestions are about the common text, not about one variant' }
const isVariantAlone = (body: { variant?: readonly string[] | undefined; include: readonly string[] }) => !body.variant || !(body.include.includes('comments') || body.include.includes('suggestions'))

export const ONE_PAGE_PAPERS = ['a4', 'letter'] as const
export type OnePagePaper = (typeof ONE_PAGE_PAPERS)[number]

export const CreateDocumentFileBody = z
  .strictObject({
    ...Options,
    /** PGE-7: everything on one page of this paper, in type as small as it takes, and nothing beside the text. */
    onePage: z.enum(ONE_PAGE_PAPERS).optional(),
  })
  .refine(isVariantAlone, VARIANT_ALONE)
  .refine((body) => !body.onePage || body.include.length === 0, { path: ['include'], message: 'a file of one page holds the text alone' })
export type CreateDocumentFileBody = z.input<typeof CreateDocumentFileBody>

/**
 * The documents of one spec, or a page's, as "Download as one file" joins them; or the list of a parity plan
 * (RPL-1); or the plan for a switch-over, or a run of it (RPL-5); or the report of a long recovery run (WHL-5).
 */
export const DocumentFileSet = z.union([
  z.strictObject({ specId: Id }),
  z.strictObject({ parityPlanId: Id }),
  z.strictObject({ cutoverPlanId: Id, runId: Id.optional() }),
  z.strictObject({ recoveryRunId: Id }),
  z.strictObject({ module: z.enum(COMBINED_DOWNLOAD_MODULES), specIds: z.array(Id).min(1).max(REPO_SYNC_LIMITS.specsPerTransfer).optional(), folderId: Id.optional() }),
])
export type DocumentFileSet = z.infer<typeof DocumentFileSet>

export const CreateDocumentFileSetBody = z
  .strictObject({ ...Options, of: DocumentFileSet })
  .refine(isVariantAlone, VARIANT_ALONE)
  .refine((body) => !body.variant || !('parityPlanId' in body.of || 'cutoverPlanId' in body.of || 'recoveryRunId' in body.of), { path: ['variant'], message: 'is for files of documents' })
export type CreateDocumentFileSetBody = z.input<typeof CreateDocumentFileSetBody>

export const SpecDocumentFile = z.strictObject({
  id: Id,
  projectId: Id,
  format: z.enum(DOCUMENT_FILE_FORMATS),
  include: z.array(z.enum(DOCUMENT_FILE_PARTS)).max(DOCUMENT_FILE_PARTS.length),
  status: z.enum(DOCUMENT_FILE_STATUSES),
  /** Set for `failed`. */
  failure: z.enum(DOCUMENT_FILE_FAILURES).nullable(),
  /** Set for `ready`: its name, its size and how many documents are in it. */
  fileName: z.string().max(255).nullable(),
  sizeBytes: z.number().int().min(0).nullable(),
  documents: z.number().int().min(0).nullable(),
  /** Pictures that did not fit in (`DOCUMENT_FILE_LIMITS.pictureBytes`) and are named only. */
  picturesLeftOut: z.number().int().min(0).nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
  /** Until when it stays. */
  expiresAt: Timestamp,
})
export type SpecDocumentFile = z.infer<typeof SpecDocumentFile>

/** What was found in the uploaded Word file, for the person who uploads it. */
export const WordTemplateFound = z.strictObject({
  /** How many styles it has. */
  styles: z.number().int().min(0),
  /** The styles a file needs and it lacks, by Word's name: the built-in ones take their place. */
  missingStyles: z.array(z.string().max(100)).max(50),
  header: z.boolean(),
  footer: z.boolean(),
  /** Pictures in the header and footer. */
  pictures: z.number().int().min(0),
})
export type WordTemplateFound = z.infer<typeof WordTemplateFound>

/** Why an uploaded template is refused (422 `word_template_refused`, `details.reason`). */
export const WORD_TEMPLATE_REFUSALS = ['not_word', 'macros', 'too_large', 'unreadable'] as const
export type WordTemplateRefusal = (typeof WORD_TEMPLATE_REFUSALS)[number]

export const WordTemplate = z.strictObject({
  name: z.string().max(WORD_TEMPLATE_LIMITS.nameChars),
  found: WordTemplateFound,
  updatedAt: Timestamp,
  updatedBy: Id.nullable(),
  /** null when that person's account is gone. */
  updatedByName: z.string().max(200).nullable(),
})
export type WordTemplate = z.infer<typeof WordTemplate>

/** null: none, the built-in look. */
export const WordTemplateAnswer = z.strictObject({ template: WordTemplate.nullable() })
export type WordTemplateAnswer = z.infer<typeof WordTemplateAnswer>

/** The uploaded file's name, shown beside the template. */
const TemplateName = z.string().trim().min(1).max(WORD_TEMPLATE_LIMITS.nameChars).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

const OrgParams = z.strictObject({ orgId: Id })
const FileParams = z.strictObject({ orgId: Id, fileId: Id })

export const SPECS_DOCUMENT_FILE_ROUTES = {
  'specs.documentFiles.createForDocument': defineRoute({
    id: 'specs.documentFiles.createForDocument',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/files',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    body: CreateDocumentFileBody,
    response: SpecDocumentFile,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.documentFiles.create': defineRoute({
    id: 'specs.documentFiles.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/document-files',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    body: CreateDocumentFileSetBody,
    response: SpecDocumentFile,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.documentFiles.get': defineRoute({
    id: 'specs.documentFiles.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/document-files/:fileId',
    params: FileParams,
    response: SpecDocumentFile,
    auth: 'session',
    scope: 'org',
  }),
  'specs.documentFiles.download': defineRoute({
    id: 'specs.documentFiles.download',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/document-files/:fileId/download',
    params: FileParams,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'org',
  }),
  'specs.wordTemplate.get': defineRoute({
    id: 'specs.wordTemplate.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/word-template',
    params: OrgParams,
    response: WordTemplateAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.wordTemplate.put': defineRoute({
    id: 'specs.wordTemplate.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/word-template',
    params: OrgParams,
    query: z.strictObject({ name: TemplateName }),
    response: WordTemplateAnswer,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: WORD_TEMPLATE_LIMITS.bytes,
    rawBody: { contentTypes: [DOCX_CONTENT_TYPE, DOTX_CONTENT_TYPE], timeoutSeconds: 60 },
  }),
  'specs.wordTemplate.delete': defineRoute({
    id: 'specs.wordTemplate.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/word-template',
    params: OrgParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
