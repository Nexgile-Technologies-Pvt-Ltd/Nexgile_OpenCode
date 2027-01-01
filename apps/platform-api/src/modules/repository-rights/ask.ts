/**
 * CTL-5: which repositories a person may read, asked at each Git host with their own access. The host decides with everything
 * that it knows: a right of the person, of a group, of a group in a group, of the whole organisation, a role of its own making.
 *
 * | Host | A few | All |
 * | --- | --- | --- |
 * | GitHub | `GET /repos/{owner}/{repo}` (`permissions`) | `GET /user/installations/{id}/repositories` (https://docs.github.com/en/rest/apps/installations) |
 * | GitLab | `projects(ids:)` with `userPermissions { downloadCode }` of its GraphQL API (https://docs.gitlab.com/api/graphql/reference/) | the same, 100 at a time |
 * | Azure DevOps | `GET /_apis/git/repositories/{id}` | `GET /_apis/git/repositories` (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/repositories/list) |
 * | Bitbucket Cloud | `GET /2.0/repositories/{workspace}/{uuid}` | `GET /2.0/user/workspaces/{workspace}/permissions/repositories` (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-repositories/) |
 * | Bitbucket Data Center | `GET /projects/{key}/repos/{slug}` | `GET /repos` (https://developer.atlassian.com/server/bitbucket/rest/) |
 *
 * All read on 2026-12-31. Whether they may push is Git's own question, asked before a push (`git/person/may-push.ts`). A repository is known by the host's own number of
 * it, so one that was renamed or moved is the same one, and another with its old name is not.
 */
import type { PullRequestHost } from '@nexgile/platform-client'
import { AZURE_API_VERSION } from '../git/azure-devops/api.ts'
import { BITBUCKET_API_HOST } from '../git/bitbucket/api.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRequestError, isGitHubUnavailable, type GitHubRequest, type GitHubResponse } from '../git/github/client.ts'
import type { FetchRules } from '../git/gitlab.ts'
import type { GitServices } from '../git/index.ts'
import { bitbucketRepositoryApi, isCloud } from '../git/person/bitbucket.ts'
import { HostAway } from '../git/person/hosts.ts'
import { refusalOf } from '../git/person/host-git.ts'
import { askAs, listOf, objectIn, part, textOf } from '../git/person/oauth.ts'

/** So many are asked for one by one; the whole list is one question for any number. */
export const FEW = 5
/** Questions to one host at the same time for one person. */
const AT_ONCE = 5
const PAGE = 100
const LONG_LIST = { maxBytes: 48 * 1024 * 1024, timeoutMs: 45_000 }
/** Bitbucket Data Center gives no more in one page. */
const SERVER_PAGE = 1_000
const MAX_PAGES = 200

export interface Asked {
  id: string
  /** The host's own number of it. */
  hostId: string
  fullName: string
  /** GitHub: the number of the installation that reaches it. */
  installation: string
}

export interface Question {
  baseUrl: string
  token: string
  repositories: readonly Asked[]
  signal: AbortSignal
}

/** Our ids of those that the person may read. */
export type Said = Set<string>

/** The person's access opens nothing there: it is over, or their organisation at the host wants its own sign-in first. */
export class AccessRefused extends Error {
  override readonly name = 'AccessRefused'
  constructor(readonly reason: 'ended' | 'sso') {
    super('The Git host takes this access no more.')
  }
}

export interface Asker {
  few(question: Question): Promise<Said>
  all(question: Question): Promise<Said>
}

/** `limit` of them at a time. The first error ends it. */
export async function inTurns<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  const left = [...items].reverse()
  const next = async () => {
    for (let item = left.pop(); item !== undefined; item = left.pop()) await run(item)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next))
}

const numbered = (repositories: readonly Asked[]) => new Map(repositories.map((r) => [r.hostId.toLowerCase(), r.id]))

/** Throws for an answer that is about the access itself. Null: the person may not; `null` is never an answer that went wrong at the host (`askAs` throws `HostAway`). */
function answered(name: string, res: { status: number; headers: Headers }, text: string): 'yes' | null {
  if (res.status === 200) return 'yes'
  const no = refusalOf(res.status, res.headers, text)
  if (no === 'ended' || no === 'sso') throw new AccessRefused(no)
  // only Azure DevOps is asked for its redirects (azureAsker)
  if (res.status === 302) throw new AccessRefused('ended')
  if (no) return null
  throw new HostAway(`${name} did not say what the person may read (${res.status}).`)
}

// ── GitHub ───────────────────────────────────────────────────────────────────

interface GitHubRepository {
  id?: unknown
  permissions?: { pull?: unknown }
}

