/**
 * PRQ-7: what the Git servers say about the signature of a commit, and where an account there enters a key.
 *
 * | Server | Says it | Where |
 * | --- | --- | --- |
 * | GitHub | `verification` of a commit, with a reason | https://docs.github.com/en/rest/commits/commits |
 * | GitLab | `GET …/repository/commits/:sha/signature`, 404 for one without | https://docs.gitlab.com/api/commits/#get-signature-of-a-commit |
 * | Bitbucket Cloud | shows it on its pages only (https://jira.atlassian.com/browse/BCLOUD-23692) | |
 * | Bitbucket Data Center | checks it when somebody pushes, where that hook is on | https://confluence.atlassian.com/bitbucketserver/verify-commit-signatures-1279066195.html |
 * | Azure DevOps | nothing in its documents about signatures (read 2026-12-31) | |
 *
 * The organisation's own access asks, never a person's.
 */
import type { GitProvider, SignatureDoubt, SigningPlace } from '@nexgile/platform-client'
import type { AppDeps } from '../../../http/deps.ts'
import type { GitRemote } from '../../../specs/repo-sync/git-fetch.ts'
import { productOf } from '../bitbucket/place.ts'
import { rulesOf } from '../connections.ts'
import { GitHubRequestError, isGitHubUnavailable } from '../github/client.ts'
import { GitHubTokenRefusedError } from '../github/tokens.ts'
import { HostUnavailableError, sendGitLab, type FetchRules } from '../gitlab.ts'
import { ownAccess } from '../person/at-server.ts'
import { basic } from '../person/host-git.ts'
import { HostAway } from '../person/hosts.ts'
import { PersonRefusal } from '../person/words.ts'
import type { PersonRepository } from '../person/workspace.ts'
import { credentialOf, tokenOf } from '../token-store.ts'
import { SafeFetchError } from '../../../http/safe-fetch.ts'
import type { SignedRepository } from './workspace.ts'

/** What a server says of one commit; null: it does not know the commit (any more). `unsaid`: it says nothing about signatures. */
export type SignatureSaid = { result: 'verified' } | { result: 'unverified'; doubt: SignatureDoubt } | { result: 'unsaid' }

export const saysSignatures = (provider: GitProvider): boolean => provider === 'github' || provider === 'gitlab'

/** Where an account enters a public key; null: the server does not check signatures. */
export function keyPageOf(provider: SigningPlace['provider'], baseUrl: string): string | null {
  switch (provider) {
    case 'github': return `${baseUrl}/settings/ssh/new`
    case 'gitlab': return `${baseUrl}/-/user_settings/ssh_keys`
    case 'bitbucket': return productOf(new URL(baseUrl).host) === 'cloud' ? 'https://bitbucket.org/account/settings/ssh-keys/' : `${baseUrl}/plugins/servlet/ssh/account/keys`
    case 'azure_devops': return null
  }
}

/** https://docs.github.com/en/rest/commits/commits, "Signature verification object". */
const AT_GITHUB: Readonly<Record<string, SignatureDoubt>> = {
  unknown_key: 'unknown_key', not_signing_key: 'unknown_key', no_user: 'no_account', unverified_email: 'address', bad_email: 'address', expired_key: 'ended',
}
/** `CommitSignature` of GitLab: https://gitlab.com/gitlab-org/gitlab/-/blob/master/app/models/concerns/enums/commit_signature.rb */
const AT_GITLAB: Readonly<Record<string, SignatureDoubt>> = { unknown_key: 'unknown_key', unverified_key: 'unknown_key', same_user_different_email: 'address', other_user: 'address', revoked_key: 'ended' }

const objectOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const textOf = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Commits in one answer of GitHub, and how many answers one look reads. */
const PAGE = 100
const GITHUB_CALLS = 12
const GITLAB_CALLS = 100

/**
 * What the server says of these commits of one repository, the newest first. One that is missing in the answer was not asked for.
 * Throws `HostAway` when the server does not answer, and `PersonRefusal` while the organisation's connection does not work.
 */
export async function signaturesAt(deps: AppDeps, orgId: string, repository: SignedRepository, shas: readonly string[], signal?: AbortSignal): Promise<Map<string, SignatureSaid | null>> {
  if (repository.provider === 'github') return atGitHub(deps, orgId, repository, shas)
  if (repository.provider === 'gitlab') return atGitLab(deps, orgId, repository, shas, signal)
  return new Map(shas.map((sha) => [sha, { result: 'unsaid' }]))
}

