/**
 * Knowledge files (SAG-02 step 3): files and short Markdown notes a team keeps for its agents, in a spec project or
 * once for the whole organisation. Their text is converted, checked for secrets and indexed; agents and people
 * search it.
 *
 * GET    /api/v1/orgs/:orgId/knowledge                                     specs.knowledge.org.list            knowledge.read (every member)
 * POST   /api/v1/orgs/:orgId/knowledge                                     specs.knowledge.org.upload          knowledge.manage (Owners, Admins; 201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/knowledge/check                               specs.knowledge.org.checkFiles      knowledge.manage (EAS-4: which files are here already, and how many have room; changes nothing)
 * POST   /api/v1/orgs/:orgId/knowledge/notes                               specs.knowledge.org.createNote      knowledge.manage (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge            specs.knowledge.project.list        knowledge.read (anyone with a role on the project)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge            specs.knowledge.project.upload      knowledge.manage (Editors and above; 201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/check      specs.knowledge.project.checkFiles  knowledge.manage (EAS-4)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/notes      specs.knowledge.project.createNote  knowledge.manage (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/search     specs.knowledge.search              knowledge.read (the project's files and the organisation's)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId                             specs.knowledge.get                 knowledge.read
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/personal-data               specs.knowledge.personalData.get      knowledge.manage (what was found; DSI-6)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/personal-data/examples      specs.knowledge.personalData.examples knowledge.manage (partly covered, read from the file)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/personal-data               specs.knowledge.personalData.decide   knowledge.manage (hide, leave out, keep with a reason, or do not store; 202)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/text                        specs.knowledge.text                knowledge.read (TRC-6: the text of a version as agents read it, from a passage on)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/quotes                      specs.knowledge.quotes              knowledge.read (TRC-1: the sentences a requirement can name as its source)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/pictures                    specs.knowledge.pictures.list        knowledge.read (the pictures nobody read, with their descriptions; DRD-8)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/pictures/describe           specs.knowledge.pictures.describe    knowledge.manage (an agent job proposes descriptions; 202; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/pictures/:key               specs.knowledge.pictures.view        knowledge.read (the picture itself)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/pictures/:key               specs.knowledge.pictures.confirm     knowledge.manage (confirms, corrects or writes its description)
 * DELETE /api/v1/orgs/:orgId/knowledge/:fileId/pictures/:key               specs.knowledge.pictures.forget      knowledge.manage (takes a proposal or a description away; 204)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/pages                       specs.knowledge.pages.list           knowledge.read (the scanned pages of the current version; DRD-5)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/pages/:page                 specs.knowledge.pages.get            knowledge.read (the text that was read on one, or a person's)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/pages/:page                 specs.knowledge.pages.correct        knowledge.manage (corrects it, or takes the correction back)
 * GET    /api/v1/orgs/:orgId/knowledge-copies                              specs.knowledge.org.copies.list     knowledge.read (the groups of near-copies; REG-2)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-copies     specs.knowledge.project.copies.list knowledge.read (those with a file of the project)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/copies/:otherId             specs.knowledge.copies.compare      knowledge.read (on both; where their texts differ)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/changes   specs.knowledge.versions.compare    knowledge.read (where a later version's text differs; TRC-2)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/copies                      specs.knowledge.copies.decide       knowledge.read, and knowledge.manage on each file that changes (which of them counts, or both; 204)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/speakers                    specs.knowledge.speakers.list       knowledge.read (who speaks in a transcript; DRD-14)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/speakers                    specs.knowledge.speakers.name       knowledge.manage (their names, as a new version)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/recording                   specs.knowledge.recording.download  knowledge.read (302 to a 5-minute link, while the recording is kept)
 * DELETE /api/v1/orgs/:orgId/knowledge/:fileId/recording                   specs.knowledge.recording.delete    knowledge.manage (204; the transcript stays)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/state                       specs.knowledge.state.set           knowledge.manage (draft, valid or replaced, or takes that back; REG-3)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/trust                       specs.knowledge.trust.set           knowledge.manage (its level, or takes that back; approved and more than its source only with knowledge.connect; SRC-16)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/withdrawal                  specs.knowledge.withdrawal.set      knowledge.manage (marks a file without a source as withdrawn, or takes that back; TRC-3)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/validity                    specs.knowledge.validity.set        knowledge.manage (from which and until which day it holds, or takes that back; TRC-4)
 * PUT    /api/v1/orgs/:orgId/knowledge/:fileId/owner                       specs.knowledge.owner.set           knowledge.manage (who keeps it, or takes that back; TRC-5)
 * PATCH  /api/v1/orgs/:orgId/knowledge/:fileId                             specs.knowledge.update              knowledge.manage (where it is and where it goes)
 * DELETE /api/v1/orgs/:orgId/knowledge/:fileId                             specs.knowledge.delete              knowledge.manage (204)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/retry                       specs.knowledge.retry               knowledge.manage (a failed file; 202)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/password                    specs.knowledge.unlock              knowledge.manage (the password of a locked file, which is kept nowhere; 202; DRD-13)
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/download  specs.knowledge.download            knowledge.read (302 to a 5-minute link, as an attachment)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/document                    specs.knowledge.document            knowledge.read (a note's document, made on first open; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/documents/:documentId/knowledge-note          specs.knowledge.note                specs.document.read (the note a knowledge document holds)
 *
 * KB-2: folders, in a project's knowledge or the organisation's own (at most five levels, 500 a place, by name). A file
 * or note is in at most one folder (`folderId`); the list takes `folderId` (a folder's id, or `none` for the files in
 * no folder), and an upload, a note and the file's PATCH name the folder. Search hits and the agents' knowledge tools
 * give each file's folder path. A folder that holds files or folders is not deleted (409 `folder_not_empty`).
 *
 * GET    /api/v1/orgs/:orgId/knowledge-folders                             specs.knowledge.org.folders.list      knowledge.read
 * POST   /api/v1/orgs/:orgId/knowledge-folders                             specs.knowledge.org.folders.create    knowledge.manage (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-folders    specs.knowledge.project.folders.list  knowledge.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-folders    specs.knowledge.project.folders.create knowledge.manage (201; Idempotency-Key)
 * PATCH  /api/v1/orgs/:orgId/knowledge-folders/:folderId                   specs.knowledge.folders.update        knowledge.manage (rename, or move under another folder of the same place)
 * DELETE /api/v1/orgs/:orgId/knowledge-folders/:folderId                   specs.knowledge.folders.delete        knowledge.manage (204; 409 folder_not_empty)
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
 * SRC-1: sources. A source is a place files come from; a script with an API token (`knowledge:write`) makes one of kind
 * `api` and pushes files with their `source`: the id each has there (`externalId`), its address and its version. The id
 * names the file, not the name: a renamed or moved original keeps its file. The same bytes answer `unchanged: true` and
 * no signed upload. `seen` takes the ids of a full run and marks the files it does not name as withdrawn; nothing is
 * deleted by it. A file with a source is not renamed, moved or replaced by hand (409, `reason: 'file_has_source'`).
 * Deleting a source keeps its files, as files without a source; one that a connection keeps (SRC-4, `knowledge.decide`)
 * can take its copies with it (`copies=delete`).
 *
 * GET    /api/v1/orgs/:orgId/knowledge-sources                             specs.knowledge.org.sources.list      knowledge.read
 * POST   /api/v1/orgs/:orgId/knowledge-sources                             specs.knowledge.org.sources.create    knowledge.manage (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-sources    specs.knowledge.project.sources.list  knowledge.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-sources    specs.knowledge.project.sources.create knowledge.manage (201; Idempotency-Key)
 * PATCH  /api/v1/orgs/:orgId/knowledge-sources/:sourceId                   specs.knowledge.sources.update        knowledge.manage (rename; how often a connected one is synced)
 * DELETE /api/v1/orgs/:orgId/knowledge-sources/:sourceId                   specs.knowledge.sources.delete        knowledge.manage (204; `?copies=`)
 * POST   /api/v1/orgs/:orgId/knowledge-sources/:sourceId/seen              specs.knowledge.sources.seen          knowledge.manage (the ids of a full run)
 * DELETE /api/v1/orgs/:orgId/knowledge-sources/:sourceId/files             specs.knowledge.sources.deleteFile    knowledge.manage (204; `?externalId=`)
 * POST   /api/v1/orgs/:orgId/knowledge-sources/:sourceId/sync              specs.knowledge.sources.sync          knowledge.manage (SRC-5: Sync now, for a connected source)
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/complete  specs.knowledge.completeUpload        knowledge.manage (after the PUT; what a token calls in place of objects.complete)
 *
 * An upload names each file (`name`, `contentType`, `sizeBytes`, `sha256`); the answer has one signed upload per file.
 * The browser `PUT`s the bytes there and calls PLT-17's `objects.complete` with the upload's `objectId`; once
 * PLT-17 has checked the object, the file moves from `uploading` to `processing`, then to `ready` (or `refused` when
 * its text holds a secret, `failed` when it cannot be converted). A name the project (or the organisation) already
 * has adds a version. Anyone without read access gets 404, as a member of another organisation does.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { PERSONAL_DATA_KINDS, PERSONAL_DATA_PLACES_MAX, PersonalDataCount, PersonalDataFinding, PersonalDataKindSchema, PersonalDataPolicy, PersonalDataReason } from './personal-data.ts'
import { BIDI_CONTROLS, BIDI_CONTROLS_MESSAGE, Id, NAME_CURSOR_CHARS, Page, PageQuery, Timestamp } from './common.ts'
import { KNOWLEDGE_DOCUMENT_STATES, KnowledgeDocumentState, KnowledgeStateMark } from './knowledge-states.ts'
import { KnowledgeFileMeeting } from './knowledge-file-meeting.ts'
import { KnowledgeFileLabels } from './knowledge-labels.ts'
import { KnowledgeFileTrust, KnowledgeTrustBody, KnowledgeTrustLevel } from './knowledge-trust.ts'
import { KnowledgeFileOwner, KnowledgeOwnerBody } from './knowledge-owners.ts'
import { KnowledgeFileValidity, KnowledgeValidityBody, KnowledgeValidityMark } from './knowledge-validity.ts'
import { KNOWLEDGE_RECORDING_CONTENT_TYPES, KNOWLEDGE_RECORDING_REASONS, KnowledgeFileRecording, KnowledgeSpeakers, KnowledgeSpeakersBody } from './knowledge-recordings.ts'
import { KnowledgeText, KnowledgeTextQuery } from './knowledge-text.ts'
import { KnowledgeFileWithdrawn, KnowledgeMarkWithdrawnBody, KnowledgeWithdrawnMark } from './knowledge-withdrawals.ts'
import { ObjectCompleted } from './objects.ts'
import { AgentJob, AgentJobAnswer } from './specs-agent-jobs.ts'
import { AgentReadiness } from './specs-agent-readiness.ts'
import { SPEC_PROJECT_KEY_PATTERN, SpecDocumentLockSchema, SpecsActionSchema } from './specs.ts'
import { VersionCompareHunk, VersionCompareStats } from './specs-versions.ts'
import { WorkItemRef } from './specs-work-items.ts'
import { KNOWLEDGE_NAME_MAX_CHARS } from './limits-and-names.ts'

export { KNOWLEDGE_NAME_MAX_CHARS } from './limits-and-names.ts'

/**
 * KB-1: images a team keeps as knowledge (screens, whiteboards, diagrams). They are not converted: an image's text is
 * its name and the description its uploader typed, and an agent looks at the image itself with `view_knowledge_image`.
 */
export const KNOWLEDGE_IMAGE_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export type KnowledgeImageContentType = (typeof KNOWLEDGE_IMAGE_CONTENT_TYPES)[number]

/**
 * DRD-11: Office's formats of before 2007, RTF and OpenDocument. LibreOffice turns them into today's formats, so a service
 * without it answers 415 for them (`details.reason: 'cannot_read_here'`).
 */
export const KNOWLEDGE_OLD_OFFICE_CONTENT_TYPES = [
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/rtf',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
] as const
export type KnowledgeOldOfficeContentType = (typeof KNOWLEDGE_OLD_OFFICE_CONTENT_TYPES)[number]

/** DRD-11: saved emails, `.msg` of Outlook and `.eml`. What is attached to one becomes files of their own. */
export const KNOWLEDGE_MESSAGE_CONTENT_TYPES = ['application/vnd.ms-outlook', 'message/rfc822'] as const
export type KnowledgeMessageContentType = (typeof KNOWLEDGE_MESSAGE_CONTENT_TYPES)[number]
/** Files attached to one message or one PDF that become files; the note `attachments_left_out` names the others. */
export const KNOWLEDGE_ATTACHMENTS_MAX = 50
/** A message attached to a message attached to a message: the files of one deeper than this stay in it. */
export const KNOWLEDGE_ATTACHMENTS_DEPTH = 3

/** DRD-14: transcripts of meetings, `.vtt` (Teams, Zoom, Webex) and `.srt`: each line has its time and often its speaker. */
export const KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES = ['text/vtt', 'application/x-subrip'] as const
export type KnowledgeTranscriptContentType = (typeof KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES)[number]

