/**
 * Images and files attached to spec documents, comments, work items (SPC-17) and test cases (TST-1), the prototypes
 * and videos embedded in documents (EDT-3), and the evidence of a test run's executions (TST-3).
 *
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/attachments   specs.attachments.create        by target (below); 201, Idempotency-Key
 * GET    /api/v1/orgs/:orgId/attachments/:attachmentId              specs.attachments.read          302 to a download link of 5 minutes
 * GET    /api/v1/orgs/:orgId/attachments/:attachmentId/info         specs.attachments.info          the attachment's state (the uploader polls it)
 * GET    /api/v1/orgs/:orgId/attachments/:attachmentId/html         specs.attachments.html          an HTML prototype's text, for the isolated frame (EDT-3)
 * DELETE /api/v1/orgs/:orgId/attachments/:attachmentId              specs.attachments.delete        the uploader within 24 hours, or the target's moderators (204)
 * GET    /api/v1/orgs/:orgId/work-items/:key/attachments            specs.attachments.listForItem   specs.project.view
 * A test case's list is `specs.testCases.attachments`, an execution's `specs.testExecutions.attachments`, a bug's
 * `specs.testBugs.attachments` (specs-tests.ts).
 *
 * Rights by target: a document needs `specs.document.edit` or `specs.document.suggest` (a suggestion may add an image),
 * a comment `specs.document.comment` on its document and must be the uploader's own, a work item
 * `specs.workItem.write`, a test case `tests.write` (and 403 `feature_disabled` while `specs.tests` is off). An
 * execution of a test run (TST-3.2) needs `tests.write` and the right to record on it (its tester, nobody's, or the
 * run's owner or `tests.manage`), and its run must not be Completed (409 `run_completed`, for a delete too). A bug
 * (TST-5) needs `tests.write`, and takes a work item's types (20 files). Reading needs `specs.document.read` (document
 * and comment targets), `specs.project.view` (work items) or `tests.read` (test cases, executions and bugs). Anyone
 * else, and anyone outside the organisation, gets 404.
 *
 * An upload: the create route checks the right and the limits and answers PLT-17's signed `PUT`; the browser uploads
 * the bytes, calls `objects.complete`, then polls `specs.attachments.info` (every second, at most
 * `ATTACHMENT_LIMITS.pollSeconds`) until the attachment is `ready`, or the route answers the refusal: 422
 * `type_not_allowed` (the bytes are not the declared type), `secret_in_attachment` (`details.rule`, never the value)
 * or `image_too_large` (`details.width`, `details.height`). The file of a refused attachment is deleted. PLT-17's own
 * answers pass through the create route: 413 `payload_too_large`, 415 `unsupported_media_type` (SVG among them), 402
 * `quota_exceeded`, and 403 `feature_disabled` while OPS-16's `cloud.uploads` is off.
 *
 * The read route answers 302 with `Cache-Control: private, no-store` to a signed URL of the storage service; 409
 * `conflict` (`details.reason: 'object_not_ready'`) until the attachment is ready, 410 `gone` when its file is missing.
 * A document image is written into the Markdown as `![alt](/api/v1/orgs/<orgId>/attachments/<attachmentId>)`.
 *
 * EDT-3: a document also takes an HTML prototype (one self-contained `.html` file, at most 5 MB) and a video (MP4 or
 * WebM, at most 100 MB), each written as an embed block, `[label](/api/v1/orgs/<orgId>/attachments/<id>){embed}`
 * (`@nexgile/spec-editor`'s `specEmbed`). The web app reads a prototype's text through `specs.attachments.html` (JSON,
 * never served as a page of the app's origin) and draws it in an isolated frame on the frames origin; a video plays
 * from the read route's redirect. Comments and work items take neither.
 *
 * TST-3.2: an execution takes what a work item takes and MP4 or WebM videos too (a screen recording of the failure, at
 * most `maxVideoBytes`, the documents' limit), never an HTML prototype; 10 files an execution. Setting the execution
 * back to Untested, or deleting its run, deletes them.
 *
 * UX-1: a wireframe is an HTML prototype the chat agent wrote (`propose_wireframe`, at most
 * `WIREFRAME_LIMITS.htmlBytes`), stored by the server as an attachment of the document with its wireframe and version
 * number; each change the agent proposes is a new version (a new attachment), the old ones kept. `specs.attachments.html`
 * answers a version's `wireframe`: its number and the earlier versions, which the embed offers to look at.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { Sha256Hex } from './file-transfers.ts'

const MiB = 1024 * 1024

/** Limits of SPC-17 step 4, and EDT-3's for prototypes and videos. */
export const ATTACHMENT_LIMITS = {
  /** `SPECS_ATTACHMENT_MAX_BYTES`: 10 MB per image or file. */
  maxBytes: 10 * MiB,
  /** EDT-3: an HTML prototype embedded in a document, one self-contained file. */
  maxHtmlBytes: 5 * MiB,
  /** EDT-3: a video (MP4 or WebM) embedded in a document. */
  maxVideoBytes: 100 * MiB,
  /**
   * Attachments (not deleted, not refused) per work item, per test case (TST-1), per comment, and images, prototypes and
   * videos per document.
   */
  perWorkItem: 20,
  perTestCase: 20,
  /** TST-3.2: evidence files (and videos) of one execution of a test run. */
  perTestExecution: 10,
  /** TST-5: files of one bug (a work item's types). */
  perTestBug: 20,
  /** SCP-7: a proof of a control has one file. */
  perControlProof: 1,
  /** RPL-9: the file that proves a point of closing an old system. */
  perClosingPoint: 1,
  /** DBR-10: pictures of one screen of a program whose source is lost. */
  perProgramScreen: 100,
  perComment: 5,
  imagesPerDocument: 200,
  /** Uploads one person may start in an hour (429 `rate_limited` beyond). */
  uploadsPerHour: 60,
  nameChars: 200,
  /** An image wider or taller than this, or with more pixels than `maxImagePixels`, is refused (`image_too_large`). */
  maxImageSide: 20_000,
  maxImagePixels: 100_000_000,
  /** The uploader may delete their attachment this long after uploading it. */
  deleteWindowHours: 24,
  /** How long the browser waits for the inspection before it says "Still checking this file". */
  pollSeconds: 30,
} as const

