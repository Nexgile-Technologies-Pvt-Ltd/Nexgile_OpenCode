/**
 * Knowledge files and their versions (SAG-02 step 3): what the routes do, in the caller's transaction unless noted.
 *
 * - Names are unique among the live files of a project (or of the organisation's own files). A name that is there
 *   already adds a version; deleting a file frees its name at once (the row keeps `deleted:<id>` until the purge).
 * - Every change that adds files or bytes takes the organisation's knowledge lock first
 *   (`pg_advisory_xact_lock`), so the limits hold under concurrent uploads and two uploads of one new name end as
 *   versions 1 and 2, never as a unique-constraint error.
 * - Limits (step 4): files per project (or organisation files per organisation) and knowledge bytes per organisation
 *   answer 422 `limit_reached` with `details.limit` (`knowledge_project_files`, `knowledge_org_bytes`) and `max`;
 *   PLT-17 answers 413 (size) and 415 (type) through `createUpload`, and 402 when the storage quota is used up.
 * - KB-1: images (PNG, JPEG, GIF, WebP) are at most 20 MB (413 `payload_too_large` above, before PLT-17's own limit),
 *   and a file may carry the description its uploader typed (an image's searchable text with its name); a new version
 *   without one keeps the file's.
 * - SRC-1: a file a script pushed (sources.ts) has a source and the original's id there: it is named, placed and given
 *   new bytes by the source only, so a rename, a move to another place and an upload under its name by hand answer 409
 *   (`reason: 'file_has_source'`). Filing it in a folder, an image's description, retry and delete work as for any file.
 * - SRC-6: what is counted and which names are taken is the same for everyone (`platform`), what is shown is what the person
 *   may read: a name of a file they may not read is taken (409), and never gets their bytes as its next version.
 * - Audit rows and the activity event carry ids, versions, sizes and types, never a name or text: a project file's
 *   `specs.knowledge.file_added` goes through SPC-01's `recordSpecsEvent` (activity row, audit row and SAG-04's
 *   triggers), an organisation file's to PLT-10's audit only.
 */
import { createHash } from 'node:crypto'
import { forNobody, type Db, type OrgTx } from '@nexgile/db'
import { KNOWLEDGE_DESCRIPTION_MAX_CHARS, REQUIREMENT_SOURCE_LIMITS, type KnowledgeFile, type KnowledgeFileDetail, type KnowledgeFileNeed, type KnowledgeUploadBody } from '@nexgile/platform-client'
import { isKnowledgeRecordingType, type KnowledgeRecordingContentType } from '@nexgile/platform-client/schemas/knowledge-recordings'
import type { KnowledgeFileContentType } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { eventActor, recordSpecsEvent, tellKnowledgeChanged, type SpecsEvent, type SpecsEventContext } from '../specs/activity.ts'
import type { SpecsActor } from '../specs/authz.ts'
import { projectOfArea } from '../specs/private-areas/store.ts'
import type { SpecsRequestMeta } from '../specs/activity.ts'
import { forgetProposalsOf, provenBy } from './proofs.ts'
import type { KnowledgeConfig } from './config.ts'
import { careOn, endedAt } from './connections/access.ts'
import { SOURCE_DISCONNECTED } from './connections/kinds.ts'
import { connectionAt } from './connections/where.ts'
import { compareAgain, forgetCopies } from './copies/compare-job.ts'
import { forgetOwnWords, readOwnWords } from './own-words.ts'
import { STATE_COLUMNS, stateJson, type StateRow } from './states/read.ts'
import { LABEL_COLUMNS, labelsJson, type LabelRow } from './labels/read.ts'
import { TRUST_COLUMNS, trustJson, type TrustRow } from './trust/read.ts'
import { OWNER_COLUMNS, ownerJson, UNOWNED, type OwnerRow } from './owners/store.ts'
import { VALIDITY_COLUMNS, validityJson, type ValidityRow } from './validity/store.ts'
import { forgetMeeting, MEETING_COLUMN, type MeetingColumn, meetingJson } from './meetings/store.ts'
import { forgetThread } from './threads/store.ts'
import { NEEDS, replacesIt, UPLOAD_LOST } from './needs.ts'
import { comesBack, forgotten, WITHDRAWN_COLUMNS, withdrawnJson, type WithdrawnRow } from './withdrawals/store.ts'
import { IMAGE_MAX_BYTES, isKnowledgeContentType, isKnowledgeImageType, limitBreach, NOTE_MAX_BYTES, type KnowledgeContentType } from './limits.ts'
import { ownerRefOf } from './object-ref.ts'
import { readersMayDiffer } from './readers/moved.ts'
import { accessColumns, accessOfNew, readersOfFile, restrictedFiles } from './readers/store.ts'
import { countsIn, isShared, ofProject } from './shared/rule.ts'
import { createNoteDocument, noteDocumentTitle } from './documents.ts'
import { PERSONAL_DATA_RULE, setPersonalData, summaryOf, versionIsOpen, type PersonalDataColumns } from './personal-data/store.ts'
import { countsOf } from './personal-data/policy.ts'
import { checkText, enforceText, type AskedText, type CheckedText } from './personal-data/texts.ts'
import { recordRecording } from './recordings/events.ts'
import { insertRecording, RECORDING_COLUMN, recordingJson, type RecordingColumn } from './recordings/store.ts'
import { checkRecordings, checkWaiting, mediaTypeOf, type RecordingUploads } from './recordings/uploads.ts'
import { isFullPage, leaveFolder, renameFolderOf } from './tree/page-folder.ts'
import { treeRefusal } from './tree/refusals.ts'
import { enqueueDocumentIndex, enqueueIngest, enqueueLanguage, enqueuePurge } from './queue.ts'
import { parseReadingReport } from './reading-report.ts'
import { isTextLanguage, type TextLanguage } from '@nexgile/spec-model/text-language'
import { forgetPassages, forgetTexts, replacedDue, sourcesDue } from './version-texts.ts'

export interface KnowledgeActor {
  /** The person, or the one who owns or made the API token. */
  userId: string
  /** SRC-1: the API token the change was made with; its audit rows name the token. */
  tokenId?: string
  /** KNW-3: a signed-in person does it in the app: what they add to a project can be kept private until somebody else opens it. */
  inApp?: true
  /** A service token acts, not the person who made it: what only some people may read is closed to it. */
  isServiceToken?: true
  meta?: SpecsRequestMeta
}

/** As whom a transaction of the actor's own reads, when it is not the request's: as `authorize` opens that one. */
export const readsAs = (actor: Pick<KnowledgeActor, 'userId' | 'isServiceToken'>) =>
  actor.isServiceToken ? ({ userId: actor.userId, isServiceToken: true, files: 'nobody' } as const) : { userId: actor.userId, files: { userId: actor.userId } }

/** Who a source's files change for: whoever pushes them, or nobody (SRC-5: the sync of a connected source, `userId` null). */
export type SourceActor = Omit<KnowledgeActor, 'userId'> & { userId: string | null }

/** The audit row's actor of a change: the person, the API token, or the sync. */
export function changeAuditActor(actor: SourceActor): { type: 'user' | 'api_token' | 'system'; id: string } {
  if (actor.userId === null) return { type: 'system', id: 'knowledge.sync' }
  return actor.tokenId ? { type: 'api_token', id: actor.tokenId } : { type: 'user', id: actor.userId }
}

/** Who made a change, as `recordSpecsEvent` takes it. */
export function changeActor(actor: SourceActor): Pick<SpecsEvent, 'source' | 'actorUserId' | 'sourceRef' | 'chainDepth' | 'auditActor'> {
  if (actor.userId === null) return { source: 'system', actorUserId: null, auditActor: changeAuditActor(actor) }
  const by: SpecsActor = { userId: actor.userId, source: actor.tokenId ? 'api' : 'person' }
  return { ...eventActor(by), ...(actor.tokenId ? { auditActor: changeAuditActor(actor) } : {}) }
}

export interface KnowledgeContext {
  audit: AuditSink
  config: Pick<KnowledgeConfig, 'projectMaxFiles' | 'orgMaxBytes'>
  onActivityJob?: SpecsEventContext['onActivityJob']
  /** Counts a refusal at a limit (`specs_limit_reached_total{limit}`). */
  onLimit?: (limit: string) => void
  /** DRD-14: whether recorded meetings are taken; absent: they are refused as any unknown type. */
  recordings?: RecordingUploads
}

