/**
 * SCP-9: what the API asks a Git host about repository templates and about repositories a person makes from one: is the
 * repository there, is it a template, was it made from one, is its default branch protected. Only reads, with what the
 * connections have already: the GitHub App's installation token (`repository_sync`, metadata read, and
 * `repository_read` for a branch) or the token of a GitLab connection. Nothing here creates a repository or changes
 * one: the App is not registered with the right to (`github/permission-sets.ts`), and none is asked for.
 *
 * A host that does not answer throws {@link TemplateHostError} with a reason the caller tells the person. A repository
 * the connection cannot see answers null, and so does one that moved: a name that only redirects is free.
 */
import type { HostProblem } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { SafeFetchError } from '../../http/safe-fetch.ts'
import { gitlabRepo, rulesOf } from './connections.ts'
import { GitHubAuthError, GitHubError, GitHubNotFoundError, GitHubRateLimitError } from './github/client.ts'
import type { PermissionSetName } from './github/permission-sets.ts'
import { getInstallation, type GitHubRepoInput, type InstallationRow } from './github/store.ts'
import { repoInputOf } from './github/sync.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from './github/tokens.ts'
import { ConnectionInputError, getGitLabGroupId, getGitLabProject, HostUnavailableError, listGitLabBranches } from './gitlab.ts'
import { credentialOf, tokenOf } from './token-store.ts'

export class TemplateHostError extends Error {
  override readonly name = 'TemplateHostError'
  constructor(readonly reason: HostProblem) {
    super(`the Git host could not be asked: ${reason}`)
  }
}

export interface HostRepository {
  fullName: string
  defaultBranch: string | null
  /** GitHub's "Template repository"; GitLab has no such mark: null. */
  isTemplate: boolean | null
  /** GitHub: the repository it was made from; null when from none, or when the host does not say (GitLab). */
  madeFrom: string | null
  /** The row PLT-05's list keeps of it. */
  row: GitHubRepoInput
}

export interface TemplateHost {
  installation: InstallationRow
  webUrl: string
  repository(fullName: string): Promise<HostRepository | null>
  /** Whether the host protects the branch; null when it does not say. */
  branchProtected(repository: HostRepository, branch: string): Promise<boolean | null>
  /** GitLab: a group's id, for the page's namespace; null on GitHub or when it cannot be seen. */
  groupId(path: string): Promise<string | null>
}

type HostDeps = Pick<AppDeps, 'db' | 'git' | 'gitTokens'>

const enc = encodeURIComponent
const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** A host's failure as the reason a person reads. */
function problemOf(err: unknown): never {
  if (err instanceof TemplateHostError) throw err
  if (err instanceof GitHubRateLimitError) throw new TemplateHostError('rate_limited')
  if (err instanceof GitHubInstallationUnavailableError) throw new TemplateHostError(err.reason === 'suspended' ? 'suspended' : 'connection_removed')
  if (err instanceof GitHubTokenRefusedError) throw new TemplateHostError('connection_removed')
  if (err instanceof GitHubAuthError) throw new TemplateHostError('credential_invalid')
  if (err instanceof ConnectionInputError) throw new TemplateHostError(err.path === 'token' ? 'credential_invalid' : 'unavailable')
  if (err instanceof HostUnavailableError && err.reason === 'http_429') throw new TemplateHostError('rate_limited')
  if (err instanceof GitHubError || err instanceof HostUnavailableError || err instanceof SafeFetchError) throw new TemplateHostError('unavailable')
  throw err
}