/** The content types a knowledge file may have (PLT-17's `knowledge` object class; anything else is 415). */
export const KNOWLEDGE_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  // DRD-8: drawings of Visio (`.vsdx`) and draw.io (`.drawio`)
  'application/vnd.ms-visio.drawing.main+xml',
  'application/vnd.jgraph.mxfile',
  ...KNOWLEDGE_OLD_OFFICE_CONTENT_TYPES,
  ...KNOWLEDGE_MESSAGE_CONTENT_TYPES,
  ...KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES,
  'text/csv',
  'text/markdown',
  'text/plain',
  'text/html',
  ...KNOWLEDGE_IMAGE_CONTENT_TYPES,
] as const
export type KnowledgeContentType = (typeof KNOWLEDGE_CONTENT_TYPES)[number]
export const KnowledgeContentTypeSchema = z.enum(KNOWLEDGE_CONTENT_TYPES)

/** What a file's version may be: DRD-14's recordings too, until their transcript takes their place. Nothing else takes recordings: not a source, an email or a chat. */
export const KNOWLEDGE_FILE_CONTENT_TYPES = [...KNOWLEDGE_CONTENT_TYPES, ...KNOWLEDGE_RECORDING_CONTENT_TYPES] as const
export type KnowledgeFileContentType = (typeof KNOWLEDGE_FILE_CONTENT_TYPES)[number]
const KnowledgeFileContentTypeSchema = z.enum(KNOWLEDGE_FILE_CONTENT_TYPES)

/** The type of a file by the end of its name: browsers and mail programs often give none, or one of their own. */
export const KNOWLEDGE_EXTENSIONS: Readonly<Record<string, KnowledgeContentType>> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  vsdx: 'application/vnd.ms-visio.drawing.main+xml',
  drawio: 'application/vnd.jgraph.mxfile',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  msg: 'application/vnd.ms-outlook',
  eml: 'message/rfc822',
  vtt: 'text/vtt',
  srt: 'application/x-subrip',
  csv: 'text/csv',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  html: 'text/html',
  htm: 'text/html',
  // KB-1: images, which agents look at with view_knowledge_image
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

/** The type of a file with this name, or null for one that Knowledge does not read. */
export function knowledgeTypeOfName(name: string): KnowledgeContentType | null {
  const extension = /\.([^.]*)$/.exec(name.trim())?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(KNOWLEDGE_EXTENSIONS, extension) ? KNOWLEDGE_EXTENSIONS[extension]! : null
}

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
export const KNOWLEDGE_FILE_STATUSES = ['uploading', 'processing', 'held', 'ready', 'refused', 'failed'] as const
export type KnowledgeFileStatus = (typeof KNOWLEDGE_FILE_STATUSES)[number]

/**
 * KNW-1: why a file needs somebody, the most pressing first. `secret`: a secret was found in it, so it was refused. `unread`: it could not
 * be read, or never arrived. `personal_data`: it holds some that nobody has decided about, or that the organisation does not take. `old`:
 * it does not hold any more: withdrawn, replaced by another file, or past its last day.
 */
export const KNOWLEDGE_FILE_NEEDS = ['secret', 'unread', 'personal_data', 'old'] as const
export const KnowledgeFileNeed = z.enum(KNOWLEDGE_FILE_NEEDS)
export type KnowledgeFileNeed = z.infer<typeof KnowledgeFileNeed>

/** DSI-6: a file held for its personal data is deleted when nobody decided after this many days. */
export const KNOWLEDGE_HELD_DAYS = 7

/**
 * DSI-6: what became of the personal data found in a file's current version:
 * - `held`: the file waits for a person's decision; nobody reads or finds it, and it is deleted at `deleteAt`;
 * - `listed`: the file was stored before it was looked at (or is a note written in the editor); a person can decide;
 * - `kept`: a person kept it with a reason; `hidden`: the values were hidden, and only that file is stored;
 * - `refused`: the organisation's policy refused it, and its bytes are gone.
 */
export const KNOWLEDGE_PERSONAL_DATA_STATES = ['held', 'listed', 'kept', 'hidden', 'refused'] as const
export type KnowledgePersonalDataState = (typeof KNOWLEDGE_PERSONAL_DATA_STATES)[number]
export const KnowledgePersonalDataSummary = z.strictObject({
  state: z.enum(KNOWLEDGE_PERSONAL_DATA_STATES),
  /** Kinds and how many, never a value. */
  found: z.array(PersonalDataCount).max(PERSONAL_DATA_KINDS.length),
  /** `hidden`: the kinds that a person kept while others were hidden (`found`). They are still in the file. */
  kept: z.array(PersonalDataCount).max(PERSONAL_DATA_KINDS.length).optional(),
  /** `held`: when the file is deleted if nobody decides. */
  deleteAt: Timestamp.nullable(),
})
export type KnowledgePersonalDataSummary = z.infer<typeof KnowledgePersonalDataSummary>

/** Why a `held` file is asked about again: this type of file cannot be changed (a PDF), or values were still found afterwards. */
export const KNOWLEDGE_HIDE_FAILURES = ['cannot_hide', 'not_hidden'] as const

/** What a person who may decide sees of the personal data in a file's current version. */
export const KnowledgePersonalData = z.strictObject({
  version: z.number().int().min(1),
  state: z.enum(KNOWLEDGE_PERSONAL_DATA_STATES),
  findings: z.array(PersonalDataFinding).max(PERSONAL_DATA_KINDS.length),
  /** The organisation's rule for each kind now: `refuse` cannot be passed, `mask` is always hidden. */
  policy: PersonalDataPolicy,
  /** Whether values can be hidden in a file of this type (not in a PDF, nor in a note written in the editor). */
  canHide: z.boolean(),
  /** Hiding was tried and did not work. */
  hideFailure: z.enum(KNOWLEDGE_HIDE_FAILURES).nullable(),
  /** Earlier versions that go when values are hidden, because nobody looked at them or decided to keep them. */
  earlierVersions: z.number().int().min(0),
  deleteAt: Timestamp.nullable(),
})
export type KnowledgePersonalData = z.infer<typeof KnowledgePersonalData>

/** Examples of each kind, partly covered (`a•••@m•••.com`), read from the file for this answer and stored nowhere. */
export const KnowledgePersonalDataExamples = z.strictObject({
  examples: z.array(z.strictObject({ kind: PersonalDataKindSchema, values: z.array(z.string().max(200)).max(5) })).max(PERSONAL_DATA_KINDS.length),
})
export type KnowledgePersonalDataExamples = z.infer<typeof KnowledgePersonalDataExamples>

/**
 * A decision about the personal data in one version: `store` for the current one (409 `conflict` when there is a newer
 * one by now), `discard` for any.
 */
export const KnowledgePersonalDataDecision = z.discriminatedUnion('decision', [
  /** Do not store it: the version goes (an earlier one is the current version again), or the file when it has no other. */
  z.strictObject({ decision: z.literal('discard'), version: z.number().int().min(1) }),
  z.strictObject({
    decision: z.literal('store'),
    version: z.number().int().min(1),
    /** Kinds whose values are hidden, everywhere in the file. */
    hide: z.array(PersonalDataKindSchema).max(PERSONAL_DATA_KINDS.length),
    /** Columns whose values are left out, as `<table>:<column>` of a finding. */
    leaveOut: z.array(z.string().regex(/^\d{1,6}:\d{1,6}$/)).max(PERSONAL_DATA_KINDS.length * PERSONAL_DATA_PLACES_MAX),
    /** Required when a kind that was found stays in the file. */
    reason: PersonalDataReason.optional(),
  }),
])
export type KnowledgePersonalDataDecision = z.infer<typeof KnowledgePersonalDataDecision>

/**
 * DRD-13: a file that is locked: it needs a password, the one that was entered last is wrong, or it is under a company's
 * rights management (Microsoft Purview), which no password opens.
 */
export const KNOWLEDGE_LOCKED_REASONS = ['needs_password', 'wrong_password', 'rights_protected'] as const
export type KnowledgeLockedReason = (typeof KNOWLEDGE_LOCKED_REASONS)[number]

/**
 * Why a file is `failed`: the converter's time, text or memory limit, a file it cannot read, an upload PLT-17 refused, a locked
 * file, or (SRC-11) an original that its source did not give, which the next sync asks for again, or a recording without a transcript.
 */
export const KNOWLEDGE_FAILED_REASONS = ['timeout', 'too_large', 'convert_error', 'upload_rejected', 'source_unavailable', ...KNOWLEDGE_LOCKED_REASONS, ...KNOWLEDGE_RECORDING_REASONS] as const
export type KnowledgeFailedReason = (typeof KNOWLEDGE_FAILED_REASONS)[number]

/** DRD-13: the types whose password a person can enter; an old Office or OpenDocument file is only said to have one. */
export const KNOWLEDGE_PASSWORD_CONTENT_TYPES: readonly KnowledgeContentType[] = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]
/** The longest password Office takes. */
export const KNOWLEDGE_PASSWORD_MAX_CHARS = 255
/** How often a password can be entered for one file in ten minutes. */
export const KNOWLEDGE_PASSWORD_TRIES = 5
export const KNOWLEDGE_PASSWORD_WINDOW_SECONDS = 600

/** The password of one version of a locked file. The file is `processing` with it, then `ready`, or `failed` with `wrong_password`. */
export const KnowledgePasswordBody = z.strictObject({
  version: z.number().int().min(1),
  password: z.string().min(1).max(KNOWLEDGE_PASSWORD_MAX_CHARS),
})
export type KnowledgePasswordBody = z.infer<typeof KnowledgePasswordBody>

/** Whether a person can enter the password of this file. */
export const knowledgePasswordAsked = (file: { status: string; failedReason: string | null; contentType: string }): boolean =>
  file.status === 'failed' && (file.failedReason === 'needs_password' || file.failedReason === 'wrong_password') && (KNOWLEDGE_PASSWORD_CONTENT_TYPES as readonly string[]).includes(file.contentType)

/**
 * DRD-1: what reading a file can find that its text alone does not say, so that nobody trusts text that is not there:
 * - `no_text`: no letter and no digit was found (a scan, or an empty file);
 * - `little_text`: a PDF with fewer than `KNOWLEDGE_LITTLE_TEXT_CHARS_PER_PAGE` letters and digits a page on average;
 * - `pages_left_out`: pages of a PDF, or parts of a long Word file or text, that are not here: they could not be read, or the
 *   file has more text than is kept of one (DRD-12); the places name them, `page 57` or `pages 801 to 900`;
 * - `struck_text`: passages of a Word file, a presentation, a PDF, a web page or a Confluence page that are struck through; they read `~~text~~ (removed)`;
 * - `open_changes`: tracked changes of a Word file that nobody accepted or rejected yet; both texts are there, marked;
 * - `comments`: comments of a Word file, each written after its paragraph, notes and comments on the cells of a workbook, comments on the slides of a presentation, or notes on a PDF;
 * - `form_answers`: fields of a PDF form with an answer, and its boxes that are ticked; each stands behind its question as `[filled in: …]`, or as `☒` before its words;
 * - `signatures`: digital signatures of a PDF, which nobody has checked; they read `[signed: …]`;
 * - `put_on_top`: words, stamps and drawings that somebody has put on a page of a PDF later; they read `[added: …]`, `[stamp: …]` and `[drawn by hand]`;
 * - `hidden_sheets`, `hidden_cells`: sheets, rows and columns of a workbook that Excel does not show, marked in the text;
 * - `hidden_slides`: slides of a presentation that are not shown, marked in the text; the places are their numbers;
 * - `hidden_text`: parts of a web page, boxes on a slide, or fields and notes of a PDF that nobody who opens the file sees; they are left out of the text;
 * - `macros`: Confluence macros whose content is not in the page (tickets, a drawing, another page): one for each name, with the names as places;
 * - `encoding_guessed`: a text file does not say its encoding and is not UTF-8; the place is the name of the likeliest one;
 * - `cells_left_out`: a workbook or a CSV file is larger than can be read; one for each sheet that is not whole, with the row where reading stopped;
 * - `formulas_left_out`: a workbook has more formulas, named ranges or rules for what may be entered than can be read; the places are the sheets where some are missing;
 * - `files_attached`: files attached to a PDF that Knowledge reads, each as a file of its own beside it; the places are their names;
 * - `attachments_left_out`: files attached to a saved email or a PDF that did not become files of their own; the places are their names;
 * - `hidden_lines`: lines that look like a password or a key, each hidden in the text as `[line hidden: looks like a secret]` (DRD-9); the places are the lines and what they look like, never what they say;
 * - `pictures`: pictures stand in the file whose content is not in its text, each marked there as `[Picture 2: not read]`; the places say where they are, `picture 2 on slide 5`;
 * - `waiting_pages`: scanned pages, or an image file, whose text is still to be read in the background (DRD-5);
 * - `recognised_pages`: scanned pages whose text was read by text recognition, headed `Page 12 (read from a scan)`; an image file with text in it has the note without a place;
 * - `unsure_pages`: the ones of them that were hard to read, marked so in the text;
 * - `unread_pages`: scanned pages without their text: not readable, or past the number of pages that is read;
 * - `corrected_pages`: scanned pages, or an image file, whose text a person corrected;
 * - `corrections_dropped`: pages whose text was corrected in the version before; this one was read anew, without that;
 * - `reconvert_failed`: the improved converter could not read the file again, so its earlier text stays;
 * - `transcribed` (DRD-14): speech models wrote the text down from a recording: names and numbers can be wrong, and who speaks;
 * - `personal_data`, `personal_data_hidden`: a file of a chat only (DSI-6): how many values there are, `places` naming
 *   the kinds; hidden ones are not in the text the agent reads, and the file itself was not kept;
 * - `addresses_ai`: words that speak to an AI, or that nobody who opens the file sees (SRC-16). The agent gets a placeholder instead; the places are the lines.
 */
