/**
 * RPO-9 (#983): a Git server in the network, as this relay lets others use it: a GitLab, a Bitbucket Data Center, or another server that has
 * Git over HTTPS (docs/adr/0032-git-through-the-relay.md, docs/cloud/git-relay.md).
 *
 * - **What may be asked** is what `readGitRequest` knows (apps/platform-api/src/relay/git-requests.ts), about a repository that the relay's file
 *   lists. What writes needs `push` there. Everything else is refused before the server is called.
 * - **The credential** is added here, as this kind of server takes it, and is searched for in each answer (credential.ts).
 * - **A redirect is not followed**: it can lead to a repository that is not listed.
 *
 * What goes wrong is a `GitFailure`.
 */
import { createHash } from 'node:crypto'
import { RELAY_GIT_HEADERS, RELAY_LIMITS, type RelayGitHost, type RelayOrder, type RelayRepositories, type RelayRepository } from '@nexgile/platform-client/schemas/relay'
import { bodyStays, clonePathOf, readGitRequest, ruleOf, type GitRequest, type GitRequestMethod, type GitService } from '../../../platform-api/src/relay/git-requests.ts'
import type { SafeResponse } from '../../../platform-api/src/http/safe-fetch.ts'
import { secretOf, type GitServerConfig } from '../config.ts'
import type { Network } from '../network.ts'
import { VERSION } from '../version.ts'
import { SecretSearch } from './credential.ts'
import { failureOf, GitFailure } from './failure.ts'

export type GitOrder = Extract<RelayOrder, { do: 'git' }>
/** How a server is now: a word of `KNOWLEDGE_CONNECTION_PROBLEMS`; null: it can be used. */
export type GitProblem = 'unreachable' | 'address_unknown' | 'credential_refused' | 'wrong_answer' | 'places_closed' | 'host_not_listed'

export interface GitAnswer {
  status: number
  headers: Record<string, string>
  body: ReadableStream<Uint8Array>
  /** For what is passed on of the body. */
  search: SecretSearch
  /** What is longer than this ends; null: a pack, which can have any length. */
  maxBytes: number | null
}

export interface GitServer {
  readonly ref: string
  /** What Nexgile is told of it, besides how it is now. */
  readonly told: Omit<RelayGitHost, 'problem'>
  check(signal: AbortSignal): Promise<GitProblem | null>
  repositories(signal: AbortSignal): Promise<RelayRepositories>
  /** The lines of the file that none of `found` belongs to: a name with a mistake, a group with nothing in it, or what this account may not see. */
  notFound(found: readonly RelayRepository[]): string[]
  /** `body`: what is sent along, whole; it was read to the end before the server is called. */
  request(order: GitOrder, body: Uint8Array | Blob | null, signal: AbortSignal): Promise<GitAnswer>
  /** Whether what happened in this repository is passed on. */
  lists(repository: string): boolean
}

