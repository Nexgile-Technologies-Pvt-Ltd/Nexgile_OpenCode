/**
 * An impact report gets old (IMP-1): a push to the default branch of a repository it looked at counts the commits since,
 * and the files of the report that they changed.
 *
 * - `registerImpactPushes` subscribes to the Git event bus (worker role) for the pushes of every host. When a report has
 *   the repository, one job `specs.impact.push` is queued for the push.
 * - The job compares the commit each report was made at with the head the branch has by then, once for each such commit,
 *   so what a push takes back is no longer counted. When the branch no longer has the report's commit, or the host cuts
 *   the list of files, the report counts as changed (`is_rewritten`).
 * - Only the newest report of a spec is compared; one that is kept for an approval alone stays as it was.
 * - A project's people read of it on the open page (`specs.impact.outdated`), the first time only.
 *
 * While `specs.impact` is off nothing happens; the next push compares from the report's own commit again.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { IMPACT_LIMITS } from '@nexgile/platform-client'
import { repositoryOf } from '../../code-index/store.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { ofClosedProject } from '../authz.ts'
import type { RepoRef } from '../repo-sync/git-host.ts'
import { codeRepositories, hostFailure, type CodeCheckEnv } from '../rule-evidence/check.ts'
import { uuidArray } from '../work-items/rules.ts'

export const IMPACT_PUSH_SUBSCRIBER = 'specs.impact.pushes'
export const IMPACT_PUSH_JOB = 'specs.impact.push'
/** With the worker's backoff about four hours. */
const MAX_ATTEMPTS = 12
/** Commits of reports one job compares with the head; the rest wait for the next push. */
const BASES = 40
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Of the repository `r` of a report: no newer report of the spec is there, and its project can be changed. */
const NEWEST = (tx: OrgTx) => tx.fragment`exists (select 1 from spec_impact_reports n where n.org_id = r.org_id and n.id = r.report_id and n.replaced_at is null and not ${ofClosedProject(tx, tx.fragment`n.org_id`, tx.fragment`n.project_id`)})`

export interface ImpactPushOptions {
  bus: GitEventBus
  db: Db
  enabled: (orgId: string) => boolean
  queue?: JobQueue
}

/** `push` is `pushKey` (`modules/git/push.ts`). Also for a commit that no Git host tells of: the next upload of a system's code (RPO-17). */
export async function queueImpactComparison(tx: OrgTx, queue: JobQueue, gitRepositoryId: string, push: string): Promise<boolean> {
  const [found] = await tx.named('specs.impact.push_reports')<{ any: boolean }>`
    select exists (select 1 from spec_impact_repositories r where r.org_id = ${tx.orgId} and r.git_repository_id = ${gitRepositoryId} and r.commit_sha is not null and ${NEWEST(tx)}) as "any"`
  if (!found!.any) return false
  await queue.enqueue({ kind: IMPACT_PUSH_JOB, orgId: tx.orgId, payload: { gitRepositoryId }, dedupeKey: `specs-impact-push:${gitRepositoryId}:${push}`, maxAttempts: MAX_ATTEMPTS }, tx)
  return true
}

/** Queues the job when a report looked at the repository that was pushed to; answers whether it did. Idempotent. */
export async function impactJobForPush(o: Omit<ImpactPushOptions, 'bus'>, e: GitEvent): Promise<boolean> {
  const push = pushOf(e)
  if (!push || push.branch === null || !e.repositoryId || !o.enabled(e.orgId)) return false
  const gitRepositoryId = e.repositoryId
  const queue = o.queue ?? createJobQueue(o.db)
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, gitRepositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return false
      return queueImpactComparison(tx, queue, gitRepositoryId, pushKey(commit, e.deliveryId))
    },
    { name: 'specs.impact.push_queue' },
  )
}

export interface ImpactPushEnv extends Pick<CodeCheckEnv, 'db' | 'host' | 'now' | 'logger'> {
  events: SpecsEventContext
}

