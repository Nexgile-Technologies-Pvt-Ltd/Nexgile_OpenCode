/**
 * Object classes (PLT-17 step 4): what each consumer stores, in which bucket, with which limits and lifetime, and who
 * may read it. One registry; each consumer adds its class in its own change with the values its issue gives (SAG-02
 * `knowledge`, DRD-14 `knowledge_recording`, SPC-17 `spec_attachment`, SAG-05 `feedback_attachment`, SAG-03 `skill_bundle`, AGT-4.2 `agent_chat_attachment`, SGN-3 `spec_document_file` and `word_template`, OLD-7 `old_system_file`, DBR-1.2 `code_import_upload`, RPO-17 `code_upload` and `code_import_pack`, DSI-5 `figma_picture`, FIL-1 `studio_try_file`, CWK-5 `run_film` and `run_film_picture`, SHW-4 `shared_chat_file`, WEB-14
 * `workspace_upload` and `workspace_download`): a name in `OBJECT_CLASS_NAMES`, an entry in `OBJECT_CLASSES`. classes.test.ts checks every
 * entry (a `canRead`, the size limit of browser uploads, the bucket, the content types).
 *
 * At launch: OPS-07's `export` and `personal_export` (the person's data export across organisations, the one class
 * that belongs to a person instead of an organisation), and this issue's `dev_demo`, which exists only in
 * development and test (`storage.ts demo` and the tests use it).
 *
 * WEB-14's `workspace_upload` and `workspace_download` are transient copies of a workspace's files on their way
 * between a person's browser and the workspace's runner (modules/file-transfers): the workspace volume stays the place
 * where files live, and both expire after a day through `storage.sweep`.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { FILE_UPLOAD_GOES_ON_HOURS, WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import { ATTACHMENT_LIMITS, ATTACHMENT_STORED_TYPES } from '@nexgile/platform-client'
import type { NexgileEnv } from '../../config.ts'
import type { RequestContext } from '../../http/context.ts'
import type { BucketName } from './object-store.ts'
import { markUploadRejected, markUploadStored } from '../file-transfers/store.ts'
import { KNOWLEDGE_OBJECT_CLASS } from '../../knowledge/object-class.ts'
import { KNOWLEDGE_RECORDING_OBJECT_CLASS } from '../../knowledge/recordings/object-class.ts'
import { FEEDBACK_ATTACHMENT_OBJECT_CLASS } from '../../feedback/object-class.ts'
import { SKILL_BUNDLE_OBJECT_CLASS } from '../../skills-library/object-class.ts'
import { PLUGIN_BUNDLE_OBJECT_CLASS } from '../org-plugins/object-class.ts'
import { AGENT_CHAT_ATTACHMENT_OBJECT_CLASS } from '../../specs/agent-chat/attachment-class.ts'
import { CODE_INDEX_OBJECT_CLASS } from '../../code-index/hosted/object-class.ts'
import { CHAT_MOVE_OBJECT_CLASS } from '../chat-moves/object-class.ts'
import { PUBLISHED_PAGE_OBJECT_CLASS } from '../publications/object-class.ts'
import { CODE_IMPORT_PACK_OBJECT_CLASS, CODE_IMPORT_UPLOAD_OBJECT_CLASS, CODE_UPLOAD_OBJECT_CLASS } from '../../specs/code-imports/object-class.ts'
import { FIGMA_PICTURE_OBJECT_CLASS } from '../../specs/frames/object-class.ts'
import { SPEC_DOCUMENT_FILE_OBJECT_CLASS, WORD_TEMPLATE_OBJECT_CLASS } from '../../specs/doc-files/object-classes.ts'
import { OLD_SYSTEM_FILE_OBJECT_CLASS } from '../../specs/old-system-files/object-classes.ts'
import { SHARED_CHAT_FILE_OBJECT_CLASS } from '../../cowork/shares/object-class.ts'
import { RUN_FILM_OBJECT_CLASS, RUN_FILM_PICTURE_OBJECT_CLASS } from '../../handoff/films/object-classes.ts'
import { RELAY_FILE_OBJECT_CLASS } from '../../relay/object-class.ts'
import { STUDIO_RULE_PAPER_OBJECT_CLASS } from '../../studio/content-rules/papers-class.ts'
import { STUDIO_TRY_FILE_OBJECT_CLASS } from '../../studio/tries/object-class.ts'
import { TEST_DATA_OBJECT_CLASS, TEST_DATA_UPLOAD_OBJECT_CLASS } from '../../testing/test-data/object-class.ts'

export const MiB = 1024 * 1024
export const GiB = 1024 * MiB

/** The largest upload of a browser that may come in one signed PUT. A class with a larger file takes it in parts (`goesOnHours`, SHW-8). */
export const MAX_BROWSER_UPLOAD_BYTES = 480 * MiB

