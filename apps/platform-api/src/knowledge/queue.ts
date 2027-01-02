/**
 * The knowledge base's jobs (SAG-02 steps 3 and 5), enqueued in the transaction of the change, so a job exists only
 * if the change commits:
 * - `knowledge.ingest` `{ fileId, version }`: convert, check and index one version (`ingest.ts`); dedupe key
 *   `knowledge-ingest:<fileId>:<version>` and a suffix (an upload's object, a retry by a person, a wait while the kill
 *   switch is off, a decision about personal data);
 *   3 attempts, so PLT-02's backoff retries a crash;
 * - `knowledge.purge` `{ fileId }`: after a delete, the file's objects and then its rows;
 * - DRD-1's `knowledge.reconvert` `{ after, tries }`: files an older converter read, read again (`reconvert.ts`); each run
 *   queues the next one with a key of its own;
 *   SRC-11: with a `sourceId` the files of a source that keeps the text only, at most `left` of them, queued once a day at
 *   the end of its syncs;
 * - SRC-11's `knowledge.let_originals_go` `{ sourceId }`: the stored copies of such a source are deleted (`source-originals.ts`);
 * - SRC-15's `knowledge.label_contents` `{}`: the text and the stored bytes of the files that a label says not to copy go
 *   (`labels/contents.ts`);
 * - KB-3's `knowledge.document_index` `{ fileId }`: a note's chunks from its document's Markdown (`documents.ts`), at
 *   most once per INDEX_BUCKET_MS: dedupe key `knowledge-doc-index:<fileId>:<bucket>`, run at the bucket's end, so the
 *   run reads every edit of its bucket;
 * - SRC-5's `knowledge.ingest_synced`: `knowledge.ingest` of a file a sync copied, claimed after everything else; and
 *   `knowledge.sync_list` and `knowledge.sync_copy` `{ runId, step }`: the next step of a sync run (`sync.ts`), each queued
 *   by the step before with the key `knowledge-sync:<runId>:<step>`, so a run never has two;
 * - DRD-8's `knowledge.pictures` `{ fileId }`: a file's text again with the descriptions of its pictures
 *   (`pictures/apply.ts`), once per INDEX_BUCKET_MS however many a person confirms in them;
 * - SRC-2's `knowledge.source_remove` `{ sourceId, step }`: the files of a removed connection's source, and the source
 *   (`connections/removal.ts`);
 * - DRD-5's `knowledge.recognise` `{ fileId, version }`: the scanned pages of a version that still wait for text recognition
 *   (`recognise-job.ts`); a run queues the next one with a key of its own while pages are left; and `knowledge.page_texts`
 *   `{ fileId, version }`: the file's text again after a person corrected a page (`page-corrections.ts`);
 * - DRD-11's `knowledge.attachments` `{ fileId, version }`: the files attached to a saved email or a PDF, once it is ready
 *   (`attachments.ts`);
 * - SRC-6.3's `knowledge.readers` `{ sourceId, lease, after }`: the permissions of a source's files, read again
 *   (`readers/daily.ts`); a run queues the next one while files are left, and only the run that has the source's lease goes on;
 * - SRC-9's `knowledge.connection_check` `{ connectionId }`: the daily check of a connection (`connections/care.ts`), one an hour
 *   at most;
 * - DRD-14's `knowledge.transcribe` `{ fileId, version }`: a recorded meeting is written down (`recordings/job.ts`); a run
 *   queues the next one while some of it is left;
 * - LNG-2's `knowledge.language` `{ fileId }`: a file's chunks read again after a person chose its language
 *   (`languages.ts`).
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'

export const INGEST_JOB = 'knowledge.ingest'
export const SYNC_INGEST_JOB = 'knowledge.ingest_synced'
export const SYNC_LIST_JOB = 'knowledge.sync_list'
export const SYNC_COPY_JOB = 'knowledge.sync_copy'
export const SYNC_DUE_JOB = 'knowledge.sync_due'
export const PURGE_JOB = 'knowledge.purge'
export const RECONVERT_JOB = 'knowledge.reconvert'
export const LET_GO_JOB = 'knowledge.let_originals_go'
export const LABEL_CONTENTS_JOB = 'knowledge.label_contents'
export const RECOGNISE_JOB = 'knowledge.recognise'
export const TRANSCRIBE_JOB = 'knowledge.transcribe'
export const PAGE_TEXTS_JOB = 'knowledge.page_texts'
export const INGEST_MAX_ATTEMPTS = 3
export const DOCUMENT_INDEX_JOB = 'knowledge.document_index'
export const LANGUAGE_JOB = 'knowledge.language'
export const PICTURES_JOB = 'knowledge.pictures'
export const ATTACHMENTS_JOB = 'knowledge.attachments'
/** DRD-8: how long a confirmed description waits for others of the same file. */
export const PICTURES_WAIT_MS = 3_000
export const READERS_JOB = 'knowledge.readers'
export const READERS_DUE_JOB = 'knowledge.readers_due'
export const SOURCE_REMOVE_JOB = 'knowledge.source_remove'
export const CONNECTIONS_DUE_JOB = 'knowledge.connections_due'
export const CONNECTION_CHECK_JOB = 'knowledge.connection_check'
export const MEETINGS_DUE_JOB = 'knowledge.meetings_due'
export const MEETINGS_LOOK_JOB = 'knowledge.meetings_look'
/** KB-3: a note's document is indexed at most once per this many milliseconds while people type. */
export const INDEX_BUCKET_MS = 5_000