export const ATTACHMENT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export const ATTACHMENT_FILE_TYPES = ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json'] as const
/** The types a comment, a work item or a test case takes (SVG never: it can carry scripts; `.log` files are sent as `text/plain`). */
export const ATTACHMENT_CONTENT_TYPES = [...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_FILE_TYPES] as const
export type AttachmentContentType = (typeof ATTACHMENT_CONTENT_TYPES)[number]

/**
 * UX-1: the agent's wireframes (`propose_wireframe`): one self-contained HTML file of at most 1 MB a version, at most 20
 * versions of one wireframe (each an attachment of the document, counted in `imagesPerDocument`).
 */
export const WIREFRAME_LIMITS = {
  htmlBytes: 1024 * 1024,
  versions: 20,
  labelChars: 200,
} as const

/** EDT-3: an HTML prototype, drawn in an isolated frame. */
export const ATTACHMENT_HTML_TYPE = 'text/html'
/** EDT-3: videos, played by the browser's own player. */
export const ATTACHMENT_VIDEO_TYPES = ['video/mp4', 'video/webm'] as const
/** EDT-3: what a document embeds as a block (a prototype or a video); a document takes these and images, nothing else. */
export const ATTACHMENT_EMBED_TYPES = [ATTACHMENT_HTML_TYPE, ...ATTACHMENT_VIDEO_TYPES] as const
/** Every type the `spec_attachment` class stores. */
export const ATTACHMENT_STORED_TYPES = [...ATTACHMENT_CONTENT_TYPES, ...ATTACHMENT_EMBED_TYPES] as const

/** TST-3.2: what an execution of a test run takes as evidence: a work item's types and videos. */
export const ATTACHMENT_EVIDENCE_TYPES = [...ATTACHMENT_CONTENT_TYPES, ...ATTACHMENT_VIDEO_TYPES] as const

export const ATTACHMENT_TARGET_TYPES = ['document', 'comment', 'work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof', 'closing_point', 'program_screen'] as const
export type AttachmentTargetType = (typeof ATTACHMENT_TARGET_TYPES)[number]

/** `uploading` until the inspection has read the bytes; `ready`; `refused` (its file deleted). */
export const ATTACHMENT_STATUSES = ['uploading', 'ready', 'refused'] as const
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number]

/** Why an attachment was refused: the three checks of the inspection, or PLT-17's verification (another size, type or hash). */
export const ATTACHMENT_REFUSALS = ['type_not_allowed', 'secret_in_attachment', 'image_too_large', 'upload_rejected'] as const
export type AttachmentRefusal = (typeof ATTACHMENT_REFUSALS)[number]

export function isAttachmentImageType(type: string): boolean {
  return (ATTACHMENT_IMAGE_TYPES as readonly string[]).includes(type)
}

export function isAttachmentVideoType(type: string): boolean {
  return (ATTACHMENT_VIDEO_TYPES as readonly string[]).includes(type)
}

