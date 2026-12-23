/**
 * RPO-3.1 (#970): an Azure DevOps organisation as a connection sees it: its name, what is missing for the credential to
 * read it, its repositories and their branches (docs/cloud/azure-devops.md).
 *
 * `inspectOrganisation` is what a new connection, a replaced credential and the daily check go through, in this order, so
 * that the first thing that is missing is the one that is named:
 *
 * 1. the credential itself: a certificate that fits its key and has not ended;
 * 2. the sign-in at Microsoft Entra ID: the tenant, the application, its secret or certificate;
 * 3. `_apis/connectionData`: the organisation exists and the identity is one of its users;
 * 4. the access level: Stakeholder does not include repositories. Azure DevOps tells it to some identities only; when it
 *    does not, step 5 decides;
 * 5. the repositories the identity can read: none means that it is in no project (or has the wrong access level);
 * 6. whether it may push to each of them (the permission Contribute), which is not needed for the connection.
 */
import type { AzureDevOpsProblem } from '@nexgile/platform-client'
import { HostUnavailableError } from '../gitlab.ts'
import type { UrlProblem } from '../url-normalise.ts'
import { AZURE_DEVOPS_ENTITLEMENTS_HOST, AZURE_DEVOPS_HOST, AzureRefusedError, errorCodeOf, itemsOf, objectOf, type AzureDevOpsApi } from './api.ts'
import { isPrincipal, type AzureCredential } from './entra.ts'

/** Most repositories of one connection. */
export const AZURE_REPOSITORIES_MAX = 2000
/** The list has no pages: each repository is about 1 KB of it, and an organisation can have tens of thousands. */
const LIST_MAX_BYTES = 48 * 1024 * 1024
const LIST_TIMEOUT_MS = 45_000
const PERMISSIONS_AT_ONCE = 500
const BRANCH_PAGE = 1000
const BRANCH_PAGES_MAX = 10

/** The security namespace "Git Repositories" and its bit for pushing (GitRepositoryPermissions.GenericContribute). */
const GIT_NAMESPACE = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87'
const CONTRIBUTE = 4
/** The identity of a call nobody signed. */
const ANONYMOUS = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

/** Something the connection needs is missing; the message says what and where it is given. */
export class AzureOrganisationError extends Error {
  override readonly name = 'AzureOrganisationError'
  constructor(
    readonly problem: AzureDevOpsProblem,
    /** The part of the request that it is about. */
    readonly path: 'baseUrl' | 'signIn.clientId' | 'signIn.token',
    message: string,
  ) {
    super(message)
  }
}

// ── names and addresses ──────────────────────────────────────────────────────

/** Letters, digits and hyphens, fewer than 50 (https://learn.microsoft.com/en-us/azure/devops/organizations/settings/naming-restrictions). */
const ORGANISATION = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/i

/**
 * The organisation from what a person gives: its name, its address (also the older `<name>.visualstudio.com`), or an
 * address of something in it, such as a clone URL.
 */