/** Enqueues only inside the change's transaction, so it never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('knowledge jobs are enqueued in the transaction of the change only')
    },
  }),
)

export interface IngestRequest {
  orgId: string
  fileId: string
  version: number
  /** Another run of the same version (a person's retry, a wait while the switch is off): part of the dedupe key. */
  suffix?: string
  runAt?: Date
  /** SRC-5: a file a sync copied, which every other conversion goes before. */
  synced?: boolean
}

export async function enqueueIngest(tx: OrgTx | (Tx & { orgId?: string }), input: IngestRequest): Promise<void> {
  const key = `knowledge-ingest:${input.fileId}:${input.version}${input.suffix ? `:${input.suffix}` : ''}`
  const turn = input.synced ? 0 : await filesBefore(tx, input)
  await IN_TX.enqueue(
    { kind: input.synced ? SYNC_INGEST_JOB : INGEST_JOB, orgId: input.orgId, payload: { fileId: input.fileId, version: input.version }, dedupeKey: key, maxAttempts: INGEST_MAX_ATTEMPTS, turn, ...(input.runAt ? { runAt: input.runAt } : {}) },
    tx,
  )
}

/** EAS-4: how many other files of the person who added this version wait to be read. A hundred of one person's leave the others their turn. */
async function filesBefore(tx: OrgTx | (Tx & { orgId?: string }), { orgId, fileId, version }: IngestRequest): Promise<number> {
  const [row] = await tx.named('knowledge.ingest.turn')<{ files: number }>`
    select count(*)::int as files from knowledge_files f
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${orgId} and f.status = 'processing' and f.id <> ${fileId}
      and v.uploaded_by = (select uploaded_by from knowledge_versions where org_id = ${orgId} and file_id = ${fileId} and version = ${version})`
  return row?.files ?? 0
}

/** SRC-5: the step `step` of a sync run, now or at `runAt`. */
export async function enqueueSyncStep(tx: OrgTx, input: { kind: typeof SYNC_LIST_JOB | typeof SYNC_COPY_JOB; runId: string; step: number; runAt?: Date | undefined }): Promise<void> {
  await IN_TX.enqueue(
    { kind: input.kind, orgId: tx.orgId, payload: { runId: input.runId, step: input.step }, dedupeKey: `knowledge-sync:${input.runId}:${input.step}`, ...(input.runAt ? { runAt: input.runAt } : {}) },
    tx,
  )
}

/** SRC-6.3: the source's files after `after`, by the run that has the source until `lease`. */
export async function enqueueReaders(tx: OrgTx, input: { sourceId: string; lease: string; after: string | null }): Promise<void> {
  await IN_TX.enqueue({ kind: READERS_JOB, orgId: tx.orgId, payload: { ...input }, dedupeKey: `knowledge-readers:${input.sourceId}:${input.lease}`, maxAttempts: INGEST_MAX_ATTEMPTS }, tx)
}

/** SRC-9: once an hour at most for each connection. */
export async function enqueueConnectionCheck(tx: OrgTx, connectionId: string, now: Date): Promise<void> {
  await IN_TX.enqueue({ kind: CONNECTION_CHECK_JOB, orgId: tx.orgId, payload: { connectionId }, dedupeKey: `knowledge-connection-check:${connectionId}:${now.toISOString().slice(0, 13)}`, maxAttempts: 2 }, tx)
}

