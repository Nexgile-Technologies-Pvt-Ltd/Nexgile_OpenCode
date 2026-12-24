/**
 * RPO-4 (#973): a workspace of Bitbucket Cloud, a project of it or one repository, as a connection sees it: whether the
 * token works there, what it may do, and the repositories (docs/cloud/bitbucket.md).
 *
 * A new connection, a replaced token and the daily check all read the list. What is missing is named in this order: the
 * token itself, the scope `repository`, the workspace or the repository, and a list without any repository. What the token
 * may do beyond reading is told by Bitbucket with the same answer (`X-OAuth-Scopes`).
 */
import { GIT_CONNECTION_REPOSITORIES_MAX, type BitbucketProblem } from '@nexgile/platform-client'
import type { SafeResponse } from '../../../http/safe-fetch.ts'
import { HostUnavailableError } from '../gitlab.ts'
import { BitbucketRefusedError, messageOf, missingPermissionOf, objectOf, scopesOf, type BitbucketApi } from './api.ts'
import type { BitbucketPlace } from './place.ts'

/** Most repositories of one connection. */
export const BITBUCKET_REPOSITORIES_MAX = GIT_CONNECTION_REPOSITORIES_MAX
/** What a connection reads with, and what an export and a workspace write with. */
export const CLOUD_SCOPES = { read: 'repository', readRequests: 'pullrequest', write: 'repository:write', writeRequests: 'pullrequest:write' } as const

/** Something the connection needs is missing; the message says what and where it is given. */
export class BitbucketPlaceError extends Error {
  override readonly name = 'BitbucketPlaceError'
  constructor(
    readonly problem: BitbucketProblem,
    /** The part of the request that it is about. */
    readonly path: 'baseUrl' | 'token',
    message: string,
  ) {
    super(message)
  }
}

export interface BitbucketRepository {
  /** Its id at Bitbucket, which stays when it is renamed or moved: a UUID in Cloud, a number at Data Center. */
  id: string
  /** `<workspace>/<repository>`, or `<PROJECT>/<repository>`. */
  fullName: string
  private: boolean
  archived: boolean
  /** Null for a repository without a commit, and at Data Center for one whose branches were not asked for. */
  defaultBranch: string | null
  webUrl: string
  cloneUrl: string
  updatedAt: Date | null
}

