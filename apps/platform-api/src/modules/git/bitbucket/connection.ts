/**
 * RPO-4 (#973): what `connections.ts` and the daily check need of a Bitbucket connection: a client for its place, a
 * repository as it is stored, and what went wrong as the part of the request it is about.
 *
 * `base_url`, `account_login` and `account_type` are the place (`place.ts`). A repository's `external_id` is
 * `<its id at Bitbucket>@<installation>`, so a renamed one stays the same repository with new addresses.
 */
import { ApiError } from '../../../http/errors.ts'
import { SafeFetchError } from '../../../http/safe-fetch.ts'
import type { GitHubRepoInput } from '../github/store.ts'
import { ConnectionInputError, HostUnavailableError, hostProblem, type FetchRules } from '../gitlab.ts'
import { BITBUCKET_API_HOST, BitbucketApi, BitbucketBusyError, BitbucketRefusedError, type BitbucketPatience, type BitbucketShared } from './api.ts'
import { BitbucketPlaceError, inspectCloud, type BitbucketPlaceInfo, type BitbucketRepository } from './cloud.ts'
import type { UrlProblem } from '../url-normalise.ts'
import { BITBUCKET_CLOUD_HOST, bitbucketPlaceOf, productOf, type BitbucketPlace } from './place.ts'

export const BITBUCKET_FLAG = 'cloud.bitbucket'
/** The hosts of Bitbucket Cloud, for which a fake answers in development (`BITBUCKET_FAKE_URL`). */
export const BITBUCKET_CLOUD_HOSTS = [BITBUCKET_CLOUD_HOST, BITBUCKET_API_HOST] as const

export interface BitbucketDeps {
  /** What the connections of this process share. */
  bitbucket: BitbucketShared
  now(): number
  /** The kill switch; on when left out. */
  bitbucketEnabled?(orgId: string): boolean
}

/** 403 while the kill switch is off: nothing is asked of Bitbucket. */
export function requireBitbucket(deps: BitbucketDeps, orgId: string): void {
  if (deps.bitbucketEnabled && !deps.bitbucketEnabled(orgId)) throw new ApiError('feature_disabled', 'Bitbucket is turned off for now.', { details: { flag: BITBUCKET_FLAG } })
}

export const bitbucketApi = (deps: BitbucketDeps, rules: FetchRules, at: { baseUrl: string; host: string }, token: string, patience?: BitbucketPatience): BitbucketApi =>
  new BitbucketApi({ product: productOf(at.host), baseUrl: at.baseUrl, token, shared: deps.bitbucket, rules, now: deps.now, ...(patience ? { patience } : {}) })

/** The place that a person named, or what is wrong with the address. */
export function placeGiven(text: string): BitbucketPlace | UrlProblem {
  const place = bitbucketPlaceOf(text)
  return 'product' in place && place.product !== 'cloud' ? { problem: 'is not at bitbucket.org: a server of your own cannot be connected yet' } : place
}

/** The whole check of a token against its place, and the repositories there. `repositoryId`: of a connection of one repository, once it is known. */
export const inspectPlace = (api: BitbucketApi, place: BitbucketPlace, repositoryId: string | null = null): Promise<BitbucketPlaceInfo> => inspectCloud(api, place, { repositoryId })

export const bitbucketRepo = (repo: BitbucketRepository, installationId: string): GitHubRepoInput => ({
  externalId: `${repo.id}@${installationId}`,
  fullName: repo.fullName.slice(0, 512),
  defaultBranch: repo.defaultBranch,
  private: repo.private,
  archived: repo.archived,
  htmlUrl: repo.webUrl,
  cloneUrl: repo.cloneUrl,
  // of its last change; Bitbucket does not tell a push from another one
  pushedAt: repo.updatedAt?.toISOString() ?? null,
})

/**
 * What a check of a connection failed with. `refused`: the token, what it may do or the place is the reason, and `error`
 * names the part of the request; otherwise Bitbucket did not answer, which proves nothing.
 */
export function bitbucketProblem(err: unknown): { refused: boolean; error: ConnectionInputError } | null {
  if (err instanceof BitbucketPlaceError) return { refused: true, error: new ConnectionInputError(err.path, err.message, err.problem) }
  if (err instanceof BitbucketRefusedError) return { refused: true, error: new ConnectionInputError('token', err.message, 'token_refused') }
  if (err instanceof BitbucketBusyError) return { refused: false, error: new ConnectionInputError('baseUrl', err.message, 'too_many_requests') }
  if (err instanceof HostUnavailableError) return { refused: false, error: new ConnectionInputError('baseUrl', err.message, 'unreachable') }
  if (err instanceof SafeFetchError) {
    if (err.reason === 'too_large') return { refused: false, error: new ConnectionInputError('baseUrl', 'the list of repositories is too long to read', 'too_large') }
    try {
      return hostProblem(err)
    } catch (problem) {
      if (problem instanceof ConnectionInputError) return { refused: false, error: problem.reason === 'address_blocked' ? problem : new ConnectionInputError('baseUrl', problem.message, 'unreachable') }
      throw problem
    }
  }
  return null
}