/** Compares the reports of a repository with the head of its default branch; the specs whose report became old. */
export async function compareReports(env: ImpactPushEnv, orgId: string, gitRepositoryId: string): Promise<string[]> {
  const { repo, bases } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [where] = await tx.named('specs.impact.push_project')<{ projectId: string }>`
        select c.project_id as "projectId" from spec_project_repositories c where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} order by c.created_at, c.id limit 1`
      const repo = where && (await codeRepositories(tx, where.projectId)).find((r) => r.gitRepositoryId === gitRepositoryId)
      const bases = await tx.named('specs.impact.push_bases')<{ commit: string }>`
        select r.commit_sha as commit from spec_impact_repositories r where r.org_id = ${tx.orgId} and r.git_repository_id = ${gitRepositoryId} and r.commit_sha is not null and ${NEWEST(tx)} group by 1 order by max(r.built_at) desc, 1 limit ${BASES}`
      return { repo: repo && !repo.silent ? repo : null, bases }
    },
    { name: 'specs.impact.push_read' },
  )
  if (!repo || bases.length === 0) return []
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const head = await host.getBranchHead(ref, repo.defaultBranch ?? 'main')
  if (!head) return []
  const outdated: string[] = []
  for (const { commit } of bases) {
    const changes = commit === head.commitSha ? { status: 'identical', files: [], totalCommits: 0, truncated: false } : ((await host.compareCommits?.(ref, commit, head.commitSha)) ?? null)
    const follows = changes?.status === 'ahead' || changes?.status === 'identical'
    const files = [...new Set((changes?.files ?? []).flatMap((f) => [f.path, ...(f.previousPath ? [f.previousPath] : [])]))]
    const isUnsure = !follows || changes!.truncated
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('specs.impact.push_write')<{ reportId: string }>`
          with was as (
            select report_id, changed_files > 0 or is_rewritten or commits > ${IMPACT_LIMITS.commits} as is_old,
              (select count(*)::int from jsonb_array_elements_text((${{ files }}::jsonb) -> 'files') f where f = any(r.files)) as changed
            from spec_impact_repositories r where r.org_id = ${tx.orgId} and r.git_repository_id = ${gitRepositoryId} and r.commit_sha = ${commit} and ${NEWEST(tx)} for update
          )
          update spec_impact_repositories r set commits = ${changes?.totalCommits ?? 0}, changed_files = was.changed, is_rewritten = ${isUnsure}
          from was where r.org_id = ${tx.orgId} and r.git_repository_id = ${gitRepositoryId} and r.report_id = was.report_id
          returning case when not was.is_old and (r.changed_files > 0 or r.is_rewritten or r.commits > ${IMPACT_LIMITS.commits}) then r.report_id end as "reportId"`
        const ids = rows.flatMap((r) => (r.reportId ? [r.reportId] : []))
        if (ids.length === 0) return
        const specs = await tx.named('specs.impact.push_specs')<{ id: string; specId: string; projectId: string }>`
          select r.id, r.spec_id as "specId", r.project_id as "projectId" from spec_impact_reports r where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(ids)}::uuid[]) order by r.id`
        for (const s of specs) {
          await recordSpecsEvent(tx, env.events, { projectId: s.projectId, verb: 'specs.impact.outdated', objectType: 'spec_impact_report', objectId: s.id, specId: s.specId, source: 'system', data: { project_id: s.projectId, spec_id: s.specId } })
          outdated.push(s.specId)
        }
      },
      { name: 'specs.impact.push_write' },
    )
  }
  env.logger.info('Impact reports were compared with a push', { event: 'specs.impact.compared', org_id: orgId, repository_id: gitRepositoryId, commits: bases.length, outdated: outdated.length })
  return outdated
}

export function registerImpactPushJobs(registry: JobRegistry, deps: { env: () => ImpactPushEnv; enabled: (orgId: string) => boolean }): void {
  if (registry.has(IMPACT_PUSH_JOB)) return
  registry.register(IMPACT_PUSH_JOB, {
    samplePayload: { gitRepositoryId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: MAX_ATTEMPTS,
    async handler({ gitRepositoryId }, ctx) {
      if (!ctx.orgId || typeof gitRepositoryId !== 'string' || !UUID.test(gitRepositoryId) || !deps.enabled(ctx.orgId)) return
      const env = deps.env()
      try {
        await compareReports(env, ctx.orgId, gitRepositoryId)
      } catch (err) {
        const later = hostFailure(err, env.now())
        if (later instanceof Date) throw new RetryJobAt(later, 'the host asks to wait')
        if (later === 'backoff') throw err
        env.logger.warn('A repository could not be read to compare impact reports', { event: 'specs.impact.host_silent', repository_id: gitRepositoryId, error: err instanceof Error ? err.name : 'unknown' })
      }
    },
  })
}

/** Subscribes to the bus (worker role). Returns what removes it. */
export function registerImpactPushes(o: ImpactPushOptions): () => void {
  return o.bus.subscribe(IMPACT_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await impactJobForPush(o, e)
  })
}
