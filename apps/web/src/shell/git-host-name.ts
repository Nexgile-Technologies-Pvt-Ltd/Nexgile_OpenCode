/**
 * RPO-2.1: the name of a repository's Git host for a sentence ("GitLab did not answer"). Answers leave `provider` out for a
 * GitHub repository.
 */
import type { SpecsRepositoryProvider } from '@nexgile/platform-client'

const HOST_KEYS: Readonly<Record<SpecsRepositoryProvider, string>> = {
  github: 'web.gitHost.github',
  gitlab: 'web.gitHost.gitlab',
  azure_devops: 'web.gitHost.azureDevOps',
  generic: 'web.gitHost.generic',
  // an imported database (DBR-1.2), which the platform keeps itself
  import: 'web.gitHost.import',
}

export const hostNameKey = (provider: SpecsRepositoryProvider | undefined): string => HOST_KEYS[provider ?? 'github']
