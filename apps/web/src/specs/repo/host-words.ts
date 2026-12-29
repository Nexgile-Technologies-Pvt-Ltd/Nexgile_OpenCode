/**
 * The words for what a repository's Git host, or the connection to it, says no to: by `details.reason`, never the
 * English `message` (PLT-01). Every page of Specs reads code from a host, so `specsProblem` uses them for all of them;
 * what is only said to somebody who sends something to a repository stays in `./model`.
 */
import { codeOf, detailString, reasonOf, statusOf } from '../../shell/errors'

export interface HostProblem {
  key: string
  /** A retry may work: the host is busy or not answering. */
  retryable?: boolean
}

const HOST_KEYS: Readonly<Record<string, string>> = {
  installation_suspended: 'specs.repo.errors.installationSuspended',
  installation_removed: 'specs.repo.errors.installationRemoved',
  provider_not_supported: 'specs.repo.errors.providerNotSupported',
  repository_archived: 'specs.repo.errors.repositoryArchived',
  repository_not_there: 'specs.repo.errors.repositoryNotThere',
  github_rate_limited: 'specs.repo.errors.githubUnavailable',
  github_unavailable: 'specs.repo.errors.githubUnavailable',
  github_app_not_configured: 'specs.repo.errors.githubNotConfigured',
  gitlab_access_unavailable: 'specs.repo.errors.gitlabAccessUnavailable',
  gitlab_rate_limited: 'specs.repo.errors.gitlabUnavailable',
  gitlab_unavailable: 'specs.repo.errors.gitlabUnavailable',
  azure_devops_access_unavailable: 'specs.repo.errors.azureDevOpsAccessUnavailable',
  azure_devops_rate_limited: 'specs.repo.errors.azureDevOpsUnavailable',
  azure_devops_unavailable: 'specs.repo.errors.azureDevOpsUnavailable',
  bitbucket_access_unavailable: 'specs.repo.errors.bitbucketAccessUnavailable',
  bitbucket_rate_limited: 'specs.repo.errors.bitbucketUnavailable',
  bitbucket_unavailable: 'specs.repo.errors.bitbucketUnavailable',
  relay_credential_refused: 'specs.repo.errors.relayCredentialRefused',
  relay_not_listed: 'specs.repo.errors.relayNotListed',
  relay_unavailable: 'specs.repo.errors.relayUnavailable',
}

/** `repository_removed`: from which connection; GitHub's installation when it is not said. */
const REMOVED_KEYS: Readonly<Record<string, string>> = {
  gitlab: 'specs.repo.errors.repositoryRemovedGitLab',
  azure_devops: 'specs.repo.errors.repositoryRemovedAzureDevOps',
  bitbucket: 'specs.repo.errors.repositoryRemovedBitbucket',
}

/** What the host or its connection refused; null for every other failure. */
export function hostProblem(error: unknown): HostProblem | null {
  const reason = reasonOf(error)
  if (!reason) return null
  if (reason === 'repository_removed') {
    const provider = detailString(error, 'provider')
    return { key: provider && Object.hasOwn(REMOVED_KEYS, provider) ? REMOVED_KEYS[provider]! : 'specs.repo.errors.repositoryRemoved' }
  }
  if ((reason === 'azure_devops_access_unavailable' || reason === 'bitbucket_access_unavailable') && detailString(error, 'cause') === 'turned_off') return { key: 'specs.repo.errors.disabled' }
  if (!Object.hasOwn(HOST_KEYS, reason)) return null
  return { key: HOST_KEYS[reason]!, ...(codeOf(error) === 'unavailable' || statusOf(error) === 503 ? { retryable: true } : {}) }
}
