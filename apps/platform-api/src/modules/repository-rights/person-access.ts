/**
 * Which repositories somebody may read, for whatever shows their code or lets an agent read it (Specs, the wiki, the code index, pull requests, findings):
 *
 * - Where the organisation lets each person see what they may read at the Git host (CTL-5, rule.ts), service.ts answers, as it does for Cowork.
 * - Else, where it turned on "Agents read only repositories the person can open on the Git host" (BRN-4, `org_git_settings`, git/git-settings.ts), what follows.
 *
 * - A public GitHub repository: readable by everyone.
 * - A private GitHub repository: readable when the person linked their GitHub account (`user_git_identities`,
 *   github/identity-link.ts) and GitHub answers `GET /repos/{owner}/{name}/collaborators/{login}/permission` with a
 *   permission other than `none` (read, triage, write, maintain or admin; an organisation's base permission counts).
 *   The question is asked with an installation token of the `person_access` set (metadata read), narrowed to the
 *   person's private repositories of that installation. A 404 (an unknown or renamed login) is no access.
 * - An import (DBR-1.2, RPO-17): readable. It is on no Git host, and the project it belongs to already decided who sees it.
 * - A GitLab or generic repository: not read (no person identity on those hosts yet).
 *
 * The answer is kept 10 minutes in this process, per person, GitHub account and repository, so a turn started within
 * 10 minutes of a change on GitHub may still see the old answer. When GitHub does not answer (rate limit, 5xx, a
 * suspended installation, no App configured), the repository is not read: the check fails closed, and that answer is
 * not kept.
 */
import { createHash } from 'node:crypto'
import type { Db } from '@nexgile/db'
import type { RepositoryNotRead, RepositoryNotReadReason, RepositoryRightsProblem } from '@nexgile/platform-client'
import { GitHubNotFoundError } from '../git/github/client.ts'
import type { GitServices } from '../git/index.ts'

/** How long one answer of GitHub is kept. */
export const PERSON_ACCESS_CACHE_MS = 10 * 60_000
/** Most answers one process keeps (the oldest go first). */
export const PERSON_ACCESS_CACHE_MAX = 20_000

export type { RepositoryNotRead }
type NotReadReason = RepositoryNotReadReason

export interface PersonRepositoryAccess {
  /** The repositories the agent may read for the person, in the order asked. */
  readable: string[]
  notRead: RepositoryNotRead[]
}

export interface PersonAccessDeps {
  db: Db
  /** Null when this service has no Git hosting configured: every private repository is then not read. */
  git: Pick<GitServices, 'app' | 'tokens' | 'client' | 'logger' | 'rights'> | null
  now?: () => number
}

interface RepositoryFacts {
  id: string
  fullName: string
  provider: 'github' | 'gitlab' | 'generic' | 'azure_devops' | 'bitbucket' | 'import'
  private: boolean
  installationId: string | null
}

const cache = new Map<string, { at: number; readable: boolean }>()

/** Tests: forget every kept answer. */
export function clearPersonAccessCache(): void {
  cache.clear()
}

