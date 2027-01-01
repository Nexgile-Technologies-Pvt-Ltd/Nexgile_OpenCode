/**
 * The ingest job (SAG-02 step 5, `knowledge.ingest` `{ fileId, version }`): one version of a knowledge file from
 * `processing` to `ready`, `refused` or `failed`.
 *
 * 1. The file must still be `processing` at that version (a deleted file, a newer upload or a second run of a
 *    finished job changes nothing). While the kill switch `specs.knowledge` is off, the file stays `processing` and
 *    the job asks for itself again in 10 minutes.
 * 2. The bytes come from PLT-17 (`ObjectsService.read`, the version `storage.verify` checked); the extractor of the
 *    configured mode converts them to Markdown (`extractor.ts`): a timeout, too much text or memory, or a converter
 *    error marks the file `failed` with that reason and is not retried. A crash or an extract service that does not
 *    answer fails the attempt, and PLT-02 retries it (3 attempts; the last one marks the file `failed`,
 *    `convert_error`).
 *    KB-1: an image is not converted. Its bytes must be the type it was uploaded as (`convert_error` otherwise), and
 *    its text is one line naming the image (`imageText`: name, type, pixels, size) and the description its uploader
 *    typed, both read in the job's last transaction (a rename or description during the job is not lost); the
 *    secret check of step 3 runs on that text there.
 * 3. DRD-9: a line of the Markdown that looks like a secret is hidden (hidden-lines.ts), and the file's notes name it. Too
 *    many of them, or one in an organisation that wants no such file, refuse it (`refused`, the rule and the line, never the
 *    value), and nothing of it is searchable.
 *    DSI-6: then the personal data the converter found (kinds and counts, personal-data/file.ts) meets the
 *    organisation's policy (personal-data/policy.ts). A kind it refuses refuses the file and deletes its bytes; one it
 *    asks about holds the file (`held`: nobody reads or finds it) until a person decides, or refuses it where nobody
 *    is there to ask; one it masks, or a person chose to hide, is hidden: the file without the values takes the
 *    original's place in the store, the original is deleted at once, and the new file is converted from the start.
 *    SRC-15: a file with a label that says not to copy it is `refused` before its bytes are read, with all that is here of it.
 *    The label can stand in the bytes: those are read then, and go at once (labels/contents.ts).
 * 4. The Markdown is chunked by headings (`chunker.ts`) and, in one transaction, the file's chunks are replaced by
 *    this version's, with what people confirmed about its pictures (DRD-8, pictures/), the version keeps its reading
 *    report, its converter's version (DRD-1, reading-report.ts) and its pictures, the
 *    file becomes `ready`, and versions above KNOWLEDGE_VERSIONS_KEPT are removed (the oldest first, never version 1
 *    or the current one; their objects go through PLT-17's `delete`).
 *    DRD-5: a PDF with scanned pages, and every image, keeps its pages (page-store.ts). The ones without text are read by
 *    `knowledge.recognise` (recognise-job.ts), queued here; what was read of this version before is part of its text and
 *    of the checks of step 3.
 *
 * DRD-12: a long PDF, Word file or text is read part by part (long-files.ts). Its parts wait in `knowledge_parts` until the
 * last one is there; a run that stopped is followed by one that goes on, and one that takes LONG_RUN_MS queues the next. Until
 * step 4 the version before is searched.
 *
 * DRD-13: a locked file ends `failed` with the reason (`needs_password`, `wrong_password`, `rights_protected`). When a
 * person entered its password, `passwords.ts` calls this handler with it, in memory and without a job.
 *
 * At most KNOWLEDGE_INGEST_CONCURRENCY conversions run at a time per instance; more wait here for a place. A file a sync
 * copied (SRC-5) has the same job under the name `knowledge.ingest_synced`, which gets a place when nobody else waits. Logs hold
 * ids, counts, reason codes and the codes of the reading notes, never a note's places, a file name or its text; each
 * note's code counts once a file in `knowledge_reading_notes_total`; `refused` and `failed` are audited
 * (`specs.knowledge.file_refused`, `specs.knowledge.file_failed`, actor `system`).
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_LOCKED_REASONS, type KnowledgeLeftOut, type KnowledgeReadingNote } from '@nexgile/platform-client'
import { isKnowledgeRecordingType, type KnowledgeRecordingReason } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { knowledgeImageLine } from '@nexgile/platform-client/schemas/knowledge-text'
import { findPersonalData, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import type { AuditSink } from '../audit/sink.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { extentOf, storeExtent } from './added.ts'
import { hasAttached } from './attached-files.ts'
import { withChunkPages } from './chunk-pages.ts'
import { breakTags, chunkMarkdown, type Chunk } from './chunker.ts'
import { MiB, type KnowledgeConfig } from './config.ts'
import { compareAgain, forgetCopies } from './copies/compare-job.ts'
import { OriginalAway, readOriginal, type ChangedOriginal, type Originals } from './originals.ts'
import { forgetOwnWords, readOwnWords } from './own-words.ts'
import { keepVectors, vectorsOfSameText } from './embed/keep.ts'
import type { FilePicture } from '@nexgile/file-readers/pictures'
import { CannotHide, ExtractError, type ExtractFailure, type ExtractResult, type KnowledgeExtractor } from './extractor.ts'
import { lockKnowledge, lockKnowledgeOf } from './files.ts'
import { hiddenOfPages, IMAGE_PAGE, ownPages, recognisedText, reportOfPages, textOfPages, textsOfPages, wordsOf, type OwnPage } from './file-pages.ts'
import type { HiddenLines } from './hidden-lines.ts'
import { findingOf, hideInFile, keptPart, recordHidden, refusesSecretFiles, secretIn, secretInTyped, SecretsRefused, tooManyHidden } from './hide-secrets.ts'
import { humanBytes, imageInfo, type ImageInfo } from '@nexgile/file-readers/image-info'
import { takeContents } from './labels/contents.ts'
import { mustNotBeHere, storeInsideLabels } from './labels/found.ts'
import { labelsInside, type InsideLabel } from './labels/inside.ts'
import { LABEL_RULE } from './labels/read.ts'
import { readChunks, readingContext, storeLanguages } from './languages.ts'
import { leaveOutFor, wordsIn } from './left-out/leave-out.ts'
import { isReadInParts, readInParts, storedLimit, type LongFileSettings } from './long-files.ts'
import { isKnowledgeImageType, versionsToPrune } from './limits.ts'
import { ownerRefOf } from './object-ref.ts'
import { droppedCorrections, hasCorrections, pagesOf, savePages } from './page-store.ts'
import { forgetParts, keepParts, partsKept } from './part-store.ts'
import { addFindings, countsOf, judgePersonalData, lookedFor, parseDecision, parseFindings, type PersonalDataDecision, personalDataOn, personalDataPolicy, reasonsOf } from './personal-data/policy.ts'
import { hideInQuotes, refuseVersion, removeEarlierUndecided, setPersonalData } from './personal-data/store.ts'
import { isTranscribed, releaseRecordings } from './recordings/store.ts'
import { createPurgeHandler } from './purge.ts'
import { enqueueAttachments, enqueueIngest, enqueueRecognise, enqueueTranscribe, INGEST_JOB, INGEST_MAX_ATTEMPTS, PURGE_JOB, SYNC_INGEST_JOB } from './queue.ts'
import { confirmedDescriptions, markInText, storePictures } from './pictures/store.ts'
import { describePages, withDescriptions, type ConfirmedDescription } from './pictures/text.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from './reading-report.ts'
import { refuseForSecret, type SecretFinding } from './refuse.ts'
import { provenVersions } from './proofs.ts'
import { storeReadingReport } from './report-store.ts'
import { forgetEarlier } from './threads/store.ts'
import { keepText, replacedDue, sourcesDue, tellChanged } from './version-texts.ts'

export { readAll } from './bytes.ts'

/** While the kill switch is off, a file waits this long before the job looks again. */
export const SWITCH_OFF_WAIT_MS = 10 * 60_000

