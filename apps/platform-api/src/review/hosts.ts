/** The code host of a repository as the automatic review uses it (PRQ-1). PRQ-3 adds GitLab, Azure DevOps and Bitbucket here. */
import type { ReviewEnv } from './env.ts'
import { gitHubReviewHost } from './github-host.ts'
import type { ReviewHost } from './host.ts'
import type { ReviewRepositoryRow } from './store.ts'

/** The hosts whose pull requests can be reviewed. */
export const REVIEW_PROVIDERS = ['github'] as const
export const canBeReviewed = (provider: string): boolean => (REVIEW_PROVIDERS as readonly string[]).includes(provider)

/** Null: nothing can be read or written there from this service. */
export function hostOf(env: Pick<ReviewEnv, 'github'>, orgId: string, repository: Pick<ReviewRepositoryRow, 'id' | 'fullName' | 'provider' | 'installationId'>): ReviewHost | null {
  const { client, tokens, botLogin } = env.github
  const { installationId, provider } = repository
  if (provider !== 'github' || !tokens || !installationId) return null
  return gitHubReviewHost({
    client,
    repository: repository.fullName,
    botLogin,
    token: async (set) => (await tokens.installationToken({ orgId, installationId, repositoryIds: [repository.id], permissionSet: set, purpose: 'platform' })).token,
  })
}

/** The page of a pull request on its host, with the place of a comment beside a line, or of one below it. */
export function pullRequestUrl(repository: Pick<ReviewRepositoryRow, 'provider' | 'htmlUrl'>, prNumber: number, at: { finding: number } | { comment: number } | null = null): string | null {
  if (repository.provider !== 'github' || !repository.htmlUrl || !/^https?:\/\//.test(repository.htmlUrl)) return null
  const place = at === null ? '' : 'finding' in at ? `#discussion_r${at.finding}` : `#issuecomment-${at.comment}`
  return `${repository.htmlUrl.replace(/\/+$/, '')}/pull/${prNumber}${place}`
}