/** How long a download link of a class without `downloadLinkSeconds` stays valid. */
export const DEFAULT_DOWNLOAD_LINK_SECONDS = 300

export const OBJECT_STATES = ['pending', 'verifying', 'ready', 'rejected', 'deleting'] as const
export type ObjectState = (typeof OBJECT_STATES)[number]

export const REJECT_REASONS = ['size_mismatch', 'type_mismatch', 'checksum_mismatch', 'missing', 'verify_timeout', 'infected'] as const
export type RejectReason = (typeof REJECT_REASONS)[number]

export const OBJECT_CLASS_NAMES = [
  'export',
  'personal_export',
  'dev_demo',
  'workspace_upload',
  'workspace_download',
  'knowledge',
  'knowledge_recording',
  'spec_attachment',
  'feedback_attachment',
  'skill_bundle',
  'plugin_bundle',
  'agent_chat_attachment',
  'spec_document_file',
  'word_template',
  'old_system_file',
  'code_import_upload',
  'code_upload',
  'code_import_pack',
  'chat_move',
  'published_page',
  'figma_picture',
  'relay_file',
  'studio_try_file',
  'studio_rule_paper',
  'test_data_upload',
  'test_data',
  'run_film',
  'run_film_picture',
  'code_index',
  'shared_chat_file',
] as const
export type ObjectClass = (typeof OBJECT_CLASS_NAMES)[number]

/** A row of `objects` (migration 0016). */
export interface ObjectRow {
  id: string
  /** Null only for `personal_export`. */
  orgId: string | null
  /** Set only for `personal_export`. */
  ownerUserId: string | null
  class: ObjectClass
  bucket: BucketName
  key: string
  workspaceId: string | null
  /** The consumer's own reference, for example `knowledge_file:<id>`. */
  ownerRef: string | null
  /** The person's file name, cleaned; only ever used in `Content-Disposition`. */
  fileName: string
  contentType: string
  sizeBytes: number
  /** Lower-case hex; declared at `createUpload`, computed by `putFromServer`. */
  sha256: string | null
  /** The version `storage.verify` checked; downloads are pinned to it (null in a bucket without versioning). */
  versionId: string | null
  etag: string | null
  /** The upload in parts that its bytes come with, until they are joined (EAS-4). */
  uploadId: string | null
  state: ObjectState
  rejectReason: RejectReason | null
  createdBy: string | null
  createdAt: Date
  readyAt: Date | null
  expiresAt: Date | null
  /** The platform encrypted it itself (CTL-9, sealed.ts). */
  isSealed?: boolean
}

export interface ObjectClassSpec {
  bucket: BucketName
  /** The issue that owns the class, for docs: a platform plan ID (`OPS-07`) or a Specs plan one (`AGT-4.2`). */
  owner: string
  maxBytes: number
  /** The most bytes of a file of this type for the organisation now, where it is not `maxBytes` (DRD-12: large PDFs). */
  limitOf?(orgId: string, mediaType: string): number
  /** Media types without parameters, lower case; checked when the upload is signed and again by `storage.verify`. */
  contentTypes: readonly string[] | 'any'
  /** Types of the list that this service cannot take for the organisation now (DRD-11: old Office files where LibreOffice is missing): 415, `details.reason: 'cannot_read_here'`. */
  refuses?(orgId: string, mediaType: string): Promise<boolean>
  /** `both`: a browser through `createUpload` and the server through `putFromServer` (SAG-02's files and notes). */
  uploadedBy: 'browser' | 'server' | 'both'
  /** SHW-8: how long after its beginning an upload that is not finished goes on; without it, an hour after its last part. The storage drops parts after a day. */
  goesOnHours?: number
  /** Days from creation until `storage.sweep` deletes it; null: until deleted. */
  retentionDays: number | null
  countsTowardQuota: boolean
  /** One of the many pieces of something that the consumer audits as a whole: they have no audit entries of their own. */
  partOfAnother?: true
  /** How long a download link lives (default 5 minutes). */
  downloadLinkSeconds?: number
  /** Only in `development` and `test`. */
  developmentOnly?: boolean
  /** The consumer's permission rule for reading one object (the object's details and its download link). */
  canRead(ctx: RequestContext, object: ObjectRow): Promise<boolean>
  /** SHW-8: throws when the person may not go on with an upload that they began; asked with every part. */
  mayGoOn?(tx: OrgTx, object: ObjectRow, userId: string): Promise<void>
  /** Called by `storage.verify` in the transaction that makes the object `ready`; a throw rolls it back and retries. */
  onReady?(tx: OrgTx | Tx, object: ObjectRow): Promise<void>
  /** Called when verification rejects an upload or storage.sweep expires a pending or timed-out upload. */
  onRejected?(tx: OrgTx | Tx, object: ObjectRow): Promise<void>
}

