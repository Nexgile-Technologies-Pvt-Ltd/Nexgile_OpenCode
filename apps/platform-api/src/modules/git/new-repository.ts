/**
 * A new repository at the Git host of a connection (BLD-8, docs/agents/branches.md): where one can be made, with which right, and making
 * it. It is empty then: whoever asked for it makes the first commit through the host's client (`GitHostClient.firstCommit`).
 *
 * Making one needs a right that nothing else here needs, so a connection often lacks it. What is known beforehand is said beforehand
 * (`placesOf`); the rest the host says, and `NotMade` has it with the name that the right has over there:
 *
 * - GitHub: "Repository creation" of the App, which its registration has when the owner of the App added it (`OPTIONAL_PERMISSIONS`), and only in
 *   an organisation (https://docs.github.com/en/rest/repos/repos#create-an-organization-repository). The organisation can forbid it: 403.
 * - GitLab: a group's token with the scope `api` and a role that may create projects (https://docs.gitlab.com/api/projects/).
 * - Azure DevOps: "Create repository" in the project, and of a personal token "Code (read, write, & manage)"
 *   (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/repositories/create?view=azure-devops-rest-7.1). The project says who sees it.
 * - Bitbucket Cloud: a token of the workspace or the project with "Repositories: Admin" (https://api.bitbucket.org/swagger.json).
 * - Bitbucket Data Center: a token with "Project admin" (https://developer.atlassian.com/server/bitbucket/).
 *
 * An answer can be lost. So one with the name that is empty, and is seen by those by whom it shall be seen, counts as made.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_GIT_LIMITS, type StudioGitNotMade, type StudioGitRight } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { SafeFetchError, type SafeResponse } from '../../http/safe-fetch.ts'
import { errorCodeOf, objectOf as azureObjectOf } from './azure-devops/api.ts'
import { azureApi, azureProblem, azureRepo } from './azure-devops/connection.ts'
import { credentialOfStored } from './azure-devops/entra.ts'
import { pushRights, repositoryOf } from './azure-devops/organisation.ts'
import { messageOf, missingPermissionOf, objectOf as bitbucketObjectOf } from './bitbucket/api.ts'
import { cloudRepositoryOf } from './bitbucket/cloud.ts'
import { bitbucketApi, bitbucketProblem, bitbucketRepo } from './bitbucket/connection.ts'
import { placeOfConnection } from './bitbucket/place.ts'
import { serverRepositoryOf } from './bitbucket/server.ts'
import { gitlabRepo, isTurnedOff, rulesOf } from './connections.ts'
import { GitHubAuthError, GitHubError, GitHubNotFoundError, GitHubRateLimitError, GitHubRequestError } from './github/client.ts'
import { withinLevel } from './github/permission-sets.ts'
import { listInstallations, type GitHubRepoInput, type InstallationRow } from './github/store.ts'
import { repoInputOf } from './github/sync.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from './github/tokens.ts'
import { ConnectionInputError, getGitLabGroupId, HostUnavailableError, projectOf, sendGitLab } from './gitlab.ts'
import { credentialsOf, tokenOf, type CredentialRow } from './token-store.ts'
import { normaliseBaseUrl } from './url-normalise.ts'

/** A place where a repository can be made: an organisation, a group, a project of an organisation, a workspace. */
export interface RepositoryPlace {
  installation: InstallationRow
  credential: CredentialRow | null
  /** As the names of its repositories begin. */
  owner: string
  /** The right that making one needs. */
  right: StudioGitRight
  /** Where the place says who sees its repositories: for them no one can say it. */
  sees: 'private' | 'public' | null
  /** Why none can be made there, as far as it is known without asking the host. */
  problem: StudioGitNotMade | null
}

/** The host did not make it, and nothing was changed. `said`: its own words. */
export class NotMade extends Error {
  override readonly name = 'NotMade'
  constructor(
    readonly reason: StudioGitNotMade,
    readonly right: StudioGitRight,
    readonly said: string | null = null,
  ) {
    super(`the repository was not made: ${reason}`)
  }
}

/** The host cannot say now: it is away, or asks to wait. */
export class HostAway extends Error {
  override readonly name = 'HostAway'
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const enc = encodeURIComponent
const byName = (a: string, b: string): number => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)

// ── where ────────────────────────────────────────────────────────────────────

