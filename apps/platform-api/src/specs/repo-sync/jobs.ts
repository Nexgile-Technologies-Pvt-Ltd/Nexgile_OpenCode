/**
 * The jobs of SPC-13 (PLT-02):
 *
 * - `specs.repo_sync.export` (dedupe key `export:<exportId>`, 3 attempts) runs or resumes an export from the step it
 *   reached (export.ts). While the `specs.repo_sync` kill switch is off for the organisation, a queued export fails
 *   with `feature_disabled` before it calls GitHub.
 * - `specs.repo_sync.sweep` (hourly) marks exports left `running` for 15 minutes `failed` (`abandoned`), which frees
 *   the project and repository for the next export.
 */
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import { EXPORT_JOB, EXPORT_MAX_ATTEMPTS, failExport, runExport, type ExportEnv } from './export.ts'
import { abandonStaleExports, getExport, staleExportTargets } from './store.ts'

export const SWEEP_JOB = 'specs.repo_sync.sweep'
export const SWEEP_EVERY_SECONDS = 3600

export interface RepoSyncJobDeps {
  env: () => ExportEnv
  /** The `specs.repo_sync` kill switch for an organisation. */
  enabled: (orgId: string) => boolean
}

export function registerRepoSyncJobs(registry: JobRegistry, deps: RepoSyncJobDeps): void {
  if (registry.has(EXPORT_JOB)) return
  registry.register(EXPORT_JOB, {
    samplePayload: { orgId: '00000000-0000-4000-8000-000000000001', exportId: '00000000-0000-4000-8000-000000000002' },
    maxAttempts: EXPORT_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const orgId = String(payload.orgId)
      const exportId = String(payload.exportId)
      const env = deps.env()
      if (!deps.enabled(orgId)) {
        const row = await env.db.withOrg(orgId, (tx) => getExport(tx, exportId), { name: 'specs.repo_sync.export.read' })
        if (row?.status === 'running') await failExport(env, orgId, exportId, row.step, new ApiError('feature_disabled'), null)
        return
      }
      await runExport(env, orgId, exportId, ctx)
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const env = deps.env()
      const cutoff = new Date(ctx.now().getTime() - REPO_SYNC_LIMITS.abandonedAfterMinutes * 60_000)
      let abandoned = 0
      for (const t of await staleExportTargets(ctx.db, cutoff)) {
        const ids = await ctx.db.withOrg(t.orgId, (tx) => abandonStaleExports(tx, t.projectId, t.repositoryId, cutoff), { name: 'specs.repo_sync.sweep.abandon' })
        abandoned += ids.length
        for (const id of ids) ctx.log.warn('An export was left running and is abandoned', { event: 'specs.repo.export_failed', export_id: id, error: 'abandoned' })
      }
      if (abandoned > 0) env.metrics?.exports?.inc({ result: 'abandoned' }, abandoned)
    },
  })
}