export function gitHubAsker(git: Pick<GitServices, 'client'>): Asker {
  const ask = async <T>(request: Omit<GitHubRequest, 'auth'>, token: string, signal: AbortSignal): Promise<GitHubResponse<T> | null> => {
    signal.throwIfAborted()
    try {
      return await git.client.request<T>({ ...request, auth: { kind: 'token', token } })
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      if (err instanceof GitHubAuthError) {
        const no = refusalOf(err.status ?? 401, new Headers(), err.message)
        if (no === 'ended' || no === 'sso') throw new AccessRefused(no)
        return null
      }
      if (isGitHubUnavailable(err) || err instanceof GitHubRequestError) throw new HostAway('GitHub did not say what the person may read.')
      throw err
    }
  }
  const mayRead = (r: GitHubRepository | undefined): boolean => r?.permissions?.pull === true
  const all = async ({ token, repositories, signal }: Question): Promise<Said> => {
    const ids = numbered(repositories)
    const said: Said = new Set()
    const page = async (installation: string, number: number): Promise<number> => {
      const res = await ask<{ total_count?: unknown; repositories?: GitHubRepository[] }>(
        { endpoint: 'user.installation.repositories', path: `/user/installations/${encodeURIComponent(installation)}/repositories`, query: { per_page: PAGE, page: number } }, token, signal)
      // the person has nothing at this one
      if (!res) return 0
      // "partial-results": an organisation that wants its own sign-in first was left out
      if (res.headers.get('x-github-sso')?.startsWith('partial-results')) throw new AccessRefused('sso')
      for (const r of res.data?.repositories ?? []) {
        const id = ids.get(String(r.id))
        if (id && mayRead(r)) said.add(id)
      }
      if (typeof res.data?.total_count !== 'number') throw new HostAway('GitHub did not say what the person may read.')
      return Math.ceil(res.data.total_count / PAGE)
    }
    for (const installation of new Set(repositories.map((r) => r.installation))) {
      const pages = Math.min(MAX_PAGES, await page(installation, 1))
      await inTurns(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2), AT_ONCE, async (n) => void (await page(installation, n)))
    }
    return said
  }
  return {
    all,
    async few(question) {
      const said: Said = new Set()
      const others: Asked[] = []
      await inTurns(question.repositories, AT_ONCE, async (r) => {
        const path = `/repos/${r.fullName.split('/').map(encodeURIComponent).join('/')}`
        const res = await ask<GitHubRepository>({ endpoint: 'repos.get', path }, question.token, question.signal)
        if (res && String(res.data?.id) !== r.hostId) {
          // the old name of one that moved belongs to another now
          others.push(r)
          return
        }
        if (mayRead(res?.data)) said.add(r.id)
      })
      if (others.length > 0) for (const id of await all({ ...question, repositories: others })) said.add(id)
      return said
    },
  }
}

// ── GitLab ───────────────────────────────────────────────────────────────────

const GITLAB_QUESTION = 'query($ids: [ID!]!) { projects(ids: $ids, first: 100) { nodes { id userPermissions { downloadCode } } } }'

export function gitLabAsker(rules: FetchRules): Asker {
  const all = async ({ baseUrl, token, repositories, signal }: Question): Promise<Said> => {
    const said: Said = new Set()
    const parts: Asked[][] = []
    for (let i = 0; i < repositories.length; i += PAGE) parts.push(repositories.slice(i, i + PAGE))
    await inTurns(parts, AT_ONCE, async (some) => {
      const ids = numbered(some)
      const res = await askAs(rules, `${baseUrl}/api/graphql`, {
        name: 'GitLab', token, signal, method: 'POST', json: { query: GITLAB_QUESTION, variables: { ids: some.map((r) => `gid://gitlab/Project/${r.hostId}`) } },
      })
      const body = objectIn(res)
      if (!answered('GitLab', res, res.status === 200 ? '' : res.text())) return
      const nodes = part(part(body.data).projects).nodes
      if (!Array.isArray(nodes)) throw new HostAway('GitLab did not say what the person may read.')
      for (const node of listOf(nodes)) {
        const id = ids.get(/^gid:\/\/gitlab\/Project\/(\d+)$/.exec(textOf(node.id) ?? '')?.[1] ?? '')
        if (id && part(node.userPermissions).downloadCode === true) said.add(id)
      }
    })
    return said
  }
  return { all, few: all }
}

// ── Azure DevOps ─────────────────────────────────────────────────────────────

export function azureAsker(fetchRules: FetchRules): Asker {
  // where it takes an access no more it leads to its sign-in page, which is an answer and nothing to follow
  const rules: FetchRules = { ...fetchRules, answerRedirect: true }
  const version = `api-version=${AZURE_API_VERSION}`
  const name = 'Azure DevOps'
  return {
    async few({ baseUrl, token, repositories, signal }) {
      const said: Said = new Set()
      await inTurns(repositories, AT_ONCE, async (r) => {
        const res = await askAs(rules, `${baseUrl}/_apis/git/repositories/${encodeURIComponent(r.hostId)}?${version}`, { name, token, signal })
        if (answered(name, res, res.status === 200 ? '' : res.text()) && textOf(objectIn(res).id)?.toLowerCase() === r.hostId.toLowerCase()) said.add(r.id)
      })
      return said
    },
    async all({ baseUrl, token, repositories, signal }) {
      const said: Said = new Set()
      const ids = numbered(repositories)
      const res = await askAs(rules, `${baseUrl}/_apis/git/repositories?${version}`, { name, token, signal, ...LONG_LIST })
      if (!answered(name, res, res.status === 200 ? '' : res.text())) return said
      const { value } = objectIn(res)
      if (!Array.isArray(value)) throw new HostAway('Azure DevOps did not say what the person may read.')
      for (const r of listOf(value)) {
        const id = ids.get(textOf(r.id)?.toLowerCase() ?? '')
        if (id) said.add(id)
      }
      return said
    },
  }
}

