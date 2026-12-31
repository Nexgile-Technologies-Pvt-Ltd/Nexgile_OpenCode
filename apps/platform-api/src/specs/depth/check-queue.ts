/**
 * DPH-5: asks for a check of depth, or for its questions to stand in a document, in the transaction that made the reason (check-watch.ts does it). By
 * itself, so that who asks needs nothing else of this module.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const DEPTH_START_JOB = 'specs.depth_check.start'
export const DEPTH_PLACE_JOB = 'specs.depth_check.place'
/** What names the check of an answer in the queue. */
export const DEPTH_ANSWER_KEY = 'depth-check:'
/** What an agent suggests one after another is looked at together. */
const TOGETHER_MS = 4_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a check of depth is asked for in the transaction of the change only')
    },
  }),
)

/** An answer ended whose cards may hold requirements. */
export async function answerWrote(tx: OrgTx, messageId: string): Promise<void> {
  await IN_TX.enqueue({ kind: DEPTH_START_JOB, payload: { messageId }, dedupeKey: `${DEPTH_ANSWER_KEY}${messageId}`, maxAttempts: 5 }, tx)
}

/** What was asked about these requirements belongs into the document now. */
export async function askInDocument(tx: OrgTx, documentId: string, nowMs: number): Promise<void> {
  await later(tx, DEPTH_PLACE_JOB, { documentId }, documentId, nowMs)
}

/** Asks once for what happens within a few seconds. */
export async function later(tx: OrgTx, kind: string, payload: Record<string, unknown>, what: string, nowMs: number): Promise<void> {
  const window = Math.floor(nowMs / TOGETHER_MS) + 1
  await IN_TX.enqueue({ kind, payload, dedupeKey: `${kind}:${what}:${window}`, runAt: new Date((window + 0.5) * TOGETHER_MS), maxAttempts: 5 }, tx)
}
