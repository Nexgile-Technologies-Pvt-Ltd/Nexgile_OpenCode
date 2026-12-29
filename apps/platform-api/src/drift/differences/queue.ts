/** DFT-1: queues the work that follows a change of differences (follow-code.ts, tell.ts, marks.ts), in the transaction that made it. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const DIFFERENCES_PUSH_JOB = 'drift.differences.push'
export const DIFFERENCES_TELL_JOB = 'drift.differences.tell'
export const DIFFERENCES_MARKS_JOB = 'drift.differences.marks'
export const DIFFERENCES_WITHDRAW_JOB = 'drift.differences.withdraw'
export const DIFFERENCES_SETTLE_JOB = 'drift.differences.settle'
/** With the worker's backoff (20 s, doubled each time, at most an hour) about four hours. */
export const PUSH_ATTEMPTS = 12
/** About ten minutes; the next change of the difference brings its marks up to date too. */
export const MARKS_ATTEMPTS = 6
/** So that all differences of one merge are one message. */
export const TELL_AFTER_MS = 2 * 60_000
/** After the last suggestion was decided its document is stored first; and a document whose text came back is stored before its suggestions wait again. */
export const AFTER_DECIDED_MS = 60_000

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

/** Queues the project's messages; `of` names what found them (a merge, a run), which has one. `isAtOnce`: somebody asked a person, and nothing else comes with it. */
export async function askToTell(tx: OrgTx, projectId: string, of: string, now: number, { isAtOnce = false }: { isAtOnce?: boolean } = {}): Promise<void> {
  await IN_TX.enqueue({ kind: DIFFERENCES_TELL_JOB, payload: { projectId }, runAt: new Date(now + (isAtOnce ? 0 : TELL_AFTER_MS)), dedupeKey: `drift-differences-tell:${projectId}:${of}`.slice(0, 300) }, tx)
}

/**
 * Queues the job that takes back what an agent job of a difference suggested and nobody decided, after the answer it followed from no longer counts.
 * Without `jobId`: what any agent suggested that says the opposite of an answer which was given now (right-words.ts).
 */
export async function askToWithdraw(tx: OrgTx, payload: { differenceId: string; jobId?: string }): Promise<void> {
  await IN_TX.enqueue({ kind: DIFFERENCES_WITHDRAW_JOB, payload, maxAttempts: MARKS_ATTEMPTS }, tx)
}

/** Queues a later look at whether the answer of a difference still stands, `afterMs` from now: once for each `of`. */
export async function askToSettle(tx: OrgTx, differenceId: string, of: string, at: number): Promise<void> {
  await IN_TX.enqueue({ kind: DIFFERENCES_SETTLE_JOB, payload: { differenceId }, runAt: new Date(at), dedupeKey: `drift-differences-settle:${differenceId}:${of}`.slice(0, 300), maxAttempts: MARKS_ATTEMPTS }, tx)
}

/** Queues the job that brings the marks of a difference to how it stands. `by`: whose change it is; `isReopened`: the marks that were resolved are opened again. */
export async function askToMark(tx: OrgTx, differenceId: string, o: { by: string | null | undefined; isReopened?: boolean }): Promise<void> {
  await IN_TX.enqueue({ kind: DIFFERENCES_MARKS_JOB, payload: { differenceId, ...(o.by ? { by: o.by } : {}), ...(o.isReopened ? { isReopened: true } : {}) }, maxAttempts: MARKS_ATTEMPTS }, tx)
}