/** KNW-6: one look at a time for each person's meetings at a place, and a new one no more than once in a minute. */
export async function enqueueMeetingsLook(tx: OrgTx, input: { connectionId: string; userId: string }, now: Date): Promise<void> {
  await IN_TX.enqueue({ kind: MEETINGS_LOOK_JOB, orgId: tx.orgId, payload: { ...input }, dedupeKey: `knowledge-meetings:${input.connectionId}:${input.userId}:${now.toISOString().slice(0, 16)}`, maxAttempts: 1 }, tx)
}

export async function enqueuePurge(tx: OrgTx, fileId: string): Promise<void> {
  await IN_TX.enqueue({ kind: PURGE_JOB, orgId: tx.orgId, payload: { fileId }, dedupeKey: `knowledge-purge:${fileId}` }, tx)
}

/** DRD-11: queues the files attached to an email or a PDF to be added, each time a version of it becomes ready: the job finds what is there already. */
export async function enqueueAttachments(tx: OrgTx, input: { fileId: string; version: number }): Promise<void> {
  await IN_TX.enqueue({ kind: ATTACHMENTS_JOB, orgId: tx.orgId, payload: { fileId: input.fileId, version: input.version }, dedupeKey: `knowledge-attachments:${input.fileId}:${Bun.randomUUIDv7()}`, maxAttempts: INGEST_MAX_ATTEMPTS }, tx)
}

/** SRC-11: each change to "text and link only" queues one; it deletes nothing when the source keeps copies again by then. */
export async function enqueueLetGo(tx: OrgTx, sourceId: string): Promise<void> {
  await IN_TX.enqueue({ kind: LET_GO_JOB, orgId: tx.orgId, payload: { sourceId }, dedupeKey: `knowledge-let-go:${sourceId}:${Bun.randomUUIDv7()}`, maxAttempts: INGEST_MAX_ATTEMPTS }, tx)
}

/** SRC-15: a label, or a rule, may say now of some files that nothing of them is kept here: the job looks at all of the organisation's. */
export async function enqueueLabelContents(tx: OrgTx): Promise<void> {
  await IN_TX.enqueue({ kind: LABEL_CONTENTS_JOB, orgId: tx.orgId, payload: {}, dedupeKey: `knowledge-label-contents:${Bun.randomUUIDv7()}`, maxAttempts: INGEST_MAX_ATTEMPTS }, tx)
}

/** SRC-11: the files of the source that an older converter read, once on that day. */
export async function enqueueReadAgain(tx: OrgTx, input: { sourceId: string; day: string; left: number }): Promise<void> {
  await IN_TX.enqueue(
    { kind: RECONVERT_JOB, orgId: tx.orgId, payload: { sourceId: input.sourceId, left: input.left }, dedupeKey: `knowledge-read-again:${input.sourceId}:${input.day}`, maxAttempts: INGEST_MAX_ATTEMPTS },
    tx,
  )
}

/** LNG-2: queues the file to be read again in the language chosen now (each choice, even two in one second). */
export async function enqueueLanguage(tx: OrgTx, fileId: string): Promise<void> {
  await IN_TX.enqueue({ kind: LANGUAGE_JOB, orgId: tx.orgId, payload: { fileId }, dedupeKey: `knowledge-language:${fileId}:${Bun.randomUUIDv7()}` }, tx)
}

/**
 * DRD-8: queues the file's text to take the descriptions of its pictures as they are now (`now`: when one changed, in
 * milliseconds), one job for those that a person confirms one after the other. The caller holds the file's lock, which
 * the job takes before it reads the descriptions: a job that waits still has this change to read.
 */
export async function enqueuePictures(tx: OrgTx, input: { fileId: string; now: number }): Promise<void> {
  const waiting = await tx.named('knowledge.pictures.waiting')`
    select 1 from jobs where org_id = ${tx.orgId} and kind = ${PICTURES_JOB} and status in ('queued', 'failed') and payload ->> 'fileId' = ${input.fileId} limit 1`
  if (waiting.length > 0) return
  await IN_TX.enqueue({ kind: PICTURES_JOB, orgId: tx.orgId, payload: { fileId: input.fileId }, maxAttempts: INGEST_MAX_ATTEMPTS, runAt: new Date(input.now + PICTURES_WAIT_MS) }, tx)
}

