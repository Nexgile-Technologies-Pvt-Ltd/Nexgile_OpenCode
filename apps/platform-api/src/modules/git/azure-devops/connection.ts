/**
 * RPO-3.1 (#970): what `connections.ts` and the daily check need of an Azure DevOps connection: a client for its
 * organisation, a repository as it is stored, and what went wrong as the part of the request it is about.
 *
 * `base_url` is `https://dev.azure.com/<organisation>`, `account_login` the organisation, `account_type` `organization`.
 * A repository's `external_id` is `<its id at Azure DevOps>@<installation>`, so a renamed one, or one whose project was
 * renamed, stays the same repository with new addresses.
 */
import { ApiError } from '../../../http/errors.ts'
import { SafeFetchError } from '../../../http/safe-fetch.ts'
import type { GitHubRepoInput } from '../github/store.ts'
import { ConnectionInputError, HostUnavailableError, hostProblem, type FetchRules } from '../gitlab.ts'
import { AZURE_DEVOPS_ENTITLEMENTS_HOST, AzureBusyError, AzureDevOpsApi, AzureRefusedError, type AzureShared } from './api.ts'
import { AzureSignInError, EntraTokens, type AzureCredential } from './entra.ts'
import { AZURE_DEVOPS_HOST, organisationOf } from './names.ts'
import { AzureOrganisationError, repositoryAddress, type AzureRepository } from './organisation.ts'
import { AzurePace } from './pace.ts'

export const AZURE_DEVOPS_FLAG = 'cloud.azure_devops'
/** The hosts a fake answers for in development (`AZURE_DEVOPS_FAKE_URL`). */
export const AZURE_HOSTS = [AZURE_DEVOPS_HOST, AZURE_DEVOPS_ENTITLEMENTS_HOST, 'login.microsoftonline.com'] as const

/** What the connections of this process share, over its clock. */
export function createAzureShared(now: () => number): AzureShared {
  return { tokens: new EntraTokens(now), pace: new AzurePace(), sleep: (ms) => Bun.sleep(ms) }
}

export interface AzureDeps {
  azure: AzureShared
  now(): number
  /** The kill switch; on when left out. */
  azureEnabled?(orgId: string): boolean
}

/** 403 while the kill switch is off: nothing is asked of Azure DevOps. */
export function requireAzure(deps: AzureDeps, orgId: string): void {
  if (deps.azureEnabled && !deps.azureEnabled(orgId)) throw new ApiError('feature_disabled', 'Azure DevOps is turned off for now.', { details: { flag: AZURE_DEVOPS_FLAG } })
}

export function azureApi(deps: AzureDeps, rules: FetchRules, baseUrl: string, credential: AzureCredential, patienceMs?: number): AzureDevOpsApi {
  const found = organisationOf(baseUrl)
  if ('problem' in found) throw new Error('git connections: not an Azure DevOps organisation')
  return new AzureDevOpsApi({ organisation: found.organisation, credential, shared: deps.azure, rules, now: deps.now, ...(patienceMs === undefined ? {} : { patienceMs }) })
}

export type AzureRepoInput = GitHubRepoInput & { canPush: boolean | null }

export function azureRepo(repo: AzureRepository & { canPush: boolean | null }, organisation: string, installationId: string): AzureRepoInput {
  const { fullName, url } = repositoryAddress(organisation, repo)
  return {
    externalId: `${repo.id}@${installationId}`,
    fullName: fullName.slice(0, 512),
    defaultBranch: repo.defaultBranch,
    private: repo.private,
    // turned off at Azure DevOps: nothing can be read or pushed until it is on again
    archived: repo.disabled,
    htmlUrl: url,
    cloneUrl: url,
    // the list does not say when a repository was pushed to
    pushedAt: null,
    canPush: repo.canPush,
  }
}

/**
 * What a check of a connection failed with. `refused`: the credential, its access or the organisation is the reason, and
 * `error` names the part of the request; otherwise Azure DevOps or Microsoft did not answer, which proves nothing.
 */
export function azureProblem(err: unknown): { refused: boolean; error: ConnectionInputError } | null {
  if (err instanceof AzureSignInError) return { refused: true, error: new ConnectionInputError(`signIn.${err.field}`, err.message, err.problem) }
  if (err instanceof AzureOrganisationError) return { refused: true, error: new ConnectionInputError(err.path, err.message, err.problem) }
  if (err instanceof AzureRefusedError) return { refused: true, error: new ConnectionInputError('signIn', err.message, 'token_refused') }
  if (err instanceof AzureBusyError) return { refused: false, error: new ConnectionInputError('baseUrl', err.message, 'too_many_requests') }
  if (err instanceof HostUnavailableError) return { refused: false, error: new ConnectionInputError('baseUrl', err.message, 'unreachable') }
  if (err instanceof SafeFetchError) {
    if (err.reason === 'too_large') return { refused: false, error: new ConnectionInputError('baseUrl', "the organisation's list of repositories is too long to read", 'too_large') }
    try {
      return hostProblem(err)
    } catch (problem) {
      if (problem instanceof ConnectionInputError) return { refused: false, error: problem.reason === 'address_blocked' ? problem : new ConnectionInputError('baseUrl', problem.message, 'unreachable') }
      throw problem
    }
  }
  return null
}
