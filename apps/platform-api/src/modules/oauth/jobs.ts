/**
 * `oauth.cleanup` (daily, HND-06 step 5): deletes registered and metadata-document clients that got no grant within
 * 24 hours or have had no live grant for 90 days, authorization requests and codes expired for more than a day, tokens
 * revoked or expired for more than 30 days and grants revoked more than 30 days ago (`cleanupOAuth` in clients.ts, under
 * the system task `oauth.clients`), in batches of 1,000. Safe to run twice.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { cleanupOAuth } from './clients.ts'

export const OAUTH_CLEANUP_JOB = 'oauth.cleanup'
export const OAUTH_CLEANUP_EVERY_SECONDS = 86_400

export function registerOAuthJobs(registry: JobRegistry): void {
  if (registry.has(OAUTH_CLEANUP_JOB)) return
  registry.register(OAUTH_CLEANUP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: OAUTH_CLEANUP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await cleanupOAuth(ctx.db, new Date(ctx.now()))
      ctx.log.info('OAuth rows cleaned up', { event: 'oauth_cleanup', ...deleted })
    },
  })
}
