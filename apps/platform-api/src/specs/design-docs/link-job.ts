import type { EnqueueInput } from '@nexgile/db'

/** The job that checks a document's code links (jobs.ts runs it), named on its own for what only queues it. */
export const LINK_CHECK_JOB = 'specs.links.check'
export const LINK_CHECK_MAX_ATTEMPTS = 5
/** A document's links are checked at most once in this window after its revisions. */
export const LINK_CHECK_WINDOW_MS = 60_000

/** A check of the document's links, as `enqueueLinkCheck` (jobs.ts) queues it. */
export function linkCheckJob(documentId: string, now: number, reason: 'revision' | 'request'): EnqueueInput {
  const minute = Math.floor(now / LINK_CHECK_WINDOW_MS)
  const runAt = reason === 'request' ? new Date(now) : new Date((minute + 1) * LINK_CHECK_WINDOW_MS)
  return { kind: LINK_CHECK_JOB, payload: { documentId }, dedupeKey: `specs-links:${documentId}:${reason === 'request' ? 'r' : 'm'}:${minute}`, runAt, maxAttempts: LINK_CHECK_MAX_ATTEMPTS, seesThis: true }
}