/** DRD-5: queues the next run over a version's scanned pages, unless one waits already. */
export async function enqueueRecognise(tx: OrgTx, input: { fileId: string; version: number }): Promise<void> {
  const waiting = await tx.named('knowledge.recognise.waiting')`
    select 1 from jobs where org_id = ${tx.orgId} and kind = ${RECOGNISE_JOB} and status in ('queued', 'failed') and payload ->> 'fileId' = ${input.fileId} and (payload ->> 'version')::int = ${input.version} limit 1`
  if (waiting.length > 0) return
  await IN_TX.enqueue(
    {
      kind: RECOGNISE_JOB,
      orgId: tx.orgId,
      payload: { fileId: input.fileId, version: input.version },
      dedupeKey: `knowledge-recognise:${input.fileId}:${input.version}:${Bun.randomUUIDv7()}`,
      maxAttempts: INGEST_MAX_ATTEMPTS,
    },
    tx,
  )
}

/** DRD-14: queues the next run over a recorded meeting, unless one waits already. */
export async function enqueueTranscribe(tx: OrgTx, input: { fileId: string; version: number }): Promise<void> {
  const waiting = await tx.named('knowledge.transcribe.waiting')`
    select 1 from jobs where org_id = ${tx.orgId} and kind = ${TRANSCRIBE_JOB} and status in ('queued', 'failed') and payload ->> 'fileId' = ${input.fileId} and (payload ->> 'version')::int = ${input.version} limit 1`
  if (waiting.length > 0) return
  await IN_TX.enqueue({ kind: TRANSCRIBE_JOB, orgId: tx.orgId, payload: { fileId: input.fileId, version: input.version }, maxAttempts: INGEST_MAX_ATTEMPTS }, tx)
}

/** DRD-5: queues the file's text to be put together from its pages again. The caller holds the file's lock, which the job takes before it reads them: a job that waits still has this change to read. */
export async function enqueuePageTexts(tx: OrgTx, input: { fileId: string; version: number }): Promise<void> {
  const waiting = await tx.named('knowledge.pages.waiting')`
    select 1 from jobs where org_id = ${tx.orgId} and kind = ${PAGE_TEXTS_JOB} and status in ('queued', 'failed') and payload ->> 'fileId' = ${input.fileId} and (payload ->> 'version')::int = ${input.version} limit 1`
  if (waiting.length > 0) return
  await IN_TX.enqueue({ kind: PAGE_TEXTS_JOB, orgId: tx.orgId, payload: { fileId: input.fileId, version: input.version }, maxAttempts: INGEST_MAX_ATTEMPTS }, tx)
}

/** KB-3: queues the indexing of a note's document (`now`: when the change happened, in milliseconds). */
export async function enqueueDocumentIndex(tx: OrgTx | (Tx & { orgId?: string }), input: { orgId: string; fileId: string; now: number; suffix?: string }): Promise<void> {
  const bucket = Math.floor(input.now / INDEX_BUCKET_MS)
  await IN_TX.enqueue(
    {
      kind: DOCUMENT_INDEX_JOB,
      orgId: input.orgId,
      payload: { fileId: input.fileId },
      dedupeKey: `knowledge-doc-index:${input.fileId}:${bucket}${input.suffix ? `:${input.suffix}` : ''}`,
      maxAttempts: INGEST_MAX_ATTEMPTS,
      runAt: new Date((bucket + 1) * INDEX_BUCKET_MS),
    },
    tx,
  )
}

/** DRD-1: queues the next run of an organisation's `knowledge.reconvert`, after the file `after`. */
export async function enqueueReconvert(tx: OrgTx, input: { orgId: string; after: string; tries: number; sourceId?: string | undefined; left?: number | undefined; runAt?: Date }): Promise<void> {
  await IN_TX.enqueue(
    {
      kind: RECONVERT_JOB,
      orgId: input.orgId,
      payload: { after: input.after, tries: input.tries, ...(input.sourceId === undefined ? {} : { sourceId: input.sourceId, left: input.left }) },
      dedupeKey: `knowledge-reconvert:${input.orgId}:${Bun.randomUUIDv7()}`,
      maxAttempts: INGEST_MAX_ATTEMPTS,
      ...(input.runAt ? { runAt: input.runAt } : {}),
    },
    tx,
  )
}
