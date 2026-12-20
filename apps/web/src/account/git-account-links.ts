/**
 * The pure parts of `/account/git-accounts` (BRN-4): reading, linking and unlinking the person's own GitHub account,
 * what the link's return says (`?linked=github` or `?error=<code>`), and the words of each refusal. Not named
 * `git-accounts.ts`: Vite serves `src/` as its root and would answer a reload of `/account/git-accounts` with this
 * module's source in development (account-tabs.test.ts checks every tab).
 */
import { GIT_LINK_ERRORS, type GitIdentitiesAnswer, type GitLinkError, type PlatformClient } from '@nexgile/platform-client'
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

export type LinkReturn = { kind: 'none' } | { kind: 'linked' } | { kind: 'error'; code: GitLinkError }

/** What the link's return says (an unknown error code is `state_invalid`: never words as they came). */
export function linkReturnOf(search: string): LinkReturn {
  const q = new URLSearchParams(search)
  if (q.get('linked') === 'github') return { kind: 'linked' }
  const error = q.get('error')
  if (error === null) return { kind: 'none' }
  return { kind: 'error', code: (GIT_LINK_ERRORS as readonly string[]).includes(error) ? (error as GitLinkError) : 'state_invalid' }
}

/** The address without the link's return (a reload does not say it again), or null when there is none. */
export function withoutLinkReturn(href: string): string | null {
  const u = new URL(href)
  if (!u.searchParams.has('linked') && !u.searchParams.has('error')) return null
  u.searchParams.delete('linked')
  u.searchParams.delete('error')
  return `${u.pathname}${u.search}${u.hash}`
}

/** The words of a link that did not end linked. */
export const LINK_ERROR_KEYS: Record<GitLinkError, string> = {
  cancelled: 'web.account.gitAccounts.error.cancelled',
  state_invalid: 'web.account.gitAccounts.error.stateInvalid',
  github_unavailable: 'web.account.gitAccounts.error.githubUnavailable',
  already_linked: 'web.account.gitAccounts.error.alreadyLinked',
}
