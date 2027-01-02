/**
 * SPC-13: a push to the default branch of a connected repository may have changed files of specs. Which ones is kept with
 * their sync states (`spec_sync_states.changed_there_commit_sha`), so that the spec's page says "Repository changed 1 file
 * since last sync" without somebody having to preview an import first.
 *
 * - **The push.** `registerRepoSyncPushes` subscribes to PLT-05's Git event bus (worker role, main.ts) for the pushes of every
 *   host. For each project the repository is connected to that ever synced a document with it, one `specs.repo_sync.pushed` job is
 *   queued; none when the host's message lists every changed path and none of them is a document's.
 * - **The job** reads the head of the default branch, not the push's own commit: of two pushes close together the later one
 *   counts, whichever job runs last. It only reads the list of files, never their text. A file that is gone is not
 *   counted: an import has nothing to take from it, so the page could never stop saying so.
 * - **Turned off.** While `specs.repo_sync` is off for the organisation nothing is queued, and a queued job does nothing.
 */
import { createJobQueue, type Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import { findOpenProject, readOnlyRow } from '../authz.ts'
import { repoRefOf, rootsOfRepo, type ExportEnv } from './export.ts'
import type { GitHostClient, RepoRef } from './git-host.ts'
import { hostFailureOf } from './host-errors.ts'
import { connectedRepository, markChangedThere, readsFilesOf, syncStates } from './store.ts'

export const REPO_SYNC_PUSH_SUBSCRIBER = 'specs.repo-sync.pushes'
export const PUSHED_JOB = 'specs.repo_sync.pushed'

export interface RepoSyncPushOptions {
  bus: GitEventBus
  db: Db
  /** The `specs.repo_sync` kill switch for an organisation. */
  enabled: (orgId: string) => boolean
}

/** Queues the looks of one push; returns the connections it queued one for. */
export async function lookAtPushedSpecs(o: Pick<RepoSyncPushOptions, 'db' | 'enabled'>, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  if (!push || push.branch === null || !e.repositoryId || !o.enabled(e.orgId)) return []
  const gitRepositoryId = e.repositoryId
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const connections = await tx.named('specs.repo_sync.pushes.connections')<{ projectId: string; repositoryId: string; defaultBranch: string | null; paths: string[] }>`
        select c.project_id as "projectId", c.id as "repositoryId", r.default_branch as "defaultBranch", array_agg(s.path) as paths
        from spec_project_repositories c
        join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
        join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
        join spec_sync_states s on s.org_id = c.org_id and s.repository_id = c.id
        where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId}
        group by c.project_id, c.id, r.default_branch
        order by c.project_id, c.id`
      const files = new Set(push.files)
      const out: string[] = []
      for (const c of connections) {
        const commit = defaultBranchCommit(push, c.defaultBranch)
        if (!commit || (push.complete && !c.paths.some((path) => files.has(path)))) continue
        await createJobQueue(o.db).enqueue({ kind: PUSHED_JOB, orgId: e.orgId, payload: { projectId: c.projectId, repositoryId: c.repositoryId }, dedupeKey: `${PUSHED_JOB}:${c.repositoryId}:${pushKey(commit, e.deliveryId)}` }, tx)
        out.push(c.repositoryId)
      }
      return out
    },
    { name: 'specs.repo_sync.pushes' },
  )
}

/** The files under `roots`, and those of `paths` beside them, at the head of a branch, by path; null when there is no such branch, or the host refuses to be read until somebody changes that. */
async function filesOf(host: GitHostClient, ref: RepoRef, branch: string, roots: readonly string[], paths: readonly string[]): Promise<{ commitSha: string; files: Map<string, string> } | null> {
  try {
    const head = await host.getBranchHead(ref, branch)
    return head && { commitSha: head.commitSha, files: new Map((await host.readTree(ref, head.treeSha, roots, paths)).map((f) => [f.path, f.sha])) }
  } catch (err) {
    const f = hostFailureOf(err)
    if (f && f.kind !== 'rate_limited' && !(f.kind === 'unavailable' && f.retry)) return null
    throw err
  }
}

/** Compares the files of the default branch with what was last synced; returns the paths that are another text there. */
export async function lookAtDefaultBranch(env: Pick<ExportEnv, 'db' | 'host'>, orgId: string, projectId: string, repositoryId: string): Promise<string[]> {
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await findOpenProject(tx, projectId))) return null
      const states = [...(await syncStates(tx, repositoryId)).values()]
      // none any more once the repository is disconnected
      return states.length === 0 ? null : { repo: await connectedRepository(tx, projectId, repositoryId), states }
    },
    { name: 'specs.repo_sync.pushed.read' },
  )
  if (!read || read.repo.removed || !read.repo.defaultBranch || !readsFilesOf(read.repo.provider)) return []
  const ref = repoRefOf(orgId, read.repo)
  const head = await filesOf(env.host(orgId, read.repo), ref, read.repo.defaultBranch, rootsOfRepo(read.repo), read.states.map((s) => s.path))
  if (!head) return []
  const there = head.files
  const changed = read.states.filter((s) => there.has(s.path) && there.get(s.path) !== s.baseBlobSha)
  await env.db.withOrg(orgId, (tx) => markChangedThere(tx, repositoryId, head.commitSha, changed), { name: 'specs.repo_sync.pushed.write' })
  return changed.map((s) => s.path).sort()
}

export function registerRepoSyncPushJob(registry: JobRegistry, deps: { env: () => ExportEnv; enabled: (orgId: string) => boolean }): void {
  registry.register(PUSHED_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (!ctx.orgId || !deps.enabled(ctx.orgId)) return
      await lookAtDefaultBranch(deps.env(), ctx.orgId, String(payload.projectId), String(payload.repositoryId))
    },
  })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes the looks to the bus (worker role); registering again on the same bus replaces the subscription. */
export function registerRepoSyncPushes(o: RepoSyncPushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(REPO_SYNC_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await lookAtPushedSpecs(o, e)
  })
  const remove = () => {
    if (registered.get(o.bus) !== remove) return
    registered.delete(o.bus)
    off()
  }
  registered.set(o.bus, remove)
  return remove
}
