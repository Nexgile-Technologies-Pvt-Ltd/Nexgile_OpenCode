/**
 * RPO-4 (#973): a server of Bitbucket Data Center, a project on it or one repository, as a connection sees it: whether the
 * token works there, what it may do, and the repositories (docs/cloud/bitbucket.md). Read from Atlassian's description of
 * the REST API of 8.19, 9.4 and 10.0 on 2026-12-23.
 *
 * - The server says its version to anybody (`application-properties`): one that is too old, or that is no Bitbucket, is
 *   refused with these words and not with what a list happens to answer.
 * - A token does not say what it may do. The list of repositories with `permission=REPO_WRITE` has the ones that it may push to.
 * - The list does not have the default branches: each is a call of its own, and a server gives an account 60 calls at once
 *   and 5 a second after that, unless its administrators changed it. So a person's request asks for the first of them only,
 *   and a job for as many as it has time for; what was known before stays.
 */
import type { SafeResponse } from '../../../http/safe-fetch.ts'
import { HostUnavailableError } from '../gitlab.ts'
import { BitbucketRefusedError, messageOf, missingPermissionOf, objectOf, type BitbucketApi } from './api.ts'
import { BITBUCKET_REPOSITORIES_MAX, BitbucketPlaceError, type BitbucketPlaceInfo, type BitbucketRepository } from './cloud.ts'
import type { BitbucketPlace } from './place.ts'

/** The oldest version that this was written for; Atlassian keeps up none before it. */
export const SERVER_OLDEST_VERSION = '8.19'
/** What a token needs, by the names of the page where it is made. */
export const SERVER_PERMISSIONS = { read: 'Repository read', write: 'Repository write' } as const

/** Default branches that are asked for in one check: a person waits for the first number, a job has time for the second. */
export const BRANCHES_ASKED = { request: 30, job: 400 } as const
const BRANCHES_AT_ONCE = 4

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const KEY = /^~?[\w.@-]{1,128}$/
const SLUG = /^[\w.-]{1,128}$/

/** A repository's name, `<PROJECT>/<repository>`, of an answer or an event; null for what is none. */
export function serverNameOf(v: Record<string, unknown> | null): string | null {
  const { key } = obj(v?.project)
  return typeof key === 'string' && KEY.test(key) && typeof v?.slug === 'string' && SLUG.test(v.slug) ? `${key}/${v.slug}` : null
}

/** The address of a repository at its server: its page, and what Git clones. */
export function serverRepositoryAddress(baseUrl: string, fullName: string): { webUrl: string; cloneUrl: string } {
  const [key, name] = fullName.split('/').map(encodeURIComponent) as [string, string]
  return { webUrl: `${baseUrl}/projects/${key}/repos/${name}`, cloneUrl: `${baseUrl}/scm/${key.toLowerCase()}/${name}.git` }
}

/** A repository of an answer; null for one that cannot be cloned with Git, or not now. Everybody sees the repositories of a public project. */
export function serverRepositoryOf(v: Record<string, unknown>, baseUrl: string): BitbucketRepository | null {
  const fullName = serverNameOf(v)
  if (typeof v.id !== 'number' || !Number.isSafeInteger(v.id) || fullName === null) return null
  if ((v.scmId !== undefined && v.scmId !== 'git') || (v.state !== undefined && v.state !== 'AVAILABLE')) return null
  return { id: String(v.id), fullName, private: v.public !== true && obj(v.project).public !== true, archived: v.archived === true, defaultBranch: null, ...serverRepositoryAddress(baseUrl, fullName), updatedAt: null }
}

/** `8.19.3` is not older than `8.19`; a version that is not understood is not either. */
export function olderThan(version: string, oldest: string): boolean {
  const [a, b] = [version, oldest].map((v) => v.split('.').map((n) => Number.parseInt(n, 10)))
  for (let i = 0; i < b!.length; i++) {
    const [has, needs] = [a![i] ?? 0, b![i]!]
    if (Number.isNaN(has)) return false
    if (has !== needs) return has < needs
  }
  return false
}

