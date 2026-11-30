/**
 * The co-editing job of the worker role (SPC-02 step 5): `specs.collab.tickets_cleanup`, hourly, deletes every
 * organisation's collaboration tickets made more than a day ago (used or not; a ticket lives 60 s).
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'

export const TICKETS_CLEANUP_JOB = 'specs.collab.tickets_cleanup'
export const TICKETS_CLEANUP_EVERY_SECONDS = 3600
const DAY_MS = 86_400_000

/** Deletes tickets older than a day across organisations; returns how many. */
export async function cleanupTickets(db: Db, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - DAY_MS)
  const rows = await db.system('retention.sweep', (tx) => tx.named('specs.collab.tickets.cleanup')`delete from spec_collab_tickets where created_at < ${cutoff} returning 1`, {
    name: 'specs.collab.tickets.cleanup',
  })
  return rows.length
}

export function registerCollabJobs(registry: JobRegistry): void {
  if (registry.has(TICKETS_CLEANUP_JOB)) return
  registry.register(TICKETS_CLEANUP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: TICKETS_CLEANUP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await cleanupTickets(ctx.db, ctx.now().getTime())
      ctx.log.info('Collaboration tickets cleaned up', { event: 'specs.collab.tickets_cleanup', deleted })
    },
  })
}