export function organisationOf(text: string): { organisation: string; baseUrl: string } | UrlProblem {
  const problem = { problem: 'is not an Azure DevOps organisation: give its address, such as https://dev.azure.com/contoso' }
  const given = text.trim()
  let organisation: string | undefined
  if (ORGANISATION.test(given)) organisation = given
  else {
    let url: URL
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`)
    } catch {
      return problem
    }
    if (url.protocol !== 'https:') return { problem: 'must start with https://' }
    // a clone URL names the organisation or a person before the @; a password there would be a credential
    if (url.password) return { problem: 'must not contain a password' }
    if (url.port) return problem
    const host = url.hostname.toLowerCase()
    if (host === AZURE_DEVOPS_HOST) organisation = url.pathname.split('/')[1]
    else if (host.endsWith('.visualstudio.com')) organisation = host.slice(0, -'.visualstudio.com'.length)
  }
  if (!organisation || !ORGANISATION.test(organisation)) return problem
  return { organisation, baseUrl: `https://${AZURE_DEVOPS_HOST}/${organisation}` }
}

export interface AzureRepository {
  id: string
  name: string
  projectId: string
  project: string
  private: boolean
  /** Turned off in the project's settings: it is listed, and cannot be read. */
  disabled: boolean
  defaultBranch: string | null
}

/**
 * How a repository is called and where it is. The addresses are made here: the one in Azure DevOps' answer has the
 * organisation as a user name in it. Names may have spaces and letters of any language, but never a slash.
 */
export function repositoryAddress(organisation: string, repo: Pick<AzureRepository, 'project' | 'name'>): { fullName: string; url: string } {
  return {
    fullName: `${organisation}/${repo.project}/${repo.name}`,
    url: `https://${AZURE_DEVOPS_HOST}/${encodeURIComponent(organisation)}/${encodeURIComponent(repo.project)}/_git/${encodeURIComponent(repo.name)}`,
  }
}

const branchOf = (ref: unknown): string | null => (typeof ref === 'string' && ref.startsWith('refs/heads/') && ref.length > 11 ? ref.slice(11) : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const nameOf = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 255 && !/[/\p{Cc}]/u.test(v) ? v : null)

export function repositoryOf(v: Record<string, unknown>): AzureRepository | null {
  const project = obj(v.project)
  const name = nameOf(v.name)
  const projectName = nameOf(project.name)
  if (typeof v.id !== 'string' || !GUID.test(v.id) || typeof project.id !== 'string' || !GUID.test(project.id) || !name || !projectName) return null
  // a project that is being deleted
  if (project.state === 'deleting' || project.state === 'deleted') return null
  return { id: v.id.toLowerCase(), name, projectId: project.id.toLowerCase(), project: projectName, private: project.visibility !== 'public', disabled: v.isDisabled === true, defaultBranch: branchOf(v.defaultBranch)?.slice(0, 255) ?? null }
}

// ── the organisation ─────────────────────────────────────────────────────────

const who = (credential: AzureCredential) => (isPrincipal(credential) ? 'The service principal' : "The token's owner")
const identityPath = (credential: AzureCredential) => (isPrincipal(credential) ? ('signIn.clientId' as const) : ('signIn.token' as const))

function refusal(credential: AzureCredential, organisation: string): AzureOrganisationError {
  return isPrincipal(credential)
    ? new AzureOrganisationError('not_in_organisation', 'signIn.clientId', `The service principal is not a user of the organisation ${organisation}, or the organisation belongs to another tenant of Microsoft Entra ID. Add it in the organisation's settings under Users.`)
    : new AzureOrganisationError('token_refused', 'signIn.token', `Azure DevOps refused the token for the organisation ${organisation}: it is wrong, it has ended or was revoked, it is for another organisation, or it lacks the scope "Code (Read)".`)
}

/** Who the credential is in the organisation; the errors say what is missing. */
async function identityOf(api: AzureDevOpsApi, credential: AzureCredential): Promise<string | null> {
  const { organisation } = api
  let res: Awaited<ReturnType<AzureDevOpsApi['request']>>
  try {
    res = await api.request('/_apis/connectionData?connectOptions=none&api-version=7.1-preview.1')
  } catch (err) {
    if (err instanceof AzureRefusedError) throw refusal(credential, organisation)
    throw err
  }
  if (res.status === 404) throw new AzureOrganisationError('organisation_unknown', 'baseUrl', `Azure DevOps has no organisation called ${organisation}.`)
  if (res.status === 403) throw refusal(credential, organisation)
  if (res.status !== 200) return null
  const { id } = obj(objectOf(res).authenticatedUser)
  if (typeof id !== 'string' || !GUID.test(id)) return null
  if (id.toLowerCase() === ANONYMOUS) throw refusal(credential, organisation)
  return id.toLowerCase()
}

/** Whether the identity's access level includes repositories: true, false, or null when Azure DevOps does not tell. */
async function accessLevelOf(api: AzureDevOpsApi, credential: AzureCredential, identity: string): Promise<boolean | null> {
  let res: Awaited<ReturnType<AzureDevOpsApi['request']>>
  try {
    res = await api.request(`/_apis/${isPrincipal(credential) ? 'serviceprincipalentitlements' : 'userentitlements'}/${identity}?api-version=7.1-preview.${isPrincipal(credential) ? 1 : 3}`, { host: AZURE_DEVOPS_ENTITLEMENTS_HOST })
  } catch (err) {
    // the right to read access levels is not needed for anything else
    if (err instanceof AzureRefusedError || (err instanceof HostUnavailableError && err.reason !== 'too_many_requests')) return null
    throw err
  }
  if (res.status !== 200) return null
  const level = obj(objectOf(res).accessLevel)
  if (level.accountLicenseType === 'stakeholder') return false
  // a Visual Studio subscriber, for one, has no licence of the organisation and needs none
  if (level.accountLicenseType === 'none') return level.licensingSource === 'account' || level.licensingSource === 'none' ? false : null
  return typeof level.accountLicenseType === 'string' ? true : null
}

/**
 * The repositories the credential can read, by project and name; at most `max`. When there are more, those of `keep` (the
 * ids the connection has already) come first: a new repository earlier in the alphabet must not push out one in use.
 */
export async function listAzureRepositories(api: AzureDevOpsApi, { max = AZURE_REPOSITORIES_MAX, keep = new Set() }: { max?: number; keep?: ReadonlySet<string> } = {}): Promise<{ repositories: AzureRepository[]; limitReached: boolean }> {
  const res = await api.request('/_apis/git/repositories', { maxBytes: LIST_MAX_BYTES, timeoutMs: LIST_TIMEOUT_MS })
  if (res.status === 403) throw new AzureRefusedError(403, errorCodeOf(res))
  if (res.status !== 200) throw new HostUnavailableError(`Azure DevOps answered with an error (${res.status}).`, `http_${res.status}`)
  const found = itemsOf(res).map(repositoryOf).filter((r): r is AzureRepository => r !== null)
  const key = (r: AzureRepository) => `${r.project.toLowerCase()}/${r.name.toLowerCase()}/${r.id}`
  const sorted = found.map((r) => [key(r), r] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, r]) => r)
  if (sorted.length <= max) return { repositories: sorted, limitReached: false }
  const known = sorted.filter((r) => keep.has(r.id)).slice(0, max)
  const chosen = new Set([...known, ...sorted.filter((r) => !keep.has(r.id)).slice(0, max - known.length)])
  return { repositories: sorted.filter((r) => chosen.has(r)), limitReached: true }
}