export interface BitbucketPlaceInfo {
  repositories: BitbucketRepository[]
  limitReached: boolean
  /** By the names of Cloud's scopes; empty when Bitbucket does not tell. */
  scopes: string[]
  /** It may push, or Bitbucket does not say. */
  canPush: boolean
  /** Data Center: the repositories whose default branch was not asked for yet. */
  branchesLeft?: number
  /** Data Center: the user name of the person whose token it is; null for the token of a project or a repository. */
  account?: string | null
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const UUID = /^\{([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\}$/i
const NAME = /^[\w.-]{1,128}\/[\w.-]{1,128}$/

const FIELDS = ['uuid', 'full_name', 'scm', 'is_private', 'updated_on', 'mainbranch.name']
const fields = (prefix: string, more: readonly string[] = []) => `fields=${[...more, ...FIELDS.map((f) => `${prefix}${f}`)].map(encodeURIComponent).join(',')}`

/** A repository's name, `<workspace>/<repository>`, of an answer or an event; null for what is none. */
export const cloudNameOf = (v: unknown): string | null => (typeof v === 'string' && NAME.test(v) ? v : null)

/** The addresses are made here: they are the same for every repository, and the ones of an answer would have to be checked. */
export const cloudRepositoryAddress = (fullName: string): { webUrl: string; cloneUrl: string } => ({ webUrl: `https://bitbucket.org/${fullName}`, cloneUrl: `https://bitbucket.org/${fullName}.git` })

/** A repository of an answer; null for one that is no Git repository. */
export function cloudRepositoryOf(v: Record<string, unknown>): BitbucketRepository | null {
  const id = typeof v.uuid === 'string' ? UUID.exec(v.uuid)?.[1] : undefined
  const fullName = cloudNameOf(v.full_name)
  if (!id || fullName === null || (v.scm !== undefined && v.scm !== 'git')) return null
  const branch = obj(v.mainbranch).name
  const at = typeof v.updated_on === 'string' ? new Date(v.updated_on) : null
  return {
    id: id.toLowerCase(),
    fullName,
    private: v.is_private !== false,
    archived: false,
    defaultBranch: typeof branch === 'string' && branch ? branch.slice(0, 255) : null,
    ...cloudRepositoryAddress(fullName),
    updatedAt: at && !Number.isNaN(at.getTime()) ? at : null,
  }
}

function refusal(res: SafeResponse, place: BitbucketPlace): Error {
  const missing = missingPermissionOf(res)
  if (missing) {
    if (place.kind === 'repository' || missing.scopes.length > 0) return new BitbucketPlaceError('scope_missing', 'token', `The token lacks the permission "${missing.scopes[0] ?? CLOUD_SCOPES.read}". Make one with the permission to read repositories.`)
    return new BitbucketPlaceError('token_for_repository', 'baseUrl', `The token may not list the repositories of ${place.workspace}. If it is for one repository, give the address of that repository.`)
  }
  if (res.status === 404 || res.status === 400) {
    return place.kind === 'repository'
      ? new BitbucketPlaceError('repository_unknown', 'baseUrl', `Bitbucket has no repository ${place.workspace}/${place.repository} that this token can see.`)
      : new BitbucketPlaceError('workspace_unknown', 'baseUrl', `Bitbucket has no workspace ${place.workspace} that this token can see.`)
  }
  return new HostUnavailableError(`Bitbucket answered with an error (${res.status}): ${messageOf(res)}`, `http_${res.status}`)
}

/**
 * The whole check of a token against its place: the newest activity first, at most `max`. Throws what is missing. A
 * repository whose id is known is asked for by it: the name in the place is the one it had when it was connected.
 */
export async function inspectCloud(api: BitbucketApi, place: BitbucketPlace, { max = BITBUCKET_REPOSITORIES_MAX, repositoryId = null }: { max?: number; repositoryId?: string | null } = {}): Promise<BitbucketPlaceInfo> {
  const workspace = encodeURIComponent(place.workspace!)
  let found: Array<Record<string, unknown>>
  let answer: SafeResponse
  let limitReached = false
  try {
    if (place.kind === 'repository') {
      answer = await api.request(`/repositories/${workspace}/${encodeURIComponent(repositoryId ? `{${repositoryId}}` : place.repository!)}?${fields('')}`)
      if (answer.status !== 200) throw refusal(answer, place)
      found = [objectOf(answer)]
    } else {
      const only = place.kind === 'project' ? `&q=${encodeURIComponent(`project.key="${place.project}"`)}` : ''
      const list = await api.list(`/repositories/${workspace}?pagelen=100&sort=-updated_on${only}&${fields('values.', ['next'])}`, max)
      if (list.refused) throw refusal(list.first, place)
      ;({ first: answer, items: found, more: limitReached } = list)
    }
  } catch (err) {
    if (err instanceof BitbucketRefusedError) throw new BitbucketPlaceError('token_refused', 'token', 'Bitbucket refused the token: it is wrong, it has ended or it was revoked.')
    throw err
  }
  const seen = new Set<string>()
  // a repository that was updated while the pages were read is on two of them
  const repositories = found.flatMap((v) => cloudRepositoryOf(v) ?? []).filter((r) => !seen.has(r.id) && seen.add(r.id))
  if (repositories.length === 0) {
    throw place.kind === 'repository'
      ? new BitbucketPlaceError('repository_unknown', 'baseUrl', `${place.workspace}/${place.repository} is not a Git repository of Bitbucket.`)
      : new BitbucketPlaceError('no_repository', 'baseUrl', place.kind === 'project' ? `The token sees no repository in the project ${place.project} of ${place.workspace}.` : `The token sees no repository in the workspace ${place.workspace}.`)
  }
  const scopes = scopesOf(answer)
  return { repositories, limitReached, scopes: scopes ?? [], canPush: scopes === null || scopes.length === 0 || scopes.includes(CLOUD_SCOPES.write) }
}
