/**
 * RPO-2.2: every path a push changed, asked of the repository's host when the push's own message cannot list them all, as
 * none of GitLab's can (`GitPush.complete`, modules/git/push.ts).
 *
 * GitLab and Azure DevOps compare the two commits whatever their history (`changedFiles`, `changedPaths`), so a forced push is
 * answered too: a path that is gone and one that came both count, which makes a rename its two paths. Null for a commit that
 * is not there and a comparison the host cut (more than 3,000 files on GitLab.com and of Azure DevOps): never taken for
 * "nothing changed". Null too for a host that compares from the merge base only (GitHub), where the answer is the push only
 * when the branch moved forward.
 */
import type { AppDeps } from '../../http/deps.ts'
import { unreadable } from '../design-docs/coverage.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import type { GitHostClient, RepoRef } from './git-host.ts'
import { hostFailureOf } from './host-errors.ts'
import { connectedRepository } from './store.ts'

/** The paths that differ between the commits a push went from and to; null when the host cannot tell them all. */
export async function pathsOfPush(host: GitHostClient, ref: RepoRef, before: string, after: string): Promise<string[] | null> {
  if (host.changedPaths) {
    const direct = await host.changedPaths(ref, before, after)
    return direct && !direct.truncated ? direct.paths : null
  }
  const c = (await host.changedFiles?.(ref, before, after)) ?? null
  return c && !c.truncated ? [...new Set(c.files.map((f) => f.path))] : null
}

/** A push to a repository connected to a project, by the project's connection. */
export interface ConnectedPush {
  projectId: string
  connectionId: string
  before: string
  after: string
}

/**
 * `pathsOfPush` for the automations' trigger. Null when the repository is not read here (a kill switch, no credential
 * that works, removed). Throws when the host may answer later, so that a job tries again.
 */
export async function connectedPushPaths(deps: AppDeps, orgId: string, push: ConnectedPush): Promise<string[] | null> {
  const env = coverageEnv(deps)
  const repo = await env.db.withOrg(orgId, (tx) => connectedRepository(tx, push.projectId, push.connectionId), { name: 'specs.repo_sync.push_paths' })
  if (unreadable(env, orgId, repo) !== null) return null
  try {
    return await pathsOfPush(env.host(orgId, repo), { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, push.before, push.after)
  } catch (err) {
    const f = hostFailureOf(err)
    if (f && f.kind !== 'rate_limited' && !(f.kind === 'unavailable' && f.retry)) return null
    throw err
  }
}