export const KNOWLEDGE_READING_NOTES = ['hidden_lines', 'no_text', 'little_text', 'pages_left_out', 'struck_text', 'open_changes', 'comments', 'form_answers', 'signatures', 'put_on_top', 'hidden_sheets', 'hidden_cells', 'hidden_slides', 'hidden_text', 'macros', 'encoding_guessed', 'cells_left_out', 'formulas_left_out', 'files_attached', 'attachments_left_out', 'pictures', 'waiting_pages', 'recognised_pages', 'unsure_pages', 'unread_pages', 'corrected_pages', 'corrections_dropped', 'reconvert_failed', 'personal_data', 'personal_data_hidden', 'addresses_ai', 'transcribed'] as const
export type KnowledgeReadingNoteCode = (typeof KNOWLEDGE_READING_NOTES)[number]
export const KNOWLEDGE_LITTLE_TEXT_CHARS_PER_PAGE = 40
/** Notes of one report, at most: each code is there once. Above the codes there are now, so that a new code changes no schema. */
export const KNOWLEDGE_READING_NOTES_MAX = 50
/** Places one note names; `count` says how many there are in all. */
export const KNOWLEDGE_READING_PLACES_MAX = 20
export const KNOWLEDGE_READING_PLACE_MAX_CHARS = 200

/** DRD-1: one note of a version's reading report. It never quotes the file's text, except the name of a sheet. */
export const KnowledgeReadingNote = z.strictObject({
  code: z.enum(KNOWLEDGE_READING_NOTES),
  /** How many there are in the file. */
  count: z.number().int().min(1),
  /** Where the first of them are, such as `page 4` or `Sheet "Rates 2025"`; empty when the note is about the whole file. */
  places: z.array(z.string().min(1).max(KNOWLEDGE_READING_PLACE_MAX_CHARS)).max(KNOWLEDGE_READING_PLACES_MAX),
})
export type KnowledgeReadingNote = z.infer<typeof KnowledgeReadingNote>

/**
 * LNG-2: the languages a file's text is told apart in (ISO 639-1), in the order a choice lists them. The first seven are
 * searched with their own word rules ("Rechnung" finds "Rechnungen"), the last four, written without spaces, by pairs of
 * characters. A file in another language is searched by its words as they are.
 */
export const KNOWLEDGE_LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'ja', 'zh', 'ko', 'th'] as const
export type KnowledgeLanguage = (typeof KNOWLEDGE_LANGUAGES)[number]
export const KnowledgeLanguageSchema = z.enum(KNOWLEDGE_LANGUAGES)

/** Files of one upload request. */
export const KNOWLEDGE_FILES_PER_REQUEST = 20
/**
 * EAS-4: files that a person chooses or drops at once. The page sends them in small requests; more can be added while they are on
 * their way. The page, the server (`checkFiles`) and the guide (docs/specs/knowledge.md, held by a test) all have the number from here.
 */
export const KNOWLEDGE_FILES_AT_ONCE = 100
/** A note is at most 200 KB of Markdown (UTF-8). */
export const KNOWLEDGE_NOTE_MAX_BYTES = 200 * 1024
/** KB-1: an image is at most 20 MB (413 `payload_too_large` above), whatever KNOWLEDGE_FILE_MAX_BYTES allows other files. */
export const KNOWLEDGE_IMAGE_MAX_BYTES = 20 * 1024 * 1024
/** KB-1: the description an uploader types for a file (an image's searchable text), at most 2,000 characters. */
export const KNOWLEDGE_DESCRIPTION_MAX_CHARS = 2000
export const KNOWLEDGE_SEARCH_QUERY_MAX_CHARS = 500
export const KNOWLEDGE_SEARCH_MAX_HITS = 20
export const KNOWLEDGE_SEARCH_DEFAULT_HITS = 8

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const noControls = (v: string) => !CONTROL_CHARACTERS.test(v)

/** Why a file name is refused (400 `validation_failed`), or null: 1 to 255 characters, no `/`, `\` or control characters. */
export function knowledgeNameProblem(name: string): string | null {
  if (name.length < 1 || name.length > KNOWLEDGE_NAME_MAX_CHARS) return `must be 1 to ${KNOWLEDGE_NAME_MAX_CHARS} characters`
  if (name.trim() !== name || name.trim().length === 0) return 'must not start or end with spaces'
  if (/[/\\]/.test(name)) return 'must not contain / or \\'
  // C0 and C1 control characters, and the line and paragraph separators
  if (CONTROL_CHARACTERS.test(name)) return 'must not contain control characters'
  // SEC-013: `invoice_\u202Egnp.exe` would show as "invoice_exe.png", in the list and in Delete's question alike
  if (BIDI_CONTROLS.test(name)) return BIDI_CONTROLS_MESSAGE
  if (name === '.' || name === '..') return 'must not be . or ..'
  return null
}

/**
 * A name is kept composed (NFC). A Mac writes the names of its files in another form ("Ü" as "U" and two dots): a search
 * for "Übersicht" found no such file, and the same file from another computer became a second one beside it.
 */
export const KnowledgeName = z
  .string()
  .max(KNOWLEDGE_NAME_MAX_CHARS)
  .normalize('NFC')
  .superRefine((name, ctx) => {
    const problem = knowledgeNameProblem(name)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, { message: 'must be 64 lower-case hex characters' })

/** KB-2: a folder sits at most this many levels deep (a top-level folder is level 1). */
export const KNOWLEDGE_FOLDER_MAX_DEPTH = 5
/** KB-2: folders of one project, or of the organisation's own knowledge (`limit_reached`, `details.limit`: `knowledge_folders`). */
export const KNOWLEDGE_FOLDERS_PER_PLACE = 500
export const KNOWLEDGE_FOLDER_NAME_MAX_CHARS = 100

/** KB-2: a folder's name: a file name's rules (no `/`, `\\` or control characters, no spaces around), at most 100 characters. */
export function knowledgeFolderNameProblem(name: string): string | null {
  if (name.length > KNOWLEDGE_FOLDER_NAME_MAX_CHARS) return `must be 1 to ${KNOWLEDGE_FOLDER_NAME_MAX_CHARS} characters`
  const problem = knowledgeNameProblem(name)
  return problem === `must be 1 to ${KNOWLEDGE_NAME_MAX_CHARS} characters` ? `must be 1 to ${KNOWLEDGE_FOLDER_NAME_MAX_CHARS} characters` : problem
}

export const KnowledgeFolderName = z
  .string()
  .max(KNOWLEDGE_FOLDER_NAME_MAX_CHARS)
  .normalize('NFC')
  .superRefine((name, ctx) => {
    const problem = knowledgeFolderNameProblem(name)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })

/** KB-2: a folder of a project's knowledge, or of the organisation's own (`projectId` null). */
export const KnowledgeFolder = z.strictObject({
  id: Id,
  projectId: Id.nullable(),
  /** The folder it sits in; null at the top. */
  parentId: Id.nullable(),
  /** KNW-2: the note that is the page of this folder: what is in the folder is below that page, and the folder has its name. */
  pageId: Id.optional(),
  name: z.string().max(KNOWLEDGE_FOLDER_NAME_MAX_CHARS),
  /** The files and notes in it, and the folders right under it. */
  fileCount: z.number().int().min(0),
  folderCount: z.number().int().min(0),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type KnowledgeFolder = z.infer<typeof KnowledgeFolder>

/** Every folder of the place, parents before their children, each level by name. */
export const KnowledgeFolderList = z.strictObject({ folders: z.array(KnowledgeFolder).max(KNOWLEDGE_FOLDERS_PER_PLACE) })
export type KnowledgeFolderList = z.infer<typeof KnowledgeFolderList>

export const KnowledgeFolderBody = z.strictObject({
  name: KnowledgeFolderName,
  /** The folder it goes in, of the same place; null or absent: at the top. */
  parentId: Id.nullable().optional(),
})
export type KnowledgeFolderBody = z.infer<typeof KnowledgeFolderBody>

export const KnowledgeFolderUpdateBody = z
  .strictObject({
    name: KnowledgeFolderName.optional(),
    /** Another folder of the same place (not itself or one inside it), or null for the top. */
    parentId: Id.nullable().optional(),
    /** What the person saw: when somebody else wrote something else since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`. */
    was: z.strictObject({ name: z.string().max(1000) }).optional(),
  })
  .refine((b) => b.name !== undefined || b.parentId !== undefined, { message: 'name or parentId is required' })
export type KnowledgeFolderUpdateBody = z.infer<typeof KnowledgeFolderUpdateBody>

export const KnowledgeFolderResult = z.strictObject({ folder: KnowledgeFolder })

/** SRC-1: files of one source's full run (`seen`); a project holds KNOWLEDGE_PROJECT_MAX_FILES at most. */
export const KNOWLEDGE_SEEN_MAX_IDS = 10_000
/** SRC-1: sources of one project, or of the organisation's own knowledge (`limit_reached`, `details.limit`: `knowledge_sources`). */
export const KNOWLEDGE_SOURCES_PER_PLACE = 50
export const KNOWLEDGE_SOURCE_NAME_MAX_CHARS = 100
export const KNOWLEDGE_EXTERNAL_ID_MAX_CHARS = 500
export const KNOWLEDGE_SOURCE_URL_MAX_CHARS = 2048
export const KNOWLEDGE_SOURCE_VERSION_MAX_CHARS = 200
/** SRC-1: parts of a `folderPath`; the parts past KNOWLEDGE_FOLDER_MAX_DEPTH become one folder's name. */
export const KNOWLEDGE_FOLDER_PATH_MAX_PARTS = 20

/** SRC-1: why the address of an original is refused, or null: `https` only (it becomes a link), and no sign-in in it. */
export function knowledgeSourceUrlProblem(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'must be an https address'
  }
  if (url.protocol !== 'https:') return 'must be an https address'
  return url.username || url.password ? 'must not hold a user name or a password' : null
}

/** The id of an original at its source, as the source writes it (compared exactly). */
export const KnowledgeExternalId = z
  .string()
  .min(1)
  .max(KNOWLEDGE_EXTERNAL_ID_MAX_CHARS)
  .refine(noControls, { message: 'must not contain control characters' })
  // half of a surrogate pair has no UTF-8 form: two such ids would be stored as one
  .refine((v) => !/\p{Surrogate}/u.test(v), { message: 'must be valid Unicode' })

export const KnowledgeSourceName = z
  .string()
  .trim()
  .min(1)
  .max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS)
  .refine(noControls, { message: 'must not contain control characters' })
  .refine((v) => !BIDI_CONTROLS.test(v), { message: BIDI_CONTROLS_MESSAGE })

/** A source's kind (`api`: pushed by a script) and state. Open lists: a client shows one it does not know by the source's name. */
export const SourceWord = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).max(40)

/** SRC-8: where a connection reads, beside its name: a tenant, the host of an address, or the domain of an account. Null for a kind that has none. */
const ConnectionAt = z.string().max(1000).nullable()

/** SRC-1: where a file comes from. */
export const KnowledgeFileSource = z.strictObject({
  id: Id,
  name: z.string().max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS),
  kind: SourceWord,
  /** The original's id there. */
  externalId: z.string().max(KNOWLEDGE_EXTERNAL_ID_MAX_CHARS),
  /** The original's address (`https`), or null when the source gave none. */
  url: z.string().max(KNOWLEDGE_SOURCE_URL_MAX_CHARS).nullable(),
  /** `withdrawn`: the last full run did not name it; the copy here stays, or goes at `deletesAt`. */
  state: z.enum(['current', 'withdrawn']),
  /** SRC-19: when the source's rule deletes this withdrawn copy; null while no rule does. */
  deletesAt: Timestamp.nullable(),
  /** SRC-2: the connection it came through; null for a script's file, and once the connection is removed. */
  connectionName: z.string().max(100).nullable(),
  connectionAt: ConnectionAt,
  /** SRC-2: its connection was removed: the copy stays as it is. */
  disconnected: z.boolean(),
  /** The original's version the current version holds, and when that was changed there. */
  version: z.string().max(KNOWLEDGE_SOURCE_VERSION_MAX_CHARS).nullable(),
  modifiedAt: Timestamp.nullable(),
  /** SRC-3: the name of who changed it there; null when the source does not say. */
  modifiedBy: z.string().max(200).nullable(),
  /** SRC-9: since when its source lets us in no more, for a file that is read by whom the source names. They read it for some days more. */
  notCheckedSince: Timestamp.optional(),
})
export type KnowledgeFileSource = z.infer<typeof KnowledgeFileSource>