/** SRC-11: a new file whose source keeps asking for time is `source_unavailable` after this long, as a sync gives up then. */
export const SOURCE_WAITS_MS = 8 * 3_600_000

/** Chunks per insert statement. */
const INSERT_BATCH = 400

export interface IngestMetrics {
  ingest: Pick<Counter, 'inc'>
  seconds: Pick<Histogram, 'observe'>
  /** DRD-1: the notes of the reading reports, each code once a file. */
  notes: Pick<Counter, 'inc'>
}

export interface IngestDeps {
  objects: Pick<ObjectsService, 'read' | 'delete' | 'purge' | 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>
  /** SRC-11: reads what is stored at its source only; absent: such a file cannot be read. */
  originals?: Originals
  extractor: KnowledgeExtractor
  config: Pick<KnowledgeConfig, 'fileMaxBytes' | 'versionsKept' | 'ingestConcurrency'>
  /** The kill switch `specs.knowledge` for the organisation. */
  enabled(orgId: string): boolean
  /** DRD-5: the kill switch `specs.knowledge_scans` and KNOWLEDGE_OCR_MAX_PAGES; absent: scanned pages are not read. */
  scans?: ScanSettings
  /** DRD-12: how long files are read; absent: every file is read as a whole. */
  long?: LongFileSettings
  auditSink?: AuditSink
  /** Counts a job that a new version's activity enqueued. */
  onActivityJob?: (subscriber: string) => void
  metrics?: IngestMetrics
}

export interface ScanSettings {
  enabled(orgId: string): boolean
  /** Scanned pages of one file that are read. */
  maxPages: number
}

/** `continues`: a run queued the next one, which reads the rest of a long file. */
export type IngestOutcome = 'ready' | 'held' | 'refused' | 'failed' | 'skipped' | 'waiting' | 'continues'

interface VersionRow {
  status: string
  currentVersion: number
  /** Null for a version whose bytes are at its source (SRC-11), or gone (refused for its personal data). */
  objectId: string | null
  isAtSource: boolean
  contentType: string
  sizeBytes: number
  name: string
  description: string | null
  uploadedBy: string | null
  personalData: string | null
  personalDataFound: unknown
  personalDataDecision: unknown
  /** Whether a person is there to ask about personal data. */
  personalDataAsk: boolean
  uploadedAt: Date
  /** SRC-15: a label says that nothing of it is kept here. */
  noCopy: boolean
}

/** A file that was read, and whether nothing was found that the policy looks for. */
interface ReadFile extends ExtractResult {
  clear: boolean
  hidden: HiddenLines[]
}

/** The converter's findings with those of the scanned pages that were read before; null when the converter did not look. */
export function withRecognised(found: readonly PersonalDataFinding[] | undefined, recognised: string): PersonalDataFinding[] | null {
  return found ? addFindings(found, findPersonalData(recognised)) : null
}

/** Deleted, or a newer version, while its values were hidden. */
class FileChanged extends Error {}

const IMAGE_KIND: Readonly<Record<string, string>> = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/gif': 'GIF', 'image/webp': 'WebP' }

/** KB-1: what the ingest job knows of an image's bytes: they are the type it was uploaded as, and their size. */
export interface CheckedImage {
  info: ImageInfo
  sizeBytes: number
}

/**
 * KB-1: the image's bytes checked against its type, or `convert_error`. So is one whose header gives no size: the whole
 * file is here, so it is damaged, and neither a browser nor a model shows it.
 */
export function checkImage(bytes: Uint8Array, contentType: string): CheckedImage {
  const info = imageInfo(bytes)
  if (!info || info.contentType !== contentType || !info.width || !info.height) throw new ExtractError('convert_error')
  return { info, sizeBytes: bytes.byteLength }
}

/**
 * KB-1: the text of an image, which has none of its own: a line naming it (type, pixels, size),
 * then its description.
 */
export function imageText(image: CheckedImage, name: string, description: string | null): string {
  const { info } = image
  const line = knowledgeImageLine(name, `${IMAGE_KIND[info.contentType] ?? info.contentType}, ${info.width} × ${info.height} pixels, ${humanBytes(image.sizeBytes)}`)
  return description ? `${line}\n\n${description}` : line
}

async function loadVersion(tx: OrgTx, fileId: string, version: number): Promise<VersionRow | null> {
  const rows = await tx.named('knowledge.ingest.load')<Omit<VersionRow, 'noCopy'>>`
    select f.status, f.current_version as "currentVersion", v.object_id as "objectId", v.original_ref is not null as "isAtSource", v.content_type as "contentType",
      v.size_bytes::float8 as "sizeBytes", f.name, f.description, v.uploaded_by as "uploadedBy", v.personal_data as "personalData", v.personal_data_found as "personalDataFound",
      v.personal_data_decision as "personalDataDecision", v.personal_data_ask as "personalDataAsk", v.uploaded_at as "uploadedAt"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = ${version}
    where f.id = ${fileId} and f.org_id = ${tx.orgId}`
  return rows[0] ? { ...rows[0], noCopy: rows[0].status === 'processing' && (await mustNotBeHere(tx, fileId)) } : null
}

/**
 * Locks the file and answers where it is now (a move during the conversion is not lost: its chunks go where the file
 * is), or null when it is no longer `processing` at `version`, or is a note written in the editor
 * (KB-3: once a note has a document, `knowledge.document_index` indexes it from the document, so a conversion of its
 * last stored version, still running when the note was first opened, must not replace that text).
 */
async function stillProcessing(tx: OrgTx, fileId: string, version: number): Promise<{ projectId: string | null } | null> {
  const rows = await tx.named('knowledge.ingest.lock')<{ status: string; currentVersion: number; documentId: string | null; projectId: string | null }>`
    select status, current_version as "currentVersion", document_id as "documentId", project_id as "projectId" from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} for no key update`
  const row = rows[0]
  return row?.status === 'processing' && row.currentVersion === version && row.documentId === null ? { projectId: row.projectId } : null
}