/** EDT-3: a prototype or a video, embedded in a document as a block. */
export function isAttachmentEmbedType(type: string): boolean {
  return (ATTACHMENT_EMBED_TYPES as readonly string[]).includes(type)
}

/** What a document takes: an image, a prototype or a video. */
export function isDocumentAttachmentType(type: string): boolean {
  return isAttachmentImageType(type) || isAttachmentEmbedType(type)
}

/** TST-3.2: what an execution of a test run takes: an image, a PDF, a text file or a video. */
export function isEvidenceAttachmentType(type: string): boolean {
  return (ATTACHMENT_EVIDENCE_TYPES as readonly string[]).includes(type)
}

/** The largest file of this type: 5 MB for a prototype, 100 MB for a video, 10 MB for anything else. */
export function attachmentMaxBytes(type: string): number {
  if (type === ATTACHMENT_HTML_TYPE) return ATTACHMENT_LIMITS.maxHtmlBytes
  if (isAttachmentVideoType(type)) return ATTACHMENT_LIMITS.maxVideoBytes
  return ATTACHMENT_LIMITS.maxBytes
}

const EXTENSION_TYPES: Readonly<Record<string, (typeof ATTACHMENT_STORED_TYPES)[number]>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  htm: 'text/html',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
}

/**
 * The content type the browser declares for a picked or pasted file: the browser's own type when the class stores it
 * (lower case, without parameters), else the one of the file's extension (`.log` and `.txt` as `text/plain`, `.md` as
 * `text/markdown`, which browsers often leave empty), else the browser's type as it is, so the server refuses it with
 * 415 (an SVG) instead of the browser guessing.
 */
export function attachmentContentType(fileName: string, browserType: string): string {
  const declared = browserType.split(';')[0]!.trim().toLowerCase()
  if ((ATTACHMENT_STORED_TYPES as readonly string[]).includes(declared)) return declared
  const ext = /\.([A-Za-z0-9]{1,10})$/.exec(fileName)?.[1]?.toLowerCase()
  const byExtension = ext ? EXTENSION_TYPES[ext] : undefined
  if (byExtension && (declared === '' || declared === 'application/octet-stream' || declared.startsWith('text/'))) return byExtension
  return declared || 'application/octet-stream'
}

/** The URL of an attachment, as a document's Markdown and the API's answers write it. */
export function attachmentUrl(orgId: string, attachmentId: string): string {
  return `/api/v1/orgs/${orgId}/attachments/${attachmentId}`
}

/** An attachment URL (`attachmentUrl`), with the organisation's id and the attachment's id as groups 1 and 2. */
export const ATTACHMENT_URL_PATTERN = /^\/api\/v1\/orgs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

/** The ids of an attachment URL, or null. */
export function parseAttachmentUrl(src: string): { orgId: string; attachmentId: string } | null {
  const m = ATTACHMENT_URL_PATTERN.exec(src)
  return m ? { orgId: m[1]!, attachmentId: m[2]! } : null
}

/** 1 to 200 characters, no control character (C0, DEL, C1, line and paragraph separators). Shown as text only. */
export const AttachmentName = z
  .string()
  .min(1)
  .max(ATTACHMENT_LIMITS.nameChars)
  .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]*$/, 'must not contain control characters or line breaks')

/** The name a new attachment is given: an `AttachmentName` without bidirectional controls (SEC-013); names from before keep theirs. */
export const NewAttachmentName = AttachmentName.refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** A lower-case media type without parameters; the class decides whether it is taken (415 otherwise). */
export const AttachmentMediaType = z
  .string()
  .max(100)
  .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/, 'must be a lower-case media type without parameters')

export const CreateAttachmentRequest = z.strictObject({
  targetType: z.enum(ATTACHMENT_TARGET_TYPES),
  /** The document, the comment (the caller's own), the work item, the test case (TST-1), or the execution of a test run (TST-3). */
  targetId: Id,
  name: NewAttachmentName,
  contentType: AttachmentMediaType,
  /** At most `attachmentMaxBytes(contentType)`; a larger size is refused with 413 `payload_too_large` (`details.maxBytes`). */
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: Sha256Hex,
})
export type CreateAttachmentRequest = z.infer<typeof CreateAttachmentRequest>

