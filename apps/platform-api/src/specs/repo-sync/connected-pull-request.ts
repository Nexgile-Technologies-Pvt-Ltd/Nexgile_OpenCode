/** The pull request that a person's address names, among the repositories connected to a project (SPC-10's links, QFX-1's urgent fixes). */
import type { OrgTx } from '@nexgile/db'
import { parsePullRequestUrl, type PullRequestHost } from '@nexgile/platform-client'
import { pullRequestAddressOf } from './host-pages.ts'

export interface PullRequestRepository {
  id: string
  fullName: string
  provider: PullRequestHost
  htmlUrl: string
}

export interface NamedPullRequest {
  /** Null when no connected repository has this address. */
  repository: PullRequestRepository | null
  number: number
  /** The repository as the address names it: `owner/name` on GitHub, else its page. */
  named: string
}

/** Null when the address is not one of a pull request or a merge request. GitHub's are found by the name, the others' by the repository's page. */
export async function connectedPullRequest(tx: OrgTx, projectId: string, url: string): Promise<NamedPullRequest | null> {
  const address = pullRequestAddressOf(url)
  if (!address) return null
  const onGitHub = parsePullRequestUrl(url.trim())
  const [repository] = await tx.named('specs.pull_requests.connected_repository')<PullRequestRepository>`
    select r.id, r.full_name as "fullName", r.provider, r.html_url as "htmlUrl"
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null
      and ((r.provider = 'github' and lower(r.full_name) = lower(${onGitHub?.repo ?? ''})) or (r.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket') and lower(rtrim(r.html_url, '/')) = lower(${address.base})))
    limit 1`
  return { repository: repository ?? null, number: address.number, named: onGitHub?.repo ?? address.base }
}
