/** The code host of a repository as the automatic review uses it: GitHub with its App (PRQ-1), the others with the credential of the organisation's connection (PRQ-3). */
import { pullRequestPage } from '../specs/repo-sync/host-pages.ts'
import type { ReviewEnv } from './env.ts'
import { gitHubReviewHost } from './github-host.ts'
import type { ReviewHost } from './host.ts'
import { azureTalks, azureThreadOf } from './hosts/azure-devops.ts'
import { bitbucketCloudTalks } from './hosts/bitbucket-cloud.ts'
import { bitbucketServerTalks } from './hosts/bitbucket-server.ts'
import { connectedReviewHost } from './hosts/connected.ts'
import { gitLabTalks } from './hosts/gitlab.ts'
import { productOf } from './hosts/words.ts'
import { rightNotes } from './missing-right.ts'
import type { ReviewRepositoryRow } from './store.ts'

/** The hosts whose pull requests can be reviewed. */
export const REVIEW_PROVIDERS = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const
/** Those whose webhooks are set up by hand, so that a repository may have none. */
export const LOOKED_AT: readonly string[] = ['gitlab', 'azure_devops', 'bitbucket']
export const canBeReviewed = (provider: string): boolean => (REVIEW_PROVIDERS as readonly string[]).includes(provider)

/** Null: nothing can be read or written there from this service. */
export function hostOf(
  env: Pick<ReviewEnv, 'github' | 'connected' | 'db' | 'now' | 'logger'>,
  orgId: string,
  repository: Pick<ReviewRepositoryRow, 'id' | 'fullName' | 'provider' | 'installationId' | 'htmlUrl' | 'missingFor' | 'missingRight'>,
): ReviewHost | null {
  const { installationId } = repository
  if (!installationId || !canBeReviewed(repository.provider)) return null
  const place = { installationId, gitRepositoryId: repository.id }
  const { gitlab, azure, bitbucket } = env.connected
  const product = productOf(repository)
  const rights = rightNotes(env, orgId, repository, product)
  switch (product) {
    case 'gitlab':
      return connectedReviewHost(gitLabTalks(gitlab(orgId, place)), rights)
    case 'azure_devops':
      return connectedReviewHost(azureTalks(azure(orgId, place)), rights)
    case 'bitbucket_cloud':
      return connectedReviewHost(bitbucketCloudTalks(bitbucket(orgId, place)), rights)
    case 'bitbucket_server':
      return connectedReviewHost(bitbucketServerTalks(bitbucket(orgId, place)), rights)
    case 'github': {
      const { client, tokens, botLogin } = env.github
      if (!tokens) return null
      return gitHubReviewHost({
        client,
        repository: repository.fullName,
        botLogin,
        token: async (set) => (await tokens.installationToken({ orgId, installationId, repositoryIds: [repository.id], permissionSet: set, purpose: 'platform' })).token,
      })
    }
  }
}

/** The page of a pull request on its host, with the place of a comment beside a line, or of one below it. */
export function pullRequestUrl(repository: Pick<ReviewRepositoryRow, 'provider' | 'htmlUrl'>, prNumber: number, at: { finding: number } | { comment: number } | null = null): string | null {
  const page = pullRequestPage(repository, prNumber)
  if (page === null || at === null) return page
  const id = 'finding' in at ? at.finding : at.comment
  switch (productOf(repository)) {
    case 'github':
      return `${page}#${'finding' in at ? 'discussion_r' : 'issuecomment-'}${id}`
    case 'gitlab':
      return `${page}#note_${id}`
    case 'azure_devops':
      return `${page}?discussionId=${azureThreadOf(id).thread}`
    case 'bitbucket_cloud':
      return `${page}/_/diff#comment-${id}`
    case 'bitbucket_server':
      return `${page}/overview?commentId=${id}`
  }
}