export interface FileRow extends RecordingColumn, MeetingColumn, StateRow, WithdrawnRow, ValidityRow, OwnerRow, TrustRow, LabelRow {
  id: string
  projectId: string | null
  name: string
  kind: 'file' | 'note'
  status: KnowledgeFile['status'] | 'deleted'
  uploadLost: boolean
  currentVersion: number
  /** The rows of `knowledge_versions` it has: fewer than `currentVersion` once the oldest went (`pruneVersions`). */
  keptVersions: number
  description: string | null
  refusedReason: string | null
  failedReason: KnowledgeFile['failedReason']
  reading: KnowledgeFile['reading']
  /** DRD-1: the current version's reading report, as it is stored. */
  readingReport: unknown
  pictures: number
  /** LNG-2: the languages found in the text, and the one a person chose instead. */
  languages: string[]
  language: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  /** Of the current version. */
  addedBy: string | null
  addedAt: Date
  contentType: KnowledgeFileContentType
  sizeBytes: number
  /** KB-3: the note's document in the Specs editor. */
  documentId: string | null
  /** KB-2: the folder it is in. */
  folderId: string | null
  /** SRC-1: where it comes from (sources.ts); all null for a file a person added. */
  sourceId: string | null
  sourceName: string | null
  sourceKind: string | null
  /** SRC-2: the connection the source reads through, and whether that was removed. */
  connectionName: string | null
  /** SRC-9: since when nobody could check who may read it. */
  notCheckedSince: Date | null
  connectionAt: string | null
  disconnected: boolean | null
  externalId: string | null
  sourceUrl: string | null
  sourceState: 'current' | 'withdrawn' | null
  /** SRC-19: when the source's rule deletes it, since it is gone there. */
  deletesAt: Date | null
  sourceVersion: string | null
  sourceModifiedAt: Date | null
  sourceModifiedBy: string | null
  /** DSI-6: the current version's personal data. */
  personalData: string | null
  personalDataFound: unknown
  personalDataDecision: unknown
  personalDataAt: Date | null
  /** DRD-11: the saved email it was attached to, while that is here. */
  attachedTo: string | null
  attachedToName: string | null
  /** SRC-11: the bytes of the current version are at its source, or in its email there; and the address of that. */
  isAtSource: boolean
  atSourceUrl: string | null
  /** How many files here were attached to it. */
  attachedFiles: number
  /** REG-2: the file that counts instead of it (copies/store.ts). */
  replacedBy: string | null
  replacedByName: string | null
  /** KNW-3: the project whose private area of the reader it is in; null for every other file. */
  privateIn: string | null
  /** KNW-3: who added it, while nobody else has opened it. */
  onlyOpenedBy: string | null
}

const iso = (d: Date) => d.toISOString()

/** SRC-19: when the rule of the source `s` deletes the file `f` (removal/gone.ts); null while it stays. */
const DELETES_AT = (tx: OrgTx) => tx.fragment`case when f.source_state = 'withdrawn' and s.connection_id is not null and s.state in ('active', 'paused') then f.source_gone_at + make_interval(days => s.delete_after_days::int) end`

/** `rule:line`, or `rule:line@page` for a scanned page, as `refuse.ts` stores it. */
function refusedOf(reason: string | null): KnowledgeFile['refused'] {
  if (!reason) return null
  const [, rule, line, page] = /^(.+):(\d+)(?:@(\d+))?$/.exec(reason) ?? []
  return rule ? { rule: rule.slice(0, 100), line: Number(line), ...(page ? { page: Number(page) } : {}) } : { rule: reason.slice(0, 100), line: 0 }
}

function sourceOf(r: FileRow): KnowledgeFile['source'] {
  if (!r.sourceId || !r.sourceName || !r.sourceKind || !r.externalId) return null
  return {
    id: r.sourceId,
    name: r.sourceName,
    kind: r.sourceKind,
    externalId: r.externalId,
    url: r.sourceUrl,
    state: r.sourceState ?? 'current',
    deletesAt: r.deletesAt ? iso(r.deletesAt) : null,
    connectionName: r.connectionName,
    ...(r.notCheckedSince ? { notCheckedSince: iso(r.notCheckedSince) } : {}),
    connectionAt: r.connectionAt,
    disconnected: r.disconnected === true,
    version: r.sourceVersion,
    modifiedAt: r.sourceModifiedAt ? iso(r.sourceModifiedAt) : null,
    modifiedBy: r.sourceModifiedBy,
  }
}

/** KNW-3: the project of the private area that `f` is in; the database shows such a file to its person only. */
const PRIVATE_IN = (tx: OrgTx) => tx.fragment`(select a.private_of from spec_projects a where a.org_id = f.org_id and a.id = f.project_id and a.kind = 'private')`

export function fileJson(r: FileRow): KnowledgeFile {
  const validity = validityJson(r)
  const owner = ownerJson(r)
  const trust = trustJson(r)
  const recording = recordingJson(r)
  const meeting = meetingJson(r)
  const labels = labelsJson(r)
  return {
    id: r.id,
    projectId: r.projectId,
    name: r.name,
    kind: r.kind,
    status: r.uploadLost || r.status === 'deleted' ? 'failed' : r.status,
    currentVersion: r.currentVersion,
    keptVersions: Math.max(1, r.keptVersions),
    contentType: r.contentType,
    sizeBytes: Number(r.sizeBytes),
    description: r.description,
    refused: r.status === 'refused' ? refusedOf(r.refusedReason) : null,
    failedReason: r.uploadLost ? 'upload_rejected' : r.status === 'failed' ? r.failedReason : null,
    reading: r.reading,
    readingReport: r.status === 'ready' ? parseReadingReport(r.readingReport) : [],
    pictures: r.status === 'ready' && r.documentId === null ? Number(r.pictures) : 0,
    languages: r.status === 'ready' ? r.languages.filter(isTextLanguage) : [],
    language: isTextLanguage(r.language) ? r.language : null,
    createdBy: r.createdBy,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
    added: { by: r.addedBy, at: iso(r.addedAt) },
    documentId: r.documentId,
    folderId: r.folderId,
    source: sourceOf(r),
    personalData: summaryOf(r),
    attachedTo: r.attachedTo && r.attachedToName ? { id: r.attachedTo, name: r.attachedToName } : null,
    attachedFiles: r.attachedFiles,
    replacedBy: r.replacedBy && r.replacedByName ? { id: r.replacedBy, name: r.replacedByName } : null,
    documentState: stateJson(r, r.replacedBy !== null),
    withdrawn: withdrawnJson(r),
    ...(r.isAtSource ? { atSource: { url: r.atSourceUrl } } : {}),
    ...(validity ? { validity } : {}),
    ...(owner ? { owner } : {}),
    ...(trust ? { trust } : {}),
    ...(recording ? { recording } : {}),
    ...(meeting ? { meeting } : {}),
    ...(labels ? { labels } : {}),
    ...(r.privateIn ? { private: { projectId: r.privateIn } } : {}),
  }
}

/** One live file of the organisation with its current version's type and size, or null. */
export async function findFile(tx: OrgTx, fileId: string, opts: { lock?: boolean } = {}): Promise<FileRow | null> {
  const rows = opts.lock
    ? await tx.named('knowledge.files.lock')<{ id: string }>`select id from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted' for update`
    : [{ id: fileId }]
  if (rows.length === 0) return null
  const found = await tx.named('knowledge.files.get')<FileRow>`
    select f.id, f.project_id as "projectId", f.name, f.kind, f.status, f.current_version as "currentVersion", f.description,
      ${UPLOAD_LOST(tx)} as "uploadLost",
      (select count(*)::int from knowledge_versions k where k.org_id = f.org_id and k.file_id = f.id) as "keptVersions",
      f.refused_reason as "refusedReason", f.failed_reason as "failedReason", f.created_by as "createdBy",
      f.created_at as "createdAt", f.updated_at as "updatedAt", v.uploaded_by as "addedBy", v.uploaded_at as "addedAt",
      v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes",
      f.document_id as "documentId", f.folder_id as "folderId", v.reading_report as "readingReport",
      jsonb_array_length(v.pictures) as pictures,
      case when f.status = 'processing' then (
        select jsonb_build_object('part', max(p.part), 'total', max(p.total)) from knowledge_parts p
        where p.org_id = f.org_id and p.file_id = f.id and p.version = f.current_version having count(*) > 0) end as reading,
      f.source_id as "sourceId", s.name as "sourceName", s.kind as "sourceKind", c.name as "connectionName", ${connectionAt(tx)} as "connectionAt", case when f.access_state = 'mirrored' and ${careOn(tx.orgId)} then ${endedAt(tx)} end as "notCheckedSince", s.state = ${SOURCE_DISCONNECTED} as disconnected, f.external_id as "externalId", f.source_url as "sourceUrl",
      f.source_state as "sourceState", ${DELETES_AT(tx)} as "deletesAt", v.source_version as "sourceVersion", v.source_modified_at as "sourceModifiedAt", v.source_modified_by as "sourceModifiedBy",
      f.languages, f.language,
      v.personal_data as "personalData", v.personal_data_found as "personalDataFound", v.personal_data_decision as "personalDataDecision", v.personal_data_at as "personalDataAt", m.id as "attachedTo", m.name as "attachedToName",
      v.original_ref is not null as "isAtSource", coalesce(f.source_url, m.source_url) as "atSourceUrl",
      (select count(*)::int from knowledge_files a where a.attached_to = f.id and a.org_id = f.org_id and a.status <> 'deleted') as "attachedFiles",
      w.id as "replacedBy", w.name as "replacedByName", ${PRIVATE_IN(tx)} as "privateIn", f.only_opened_by as "onlyOpenedBy", ${STATE_COLUMNS(tx)}, ${WITHDRAWN_COLUMNS(tx)}, ${VALIDITY_COLUMNS(tx)}, ${OWNER_COLUMNS(tx)}, ${TRUST_COLUMNS(tx)}, ${RECORDING_COLUMN(tx)}, ${MEETING_COLUMN(tx)}, ${LABEL_COLUMNS(tx)}
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
      left join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id
      left join knowledge_files m on m.id = f.attached_to and m.org_id = f.org_id and m.status <> 'deleted'
      left join knowledge_files w on ${replacesIt(tx)}
      left join knowledge_connections c on c.id = s.connection_id and c.org_id = f.org_id
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status <> 'deleted'`
  return found[0] ?? null
}