/** The names before the last slash of the connection's repositories, and whether one of them is public. */
async function ownersOf(tx: OrgTx, installationIds: readonly string[]): Promise<Map<string, Array<{ owner: string; isPublic: boolean }>>> {
  const rows = await tx.named('git.new_repository.owners')<{ id: string; owner: string; isPublic: boolean }>`
    select installation_id as id, min(regexp_replace(full_name, '/[^/]*$', '')) as owner, bool_or(not private) as "isPublic"
    from repositories where org_id = ${tx.orgId} and installation_id = any(${`{${installationIds.join(',')}}`}::uuid[]) and removed_at is null and full_name like '%/%'
    group by installation_id, lower(regexp_replace(full_name, '/[^/]*$', ''))`
  const out = new Map<string, Array<{ owner: string; isPublic: boolean }>>()
  for (const { id, owner, isPublic } of rows) out.set(id, [...(out.get(id) ?? []), { owner, isPublic }])
  return out
}

type HostDeps = Pick<AppDeps, 'db' | 'git' | 'gitTokens'>

/** All places of the organisation's connections, by the names of the owners. Nothing is asked of a host. */
export async function placesOf(tx: OrgTx, deps: HostDeps): Promise<RepositoryPlace[]> {
  const installations = (await listInstallations(tx)).filter((i) => i.removedAt === null && !isTurnedOff(deps.gitTokens, tx.orgId, i.provider) && (i.provider !== 'github' || deps.git.app))
  const ids = installations.map(({ id }) => id)
  const [credentials, owners] = ids.length === 0 ? [new Map<string, CredentialRow>(), new Map() as Awaited<ReturnType<typeof ownersOf>>] : [await credentialsOf(tx, ids), await ownersOf(tx, ids)]
  const places = installations.flatMap((installation): RepositoryPlace[] => {
    const credential = credentials.get(installation.id) ?? null
    return placesAt(installation, credential, owners.get(installation.id) ?? [])
  })
  return places.sort((a, b) => byName(a.owner, b.owner))
}

function placesAt(installation: InstallationRow, credential: CredentialRow | null, known: ReadonlyArray<{ owner: string; isPublic: boolean }>): RepositoryPlace[] {
  const { provider, accountLogin, accountType } = installation
  const place = (owner: string, right: StudioGitRight, problem: StudioGitNotMade | null, sees: RepositoryPlace['sees'] = null): RepositoryPlace => ({ installation, credential, owner, right, sees, problem })
  if (provider === 'github') {
    const problem = installation.suspendedAt ? 'suspended' : accountType === 'user' ? 'personal_account' : withinLevel('write', installation.permissions.repository_creation) ? null : 'no_right'
    return [place(accountLogin, 'github_repository_creation', problem)]
  }
  if (!credential) return []
  const unusable = credential.state !== 'valid' ? 'credential_invalid' : credential.relay ? 'behind_relay' : null
  const lacks = (scope: string): StudioGitNotMade | null => unusable ?? (credential.scopes.length > 0 && !credential.scopes.includes(scope) ? 'no_right' : null)
  // the place of the connection itself, and those in it that it has repositories in
  const inIt = (first: string | null): string[] => [...new Map([...(first === null ? [] : [first]), ...known.map(({ owner }) => owner)].map((owner) => [owner.toLowerCase(), owner])).values()]
  if (provider === 'gitlab') {
    if (accountType !== 'group') return [place(accountLogin, 'gitlab_api', unusable ?? 'one_repository')]
    return inIt(accountLogin).map((owner) => place(owner, 'gitlab_api', lacks('api')))
  }
  if (provider === 'azure_devops') return known.map(({ owner, isPublic }) => place(owner, 'azure_create_repository', unusable, isPublic ? 'public' : 'private'))
  if (provider !== 'bitbucket') return []
  const { product, kind, workspace, project } = placeOfConnection({ baseUrl: credential.baseUrl, host: credential.host, accountLogin, accountType })
  const right = product === 'cloud' ? 'bitbucket_repository_admin' : 'bitbucket_project_admin'
  if (kind === 'repository') return [place(accountLogin, right, unusable ?? 'one_repository')]
  if (product === 'cloud') return [place(kind === 'project' ? `${workspace}/${project}` : workspace!, right, lacks('repository:admin'))]
  return inIt(kind === 'project' ? project! : null).map((owner) => place(owner, right, unusable))
}

