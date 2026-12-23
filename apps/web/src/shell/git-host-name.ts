/**
 * RPO-2.1: the name of a repository's Git host for a sentence ("GitLab did not answer"). Answers leave `provider` out for a
 * GitHub repository.
 */
import type { SpecsRepositoryProvider } from '@nexgile/platform-client'

const HOST_KEYS: Readonly<Record<SpecsRepositoryProvider, string>> = {
  github: 'web.gitHost.github',
  gitlab: 'web.gitHost.gitlab',
  azure_devops: 'web.gitHost.azureDevOps',
  bitbucket: 'web.gitHost.bitbucket',
  generic: 'web.gitHost.generic',
  // an imported database (DBR-1.2) or uploaded code (RPO-17), which the platform keeps itself
  import: 'web.gitHost.import',
}

export const hostNameKey = (provider: SpecsRepositoryProvider | undefined): string => HOST_KEYS[provider ?? 'github']

/** The reasons of a refusal because a host takes a connection's credential no more. */
export const HOST_ACCESS_REASONS: ReadonlySet<string> = new Set(['gitlab_access_unavailable', 'azure_devops_access_unavailable', 'bitbucket_access_unavailable'])