/** A knowledge file by its name, where another one names it. */
export const KnowledgeFileRef = z.strictObject({ id: Id, name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS) })
export type KnowledgeFileRef = z.infer<typeof KnowledgeFileRef>

export const KnowledgeFile = z.strictObject({
  id: Id,
  /** null: one of the organisation's own files. */
  projectId: Id.nullable(),
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  kind: z.enum(['file', 'note']),
  status: z.enum(KNOWLEDGE_FILE_STATUSES),
  currentVersion: z.number().int().min(1),
  /**
   * How many versions the file still has: the current one, version 1 and the newest between them, as many as the deployment
   * keeps (`KNOWLEDGE_VERSIONS_KEPT`). Less than `currentVersion` once older ones went. Not in an answer of an older server.
   */
  keptVersions: z.number().int().min(1).optional(),
  /** The current version's type and size. */
  contentType: KnowledgeFileContentTypeSchema,
  sizeBytes: z.number().int().min(0),
  /** KB-1: what the uploader typed about the file (an image's searchable text with its name), or null. */
  description: z.string().max(KNOWLEDGE_DESCRIPTION_MAX_CHARS).nullable(),
  /** A `refused` file: the secret check's rule and the line it matched (never the value). */
  refused: z.strictObject({ rule: z.string().max(100), line: z.number().int().min(0), page: z.number().int().min(1).optional() }).nullable(),
  failedReason: z.enum(KNOWLEDGE_FAILED_REASONS).nullable(),
  /**
   * DRD-12: how far a long file has been read while it is `processing`: the pages of a PDF, the parts of another file. Null
   * for a file that is read in a few seconds, and for every other status.
   */
  reading: z.strictObject({ part: z.number().int().min(1), total: z.number().int().min(1) }).nullable(),
  /**
   * DRD-1: what was found while the current version was read (no text, little text), empty for a file without notes and
   * for one that is not `ready`. Show a code that is not known as a general sentence: a newer API may have more.
   */
  readingReport: z.array(KnowledgeReadingNote).max(KNOWLEDGE_READING_NOTES_MAX),
  /** DRD-8: how many pictures the current version holds whose content its text does not (`specs.knowledge.pictures.list`). */
  pictures: z.number().int().min(0),
  /** LNG-2: the languages found in the text, the most of it first; empty when none was told, and until it is `ready`. */
  languages: z.array(KnowledgeLanguageSchema).max(KNOWLEDGE_LANGUAGES.length),
  /** LNG-2: the language a person chose, which the search reads the whole file in; null: the languages found. */
  language: KnowledgeLanguageSchema.nullable(),
  /** null once that person's account is deleted ("Deleted user"). */
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** Who added the current version, and when; `by` as in `createdBy`. `updatedAt` also changes with the folder and when the file is read again. */
  added: z.strictObject({ by: Id.nullable(), at: Timestamp }).optional(),
  /**
   * KB-3: a note's document in the Specs editor (`specs.knowledge.document`), where its text lives and is edited; null
   * for a file, and for a note written before KB-3 that nobody has opened since.
   */
  documentId: Id.nullable(),
  /** KB-2: the folder it is in (of its project, or of the organisation's own files), or null. */
  folderId: Id.nullable(),
  /** SRC-1: where it comes from, or null for a file a person added. */
  source: KnowledgeFileSource.nullable(),
  /** SRC-11: only the text of the current version is kept. The file is at its source, or in the email or PDF there it was attached to, at `url`. */
  atSource: z.strictObject({ url: z.string().max(KNOWLEDGE_SOURCE_URL_MAX_CHARS).nullable() }).optional(),
  /** DSI-6: the personal data found in the current version, or null: none was found, or nobody looked yet. */
  personalData: KnowledgePersonalDataSummary.nullable(),
  /** DRD-11: the saved email or the PDF it was attached to, while that is in Knowledge. */
  attachedTo: KnowledgeFileRef.nullable(),
  /** DRD-11: how many files that were attached to it are here, when it is a saved email or a PDF (`specs.knowledge.get` names them). */
  attachedFiles: z.number().int().min(0),
  /** REG-2: the file a person said counts instead of this one, while that can be found; null: it counts itself. */
  replacedBy: KnowledgeFileRef.nullable(),
  /** REG-3: whether it is a draft, valid or replaced. */
  documentState: KnowledgeDocumentState,
  /** TRC-3: since when and why it no longer counts as what holds now; null: it counts. */
  withdrawn: KnowledgeFileWithdrawn.nullable(),
  /** TRC-4: from which and until which day it holds. Absent while nobody says so, and its text names no days either. */
  validity: KnowledgeFileValidity.optional(),
  /** TRC-5: who keeps it. Absent while the capability is switched off. */
  owner: KnowledgeFileOwner.optional(),
  /** SRC-16: how much it counts when another file says something else. Absent while the capability is switched off. */
  trust: KnowledgeFileTrust.optional(),
  /** DRD-14: the recording it is, or was written down from. Absent for every other file. */
  recording: KnowledgeFileRecording.optional(),
  /** KNW-6: the meeting that it came of by itself, and whose word it was that everybody in it knows. Absent for every other file. */
  meeting: KnowledgeFileMeeting.optional(),
  /** SRC-15: its confidentiality labels. Absent for a file without one. */
  labels: KnowledgeFileLabels.optional(),
  /** KNW-3: only the caller sees it: it is in their private area, whose id is `projectId`, of this project. Absent for every other file. */
  private: z.strictObject({ projectId: Id }).optional(),
})
export type KnowledgeFile = z.infer<typeof KnowledgeFile>

/** SRC-19: the longest a source's rule may keep the copy of a file that is gone there. */
export const KNOWLEDGE_DELETE_AFTER_DAYS_MAX = 90
/** SRC-5: how often a connected source is synced, in minutes. */
export const KNOWLEDGE_SYNC_MINUTES = { min: 15, default: 60, max: 1440 } as const
/** SRC-5: Sync now starts a run of a source at most this often (429 `rate_limited`). */
export const KNOWLEDGE_SYNC_ASK_MINUTES = 5

const SyncCount = z.number().int().min(0)
/** SRC-5: one pass over a connected source. `kind`, `state` and `errorCode` are open lists. */
export const KnowledgeSyncRun = z.strictObject({
  id: Id,
  /** `full`: everything that is there; `changes`: what changed since the run before. */
  kind: SourceWord,
  /** `listing` and `copying` while it runs, then `done`, `failed` or `stopped`. SRC-3: `counting` before a person confirms what is copied, and `counted` while it waits for that. */
  state: SourceWord,
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable(),
  /** Why it failed or stopped, such as `unauthorized`. */
  errorCode: z.string().max(60).nullable(),
  /** Originals listed, and what became of them; `updated`: only the name, folder or address changed, or it is back. */
  counts: z.strictObject({ listed: SyncCount, added: SyncCount, changed: SyncCount, updated: SyncCount, unchanged: SyncCount, withdrawn: SyncCount, leftOut: SyncCount, failed: SyncCount }).nullable(),
  /** SRC-6: this and `counts` are null for who may not know of every file of the source. */
  bytes: SyncCount.nullable(),
})
export type KnowledgeSyncRun = z.infer<typeof KnowledgeSyncRun>

/** SRC-5: files that are gone at the source and stay as they are until an Admin answers. */
export const KnowledgeWithdrawal = z.strictObject({
  /** Changes with the files it is about; the answer names it. */
  id: Id,
  files: SyncCount,
  /** The source's files that are not withdrawn, these among them. */
  of: SyncCount,
  askedAt: Timestamp,
})
export type KnowledgeWithdrawal = z.infer<typeof KnowledgeWithdrawal>

/** SRC-5: `withdraw`: mark the files as withdrawn (the copies stay). `keep`: they stay current, and are not asked about again. */
export const KnowledgeWithdrawalBody = z.strictObject({ id: Id, answer: z.enum(['withdraw', 'keep']) })
export type KnowledgeWithdrawalBody = z.infer<typeof KnowledgeWithdrawalBody>

/** SRC-5: an original of a connected source that has no copy here, or an old one, and why. `state` and `reason` are open lists. */
export const KnowledgeNotCopied = z.strictObject({
  externalId: z.string().max(KNOWLEDGE_EXTERNAL_ID_MAX_CHARS),
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  folderPath: z.array(z.string().max(KNOWLEDGE_FOLDER_NAME_MAX_CHARS)).max(KNOWLEDGE_FOLDER_PATH_MAX_PARTS),
  url: z.string().max(KNOWLEDGE_SOURCE_URL_MAX_CHARS).nullable(),
  /** `failed`: tried again by later runs or on request; `left_out`: it cannot be copied as it is. */
  state: SourceWord,
  reason: z.string().max(60),
})
export type KnowledgeNotCopied = z.infer<typeof KnowledgeNotCopied>

/**
 * SRC-6: who may read the files of a source that a connection keeps, besides having a role where they are.
 * `source`: the people who may open the file there; `people`: the ones an Admin chose; `everyone`: who may read the place.
 */
/** SRC-11: whether the files of a connected source are copied, or stay there and only their text and address are kept. */
export const KNOWLEDGE_ORIGINALS = ['copied', 'at_source'] as const
export type KnowledgeOriginals = (typeof KNOWLEDGE_ORIGINALS)[number]

export const KNOWLEDGE_READERS_RULES = ['source', 'people', 'everyone'] as const
export type KnowledgeReadersRule = (typeof KNOWLEDGE_READERS_RULES)[number]
/** People one can choose for a source. */
export const KNOWLEDGE_READERS_MAX_PEOPLE = 500

/** The rule an Admin sets. `everyone` opens files that are not open at the source, so it says that a person confirmed it. */
export const KnowledgeReadersBody = z.discriminatedUnion('rule', [
  z.strictObject({ rule: z.literal('source') }),
  z.strictObject({ rule: z.literal('people'), people: z.array(Id).min(1).max(KNOWLEDGE_READERS_MAX_PEOPLE) }),
  z.strictObject({ rule: z.literal('everyone'), confirmed: z.literal(true) }),
])
export type KnowledgeReadersBody = z.infer<typeof KnowledgeReadersBody>

/**
 * SRC-6: how the person who asks stands to a source. `known`: they are one of its readers, or everyone is, and see the files
 * they may open; `not_chosen`: an Admin chose others; `no_match`: nobody with their address can open files at the source;
 * `address_not_verified`: theirs is not verified, so it is compared with none; `not_read_yet`: the permissions there are not
 * read yet.
 */
export const KNOWLEDGE_READER_STANDS = ['known', 'not_chosen', 'no_match', 'address_not_verified', 'not_read_yet'] as const
export type KnowledgeReaderStand = (typeof KNOWLEDGE_READER_STANDS)[number]

export const KnowledgeSourceReaders = z.strictObject({
  rule: z.enum(KNOWLEDGE_READERS_RULES),
  /** How many people an Admin chose; null for another rule. */
  people: z.number().int().min(0).nullable(),
  you: z.enum(KNOWLEDGE_READER_STANDS),
  /** For who may manage connections: every file of the source, and those that nobody may read; null for anyone else. */
  all: z.strictObject({ files: SyncCount, closed: SyncCount }).nullable(),
  /** SRC-9: since when the source lets us in no more, for one whose files are read by whom it names. */
  notCheckedSince: Timestamp.optional(),
})
export type KnowledgeSourceReaders = z.infer<typeof KnowledgeSourceReaders>

/** SRC-6: who may read one file, for its page; null for a file that everyone of its place reads because a person or a script added it. */
export const KnowledgeFileReaders = z.strictObject({
  rule: z.enum(KNOWLEDGE_READERS_RULES),
  /** People of the organisation who may; null for `everyone`. Who of them has no role where the file is, does not see it here. */
  people: z.number().int().min(0).nullable(),
  /** SRC-8: and of these only the ones with a role on a project that its source is shared with. */
  shared: z.boolean(),
})
export type KnowledgeFileReaders = z.infer<typeof KnowledgeFileReaders>

/** SRC-5: the sync of a source a connection keeps. */
export const KnowledgeSync = z.strictObject({
  everyMinutes: z.number().int().min(KNOWLEDGE_SYNC_MINUTES.min).max(KNOWLEDGE_SYNC_MINUTES.max),
  /** Null while it is not scheduled. */
  nextAt: Timestamp.nullable(),
  /** When a run last ended well. */
  syncedAt: Timestamp.nullable(),
  /** Until when the source asked for no further request; null, or in the past, when it does not. */
  waitUntil: Timestamp.nullable(),
  /** SRC-10: since when the relay that reads the source does not answer; not there while it does, and for a source that no relay reads. */
  relayAwaySince: Timestamp.optional(),
  /** Runs in a row that failed; 0 after one that ended well. */
  failedRuns: SyncCount,
  /** Originals that failed or were left out (`specs.knowledge.sources.notCopied` lists them); SRC-6: null for who may not know of them. */
  notCopied: SyncCount.nullable(),
  /** A run would have marked too many files as withdrawn at once, so it asks an Admin first; null when nothing is asked, and for who may not know of every file. */
  withdrawal: KnowledgeWithdrawal.nullable(),
  /** The run that is open, or the last one; null before the first. */
  run: KnowledgeSyncRun.nullable(),
})
export type KnowledgeSync = z.infer<typeof KnowledgeSync>