// ── making one ───────────────────────────────────────────────────────────────

export interface NewRepository {
  name: string
  private: boolean
}
/** `wasThere`: an empty one with this name was there already. */
export interface MadeRepository {
  row: GitHubRepoInput & { canPush?: boolean | null }
  wasThere: boolean
}

/** What a host says after it was asked to make one. */
type Answer = { made: GitHubRepoInput & { canPush?: boolean | null } } | 'name_taken'

/** One host's own way. `find`: the one with the name, and whether it is empty. */
interface Maker {
  make(wanted: NewRepository): Promise<Answer>
  find(name: string): Promise<{ row: GitHubRepoInput & { canPush?: boolean | null }; isEmpty: boolean } | null>
}

/** Makes the repository, or takes the one with this name that is there and empty. */
export async function makeRepository(deps: HostDeps, who: { orgId: string; requestId: string | null }, place: RepositoryPlace, wanted: NewRepository): Promise<MadeRepository> {
  if (place.problem) throw new NotMade(place.problem, place.right)
  if (place.sees !== null && (place.sees === 'private') !== wanted.private) throw new NotMade('place_decides', place.right)
  try {
    const maker = await makerOf(deps, who, place)
    const answer = await maker.make(wanted)
    if (answer !== 'name_taken') return { row: answer.made, wasThere: false }
    const there = await maker.find(wanted.name)
    if (!there?.isEmpty || there.row.private !== wanted.private || there.row.archived) throw new NotMade('name_taken', place.right)
    return { row: there.row, wasThere: true }
  } catch (err) {
    throw problemOf(err, place.right)
  }
}

async function makerOf(deps: HostDeps, who: { orgId: string; requestId: string | null }, place: RepositoryPlace): Promise<Maker> {
  if (place.installation.provider === 'github') return githubMaker(deps, who, place)
  const { orgId } = who
  const credential = place.credential!
  const token = await deps.db.withOrg(orgId, (tx) => tokenOf(tx, deps.gitTokens.decryptForOrg, place.installation.id), { name: 'git.new_repository.credential' })
  if (token === null) throw new NotMade('credential_invalid', place.right)
  if (place.installation.provider === 'gitlab') return gitlabMaker(deps, orgId, place, credential, token)
  if (place.installation.provider === 'azure_devops') return azureMaker(deps, orgId, place, credential, token)
  return bitbucketMaker(deps, orgId, place, credential, token)
}

const TAKEN = /already (?:exists|been taken|taken)|name.*(?:in use|taken)/i
/** What a host says when all repositories of a place are private, or none may be. */
const VISIBILITY = /visibility/i

function githubMaker({ git }: HostDeps, { orgId, requestId }: { orgId: string; requestId: string | null }, { installation, owner, right }: RepositoryPlace): Maker {
  if (!git.app || !git.tokens) throw new NotMade('no_right', right)
  const tokens = git.tokens
  const call = async <T>(set: 'repository_create' | 'repository_read', endpoint: string, path: string, json?: unknown): Promise<T> => {
    const { token } = await tokens.installationToken({ orgId, installationId: installation.id, permissionSet: set, purpose: 'platform', requestId })
    return (await git.client.request<T>({ endpoint, path, auth: { kind: 'token', token }, rateLimitKey: installation.externalId, ...(json === undefined ? {} : { method: 'POST', json }) })).data
  }
  return {
    async make({ name, private: isPrivate }) {
      try {
        const row = repoInputOf(await call('repository_create', 'orgs.repos.create', `/orgs/${enc(owner)}/repos`, { name, private: isPrivate }))
        if (!row) throw new HostAway('GitHub gave no repository.')
        return { made: row }
      } catch (err) {
        if (err instanceof GitHubNotFoundError) throw new NotMade('owner_unknown', right, err.message)
        // "Resource not accessible by integration" is the right of the App; anything else is what the organisation allows
        if (err instanceof GitHubAuthError && err.status === 403) throw new NotMade(/not accessible by integration/i.test(err.message) ? 'no_right' : 'not_allowed', right, err.message)
        if (!(err instanceof GitHubRequestError) || err.status !== 422) throw err
        const said = err.reasons.join(' ') || err.message
        if (TAKEN.test(said)) return 'name_taken'
        throw new NotMade(VISIBILITY.test(said) ? 'place_decides' : 'refused', right, said)
      }
    },
    async find(name) {
      try {
        const row = repoInputOf(await call('repository_read', 'repos.get', `/repos/${enc(owner)}/${enc(name)}`))
        // a name that only leads to another one is not free, and that one is none of ours
        if (!row || row.fullName.toLowerCase() !== `${owner}/${name}`.toLowerCase()) return null
        return { row, isEmpty: list(await call('repository_read', 'repos.branches', `/repos/${enc(owner)}/${enc(name)}/branches?per_page=1`)).length === 0 }
      } catch (err) {
        if (err instanceof GitHubNotFoundError) return null
        throw err
      }
    },
  }
}

