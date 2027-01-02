/**
 * The organisation jobs of the worker role (PLT-04):
 * - `org.on_deleted`, enqueued by `DELETE /api/v1/orgs/:orgId` in the transaction of the deletion (dedupe key
 *   `org.on_deleted:<orgId>:<deletedAt in ms>`): calls every `registerOnOrgDeleted` hook. A hook that throws fails the
 *   job, which the queue retries with backoff; a job that stays failing becomes `dead` and raises PLT-02's dead-job
 *   alert. An organisation restored before the job is done keeps what the hooks have not ended yet;
 * - `invitations.cleanup`, daily: deletes invitations accepted, revoked or expired more than 30 days ago, and a link for the first owner (CTL-10)
 *   that nobody used in time;
 * - `org_slugs.cleanup`, daily: deletes the slugs that an organisation gave up a year ago.
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { cleanupFirstOwnerLinks } from '../installation/first-owner.ts'
import { orgDeletedHooks } from './hooks.ts'
import { cleanupInvitations, cleanupSlugReservations, ORG_ON_DELETED } from './store.ts'

export const ORG_CLEANUP_EVERY_SECONDS = 86_400

/** Whether the organisation is there and no longer deleted. */
async function restored(db: Db, orgId: string): Promise<boolean> {
  const rows = await db.withOrg(orgId, (tx) => tx.named('orgs.on_deleted_still')<{ deletedAt: Date | null }>`select deleted_at as "deletedAt" from organizations where id = ${tx.orgId}`, { name: 'orgs.on_deleted_still' })
  return rows.length > 0 && rows[0]!.deletedAt === null
}

export function registerOrgJobs(registry: JobRegistry): void {
  if (!registry.has(ORG_ON_DELETED)) {
    registry.register(ORG_ON_DELETED, {
      evenLocked: true,
      samplePayload: { org_id: '01934f5e-7a1b-7c3d-8e9f-00000000000a' },
      maxAttempts: 8,
      async handler(payload, ctx) {
        const orgId = typeof payload.org_id === 'string' ? payload.org_id : ctx.orgId
        if (!orgId) throw new Error('org.on_deleted needs payload.org_id')
        for (const [name, hook] of orgDeletedHooks()) {
          if (await restored(ctx.db, orgId)) {
            ctx.log.info('Organisation restored before its deletion hooks were done', { event: 'org_on_deleted_restored', org_id: orgId, next_hook: name })
            return
          }
          try {
            await hook(orgId, { db: ctx.db, log: ctx.log, now: () => ctx.now() })
          } catch (err) {
            ctx.log.warn('An onOrgDeleted hook failed', { event: 'org_on_deleted_failed', hook: name, org_id: orgId, err })
            throw err
          }
        }
        ctx.log.info('Organisation deletion hooks done', { event: 'org_on_deleted', org_id: orgId, hooks: orgDeletedHooks().length })
      },
    })
  }
  if (!registry.has('invitations.cleanup')) {
    registry.register('invitations.cleanup', {
      samplePayload: {},
      schedule: { everySeconds: ORG_CLEANUP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const deleted = await cleanupInvitations(ctx.db, ctx.now().getTime())
        const links = await cleanupFirstOwnerLinks(ctx.db, ctx.now())
        ctx.log.info('Invitation cleanup done', { event: 'invitations_cleanup', invitations_deleted: deleted, ...(links > 0 ? { first_owner_links_deleted: links } : {}) })
      },
    })
  }
  if (!registry.has('org_slugs.cleanup')) {
    registry.register('org_slugs.cleanup', {
      samplePayload: {},
      schedule: { everySeconds: ORG_CLEANUP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const deleted = await cleanupSlugReservations(ctx.db, ctx.now().getTime())
        if (deleted > 0) ctx.log.info('Expired slug reservations deleted', { event: 'org_slugs_cleanup', reservations_deleted: deleted })
      },
    })
  }
}