/** SRC-1: a place files come from, in a project or (`projectId` null) among the organisation's own files. */
export const KnowledgeSource = z.strictObject({
  id: Id,
  projectId: Id.nullable(),
  kind: SourceWord,
  name: z.string().max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS),
  state: SourceWord,
  /**
   * Its files that the person who asks may read, and how many files the last full run did not name: of all its files for who
   * decides about the copies (a project's or the organisation's Owners and Admins), of those they may read for everyone else.
   */
  fileCount: z.number().int().min(0),
  withdrawnCount: z.number().int().min(0),
  lastFullRunAt: Timestamp.nullable(),
  /** SRC-2: the connection it reads through; null for a script's source, and once the connection is removed (`state` `disconnected`). */
  connectionName: z.string().max(100).nullable(),
  connectionAt: ConnectionAt,
  /** SRC-8: it is for people with a role on one of the projects it is shared with, not for everyone in the organisation. */
  shared: z.boolean(),
  /** SRC-8: how many projects it is shared with, for who may manage connections; null when it is not shared, and for anyone else. */
  sharedWith: z.number().int().min(0).nullable(),
  /** Null for a source a script pushes to. */
  sync: KnowledgeSync.nullable(),
  /** SRC-19: a file that is gone at the source is deleted here that many days later; null: the copy stays, marked as withdrawn. */
  deleteAfterDays: z.number().int().min(0).max(KNOWLEDGE_DELETE_AFTER_DAYS_MAX).nullable(),
  /** SRC-14: something of it can be left out (`KnowledgeSourceFilters`): it is a library or a folder in SharePoint. */
  filterable: z.boolean(),
  /** SRC-6: who may read its files; null for a script's source, whose files everyone of the place reads. */
  readers: KnowledgeSourceReaders.nullable(),
  /** SRC-16: the level its files have, unless a person gave one of them another. Absent while the capability is switched off. */
  trust: KnowledgeTrustLevel.optional(),
  /** SRC-11: `copied`: its files are stored here; `at_source`: only their text and their address are. */
  originals: z.enum(KNOWLEDGE_ORIGINALS),
  /**
   * SRC-11, of a source whose originals are not copied: the bytes of its files there, those of their text here, and those of
   * copies that are still here from before and are being deleted. Null for any other, and for who may not know of every file.
   */
  size: z.strictObject({ originals: z.number().int().min(0), text: z.number().int().min(0), stored: z.number().int().min(0) }).nullable(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type KnowledgeSource = z.infer<typeof KnowledgeSource>

/** SRC-8: a source of the organisation's own files that is shared with the project, as the project's people see it. */
export const KnowledgeSharedSource = z.strictObject({
  id: Id,
  name: z.string().max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS),
  kind: SourceWord,
  state: SourceWord,
  connectionName: z.string().max(100).nullable(),
  connectionAt: ConnectionAt,
  /** Its files that the person who asks may read; `sourceId` of `specs.knowledge.project.list` lists them. */
  fileCount: z.number().int().min(0),
  syncedAt: Timestamp.nullable(),
})
export type KnowledgeSharedSource = z.infer<typeof KnowledgeSharedSource>

export const KNOWLEDGE_SOURCE_ASK_MAX_CHARS = 500
/** SRC-8: what the Admin of a project asks the organisation's Owners and Admins for, in their own words. */
export const KnowledgeSourceAsk = z.strictObject({
  note: z.string().max(KNOWLEDGE_SOURCE_ASK_MAX_CHARS),
  /** Their name; null once their account is gone. */
  askedBy: z.string().nullable(),
  askedAt: Timestamp,
})
export type KnowledgeSourceAsk = z.infer<typeof KnowledgeSourceAsk>

export const KnowledgeSourceList = z.strictObject({
  sources: z.array(KnowledgeSource).max(KNOWLEDGE_SOURCES_PER_PLACE),
  /** SRC-8, of a project: the organisation's sources that are shared with it. Empty for the organisation's own files. */
  shared: z.array(KnowledgeSharedSource).max(KNOWLEDGE_SOURCES_PER_PLACE),
  /** SRC-8, of a project: what it asks for now; null when it asks for nothing. */
  ask: KnowledgeSourceAsk.nullable(),
})
export type KnowledgeSourceList = z.infer<typeof KnowledgeSourceList>
/** A source made through the API is of kind `api`; a name is one source's in its place, in any case (409 `name_taken`). */
export const KnowledgeSourceBody = z.strictObject({ name: KnowledgeSourceName })
export type KnowledgeSourceBody = z.infer<typeof KnowledgeSourceBody>
/**
 * A script's source is renamed; a connected one is not, but how often it is synced is set, and (SRC-19, for the Owners and
 * Admins of its place with a session) after how many days a file goes that is gone there (409 `conflict` for the other way
 * round). SRC-16: the level of any source, for the organisation's Owners and Admins with a session.
 */
export const KnowledgeSourceUpdateBody = z
  .strictObject({
    name: KnowledgeSourceName.optional(),
    syncEveryMinutes: z.number().int().min(KNOWLEDGE_SYNC_MINUTES.min).max(KNOWLEDGE_SYNC_MINUTES.max).optional(),
    deleteAfterDays: z.number().int().min(0).max(KNOWLEDGE_DELETE_AFTER_DAYS_MAX).nullable().optional(),
    trust: KnowledgeTrustLevel.optional(),
  })
  .refine((b) => b.name !== undefined || b.syncEveryMinutes !== undefined || b.deleteAfterDays !== undefined || b.trust !== undefined, { message: 'must change something' })
export type KnowledgeSourceUpdateBody = z.infer<typeof KnowledgeSourceUpdateBody>
export const KnowledgeSourceResult = z.strictObject({ source: KnowledgeSource })
/** Without `copies`: `keep`. `delete` is only for a source a connection keeps. */
export const KnowledgeSourceDeleteQuery = z.strictObject({ copies: z.enum(['keep', 'delete']).optional() })
export type KnowledgeSourceDeleteQuery = z.infer<typeof KnowledgeSourceDeleteQuery>

export const KnowledgeSeenBody = z.strictObject({
  /** The id of every original a full run found, sent or not. */
  externalIds: z.array(KnowledgeExternalId).max(KNOWLEDGE_SEEN_MAX_IDS),
})
export type KnowledgeSeenBody = z.infer<typeof KnowledgeSeenBody>
export const KnowledgeSeenResult = z.strictObject({
  source: KnowledgeSource,
  /** Files this run marked as withdrawn, and files it found again. */
  withdrawn: z.number().int().min(0),
  returned: z.number().int().min(0),
  /** Ids of the run without a file here: originals that were not pushed. */
  unknown: z.number().int().min(0),
})
export type KnowledgeSeenResult = z.infer<typeof KnowledgeSeenResult>

export const KnowledgeVersion = z.strictObject({
  version: z.number().int().min(1),
  contentType: KnowledgeFileContentTypeSchema,
  sizeBytes: z.number().int().min(0),
  sha256: Sha256,
  uploadedBy: Id.nullable(),
  uploadedAt: Timestamp,
  /** Whether its bytes are stored and checked, so the download route can hand out a link. */
  downloadable: z.boolean(),
  /** SRC-11: only its text is kept: people open the original at its source. */
  atSource: z.literal(true).optional(),
  /** TRC-2: its text is kept, so it can be compared with another version. */
  comparable: z.boolean(),
  /** DSI-6: the personal data found in this version, or null. */
  personalData: KnowledgePersonalDataSummary.nullable(),
})
export type KnowledgeVersion = z.infer<typeof KnowledgeVersion>

export const KnowledgeFileDetail = z.strictObject({
  file: KnowledgeFile,
  /** DRD-11: the files that were attached to it, when it is a saved email or a PDF. */
  attachments: z.array(KnowledgeFileRef).max(200),
  /** SRC-6 */
  readers: KnowledgeFileReaders.nullable(),
  /** Newest first. */
  versions: z.array(KnowledgeVersion).max(1000),
  /** KNW-3: the caller added it and nobody else has opened it yet, so they may still keep it private (`specs.knowledge.private.keep`). */
  mayKeepPrivate: z.literal(true).optional(),
})
export type KnowledgeFileDetail = z.infer<typeof KnowledgeFileDetail>

/** SRC-1: the source of a pushed file. An absent `url`, `version` or `modifiedAt` keeps what the file has; null clears it. */
export const KnowledgeUploadSource = z.strictObject({
  sourceId: Id,
  externalId: KnowledgeExternalId,
  url: z
    .string()
    .max(KNOWLEDGE_SOURCE_URL_MAX_CHARS)
    .superRefine((value, ctx) => {
      const problem = knowledgeSourceUrlProblem(value)
      if (problem) ctx.addIssue({ code: 'custom', message: problem })
    })
    .nullable()
    .optional(),
  version: z.string().min(1).max(KNOWLEDGE_SOURCE_VERSION_MAX_CHARS).refine(noControls, { message: 'must not contain control characters' }).nullable().optional(),
  modifiedAt: Timestamp.nullable().optional(),
})
export type KnowledgeUploadSource = z.infer<typeof KnowledgeUploadSource>

export const KnowledgeUploadFile = z.strictObject({
  name: KnowledgeName,
  /** One of `KNOWLEDGE_CONTENT_TYPES` (415 `unsupported_media_type` otherwise), or DRD-14's recordings while they are on. */
  contentType: z.string().min(1).max(255),
  /** At least 1 byte; above KNOWLEDGE_FILE_MAX_BYTES (an image: KNOWLEDGE_IMAGE_MAX_BYTES, a recording: KNOWLEDGE_RECORDING_MAX_BYTES) answers 413 `payload_too_large`. */
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: Sha256,
  /**
   * KB-1: an image only (400 for another type): what it shows, in the uploader's words, its searchable text with its
   * name (an image has no text of its own). A new version without one keeps the file's description.
   */
  description: z.string().trim().min(1).max(KNOWLEDGE_DESCRIPTION_MAX_CHARS).optional(),
  /** SRC-1: where the file comes from. Its `externalId` finds the file, whatever its name is now. */
  source: KnowledgeUploadSource.optional(),
  /**
   * The folders it is in, from the top. Missing ones are made; the parts past the fifth level become one folder's name. Empty: in
   * no folder. Absent: a new file goes in `folderId`, one that is here stays. EAS-4: without a `source` the path begins in
   * `folderId`, and the file is the next version of the one that was added from the same folder under this name, and of no other;
   * where another folder has a file of this name, it is kept as `<name> (2)`.
   */
  folderPath: z.array(KnowledgeFolderName).max(KNOWLEDGE_FOLDER_PATH_MAX_PARTS).optional(),
  /** DRD-14: a recording only, and never without it (422 `recording_not_agreed`): everyone in it agreed to be recorded and that it is written down. */
  recordingAgreed: z.literal(true).optional(),
})

export const KnowledgeUploadBody = z
  .strictObject({
    /** SRC-1: every file of a request has a `source`, or none has. */
    files: z.array(KnowledgeUploadFile).min(1).max(KNOWLEDGE_FILES_PER_REQUEST),
    /** KB-2: the folder new files go in (a new version keeps its file's folder); absent or null: none. */
    folderId: Id.nullable().optional(),
    /**
     * EAS-4, for files without a `source`: one that already holds these bytes stays as it is (`unchanged`), and an upload of the caller
     * that never arrived gets a new address instead of another version. So the same request can be made again at any time.
     */
    onlyChanged: z.literal(true).optional(),
  })
  .superRefine((body, ctx) => {
    const pushed = body.files[0]?.source !== undefined
    const seen = new Set<string>()
    body.files.forEach((f, i) => {
      const issue = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: ['files', i, field], message })
      if ((f.source !== undefined) !== pushed) issue('source', 'every file of a request has a source, or none has')
      if (f.source && f.folderPath !== undefined && body.folderId != null) issue('folderPath', 'folderId and folderPath cannot be used together')
      if (!f.source) return
      const id = JSON.stringify([f.source.sourceId.toLowerCase(), f.source.externalId])
      if (seen.has(id)) issue('source', 'ids must differ within one request')
      seen.add(id)
    })
  })
export type KnowledgeUploadBody = z.infer<typeof KnowledgeUploadBody>