export async function requireFile(tx: OrgTx, fileId: string, opts: { lock?: boolean } = {}): Promise<FileRow> {
  const row = await findFile(tx, fileId, opts)
  if (!row) throw new ApiError('not_found')
  return row
}

/**
 * Serialises the changes that add files or bytes, and KB-2's folder changes and filing, in the organisation (released at commit).
 * It comes before the quota's lock of the organisation's plan, never after: bytes the server stores take it as `lock` of `finishServerUpload`.
 */
export async function lockKnowledge(tx: OrgTx): Promise<void> {
  await tx.named('knowledge.lock')`select pg_advisory_xact_lock(hashtextextended(${`knowledge:${tx.orgId}`}, 0))`
}

/**
 * The folder `folderId` of the place (`projectId`, null for the organisation's own files), locked against a delete
 * until the transaction ends, or 404: where a new file, a note or a moved file goes (files.ts).
 */
export async function requirePlaceFolder(tx: OrgTx, projectId: string | null, folderId: string): Promise<void> {
  const rows = await tx.named('knowledge.folders.place')`
    select 1 from knowledge_folders where id = ${folderId} and org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid for share`
  if (rows.length === 0) throw new ApiError('not_found', 'The folder is not one of the knowledge folders here.', { details: { field: 'folderId' } })
  if (await isFullPage(tx, folderId)) throw treeRefusal('too_deep')
}

/**
 * What counts toward the limits of uploaded files: those people and scripts added. The files of a connected source count
 * toward that source's own limits (SRC-5, `KNOWLEDGE_SOURCE_MAX_FILES` and `KNOWLEDGE_SOURCE_MAX_BYTES`). SRC-11: of a file whose
 * bytes are not kept, attached to an email of such a source, the text counts. KNW-2: what is deleted and can still be brought back takes its
 * room until it is gone for good, and is no file any more.
 */
export async function usageOf(tx: OrgTx, projectId: string | null): Promise<{ files: number; orgBytes: number }> {
  // KNW-3: what is in private areas takes room too; only whether there is enough left is answered
  const rows = await tx.openPrivateAreas(() => tx.readFilesAs('platform', () => tx.named('knowledge.usage')<{ files: number; orgBytes: number }>`
    with connected as materialized (select id from knowledge_sources where org_id = ${tx.orgId} and kind <> 'api')
    select
      (select count(*)::int from knowledge_files f where f.org_id = ${tx.orgId} and f.status <> 'deleted' and f.project_id is not distinct from ${projectId}::uuid
        and (f.source_id is null or f.source_id not in (select id from connected))) as files,
      (select coalesce(sum(case when v.object_id is null and v.personal_data is distinct from 'refused' then coalesce(v.text_bytes, 0) else v.size_bytes end), 0)::float8 from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
        where v.org_id = ${tx.orgId} and (f.status <> 'deleted' or f.deletion_id is not null) and (f.source_id is null or f.source_id not in (select id from connected)))
      + (select coalesce(sum(r.size_bytes), 0)::float8 from knowledge_recordings r where r.org_id = ${tx.orgId} and r.object_id is not null) as "orgBytes"`))
  return { files: rows[0]?.files ?? 0, orgBytes: Number(rows[0]?.orgBytes ?? 0) }
}

export function checkLimits(ctx: KnowledgeContext, usage: { files: number; orgBytes: number }, add: { newFiles: number; addBytes: number }): void {
  const breach = limitBreach(usage, add, ctx.config)
  if (!breach) return
  const limit = breach.limit === 'project_files' ? 'knowledge_project_files' : 'knowledge_org_bytes'
  ctx.onLimit?.(limit)
  throw new ApiError('limit_reached', `The limit ${limit} (${breach.max}) is reached.`, { details: { limit, max: breach.max } })
}

interface NameRow {
  id: string
  kind: 'file' | 'note'
  currentVersion: number
  documentId: string | null
  /** SRC-1: set for a file a source keeps. */
  sourceId: string | null
  hidden: boolean
}

/**
 * `project_id` is the place `projectId`, as an index can answer it: with `is not distinct from`, finding one name reads
 * every file of the organisation (SRC-5: 200,000 of them, once for each file).
 */
export const placeIs = (tx: OrgTx, projectId: string | null) => (projectId === null ? tx.fragment`project_id is null` : tx.fragment`project_id = ${projectId}`)

/** A name in the form it is kept in, and as a Mac wrote the ones that are here from before (`KnowledgeName`). */
const formsOf = (name: string): [string, string] => [name.normalize('NFC'), name.normalize('NFD')]

/** The live file of this name in the place. SRC-6: also one that the person may not read (`hidden`): its name is taken. */
export async function liveByName(tx: OrgTx, projectId: string | null, name: string): Promise<NameRow | null> {
  const [kept, fromMac] = formsOf(name)
  const [row] = await everyFile(tx, () => tx.named('knowledge.files.by_name')<Omit<NameRow, 'hidden'>>`
    select id, kind, current_version as "currentVersion", document_id as "documentId", source_id as "sourceId" from knowledge_files
    where org_id = ${tx.orgId} and ${placeIs(tx, projectId)} and name in (${kept}, ${fromMac}) and status <> 'deleted'
    order by name = ${kept} desc
    for update`)
  return row ? { ...row, hidden: !(await mayRead(tx, row.id)) } : null
}

/** Reads what is there, whoever may read it: files of every source, and those that only some people may open (SCP-2). For names that are taken and folders that are not empty; what it answers does not go to the person as it is. */
export const everyFile = <T>(tx: OrgTx, fn: () => Promise<T>): Promise<T> => forNobody(tx, () => tx.readFilesAs('platform', fn))

/** SRC-6: whether the transaction's reader may read the file. */
async function mayRead(tx: OrgTx, fileId: string): Promise<boolean> {
  return (await tx.named('knowledge.files.readable')`select 1 from knowledge_files where id = ${fileId} and org_id = ${tx.orgId}`).length > 0
}

/** The answer for a name that a file has which the person may not read, whatever that file is. */
export const nameNotFree = () => new ApiError('name_taken', 'A file here has this name. Use another one.')

const sharedName = () => new ApiError('name_taken', 'A file and a note cannot share a name.')

/** SRC-1: what a new file of a source keeps of its original. */
export interface FileOrigin {
  sourceId: string
  externalId: string
  url: string | null
}

/** SRC-1: 409 for a change by hand that only the file's source makes. */
export const fileHasSource = (message: string) => new ApiError('conflict', message, { details: { reason: 'file_has_source' } })

