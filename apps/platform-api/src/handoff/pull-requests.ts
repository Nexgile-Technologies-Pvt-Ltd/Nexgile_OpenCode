/**
 * The pull requests of cloud runs at their Git hosts, whichever of the four it is: the description of one is read and written (CWK-4's first
 * lines). GitHub with an installation token that may write pull requests, GitLab, Azure DevOps and Bitbucket with the connection's
 * credential. Failures are the hosts' own errors (`hostFailureOf`).
 */
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../http/deps.ts'
import { AZURE_DESCRIPTION_MAX } from '../specs/repo-sync/azure-host-client.ts'
import { BITBUCKET_DESCRIPTION_MAX } from '../specs/repo-sync/bitbucket-host-client.ts'
import type { PullRequestState, RepoRef } from '../specs/repo-sync/git-host.ts'
import { repoSyncHost, type RepositoryPlace } from '../specs/repo-sync/hosts.ts'

/** What GitHub takes; GitLab takes more. */
const DESCRIPTION_MAX = 65_536

export interface RunRepository extends RepositoryPlace {
  /** `owner/name`. */
  fullName: string
  /** The longest description that its host keeps whole. */
  maxBodyChars: number
  /** Whether a page (`https://host/owner/name`) is the repository's. */
  isAt(page: string): boolean
}

export interface RunPullRequests {
  /** Null once the repository was removed, or for one that has no pull requests. */
  repository(tx: OrgTx, repositoryId: string): Promise<RunRepository | null>
  /** Null when there is none of this number. */
  read(orgId: string, repository: RunRepository, number: number): Promise<PullRequestState | null>
  write(orgId: string, repository: RunRepository, number: number, body: string): Promise<void>
}

/** By the repository's provider. */
export const BODY_LIMITS: Readonly<Record<string, number>> = { github: DESCRIPTION_MAX, gitlab: DESCRIPTION_MAX, azure_devops: AZURE_DESCRIPTION_MAX, bitbucket: BITBUCKET_DESCRIPTION_MAX }

const refOf = (orgId: string, { gitRepositoryId, fullName }: RunRepository): RepoRef => {
  const at = fullName.lastIndexOf('/')
  return { orgId, repositoryId: gitRepositoryId, owner: fullName.slice(0, Math.max(0, at)), name: fullName.slice(at + 1) }
}

export async function runRepository(tx: OrgTx, id: string): Promise<RunRepository | null> {
  const [row] = await tx.named('handoff.repository')<{ installationId: string; provider: string; fullName: string; htmlUrl: string }>`
    select installation_id as "installationId", provider, full_name as "fullName", html_url as "htmlUrl" from repositories where org_id = ${tx.orgId} and id = ${id} and removed_at is null`
  const maxBodyChars = row && BODY_LIMITS[row.provider]
  if (!row || !maxBodyChars) return null
  // a run links its pull request by GitHub's own address, wherever this service finds GitHub
  const page = (row.provider === 'github' ? `https://github.com/${row.fullName}` : row.htmlUrl.replace(/\/+$/, '')).toLowerCase()
  return { installationId: row.installationId, gitRepositoryId: id, provider: row.provider, fullName: row.fullName, maxBodyChars, isAt: (at) => at.toLowerCase() === page }
}

export function runPullRequests(deps: AppDeps): RunPullRequests {
  const host = repoSyncHost(deps, 'spec_pr_sync_comment')
  return {
    repository: runRepository,
    read: async (orgId, repository, number) => (await host(orgId, repository).readPullRequest?.(refOf(orgId, repository), number)) ?? null,
    write: (orgId, repository, number, body) => host(orgId, repository).updatePullRequestBody(refOf(orgId, repository), number, body),
  }
}