/** The person whose token it is; null for the token of a project or a repository, which is nobody's. */
export async function serverAccount(api: BitbucketApi): Promise<{ username: string; name: string; email: string | null } | null> {
  // every answer names the account, also one that lists nothing
  const named = (await api.request('/api/latest/repos?limit=1')).headers.get('x-ausername')
  if (!named) return null
  const name = decoded(named)
  const res = await api.request(`/api/latest/users?filter=${encodeURIComponent(name)}&limit=100`)
  const { values } = objectOf(res)
  const user = (Array.isArray(values) ? values.map(obj) : []).find((u) => u.name === name)
  if (res.status !== 200 || !user || user.type === 'SERVICE') return null
  return { username: name, name: typeof user.displayName === 'string' && user.displayName ? user.displayName : name, email: typeof user.emailAddress === 'string' && user.emailAddress ? user.emailAddress : null }
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Refuses a server that is no Bitbucket, or one that is too old. */
async function assertServer(api: BitbucketApi, place: BitbucketPlace): Promise<void> {
  const res = await api.request('/api/latest/application-properties')
  const { version, displayName } = objectOf(res)
  if (res.status !== 200 || typeof version !== 'string' || (typeof displayName === 'string' && displayName !== 'Bitbucket')) throw new BitbucketPlaceError('not_bitbucket', 'baseUrl', `${place.host} does not answer as a Bitbucket Data Center server.`)
  if (olderThan(version, SERVER_OLDEST_VERSION)) throw new BitbucketPlaceError('version_old', 'baseUrl', `The server runs Bitbucket ${version.slice(0, 20)}: Nexgile needs ${SERVER_OLDEST_VERSION} or later.`)
}

function refusal(res: SafeResponse, place: BitbucketPlace): Error {
  if (missingPermissionOf(res)) return new BitbucketPlaceError('scope_missing', 'token', `The token lacks the permission "${SERVER_PERMISSIONS.read}". Make one with the permission to read repositories.`)
  if (res.status === 404) {
    return place.kind === 'repository'
      ? new BitbucketPlaceError('repository_unknown', 'baseUrl', `The server has no repository ${place.project}/${place.repository} that this token can see.`)
      : new BitbucketPlaceError('project_unknown', 'baseUrl', `The server has no project ${place.project ?? ''} that this token can see.`)
  }
  return new HostUnavailableError(`Bitbucket answered with an error (${res.status}): ${messageOf(res)}`, `http_${res.status}`)
}

const projectPath = (place: BitbucketPlace) => `/api/latest/projects/${encodeURIComponent(place.project!)}/repos`

async function repositoriesOf(api: BitbucketApi, place: BitbucketPlace, max: number, repositoryId: string | null): Promise<{ found: Array<Record<string, unknown>>; more: boolean }> {
  if (place.kind === 'repository') {
    const res = await api.request(`${projectPath(place)}/${encodeURIComponent(place.repository!)}`)
    const one = objectOf(res)
    // another one can have its name since it was renamed
    if (res.status === 200 && (repositoryId === null || String(one.id) === repositoryId)) return { found: [one], more: false }
    if (res.status !== 200 && res.status !== 404) throw refusal(res, place)
    // renamed or moved to another project: the server finds it by its name only
    const all = repositoryId === null ? null : await api.list('/api/latest/repos?limit=1000', 10_000)
    const moved = all?.items.find((r) => String(r.id) === repositoryId)
    if (!moved) throw new BitbucketPlaceError('repository_unknown', 'baseUrl', `The server has no repository ${place.project}/${place.repository} that this token can see.`)
    return { found: [moved], more: false }
  }
  const list = await api.list(place.kind === 'project' ? `${projectPath(place)}?limit=1000` : '/api/latest/repos?limit=1000', max)
  if (list.refused) throw refusal(list.first, place)
  return { found: list.items, more: list.more }
}

/** Whether the token may push to one of these repositories; true when the server does not say. */
async function mayWrite(api: BitbucketApi, place: BitbucketPlace, repositories: readonly BitbucketRepository[]): Promise<boolean> {
  const list = await api.list(`/api/latest/repos?permission=REPO_WRITE&limit=1000${place.project === null ? '' : `&projectkey=${encodeURIComponent(repositories[0]!.fullName.split('/')[0]!)}`}`, 10_000)
  if (list.refused) return true
  const ids = new Set(repositories.map((r) => r.id))
  return list.items.some((r) => ids.has(String(r.id)))
}

/**
 * The default branches that are not known yet, for as many repositories as `max`, and after them those that were read
 * before, another part of them each time. It ends when the server asks to wait or answers no more; `branchesLeft` are those
 * that another check can go on with.
 */
async function withBranches(api: BitbucketApi, repositories: readonly BitbucketRepository[], known: ReadonlyMap<string, string>, max: number, turn: number): Promise<{ repositories: BitbucketRepository[]; branchesLeft: number }> {
  const out = repositories.map((r) => ({ ...r, defaultBranch: known.get(r.id) ?? null }))
  const [unknown, read] = [out.filter((r) => r.defaultBranch === null), out.filter((r) => r.defaultBranch !== null)]
  const room = Math.max(0, max - unknown.length)
  const from = read.length > 0 ? (turn * room) % read.length : 0
  const asked = [...unknown.slice(0, max), ...[...read.slice(from), ...read.slice(0, from)].slice(0, room)]
  let ended = false
  for (let i = 0; i < asked.length && !ended; i += BRANCHES_AT_ONCE) {
    await Promise.all(
      asked.slice(i, i + BRANCHES_AT_ONCE).map(async (repository) => {
        try {
          const [project, name] = repository.fullName.split('/')
          const res = await api.request(`/api/latest/projects/${encodeURIComponent(project!)}/repos/${encodeURIComponent(name!)}/default-branch`)
          // the configured one: a repository without a commit has it too
          const branch = res.status === 200 ? /^refs\/heads\/(.+)$/.exec(String(objectOf(res).id))?.[1] : undefined
          if (branch) repository.defaultBranch = branch.slice(0, 255)
        } catch (err) {
          // the list was read: the rest is asked for the next time
          if (!(err instanceof HostUnavailableError)) throw err
          ended = true
        }
      }),
    )
  }
  return { repositories: out, branchesLeft: ended ? 0 : Math.max(0, unknown.length - max) }
}

export interface ServerInspection {
  max?: number
  /** Of a connection of one repository, once it is known. */
  repositoryId?: string | null
  /** The default branches that were read before, by the repositories' ids; null when none are asked for. */
  branches?: ReadonlyMap<string, string> | null
  /** How many of them may be asked for now. */
  asked?: number
  /** A number that is one more each time: which of the known ones are read again. */
  turn?: number
  /** Whether to ask whose token it is. */
  account?: boolean
}

/** The whole check of a token against its place, by name, at most `max` repositories. Throws what is missing. */
export async function inspectServer(api: BitbucketApi, place: BitbucketPlace, { max = BITBUCKET_REPOSITORIES_MAX, repositoryId = null, branches = null, asked = BRANCHES_ASKED.request, turn = 0, account = false }: ServerInspection = {}): Promise<BitbucketPlaceInfo> {
  try {
    await assertServer(api, place)
    const { found, more } = await repositoriesOf(api, place, max, repositoryId)
    const seen = new Set<string>()
    const repositories = found.flatMap((v) => serverRepositoryOf(v, place.baseUrl) ?? []).filter((r) => !seen.has(r.id) && seen.add(r.id))
    if (repositories.length === 0) {
      throw place.kind === 'repository'
        ? new BitbucketPlaceError('repository_unknown', 'baseUrl', `${place.project}/${place.repository} is not a Git repository of Bitbucket.`)
        : new BitbucketPlaceError('no_repository', 'baseUrl', place.kind === 'project' ? `The token sees no repository in the project ${place.project}.` : `The token sees no repository at ${place.host}.`)
    }
    const canPush = await mayWrite(api, place, repositories)
    return { ...(branches === null ? { repositories } : await withBranches(api, repositories, branches, asked, turn)), limitReached: more, scopes: [], canPush, ...(account ? { account: (await serverAccount(api))?.username ?? null } : {}) }
  } catch (err) {
    if (err instanceof BitbucketRefusedError) throw new BitbucketPlaceError('token_refused', 'token', 'Bitbucket refused the token: it is wrong, it has ended or it was revoked.')
    throw err
  }
}