/** The file row of a new version: a new file, or the next version of `existing` (409 `name_taken` across kinds). */
export async function nextVersion(tx: OrgTx, actor: SourceActor, projectId: string | null, name: string, kind: 'file' | 'note', existing: Pick<NameRow, 'id' | 'kind' | 'currentVersion'> | null, description: string | null = null, folderId: string | null = null, origin: FileOrigin | { attachedTo: string } | null = null): Promise<{ fileId: string; version: number; created: boolean }> {
  if (existing && existing.kind !== kind) throw sharedName()
  if (existing) {
    const version = existing.currentVersion + 1
    // KB-1: a version without a description keeps the file's
    await tx.named('knowledge.files.new_version')`
      update knowledge_files set current_version = ${version}, status = 'uploading', failed_reason = null, refused_reason = null,
        description = coalesce(${description}::text, description), updated_at = now(),
        only_opened_by = case when only_opened_by = ${actor.userId}::uuid then only_opened_by end
      where id = ${existing.id} and org_id = ${tx.orgId}`
    // TRC-3: whoever adds a version of a withdrawn file by hand says that it counts; one of a source follows its source
    await tx.named('knowledge.files.counts_again')`
      update knowledge_files set ${comesBack(tx, null)} where id = ${existing.id} and org_id = ${tx.orgId} and source_id is null and source_state = 'withdrawn'`
    return { fileId: existing.id, version, created: false }
  }
  const fileId = Bun.randomUUIDv7()
  const source = origin && 'sourceId' in origin ? origin : null
  // SRC-6: who may read it is in the row from the start
  const access = accessColumns(await accessOfNew(tx, origin))
  await tx.named('knowledge.files.insert')`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, description, folder_id, source_id, external_id, source_url, source_state, access_state, readers_id, access_reason, access_checked_at, only_opened_by)
    values (${fileId}, ${tx.orgId}, ${projectId}::uuid, ${name}, ${kind}, 1, 'uploading', ${actor.userId}, ${description}::text, ${folderId}::uuid,
      ${source?.sourceId ?? null}::uuid, ${source?.externalId ?? null}::text, ${source?.url ?? null}::text, ${source ? 'current' : null}::text, ${access.state}, ${access.listId}::uuid, ${access.reason}::text, ${access.checkedAt}::timestamptz,
      coalesce(${actor.inApp && projectId !== null && origin === null ? actor.userId : null}::uuid,
        (select e.only_opened_by from knowledge_files e where e.org_id = ${tx.orgId} and e.id = ${origin && 'attachedTo' in origin ? origin.attachedTo : null}::uuid)))`
  return { fileId, version: 1, created: true }
}

/**
 * `ask`: false when no person is there to decide about personal data (a synchronised source): the policy decides alone (DSI-6).
 * `by`: who adds it, for the automations that are told of a changed file once its text was read (TRC-2, `tellChanged`).
 */
export async function insertVersion(tx: OrgTx, by: SourceActor, v: { fileId: string; version: number; /** Null for one whose bytes stay at its source (SRC-11): `originalRef`. */ objectId: string | null; originalRef?: string | null; contentType: string; sizeBytes: number; sha256: string; uploadedBy: string | null; ask?: boolean; sourceVersion?: string | null; sourceModifiedAt?: Date | null; sourceModifiedBy?: string | null }): Promise<void> {
  await tx.named('knowledge.versions.insert')`
    insert into knowledge_versions (org_id, file_id, version, object_id, original_ref, content_type, size_bytes, sha256, uploaded_by, personal_data_ask, source_version, source_modified_at, source_modified_by, change_untold)
    values (${tx.orgId}, ${v.fileId}, ${v.version}, ${v.objectId}::uuid, ${v.originalRef ?? null}::text, ${v.contentType}, ${v.sizeBytes}, ${v.sha256}, ${v.uploadedBy}, ${v.ask ?? true}, ${v.sourceVersion ?? null}::text, ${v.sourceModifiedAt ?? null}::timestamptz, ${v.sourceModifiedBy ?? null}::text, ${v.version > 1 ? changeActor(by).source : null}::text)`
}

/** `specs.knowledge.file_added`: SPC-01's activity event (and audit row) for a project file, PLT-10's audit for an organisation file. */
export async function recordAdded(tx: OrgTx, ctx: KnowledgeContext, actor: SourceActor, f: { fileId: string; projectId: string | null; version: number; kind: 'file' | 'note'; sizeBytes: number; contentType: KnowledgeFileContentType; /** DRD-11: the email it was attached to. */ attachedTo?: string; /** SRC-13: the person sent it to the project's address. */ via?: 'email' }): Promise<void> {
  const data = { project_id: f.projectId, version: f.version, kind: f.kind, size_bytes: f.sizeBytes, content_type: f.contentType, ...(f.attachedTo ? { attached_to: f.attachedTo } : {}), ...(f.via ? { via: f.via } : {}) }
  if (f.projectId) {
    await recordSpecsEvent(tx, { audit: ctx.audit, onActivityJob: ctx.onActivityJob }, {
      projectId: f.projectId,
      verb: 'specs.knowledge.file_added',
      objectType: 'knowledge_file',
      objectId: f.fileId,
      eventType: 'knowledge_file.added',
      ...changeActor(actor),
      data,
      meta: actor.meta,
    })
    return
  }
  await ctx.audit.record(
    {
      action: 'specs.knowledge.file_added',
      orgId: tx.orgId,
      actor: changeAuditActor(actor),
      target: { type: 'knowledge_file', id: f.fileId },
      outcome: 'success',
      details: data,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

export interface UploadResult {
  files: KnowledgeFile[]
  uploads: Array<{ fileId: string; objectId: string; version: number; url: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string }>
}

/** What the API's schema cannot check of a file to upload: only an image takes a description, and an image has a limit of its own. */
export function checkUploadFile(f: KnowledgeUploadBody['files'][number], i: number): void {
  // KB-1: an image's own limit, below the class's (PLT-17 answers the same 413 for a larger file of another type)
  const image = isKnowledgeImageType(f.contentType.split(';')[0]!.trim().toLowerCase())
  if (f.description !== undefined && !image) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.files.${i}.description`, message: 'only an image takes a description' }] })
  if (image && f.sizeBytes > IMAGE_MAX_BYTES) throw new ApiError('payload_too_large', `An image may be at most ${IMAGE_MAX_BYTES} bytes.`, { details: { maxBytes: IMAGE_MAX_BYTES } })
}

/** Which file of a request a refusal is about (`details.file`, its position), so that whoever uploads can leave that one out and send the others. */
function aboutFile(err: unknown, file: number): unknown {
  const details = err instanceof ApiError ? (err.details as { reason?: unknown } | undefined) : undefined
  const taken = err instanceof ApiError && (err.code === 'name_taken' || (err.code === 'conflict' && details?.reason === 'file_has_source'))
  if (!(err instanceof ApiError) || (err.code !== 'payload_too_large' && err.code !== 'unsupported_media_type' && !taken)) return err
  return new ApiError(err.code, err.message, { details: { ...(err.details as Record<string, unknown> | undefined), file } })
}

/**
 * Step 3's upload: a file row (or a new version) and a PLT-17 upload for each named file, in the route's
 * transaction. The browser sends the bytes to each signed URL and completes the object; PLT-17's `storage.verify`
 * then moves the file to `processing` (the class's `onReady`).
 */
export async function createUploads(tx: OrgTx, ctx: KnowledgeContext, objects: Pick<ObjectsService, 'createUpload'>, actor: KnowledgeActor, projectId: string | null, files: KnowledgeUploadBody['files'], folderId: string | null = null): Promise<UploadResult> {
  const seen = new Set<string>()
  files.forEach((f, i) => {
    if (seen.has(f.name)) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.files.${i}.name`, message: 'names must differ within one request' }] })
    seen.add(f.name)
    try {
      checkUploadFile(f, i)
    } catch (err) {
      throw aboutFile(err, i)
    }
  })
  // DSI-6: a description is a text a person typed, checked as a comment is
  files = await Promise.all(files.map(async (f) => (f.description === undefined ? f : { ...f, description: await enforceText(tx, f.description, KNOWLEDGE_DESCRIPTION_MAX_CHARS) })))
  // DRD-14: a recorded meeting is only taken where it can be written down, and with everybody's agreement
  await checkRecordings(ctx.recordings, tx.orgId, files)
  await lockKnowledge(tx)
  await checkWaiting(tx, files.filter((f) => isKnowledgeRecordingType(mediaTypeOf(f))).length, ctx.onLimit)
  // KB-2: new files go in the folder (of this place); a new version keeps its file's
  if (folderId !== null) await requirePlaceFolder(tx, projectId, folderId)
  const existing = new Map<string, NameRow | null>()
  for (const [i, f] of files.entries()) {
    const found = await liveByName(tx, projectId, f.name)
    if (found?.hidden) throw aboutFile(nameNotFree(), i)
    // SRC-1: the source's next push would replace what a person uploads here
    if (found?.sourceId) throw aboutFile(fileHasSource('A file of this name comes from a source, which replaces it. Upload under another name.'), i)
    if (found && found.kind !== 'file') throw aboutFile(sharedName(), i)
    existing.set(f.name, found)
  }
  checkLimits(ctx, await usageOf(tx, projectId), {
    newFiles: files.filter((f) => !existing.get(f.name)).length,
    addBytes: files.reduce((n, f) => n + f.sizeBytes, 0),
  })
  const out: UploadResult = { files: [], uploads: [] }
  for (const [i, f] of files.entries()) {
    const { fileId, version } = await nextVersion(tx, actor, projectId, f.name, 'file', existing.get(f.name) ?? null, f.description ?? null, folderId)
    // PLT-17 refuses another type (415), a size above KNOWLEDGE_FILE_MAX_BYTES (413) or past the quota (402).
    const isRecording = isKnowledgeRecordingType(mediaTypeOf(f))
    const { object, upload } = await objects
      .createUpload(tx, {
        orgId: tx.orgId,
        class: isRecording ? 'knowledge_recording' : 'knowledge',
        fileName: f.name,
        contentType: f.contentType,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        createdBy: actor.userId,
        ownerRef: ownerRefOf(fileId),
      })
      .catch((err: unknown) => {
        throw aboutFile(err, i)
      })
    const contentType = object.contentType as KnowledgeFileContentType
    await insertVersion(tx, actor, { fileId, version, objectId: object.id, contentType, sizeBytes: f.sizeBytes, sha256: f.sha256, uploadedBy: actor.userId })
    if (isRecording) {
      await insertRecording(tx, { fileId, version }, { contentType, sizeBytes: f.sizeBytes, agreedBy: actor.userId })
      await recordRecording(tx, ctx.audit, 'specs.knowledge.recording_agreed', actor, fileId, { version, content_type: contentType as KnowledgeRecordingContentType, size_bytes: f.sizeBytes })
    }
    await recordAdded(tx, ctx, actor, { fileId, projectId, version, kind: 'file', sizeBytes: f.sizeBytes, contentType })
    out.files.push(fileJson(await requireFile(tx, fileId)))
    out.uploads.push({ fileId, objectId: object.id, version, url: upload.url, method: upload.method, headers: upload.headers, expiresAt: upload.expiresAt })
  }
  return out
}