// ── Bitbucket ────────────────────────────────────────────────────────────────

export function bitbucketAsker(rules: FetchRules): Asker {
  const name = 'Bitbucket'
  const cloud: Asker = {
    async few({ token, repositories, signal }) {
      const said: Said = new Set()
      await inTurns(repositories, AT_ONCE, async (r) => {
        const [workspace = ''] = r.fullName.split('/')
        const res = await askAs(rules, `https://${BITBUCKET_API_HOST}/2.0/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(`{${r.hostId}}`)}?fields=uuid`, { name, token, signal })
        if (answered(name, res, res.status === 200 ? '' : res.text())) said.add(r.id)
      })
      return said
    },
    async all({ token, repositories, signal }) {
      const said: Said = new Set()
      const ids = numbered(repositories)
      for (const workspace of new Set(repositories.map((r) => r.fullName.split('/')[0]!))) {
        let next: string | null = `https://${BITBUCKET_API_HOST}/2.0/user/workspaces/${encodeURIComponent(workspace)}/permissions/repositories?pagelen=${PAGE}&fields=${encodeURIComponent('next,values.permission,values.repository.uuid')}`
        for (let page = 0; next !== null; page++) {
          if (page >= MAX_PAGES || new URL(next).host !== BITBUCKET_API_HOST) throw new HostAway('Bitbucket did not say what the person may read.')
          const res = await askAs(rules, next, { name, token, signal })
          if (!answered(name, res, res.status === 200 ? '' : res.text())) break
          const { values, next: more } = objectIn(res)
          if (!Array.isArray(values)) throw new HostAway('Bitbucket did not say what the person may read.')
          for (const { permission, repository } of listOf(values)) {
            const id = ids.get(/^\{(.+)\}$/.exec(textOf(part(repository).uuid) ?? '')?.[1]?.toLowerCase() ?? '')
            if (id && ['read', 'write', 'admin'].includes(String(permission))) said.add(id)
          }
          next = textOf(more, 4_096)
        }
      }
      return said
    },
  }
  // without a permission in the question, a public one is there too, which anybody may read
  const listed = async ({ baseUrl, token, repositories, signal }: Question): Promise<Said> => {
    const ids = numbered(repositories)
    const found: Said = new Set()
    for (let start: number | null = 0, page = 0; start !== null; page++) {
      if (page >= MAX_PAGES) throw new HostAway('Bitbucket did not say what the person may read.')
      const query: URLSearchParams = new URLSearchParams({ limit: String(SERVER_PAGE), start: String(start), archived: 'ALL' })
      const res = await askAs(rules, `${baseUrl}/rest/api/latest/repos?${query}`, { name, token, signal, ...LONG_LIST })
      if (!answered(name, res, res.status === 200 ? '' : res.text())) return found
      const body = objectIn(res)
      if (!Array.isArray(body.values)) throw new HostAway('Bitbucket did not say what the person may read.')
      for (const { id } of listOf(body.values)) {
        const ours = typeof id === 'number' ? ids.get(String(id)) : undefined
        if (ours) found.add(ours)
      }
      start = body.isLastPage === false && typeof body.nextPageStart === 'number' ? body.nextPageStart : null
    }
    return found
  }
  const server: Asker = {
    all: listed,
    async few(question) {
      const said: Said = new Set()
      const others: Asked[] = []
      await inTurns(question.repositories, AT_ONCE, async (r) => {
        const res = await askAs(rules, bitbucketRepositoryApi({ repository: { baseUrl: question.baseUrl, fullName: r.fullName } }), { name, token: question.token, signal: question.signal })
        if (!answered(name, res, res.status === 200 ? '' : res.text())) {
          // a repository that was renamed or moved to another project has another address, and no redirect leads there
          if (res.status === 404) others.push(r)
          return
        }
        if (String(objectIn(res).id) === r.hostId) said.add(r.id)
        else others.push(r)
      })
      if (others.length > 0) for (const id of await server.all({ ...question, repositories: others })) said.add(id)
      return said
    },
  }
  return { few: (q) => (isCloud(q.baseUrl) ? cloud : server).few(q), all: (q) => (isCloud(q.baseUrl) ? cloud : server).all(q) }
}

export function askerOf(provider: PullRequestHost, git: Pick<GitServices, 'client'>, rules: FetchRules): Asker {
  if (provider === 'github') return gitHubAsker(git)
  return provider === 'gitlab' ? gitLabAsker(rules) : provider === 'azure_devops' ? azureAsker(rules) : bitbucketAsker(rules)
}