function gitlabMaker(deps: HostDeps, orgId: string, { installation, owner, right }: RepositoryPlace, credential: CredentialRow, token: string): Maker {
  const rules = rulesOf(deps.gitTokens, { orgId, credential })
  const base = normaliseBaseUrl(credential.baseUrl)
  if ('problem' in base) throw new Error('git connections: not the address of a server')
  const rowOf = (json: unknown): GitHubRepoInput | null => {
    const project = projectOf(json)
    return project && gitlabRepo(project, installation.id, base)
  }
  return {
    async make({ name, private: isPrivate }) {
      const group = await getGitLabGroupId(credential.baseUrl, token, owner, rules)
      if (group === null) throw new NotMade('owner_unknown', right)
      const { status, json, said, insufficientScope } = await sendGitLab(credential.baseUrl, '/projects', token, rules, { name, path: name, namespace_id: Number(group), visibility: isPrivate ? 'private' : 'public', default_branch: 'main' })
      if (status === 401) throw new NotMade('credential_invalid', right, said)
      if (status === 403) throw new NotMade(insufficientScope ? 'no_right' : 'not_allowed', right, said)
      if (status >= 300) {
        if (TAKEN.test(said ?? '')) return 'name_taken'
        if (VISIBILITY.test(said ?? '')) throw new NotMade('place_decides', right, said)
        // "namespace is not valid" is what GitLab says to a role that may not create projects in the group
        throw new NotMade(/namespace.*(?:not valid|invalid)|not allowed to create/i.test(said ?? '') ? 'not_allowed' : 'refused', right, said)
      }
      const row = rowOf(json)
      if (!row) throw new HostAway('GitLab gave no project.')
      return { made: row }
    },
    async find(name) {
      const { status, json } = await sendGitLab(credential.baseUrl, `/projects/${enc(`${owner}/${name}`)}`, token, rules)
      const row = status < 300 ? rowOf(json) : null
      return row && { row, isEmpty: obj(json).empty_repo === true }
    },
  }
}

function azureMaker(deps: HostDeps, orgId: string, { installation, owner, right }: RepositoryPlace, credential: CredentialRow, token: string): Maker {
  const api = azureApi(deps.gitTokens, rulesOf(deps.gitTokens, { orgId, credential }), credential.baseUrl, credentialOfStored(credential, token))
  const [organisation = '', project = ''] = owner.split('/')
  const rowOf = async (json: Record<string, unknown>) => {
    const repository = repositoryOf(json)
    if (!repository) return null
    return { ...azureRepo({ ...repository, canPush: (await pushRights(api, [repository]))?.get(repository.id) ?? null }, organisation, installation.id) }
  }
  const wordsOf = (res: SafeResponse): string | null => {
    const { message } = azureObjectOf(res)
    return typeof message === 'string' ? message : null
  }
  return {
    async make({ name }) {
      const found = await api.request(`/_apis/projects/${enc(project)}`)
      const { id } = azureObjectOf(found)
      if (found.status === 404 || (found.status === 200 && typeof id !== 'string')) throw new NotMade('owner_unknown', right)
      if (found.status !== 200) throw new NotMade('no_right', right, wordsOf(found))
      const res = await api.request('/_apis/git/repositories', { method: 'POST', json: { name, project: { id } } })
      if (res.status === 403) throw new NotMade('no_right', right, wordsOf(res))
      // TF400948: "A Git repository with the name … already exists."
      if (res.status === 409 || errorCodeOf(res) === 'TF400948') return 'name_taken'
      if (res.status >= 300) throw new NotMade('refused', right, wordsOf(res))
      const row = await rowOf(azureObjectOf(res))
      if (!row) throw new HostAway('Azure DevOps gave no repository.')
      return { made: row }
    },
    async find(name) {
      const res = await api.request(`/${enc(project)}/_apis/git/repositories/${enc(name)}`)
      const row = res.status === 200 ? await rowOf(azureObjectOf(res)) : null
      if (!row) return null
      const refs = await api.request(`/_apis/git/repositories/${row.externalId.split('@')[0]}/refs?filter=heads/&$top=1`)
      return { row, isEmpty: refs.status === 200 && list(azureObjectOf(refs).value).length === 0 }
    },
  }
}