/**
 * Replaces the file's chunks with `chunks` of `version` (in the caller's transaction), with `TAG_BREAK`s written in and
 * each read in its language (LNG-2, languages.ts); the file keeps the languages found. A passage whose text did not
 * change keeps its vector (LNG-1.2, embed/keep.ts); the job `knowledge.embed` computes the others. The job
 * `knowledge.compare` looks for files that say nearly the same (REG-2), and the file says anew whether it is a draft (REG-3).
 */
export async function replaceChunks(tx: OrgTx, input: { fileId: string; version: number; projectId: string | null; chunks: readonly Chunk[]; leftOut?: readonly KnowledgeLeftOut[] }): Promise<void> {
  const stored = input.chunks.map((c) => ({ headingText: breakTags(c.headingText), text: breakTags(c.text) }))
  const vectors = await vectorsOfSameText(tx, input.fileId, stored)
  await keepText(tx, input)
  await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${input.fileId} and org_id = ${tx.orgId}`
  const ctx = await readingContext(tx, input.fileId)
  const { readings, languages } = readChunks(stored, ctx)
  for (let i = 0; i < input.chunks.length; i += INSERT_BATCH) {
    // An object, as Bun binds it to jsonb (an array would be bound as a PostgreSQL array).
    const batch = input.chunks.slice(i, i + INSERT_BATCH).map((c, at) => {
      const { configs, words } = readings[i + at]!
      const leftOut = wordsIn(`${c.headingText}\n${c.text}`, input.leftOut ?? [])
      return { ordinal: c.ordinal, heading_path: c.headingPath, heading_text: stored[i + at]!.headingText, text: stored[i + at]!.text, configs, words: words?.text ?? null, runs: words?.runs ?? null, page: c.page ?? null, page_starts: c.pageStarts ?? null, left_out: leftOut.length > 0 ? leftOut : null }
    })
    await tx.named('knowledge.chunks.insert')`
      insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text, search_configs, search_words, page, page_starts, left_out)
      select ${tx.orgId}, ${input.fileId}, ${input.version}, ${input.projectId}, r.ordinal,
        array(select jsonb_array_elements_text(r.heading_path)), r.heading_text, r.text, c.configs,
        case when r.words is not null then coalesce(r.runs, '')::tsvector || search_words(c.configs, r.words) end, r.page,
        case when jsonb_typeof(r.page_starts) = 'array' then array(select n::int from jsonb_array_elements_text(r.page_starts) with ordinality as x(n, i) order by i) end, nullif(r.left_out, 'null'::jsonb)
      from jsonb_to_recordset((${{ rows: batch }}::jsonb) -> 'rows')
        as r(ordinal int, heading_path jsonb, heading_text text, text text, configs jsonb, words text, runs text, page int, page_starts jsonb, left_out jsonb)
      cross join lateral (select array(select jsonb_array_elements_text(r.configs)) as configs) c`
  }
  // SRC-11: all that is kept of a file whose bytes are at its source
  const textBytes = stored.reduce((n, c) => n + Buffer.byteLength(c.headingText) + Buffer.byteLength(c.text), 0)
  await tx.named('knowledge.versions.text_bytes')`
    update knowledge_versions set text_bytes = ${textBytes} where file_id = ${input.fileId} and version = ${input.version} and org_id = ${tx.orgId} and original_ref is not null`
  await storeLanguages(tx, input.fileId, languages, ctx.org, readings)
  await keepVectors(tx, input.fileId, vectors)
  await compareAgain(tx, input.fileId)
  await readOwnWords(tx, input.fileId)
  await sourcesDue(tx, [input.fileId])
}

/**
 * SRC-16: makes `text` what the file says to agents, to the search and to quotes: what speaks to an AI and what nobody sees is
 * left out of it (left-out/) and kept beside it for people. `pages`: the text of each page, for a file that has some.
 */
export async function storeText(tx: OrgTx, at: { fileId: string; version: number; projectId: string | null }, text: string, pages: readonly string[] = []): Promise<{ chunks: number; notes: KnowledgeReadingNote[] }> {
  const left = leaveOutFor(tx.orgId, text)
  const chunks = withChunkPages(chunkMarkdown(left.text), pages)
  await replaceChunks(tx, { fileId: at.fileId, version: at.version, projectId: at.projectId, chunks, leftOut: left.words })
  return { chunks: chunks.length, notes: left.notes }
}

/** Whether the text holds personal data that the policy looks for and that nobody decided about in this version. */
export async function isUnsettled(tx: OrgTx, at: { fileId: string; version: number }, text: string): Promise<boolean> {
  if (!personalDataOn(tx.orgId) || lookedFor(await personalDataPolicy(tx), findPersonalData(text)).length === 0) return false
  const [row] = await tx.named('knowledge.ingest.settled')<{ state: string | null }>`
    select personal_data as state from knowledge_versions where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  return row?.state !== 'kept' && row?.state !== 'listed'
}

/** What is known of the pictures of a file, to write it into the text of its pages (DRD-8). */
export interface Described {
  pictures: ReadonlyArray<Pick<FilePicture, 'key' | 'number'>>
  confirmed: ReadonlyMap<string, ConfirmedDescription>
}

/**
 * DRD-5: keeps the pages of a version that was converted, queues the job that reads the scanned ones, and answers the
 * file's text and report with what was read before. `own` and `report` are the converter's, and all there is while the
 * kill switch is off and nothing was read. While pages wait, what was read before is left out when it holds personal data the
 * policy looks for: that is settled after the last page.
 */
export async function withPages(
  tx: OrgTx,
  scans: ScanSettings | undefined,
  at: { fileId: string; version: number; contentType: string },
  read: { own: string; report: KnowledgeReadingNote[]; pages: readonly OwnPage[]; described?: Described },
): Promise<{ text: string; pages: string[]; report: KnowledgeReadingNote[]; recognised: string; hidden: HiddenLines[]; waits: boolean }> {
  const kept = await savePages(tx, at, read.pages, scans?.maxPages ?? 0)
  const pages = read.described ? describePages(kept, read.described.pictures, read.described.confirmed) : kept
  const isOn = scans?.enabled(tx.orgId) ?? false
  const waits = pages.some((p) => p.state === 'waiting')
  if (isOn && waits) await enqueueRecognise(tx, at)
  const recognised = recognisedText(pages)
  const isOpen = waits && (await isUnsettled(tx, at, recognised))
  const known = isOn || pages.some((p) => wordsOf(p) !== null)
  return {
    text: isOpen ? read.own : textOfPages(read.own, at.contentType, pages),
    pages: textsOfPages(pages),
    report: known && pages.length > 0 && !isOpen ? reportOfPages(read.report, at.contentType, pages, await droppedCorrections(tx, at)) : read.report,
    recognised,
    hidden: hiddenOfPages(pages),
    waits: isOn && waits,
  }
}

