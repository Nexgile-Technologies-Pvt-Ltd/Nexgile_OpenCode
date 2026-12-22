/**
 * RPO-2.1: the name of a repository's Git host for a sentence ("GitLab did not answer"). Answers leave `provider` out for a
 * GitHub repository.
 */
import type { GitProvider } from '@nexgile/platform-client'

const HOST_KEYS: Readonly<Record<GitProvider, string>> = {
  github: 'web.gitHost.github',
  gitlab: 'web.gitHost.gitlab',
  generic: 'web.gitHost.generic',
}

export const hostNameKey = (provider: GitProvider | undefined): string => HOST_KEYS[provider ?? 'github']