/** EAS-4: files that somebody is about to add, as `KnowledgeUploadBody` has them, looked at before anything of them is sent. */
export const KnowledgeCheckBody = z.strictObject({
  files: z
    .array(
      z.strictObject({
        name: KnowledgeName,
        contentType: z.string().min(1).max(255),
        sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        /** Absent: only its size and its name are looked at, so that nobody reads a film to its end to be told that it is too large. */
        sha256: Sha256.optional(),
        folderPath: z.array(KnowledgeFolderName).max(KNOWLEDGE_FOLDER_PATH_MAX_PARTS).optional(),
      }),
    )
    .min(1)
    .max(KNOWLEDGE_FILES_AT_ONCE),
  /** The folder that they go in, and that a `folderPath` begins in. */
  folderId: Id.nullable().optional(),
})
export type KnowledgeCheckBody = z.infer<typeof KnowledgeCheckBody>

export const KnowledgeCheckResult = z.strictObject({
  /** One for each file, in the order of the request. */
  files: z
    .array(
      z.strictObject({
        /** A file of the same place with the same content, that the caller may read. */
        same: z.strictObject({ fileId: Id, name: z.string(), folderId: Id.nullable() }).nullable(),
        /** The file whose next version it would be. */
        replaces: z.strictObject({ fileId: Id, name: z.string() }).nullable(),
        /** It is too large: the most bytes that a file of its type may have here. */
        maxBytes: z.number().int().min(1).nullable(),
      }),
    )
    .max(KNOWLEDGE_FILES_AT_ONCE),
  /** How many of those that are neither here nor too large there is room for, in their order. */
  fits: z.number().int().min(0).max(KNOWLEDGE_FILES_AT_ONCE),
  /** So many files the place holds at most. */
  maxFiles: z.number().int().min(1),
})
export type KnowledgeCheckResult = z.infer<typeof KnowledgeCheckResult>

export const KnowledgeUpload = z.strictObject({
  fileId: Id,
  /** The object to complete once the bytes are sent: `objects.complete` for a person, `specs.knowledge.completeUpload` for a token. */
  objectId: Id,
  version: z.number().int().min(1),
  url: z.string().max(8192),
  method: z.literal('PUT'),
  headers: z.record(z.string().max(100), z.string().max(1024)),
  expiresAt: Timestamp,
})
export type KnowledgeUpload = z.infer<typeof KnowledgeUpload>

/** `unchanged` (SRC-1, and EAS-4's `onlyChanged`): the file already holds these bytes, so nothing is sent and `uploads` has no entry for it. */
export const KnowledgeUploadedFile = KnowledgeFile.extend({ unchanged: z.boolean() })
export type KnowledgeUploadedFile = z.infer<typeof KnowledgeUploadedFile>

export const KnowledgeUploadResult = z.strictObject({
  files: z.array(KnowledgeUploadedFile).max(KNOWLEDGE_FILES_PER_REQUEST),
  /** One for each file whose bytes are wanted, in the order of `files`. */
  uploads: z.array(KnowledgeUpload).max(KNOWLEDGE_FILES_PER_REQUEST),
})
export type KnowledgeUploadResult = z.infer<typeof KnowledgeUploadResult>

export const KnowledgeNoteBody = z.strictObject({
  name: KnowledgeName,
  /** Markdown, at most 200 KB as UTF-8. Shown without raw HTML. */
  markdown: z.string().min(1).max(KNOWLEDGE_NOTE_MAX_BYTES),
  /** KB-2: the folder the note goes in; absent or null: none. */
  folderId: Id.nullable().optional(),
  /**
   * DSI-6: why the personal data in the text is kept. Without it a text with a kind the policy asks about answers 422
   * `personal_data_found` (`details.found`), so that the person hides it or gives a reason.
   */
  keepPersonalData: PersonalDataReason.optional(),
})
export type KnowledgeNoteBody = z.infer<typeof KnowledgeNoteBody>

export const KnowledgeFileResult = z.strictObject({ file: KnowledgeFile })

export const KnowledgeListQuery = PageQuery.extend({
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
  /** Part of the name, any case. */
  query: z.string().min(1).max(KNOWLEDGE_NAME_MAX_CHARS).optional(),
  /** KB-2: only the files of this folder (not of the folders in it), or `none` for the files in no folder. */
  folderId: z.union([Id, z.literal('none')]).optional(),
  /** DSI-6: only the files whose personal data waits for a decision (`held` and `listed`). */
  personalData: z.literal('undecided').optional(),
  /** TRC-5: only the files that nobody is known to keep. */
  owner: z.literal('none').optional(),
  /** KNW-1: only the files that need somebody for this reason. */
  needs: KnowledgeFileNeed.optional(),
  /** KNW-2: only pages (`note`), or only files. */
  kind: z.enum(['note', 'file']).optional(),
  /** SRC-8: only the files of this source: one of the place's own, or in a project one that is shared with it. */
  sourceId: Id.optional(),
})
export type KnowledgeListQuery = z.input<typeof KnowledgeListQuery>

export const KnowledgeOrgListQuery = KnowledgeListQuery.extend({
  /** SRC-8: only the files that count in this project, none of a source that is shared with other projects alone; `every`: in all of them, none of a source that is shared with some. */
  inProject: z.union([Id, z.literal('every')]).optional(),
})

export const KnowledgeFilePage = Page(KnowledgeFile).extend({ nextCursor: z.string().min(1).max(NAME_CURSOR_CHARS).nullable() })
export type KnowledgeFilePage = z.infer<typeof KnowledgeFilePage>

/** EAS-4: so many of the files that somebody added are told of at once. */
export const KNOWLEDGE_ADDED_MAX = 500
/** EAS-4: how much was read of a file, in the measure that people have for it. */
export const KNOWLEDGE_EXTENT_UNITS = ['pages', 'slides', 'sheets', 'minutes', 'words'] as const
export const KnowledgeExtent = z.strictObject({ unit: z.enum(KNOWLEDGE_EXTENT_UNITS), count: z.number().int().min(1) })
export type KnowledgeExtent = z.infer<typeof KnowledgeExtent>
export const KnowledgeAddedQuery = z.strictObject({ since: Timestamp })
/** EAS-4: the files of the place that the caller added since then, the newest first. */
export const KnowledgeAdded = z.strictObject({
  files: z
    .array(
      z.strictObject({
        file: KnowledgeFile,
        /** Of a `ready` file; null: nothing is counted of it, or it was read before this was. */
        extent: KnowledgeExtent.nullable(),
        /** A `processing` file that is being read at this moment; false: it waits for its turn. */
        isBeingRead: z.boolean(),
      }),
    )
    .max(KNOWLEDGE_ADDED_MAX),
  hasMore: z.boolean(),
})
export type KnowledgeAdded = z.infer<typeof KnowledgeAdded>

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
    /**
     * KB-2: the folder it goes in, of the place it is in (or goes to, with `projectId`), or null for none. A move to
     * another project or to the organisation without one takes it out of its folder.
     */
    folderId: Id.nullable().optional(),
    /** LNG-2: the language the search reads the file in, or null for the languages found; new versions keep it. */
    language: KnowledgeLanguageSchema.nullable().optional(),
    /** What the person saw of what they change. When somebody else has written something else there since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    was: z
      .strictObject({
        name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS * 4).optional(),
        description: z.string().max(KNOWLEDGE_DESCRIPTION_MAX_CHARS * 4).nullable().optional(),
        language: KnowledgeLanguageSchema.nullable().optional(),
      })
      .optional(),
  })
  .refine((b) => b.name !== undefined || b.projectId !== undefined || b.description !== undefined || b.folderId !== undefined || b.language !== undefined, {
    message: 'name, projectId, description, folderId or language is required',
  })
export type KnowledgeUpdateBody = z.infer<typeof KnowledgeUpdateBody>

export const KnowledgeSearchQuery = z.strictObject({
  q: z.string().trim().min(1).max(KNOWLEDGE_SEARCH_QUERY_MAX_CHARS),
  limit: z.coerce.number().int().min(1).max(KNOWLEDGE_SEARCH_MAX_HITS).default(KNOWLEDGE_SEARCH_DEFAULT_HITS),
})
export type KnowledgeSearchQuery = z.input<typeof KnowledgeSearchQuery>

/**
 * SRC-1: where a file's original is, as a hit and the agents' tools answer it: its source's name, the original's
 * `https` address (absent when the source gave none, or one that holds a secret) and whether it still is there. All
 * absent for a file without a source.
 */
export const KnowledgeOriginFields = {
  sourceName: z.string().max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS).optional(),
  /** SRC-8: the connection the source reads through, with its tenant or address: "Policies (contoso.example)". Absent for a script's source. */
  sourceConnection: z.string().max(1200).optional(),
  sourceUrl: z.string().max(KNOWLEDGE_SOURCE_URL_MAX_CHARS).optional(),
  sourceState: z.enum(['current', 'withdrawn']).optional(),
  /** SRC-9: since when the source lets us in no more, so nobody can see whether the file or its readers changed there. Absent while it does. */
  notCheckedSince: Timestamp.optional(),
  /** SRC-13: when the last of it was said, for a file that counts as a conversation (an email, a thread). */
  saidAt: Timestamp.optional(),
} as const

/** LNG-1.3: what found a passage: the words of the question, what it means, or both. */
export const KNOWLEDGE_MATCHES = ['words', 'meaning', 'both'] as const
export type KnowledgeMatch = (typeof KNOWLEDGE_MATCHES)[number]

export const KnowledgeHit = z.strictObject({
  fileId: Id,
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  version: z.number().int().min(1),
  /** null: one of the organisation's own files. */
  projectId: Id.nullable(),
  /** KB-2: the names of the folders the file is in, from the top; empty when it is in none. */
  folderPath: z.array(z.string().max(KNOWLEDGE_FOLDER_NAME_MAX_CHARS)).max(KNOWLEDGE_FOLDER_MAX_DEPTH),
  headingPath: z.array(z.string().max(1000)).max(50),
  /** The passage, its secrets redacted. */
  snippet: z.string().max(20_000),
  /** TRC-6: its number, by which `specs.knowledge.text` shows it in the file; for people only, and until the file is read anew. */
  passage: z.string().regex(/^\d{1,18}$/).optional(),
  /** Higher is better, within one answer only. */
  score: z.number().min(0),
  /** LNG-1.3: absent while the search by meaning is off. A hit by meaning alone need not hold a word of the question. */
  match: z.enum(KNOWLEDGE_MATCHES).optional(),
  /** DRD-1: what was found while the file was read; absent when there is nothing to say. */
  readingReport: z.array(KnowledgeReadingNote).min(1).max(KNOWLEDGE_READING_NOTES_MAX).optional(),
  /** REG-2: the file that counts instead of this one. Such hits come after all the others. */
  replacedBy: KnowledgeFileRef.optional(),
  /** REG-3: absent while nothing says that it is a draft, valid or replaced. */
  documentState: KnowledgeStateMark.optional(),
  /** TRC-3: absent for a file that counts. Such hits come after those that count. */
  withdrawn: KnowledgeWithdrawnMark.optional(),
  /** TRC-4: the days its file holds from and until; absent for a file without any. */
  validity: KnowledgeValidityMark.optional(),
  /** SRC-16: how much its file counts when another one says something else. Absent while the capability is switched off. */
  trust: KnowledgeTrustLevel.optional(),
  /** KNW-3: only the caller sees it, in their private area of the project they asked in. */
  private: z.literal(true).optional(),
  ...KnowledgeOriginFields,
})
export type KnowledgeHit = z.infer<typeof KnowledgeHit>

/** SRC-6.3: sources that did not say in time who may open files of theirs that match, so these are not among the hits. Absent: none. */
export const KnowledgeNotChecked = z.array(z.string().max(KNOWLEDGE_SOURCE_NAME_MAX_CHARS)).min(1).max(KNOWLEDGE_SEARCH_MAX_HITS).optional()

export const KnowledgeSearchResult = z.strictObject({ hits: z.array(KnowledgeHit).max(KNOWLEDGE_SEARCH_MAX_HITS), notChecked: KnowledgeNotChecked })
export type KnowledgeSearchResult = z.infer<typeof KnowledgeSearchResult>

/** Sentences one answer of `specs.knowledge.quotes` holds. */
export const KNOWLEDGE_QUOTES_MAX = 50

export const KnowledgeQuotesQuery = z.strictObject({
  /** Only sentences that hold every one of these words; the first ones of the file without it. */
  q: z.string().trim().max(KNOWLEDGE_SEARCH_QUERY_MAX_CHARS).optional(),
})
export type KnowledgeQuotesQuery = z.input<typeof KnowledgeQuotesQuery>

/**
 * TRC-1: the sentences, list items and table rows of a file's text in its order, as a source of a requirement would
 * quote them, with the headings above each.
 */
export const KnowledgeQuotes = z.strictObject({
  /** The version the text is of; null: the file has no text (yet). */
  version: z.number().int().min(1).nullable(),
  items: z.array(z.strictObject({ text: z.string().max(1000), headingPath: z.array(z.string()) })).max(KNOWLEDGE_QUOTES_MAX),
  /** More sentences hold these words. */
  more: z.boolean(),
})
export type KnowledgeQuotes = z.infer<typeof KnowledgeQuotes>