/** Removes versions above the kept count (never 1 or the current one) and their objects; returns how many. */
export async function pruneVersions(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, fileId: string, current: number, kept: number): Promise<number> {
  const rows = await tx.named('knowledge.versions.list')<{ version: number; objectId: string | null }>`
    select version, object_id as "objectId" from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId}`
  // JSY-5: a version that proves something taken over into a document's history stays, and does not count
  const proven = await provenVersions(tx, fileId)
  const drop = new Set(versionsToPrune(rows.map((r) => r.version).filter((v) => !proven.has(v) || v === current), current, kept))
  if (drop.size === 0) return 0
  for (const r of rows) {
    if (!drop.has(r.version)) continue
    // their bytes go with the job `storage.delete`, as the version's own
    await releaseRecordings(tx, objects, fileId, r.version)
    await tx.named('knowledge.versions.delete')`delete from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${r.version}`
    if (r.objectId) await objects.delete(tx, tx.orgId, r.objectId)
  }
  return drop.size
}

/**
 * What a conversion of a version gave, in the caller's transaction, which has locked the file: its chunks, its reading
 * report, which says when speech models wrote the text down (DRD-14), its pictures, with the descriptions that a person
 * confirmed in their places (DRD-8), and its pages when some are scans (DRD-5). Throws `SecretsRefused` when too much of it was hidden (DRD-9).
 */
export async function storeConversion(
  tx: OrgTx,
  at: { fileId: string; version: number; projectId: string | null; contentType: string },
  read: Pick<ExtractResult, 'markdown' | 'report' | 'converterVersion' | 'pictures' | 'filePages'> & { hidden: readonly HiddenLines[] },
  scans: ScanSettings | undefined,
): Promise<{ chars: number; chunks: number; described: number; report: KnowledgeReadingNote[]; recognised: string }> {
  const pictures = read.pictures ?? []
  const confirmed = pictures.length > 0 ? await confirmedDescriptions(tx, at.fileId) : new Map<string, ConfirmedDescription>()
  const own = withDescriptions(read, confirmed)
  const isScanned = read.filePages !== undefined && (read.filePages.scanned.length > 0 || (await hasCorrections(tx, at)))
  const whole = await withPages(tx, scans, at, { own: own.markdown, report: own.report, pages: isScanned ? ownPages(read.markdown, read.filePages!, read.hidden) : [], described: { pictures, confirmed } })
  const tooMany = tooManyHidden(whole.text, isScanned ? whole.hidden : read.hidden, !whole.waits)
  if (tooMany) throw new SecretsRefused(tooMany)
  const pages = isScanned || !read.filePages ? whole.pages : ownPages(read.markdown, read.filePages).map((p) => p.text)
  const { chunks, notes } = await storeText(tx, at, whole.text, pages)
  const report: KnowledgeReadingNote[] = [...whole.report, ...notes]
  if (await isTranscribed(tx, at)) report.push({ code: 'transcribed', count: 1, places: [] })
  await storeReadingReport(tx, { fileId: at.fileId, version: at.version, report, converterVersion: read.converterVersion })
  await storeExtent(tx, at, extentOf({ markdown: read.markdown, contentType: at.contentType, pages: read.filePages?.starts.length }))
  await storePictures(tx, at, pictures)
  await markInText(tx, at.fileId, own.keys)
  return { chars: whole.text.length, chunks, described: own.keys.length, report, recognised: whole.recognised }
}