export const AttachmentSummary = z.strictObject({
  id: Id,
  projectId: Id,
  targetType: z.enum(ATTACHMENT_TARGET_TYPES),
  targetId: Id,
  /** The document of a document or comment target; null for a work item, a test case or an execution. */
  documentId: Id.nullable(),
  name: AttachmentName,
  contentType: z.string().max(100),
  sizeBytes: z.number().int().min(1),
  status: z.enum(ATTACHMENT_STATUSES),
  /** From an image's header; null for other files and until the attachment is ready. */
  width: z.number().int().min(1).nullable(),
  height: z.number().int().min(1).nullable(),
  /** `attachmentUrl(orgId, id)`. */
  url: z.string().max(200),
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  createdAt: Timestamp,
})
export type AttachmentSummary = z.infer<typeof AttachmentSummary>

export const CreateAttachmentResponse = z.strictObject({
  attachment: AttachmentSummary,
  upload: z.strictObject({
    /** A signed URL of the storage service, valid 15 minutes, bound to the size and type. */
    url: z.string().max(8192),
    method: z.literal('PUT'),
    /** Headers the PUT must send as they are (`Content-Type`); the browser sets `Content-Length` itself. */
    headers: z.record(z.string().max(64), z.string().max(1024)),
    expiresAt: Timestamp,
  }),
  /** PLT-17's object, for `objects.complete` after the PUT. */
  objectId: Id,
  /** `attachmentUrl(orgId, id)`: what an image's `src` is once the attachment is ready. */
  url: z.string().max(200),
})
export type CreateAttachmentResponse = z.infer<typeof CreateAttachmentResponse>

export const AttachmentList = z.strictObject({
  /** Ready attachments, oldest first. */
  items: z.array(AttachmentSummary).max(Math.max(ATTACHMENT_LIMITS.perWorkItem, ATTACHMENT_LIMITS.perTestCase)),
})
export type AttachmentList = z.infer<typeof AttachmentList>

/** At most this many entries in `AttachmentHtml.reaches`. */
export const HTML_REACHES_MAX = 10

/**
 * EDT-3: an HTML prototype's text, for the web app to hand to an isolated frame. JSON, so the browser never reads it as
 * a page of the app's origin.
 */
export const AttachmentHtml = z.strictObject({
  id: Id,
  html: z.string().max(ATTACHMENT_LIMITS.maxHtmlBytes),
  /**
   * What the page tries to reach on the network (`htmlNetworkReaches`): the hosts of absolute addresses it loads, and
   * `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon` when its scripts call them. The frame's
   * policy blocks every one of them; the web app says so under the prototype.
   */
  reaches: z.array(z.string().max(255)).max(HTML_REACHES_MAX),
  /**
   * UX-1: present when the prototype is a version of a wireframe the agent wrote: its wireframe (the id of its first
   * version's attachment), its number, and the earlier versions that are still there, newest first.
   */
  wireframe: z
    .strictObject({
      id: Id,
      version: z.number().int().min(1).max(WIREFRAME_LIMITS.versions),
      earlier: z.array(z.strictObject({ version: z.number().int().min(1).max(WIREFRAME_LIMITS.versions), attachmentId: Id })).max(WIREFRAME_LIMITS.versions - 1),
    })
    .optional(),
})
export type AttachmentHtml = z.infer<typeof AttachmentHtml>

const AttachmentParams = z.strictObject({ orgId: Id, attachmentId: Id })

/**
 * A work item's key or id: `WORK_ITEM_REF_PATTERN` of specs-work-items.ts, written out here because that file imports
 * specs-comments.ts, which imports this one.
 */
const ItemRef = z
  .string()
  .max(36)
  .regex(/^(?:[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/, { message: 'is not a work item key or id' })

export const SPECS_ATTACHMENT_ROUTES = {
  'specs.attachments.create': defineRoute({
    id: 'specs.attachments.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/attachments',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    body: CreateAttachmentRequest,
    response: CreateAttachmentResponse,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.attachments.read': defineRoute({
    id: 'specs.attachments.read',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/attachments/:attachmentId',
    params: AttachmentParams,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'org',
  }),
  'specs.attachments.info': defineRoute({
    id: 'specs.attachments.info',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/attachments/:attachmentId/info',
    params: AttachmentParams,
    response: AttachmentSummary,
    auth: 'session',
    scope: 'org',
  }),
  'specs.attachments.html': defineRoute({
    id: 'specs.attachments.html',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/attachments/:attachmentId/html',
    params: AttachmentParams,
    response: AttachmentHtml,
    auth: 'session',
    scope: 'org',
  }),
  'specs.attachments.delete': defineRoute({
    id: 'specs.attachments.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/attachments/:attachmentId',
    params: AttachmentParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.attachments.listForItem': defineRoute({
    id: 'specs.attachments.listForItem',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/attachments',
    params: z.strictObject({ orgId: Id, key: ItemRef }),
    response: AttachmentList,
    auth: 'session',
    scope: 'org',
  }),
} as const