/** The signed-in person a request is from (null for anyone else). */
export function callerUserId(ctx: Pick<RequestContext, 'principal'>): string | null {
  return ctx.principal.kind === 'user' ? ctx.principal.userId : null
}

/** Only the person who created the object (the requester of an export, the uploader of a demo file). */
export const creatorOnly = async (ctx: Pick<RequestContext, 'principal'>, object: ObjectRow): Promise<boolean> => {
  const me = callerUserId(ctx)
  return me !== null && object.createdBy === me
}

/** Only the person a `personal_export` belongs to. */
export const ownerOnly = async (ctx: Pick<RequestContext, 'principal'>, object: ObjectRow): Promise<boolean> => {
  const me = callerUserId(ctx)
  return me !== null && object.ownerUserId === me
}

/**
 * SPC-17's rules for `spec_attachment` objects: who may read one (the rule of the attachment's target), and what
 * happens when storage.verify makes one `ready` (the inspection job is queued) or rejects it (the attachment is
 * refused). The specs module registers them at startup (`registerSpecAttachmentHooks`, apps/platform-api/src/specs/
 * attachments.ts), so this registry does not import the specs module. Until then nobody reads one, and verify fails
 * the attempt (it runs again with PLT-02's backoff) rather than make an object ready that nothing inspects.
 */
export interface SpecAttachmentHooks {
  canRead(ctx: RequestContext, object: ObjectRow): Promise<boolean>
  onReady(tx: OrgTx | Tx, object: ObjectRow): Promise<void>
  onRejected(tx: OrgTx | Tx, object: ObjectRow): Promise<void>
}

let specAttachmentHooks: SpecAttachmentHooks | null = null

export function registerSpecAttachmentHooks(hooks: SpecAttachmentHooks): void {
  specAttachmentHooks = hooks
}

const attachmentHooks = (): SpecAttachmentHooks => {
  if (!specAttachmentHooks) throw new Error('objects: the spec_attachment hooks are not registered (registerSpecAttachmentHooks)')
  return specAttachmentHooks
}

/** SHW-8: who may put a file into a workspace (`file-transfers/rights.ts`), registered at startup for the same reason; until then no part of one is taken. */
type MayAddFiles = (tx: OrgTx, workspaceId: string, userId: string) => Promise<void>
let mayAddFiles: MayAddFiles = () => Promise.reject(new Error('objects: the rights of workspace_upload are not registered (registerWorkspaceUploadRights)'))

export function registerWorkspaceUploadRights(rights: MayAddFiles): void {
  mayAddFiles = rights
}

