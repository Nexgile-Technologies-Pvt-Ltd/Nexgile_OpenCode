/**
 * The pure parts of `/account/git-accounts` (BRN-4): reading, linking and unlinking the person's own GitHub account,
 * what the link's return says (`?linked=github` or `?error=<code>`), and the words of each refusal. Not named
 * `git-accounts.ts`: Vite serves `src/` as its root and would answer a reload of `/account/git-accounts` with this
 * module's source in development (account-tabs.test.ts checks every tab).
 */
import { GIT_LINK_ERRORS, PULL_REQUEST_HOSTS, type GitIdentitiesAnswer, type GitLinkError, type PersonGitOrganisation, type PersonGitPlace, type PlatformClient } from '@nexgile/platform-client'
import { codeOf, requestIdOf, retryAfterOf, statusOf } from '../shell/errors'

export type GitAccountsProblem = { key: string; values?: Record<string, string | number>; gone?: boolean }

/** A refusal of the three routes (a 401 is the session's: it signs the tab in again). */
export function gitAccountsProblem(error: unknown): GitAccountsProblem {
  const code = codeOf(error)
  // Unlinked meanwhile (another tab): the row goes
  if (code === 'not_found') return { key: 'web.account.gitAccounts.alreadyGone', gone: true }
  if (code === 'unavailable') return { key: 'web.account.gitAccounts.unavailable' }
  if (code === 'rate_limited' || statusOf(error) === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}

export async function loadGitIdentities(client: Pick<PlatformClient, 'call'>): Promise<GitIdentitiesAnswer> {
  return client.call('me.gitIdentities.list', {})
}

/** "Link your GitHub account": the GitHub address to send the browser to. */
export async function startGitHubLink(client: Pick<PlatformClient, 'call'>): Promise<string> {
  return (await client.call('me.gitIdentities.link', {})).url
}

export async function unlinkGitHub(client: Pick<PlatformClient, 'call'>): Promise<void> {
  await client.call('me.gitIdentities.unlink', {})
}

/** Only an address on the deployment's GitHub (an https address, or http for a local fake), never a script. */
export function safeLinkUrl(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

/** `commits`: it was for commits in the person's name (PRQ-6), at any Git server. */
export type LinkReturn = { kind: 'none' } | { kind: 'linked'; commits?: true } | { kind: 'error'; code: GitLinkError; commits?: true }

/** What the link's return says (an unknown error code is `state_invalid`: never words as they came). */
export function linkReturnOf(search: string): LinkReturn {
  const q = new URLSearchParams(search)
  const commits = q.get('for') === 'commits' ? { commits: true as const } : {}
  if (q.get('linked') === 'github' || (commits.commits && (PULL_REQUEST_HOSTS as readonly string[]).includes(q.get('linked') ?? ''))) return { kind: 'linked', ...commits }
  const error = q.get('error')
  if (error === null) return { kind: 'none' }
  return { kind: 'error', code: (GIT_LINK_ERRORS as readonly string[]).includes(error) ? (error as GitLinkError) : 'state_invalid', ...commits }
}

/** The address without the link's return (a reload does not say it again), or null when there is none. */
export function withoutLinkReturn(href: string): string | null {
  const u = new URL(href)
  if (!u.searchParams.has('linked') && !u.searchParams.has('error')) return null
  u.searchParams.delete('linked')
  u.searchParams.delete('error')
  u.searchParams.delete('for')
  return `${u.pathname}${u.search}${u.hash}`
}

/** PRQ-6: where the person allows commits in their name for one of their organisations. */
export async function startAccountLink(client: Pick<PlatformClient, 'call'>, org: PersonGitOrganisation, place: PersonGitPlace): Promise<string> {
  return (await client.call('me.gitAccounts.link', { body: { orgId: org.id, baseUrl: place.baseUrl } })).url
}

export async function unlinkAccount(client: Pick<PlatformClient, 'call'>, orgId: string, accountId: string): Promise<void> {
  await client.call('me.gitAccounts.unlink', { params: { orgId, accountId } })
}

/** What a person can do about their account at a Git server: nothing is missing, link it, or link it once more. */
export type PlaceState = 'works' | 'link' | 'again' | 'sso' | 'closed'

export function placeStateOf(org: Pick<PersonGitOrganisation, 'identity' | 'repositoriesByPerson'>, place: Pick<PersonGitPlace, 'state' | 'person' | 'canSignIn'>): PlaceState {
  // for a line beside our bot's name the name is enough, also of an account that was linked for what agents read; to ask what the person may read (CTL-5) it is not
  if (place.state === 'valid' || (org.identity !== 'person' && !org.repositoriesByPerson && place.person)) return 'works'
  if (!place.canSignIn) return 'closed'
  return place.state === 'ended' ? 'again' : place.state === 'sso' ? 'sso' : 'link'
}

/** ... where it differs for a link that was for commits. */
export const COMMITS_ERROR_KEYS: Partial<Record<GitLinkError, string>> = {
  cancelled: 'web.account.gitAccounts.commits.error.cancelled',
  state_invalid: 'web.account.gitAccounts.commits.error.stateInvalid',
  already_linked: 'web.account.gitAccounts.commits.error.alreadyLinked',
}

/** The words of a link that did not end linked. */
export const LINK_ERROR_KEYS: Record<GitLinkError, string> = {
  cancelled: 'web.account.gitAccounts.error.cancelled',
  state_invalid: 'web.account.gitAccounts.error.stateInvalid',
  github_unavailable: 'web.account.gitAccounts.error.githubUnavailable',
  already_linked: 'web.account.gitAccounts.error.alreadyLinked',
  host_unavailable: 'web.account.gitAccounts.error.hostUnavailable',
  turned_off: 'web.account.gitAccounts.error.turnedOff',
  no_access: 'web.account.gitAccounts.error.noAccess',
}
