/**
 * The job of SPC-09's link checks (PLT-02): `specs.links.check` checks one document's code links (link-check.ts),
 * 5 attempts (`LINK_CHECK_MAX_ATTEMPTS`), then dead (`jobs_dead_total{kind="specs.links.check"}`).
 *
 * - After a new revision whose links changed and hold a code link, a check is queued for the end of the current
 *   minute (dedupe key `specs-links:<documentId>:m:<minute>`), so a document is checked about once a minute and
 *   the check sees every edit of that minute, also one that is stored while the minute ends (`seesThis`).
 * - "Check again" (`specs.designDocs.check`) queues one to run now, unless one of this minute waits still (dedupe key
 *   `specs-links:<documentId>:r:<minute>`).
 * - RPO-10: a document that describes a release is checked when that release, or the branch or tag it names, changes
 *   (document-release.ts).
 * - While the `specs.repo_sync` kill switch is off for the organisation, a queued check does nothing: the links keep
 *   their last status, and the links route says checks are paused.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { checkDocumentLinks, type LinkCheckEnv } from './link-check.ts'
import { LINK_CHECK_JOB, LINK_CHECK_MAX_ATTEMPTS } from './link-job.ts'

export { LINK_CHECK_JOB, LINK_CHECK_MAX_ATTEMPTS }
/** A document's links are checked at most once in this window after its revisions. */
export const LINK_CHECK_WINDOW_MS = 60_000

/** Queues a check of the document's links (see the file comment); part of `tx`. Returns the job's id. */
export async function enqueueLinkCheck(db: Db, tx: OrgTx, documentId: string, now: number, reason: 'revision' | 'request'): Promise<string> {
  const minute = Math.floor(now / LINK_CHECK_WINDOW_MS)
  const runAt = reason === 'request' ? new Date(now) : new Date((minute + 1) * LINK_CHECK_WINDOW_MS)
  return createJobQueue(db).enqueue(
    { kind: LINK_CHECK_JOB, payload: { documentId }, dedupeKey: `specs-links:${documentId}:${reason === 'request' ? 'r' : 'm'}:${minute}`, runAt, maxAttempts: LINK_CHECK_MAX_ATTEMPTS, seesThis: true },
    tx,
  )
}

export interface LinkCheckJobDeps {
  env: () => LinkCheckEnv
  /** The `specs.repo_sync` kill switch for an organisation. */
  enabled: (orgId: string) => boolean
}

export function registerLinkCheckJobs(registry: JobRegistry, deps: LinkCheckJobDeps): void {
  if (registry.has(LINK_CHECK_JOB)) return
  registry.register(LINK_CHECK_JOB, {
    samplePayload: { documentId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: LINK_CHECK_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const orgId = ctx.orgId
      const documentId = String(payload.documentId ?? '')
      if (!orgId || !documentId || !deps.enabled(orgId)) return
      // the next try after a GitHub error: the worker's backoff, min(2^attempts × 10 s, 1 h)
      const retryAfterMs = Math.min(2 ** ctx.attempt * 10_000, 3_600_000)
      await checkDocumentLinks(deps.env(), orgId, documentId, { retryAfterMs: ctx.attempt < ctx.maxAttempts ? retryAfterMs : undefined })
    },
  })
}