export const OBJECT_CLASSES: Record<ObjectClass, ObjectClassSpec> = {
  // OPS-07: an organisation's export, downloaded by the person who requested it, for 24 hours of each link.
  export: {
    bucket: 'exports',
    owner: 'OPS-07',
    maxBytes: 5 * GiB,
    contentTypes: ['application/zip'],
    uploadedBy: 'server',
    retentionDays: 7,
    countsTowardQuota: false,
    downloadLinkSeconds: 86_400,
    canRead: creatorOnly,
  },
  // OPS-07: one person's data across their organisations; belongs to the person (no organisation).
  personal_export: {
    bucket: 'exports',
    owner: 'OPS-07',
    maxBytes: 5 * GiB,
    contentTypes: ['application/zip'],
    uploadedBy: 'server',
    retentionDays: 7,
    countsTowardQuota: false,
    downloadLinkSeconds: 86_400,
    canRead: ownerOnly,
  },
  // PLT-17: `storage.ts demo` and the tests.
  dev_demo: {
    bucket: 'objects',
    owner: 'PLT-17',
    maxBytes: 1 * MiB,
    contentTypes: ['text/plain'],
    uploadedBy: 'browser',
    retentionDays: 1,
    countsTowardQuota: false,
    developmentOnly: true,
    canRead: creatorOnly,
  },
  // WEB-14: a file a person's browser uploads for the workspace's runner to import; the runner reads it over
  // PLT-15's internal API (not through canRead) and deletes it once the file is in the workspace.
  workspace_upload: {
    bucket: 'exports',
    owner: 'WEB-14',
    maxBytes: WORKSPACE_UPLOAD_MAX_BYTES,
    contentTypes: 'any',
    uploadedBy: 'browser',
    goesOnHours: FILE_UPLOAD_GOES_ON_HOURS,
    mayGoOn: (tx, object, userId) => (object.workspaceId ? mayAddFiles(tx, object.workspaceId, userId) : Promise.resolve()),
    retentionDays: 1,
    countsTowardQuota: false,
    canRead: creatorOnly,
    // The transfer turns `stored` in the transaction that makes the object `ready`, and `failed` in the one that
    // rejects it (so a rejected upload no longer holds one of the person's places in flight).
    onReady: (tx, object) => markUploadStored(tx, object.id),
    onRejected: (tx, object) => markUploadRejected(tx, object.id),
  },
  // WEB-14: a workspace file the runner streamed in for the person who asked to download it.
  workspace_download: {
    bucket: 'exports',
    owner: 'WEB-14',
    maxBytes: WORKSPACE_DOWNLOAD_MAX_BYTES,
    contentTypes: 'any',
    uploadedBy: 'server',
    retentionDays: 1,
    countsTowardQuota: false,
    canRead: creatorOnly,
  },
  // SAG-02: the versions of knowledge files (from the browser) and notes (from the server), read by whoever may read
  // the file (src/knowledge/object-class.ts); kept until the file is deleted.
  knowledge: KNOWLEDGE_OBJECT_CLASS,
  // DRD-14: a recorded meeting until its transcript takes its place, and after that where the organisation keeps it
  // (src/knowledge/recordings/object-class.ts).
  knowledge_recording: KNOWLEDGE_RECORDING_OBJECT_CLASS,
  // SPC-17: an image or a file of a spec document, a comment or a work item, read by whoever may read its target;
  // uploaded by a browser, or by the server for an image an import brings from the repository.
  spec_attachment: {
    bucket: 'objects',
    owner: 'SPC-17',
    // the largest of its types (EDT-3's videos); the create route checks each type's own limit first
    maxBytes: ATTACHMENT_LIMITS.maxVideoBytes,
    contentTypes: ATTACHMENT_STORED_TYPES,
    uploadedBy: 'both',
    retentionDays: null,
    countsTowardQuota: true,
    canRead: async (ctx, object) => (specAttachmentHooks ? specAttachmentHooks.canRead(ctx, object) : false),
    onReady: (tx, object) => attachmentHooks().onReady(tx, object),
    onRejected: (tx, object) => attachmentHooks().onRejected(tx, object),
  },
  // SAG-05: a file of a feedback item (a screenshot, a log, a PDF), read by whoever may read the item once its bytes
  // were checked (src/feedback/object-class.ts); uploaded by a browser or an API client, kept as long as the item.
  feedback_attachment: FEEDBACK_ATTACHMENT_OBJECT_CLASS,
  // SAG-03: the tar of a Skills Library version, written by the server, read by any member once approved (before that,
  // its publisher and Admins; src/skills-library/object-class.ts); kept until the version is deleted.
  skill_bundle: SKILL_BUNDLE_OBJECT_CLASS,
  // CTL-14: the tar of a version of a plugin of the organisation, written by the server and read by runners and the desktop app through their own routes
  // (src/modules/org-plugins/object-class.ts); kept until the version is deleted.
  plugin_bundle: PLUGIN_BUNDLE_OBJECT_CLASS,
  // AGT-4.2: a file a person attached to an Ask the agent question, read by the chat's owner only
  // (src/specs/agent-chat/attachment-class.ts); uploaded by their browser, kept as long as the chat.
  agent_chat_attachment: AGENT_CHAT_ATTACHMENT_OBJECT_CLASS,
  // SGN-3: a file made from documents, downloaded by the person who asked for it (src/specs/doc-files/files.ts), and
  // the cleaned Word template of an organisation, read by the file maker only.
  spec_document_file: SPEC_DOCUMENT_FILE_OBJECT_CLASS,
  word_template: WORD_TEMPLATE_OBJECT_CLASS,
  // OLD-7: a file that an old system was published as, for whoever may read all that is in it (src/specs/old-system-files).
  old_system_file: OLD_SYSTEM_FILE_OBJECT_CLASS,
  // DBR-1.2: the export of a database, read once by the import's job and deleted then; nobody downloads it
  // (src/specs/code-imports/object-class.ts).
  code_import_upload: CODE_IMPORT_UPLOAD_OBJECT_CLASS,
  // RPO-17: the same for a folder of code, and the files that came out of one, which only the server reads.
  code_upload: CODE_UPLOAD_OBJECT_CLASS,
  chat_move: CHAT_MOVE_OBJECT_CLASS,
  published_page: PUBLISHED_PAGE_OBJECT_CLASS,
  code_import_pack: CODE_IMPORT_PACK_OBJECT_CLASS,
  // DSI-5: the picture of a frame in Figma that a requirement shows, stored by the job that reads it and shown to who has
  // a role on the project (src/specs/frames/object-class.ts); kept as long as the version of the frame.
  figma_picture: FIGMA_PICTURE_OBJECT_CLASS,
  // SRC-10: originals on their way from a relay; deleted once they were read
  relay_file: RELAY_FILE_OBJECT_CLASS,
  // FIL-1: a file to try a draft with; a Runtime fetches it for a try, and it goes after 30 days
  studio_try_file: STUDIO_TRY_FILE_OBJECT_CLASS,
  // GRD-3: a file for somebody who assesses the organisation, until somebody deletes it
  studio_rule_paper: STUDIO_RULE_PAPER_OBJECT_CLASS,
  test_data_upload: TEST_DATA_UPLOAD_OBJECT_CLASS,
  test_data: TEST_DATA_OBJECT_CLASS,
  // CWK-5: how the change of a cloud run was tried out, sent by the workspace of the run and shown to who may see it
  run_film: RUN_FILM_OBJECT_CLASS,
  run_film_picture: RUN_FILM_PICTURE_OBJECT_CLASS,
  code_index: CODE_INDEX_OBJECT_CLASS,
  // SHW-4: a picture, a file, a film or a creation in the copy of a shared chat, shown to who may read it
  shared_chat_file: SHARED_CHAT_FILE_OBJECT_CLASS,
}

