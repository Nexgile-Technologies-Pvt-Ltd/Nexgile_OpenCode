/** DFT-1: queues the work that follows a change of differences (follow-code.ts, tell.ts), in the transaction that made it. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const DIFFERENCES_PUSH_JOB = 'drift.differences.push'
export const DIFFERENCES_TELL_JOB = 'drift.differences.tell'
/** With the worker's backoff (20 s, doubled each time, at most an hour) about four hours. */
export const PUSH_ATTEMPTS = 12
/** So that all differences of one merge are one message. */
export const TELL_AFTER_MS = 2 * 60_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the work after a change of differences is queued in the transaction of the change only')
    },
  }),
)

/** Queues the job that follows a project's differences in a repository; `of` names what for, which has one. */
export async function askToFollow(tx: OrgTx, payload: { projectId: string; repositoryId: string }, of: string): Promise<void> {
  await IN_TX.enqueue({ kind: DIFFERENCES_PUSH_JOB, payload, dedupeKey: `drift-differences-push:${payload.projectId}:${payload.repositoryId}:${of}`.slice(0, 300), maxAttempts: PUSH_ATTEMPTS }, tx)
}

/** Queues the project's message; `of` names what found them (a merge, a run), which has one. */
export async function askToTell(tx: OrgTx, projectId: string, of: string, now: number): Promise<void> {
  await IN_TX.enqueue({ kind: DIFFERENCES_TELL_JOB, payload: { projectId }, runAt: new Date(now + TELL_AFTER_MS), dedupeKey: `drift-differences-tell:${projectId}:${of}`.slice(0, 300) }, tx)
}
