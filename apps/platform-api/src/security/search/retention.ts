/**
 * `code_search.retention` (SCN-2, daily): a month after a search came to its end or to a stop, what its agents said of single lines goes; what holds is in the list of findings. The searches themselves go
 * after a year, but not the last one of a repository that came to its end: from it on, what changed is known. A workspace that no search used for two weeks goes too.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { READING_WORKSPACE_KEPT_DAYS } from '../../modules/runners/reading-workspace.ts'
import type { SearchEnv } from './env.ts'

export const RETENTION_JOB = 'code_search.retention'
export const PARTS_KEPT_DAYS = 30
export const SEARCHES_KEPT_DAYS = 365
const DAY_MS = 86_400_000

export async function forgetOldSearches(env: Pick<SearchEnv, 'db'>, now: number): Promise<{ parts: number; searches: number }> {
  const [partsBefore, before] = [new Date(now - PARTS_KEPT_DAYS * DAY_MS), new Date(now - SEARCHES_KEPT_DAYS * DAY_MS)]
  return env.db.system(
    'retention.sweep',
    async (tx) => {
      const [parts] = await tx.named('code_search.forget_old_parts')<{ n: number }>`
        with gone as (
          delete from code_search_parts p using code_searches s where s.org_id = p.org_id and s.id = p.search_id and s.status in ('stopped', 'completed', 'failed') and s.updated_at < ${partsBefore} returning 1
        ) select count(*)::int as n from gone`
      const [searches] = await tx.named('code_search.forget_old')<{ n: number }>`
        with gone as (
          delete from code_searches s where s.status in ('stopped', 'completed', 'failed') and s.updated_at < ${before}
            and s.id <> coalesce((select l.id from code_searches l where l.org_id = s.org_id and l.repository_id = s.repository_id and l.search = s.search and l.status = 'completed' order by l.finished_at desc, l.id desc limit 1), '00000000-0000-0000-0000-000000000000')
          returning 1
        ) select count(*)::int as n from gone`
      return { parts: parts?.n ?? 0, searches: searches?.n ?? 0 }
    },
    { name: 'code_search.forget_old' },
  )
}

export function registerRetentionJob(registry: JobRegistry, envOf: () => SearchEnv | null): void {
  registry.register(RETENTION_JOB, {
    maxAttempts: 3,
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    async handler(_payload, ctx) {
      const env = envOf()
      if (!env) return
      const { parts, searches } = await forgetOldSearches(env, env.now())
      const workspaces = await env.runners.retireUnusedSearchWorkspaces(new Date(env.now() - READING_WORKSPACE_KEPT_DAYS * DAY_MS))
      if (parts + searches + workspaces > 0) ctx.log.info('Old searches were deleted', { event: 'code_search.retention', parts, searches, workspaces })
    },
  })
}
