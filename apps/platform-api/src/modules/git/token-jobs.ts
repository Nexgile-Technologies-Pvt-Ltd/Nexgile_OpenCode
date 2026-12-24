/**
 * The jobs of GitLab, generic, Azure DevOps and Bitbucket connections (PLT-06 step 6):
 *
 * - `git.tokens.sync` (payload `{ installation_id }`): lists a connection's repositories again (GitLab, Azure DevOps,
 *   Bitbucket) or re-reads each one (generic); queued by `repositories.sync` (at most once per 5 minutes per connection), after
 *   a connection to a Bitbucket server with many repositories, whose default branches take several, and by
 * - `git.tokens.sync_all`, every 6 hours: one `git.tokens.sync` per attached connection.
 *
 * A host that refuses the credential has the connection checked at once (`git.token.validate_one`): "Refresh list" then says why.
 * Repositories that are no longer listed are marked removed and PLT-05's "repositories removed" hook runs for them.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { syncConnection, TOKEN_PROVIDERS, type GitTokenDeps } from './connections.ts'
import { allAttachedInstallations } from './github/store.ts'
import { REPOSITORIES_REMOVED_JOB, SYNC_ALL_EVERY_SECONDS } from './github/sync.ts'
import { enqueueTokenValidation } from './token-validate.ts'

export const TOKEN_SYNC_JOB = 'git.tokens.sync'
export const TOKEN_SYNC_ALL_JOB = 'git.tokens.sync_all'

export async function enqueueTokenSync(queue: JobQueue, tx: OrgTx | null, installationId: string, key: string, orgId?: string): Promise<string> {
  return queue.enqueue({ kind: TOKEN_SYNC_JOB, orgId: tx?.orgId ?? orgId ?? null, payload: { installation_id: installationId }, dedupeKey: `${TOKEN_SYNC_JOB}:${installationId}:${key}` }, tx ?? undefined)
}

export function registerTokenJobs(registry: JobRegistry, deps: () => GitTokenDeps): void {
  if (!registry.has(TOKEN_SYNC_JOB)) {
    registry.register(TOKEN_SYNC_JOB, {
      samplePayload: { installation_id: '01934f5e-7a1b-7c3d-8e9f-00000000000a' },
      maxAttempts: 5,
      async handler(payload, ctx) {
        const installationId = String(payload.installation_id ?? '')
        if (!ctx.orgId || !installationId) throw new Error('git.tokens.sync needs an organisation and installation_id')
        const r = await syncConnection({ ...deps(), db: ctx.db }, ctx.orgId, installationId, {
          onRemoved: async (tx, removedAt) => {
            await ctx.queue.enqueue(
              { kind: REPOSITORIES_REMOVED_JOB, payload: { installation_id: installationId, removed_at: removedAt.toISOString(), reason: 'sync' }, dedupeKey: `${REPOSITORIES_REMOVED_JOB}:${installationId}:${removedAt.getTime()}` },
              tx,
            )
          },
          // the check says on the card, and to the owners and admins, what is wrong with it
          onRefused: (tx) => enqueueTokenValidation(ctx.queue, tx, installationId, `sync:${Math.floor(ctx.now().getTime() / 60_000)}`),
        })
        if (!r) return
        // a server of Bitbucket has the default branches one by one: the next sync goes on, as long as this one came further
        if (r.unfinished) await enqueueTokenSync(ctx.queue, null, installationId, `branches:${r.unfinished}:${Math.floor(ctx.now().getTime() / 3_600_000)}`, ctx.orgId)
        ctx.log.info('Git connection synced', { event: 'git_connection_synced', installation_id: installationId, repositories: r.total, removed: r.removed.length })
      },
    })
  }
  if (!registry.has(TOKEN_SYNC_ALL_JOB)) {
    registry.register(TOKEN_SYNC_ALL_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SYNC_ALL_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const slot = String(Math.floor(ctx.now().getTime() / 1000 / SYNC_ALL_EVERY_SECONDS))
        for (const { orgId, id } of await allAttachedInstallations(ctx.db, TOKEN_PROVIDERS)) await enqueueTokenSync(ctx.queue, null, id, `schedule:${slot}`, orgId)
      },
    })
  }
}
