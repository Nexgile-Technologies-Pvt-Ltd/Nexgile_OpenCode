/**
 * The Git jobs of the worker role (PLT-05):
 * - `github.webhook` (payload `{ provider, deliveryId }`, dedupe key `github:<deliveryId>:<attempts>`): one stored
 *   delivery, applied and published on the Git event bus (github/webhooks.ts); 8 attempts with backoff;
 * - `github.repositories.sync` (payload `{ installation_id, trigger }`): one installation's repository list from
 *   GitHub; a rate limit runs it again at GitHub's reset time;
 * - `github.repositories.sync_all`, every 6 hours: a sync of every attached, unsuspended installation (missed webhooks);
 * - `git.repositories.removed` (payload `{ installation_id, removed_at, reason, by_user_id }`): the `registerRepositoriesRemovedHook`
 *   hooks (PLT-07) for the repositories one change marked removed;
 * - `github.deliveries.lost`, every three minutes: asks GitHub again for the webhooks that it could not deliver (github/lost-deliveries.ts);
 * - `github.deliveries.cleanup`, daily: deletes delivery rows older than 14 days and install attempts that expired
 *   more than a day ago.
 *
 * `registerGitOrgHooks` adds the `onOrgDeleted` hook that detaches a deleted organisation's installations, so the
 * App can be attached to another organisation.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { registerOnOrgDeleted } from '../orgs/hooks.ts'
import { runRepositoriesRemovedHooks, type RepositoriesRemoved } from './hooks.ts'
import type { GitServices } from './index.ts'
import { allAttachedInstallations, cleanupAttempts, cleanupDeliveries, listInstallations, removedRepositoryIds, removeInstallation } from './github/store.ts'
import { enqueueRepositoriesRemoved, enqueueSync, REPOSITORIES_REMOVED_JOB, SYNC_ALL_EVERY_SECONDS, SYNC_ALL_JOB, SYNC_JOB, syncInstallation, type SyncTrigger } from './github/sync.ts'
import { registerLostDeliveries } from './github/lost-deliveries.ts'
import { runWebhookJob, WEBHOOK_JOB } from './github/webhooks.ts'
import { deleteCredential } from './token-store.ts'

export const DELIVERY_CLEANUP_JOB = 'github.deliveries.cleanup'
export const DELIVERY_RETENTION_DAYS = 14
const DAY_MS = 86_400_000
const SAMPLE_ID = '01934f5e-7a1b-7c3d-8e9f-00000000000a'
const TRIGGERS: readonly SyncTrigger[] = ['install', 'api', 'schedule', 'webhook', 'seed']
const REASONS: ReadonlyArray<RepositoriesRemoved['reason']> = ['detached', 'uninstalled', 'removed_from_installation', 'deleted_on_github', 'sync']

export function registerGitJobs(registry: JobRegistry, git: GitServices): void {
  if (!registry.has(WEBHOOK_JOB)) {
    registry.register(WEBHOOK_JOB, {
      samplePayload: { provider: 'github', deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958' },
      maxAttempts: 8,
      handler: (payload, ctx) => runWebhookJob(git, payload, ctx),
    })
  }
  if (!registry.has(SYNC_JOB)) {
    registry.register(SYNC_JOB, {
      samplePayload: { installation_id: SAMPLE_ID, trigger: 'install' },
      maxAttempts: 8,
      async handler(payload, ctx) {
        const installationId = typeof payload.installation_id === 'string' ? payload.installation_id : null
        const trigger = TRIGGERS.find((t) => t === payload.trigger) ?? 'schedule'
        if (!installationId || !ctx.orgId) throw new Error(`${SYNC_JOB} needs an organisation and payload.installation_id`)
        if (!git.app) {
          ctx.log.warn('The GitHub App is not configured: repository sync skipped', { event: 'github_sync_skipped', installation_id: installationId })
          return
        }
        const result = await syncInstallation(git, ctx.orgId, installationId, trigger)
        ctx.log.info(result ? 'Repositories synced from GitHub' : 'Repository sync skipped (installation removed or suspended)', {
          event: 'github_repositories_synced',
          installation_id: installationId,
          trigger,
          ...(result ?? { skipped: true }),
        })
      },
    })
  }
  if (!registry.has(SYNC_ALL_JOB)) {
    registry.register(SYNC_ALL_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SYNC_ALL_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        if (!git.app) return
        const all = await allAttachedInstallations(ctx.db)
        const period = Math.floor(ctx.now().getTime() / 1000 / SYNC_ALL_EVERY_SECONDS)
        for (const inst of all) await enqueueSync(git, inst.orgId, inst.id, 'schedule', String(period))
        ctx.log.info('Repository syncs queued for every installation', { event: 'github_sync_all', installations: all.length })
      },
    })
  }
  if (!registry.has(REPOSITORIES_REMOVED_JOB)) {
    registry.register(REPOSITORIES_REMOVED_JOB, {
      samplePayload: { installation_id: SAMPLE_ID, removed_at: '2026-11-29T12:00:00.000Z', reason: 'detached', by_user_id: SAMPLE_ID },
      maxAttempts: 8,
      async handler(payload, ctx) {
        const installationId = typeof payload.installation_id === 'string' ? payload.installation_id : null
        const removedAt = typeof payload.removed_at === 'string' ? new Date(payload.removed_at) : null
        const reason = REASONS.find((r) => r === payload.reason) ?? 'sync'
        if (!installationId || !removedAt || Number.isNaN(removedAt.getTime()) || !ctx.orgId) throw new Error(`${REPOSITORIES_REMOVED_JOB} needs an organisation, installation_id and removed_at`)
        const orgId = ctx.orgId
        const repositoryIds = await ctx.db.withOrg(orgId, (tx) => removedRepositoryIds(tx, installationId, removedAt), { name: 'git.repositories_removed.ids' })
        const byUserId = typeof payload.by_user_id === 'string' ? payload.by_user_id : null
        await runRepositoriesRemovedHooks({ orgId, installationId, repositoryIds, removedAt, byUserId, reason }, { db: ctx.db, log: ctx.log })
        ctx.log.info('Repositories-removed hooks done', { event: 'git_repositories_removed', installation_id: installationId, repositories: repositoryIds.length, reason })
      },
    })
  }
  registerLostDeliveries(registry, git)
  if (!registry.has(DELIVERY_CLEANUP_JOB)) {
    registry.register(DELIVERY_CLEANUP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const now = ctx.now().getTime()
        const deliveries = await cleanupDeliveries(ctx.db, new Date(now - DELIVERY_RETENTION_DAYS * DAY_MS))
        const attempts = await cleanupAttempts(ctx.db, new Date(now - DAY_MS))
        ctx.log.info('Webhook deliveries and install attempts cleaned up', { event: 'github_deliveries_cleanup', deliveries_deleted: deliveries, attempts_deleted: attempts })
      },
    })
  }
}

let orgHookRemover: (() => void) | null = null

/** The organisation deletion hook (once per process; returns its remover for tests). */
export function registerGitOrgHooks(git: GitServices): () => void {
  orgHookRemover?.()
  const remove = registerOnOrgDeleted('git.installations', async (orgId, ctx) => {
    const at = ctx.now()
    const detached = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const ids: string[] = []
        for (const inst of await listInstallations(tx)) {
          const removed = await removeInstallation(tx, inst.id, at)
          // PLT-06: a token connection's token goes with it
          if (inst.provider !== 'github') await deleteCredential(tx, inst.id)
          if (removed && removed.repositoryIds.length > 0) await enqueueRepositoriesRemoved(git, tx, inst.id, removed.removedAt, 'detached')
          ids.push(inst.id)
        }
        return ids
      },
      { name: 'git.org_deleted' },
    )
    for (const id of detached) git.tokens?.forgetInstallation(id)
    if (detached.length > 0) ctx.log.info('Installations of a deleted organisation detached', { event: 'git_org_deleted', org_id: orgId, installations: detached.length })
  })
  orgHookRemover = () => {
    remove()
    orgHookRemover = null
  }
  return orgHookRemover
}