/** The version row of a note whose bytes the server stored, with what is known of its personal data (DSI-6). */
export async function storeNoteVersion(tx: OrgTx, actor: KnowledgeActor, v: { fileId: string; version: number; objectId: string; sizeBytes: number; sha256: string; checked: Omit<CheckedText, 'text'> }): Promise<void> {
  const { fileId, version, checked } = v
  await tx.named('knowledge.notes.owner')`update objects set owner_ref = ${ownerRefOf(fileId)} where id = ${v.objectId} and org_id = ${tx.orgId}`
  await insertVersion(tx, actor, { fileId, version, objectId: v.objectId, contentType: 'text/markdown', sizeBytes: v.sizeBytes, sha256: v.sha256, uploadedBy: actor.userId })
  if (checked.state) await setPersonalData(tx, { fileId, version }, { state: checked.state, found: checked.found, decision: checked.decision, by: checked.decision ? actor.userId : null })
}

/** DSI-6: the person's reason for the personal data they keep in a note, for the audit log; nothing when they had nothing to decide. */
export async function recordKept(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: KnowledgeActor, fileId: string, version: number, checked: CheckedText): Promise<void> {
  if (!checked.decision) return
  const { kept, reason } = checked.decision
  // the reason keeps what the policy asks about; what it always hides was hidden all the same
  const hidden = checked.found.map((f) => f.kind).filter((kind) => !kept.includes(kind))
  await ctx.audit.record(
    {
      action: 'specs.knowledge.personal_data_decided',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details: { version, found: countsOf(checked.found), decision: hidden.length > 0 ? 'hide' : 'keep', hidden, kept, columns_left_out: 0, reason },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

/**
 * A note written in the web app (`text/markdown`, at most 200 KB), stored by the server through PLT-17's server
 * upload: the object row, the file row, its version and the ingest job are written in one transaction
 * (`finishServerUpload`'s `onInsert`), so a refusal (a limit, a name taken by a file) leaves nothing behind.
 *
 * KB-3: with `documents` (`specs.knowledge_documents` on), a new note is a document of the Specs editor from the start
 * (`createNoteDocument`, in the same transaction): its text is indexed from the document, not by the ingest job. A
 * name a note with a document has answers 409 `name_taken` (it is edited in the editor, not written again); a note
 * written before KB-3 still gets a new version.
 *
 * DSI-6: the text is looked at for personal data first (personal-data/texts.ts): 422 `personal_data_refused` for a kind
 * the policy refuses, 422 `personal_data_found` for one it asks about, unless `personalData` says why it stays or that
 * it is hidden.
 */
export async function createNote(
  db: Pick<Db, 'withOrg'>,
  ctx: KnowledgeContext,
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>,
  actor: KnowledgeActor,
  input: { orgId: string; projectId: string | null; name: string; markdown: string; documents?: boolean; now?: () => Date; folderId?: string | null; personalData?: AskedText },
  opts: {
    /** AGT-2.2: refuse a name a live file or note has (409 `name_taken`) instead of writing its next version. */
    onlyNew?: boolean
    /** KNW-2: a new page at a place in the tree: `room` says its folder and its name, in the transaction that stores it, and `made` puts it there. */
    inTree?: { room(tx: OrgTx): Promise<{ folderId: string | null; name: string }>; made(tx: OrgTx, fileId: string): Promise<void> }
  } = {},
): Promise<KnowledgeFile> {
  input = { ...input, name: input.name.normalize('NFC') }
  const checkSize = (n: number) => {
    if (n > NOTE_MAX_BYTES) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.markdown', message: `must be at most ${NOTE_MAX_BYTES} bytes` }] })
  }
  checkSize(Buffer.byteLength(input.markdown, 'utf8'))
  const { planned, checked } = await db.withOrg(
    input.orgId,
    // DSI-6: before anything of the text is stored
    async (tx) => ({ planned: await liveByName(tx, input.projectId, input.name), checked: await checkText(tx, input.markdown, input.personalData) }),
    { name: 'knowledge.notes.plan', ...readsAs(actor) },
  )
  const markdown = checked.text
  const bytes = new TextEncoder().encode(markdown)
  checkSize(bytes.byteLength)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const ref = await objects.beginServerUpload({ orgId: input.orgId, class: 'knowledge', contentType: 'text/markdown' })
  let file: KnowledgeFile | null = null
  try {
    await objects.putServerPart(ref, 1, bytes, bytes.byteLength)
    await objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes: bytes.byteLength, sha256, fileName: input.name, contentType: 'text/markdown', createdBy: actor.userId, ownerRef: ownerRefOf(planned?.id ?? ref.objectId), ...readsAs(actor), lock: lockKnowledge },
      async (tx, object) => {
        const room = await opts.inTree?.room(tx)
        const { name, folderId } = room ?? { name: input.name, folderId: input.folderId ?? null }
        // KB-2: a new note goes in the folder (of this place); a new version keeps its file's
        if (folderId) await requirePlaceFolder(tx, input.projectId, folderId)
        const existing = await liveByName(tx, input.projectId, name)
        if (existing?.hidden) throw nameNotFree()
        if (existing && opts.onlyNew) throw new ApiError('name_taken', 'A knowledge file or note of this name exists.')
        // KB-3: a note written in the editor is not written again: it is opened
        if (existing?.documentId) throw new ApiError('name_taken', 'A note of this name is written in the editor: open it there.', { details: { fileId: existing.id } })
        checkLimits(ctx, await usageOf(tx, input.projectId), { newFiles: existing ? 0 : 1, addBytes: bytes.byteLength })
        const { fileId, version } = await nextVersion(tx, actor, input.projectId, name, 'note', existing, null, folderId)
        await storeNoteVersion(tx, actor, { fileId, version, objectId: object.id, sizeBytes: bytes.byteLength, sha256, checked })
        await recordKept(tx, ctx, actor, fileId, version, checked)
        // The object is ready already (the server wrote it), so the file goes straight to the ingest job.
        await tx.named('knowledge.notes.processing')`update knowledge_files set status = 'processing', updated_at = now() where id = ${fileId} and org_id = ${tx.orgId}`
        if (input.documents && !existing) {
          // KB-3: the document's indexing replaces the ingest job's conversion
          await createNoteDocument(tx, ctx.audit, { userId: actor.userId, tokenId: actor.tokenId ?? null, ...actor.meta }, {
            fileId,
            projectId: input.projectId,
            name,
            markdown,
            createdBy: actor.userId,
            versionKind: 'auto',
            now: input.now?.() ?? new Date(),
          })
        } else {
          await enqueueIngest(tx, { orgId: tx.orgId, fileId, version })
        }
        await recordAdded(tx, ctx, actor, { fileId, projectId: input.projectId, version, kind: 'note', sizeBytes: bytes.byteLength, contentType: 'text/markdown' })
        await opts.inTree?.made(tx, fileId)
        file = fileJson(await requireFile(tx, fileId))
      },
    )
  } catch (err) {
    await objects.abortServerUpload(ref).catch(() => undefined)
    throw err
  }
  return file!
}

const CURSOR = /^[A-Za-z0-9_-]{1,512}$/

function encodeCursor(name: string, id: string): string {
  return Buffer.from(JSON.stringify([name, id]), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string | undefined): { name: string; id: string } | null {
  if (cursor === undefined) return null
  try {
    if (!CURSOR.test(cursor)) throw new Error('shape')
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string' && /^[0-9a-f-]{36}$/.test(v[1])) return { name: v[0], id: v[1] }
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/**
 * A page of the live files of a project (or of the organisation's own files), by name. KB-2: `folderId` keeps the
 * files of one folder (not of the folders inside it), `none` the files in no folder. DSI-6: `personalData` keeps the
 * files whose personal data waits for a decision. TRC-5: `owner: none` keeps the files that nobody is known to keep. SRC-8:
 * `sourceId` keeps the files of one source, in a project also of one of the organisation's that is shared with it; `inProject`
 * keeps those of the organisation's own that count in this project, or with `every` in all of them.
 */
export async function listFiles(tx: OrgTx, projectId: string | null, q: { query?: string; limit: number; cursor?: string; folderId?: string; personalData?: 'undecided'; owner?: 'none'; needs?: KnowledgeFileNeed; kind?: KnowledgeFile['kind']; sourceId?: string; inProject?: string }): Promise<{ items: KnowledgeFile[]; nextCursor: string | null }> {
  const after = decodeCursor(q.cursor)
  // only the filters somebody asked for: with all of them in the statement, PostgreSQL plans for any and reads every file
  const place = projectId === null ? tx.fragment`f.project_id is null` : q.sourceId === undefined ? tx.fragment`f.project_id = ${projectId}` : ofProject(tx, projectId)
  const counted = q.inProject === undefined ? tx.fragment`` : q.inProject === 'every' ? tx.fragment`and not ${isShared(tx)}` : tx.fragment`and ${countsIn(tx, q.inProject)}`
  const ofSource = q.sourceId === undefined ? tx.fragment`` : tx.fragment`and f.source_id = ${q.sourceId}`
  const [kept, fromMac] = formsOf(q.query ?? '')
  const named =
    q.query === undefined ? tx.fragment``
    : kept === fromMac ? tx.fragment`and f.name ilike ${likePattern(kept)}`
    : tx.fragment`and (f.name ilike ${likePattern(kept)} or f.name ilike ${likePattern(fromMac)})`
  const inFolder = q.folderId === undefined ? tx.fragment`` : q.folderId === 'none' ? tx.fragment`and f.folder_id is null` : tx.fragment`and f.folder_id = ${q.folderId}`
  const undecided = q.personalData === undefined ? tx.fragment`` : tx.fragment`and v.personal_data in ('held', 'listed')`
  const unowned = q.owner === undefined ? tx.fragment`` : tx.fragment`and ${UNOWNED(tx)}`
  const needing = q.needs === undefined ? tx.fragment`` : tx.fragment`and ${NEEDS(tx)} = ${q.needs}`
  const ofKind = q.kind === undefined ? tx.fragment`` : tx.fragment`and f.kind = ${q.kind}`
  const further = after ? tx.fragment`and (f.name, f.id) > (${after.name}, ${after.id}::uuid)` : tx.fragment``
  const rows = await tx.named('knowledge.files.list')<FileRow>`
    select f.id, f.project_id as "projectId", f.name, f.kind, f.status, f.current_version as "currentVersion", f.description,
      ${UPLOAD_LOST(tx)} as "uploadLost",
      (select count(*)::int from knowledge_versions k where k.org_id = f.org_id and k.file_id = f.id) as "keptVersions",
      f.refused_reason as "refusedReason", f.failed_reason as "failedReason", f.created_by as "createdBy",
      f.created_at as "createdAt", f.updated_at as "updatedAt", v.uploaded_by as "addedBy", v.uploaded_at as "addedAt",
      v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes",
      f.document_id as "documentId", f.folder_id as "folderId", v.reading_report as "readingReport",
      jsonb_array_length(v.pictures) as pictures,
      case when f.status = 'processing' then (
        select jsonb_build_object('part', max(p.part), 'total', max(p.total)) from knowledge_parts p
        where p.org_id = f.org_id and p.file_id = f.id and p.version = f.current_version having count(*) > 0) end as reading,
      f.source_id as "sourceId", s.name as "sourceName", s.kind as "sourceKind", c.name as "connectionName", ${connectionAt(tx)} as "connectionAt", case when f.access_state = 'mirrored' and ${careOn(tx.orgId)} then ${endedAt(tx)} end as "notCheckedSince", s.state = ${SOURCE_DISCONNECTED} as disconnected, f.external_id as "externalId", f.source_url as "sourceUrl",
      f.source_state as "sourceState", ${DELETES_AT(tx)} as "deletesAt", v.source_version as "sourceVersion", v.source_modified_at as "sourceModifiedAt", v.source_modified_by as "sourceModifiedBy",
      f.languages, f.language,
      v.personal_data as "personalData", v.personal_data_found as "personalDataFound", v.personal_data_decision as "personalDataDecision", v.personal_data_at as "personalDataAt", m.id as "attachedTo", m.name as "attachedToName",
      v.original_ref is not null as "isAtSource", coalesce(f.source_url, m.source_url) as "atSourceUrl",
      (select count(*)::int from knowledge_files a where a.attached_to = f.id and a.org_id = f.org_id and a.status <> 'deleted') as "attachedFiles",
      w.id as "replacedBy", w.name as "replacedByName", ${PRIVATE_IN(tx)} as "privateIn", f.only_opened_by as "onlyOpenedBy", ${STATE_COLUMNS(tx)}, ${WITHDRAWN_COLUMNS(tx)}, ${VALIDITY_COLUMNS(tx)}, ${OWNER_COLUMNS(tx)}, ${TRUST_COLUMNS(tx)}, ${RECORDING_COLUMN(tx)}, ${MEETING_COLUMN(tx)}, ${LABEL_COLUMNS(tx)}
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
      left join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id
      left join knowledge_files m on m.id = f.attached_to and m.org_id = f.org_id and m.status <> 'deleted'
      left join knowledge_files w on ${replacesIt(tx)}
      left join knowledge_connections c on c.id = s.connection_id and c.org_id = f.org_id
    where f.org_id = ${tx.orgId} and ${place} and f.status <> 'deleted' ${named} ${inFolder} ${undecided} ${unowned} ${needing} ${ofKind} ${ofSource} ${counted} ${further}
    order by f.name, f.id
    limit ${q.limit + 1}`
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  return { items: page.map(fileJson), nextCursor: rows.length > q.limit && last ? encodeCursor(last.name, last.id) : null }
}

/** Files of one email that its page lists: several versions of it can have brought more than one has. */
const ATTACHMENTS_SHOWN = 200

/** The file with its versions, newest first, and what was attached to it. `viewer`: the person who reads it, who may be able to keep it private (KNW-3). */
export async function fileDetail(tx: OrgTx, fileId: string, viewer: string | null = null): Promise<KnowledgeFileDetail> {
  const file = await requireFile(tx, fileId)
  const versions = await tx.named('knowledge.versions.detail')<{ version: number; contentType: KnowledgeFileContentType; sizeBytes: number; sha256: string; uploadedBy: string | null; uploadedAt: Date; state: string | null; comparable: boolean; atSource: boolean } & PersonalDataColumns>`
    select v.version, v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes", v.sha256, v.uploaded_by as "uploadedBy", v.uploaded_at as "uploadedAt", o.state,
      v.personal_data as "personalData", v.personal_data_found as "personalDataFound", v.personal_data_decision as "personalDataDecision", v.personal_data_at as "personalDataAt",
      (exists (select 1 from knowledge_version_texts t where t.org_id = v.org_id and t.file_id = v.file_id and t.version = v.version)
        or exists (select 1 from knowledge_chunks c where c.org_id = v.org_id and c.file_id = v.file_id and c.version = v.version)) as comparable,
      v.original_ref is not null as "atSource"
    from knowledge_versions v left join objects o on o.id = v.object_id and o.org_id = v.org_id
    where v.file_id = ${fileId} and v.org_id = ${tx.orgId}
    order by v.version desc`
  const attachments = await tx.named('knowledge.files.attachments')<{ id: string; name: string }>`
    select id, name from knowledge_files where attached_to = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted' order by name, id limit ${ATTACHMENTS_SHOWN}`
  return {
    file: fileJson(file),
    attachments,
    readers: await readersOfFile(tx, fileId),
    ...(viewer !== null && file.onlyOpenedBy === viewer && file.privateIn === null && file.attachedTo === null ? { mayKeepPrivate: true as const } : {}),
    versions: versions.map((v) => ({
      version: v.version,
      contentType: v.contentType,
      sizeBytes: Number(v.sizeBytes),
      sha256: v.sha256,
      uploadedBy: v.uploadedBy,
      uploadedAt: iso(v.uploadedAt),
      downloadable: v.state === 'ready' && versionIsOpen(tx.orgId, { state: v.personalData, version: v.version, currentVersion: file.currentVersion, fileStatus: file.status, contentType: v.contentType }),
      ...(v.atSource ? { atSource: true as const } : {}),
      comparable: v.comparable,
      personalData: summaryOf(v),
    })),
  }
}

interface StoredVersion {
  objectId: string
  sizeBytes: number
  contentType: string
  name: string
}

/**
 * What the download and preview routes give of one version of a live file, or 404. DSI-6: a version that waits for a
 * decision about its personal data, or that nobody looked at yet, is 409 `conflict` (`held`, `processing`). SRC-11: so is
 * one whose bytes are at its source (`at_source`, with the address of the original), unless `atSource` takes it without an object.
 */
export async function versionObject(tx: OrgTx, fileId: string, version: number): Promise<StoredVersion>
export async function versionObject(tx: OrgTx, fileId: string, version: number, opts: { atSource: true }): Promise<Omit<StoredVersion, 'objectId'> & { objectId: string | null }>
export async function versionObject(tx: OrgTx, fileId: string, version: number, opts: { atSource?: true } = {}): Promise<Omit<StoredVersion, 'objectId'> & { objectId: string | null }> {
  const rows = await tx.named('knowledge.versions.object')<Omit<StoredVersion, 'objectId'> & { objectId: string | null; isAtSource: boolean; url: string | null; state: string | null; currentVersion: number; fileStatus: string }>`
    select v.object_id as "objectId", v.original_ref is not null as "isAtSource", coalesce(f.source_url, m.source_url) as url, v.size_bytes::float8 as "sizeBytes", v.content_type as "contentType", f.name,
      v.personal_data as state, f.current_version as "currentVersion", f.status as "fileStatus"
    from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
      left join knowledge_files m on m.id = f.attached_to and m.org_id = f.org_id and m.status <> 'deleted'
    where v.file_id = ${fileId} and v.org_id = ${tx.orgId} and v.version = ${version} and f.status <> 'deleted'`
  const v = rows[0]
  if (!v || (!v.objectId && !v.isAtSource)) throw new ApiError('not_found')
  if (!versionIsOpen(tx.orgId, { state: v.state, version, currentVersion: v.currentVersion, fileStatus: v.fileStatus, contentType: v.contentType })) {
    if (v.state === 'held') throw new ApiError('conflict', 'Nobody can read this version until its personal data is decided about.', { details: { reason: 'held' } })
    throw new ApiError('conflict', 'This version is still being checked: try again in a moment.', { details: { reason: 'processing' } })
  }
  if (!v.objectId && !opts.atSource) throw new ApiError('conflict', 'Only the text of this file is kept here: open the original at its source.', { details: { reason: 'at_source', ...(v.url ? { url: v.url } : {}) } })
  return { objectId: v.objectId, sizeBytes: Number(v.sizeBytes), contentType: v.contentType, name: v.name }
}

/** `specs.knowledge.file_filed`: a file is in another folder, or (KNW-2) stands elsewhere in the same one. */
export async function recordFiled(tx: OrgTx, ctx: KnowledgeContext, actor: SourceActor, fileId: string, projectId: string | null, folder: { from: string | null; to: string | null }): Promise<void> {
  const data = { project_id: projectId, from_folder_id: folder.from, to_folder_id: folder.to }
  if (folder.from !== folder.to) await readersMayDiffer(tx, projectId)
  if (projectId) {
    await recordSpecsEvent(tx, { audit: ctx.audit, onActivityJob: ctx.onActivityJob }, {
      projectId,
      verb: 'specs.knowledge.file_filed',
      objectType: 'knowledge_file',
      objectId: fileId,
      ...changeActor(actor),
      data,
      meta: actor.meta,
    })
    return
  }
  await ctx.audit.record(
    {
      action: 'specs.knowledge.file_filed',
      orgId: tx.orgId,
      actor: changeAuditActor(actor),
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details: data,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

/**
 * Rename, move and describe (step 3's `PATCH`). The caller checked `knowledge.manage` where the file is and, for a
 * move, where it goes. A name taken there is 409 `name_taken`; a move takes the file's chunks along, so search follows
 * at once. KB-1: an image's name and description (400 for another type) are its text, so a Ready or Refused image
 * renamed or described goes back to `processing` and the ingest job indexes its current version again (its chunks
 * stay searchable until then); an image still uploading or processing gets the new text when its job finishes (the
 * job reads both in its last transaction), and a failed one keeps its state (Retry converts it with them).
 *
 * KB-2: `folderId` files it in a folder of the place it is in (or goes to), or takes it out of its folder (null); a
 * move to another place without one takes it out. Filing is SPC-01's activity event for a project's file
 * (`specs.knowledge.file_filed`). The project's open Knowledge pages follow every change here at once
 * (`tellKnowledgeChanged`); of a move to another place, those of both.
 *
 * SRC-1: a file with a source is not renamed or moved to another place by hand (409, `reason: 'file_has_source'`).
 */
export async function updateFile(
  tx: OrgTx,
  ctx: KnowledgeContext,
  actor: SourceActor,
  fileId: string,
  body: { name?: string; projectId?: string | null; description?: string | null; folderId?: string | null; language?: TextLanguage | null },
  /** SRC-1: the change is the source's own (a push, or a sync), which alone renames its files. */
  opts: { bySource?: boolean } = {},
): Promise<KnowledgeFile> {
  // The organisation's lock before the file's row, as a push takes them: the other way round the two could wait for each other
  if (body.name !== undefined || body.projectId !== undefined || body.folderId !== undefined) await lockKnowledge(tx)
  const file = await requireFile(tx, fileId, { lock: true })
  const name = body.name ?? file.name
  const projectId = body.projectId === undefined ? file.projectId : body.projectId
  const description = body.description === undefined ? file.description : body.description && body.description !== file.description ? await enforceText(tx, body.description, KNOWLEDGE_DESCRIPTION_MAX_CHARS) : body.description
  const moved = projectId !== file.projectId
  // KB-2: a file moved to another place leaves its folder, unless it names one there
  const folderId = body.folderId !== undefined ? body.folderId : moved ? null : file.folderId
  const renamed = name !== file.name
  const described = description !== file.description
  const filed = folderId !== file.folderId
  // LNG-2: null is "as it was found"
  const language = body.language === undefined ? file.language : body.language
  const told = language !== file.language
  if (body.description !== undefined && !isKnowledgeImageType(file.contentType)) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.description', message: 'only an image takes a description' }] })
  }
  if (!moved && !renamed && !described && !filed && !told) return fileJson(file)
  // KB-3: a note's document lives in its project, with its comments and versions: it does not move
  if (moved && file.documentId && file.privateIn === null) throw new ApiError('conflict', 'A note written in the editor stays where it is: copy its text into a new note there.', { details: { reason: 'note_is_document' } })
  if (file.sourceId && !opts.bySource && (renamed || moved)) {
    throw fileHasSource(moved ? 'This file comes from a source, which keeps it here: it cannot move to another place.' : 'This file has the name it has at its source: rename it there.')
  }
  // KNW-3: into and out of a private area a file goes with its own routes, which leave nothing of it behind
  if (moved && (file.privateIn !== null || (projectId !== null && (await projectOfArea(tx, projectId)) !== null))) {
    throw new ApiError('conflict', 'What only you see is not moved: publish it, or make a private copy.', { details: { reason: 'private_area' } })
  }
  if (moved) checkLimits(ctx, await usageOf(tx, projectId), { newFiles: 1, addBytes: 0 })
  if (filed && folderId !== null) await requirePlaceFolder(tx, projectId, folderId)
  const other = await liveByName(tx, projectId, name)
  if (other && other.id !== fileId) throw other.hidden ? nameNotFree() : new ApiError('name_taken', 'Another file there has this name.')
  await tx.named('knowledge.files.update')`
    update knowledge_files set name = ${name}, project_id = ${projectId}::uuid, description = ${description}::text, folder_id = ${folderId}::uuid,
      position = case when ${filed} then null else position end, language = ${language}::text, updated_at = now()
    where id = ${fileId} and org_id = ${tx.orgId}`
  // KNW-2: a page that goes alone leaves its folder, and what is below it, where they are
  if (filed) await leaveFolder(tx, fileId)
  else if (renamed) await renameFolderOf(tx, fileId, name)
  if (moved) {
    await tx.named('knowledge.chunks.move')`update knowledge_chunks set project_id = ${projectId}::uuid where file_id = ${fileId} and org_id = ${tx.orgId}`
    // REG-2: other files are there to be like it
    await compareAgain(tx, fileId)
    // TRC-2: from there it may not count instead of another one any more
    await sourcesDue(tx, [fileId])
  }
  // REG-3: a name can say that the file is a draft
  if (renamed && file.status === 'ready') await readOwnWords(tx, fileId)
  // KB-3: the document's title is the note's name
  if (renamed && file.documentId) {
    await tx.named('knowledge.documents.rename')`
      update spec_documents set title = ${noteDocumentTitle(name)}, updated_at = now() where id = ${file.documentId} and org_id = ${tx.orgId} and deleted_at is null`
  }
  // KB-1: the image's text changed; its chunks stay searchable until the conversion replaces them
  const reconvert = (described || renamed) && isKnowledgeImageType(file.contentType) && (file.status === 'ready' || file.status === 'refused')
  if (reconvert) {
    await tx.named('knowledge.files.describe')`
      update knowledge_files set status = 'processing', refused_reason = null, failed_reason = null where id = ${fileId} and org_id = ${tx.orgId}`
    // a suffix of its own: each change is converted, even two in one millisecond
    await enqueueIngest(tx, { orgId: tx.orgId, fileId, version: file.currentVersion, suffix: `text-${Bun.randomUUIDv7()}` })
  }
  // LNG-2: its chunks are read again in that language, and searched as they are until then
  if (told) await enqueueLanguage(tx, fileId)
  const audit = (action: 'specs.knowledge.file_renamed' | 'specs.knowledge.file_moved' | 'specs.knowledge.file_described' | 'specs.knowledge.file_language_set', details: Record<string, unknown>) =>
    ctx.audit.record(
      {
        action,
        orgId: tx.orgId,
        actor: changeAuditActor(actor),
        target: { type: 'knowledge_file', id: fileId },
        outcome: 'success',
        details: details as never,
        requestId: actor.meta?.requestId ?? null,
        ip: actor.meta?.ip ?? null,
        userAgent: actor.meta?.userAgent ?? null,
      },
      tx,
    )
  if (renamed) await audit('specs.knowledge.file_renamed', { project_id: projectId })
  if (moved) await audit('specs.knowledge.file_moved', { from_project_id: file.projectId, to_project_id: projectId })
  if (described) await audit('specs.knowledge.file_described', { project_id: projectId, described: description !== null })
  if (told) await audit('specs.knowledge.file_language_set', { project_id: projectId, language })
  if (filed) await recordFiled(tx, ctx, actor, fileId, projectId, { from: file.folderId, to: folderId })
  await tellKnowledgeChanged(tx, projectId)
  if (moved) await tellKnowledgeChanged(tx, file.projectId)
  return fileJson(await requireFile(tx, fileId))
}

/**
 * These files are deleted: the requirements (TRC-1) and the sides of open points (REG-1) that rest on them keep the names they had, with the
 * words they quote. SRC-6: nobody can be asked any more who might read a file with readers of its own, so what rests on it stays without its name.
 */
export async function keepNames(tx: OrgTx, files: ReadonlyArray<{ id: string; name: string }>): Promise<void> {
  const restricted = await restrictedFiles(tx, files.map((f) => f.id))
  const rows = files.filter((f) => !restricted.has(f.id)).map(({ id, name }) => ({ id, name }))
  if (rows.length === 0) return
  const named = tx.fragment`jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (id uuid, name text)`
  await tx.named('knowledge.requirement_sources.name')`
    update requirement_sources r set label = left(g.name, ${REQUIREMENT_SOURCE_LIMITS.labelChars}) from ${named} where r.org_id = ${tx.orgId} and r.file_id = g.id`
  await tx.named('knowledge.open_point_sides.name')`update open_point_sides s set label = left(g.name, 300) from ${named} where s.org_id = ${tx.orgId} and s.file_id = g.id`
}

/**
 * Step 3's `DELETE`: in one transaction the file is `deleted` (its name freed), its chunks and links are removed, so
 * it leaves search at once (and its source, SRC-1: the next push makes a new file), and `knowledge.purge` is queued to delete its stored versions. A note's document (KB-3) is
 * deleted with it: open editors lose it at their next rights check.
 *
 * `required` (SRC-19): it goes because its original had to, so nothing that rests on it keeps it. The caller
 * (removal/remove.ts) has taken away what quotes it; its texts and the pairs of files like it wait for the job
 * `knowledge.removal`, which looks where its words still stand and then removes the rows and the stored versions.
 */
export async function deleteFile(tx: OrgTx, fileId: string, how: { required?: boolean } = {}): Promise<{ projectId: string | null; versions: number }> {
  const file = await requireFile(tx, fileId, { lock: true })
  // JSY-5: what a person took over from this file as a document's history rests on it
  const entries = how.required ? 0 : await provenBy(tx, [fileId])
  if (entries > 0) throw new ApiError('file_is_proof', undefined, { details: { entries } })
  await forgetProposalsOf(tx, fileId)
  await forgetThread(tx, fileId)
  await forgetMeeting(tx, fileId)
  // KNW-2: deleted alone, it leaves its folder, and what is below it, where they are
  await leaveFolder(tx, fileId)
  await tx.named('knowledge.files.delete')`
    update knowledge_files set status = 'deleted', name = ${`deleted:${fileId}`}, folder_id = null, position = null, source_id = null, external_id = null, source_url = null, source_state = null, ${forgotten(tx)}, updated_at = now() where id = ${fileId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId}`
  await forgetOwnWords(tx, fileId)
  if (how.required) {
    await forgetPassages(tx, fileId)
    await replacedDue(tx, [fileId])
  } else {
    await forgetCopies(tx, fileId)
    await forgetTexts(tx, fileId)
  }
  await tx.named('knowledge.links.delete')`delete from knowledge_links where file_id = ${fileId} and org_id = ${tx.orgId}`
  if (!how.required) await keepNames(tx, [{ id: fileId, name: file.name }])
  // KB-3: the note's document goes with it (soft: SPC-01's purge removes it, its comments and versions later)
  if (file.documentId) await tx.named('knowledge.documents.delete')`update spec_documents set deleted_at = now() where id = ${file.documentId} and org_id = ${tx.orgId} and deleted_at is null`
  const versions = await tx.named('knowledge.versions.count')<{ n: number }>`select count(*)::int as n from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId}`
  if (!how.required) await enqueuePurge(tx, fileId)
  await tellKnowledgeChanged(tx, file.projectId)
  return { projectId: file.projectId, versions: versions[0]?.n ?? 0 }
}

/** Step 3's retry: a `failed` file goes back to `processing` and its current version to the ingest job (409 otherwise). */
export async function retryFile(tx: OrgTx, fileId: string, now: number): Promise<KnowledgeFile> {
  const file = await requireFile(tx, fileId, { lock: true })
  // DRD-9: also one that was refused for a secret, which an organisation may read without that line by now
  const isRefused = file.status === 'refused' && refusedOf(file.refusedReason)?.rule !== PERSONAL_DATA_RULE
  if (file.status !== 'failed' && !isRefused) throw new ApiError('conflict', 'Only a file whose conversion failed, or that was refused for a secret, can be tried again.', { details: { reason: 'not_failed' } })
  const ready = await tx.named('knowledge.retry.object')<{ state: string | null }>`
    select case when v.original_ref is null then o.state else 'ready' end as state from knowledge_versions v left join objects o on o.id = v.object_id and o.org_id = v.org_id
    where v.file_id = ${fileId} and v.org_id = ${tx.orgId} and v.version = ${file.currentVersion}`
  // An upload PLT-17 refused has no bytes to convert: the person uploads it again.
  if (ready[0]?.state !== 'ready') throw new ApiError('conflict', 'This version was not stored; upload the file again.', { details: { reason: 'not_stored' } })
  await tx.named('knowledge.retry')`
    update knowledge_files set status = 'processing', failed_reason = null, refused_reason = null, updated_at = now() where id = ${fileId} and org_id = ${tx.orgId}`
  // KB-3: a note written in the editor is indexed from its document
  if (file.documentId) await enqueueDocumentIndex(tx, { orgId: tx.orgId, fileId, now, suffix: 'retry' })
  else await enqueueIngest(tx, { orgId: tx.orgId, fileId, version: file.currentVersion, suffix: `retry-${now}` })
  await tellKnowledgeChanged(tx, file.projectId)
  return fileJson(await requireFile(tx, fileId))
}

export { isKnowledgeContentType }
