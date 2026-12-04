/**
 * The knowledge base's jobs (SAG-02 steps 3 and 5), enqueued in the transaction of the change, so a job exists only
 * if the change commits:
 * - `knowledge.ingest` `{ fileId, version }`: convert, check and index one version (`ingest.ts`); dedupe key
 *   `knowledge-ingest:<fileId>:<version>` (a retry by a person and a wait while the kill switch is off add a suffix);
 *   3 attempts, so PLT-02's backoff retries a crash;
 * - `knowledge.purge` `{ fileId }`: after a delete, the file's objects and then its rows.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'

export const INGEST_JOB = 'knowledge.ingest'
export const PURGE_JOB = 'knowledge.purge'
export const INGEST_MAX_ATTEMPTS = 3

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