async function atGitHub(deps: AppDeps, orgId: string, repository: SignedRepository, shas: readonly string[]): Promise<Map<string, SignatureSaid | null>> {
  const said = new Map<string, SignatureSaid | null>()
  if (!deps.git.tokens) throw new HostAway('GitHub is not set up here.')
  try {
    const { token } = await deps.git.tokens.installationToken({ orgId, installationId: repository.installationId, repositoryIds: [repository.id], permissionSet: 'repository_read', purpose: 'platform' })
    for (let calls = 0; calls < GITHUB_CALLS; calls++) {
      const tip = shas.find((sha) => !said.has(sha))
      if (tip === undefined) break
      try {
        // the ones that were made before it are mostly in the same answer
        const { data } = await deps.git.client.request<unknown>({
          endpoint: 'repository.commit_signatures', path: `/repos/${repository.fullName}/commits`, query: { sha: tip, per_page: shas.length === 1 ? 1 : PAGE }, auth: { kind: 'token', token }, rateLimitKey: repository.installationId,
        })
        for (const one of Array.isArray(data) ? data : []) {
          const sha = textOf(objectOf(one).sha)
          if (!shas.includes(sha) || said.has(sha)) continue
          const { verified, reason } = objectOf(objectOf(objectOf(one).commit).verification)
          if (/_unavailable$|_error$|ocsp_pending/.test(textOf(reason))) throw new HostAway('GitHub could not check the signature now.')
          said.set(sha, verified === true ? { result: 'verified' } : { result: 'unverified', doubt: AT_GITHUB[textOf(reason)] ?? 'other' })
        }
        if (!said.has(tip)) said.set(tip, null)
      } catch (err) {
        // a branch that somebody rewrote: the commit is gone there
        if (!(err instanceof GitHubRequestError) || (err.status !== 404 && err.status !== 409 && err.status !== 422)) throw err
        said.set(tip, null)
      }
    }
  } catch (err) {
    if (isGitHubUnavailable(err)) throw new HostAway('GitHub did not answer.')
    if (err instanceof GitHubRequestError || err instanceof GitHubTokenRefusedError) throw new PersonRefusal(403, 'GitHub does not let the organisation\'s App read this repository.')
    throw err
  }
  return said
}

async function atGitLab(deps: AppDeps, orgId: string, repository: SignedRepository, shas: readonly string[], signal?: AbortSignal): Promise<Map<string, SignatureSaid | null>> {
  const { token, rules } = await accessTo(deps, orgId, repository)
  const said = new Map<string, SignatureSaid | null>()
  for (const sha of shas.slice(0, GITLAB_CALLS)) {
    signal?.throwIfAborted()
    try {
      const answer = await sendGitLab(repository.baseUrl, `/projects/${encodeURIComponent(repository.fullName)}/repository/commits/${sha}/signature`, token, rules)
      // the same words for a commit that is gone and for one without a signature
      if (answer.status === 404) said.set(sha, null)
      else if (answer.status >= 300) throw new PersonRefusal(403, 'GitLab does not let the organisation\'s connection read signatures.')
      else {
        const status = textOf(objectOf(answer.json).verification_status)
        said.set(sha, status.startsWith('verified') ? { result: 'verified' } : { result: 'unverified', doubt: AT_GITLAB[status] ?? 'other' })
      }
    } catch (err) {
      if (err instanceof HostUnavailableError || err instanceof SafeFetchError) throw new HostAway('GitLab did not answer.')
      throw err
    }
  }
  return said
}

/** The connection's token, also of a server that only a relay in the customer's network reaches (RPO-9). */
async function accessTo(deps: AppDeps, orgId: string, repository: SignedRepository): Promise<{ user: string; token: string; rules: FetchRules }> {
  const { gitTokens } = deps
  const found = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const credential = await credentialOf(tx, repository.installationId)
      if (!credential || credential.state !== 'valid' || (credential.tokenExpiresAt && credential.tokenExpiresAt.getTime() <= deps.now())) return null
      const token = await tokenOf(tx, gitTokens.decryptForOrg, repository.installationId)
      return token ? { user: credential.username, token, rules: rulesOf(gitTokens, { orgId, credential }) } : null
    },
    { name: 'git.signing.access' },
  )
  if (!found) throw new PersonRefusal(403, 'The organisation\'s connection to this Git server has no access that works: replace it under Settings, Git.')
  return found
}

/** How the platform's own Git speaks with the repository, with the right to push. */
export async function remoteOf(deps: AppDeps, orgId: string, repository: SignedRepository): Promise<GitRemote> {
  const { cloneUrl } = repository
  if (repository.isRelayed) {
    const { user, token, rules } = await accessTo(deps, orgId, repository)
    return { cloneUrl, authorization: basic(user, token), rules }
  }
  const { authorization } = await ownAccess({ deps, who: { orgId, workspaceId: '' }, repository: { ...repository, defaultBranch: null } as PersonRepository })
  // GitHub's address is the deployment's own, which may be in its own network; the others are the customers'
  return { cloneUrl, authorization, rules: repository.provider === 'github' ? { via: (url, init) => fetch(url, init) } : rulesOf(deps.gitTokens) }
}