export type ObjectClassRegistry = Readonly<Record<string, ObjectClassSpec>>

/** The classes a service in `env` offers: every class, without the development-only ones outside development and test. */
export function objectClassesFor(env: NexgileEnv, classes: ObjectClassRegistry = OBJECT_CLASSES): ObjectClassRegistry {
  const dev = env === 'development' || env === 'test'
  return Object.fromEntries(Object.entries(classes).filter(([, spec]) => dev || !spec.developmentOnly))
}

/** `type/subtype`, lower case, without parameters. */
export const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/

/** The media type of a Content-Type value (parameters dropped, lower case), or null when it is not one. */
export function mediaTypeOf(value: string | null | undefined): string | null {
  if (!value) return null
  const type = value.split(';')[0]!.trim().toLowerCase()
  return MEDIA_TYPE.test(type) ? type : null
}

/** Whether the class accepts this media type. */
export function acceptsType(spec: Pick<ObjectClassSpec, 'contentTypes'>, mediaType: string): boolean {
  return spec.contentTypes === 'any' || spec.contentTypes.includes(mediaType)
}

/** When an object of this class created at `createdAt` expires (null: never). */
export function expiryOf(spec: Pick<ObjectClassSpec, 'retentionDays'>, createdAt: Date): Date | null {
  return spec.retentionDays === null ? null : new Date(createdAt.getTime() + spec.retentionDays * 86_400_000)
}
