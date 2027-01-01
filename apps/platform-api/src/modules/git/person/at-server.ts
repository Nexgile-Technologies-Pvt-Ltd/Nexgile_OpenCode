/**
 * PRQ-6: one request of a workspace's Git that the platform passes on to the Git server of a repository: how the server is reached,
 * and the organisation's own access to it, for what is not done as a person (fetches, and the files of Git LFS).
 */
import type { AppDeps } from '../../../http/deps.ts'
import { checkTarget, readBeginning, SafeFetchError } from '../../../http/safe-fetch.ts'
import { leave } from '../../installation/gate.ts'
import { azureRunnerTokens } from '../azure-devops/runner-token.ts'
import { rulesOf } from '../connections.ts'
import { GitHubError, isGitHubUnavailable } from '../github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../github/tokens.ts'
import { GitTokenUnavailableError } from '../token-credentials.ts'
import { credentialOf, tokenOf } from '../token-store.ts'
import { basic } from './host-git.ts'
import { HostAway } from './hosts.ts'
import { hostName, PersonRefusal } from './words.ts'
import type { PersonRepository, Place } from './workspace.ts'

export interface Job<P extends Place = Place> {
  deps: AppDeps
  who: P
  repository: PersonRepository
  userAgent: string
  /** Ends when the runner goes away, or when it may not any more. */
  signal: AbortSignal
}

/** What a question to the server needs of a job. */
export type Asking = Pick<Job, 'deps' | 'repository' | 'userAgent' | 'signal'>

/**
 * Asks the server. The addresses of GitHub are the deployment's; every other is a customer's, and is checked before each request as
 * `safeFetch` does it. No redirect is followed here. Throws `HostAway` when nothing answers.
 */
export async function askServer({ deps, repository, userAgent, signal }: Asking, url: string, authorization: string, init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string>; duplex?: 'half' } = {}): Promise<Response> {
  const asked: RequestInit = {
    signal, ...init, redirect: 'manual',
    // Azure DevOps answers with a page to sign in otherwise
    headers: { ...init.headers, authorization, 'user-agent': userAgent, ...(repository.provider === 'azure_devops' ? { 'x-tfs-fedauthredirect': 'Suppress' } : {}) },
  }
  try {
    leave('git_host')
    if (repository.provider === 'github') return await fetch(url, asked)
    const rules = rulesOf(deps.gitTokens)
    await checkTarget(url, rules)
    return await (rules.fetch ?? fetch)(url, asked)
  } catch (err) {
    // its time was over: the server says nothing, and this is no failure of ours
    if (signal.aborted && (signal.reason as Error | undefined)?.name === 'TimeoutError') throw new HostAway('The Git server did not answer in time.')
    if (signal.aborted && signal.reason instanceof Error) throw signal.reason
    throw new HostAway(err instanceof SafeFetchError ? `The Git server may not be asked (${err.reason}).` : 'The Git server did not answer.')
  }
}

/** Where a server says no, its first words tell why. */
const NO_MAX_BYTES = 20_000
/** The branches and tags of one of the largest repositories that there are. */
export const REFS_MAX_BYTES = 64 * 1024 * 1024

/** The whole answer of a server, which has `most` bytes at the most. Throws `HostAway` when it has more, or breaks off. */
export async function wholeAnswer(res: Response, most: number): Promise<Uint8Array<ArrayBuffer>> {
  const { bytes, isWhole } = await readBeginning(res, most).catch(() => { throw new HostAway('The Git server broke off its answer.') })
  if (!isWhole) throw new HostAway('The Git server answered with too much.')
  return bytes
}

/** What `refusalOf` looks at. An answer that breaks off says nothing. */
export const wordsOfNo = (res: Response): Promise<string> => readBeginning(res, NO_MAX_BYTES).then(({ bytes }) => new TextDecoder().decode(bytes), () => '')

/** The organisation's own access, as its server takes it for Git, and what must be in no answer. */
export interface OwnAccess {
  authorization: string
  secrets: readonly string[]
}

const asBasic = (user: string, token: string): OwnAccess => ({ authorization: basic(user, token), secrets: [token, basic(user, token).slice('Basic '.length)] })

const SEE_TO_IT = 'an owner or admin must see to it (Settings, Git).'

/** Why the organisation's GitHub App gets no access, as a sentence that says who does something about it; anything else as it is. */
export function noAccessAtGitHub(err: unknown): unknown {
  if (isGitHubUnavailable(err)) return new HostAway('GitHub did not answer.')
  if (err instanceof GitHubInstallationUnavailableError) {
    return new PersonRefusal(403, err.reason === 'suspended' ? `The organisation's GitHub App is suspended on GitHub: ${SEE_TO_IT}` : `The organisation's GitHub App was removed from GitHub: ${SEE_TO_IT}`)
  }
  if (err instanceof GitHubTokenRefusedError) {
    return new PersonRefusal(403, err.reason === 'permission_not_allowed' ? `The organisation's GitHub App has not all the rights on GitHub that this takes: ${SEE_TO_IT}` : `The organisation's GitHub App does not reach this repository: ${SEE_TO_IT}`)
  }
  return err instanceof GitHubError ? new PersonRefusal(403, `GitHub gives the organisation's App no access: ${SEE_TO_IT}`) : err
}

/** Throws `PersonRefusal` while the connection has none that works, which an Owner or Admin sees to. */
export async function ownAccess({ deps, who, repository }: Pick<Job, 'deps' | 'repository'> & { who: Pick<Place, 'orgId'> }): Promise<OwnAccess> {
  const { orgId } = who
  const { provider, installationId } = repository
  if (provider === 'github') {
    if (!deps.git.tokens) throw new HostAway('GitHub is not set up here.')
    const { token } = await deps.git.tokens.installationToken({ orgId, installationId, repositoryIds: [repository.id], permissionSet: 'runner', purpose: 'platform' }).catch((err: unknown) => { throw noAccessAtGitHub(err) })
    return asBasic('x-access-token', token)
  }
  const { gitTokens } = deps
  const azure = provider === 'azure_devops' ? (await azureRunnerTokens(gitTokens, orgId, [installationId])).get(installationId) : undefined
  if (azure instanceof GitTokenUnavailableError) throw azure.reason === 'unreachable' ? new HostAway(azure.message) : new PersonRefusal(403, azure.message)
  if (azure?.authScheme === 'bearer') return { authorization: `Bearer ${azure.token}`, secrets: [azure.token] }
  const found = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const credential = await credentialOf(tx, installationId)
      if (!credential || credential.relay || credential.state !== 'valid' || (credential.tokenExpiresAt && credential.tokenExpiresAt.getTime() <= deps.now())) return null
      const token = azure?.token ?? (await tokenOf(tx, gitTokens.decryptForOrg, installationId))
      return token ? { user: credential.username, token } : null
    },
    { name: 'git.person.own_access' },
  )
  if (!found) throw new PersonRefusal(403, `The organisation's connection to ${hostName(repository)} has no access that works: an owner or admin must replace it (Settings, Git).`)
  return asBasic(found.user, found.token)
}