/** A server that counts the objects of a large repository says nothing for minutes. */
const FIRST_BYTE_MS = 4 * 60_000
const QUESTION_MS = 30_000
const LIST_MAX_BYTES = 16 * 1024 * 1024
/** An answer that is no success is shown to people, and is not longer than this. */
const REFUSAL_MAX_BYTES = 1024 * 1024
const PROJECT_FRESH_MS = 60_000
/** Default branches that Bitbucket is asked for in one list: it gives an account 60 requests at once, and some a second after that. */
const BRANCHES_ASKED = 400
const AT_ONCE = 4

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const encodedPath = (path: string) => path.split('/').map(encodeURIComponent).join('/')
const jsonStream = (value: unknown): ReadableStream<Uint8Array> => new Blob([JSON.stringify(value)]).stream()
const moment = (v: unknown): string | null => {
  const at = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

function jsonOf(res: SafeResponse): unknown {
  try {
    return res.json()
  } catch {
    throw new GitFailure('wrong_answer', 'no_json')
  }
}

export function gitServer(config: GitServerConfig, network: Network, now: () => number = Date.now): GitServer {
  const { ref, name, kind, repositories: rules } = config
  const base = config.address.replace(/\/+$/, '')
  const api = kind === 'gitlab' ? '/api/v4' : '/rest/api/latest'
  const projects = new Map<number, { path: string; until: number }>()
  const branches = new Map<string, string>()
  /** Whose the credential is, as the server said the last time. */
  let account = config.account ?? null

  const secret = (): string => {
    try {
      return secretOf(config.token)
    } catch {
      throw new GitFailure('credential_refused', 'credential_not_there')
    }
  }
  const signed = (token: string, forGit: boolean): Record<string, string> => {
    if (!forGit) return kind === 'gitlab' ? { 'private-token': token } : { authorization: `Bearer ${token}` }
    const user = config.account ?? { gitlab: 'oauth2', bitbucket: 'x-token-auth', generic: 'nexgile' }[kind]
    return { authorization: `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` }
  }

  interface Sent {
    method?: GitRequestMethod
    headers?: Record<string, string>
    body?: Uint8Array | Blob | null
    forGit?: boolean
    timeoutMs?: number
    stream?: boolean
  }
  async function send(path: string, signal: AbortSignal, o: Sent = {}): Promise<SafeResponse> {
    const { method = 'GET', headers = {}, body = null, forGit = false, timeoutMs = QUESTION_MS, stream = false } = o
    const init = { method, headers: { 'user-agent': `Nexgile-Relay/${VERSION}`, ...headers, 'accept-encoding': 'identity', ...signed(secret(), forGit) }, ...(body ? { body } : {}), signal, timeoutMs, stream, maxBytes: stream ? REFUSAL_MAX_BYTES : LIST_MAX_BYTES }
    try {
      return await network.request(`${base}${path}`, init)
    } catch (err) {
      throw failureOf(err) ?? err
    }
  }
  /** A question of the relay's own about the REST API. */
  async function ask(path: string, signal: AbortSignal): Promise<SafeResponse> {
    const res = await send(path, signal, { headers: { accept: 'application/json' } })
    if (res.status === 401 || res.status === 403) throw new GitFailure('credential_refused')
    if (res.status === 429 || res.status >= 500) throw new GitFailure('unreachable', `status_${res.status}`)
    const named = res.headers.get('x-ausername')
    if (named) account = decodeURIComponent(named)
    return res
  }

  // ── what there is ──────────────────────────────────────────────────────────

  const isListed = (repository: string) => ruleOf(kind, rules, repository)
  const repositoryOf = (r: Omit<RelayRepository, 'clonePath' | 'push'>): RelayRepository[] => {
    const rule = isListed(r.fullName)
    return rule ? [{ ...r, clonePath: clonePathOf(kind, r.fullName), push: rule.push && !r.archived }] : []
  }

  function gitlabProject(v: unknown): RelayRepository[] {
    const p = obj(v)
    const path = text(p.path_with_namespace)
    if (typeof p.id !== 'number' || !path || p.repository_access_level === 'disabled') return []
    return repositoryOf({ externalId: String(p.id), fullName: path, webPath: `/${encodedPath(path)}`, defaultBranch: text(p.default_branch)?.slice(0, 255) ?? null, private: p.visibility !== 'public', archived: p.archived === true, pushedAt: moment(p.last_activity_at) })
  }
  function bitbucketRepository(v: unknown): RelayRepository[] {
    const r = obj(v)
    const [key, slug] = [text(obj(r.project).key), text(r.slug)]
    if (typeof r.id !== 'number' || !key || !slug || (r.scmId !== undefined && r.scmId !== 'git') || (r.state !== undefined && r.state !== 'AVAILABLE')) return []
    return repositoryOf({ externalId: String(r.id), fullName: `${key}/${slug}`, webPath: `/projects/${encodeURIComponent(key)}/repos/${encodeURIComponent(slug)}`, defaultBranch: branches.get(String(r.id)) ?? null, private: r.public !== true && obj(r.project).public !== true, archived: r.archived === true, pushedAt: null })
  }

  /** What one line of the list stands for. One that the server does not know, or does not show, is left out. */
  async function* namedBy(path: string, signal: AbortSignal): AsyncGenerator<RelayRepository[]> {
    const group = path.endsWith('/*') ? path.slice(0, -2) : null
    const one = kind === 'gitlab' ? gitlabProject : bitbucketRepository
    if (group === null) {
      const [key = '', slug = ''] = path.split('/')
      const res = await ask(kind === 'gitlab' ? `${api}/projects/${encodeURIComponent(path)}` : `${api}/projects/${encodeURIComponent(key)}/repos/${encodeURIComponent(slug)}`, signal)
      if (res.status === 200) yield one(jsonOf(res))
      return
    }
    for (let next: string | null = kind === 'gitlab' ? '1' : '0'; next; ) {
      const res = await ask(kind === 'gitlab' ? `${api}/groups/${encodeURIComponent(group)}/projects?include_subgroups=true&with_shared=false&per_page=100&page=${next}` : `${api}/projects/${encodeURIComponent(group)}/repos?limit=100&start=${next}`, signal)
      if (res.status !== 200) return
      const answer = jsonOf(res)
      const values = kind === 'gitlab' ? answer : obj(answer).values
      if (!Array.isArray(values)) throw new GitFailure('wrong_answer', 'no_list')
      yield values.flatMap(one)
      next = kind === 'gitlab' ? text(res.headers.get('x-next-page')) : obj(answer).isLastPage === false && typeof obj(answer).nextPageStart === 'number' ? String(obj(answer).nextPageStart) : null
    }
  }

  async function withBranches(found: RelayRepository[], signal: AbortSignal): Promise<RelayRepository[]> {
    const unknown = found.filter((r) => r.defaultBranch === null).slice(0, BRANCHES_ASKED)
    let ended = false
    await atOnce(unknown, async (r) => {
      const [key = '', slug = ''] = r.fullName.split('/')
      if (ended) return
      const res = await ask(`${api}/projects/${encodeURIComponent(key)}/repos/${encodeURIComponent(slug)}/default-branch`, signal).catch((err: unknown) => {
        if (!(err instanceof GitFailure)) throw err
        // it asks to wait: the rest is asked for with the next list
        ended = true
        return null
      })
      const branch = res?.status === 200 ? /^refs\/heads\/(.+)$/.exec(String(obj(jsonOf(res)).id))?.[1] : undefined
      if (branch) branches.set(r.externalId, (r.defaultBranch = branch.slice(0, 255)))
    })
    return found
  }

  /** A page for signing in, or of a proxy: Git takes it for a repository in which nothing is yet. */
  async function requireGit(res: SafeResponse, service: GitService): Promise<void> {
    if (res.status !== 200 || res.headers.get('content-type')?.startsWith(`application/x-${service}-`)) return
    await res.stream?.cancel()
    throw new GitFailure('wrong_answer', 'no_git')
  }

  /** A server without a REST API: whether Git finds the repository, and its branch. */
  async function lookOf(path: string, signal: AbortSignal): Promise<{ status: number; branch: string | null }> {
    const res = await send(`${clonePathOf(kind, path)}/info/refs?service=git-upload-pack`, signal, { forGit: true, stream: true })
    if (res.status !== 200 || !res.stream) return { status: res.status, branch: null }
    await requireGit(res, 'git-upload-pack')
    // the first line of the list says it
    let start = ''
    const reader = res.stream.getReader()
    while (start.length < 8_000) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
      if (done || !value) break
      start += Buffer.from(value).toString('latin1')
      if (/symref=HEAD:\S+[ \n]/.test(start)) break
    }
    await reader.cancel().catch(() => undefined)
    const branch = /symref=HEAD:refs\/heads\/([^ \n\0]+)/.exec(start)?.[1]
    return { status: 200, branch: branch ? Buffer.from(branch, 'latin1').toString('utf8').slice(0, 255) : null }
  }

  async function repositories(signal: AbortSignal): Promise<RelayRepositories> {
    const found = new Map<string, RelayRepository>()
    const max = RELAY_LIMITS.gitRepositories
    if (kind === 'generic') {
      let refused = false
      await atOnce(rules, async ({ path, push }) => {
        const { status, branch } = await lookOf(path, signal)
        if (status === 401 || status === 403) refused = true
        if (status !== 200) return
        const fullName = path.replace(/\.git$/, '')
        found.set(path, { externalId: createHash('sha256').update(path).digest('hex'), fullName, clonePath: clonePathOf(kind, path), webPath: `/${encodedPath(path)}`, defaultBranch: branch, private: true, archived: false, pushedAt: null, push })
      })
      // many servers refuse the sign-in also for a single repository that this account may not see: the others stay
      if (refused && found.size === 0) throw new GitFailure('credential_refused')
    } else {
      if (kind === 'gitlab') account = text(obj(jsonOf(await ask(`${api}/user`, signal))).username)
      reading: for (const { path } of rules) {
        for await (const page of namedBy(path, signal)) {
          for (const r of page) found.set(r.externalId, r)
          if (found.size > max) break reading
        }
      }
    }
    const all = [...found.values()].sort((a, b) => (a.fullName < b.fullName ? -1 : 1))
    const told = all.slice(0, max)
    return { repositories: kind === 'bitbucket' ? await withBranches(told, signal) : told, more: all.length > max, account: account?.slice(0, 200) ?? null }
  }

  const notFound = (found: readonly RelayRepository[]): string[] => rules.filter((rule) => !found.some((r) => (kind === 'generic' ? r.clonePath === clonePathOf(kind, rule.path) : ruleOf(kind, [rule], r.fullName)))).map((rule) => rule.path)

  async function check(signal: AbortSignal): Promise<GitProblem | null> {
    try {
      if (kind === 'generic') {
        // the first ones: a file with a mistake in one line is no server that is away
        let refused = false
        for (const { path } of rules.slice(0, 5)) {
          const { status } = await lookOf(path, signal)
          if (status === 200) return null
          if (status === 401 || status === 403) refused = true
          if (status >= 500) return 'unreachable'
        }
        return refused ? 'credential_refused' : 'places_closed'
      }
      const res = await ask(kind === 'gitlab' ? `${api}/user` : `${api}/repos?limit=1`, signal)
      const answer = res.status === 200 ? obj(jsonOf(res)) : {}
      return (kind === 'gitlab' ? text(answer.username) !== null : Array.isArray(answer.values)) ? null : 'wrong_answer'
    } catch (err) {
      const word = failureOf(err)?.word
      return word === 'address_unknown' || word === 'credential_refused' || word === 'wrong_answer' || word === 'host_not_listed' ? word : 'unreachable'
    }
  }

  // ── a request ──────────────────────────────────────────────────────────────

  /** GitLab's clients name a project by its number, too. */
  async function pathOfProject(id: number, signal: AbortSignal): Promise<string | null> {
    const known = projects.get(id)
    if (known && known.until > now()) return known.path
    const res = await ask(`${api}/projects/${id}`, signal)
    const path = res.status === 200 ? text(obj(jsonOf(res)).path_with_namespace) : null
    if (projects.size >= RELAY_LIMITS.gitRepositories) projects.clear()
    if (path) projects.set(id, { path, until: now() + PROJECT_FRESH_MS })
    return path
  }

  /** Whose the credential is: what a workspace signs its commits with, and nothing of anybody else. */
  async function own(request: Extract<GitRequest, { about: 'own' }>, signal: AbortSignal): Promise<GitAnswer> {
    const search = new SecretSearch([secret()])
    const said = (value: unknown): GitAnswer => ({ status: 200, headers: { 'content-type': 'application/json' }, body: jsonStream(value), search, maxBytes: RELAY_LIMITS.gitListBytes })
    if (request.question === 'gitlab_user') {
      const { id, username, name: person, email, public_email, bot } = obj(jsonOf(await ask(request.path, signal)))
      return said({ id, username, name: person, email, public_email, bot })
    }
    if (request.question === 'bitbucket_user') {
      const answer = account === null ? {} : obj(jsonOf(await ask(`${api}/users?filter=${encodeURIComponent(account)}&limit=100`, signal)))
      const values = (Array.isArray(answer.values) ? answer.values.map(obj) : []).filter((u) => u.name === account).map(({ id, name: login, slug, displayName, emailAddress, type }) => ({ id, name: login, slug, displayName, emailAddress, type }))
      return said({ values, size: values.length, limit: 100, start: 0, isLastPage: true })
    }
    return passedOn(await send(request.path, signal, { headers: { accept: 'application/json' }, stream: true }), RELAY_LIMITS.gitListBytes)
  }

  function passedOn(res: SafeResponse, maxBytes: number | null): GitAnswer {
    const search = new SecretSearch([secret()])
    const headers = Object.fromEntries(RELAY_GIT_HEADERS.answer.flatMap((field) => {
      const value = res.headers.get(field)
      return value === null || value.length > 8000 ? [] : [[field, value]]
    }))
    for (const value of Object.values(headers)) search.check(value)
    return { status: res.status, headers, body: res.stream ?? new Blob([res.body as Uint8Array<ArrayBuffer>]).stream(), search, maxBytes }
  }

  /** Bitbucket answers 401 also for what the account may not do; the asker has words for that. */
  const isRefusedCredential = (res: SafeResponse) => res.status === 401 && !(kind === 'bitbucket' && res.text().includes('AuthorisationException'))

  async function request(order: GitOrder, body: Uint8Array | Blob | null, signal: AbortSignal): Promise<GitAnswer> {
    const asked = readGitRequest(kind, order.method, order.path)
    if (!asked) throw new GitFailure('request_not_allowed')
    if (asked.about === 'own') return own(asked, signal)
    const repository = asked.projectId === null ? asked.repository : await pathOfProject(asked.projectId, signal)
    const rule = repository === null ? null : isListed(repository)
    if (repository === null || !rule) throw new GitFailure('repository_not_listed')
    if (asked.writes && !rule.push) throw new GitFailure('push_not_allowed')
    if (!asked.git) {
      if (body instanceof Blob && body.size > RELAY_LIMITS.gitJsonBytes) throw new GitFailure('too_long')
      if (!bodyStays(order.headers['content-type'], body instanceof Blob ? await body.bytes() : body)) throw new GitFailure('request_not_allowed')
    }
    const headers = Object.fromEntries(RELAY_GIT_HEADERS.request.flatMap((field) => (order.headers[field] === undefined ? [] : [[field, order.headers[field]!]])))
    const res = await send(asked.path(repository), signal, { method: order.method, headers, body, forGit: asked.git !== null, timeoutMs: FIRST_BYTE_MS, stream: true })
    if (isRefusedCredential(res)) throw new GitFailure('credential_refused')
    if (asked.git) await requireGit(res, asked.git)
    return passedOn(res, asked.git && order.method === 'POST' ? null : RELAY_LIMITS.gitListBytes)
  }

  const list = createHash('sha256').update(JSON.stringify([kind, base, ...rules.map((r) => `${r.path} ${r.push}`).sort()])).digest('hex').slice(0, 16)
  return { ref, told: { ref, name, kind, address: base, webhooks: config.webhook !== undefined, list }, check, repositories, notFound, request, lists: (repository) => isListed(repository) !== null }
}

/** Does something for each, a few at a time; the first failure ends it. */
async function atOnce<T>(items: readonly T[], once: (item: T) => Promise<void>): Promise<void> {
  const left = [...items]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await once(item)
  }))
}