function remember(key: string, readable: boolean, at: number): void {
  if (cache.size >= PERSON_ACCESS_CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.delete(key)
  cache.set(key, { at, readable })
}

/**
 * The key of an agent workspace that holds exactly these repositories (`workspaces.spec_access_key`): the SHA-256 of
 * their sorted lower-case ids, so people who may read the same repositories share one workspace.
 */
export function accessKeyOf(repositoryIds: readonly string[], readingIds: readonly string[] = []): string {
  const listOf = (list: readonly string[]) => [...new Set(list.map((id) => id.toLowerCase()))].sort().join(',')
  // RPO-5.1: without repositories opened on demand the key is what it was before them
  return createHash('sha256').update(readingIds.length > 0 ? `${listOf(repositoryIds)};${listOf(readingIds)}` : listOf(repositoryIds), 'utf8').digest('hex')
}

function reasonOf(why: RepositoryRightsProblem, isGitHub: boolean): NotReadReason {
  if (why === 'no_access') return isGitHub ? 'no_access' : 'account_no_access'
  if (why === 'away') return isGitHub ? 'github_unavailable' : 'host_unavailable'
  if (why === 'no_sign_in') return why
  return why === 'not_linked' && isGitHub ? why : 'account_needed'
}

/** GitHub's answer for one person and one repository: true, false (no access), or null (GitHub did not answer). */
async function askGitHub(git: NonNullable<PersonAccessDeps['git']>, token: string, fullName: string, login: string): Promise<boolean | null> {
  const [owner, name] = fullName.split('/')
  if (!owner || !name) return false
  try {
    const res = await git.client.request<{ permission?: unknown }>({
      endpoint: 'repos.collaborator_permission',
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/collaborators/${encodeURIComponent(login)}/permission`,
      auth: { kind: 'token', token },
    })
    const permission = res.data?.permission
    if (typeof permission !== 'string') return null
    return permission !== 'none'
  } catch (err) {
    // an unknown login (renamed on GitHub since it was linked) or a repository GitHub no longer shows the App
    if (err instanceof GitHubNotFoundError) return false
    return null
  }
}

/**
 * Which of `repositoryIds` (the organisation's) the agent may read for `userId`. Unknown ids are left out of both
 * lists. Never throws for GitHub's answers: a repository GitHub did not answer for is `github_unavailable`.
 */
export async function personRepositoryAccess(
  deps: PersonAccessDeps,
  /** `maxAgeMs`: how old a kept answer may be; 10 minutes when left out. */
  input: { orgId: string; userId: string; repositoryIds: readonly string[]; maxAgeMs?: number },
): Promise<PersonRepositoryAccess> {
  const now = deps.now ?? Date.now
  if (input.repositoryIds.length === 0) return { readable: [], notRead: [] }
  const rights = deps.git?.rights
  if (rights && (await rights.byPerson(input.orgId))) {
    const { readable, notReadable } = await rights.access(input, input.repositoryIds, (input.maxAgeMs ?? PERSON_ACCESS_CACHE_MS) < PERSON_ACCESS_CACHE_MS ? 'now' : 'soon')
    return { readable, notRead: notReadable.map(({ id, fullName, why, provider }) => ({ id, fullName, reason: reasonOf(why, provider === 'github') })) }
  }
  const ids = input.repositoryIds.map((id) => id.toLowerCase())
  const repos = await deps.db.withOrg(
    input.orgId,
    (tx) => tx.named('git.person_access.repositories')<RepositoryFacts>`
      select id, full_name as "fullName", provider, private, installation_id as "installationId"
      from repositories where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`,
    { name: 'git.person_access.repositories' },
  )
  // the person's own row (`user_git_identities` has user_isolation, so it is read as the person)
  const linked = await deps.db.withUser(
    input.userId,
    async (tx) =>
      (
        await tx.named('git.person_access.account')<{ hostUserId: string; login: string }>`
          select host_user_id::text as "hostUserId", login from user_git_identities where user_id = ${input.userId} and provider = 'github'`
      )[0] ?? null,
    { name: 'git.person_access.account' },
  )
  const byId = new Map(repos.map((r) => [r.id, r]))
  const verdict = new Map<string, boolean | NotReadReason>()
  // the private GitHub repositories GitHub must be asked about, by installation
  const ask = new Map<string, RepositoryFacts[]>()
  const at = now()
  for (const id of ids) {
    const r = byId.get(id)
    if (!r || verdict.has(id)) continue
    if (r.provider === 'import') verdict.set(id, true)
    else if (r.provider !== 'github') verdict.set(id, 'not_github')
    else if (!r.private) verdict.set(id, true)
    else if (!linked) verdict.set(id, 'not_linked')
    else {
      const kept = cache.get(`${input.userId}:${linked.hostUserId}:${id}`)
      if (kept && at - kept.at < (input.maxAgeMs ?? PERSON_ACCESS_CACHE_MS)) verdict.set(id, kept.readable || 'no_access')
      else if (!deps.git?.tokens || !r.installationId) verdict.set(id, 'github_unavailable')
      else ask.set(r.installationId, [...(ask.get(r.installationId) ?? []), r])
    }
  }
  for (const [installationId, list] of ask) {
    let token: string | null = null
    try {
      token = (
        await deps.git!.tokens!.installationToken({
          orgId: input.orgId,
          installationId,
          repositoryIds: list.map((r) => r.id),
          permissionSet: 'person_access',
          purpose: 'platform',
        })
      ).token
    } catch (err) {
      deps.git!.logger.warn('No GitHub token to ask whose repositories a person may read', {
        event: 'git.person_access_token_failed',
        org_id: input.orgId,
        installation_id: installationId,
        detail: err instanceof Error ? err.name : 'error',
      })
    }
    for (const r of list) {
      const answer = token ? await askGitHub(deps.git!, token, r.fullName, linked!.login) : null
      if (answer === null) {
        verdict.set(r.id, 'github_unavailable')
        continue
      }
      remember(`${input.userId}:${linked!.hostUserId}:${r.id}`, answer, at)
      verdict.set(r.id, answer || 'no_access')
    }
  }
  const out: PersonRepositoryAccess = { readable: [], notRead: [] }
  for (const id of ids) {
    const v = verdict.get(id)
    const r = byId.get(id)
    if (v === undefined || !r) continue
    if (v === true) out.readable.push(id)
    else if (v !== false) out.notRead.push({ id, fullName: r.fullName, reason: v })
    // a repeated id was counted once
    verdict.delete(id)
  }
  return out
}

/** Repositories that one question to the Git host is about, and questions at the same time: a page does not wait for one after the other. */
const PER_QUESTION = 10
const AT_ONCE = 8

export interface OpenOfMany {
  ids: Set<string>
  /** Why some are not there, when the person can do something about it: no account of theirs is known, or the Git host gives no answer now. */
  problem: 'not_linked' | 'host_unavailable' | null
}

/** Which of many repositories they may open: what the pages with findings, wikis, pull requests and the search of the code ask before they show something. */
export async function openOfMany(deps: PersonAccessDeps, who: { orgId: string; userId: string }, repositoryIds: readonly string[], opts: { maxAgeMs?: number } = {}): Promise<OpenOfMany> {
  // by each person's rights the answers are rows, so there is one question for all
  const size = (await deps.git?.rights?.byPerson(who.orgId)) ? Math.max(1, repositoryIds.length) : PER_QUESTION
  const parts = Array.from({ length: Math.ceil(repositoryIds.length / size) }, (_, i) => repositoryIds.slice(i * size, (i + 1) * size))
  const ids = new Set<string>()
  const reasons = new Set<NotReadReason>()
  const next = async (): Promise<void> => {
    for (let part = parts.shift(); part; part = parts.shift()) {
      const { readable, notRead } = await personRepositoryAccess(deps, { ...who, repositoryIds: part, ...opts })
      for (const id of readable) ids.add(id)
      for (const { reason } of notRead) reasons.add(reason)
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, parts.length) }, next))
  return { ids, problem: reasons.has('not_linked') || reasons.has('account_needed') ? 'not_linked' : reasons.has('github_unavailable') || reasons.has('host_unavailable') ? 'host_unavailable' : null }
}