/** REG-2: groups one answer holds, and files of each. */
export const KNOWLEDGE_COPY_GROUPS_MAX = 100
export const KNOWLEDGE_COPY_FILES_MAX = 50
/** REG-2: characters of each text that are compared. */
export const KNOWLEDGE_COMPARE_MAX_CHARS = 200_000

const Percent = z.number().int().min(0).max(100)

/** REG-2: a file among its near-copies. */
export const KnowledgeCopy = z.strictObject({
  id: Id,
  /** null: one of the organisation's own files. */
  projectId: Id.nullable(),
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  contentType: KnowledgeFileContentTypeSchema,
  sizeBytes: z.number().int().min(0),
  /** When the original was changed, where its source says that, or when its current version was added. */
  changedAt: Timestamp,
  /** How far its text agrees with that of the group's first file, in percent (within about 4); null for that file. */
  agreement: Percent.nullable(),
  replacedBy: KnowledgeFileRef.nullable(),
  /** It was found to be like a file of the group after a person had said that this one counts. */
  joined: z.boolean(),
  /** The caller may say that another file counts instead of this one. */
  canReplace: z.boolean(),
})
export type KnowledgeCopy = z.infer<typeof KnowledgeCopy>

export const KnowledgeCopyGroup = z.strictObject({
  /** The one that counts instead of others first, then those that count too, the newest first, then those that are replaced. */
  files: z.array(KnowledgeCopy).min(2).max(KNOWLEDGE_COPY_FILES_MAX),
  /** The files of the group. */
  total: z.number().int().min(2),
})
export type KnowledgeCopyGroup = z.infer<typeof KnowledgeCopyGroup>

/** REG-2: the groups of files whose texts say nearly the same, those with more than one file that counts first. */
export const KnowledgeCopies = z.strictObject({
  groups: z.array(KnowledgeCopyGroup).max(KNOWLEDGE_COPY_GROUPS_MAX),
  total: z.number().int().min(0),
  /** Groups of `total` in which more than one file counts. */
  open: z.number().int().min(0),
  /** Files that were not compared yet: there may be more groups in a moment. */
  waiting: z.number().int().min(0),
})
export type KnowledgeCopies = z.infer<typeof KnowledgeCopies>

const ComparedFile = z.strictObject({
  id: Id,
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS),
  /** The version the text is of. */
  version: z.number().int().min(1),
  /** The text goes on after KNOWLEDGE_COMPARE_MAX_CHARS, and the rest is not compared. */
  cut: z.boolean(),
})
/** REG-2: where the text of `to` (`otherId`) differs from that of `from` (`fileId`), as they are searched, their secrets redacted. */
export const KnowledgeComparison = z.strictObject({
  from: ComparedFile,
  to: ComparedFile,
  agreement: Percent.nullable(),
  hunks: z.array(VersionCompareHunk),
  stats: VersionCompareStats,
})
export type KnowledgeComparison = z.infer<typeof KnowledgeComparison>

const Others = z.array(Id).min(1).max(KNOWLEDGE_COPY_FILES_MAX)
/**
 * REG-2: what a person says of a file and the others of its group.
 *
 * - `only_this`: it counts, and the others are replaced by it;
 * - `undo`: takes the last `only_this` of the file back: each of the others is what it was before;
 * - `counts`: it counts again, although another one was to replace it;
 * - `this_too`: it is no copy of the others: each counts, and they are not shown together again;
 * - `all`: the same between the others too;
 * - `ask_again`: takes `this_too` and `all` back.
 */
export const KnowledgeCopiesBody = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.enum(['only_this', 'this_too', 'all', 'ask_again']), others: Others }),
  z.strictObject({ decision: z.enum(['undo', 'counts']) }),
])
export type KnowledgeCopiesBody = z.infer<typeof KnowledgeCopiesBody>

/**
 * REG-3: what a person says of the file's current version; null takes it back, and what its source or its own words say
 * shows again. `replacedBy` (with `replaced` only) names the file that counts instead, as `only_this` of its near-copies does.
 */
export const KnowledgeStateBody = z
  .strictObject({ state: z.enum(KNOWLEDGE_DOCUMENT_STATES).nullable(), replacedBy: Id.optional() })
  .refine((b) => b.replacedBy === undefined || b.state === 'replaced', { path: ['replacedBy'], message: 'only with the state replaced' })
export type KnowledgeStateBody = z.infer<typeof KnowledgeStateBody>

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
/** SRC-8: a link to a file of a source that is not shared with the target's project any more: that it is there, and nothing of the file. */
export const KnowledgeLinkNotShared = z.strictObject({ id: Id, createdAt: Timestamp })
export type KnowledgeLinkNotShared = z.infer<typeof KnowledgeLinkNotShared>
export const KnowledgeLinkList = z.strictObject({
  links: z.array(KnowledgeLink).max(KNOWLEDGE_LINKS_PER_TARGET),
  notShared: z.array(KnowledgeLinkNotShared).max(KNOWLEDGE_LINKS_PER_TARGET),
})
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
/** DRD-8: a picture inside a file is known by the start of its SHA-256. */
export const KnowledgePictureKey = z.string().regex(/^[0-9a-f]{32}$/)

export const KNOWLEDGE_PICTURE_STATES = ['proposed', 'confirmed'] as const

/** What is known of a picture: the agent's proposal, or what a person confirmed, corrected or wrote. */
export const KnowledgePictureDescription = z.strictObject({
  state: z.enum(KNOWLEDGE_PICTURE_STATES),
  /** The agent described it; false for a description that a person wrote from the start. */
  byAgent: z.boolean(),
  text: z.string().min(1).max(2 * KNOWLEDGE_DESCRIPTION_MAX_CHARS),
  /** Search and agents find a confirmed one once it stands in the file's text, a few seconds later. */
  inText: z.boolean(),
  decidedBy: Id.nullable(),
  decidedAt: Timestamp.nullable(),
})
export type KnowledgePictureDescription = z.infer<typeof KnowledgePictureDescription>

export const KnowledgePicture = z.strictObject({
  key: KnowledgePictureKey,
  /** Its number in the file, as `[Picture 2: not read]` in the text names it. */
  number: z.number().int().min(1),
  /** `on slide 5`; '' when the file has no place to name. */
  place: z.string().max(KNOWLEDGE_READING_PLACE_MAX_CHARS),
  /** Whether it can be shown here and to the agent (PNG, JPEG, GIF, WebP, and what a PDF holds). */
  viewable: z.boolean(),
  description: KnowledgePictureDescription.nullable(),
})
export type KnowledgePicture = z.infer<typeof KnowledgePicture>

/** The pictures of a file that are marked in its text. */
export const KNOWLEDGE_PICTURES_MAX = 200

/** The pictures in a file's current version whose content is not in its text. Proposals and `agent` are for people who may confirm. */
export const KnowledgePictures = z.strictObject({
  pictures: z.array(KnowledgePicture).max(KNOWLEDGE_PICTURES_MAX),
  agent: z
    .strictObject({
      /** The organisation allows the agent to look at pictures in files (`orgs.describePictures`; off at first). */
      allowed: z.boolean(),
      /** The kill switches are on. */
      enabled: z.boolean(),
      readiness: AgentReadiness,
      /** The last job that described pictures of this file. */
      job: AgentJob.nullable(),
    })
    .nullable(),
})
export type KnowledgePictures = z.infer<typeof KnowledgePictures>

/** The words of a description: what the agent proposed, as it is or corrected, or a person's own. */
export const KnowledgePictureBody = z.strictObject({
  text: z.string().trim().min(1).max(KNOWLEDGE_DESCRIPTION_MAX_CHARS),
  /** The words that a person had confirmed when this one began, null when nobody had. When somebody else has confirmed other words since, nothing happens: 409 `changed_meanwhile`, with the words `now`. */
  was: z.strictObject({ text: z.string().max(KNOWLEDGE_DESCRIPTION_MAX_CHARS * 4).nullable() }).optional(),
})

/** DRD-5: the characters a corrected page may have. */
export const KNOWLEDGE_PAGE_TEXT_MAX_CHARS = 100_000
/** What is known of a scanned page: still to be read, read, not readable, or past the number of pages that is read. */
export const KNOWLEDGE_SCAN_STATES = ['waiting', 'read', 'failed', 'left_out'] as const

/** A scanned page of a file's current version, or an image file, which is one page. */
export const KnowledgeScan = z.strictObject({
  page: z.number().int().min(1),
  state: z.enum(KNOWLEDGE_SCAN_STATES),
  /** Its words are the engine's, which was unsure of them. */
  hardToRead: z.boolean(),
  corrected: z.boolean(),
})
export type KnowledgeScan = z.infer<typeof KnowledgeScan>

export const KnowledgeScans = z.strictObject({ version: z.number().int().min(1), pages: z.array(KnowledgeScan) })
export type KnowledgeScans = z.infer<typeof KnowledgeScans>

export const KnowledgeScanText = z.strictObject({
  version: z.number().int().min(1),
  page: KnowledgeScan,
  /** What the file says there: a person's text, or what was read; null while there is neither. */
  text: z.string().nullable(),
  /** What was read, which a correction leaves as it is; null when the page was not read. */
  readText: z.string().nullable(),
  /** Counts the corrections of the page; a correction names the one it is based on. */
  revision: z.number().int().min(0),
  /** Who corrected it last (null: that person's account is gone) and when; both null for a page nobody corrected. */
  correctedBy: Id.nullable(),
  correctedAt: Timestamp.nullable(),
})
export type KnowledgeScanText = z.infer<typeof KnowledgeScanText>

export const KnowledgeScanBody = z.strictObject({
  version: z.number().int().min(1),
  revision: z.number().int().min(0),
  /** The page's text; null takes the correction back, so that what was read counts again. */
  text: z.string().max(KNOWLEDGE_PAGE_TEXT_MAX_CHARS).nullable(),
})
export type KnowledgeScanBody = z.infer<typeof KnowledgeScanBody>

const FileParams = z.strictObject({ orgId: Id, fileId: Id })
const ScanParams = z.strictObject({ orgId: Id, fileId: Id, page: z.coerce.number().int().min(1).max(1_000_000) })
/** DPH-8: a picture inside the file by its key, or by its number in the file's text; or a whole page of a PDF. */
const ViewParams = z.strictObject({ orgId: Id, fileId: Id, key: z.union([KnowledgePictureKey, z.string().regex(/^(?:page-[1-9]\d{0,4}|number-[1-9]\d{0,2})$/)]) })
const PictureParams = z.strictObject({ orgId: Id, fileId: Id, key: KnowledgePictureKey })
const CopyParams = z.strictObject({ orgId: Id, fileId: Id, otherId: Id })
const ItemLinkParams = z.strictObject({ orgId: Id, key: WorkItemRef })
const DocumentLinkParams = z.strictObject({ orgId: Id, documentId: Id })
const LinkParams = z.strictObject({ orgId: Id, linkId: Id })
const VersionParams = z.strictObject({ orgId: Id, fileId: Id, version: z.coerce.number().int().min(1).max(1_000_000) })
const FolderParams = z.strictObject({ orgId: Id, folderId: Id })
const SourceParams = z.strictObject({ orgId: Id, sourceId: Id })
/** SRC-1: what a push needs to see of the files (their names, states and sources, never their text) comes with either scope. */
const SEE_SCOPES = ['knowledge:read', 'knowledge:write'] as const