function bitbucketMaker(deps: HostDeps, orgId: string, { installation, owner, right }: RepositoryPlace, credential: CredentialRow, token: string): Maker {
  const api = bitbucketApi(deps.gitTokens, rulesOf(deps.gitTokens, { orgId, credential }), credential, token)
  const isCloud = api.product === 'cloud'
  // Cloud: `workspace` or `workspace/PROJECT`; Data Center: the key of the project
  const [workspace = '', project] = owner.split('/')
  const pathOf = (name: string): string => (isCloud ? `/repositories/${enc(workspace)}/${enc(name.toLowerCase())}` : `/api/latest/projects/${enc(owner)}/repos/${enc(name.toLowerCase())}`)
  const rowOf = (json: Record<string, unknown>): GitHubRepoInput | null => {
    const repository = isCloud ? cloudRepositoryOf(json) : serverRepositoryOf(json, credential.baseUrl)
    return repository && bitbucketRepo(repository, installation.id)
  }
  return {
    async make({ name, private: isPrivate }) {
      const res = isCloud
        ? await api.request(pathOf(name), { method: 'POST', json: { scm: 'git', name, is_private: isPrivate, ...(project === undefined ? {} : { project: { key: project } }) } })
        : await api.request(`/api/latest/projects/${enc(owner)}/repos`, { method: 'POST', json: { name, scmId: 'git', public: !isPrivate } })
      if (res.status < 300) {
        const row = rowOf(bitbucketObjectOf(res))
        if (!row) throw new HostAway('Bitbucket gave no repository.')
        return { made: row }
      }
      const said = messageOf(res)
      const missing = missingPermissionOf(res)
      // Cloud names the scope that a token lacks; without a name it is the workspace that does not allow it
      if (missing) throw new NotMade(!isCloud || missing.scopes.length > 0 ? 'no_right' : 'not_allowed', right, said)
      if (res.status === 409 || TAKEN.test(said)) return 'name_taken'
      throw new NotMade(res.status === 404 ? 'owner_unknown' : 'refused', right, said)
    },
    async find(name) {
      const res = await api.request(pathOf(name))
      const row = res.status === 200 ? rowOf(bitbucketObjectOf(res)) : null
      // an empty one of Data Center answers a list without anything in it
      return row && { row, isEmpty: (await api.list(isCloud ? `${pathOf(name)}/refs/branches?pagelen=1` : `${pathOf(name)}/branches?limit=1`, 1)).items.length === 0 }
    },
  }
}

/** What went wrong at a host, as the caller says it: a reason, or that it is away. Any other error stays what it is. */
function problemOf(err: unknown, right: StudioGitRight): unknown {
  if (err instanceof NotMade || err instanceof HostAway) return err
  if (err instanceof GitHubInstallationUnavailableError) return new NotMade(err.reason === 'suspended' ? 'suspended' : 'credential_invalid', right)
  // more than the installation was granted: taken away since the page was read
  if (err instanceof GitHubTokenRefusedError) return new NotMade('no_right', right)
  if (err instanceof GitHubRateLimitError) return new HostAway(err.message)
  if (err instanceof GitHubAuthError) return new NotMade('credential_invalid', right, err.message)
  // GitHub refuses the token itself when the App has the right no more
  if (err instanceof GitHubRequestError && err.status === 422) return new NotMade('no_right', right, err.message)
  if (err instanceof GitHubError) return new HostAway(err.message)
  const told = azureProblem(err) ?? bitbucketProblem(err)
  if (told) return told.refused ? new NotMade('credential_invalid', right, told.error.message) : new HostAway(told.error.message)
  if (err instanceof ConnectionInputError || err instanceof HostUnavailableError || err instanceof SafeFetchError) return new HostAway(err.message)
  return err
}

/** So many places in one answer. */
export const PLACES_MAX = STUDIO_GIT_LIMITS.owners
