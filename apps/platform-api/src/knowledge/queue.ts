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
 * - KB-3's `knowledge.document_index` `{ fileId }`: a note's chunks from its document's Markdown (`documents.ts`), at
 *   most once per INDEX_BUCKET_MS: dedupe key `knowledge-doc-index:<fileId>:<bucket>`, run at the bucket's end, so the
 *   run reads every edit of its bucket;
 * - LNG-2's `knowledge.language` `{ fileId }`: a file's chunks read again after a person chose its language
 *   (`languages.ts`).
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'

export const INGEST_JOB = 'knowledge.ingest'
export const PURGE_JOB = 'knowledge.purge'
export const RECONVERT_JOB = 'knowledge.reconvert'
export const INGEST_MAX_ATTEMPTS = 3
export const DOCUMENT_INDEX_JOB = 'knowledge.document_index'
export const LANGUAGE_JOB = 'knowledge.language'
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
}

export async function enqueueIngest(tx: OrgTx | (Tx & { orgId?: string }), input: IngestRequest): Promise<void> {
  const key = `knowledge-ingest:${input.fileId}:${input.version}${input.suffix ? `:${input.suffix}` : ''}`
  await IN_TX.enqueue(
    { kind: INGEST_JOB, orgId: input.orgId, payload: { fileId: input.fileId, version: input.version }, dedupeKey: key, maxAttempts: INGEST_MAX_ATTEMPTS, ...(input.runAt ? { runAt: input.runAt } : {}) },
    tx,
  )
}

export async function enqueuePurge(tx: OrgTx, fileId: string): Promise<void> {
  await IN_TX.enqueue({ kind: PURGE_JOB, orgId: tx.orgId, payload: { fileId }, dedupeKey: `knowledge-purge:${fileId}` }, tx)
}

/** LNG-2: queues the file to be read again in the language chosen now (each choice, even two in one second). */
export async function enqueueLanguage(tx: OrgTx, fileId: string): Promise<void> {
  await IN_TX.enqueue({ kind: LANGUAGE_JOB, orgId: tx.orgId, payload: { fileId }, dedupeKey: `knowledge-language:${fileId}:${Bun.randomUUIDv7()}` }, tx)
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
export async function enqueueReconvert(tx: OrgTx, input: { orgId: string; after: string; tries: number; runAt?: Date }): Promise<void> {
  await IN_TX.enqueue(
    {
      kind: RECONVERT_JOB,
      orgId: input.orgId,
      payload: { after: input.after, tries: input.tries },
      dedupeKey: `knowledge-reconvert:${input.orgId}:${Bun.randomUUIDv7()}`,
      maxAttempts: INGEST_MAX_ATTEMPTS,
      ...(input.runAt ? { runAt: input.runAt } : {}),
    },
    tx,
  )
}