function githubHost(deps: HostDeps, orgId: string, installation: InstallationRow, requestId: string | null): TemplateHost {
  const { git } = deps
  if (!git.app || !git.tokens) throw new TemplateHostError('not_configured')
  if (installation.suspendedAt) throw new TemplateHostError('suspended')
  const tokens = git.tokens
  const get = async <T>(set: PermissionSetName, endpoint: string, path: string): Promise<T | null> => {
    try {
      const { token } = await tokens.installationToken({ orgId, installationId: installation.id, permissionSet: set, purpose: 'platform', requestId })
      return (await git.client.request<T>({ endpoint, path, auth: { kind: 'token', token }, rateLimitKey: installation.externalId })).data
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      return problemOf(err)
    }
  }
  const pathOf = (fullName: string) => {
    const [owner = '', name = ''] = fullName.split('/')
    return `/repos/${enc(owner)}/${enc(name)}`
  }
  return {
    installation,
    webUrl: git.github.webUrl,
    async repository(fullName) {
      const data = await get<{ is_template?: unknown; template_repository?: { full_name?: unknown } | null }>('repository_sync', 'repos.get', pathOf(fullName))
      const row = repoInputOf(data)
      if (!data || !row || !samePath(row.fullName, fullName)) return null
      const from = data.template_repository?.full_name
      return { fullName: row.fullName, defaultBranch: row.defaultBranch, isTemplate: data.is_template === true, madeFrom: typeof from === 'string' ? from : null, row }
    },
    async branchProtected(repository, branch) {
      const data = await get<{ protected?: unknown }>('repository_read', 'repos.branch', `${pathOf(repository.fullName)}/branches/${enc(branch)}`)
      return typeof data?.protected === 'boolean' ? data.protected : null
    },
    groupId: async () => null,
  }
}

async function gitlabHost(deps: HostDeps, orgId: string, installation: InstallationRow): Promise<TemplateHost> {
  const read = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const credential = await credentialOf(tx, installation.id)
      return credential && { credential, token: credential.state === 'valid' ? await tokenOf(tx, deps.gitTokens.decryptForOrg, installation.id) : null }
    },
    { name: 'git.template_host.credential' },
  )
  if (!read) throw new TemplateHostError('connection_removed')
  const { credential, token } = read
  if (!token) throw new TemplateHostError('credential_invalid')
  const rules = rulesOf(deps.gitTokens, { orgId, credential })
  return {
    installation,
    webUrl: credential.baseUrl,
    async repository(fullName) {
      const project = await getGitLabProject(credential.baseUrl, token, fullName, rules).catch(problemOf)
      const row = project && gitlabRepo(project, installation.id, credential)
      if (!project || !row || !samePath(project.pathWithNamespace, fullName)) return null
      return { fullName: project.pathWithNamespace, defaultBranch: project.defaultBranch, isTemplate: null, madeFrom: null, row }
    },
    async branchProtected(repository, branch) {
      const branches = await listGitLabBranches(credential.baseUrl, token, Number(repository.row.externalId.split('@')[0]), rules, branch).catch(problemOf)
      return branches.find((b) => b.name === branch)?.protected ?? null
    },
    groupId: (path) => getGitLabGroupId(credential.baseUrl, token, path, rules).catch(() => null),
  }
}

/** The host of one of the organisation's Git connections (GitHub or GitLab), or {@link TemplateHostError}. */
export async function templateHost(deps: HostDeps, orgId: string, installationId: string, requestId: string | null = null): Promise<TemplateHost> {
  const installation = await deps.db.withOrg(orgId, (tx) => getInstallation(tx, installationId), { name: 'git.template_host.installation' })
  if (!installation || installation.removedAt) throw new TemplateHostError('connection_removed')
  if (installation.provider === 'github') return githubHost(deps, orgId, installation, requestId)
  if (installation.provider === 'gitlab') return gitlabHost(deps, orgId, installation)
  throw new TemplateHostError('connection_removed')
}

/** The host's page to make a repository on, with what the host takes filled in. */
export function createPageUrl(of: { provider: string; webUrl: string; template: string; owner: string; name: string; description: string; groupId?: string | null }): { url: string; filled: boolean } {
  if (of.provider === 'github') {
    // https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository (read 22 December 2026)
    const [templateOwner = '', templateName = ''] = of.template.split('/')
    const url = new URL(`${of.webUrl}/new`)
    for (const [key, value] of Object.entries({ template_owner: templateOwner, template_name: templateName, owner: of.owner, name: of.name, description: of.description, visibility: 'private' })) if (value) url.searchParams.set(key, value)
    return { url: url.toString(), filled: true }
  }
  // GitLab documents no way to fill in its form: the group and the tab of templates are all its page takes
  const url = new URL(`${of.webUrl}/projects/new`)
  if (of.groupId) url.searchParams.set('namespace_id', of.groupId)
  url.hash = 'create_from_template'
  return { url: url.toString(), filled: false }
}