export const SPECS_KNOWLEDGE_ROUTES = {
  'specs.knowledge.org.list': defineRoute({
    id: 'specs.knowledge.org.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge',
    params: OrgParams,
    query: KnowledgeOrgListQuery,
    response: KnowledgeFilePage,
    auth: 'session_or_token',
    scopes: SEE_SCOPES,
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
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  /** EAS-4: before anything is sent: which of these files are here already, and how many there is room for. Changes nothing. */
  'specs.knowledge.org.checkFiles': defineRoute({
    id: 'specs.knowledge.org.checkFiles',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/check',
    params: OrgParams,
    body: KnowledgeCheckBody,
    response: KnowledgeCheckResult,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.org.added': defineRoute({
    id: 'specs.knowledge.org.added',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-added',
    params: OrgParams,
    query: KnowledgeAddedQuery,
    response: KnowledgeAdded,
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
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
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
    auth: 'session_or_token',
    scopes: SEE_SCOPES,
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
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  /** EAS-4: before anything is sent: which of these files are here already, and how many there is room for. Changes nothing. */
  'specs.knowledge.project.checkFiles': defineRoute({
    id: 'specs.knowledge.project.checkFiles',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge/check',
    params: ProjectParams,
    body: KnowledgeCheckBody,
    response: KnowledgeCheckResult,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.project.added': defineRoute({
    id: 'specs.knowledge.project.added',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-added',
    params: ProjectParams,
    query: KnowledgeAddedQuery,
    response: KnowledgeAdded,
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
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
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
    auth: 'session_or_token',
    scopes: ['knowledge:read'],
    scope: 'org',
  }),
  'specs.knowledge.get': defineRoute({
    id: 'specs.knowledge.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId',
    params: FileParams,
    response: KnowledgeFileDetail,
    auth: 'session_or_token',
    scopes: SEE_SCOPES,
    scope: 'org',
  }),
  /**
   * DSI-6: what was found in the current version (404 when nothing was), for a person who may decide. Never a value;
   * `specs.knowledge.personalData.examples` reads some from the file, partly covered.
   */
  'specs.knowledge.personalData.get': defineRoute({
    id: 'specs.knowledge.personalData.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/personal-data',
    params: FileParams,
    response: KnowledgePersonalData,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.personalData.examples': defineRoute({
    id: 'specs.knowledge.personalData.examples',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/personal-data/examples',
    params: FileParams,
    response: KnowledgePersonalDataExamples,
    auth: 'session',
    scope: 'org',
  }),
  /**
   * DSI-6: a person's decision about a `held` or `listed` file: `file` is null when it is gone. A kind the policy
   * refuses answers 422 `personal_data_refused`, one that stays without a reason 422 `personal_data_reason`, a reason
   * that holds personal data itself 422 `personal_data_found`; 409 `conflict` for a file with nothing to decide.
   */
  'specs.knowledge.personalData.decide': defineRoute({
    id: 'specs.knowledge.personalData.decide',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/personal-data',
    params: FileParams,
    body: KnowledgePersonalDataDecision,
    response: z.strictObject({ file: KnowledgeFile.nullable() }),
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.quotes': defineRoute({
    id: 'specs.knowledge.quotes',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/quotes',
    params: FileParams,
    query: KnowledgeQuotesQuery,
    response: KnowledgeQuotes,
    auth: 'session_or_token',
    scopes: ['knowledge:read'],
    scope: 'org',
  }),
  /**
   * TRC-6: the file's text as agents read it, in the version asked for, and where the passage of an address stands in it. 404 as for
   * the file itself; 403 `feature_disabled` while `specs.knowledge_passages` is off.
   */
  'specs.knowledge.text': defineRoute({
    id: 'specs.knowledge.text',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/text',
    params: FileParams,
    query: KnowledgeTextQuery,
    response: KnowledgeText,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.pictures.list': defineRoute({
    id: 'specs.knowledge.pictures.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pictures',
    params: FileParams,
    response: KnowledgePictures,
    auth: 'session',
    scope: 'org',
  }),
  /**
   * DRD-8: an agent job looks at the pictures without a description (at most 20) and proposes one for each. 403
   * `feature_disabled` while the organisation does not allow it, 409 `agent_not_ready` without an AI connection, 409
   * `job_running` while the file has such a job, 422 `invalid_target` when nothing is left to describe.
   */
  'specs.knowledge.pictures.describe': defineRoute({
    id: 'specs.knowledge.pictures.describe',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pictures/describe',
    params: FileParams,
    response: AgentJobAnswer,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  /** DRD-8: the picture, read from the file for this answer; 404 for one that cannot be shown. */
  'specs.knowledge.pictures.view': defineRoute({
    id: 'specs.knowledge.pictures.view',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pictures/:key',
    params: ViewParams,
    response: { kind: 'stream', contentTypes: [...KNOWLEDGE_IMAGE_CONTENT_TYPES] },
    auth: 'session',
    scope: 'org',
  }),
  /**
   * DRD-8: a person confirms the agent's description, corrects it, or writes one. It stands in the file's text a few
   * seconds later. 422 `secret_in_description` or `personal_data_refused` for words that may not be stored.
   */
  'specs.knowledge.pictures.confirm': defineRoute({
    id: 'specs.knowledge.pictures.confirm',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pictures/:key',
    params: PictureParams,
    body: KnowledgePictureBody,
    response: z.strictObject({ picture: KnowledgePicture }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.pictures.forget': defineRoute({
    id: 'specs.knowledge.pictures.forget',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pictures/:key',
    params: PictureParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  /** DRD-5: the scanned pages of the current version, or the one page of an image file; empty for every other file. */
  'specs.knowledge.pages.list': defineRoute({
    id: 'specs.knowledge.pages.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pages',
    params: FileParams,
    response: KnowledgeScans,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.pages.get': defineRoute({
    id: 'specs.knowledge.pages.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pages/:page',
    params: ScanParams,
    response: KnowledgeScanText,
    auth: 'session',
    scope: 'org',
  }),
  /**
   * DRD-5: a person corrects the text that was read on a scanned page, or takes that back. Search finds the words a few
   * seconds later. 409 `conflict` with `details.reason`: `page_corrected` when somebody else corrected the page since
   * `revision`, `file_changed` when `version` is not the current one any more. 422 `secret_in_page` or
   * `personal_data_refused` for words that may not be stored.
   */
  'specs.knowledge.pages.correct': defineRoute({
    id: 'specs.knowledge.pages.correct',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/pages/:page',
    params: ScanParams,
    body: KnowledgeScanBody,
    response: KnowledgeScanText,
    auth: 'session',
    scope: 'org',
  }),
  // DRD-14: for people only, as a name of a speaker is one person's word about another
  'specs.knowledge.speakers.list': defineRoute({
    id: 'specs.knowledge.speakers.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/speakers',
    params: FileParams,
    response: KnowledgeSpeakers,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.speakers.name': defineRoute({
    id: 'specs.knowledge.speakers.name',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/speakers',
    params: FileParams,
    body: KnowledgeSpeakersBody,
    response: KnowledgeFileResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.recording.download': defineRoute({
    id: 'specs.knowledge.recording.download',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/recording',
    params: FileParams,
    response: { kind: 'redirect' },
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.recording.delete': defineRoute({
    id: 'specs.knowledge.recording.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/recording',
    params: FileParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.org.copies.list': defineRoute({
    id: 'specs.knowledge.org.copies.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-copies',
    params: OrgParams,
    response: KnowledgeCopies,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.project.copies.list': defineRoute({
    id: 'specs.knowledge.project.copies.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-copies',
    params: ProjectParams,
    response: KnowledgeCopies,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.copies.compare': defineRoute({
    id: 'specs.knowledge.copies.compare',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/copies/:otherId',
    params: CopyParams,
    response: KnowledgeComparison,
    auth: 'session',
    scope: 'org',
  }),
  /** TRC-2: where the text of a later version (`to`, or the one that is searched now) differs from this one's. 409 `conflict` (reason `text_not_kept`) for a version whose text was not kept. */
  'specs.knowledge.versions.compare': defineRoute({
    id: 'specs.knowledge.versions.compare',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/changes',
    params: VersionParams,
    query: z.strictObject({ to: z.coerce.number().int().min(1).max(1_000_000).optional() }),
    response: KnowledgeComparison,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.copies.decide': defineRoute({
    id: 'specs.knowledge.copies.decide',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/copies',
    params: FileParams,
    body: KnowledgeCopiesBody,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.state.set': defineRoute({
    id: 'specs.knowledge.state.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/state',
    params: FileParams,
    body: KnowledgeStateBody,
    response: KnowledgeFileResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.trust.set': defineRoute({
    id: 'specs.knowledge.trust.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/trust',
    params: FileParams,
    body: KnowledgeTrustBody,
    response: KnowledgeFileResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.withdrawal.set': defineRoute({
    id: 'specs.knowledge.withdrawal.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/withdrawal',
    params: FileParams,
    body: KnowledgeMarkWithdrawnBody,
    response: KnowledgeFileResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.validity.set': defineRoute({
    id: 'specs.knowledge.validity.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/validity',
    params: FileParams,
    body: KnowledgeValidityBody,
    response: KnowledgeFileResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.owner.set': defineRoute({
    id: 'specs.knowledge.owner.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/owner',
    params: FileParams,
    body: KnowledgeOwnerBody,
    response: KnowledgeFileResult,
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
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.delete': defineRoute({
    id: 'specs.knowledge.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId',
    params: FileParams,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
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
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.unlock': defineRoute({
    id: 'specs.knowledge.unlock',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/password',
    params: FileParams,
    body: KnowledgePasswordBody,
    response: KnowledgeFileResult,
    status: 202,
    idempotency: { refuse: 'the body holds a password, and the stored key would keep a hash of it' },
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.download': defineRoute({
    id: 'specs.knowledge.download',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/download',
    params: VersionParams,
    response: { kind: 'redirect' },
    auth: 'session_or_token',
    scopes: ['knowledge:read'],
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
  'specs.knowledge.org.folders.list': defineRoute({
    id: 'specs.knowledge.org.folders.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-folders',
    params: OrgParams,
    response: KnowledgeFolderList,
    auth: 'session_or_token',
    scopes: SEE_SCOPES,
    scope: 'org',
  }),
  'specs.knowledge.org.folders.create': defineRoute({
    id: 'specs.knowledge.org.folders.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-folders',
    params: OrgParams,
    body: KnowledgeFolderBody,
    response: KnowledgeFolderResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.project.folders.list': defineRoute({
    id: 'specs.knowledge.project.folders.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-folders',
    params: ProjectParams,
    response: KnowledgeFolderList,
    auth: 'session_or_token',
    scopes: SEE_SCOPES,
    scope: 'org',
  }),
  'specs.knowledge.project.folders.create': defineRoute({
    id: 'specs.knowledge.project.folders.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-folders',
    params: ProjectParams,
    body: KnowledgeFolderBody,
    response: KnowledgeFolderResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  /** KB-2: rename a folder, or move it under another folder of the same place (409 `tree_invalid`: a cycle, or past five levels). */
  'specs.knowledge.folders.update': defineRoute({
    id: 'specs.knowledge.folders.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/knowledge-folders/:folderId',
    params: FolderParams,
    body: KnowledgeFolderUpdateBody,
    response: KnowledgeFolderResult,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  /** KB-2: delete an empty folder (409 `folder_not_empty` while it holds a file, a note or a folder). */
  'specs.knowledge.folders.delete': defineRoute({
    id: 'specs.knowledge.folders.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge-folders/:folderId',
    params: FolderParams,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.completeUpload': defineRoute({
    id: 'specs.knowledge.completeUpload',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/versions/:version/complete',
    params: VersionParams,
    response: ObjectCompleted,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.knowledge.org.sources.list': defineRoute({
    id: 'specs.knowledge.org.sources.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-sources',
    params: OrgParams,
    response: KnowledgeSourceList,
    auth: 'session_or_token',
    scopes: SEE_SCOPES,
    scope: 'org',
  }),
  'specs.knowledge.org.sources.create': defineRoute({
    id: 'specs.knowledge.org.sources.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-sources',
    params: OrgParams,
    body: KnowledgeSourceBody,
    response: KnowledgeSourceResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.project.sources.list': defineRoute({
    id: 'specs.knowledge.project.sources.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-sources',
    params: ProjectParams,
    response: KnowledgeSourceList,
    auth: 'session_or_token',
    scopes: SEE_SCOPES,
    scope: 'org',
  }),
  'specs.knowledge.project.sources.create': defineRoute({
    id: 'specs.knowledge.project.sources.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-sources',
    params: ProjectParams,
    body: KnowledgeSourceBody,
    response: KnowledgeSourceResult,
    status: 201,
    idempotency: 'supported',
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.sources.update': defineRoute({
    id: 'specs.knowledge.sources.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId',
    params: SourceParams,
    body: KnowledgeSourceUpdateBody,
    response: KnowledgeSourceResult,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.sources.delete': defineRoute({
    id: 'specs.knowledge.sources.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId',
    params: SourceParams,
    query: KnowledgeSourceDeleteQuery,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.sources.seen': defineRoute({
    id: 'specs.knowledge.sources.seen',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/seen',
    params: SourceParams,
    body: KnowledgeSeenBody,
    response: KnowledgeSeenResult,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
    // KNOWLEDGE_SEEN_MAX_IDS ids of KNOWLEDGE_EXTERNAL_ID_MAX_CHARS ASCII characters
    maxBodyBytes: 6 * 1024 * 1024,
  }),
  'specs.knowledge.sources.sync': defineRoute({
    id: 'specs.knowledge.sources.sync',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/sync',
    params: SourceParams,
    response: KnowledgeSourceResult,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.sources.notCopied': defineRoute({
    id: 'specs.knowledge.sources.notCopied',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/not-copied',
    params: SourceParams,
    query: PageQuery,
    response: Page(KnowledgeNotCopied),
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.sources.retry': defineRoute({
    id: 'specs.knowledge.sources.retry',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/retry',
    params: SourceParams,
    response: KnowledgeSourceResult,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
    scope: 'org',
  }),
  'specs.knowledge.sources.withdrawal': defineRoute({
    id: 'specs.knowledge.sources.withdrawal',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/withdrawal',
    params: SourceParams,
    body: KnowledgeWithdrawalBody,
    response: KnowledgeSourceResult,
    // A person decides: no token may
    auth: 'session',
    scope: 'org',
  }),
  'specs.knowledge.sources.deleteFile': defineRoute({
    id: 'specs.knowledge.sources.deleteFile',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/files',
    params: SourceParams,
    query: z.strictObject({ externalId: KnowledgeExternalId }),
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: ['knowledge:write'],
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