/** The version cannot be read: the file is `failed` with the reason, and nothing of it is found. The caller locked the file. */
export async function failVersion(tx: OrgTx, audit: Pick<AuditSink, 'record'> | undefined, at: { fileId: string; version: number }, reason: ExtractFailure | 'source_unavailable' | KnowledgeRecordingReason, job: string): Promise<void> {
  await keepText(tx, at)
  await replacedDue(tx, [at.fileId])
  await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${at.fileId} and org_id = ${tx.orgId}`
  await forgetCopies(tx, at.fileId)
  await forgetOwnWords(tx, at.fileId)
  await tx.named('knowledge.ingest.failed')`
    update knowledge_files set status = 'failed', failed_reason = ${reason}, refused_reason = null, updated_at = now() where id = ${at.fileId} and org_id = ${tx.orgId}`
  await audit?.record(
    { action: 'specs.knowledge.file_failed', orgId: tx.orgId, actor: { type: 'system', id: job }, target: { type: 'knowledge_file', id: at.fileId }, outcome: 'success', details: { version: at.version, reason } },
    tx,
  )
}

function parsePayload(payload: Record<string, unknown>): { fileId: string; version: number } {
  const fileId = payload.fileId
  const version = payload.version
  if (typeof fileId !== 'string' || typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new TypeError(`${INGEST_JOB}: payload needs fileId and version`)
  return { fileId, version }
}

/** Where conversions wait for a place (one instance's uploads, DRD-1's files read again and SRC-5's synced files). */
export interface ConversionPlaces {
  /**
   * Resolves when there is a place; call the answer to give it back. `last`: only when nobody else waits for one.
   * `large`: a file so large (LARGE_FILE_BYTES) that an instance has the memory for one of them at a time.
   */
  take(opts?: { last?: boolean | undefined; large?: boolean | undefined }): Promise<() => void>
}

/** Above this, a file's bytes and the converter that reads them take a good part of an instance's memory. */
export const LARGE_FILE_BYTES = 50 * MiB

/** `ingestConcurrency` places per instance, one of them for a large file. */
export function conversionPlaces(count: () => number): ConversionPlaces {
  const [all, large] = [semaphore(count), semaphore(() => 1)]
  return {
    async take({ last, large: isLarge } = {}) {
      const free = isLarge ? await large.take(last) : null
      const release = await all.take(last)
      return () => {
        release()
        free?.()
      }
    },
  }
}

function semaphore(count: () => number): { take(isLast?: boolean): Promise<() => void> } {
  let used = 0
  const waiting: Array<() => void> = []
  const last: Array<() => void> = []
  return {
    async take(isLast = false): Promise<() => void> {
      if (used >= count()) await new Promise<void>((resolve) => (isLast ? last : waiting).push(resolve))
      else used++
      let given = false
      return () => {
        if (given) return
        given = true
        const next = waiting.shift() ?? last.shift()
        if (next) next()
        else used--
      }
    },
  }
}

export type IngestContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'attempt' | 'maxAttempts' | 'now'>

/** DRD-12: the parts of a long file are kept each time this passed, and a run ends after LONG_RUN_MS. */
export const KEEP_PARTS_EVERY_MS = 5_000
export const LONG_RUN_MS = 60_000

/** `synced` (SRC-5): the handler of the files a sync copied, which let every other conversion go first. */
export function createIngestHandler(deps: IngestDeps | (() => IngestDeps), places?: ConversionPlaces, opts: { synced?: boolean; keepEveryMs?: number; runMs?: number } = {}) {
  const get = typeof deps === 'function' ? deps : () => deps
  const { keepEveryMs = KEEP_PARTS_EVERY_MS, runMs = LONG_RUN_MS } = opts
  const slots = places ?? conversionPlaces(() => get().config.ingestConcurrency)

  return async function ingest(payload: Record<string, unknown>, ctx: IngestContext, given: { password?: string } = {}): Promise<IngestOutcome> {
    const d = get()
    if (!ctx.orgId) throw new TypeError(`${INGEST_JOB}: the job has no organisation`)
    const orgId = ctx.orgId
    const db: Db = ctx.db
    const { fileId, version } = parsePayload(payload)
    const row = await db.withOrg(orgId, (tx) => loadVersion(tx, fileId, version), { name: 'knowledge.ingest.load', files: 'platform' })
    if (!row || row.status !== 'processing' || row.currentVersion !== version) {
      ctx.log.debug('Knowledge ingest skipped', { event: 'knowledge.ingest_skipped', file_id: fileId, version, status: row?.status ?? 'missing' })
      return 'skipped'
    }
    if (!d.enabled(orgId)) {
      const at = ctx.now().getTime() + SWITCH_OFF_WAIT_MS
      await db.withOrg(orgId, (tx) => enqueueIngest(tx, { orgId, fileId, version, suffix: `wait-${Math.floor(at / SWITCH_OFF_WAIT_MS)}`, runAt: new Date(at), synced: opts.synced }), { name: 'knowledge.ingest.wait', files: 'platform' })
      ctx.log.info('Knowledge ingest waits for the kill switch', { event: 'knowledge.ingest_waiting', file_id: fileId, version })
      return 'waiting'
    }

    // DRD-14: a recorded meeting is written down first; its transcript then comes here in the same version
    if (isKnowledgeRecordingType(row.contentType)) {
      await db.withOrg(orgId, (tx) => enqueueTranscribe(tx, { fileId, version }), { name: 'knowledge.ingest.transcribe', files: 'platform' })
      return 'waiting'
    }

    const policy = personalDataOn(orgId) ? await db.withOrg(orgId, (tx) => personalDataPolicy(tx), { name: 'knowledge.ingest.policy', files: 'platform' }) : null
    const refuseSecrets = await db.withOrg(orgId, refusesSecretFiles, { name: 'knowledge.ingest.secrets', files: 'platform' })
    const release = await slots.take({ last: opts.synced, large: row.sizeBytes > LARGE_FILE_BYTES })
    const started = performance.now()
    let inside: InsideLabel[] = []
    const told = { audit: d.auditSink, ...(d.onActivityJob ? { onActivityJob: d.onActivityJob } : {}) }
    try {
      ctx.log.info('Knowledge ingest started', { event: 'knowledge.ingest_started', file_id: fileId, version, content_type: row.contentType, attempt: ctx.attempt })
      if (row.noCopy) return await finishNotCopied()
      let read: ReadFile | IngestOutcome
      try {
        const bytes = await readOriginal(d, db, { orgId, fileId, version, objectId: row.isAtSource ? null : (row.objectId ?? '') }, { maxBytes: storedLimit(d), size: row.sizeBytes, signal: ctx.signal, onChanged })
        if (await storeLabels(bytes)) return await finishNotCopied()
        if (isKnowledgeImageType(row.contentType)) return await finishImage(checkImage(bytes, row.contentType))
        read = await readChecked(bytes)
      } catch (err) {
        if (err instanceof ExtractError) return await finishFailed(err.reason)
        if (err instanceof OriginalAway) {
          if (err.until && ctx.now().getTime() - row.uploadedAt.getTime() < SOURCE_WAITS_MS) return await waitForSource(err.until)
          // it will not come by asking again: the next sync finds the new version, or that there is none
          if (err.problem !== 'unavailable' || ctx.attempt >= Math.min(ctx.maxAttempts, INGEST_MAX_ATTEMPTS)) return await finishFailed('source_unavailable')
        }
        // A crash or an extract service that does not answer: PLT-02 retries; the last attempt fails the file.
        if (ctx.attempt >= Math.min(ctx.maxAttempts, INGEST_MAX_ATTEMPTS)) {
          ctx.log.warn('Knowledge ingest gave up after its last attempt', { event: 'knowledge.ingest_gave_up', file_id: fileId, version, error: err instanceof Error ? err.name : 'error' })
          // DRD-13: a password that no converter took is asked for again
          return await finishFailed(given.password === undefined ? 'convert_error' : 'needs_password')
        }
        throw err
      }
      if (typeof read === 'string') return read
      const converted = read
      const done = await db.withOrg(
        orgId,
        async (tx) => {
          const now = await settle(tx)
          if (!now) return null
          await recordHidden(tx, d.auditSink, { fileId, version }, converted.hidden, INGEST_JOB)
          await storeInsideLabels(tx, fileId, inside)
          const stored = await storeConversion(tx, { fileId, version, projectId: now.projectId, contentType: row.contentType }, converted, d.scans)
          if (converted.clear) await setPersonalData(tx, { fileId, version }, { state: 'clear', found: [] })
          await tx.named('knowledge.ingest.ready')`
            update knowledge_files set status = 'ready', failed_reason = null, refused_reason = null, updated_at = now() where id = ${fileId} and org_id = ${orgId}`
          await tellChanged(tx, told, { fileId, version, contentType: row.contentType })
          // DRD-11: what is attached to an email or a PDF becomes files of their own
          if (hasAttached(row.contentType, stored.report)) await enqueueAttachments(tx, { fileId, version })
          return { ...stored, pruned: await pruneVersions(tx, d.objects, fileId, version, d.config.versionsKept) }
        },
        { name: 'knowledge.ingest.ready', files: 'platform' },
      ).catch((err: unknown) => {
        if (err instanceof SecretsRefused) return err.finding
        throw err
      })
      if (!done) return 'skipped'
      if ('rule' in done) return await finishSecret(done, converted.markdown.length)
      const { report } = done
      for (const note of report) d.metrics?.notes.inc({ code: note.code })
      return finished('ready', { chars: done.chars, chunks: done.chunks, pruned: done.pruned, ...(report.length > 0 ? { reading_notes: report.map((n) => n.code) } : {}) })
    } finally {
      release()
    }

    /**
     * SRC-15: the labels that these bytes carry; whether one of them says not to copy the file. An earlier version of which the
     * text is still here keeps its labels too, until this one's text takes its place (`settle`).
     */
    async function storeLabels(bytes: Uint8Array): Promise<boolean> {
      inside = labelsInside(bytes, row!.contentType)
      return db.withOrg(orgId, async (tx) => ((await stillProcessing(tx, fileId, version)) ? (await storeInsideLabels(tx, fileId, inside, { whileOthersHaveText: true })).noCopy : false), { name: 'knowledge.ingest.labels', files: 'platform' })
    }

    async function finishNotCopied(): Promise<IngestOutcome> {
      const gone = await db.withOrg(
        orgId,
        async (tx) => {
          await lockKnowledge(tx)
          return (await stillProcessing(tx, fileId, version)) ? takeContents(tx, { objects: d.objects, audit: d.auditSink }, fileId, ctx.now()) : null
        },
        { name: 'knowledge.ingest.not_copied', files: 'platform' },
      )
      if (!gone) return 'skipped'
      for (const id of gone) await d.objects.purge(orgId, id)
      return finished('refused', { rule: LABEL_RULE, chars: 0, chunks: 0 })
    }

    /** SRC-11: the source asked for time, so nothing is asked of it before then; no try of this job is lost. */
    async function waitForSource(until: Date): Promise<IngestOutcome> {
      await db.withOrg(orgId, (tx) => enqueueIngest(tx, { orgId, fileId, version, suffix: `source-${until.getTime()}`, runAt: until, synced: opts.synced }), { name: 'knowledge.ingest.wait_source', files: 'platform' })
      ctx.log.info('Knowledge ingest waits for the source', { event: 'knowledge.ingest_waiting', file_id: fileId, version })
      return 'waiting'
    }

    /** SRC-11: the original changed since the sync named it. Its text is not stored yet, so the version is what it is now. */
    async function onChanged(now: ChangedOriginal): Promise<void> {
      await db.withOrg(
        orgId,
        (tx) => tx.named('knowledge.ingest.changed')`
          update knowledge_versions v set sha256 = ${now.sha256}, sent_sha256 = null, size_bytes = ${now.sizeBytes}, source_version = ${now.version}::text, source_modified_at = ${now.modifiedAt}::timestamptz
          from knowledge_files f
          where v.file_id = ${fileId} and v.version = ${version} and v.org_id = ${orgId} and v.original_ref is not null and f.id = v.file_id and f.org_id = v.org_id and f.status = 'processing' and f.current_version = v.version`,
        { name: 'knowledge.ingest.changed', files: 'platform' },
      )
    }

    /** Before the transaction that ends the ingest: null when the file is no longer this run's. What was kept of its parts goes. */
    async function settle(tx: OrgTx): Promise<{ projectId: string | null } | null> {
      const now = await stillProcessing(tx, fileId, version)
      if (!now) return null
      await forgetParts(tx, fileId)
      // SRC-13: of a thread from a chat no earlier version stays
      await forgetEarlier(tx, d.objects, { fileId, version })
      return now
    }

    /**
     * DRD-12: the file as the converter reads it. A long one is read part by part: what is there is kept in the database, so
     * that the next run goes on after it, and after `runMs` this one makes room for others. The parts of a locked file stay in
     * memory, as its password does.
     */
    async function convert(bytes: Uint8Array): Promise<ExtractResult | IngestOutcome> {
      const { contentType } = row!
      if (!isReadInParts(d.long, orgId, contentType)) return d.extractor.extract(bytes, contentType, { signal: ctx.signal, ...given })
      const { maxChars } = d.long
      if (given.password !== undefined) return readInParts(d.extractor, bytes, contentType, { maxChars, signal: ctx.signal, ...given })
      const kept = await db.withOrg(orgId, (tx) => partsKept(tx, { fileId, version }), { name: 'knowledge.ingest.parts', files: 'platform' })
      let [count, at] = [kept?.parts.length ?? 0, performance.now()]
      return readInParts<IngestOutcome>(d.extractor, bytes, contentType, {
        maxChars,
        signal: ctx.signal,
        kept,
        async outdated() {
          await db.withOrg(orgId, (tx) => forgetParts(tx, fileId), { name: 'knowledge.ingest.outdated', files: 'platform' })
          count = 0
        },
        async between(start, parts) {
          const now = performance.now()
          if (now - at < keepEveryMs) return null
          at = now
          const isOver = now - started >= runMs
          // DRD-9: what is kept has no secret in it; the parts of this run stay as they are, to be looked at together
          const next = parts.slice(count).map(keptPart)
          const secret = next.find((p) => p.refuse)?.refuse
          if (secret) return finishSecret(secret, 0)
          const isOurs = await db.withOrg(
            orgId,
            async (tx) => {
              if (!(await stillProcessing(tx, fileId, version))) return false
              await keepParts(tx, { fileId, version }, start, next.map((p) => p.part))
              if (isOver) await enqueueIngest(tx, { orgId, fileId, version, suffix: `part-${parts.length + 1}-${Bun.randomUUIDv7()}`, synced: opts.synced })
              return true
            },
            { name: 'knowledge.ingest.keep_parts', files: 'platform' },
          )
          if (!isOurs) return 'skipped'
          count = parts.length
          if (!isOver) return null
          ctx.log.info('Knowledge ingest goes on in the next run', { event: 'knowledge.ingest_continues', file_id: fileId, version, parts: count, total: start.total })
          return 'continues'
        },
      })
    }

    /**
     * The file's text once nothing speaks against storing it, or what the file came to instead. A file whose values
     * are hidden on the way is stored without them and read again from the start.
     */
    async function readChecked(original: Uint8Array): Promise<ReadFile | IngestOutcome> {
      let bytes = original
      let decision = parseDecision(row!.personalDataDecision)
      const asked = parseFindings(row!.personalDataFound)
      /** DRD-5: the pages of this version that were read before it was converted again. */
      const before = await db.withOrg(orgId, (tx) => pagesOf(tx, { fileId, version }), { name: 'knowledge.ingest.pages', files: 'platform' })
      /** Hidden in this run, or in one before that stopped later. */
      let hidden = row!.personalData === 'hidden'
      /** A person's wish that could not be carried out on a file that was stored before: it stays as it was. */
      let left = false

      const hide = async (choice: PersonalDataDecision, found: readonly PersonalDataFinding[]): Promise<IngestOutcome | null> => {
        const byPerson = decision !== null
        let next: Uint8Array
        try {
          next = await d.extractor.hide(bytes, row!.contentType, { hide: choice.hide, leaveOut: choice.leaveOut }, { signal: ctx.signal })
        } catch (err) {
          if (!(err instanceof CannotHide || err instanceof ExtractError)) throw err
          return byPerson ? unhidden(found, 'cannot_hide') : finishRefused(found, reasonsOf({ do: 'hide', hide: choice.hide }, found))
        }
        if (!(await storeHidden(next, choice, found))) return 'skipped'
        bytes = next
        hidden = true
        return null
      }
      const unhidden = async (found: readonly PersonalDataFinding[], failure: 'cannot_hide' | 'not_hidden'): Promise<IngestOutcome | null> => {
        if (decision?.from !== 'listed') return finishHeld(found, failure)
        left = true
        await db.withOrg(orgId, (tx) => setPersonalData(tx, { fileId, version }, { state: 'listed', found, decision: { ...decision!, failure } }), { name: 'knowledge.ingest.unhidden', files: 'platform' })
        return null
      }

      if (row!.personalData === 'hide' && decision) {
        const stopped = await hide(decision, asked)
        if (stopped) return stopped
      }
      for (;;) {
        let read: ExtractResult | null = null
        let failed: ExtractError | null = null
        try {
          const converted = await convert(bytes)
          if (typeof converted === 'string') return converted
          read = converted
        } catch (err) {
          if (!(err instanceof ExtractError)) throw err
          failed = err
        }
        const recognised = recognisedText(before)
        const own = read && hideInFile(read)
        const [first] = own?.hidden ?? []
        const secret =
          own?.refuse ??
          (first && refuseSecrets ? findingOf(first) : null) ??
          // a file with scanned pages is counted with them, when it is stored
          (own && !own.read.filePages?.scanned.length ? tooManyHidden(own.read.markdown, own.hidden, true) : null) ??
          secretIn(recognised)
        if (secret) return finishSecret(secret, read?.markdown.length ?? 0)
        const inFile = read ? withRecognised(read.personalData, recognised) : failed!.personalData
        // a kind that is not looked for is in no list and no sentence about the file
        const found = policy && inFile ? lookedFor(policy, inFile) : inFile
        let clear = false
        if (policy && found && !left) {
          const verdict = judgePersonalData(policy, found, { person: row!.personalDataAsk, decision })
          if (verdict.do === 'refuse') return finishRefused(found, reasonsOf(verdict, found))
          // what was to be hidden is still there: a person hears so, and nobody else can decide
          if (hidden && verdict.do !== 'store') {
            const stopped = row!.personalDataAsk ? await unhidden(found, 'not_hidden') : await finishRefused(found, reasonsOf(verdict, found))
            if (stopped) return stopped
          } else if (verdict.do === 'hold') return finishHeld(found, null)
          else if (verdict.do === 'hide') {
            const stopped = await hide({ hide: verdict.hide, leaveOut: [], kept: decision?.kept ?? [], reason: decision?.reason ?? null }, found)
            if (stopped) return stopped
            continue
          }
          clear = !hidden && !left && found.length === 0
        }
        if (failed) return finishFailed(failed.reason, clear)
        return { ...own!.read, clear, hidden: own!.hidden }
      }
    }

    /**
     * DSI-6: the file without the hidden values takes the original's place, in one transaction; the original's bytes are
     * deleted right after it. Earlier versions nobody decided about go too: they may hold the same values. False when
     * the file changed meanwhile.
     */
    async function storeHidden(bytes: Uint8Array, choice: PersonalDataDecision, found: readonly PersonalDataFinding[]): Promise<boolean> {
      if (row!.isAtSource) return keepHidden(choice, found)
      const ref = await d.objects.beginServerUpload({ orgId, class: 'knowledge', contentType: row!.contentType })
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      let gone: string[] = []
      try {
        await d.objects.putServerPart(ref, 1, bytes, bytes.byteLength)
        await d.objects.finishServerUpload(
          { ...ref, partCount: 1, sizeBytes: bytes.byteLength, sha256, fileName: row!.name, contentType: row!.contentType, createdBy: row!.uploadedBy, ownerRef: ownerRefOf(fileId), files: 'platform', lock: lockKnowledgeOf(fileId) },
          async (tx, object) => {
            if (!(await settle(tx))) throw new FileChanged()
            const [before] = await tx.named('knowledge.ingest.original')<{ objectId: string | null }>`
              select object_id as "objectId" from knowledge_versions where file_id = ${fileId} and version = ${version} and org_id = ${orgId}`
            await tx.named('knowledge.ingest.hidden')`
              update knowledge_versions set object_id = ${object.id}, size_bytes = ${bytes.byteLength}, sha256 = ${sha256},
                sent_sha256 = case when personal_data_ask then null else coalesce(sent_sha256, sha256) end
              where file_id = ${fileId} and version = ${version} and org_id = ${orgId}`
            await setPersonalData(tx, { fileId, version }, { state: 'hidden', found, decision: choice })
            await hideInQuotes(tx, fileId, choice, found)
            gone = await removeEarlierUndecided(tx, d.objects, { fileId, version })
            // DRD-14: the recording still says aloud what is hidden in its transcript
            gone.push(...(await releaseRecordings(tx, d.objects, fileId, version)))
            if (before?.objectId) {
              await d.objects.delete(tx, orgId, before.objectId)
              gone.push(before.objectId)
            }
          },
        )
      } catch (err) {
        await d.objects.abortServerUpload(ref).catch(() => undefined)
        if (err instanceof FileChanged) return false
        throw err
      }
      for (const id of gone) await d.objects.purge(orgId, id)
      ctx.log.info('Personal data hidden in a knowledge file', { event: 'knowledge.personal_data_hidden', file_id: fileId, version, kinds: choice.hide, columns_left_out: choice.leaveOut.length, objects_deleted: gone.length })
      return true
    }

    /** SRC-11: as `storeHidden`, of a file whose bytes stay at its source: what is hidden is hidden each time they are read. */
    async function keepHidden(choice: PersonalDataDecision, found: readonly PersonalDataFinding[]): Promise<boolean> {
      const gone = await db.withOrg(
        orgId,
        async (tx) => {
          if (!(await settle(tx))) return null
          await setPersonalData(tx, { fileId, version }, { state: 'hidden', found, decision: choice })
          await hideInQuotes(tx, fileId, choice, found)
          return removeEarlierUndecided(tx, d.objects, { fileId, version })
        },
        { name: 'knowledge.ingest.keep_hidden', files: 'platform' },
      )
      if (!gone) return false
      for (const id of gone) await d.objects.purge(orgId, id)
      ctx.log.info('Personal data hidden in a knowledge file', { event: 'knowledge.personal_data_hidden', file_id: fileId, version, kinds: choice.hide, columns_left_out: choice.leaveOut.length, objects_deleted: gone.length })
      return true
    }

    /** DSI-6: the file waits for a person's decision; an earlier version stays searchable meanwhile. */
    async function finishHeld(found: readonly PersonalDataFinding[], failure: 'cannot_hide' | 'not_hidden' | null): Promise<IngestOutcome> {
      const done = await db.withOrg(
        orgId,
        async (tx) => {
          if (!(await settle(tx))) return false
          await tx.named('knowledge.ingest.held')`
            update knowledge_files set status = 'held', failed_reason = null, refused_reason = null, updated_at = now() where id = ${fileId} and org_id = ${orgId}`
          await setPersonalData(tx, { fileId, version }, { state: 'held', found, decision: failure ? { hide: [], leaveOut: [], kept: [], reason: null, failure } : null, by: null })
          await recordFound(tx, 'held', found)
          return true
        },
        { name: 'knowledge.ingest.hold', files: 'platform' },
      )
      if (!done) return 'skipped'
      return finished('held', { kinds: found.map((f) => f.kind), chars: 0, chunks: 0 })
    }

    /** DSI-6: the policy refuses the file, and its bytes go. The row names what it was refused for. */
    async function finishRefused(found: readonly PersonalDataFinding[], reasons = found): Promise<IngestOutcome> {
      let gone: string[] = []
      const done = await db.withOrg(
        orgId,
        async (tx) => {
          if (!(await settle(tx))) return false
          gone = await refuseVersion(tx, d.objects, { fileId, version }, reasons)
          await recordFound(tx, 'refused', found)
          return true
        },
        { name: 'knowledge.ingest.refuse_personal_data', files: 'platform' },
      )
      if (!done) return 'skipped'
      for (const id of gone) await d.objects.purge(orgId, id)
      return finished('refused', { rule: 'personal_data', kinds: found.map((f) => f.kind), chars: 0, chunks: 0 })
    }

    async function recordFound(tx: OrgTx, state: 'held' | 'refused', found: readonly PersonalDataFinding[]): Promise<void> {
      await d.auditSink?.record(
        { action: 'specs.knowledge.personal_data_found', orgId, actor: { type: 'system', id: INGEST_JOB }, target: { type: 'knowledge_file', id: fileId }, outcome: 'success', details: { version, state, found: countsOf(found) } },
        tx,
      )
    }

    async function finishSecret(finding: SecretFinding, chars: number): Promise<IngestOutcome> {
      const done = await db.withOrg(
        orgId,
        async (tx) => {
          if (!(await settle(tx))) return false
          await refuseForSecret(tx, d.auditSink, { fileId, version }, finding, INGEST_JOB)
          return true
        },
        { name: 'knowledge.ingest.refuse', files: 'platform' },
      )
      if (!done) return 'skipped'
      ctx.log.info('Knowledge file refused by the secret check', { event: 'knowledge.ingest_refused', file_id: fileId, version, ...finding })
      return finished('refused', { chars, chunks: 0 })
    }

    /** KB-1: the image's text from its name and description as they are now, checked for secrets, then indexed. */
    async function finishImage(checked: CheckedImage): Promise<IngestOutcome> {
      const done = await db.withOrg(
        orgId,
        async (tx) => {
          const place = await stillProcessing(tx, fileId, version)
          if (!place) return null
          const [now] = await tx.named('knowledge.ingest.image_text')<{ name: string; description: string | null }>`
            select name, description from knowledge_files where id = ${fileId} and org_id = ${orgId}`
          const { text, report } = await withPages(tx, d.scans, { fileId, version, contentType: row!.contentType }, { own: imageText(checked, now?.name ?? row!.name, now?.description ?? null), report: [], pages: IMAGE_PAGE })
          const secret = secretInTyped(text)
          if (secret) {
            await refuseForSecret(tx, d.auditSink, { fileId, version }, secret, INGEST_JOB)
            return { status: 'refused' as const, chars: text.length, chunks: 0, rule: secret.rule, line: secret.line }
          }
          await storeInsideLabels(tx, fileId, inside)
          const { chunks, notes } = await storeText(tx, { fileId, version, projectId: place.projectId }, text)
          await storeReadingReport(tx, { fileId, version, report: [...report, ...notes], converterVersion: KNOWLEDGE_CONVERTER_VERSION })
          await tx.named('knowledge.ingest.ready')`
            update knowledge_files set status = 'ready', failed_reason = null, refused_reason = null, updated_at = now() where id = ${fileId} and org_id = ${orgId}`
          await tellChanged(tx, told, { fileId, version, contentType: row!.contentType })
          return { status: 'ready' as const, chars: text.length, chunks, pruned: await pruneVersions(tx, d.objects, fileId, version, d.config.versionsKept) }
        },
        { name: 'knowledge.ingest.image', files: 'platform' },
      )
      if (!done) return 'skipped'
      const { status, ...fields } = done
      if (done.status === 'refused') ctx.log.info('Knowledge file refused by the secret check', { event: 'knowledge.ingest_refused', file_id: fileId, version, rule: done.rule, line: done.line })
      return finished(status, { chars: fields.chars, chunks: fields.chunks, ...('pruned' in fields ? { pruned: fields.pruned } : {}) })
    }

    function finished(status: 'ready' | 'held' | 'refused' | 'failed', fields: Record<string, unknown>, counted: string = status): IngestOutcome {
      const seconds = (performance.now() - started) / 1000
      d.metrics?.ingest.inc({ status: counted })
      d.metrics?.seconds.observe({ content_type: row!.contentType }, seconds)
      ctx.log.info('Knowledge ingest finished', { event: 'knowledge.ingest_finished', file_id: fileId, version, status, duration_ms: Math.round(seconds * 1000), ...fields })
      return status
    }

    async function finishFailed(reason: ExtractFailure | 'source_unavailable', clear = false): Promise<IngestOutcome> {
      const done = await db.withOrg(
        orgId,
        async (tx) => {
          if (!(await settle(tx))) return false
          if (clear) await setPersonalData(tx, { fileId, version }, { state: 'clear', found: [] })
          await failVersion(tx, d.auditSink, { fileId, version }, reason, INGEST_JOB)
          return true
        },
        { name: 'knowledge.ingest.fail', files: 'platform' },
      )
      if (!done) return 'skipped'
      // a locked file is no fault of the converter, which the alert on failed files is about
      const isLocked = (KNOWLEDGE_LOCKED_REASONS as readonly string[]).includes(reason)
      return finished('failed', { reason, chars: 0, chunks: 0 }, isLocked ? 'locked' : reason === 'source_unavailable' ? 'source' : 'failed')
    }
  }
}

/**
 * Registers `knowledge.ingest`, `knowledge.ingest_synced` and `knowledge.purge` with the worker. A file waits for its conversion
 * in the queue, not in one of the worker's places: it is claimed only while a conversion place may be free for it. So the file that
 * somebody else adds while a hundred wait is the next one (EAS-4, `turn` of the job), and a synced one comes after them all.
 */
export function registerKnowledgeJobs(registry: JobRegistry, deps: IngestDeps | (() => IngestDeps), places?: ConversionPlaces): void {
  const get = typeof deps === 'function' ? deps : () => deps
  const slots = places ?? conversionPlaces(() => get().config.ingestConcurrency)
  for (const kind of [INGEST_JOB, SYNC_INGEST_JOB]) {
    if (registry.has(kind)) continue
    const synced = kind === SYNC_INGEST_JOB
    const handler = createIngestHandler(deps, slots, { synced })
    registry.register(kind, {
      samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001', version: 1 },
      maxAttempts: INGEST_MAX_ATTEMPTS,
      places: synced
        ? { most: (concurrency) => Math.min(get().config.ingestConcurrency, Math.max(1, Math.floor(concurrency / 4))) }
        : { most: () => get().config.ingestConcurrency, isFirst: true },
      async handler(payload, ctx) {
        await handler(payload, ctx)
      },
    })
  }
  if (!registry.has(PURGE_JOB)) {
    const purge = createPurgeHandler(() => ({ objects: get().objects }))
    registry.register(PURGE_JOB, {
      samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001' },
      async handler(payload, ctx) {
        await purge(payload, ctx)
      },
    })
  }
}