/** Whether the credential may push to each repository, by its id; null when Azure DevOps does not say. */
export async function pushRights(api: AzureDevOpsApi, repositories: readonly AzureRepository[]): Promise<Map<string, boolean> | null> {
  const out = new Map<string, boolean>()
  for (let at = 0; at < repositories.length; at += PERMISSIONS_AT_ONCE) {
    const part = repositories.slice(at, at + PERMISSIONS_AT_ONCE)
    const tokens = new Map(part.map((r) => [`repoV2/${r.projectId}/${r.id}`, r.id]))
    let res: Awaited<ReturnType<AzureDevOpsApi['request']>>
    try {
      res = await api.request('/_apis/security/permissionevaluationbatch', {
        method: 'POST',
        json: { alwaysAllowAdministrators: false, evaluations: [...tokens.keys()].map((token) => ({ securityNamespaceId: GIT_NAMESPACE, token, permissions: CONTRIBUTE })) },
      })
    } catch (err) {
      // reading works all the same, and the first push will tell
      if (err instanceof AzureRefusedError || err instanceof HostUnavailableError) return null
      throw err
    }
    const { evaluations } = objectOf(res)
    if (res.status !== 200 || !Array.isArray(evaluations)) return null
    for (const e of evaluations.map(obj)) {
      const id = typeof e.token === 'string' ? tokens.get(e.token) : undefined
      if (id !== undefined && typeof e.value === 'boolean') out.set(id, e.value)
    }
  }
  return out
}

export interface AzureOrganisationInfo {
  repositories: Array<AzureRepository & { canPush: boolean | null }>
  limitReached: boolean
  /** It may push to one of them at least, or Azure DevOps does not say. */
  canPush: boolean
}

/** The repositories with their push rights: the sync, and the end of the check. `keep`: see `listAzureRepositories`. */
export async function readRepositories(api: AzureDevOpsApi, keep?: ReadonlySet<string>): Promise<AzureOrganisationInfo> {
  const list = await listAzureRepositories(api, keep ? { keep } : {})
  const rights = await pushRights(api, list.repositories)
  const repositories = list.repositories.map((r) => ({ ...r, canPush: rights?.get(r.id) ?? null }))
  return { repositories, limitReached: list.limitReached, canPush: repositories.length === 0 || repositories.some((r) => r.canPush !== false) }
}

/** The whole check of a credential against its organisation (see above); throws what is missing. */
export async function inspectOrganisation(api: AzureDevOpsApi, credential: AzureCredential, keep?: ReadonlySet<string>): Promise<AzureOrganisationInfo> {
  await api.signIn()
  const identity = await identityOf(api, credential)
  const level = identity === null ? null : await accessLevelOf(api, credential, identity)
  if (level === false) {
    throw new AzureOrganisationError('access_level', identityPath(credential), `${who(credential)} has an access level without repositories (Stakeholder). Give it Basic in the settings of the organisation ${api.organisation} under Users.`)
  }
  let info: AzureOrganisationInfo
  try {
    info = await readRepositories(api, keep)
  } catch (err) {
    if (err instanceof AzureRefusedError) throw refusal(credential, api.organisation)
    throw err
  }
  if (info.repositories.length === 0) {
    const also = level === null ? ', and check that its access level is Basic, not Stakeholder' : ''
    throw new AzureOrganisationError('no_project', identityPath(credential), `${who(credential)} can read no repository of the organisation ${api.organisation}. Add it to a project, for example to the project's group Contributors${also}.`)
  }
  return info
}

/** The branches of a repository, at most 10,000; none when the credential does not see it. */
export async function listAzureBranches(api: AzureDevOpsApi, repositoryId: string): Promise<Array<{ name: string; sha: string; protected: boolean }>> {
  const out: Array<{ name: string; sha: string; protected: boolean }> = []
  let next: string | null = null
  for (let page = 0; page < BRANCH_PAGES_MAX; page++) {
    const res = await api.request(`/_apis/git/repositories/${repositoryId}/refs?filter=heads/&$top=${BRANCH_PAGE}${next ? `&continuationToken=${encodeURIComponent(next)}` : ''}`)
    // 404: deleted, or no longer the identity's to see; 403: turned off
    if (res.status === 404 || res.status === 403) return out
    if (res.status !== 200) throw new HostUnavailableError(`Azure DevOps answered with an error (${res.status}).`, `http_${res.status}`)
    for (const ref of itemsOf(res)) {
      const name = branchOf(ref.name)
      if (name && name.length <= 255) out.push({ name, sha: typeof ref.objectId === 'string' ? ref.objectId.slice(0, 64) : '', protected: ref.isLocked === true })
    }
    next = res.headers.get('x-ms-continuationtoken')
    if (!next) return out
  }
  return out
}
