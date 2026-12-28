/**
 * The commit of a pull request, for a file of evidence (LNK-4). Nothing of it is stored with a work item, so the repository's host is
 * asked when the file is made: the commit that the merge made, else the newest one of its branch. A host that does not answer in time
 * stops nothing: the file then says that the commit is not known.
 */
import type { AppDeps } from '../../../http/deps.ts'
import type { GitHostClient } from '../../repo-sync/git-host.ts'
import { hostOn, repoSyncHost, type RepositoryPlace } from '../../repo-sync/hosts.ts'
import { idOf } from '../refs.ts'
import type { EvidenceEnv, EvidenceRequest } from './facts.ts'

export interface CommitsHost {
  isOn(orgId: string, provider: string): boolean
  open(orgId: string, repo: RepositoryPlace): Pick<GitHostClient, 'readPullRequest'>
}
export const commitsHost = (deps: AppDeps): CommitsHost => ({ isOn: hostOn(deps), open: repoSyncHost(deps, 'spec_pr_sync') })

/** Pull requests that are asked for in one file; more than a page has as a rule. */
const PULLS_MAX = 60
const AT_ONCE = 6
/** All of them together: a file is waited for. */
const WAIT_MS = 4_000

interface Repository extends RepositoryPlace {
  /** `spec_project_repositories.id` */
  id: string
  fullName: string
}

/** By the `ref` of the pull request; null for one whose commit nobody said. */
export async function commitsOf(env: EvidenceEnv, host: CommitsHost, i: Pick<EvidenceRequest, 'orgId' | 'projectId' | 'who'>, refs: readonly string[]): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>(refs.map((ref) => [ref, null]))
  const pulls = refs.slice(0, PULLS_MAX).flatMap((ref) => {
    const m = /^([a-z_]+)\/(.+)#(\d+)$/.exec(idOf(ref))
    return m ? [{ ref, provider: m[1]!, name: m[2]!, number: Number(m[3]) }] : []
  })
  const repositories = await env.db.withOrg(
    i.orgId,
    (tx) => tx.named('specs.connections.evidence_repositories')<Repository>`
      select c.id, r.id as "gitRepositoryId", r.installation_id as "installationId", r.full_name as "fullName", r.provider
      from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and r.removed_at is null
      where c.org_id = ${tx.orgId} and c.project_id = ${i.projectId}`,
    { userId: i.who.userId, name: 'specs.connections.evidence_repositories' },
  )
  const byName = new Map(repositories.filter((r) => host.isOn(i.orgId, r.provider)).map((r) => [`${r.provider}/${r.fullName.toLowerCase()}`, r]))
  const open = pulls.flatMap((p) => {
    const repository = byName.get(`${p.provider}/${p.name}`)
    return repository ? [{ ...p, repository }] : []
  })
  let next = 0
  const ask = async () => {
    while (next < open.length) {
      const { ref, number, repository } = open[next++]!
      const slash = repository.fullName.lastIndexOf('/')
      try {
        // a host that cannot read one leaves the commit unknown, and the file says so
        const pull = await host.open(i.orgId, repository).readPullRequest?.({ orgId: i.orgId, repositoryId: repository.id, owner: repository.fullName.slice(0, slash), name: repository.fullName.slice(slash + 1) }, number)
        found.set(ref, pull ? (pull.mergeCommitSha ?? pull.headSha) : null)
      } catch (err) {
        env.log.warn('The commit of a pull request could not be read', { event: 'specs.connections.evidence_commit_failed', provider: repository.provider, err })
      }
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, WAIT_MS)))
  await Promise.race([Promise.all(Array.from({ length: AT_ONCE }, ask)), late]).finally(() => clearTimeout(timer))
  // what comes after the time is up changes nothing in the file any more
  return new Map(found)
}
