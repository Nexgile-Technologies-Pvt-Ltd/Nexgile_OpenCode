/**
 * DOR-9: what a code host says of the people who write comments there, and of the branch that a command would write to.
 *
 * **Who may ask** (`mayWrite`): whoever may push to the repository. The connection is asked first:
 *
 * - GitHub: https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user
 * - GitLab: https://docs.gitlab.com/api/members/, one member with the groups above the project; Developer pushes.
 * - Bitbucket Cloud: https://developer.atlassian.com/cloud/bitbucket/rest/api-group-workspaces/, the permission that somebody has in one repository. It
 *   answers only a token with the scope to administer the repository.
 * - Bitbucket Data Center: `GET /rest/api/latest/users` with a filter for a permission
 *   (https://developer.atlassian.com/server/bitbucket/rest/v906/api-group-system-maintenance/), which it answers to everybody who is signed in.
 * - Azure DevOps tells an account of its own rights and of nobody else's.
 *
 * Where the connection does not hear it, Git is asked with the access that the writer allowed Nexgile (modules/git/person/may-push.ts). Where nobody says it,
 * nothing starts.
 *
 * **Where the commits go** (`holdsBack`): onto the branch of the pull request only when nothing that the host shows protects it and the connection may push.
 * An agent gets by no rule, also where the account of the connection could: then its work comes as a pull request into that branch.
 */
import type { AppDeps } from '../../http/deps.ts'
import { GitHubAuthError, GitHubNotFoundError } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import { HostAway } from '../../modules/git/person/hosts.ts'
import { mayConnectionPush, mayPersonPush } from '../../modules/git/person/may-push.ts'
import type { NoAccess } from '../../modules/git/person/service.ts'
import type { ReviewEnv } from '../../review/env.ts'
import { HostTrouble, type HostWriter, type ReviewHost } from '../../review/host.ts'
import { troubleOf } from '../../review/hosts/connected.ts'
import { productOf } from '../../review/hosts/words.ts'
import { HostRequestError, HostScopeError } from '../../specs/repo-sync/host-error-types.ts'
import type { CommandRepository } from './store.ts'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const enc = encodeURIComponent

export interface RightsEnv {
  review: Pick<ReviewEnv, 'github' | 'connected'>
  /** Asked with the person's own access; `needs`: it gives none now. */
  mayPersonPush(who: { orgId: string; userId: string }, repository: CommandRepository): Promise<boolean | { needs: NoAccess }>
  mayConnectionPush(orgId: string, repository: CommandRepository): Promise<boolean | null>
}

export const rightsEnv = (deps: AppDeps, review: RightsEnv['review']): RightsEnv => ({
  review, mayPersonPush: (who, repository) => mayPersonPush(deps, who, repository), mayConnectionPush: (orgId, repository) => mayConnectionPush(deps, orgId, repository),
})

const BUSY_USERS = 100
const WRITES = new Set(['write', 'admin'])

/** The host's own trouble in the words that the jobs know. A question that the connection may not ask has no answer: null. */
async function asked<T>(op: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof HostScopeError) return null
    if (err instanceof HostAway || (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))) throw new HostTrouble('away', op)
    const trouble = troubleOf(op, err)
    if (trouble instanceof HostTrouble && trouble.kind === 'lost' && trouble.status !== 'token_refused') return null
    throw trouble
  }
}

/** What the connection hears of an account; null: nothing. */
async function heardOf(env: RightsEnv, orgId: string, repository: CommandRepository, host: Pick<ReviewHost, 'mayWrite'>, writer: HostWriter): Promise<boolean | null> {
  const told = await host.mayWrite(writer)
  if (told !== null) return told
  const place = { installationId: repository.installationId, gitRepositoryId: repository.id }
  switch (productOf(repository)) {
    case 'bitbucket_cloud':
      return asked('permission', async () => {
        const client = env.review.connected.bitbucket(orgId, place)
        const [workspace = '', name = ''] = (await client.nameThere()).split('/')
        const query = new URLSearchParams({ q: `user.uuid="${writer.accountId.replace(/["\\]/g, '')}"`, fields: 'values.permission,values.user.uuid' })
        const res = await client.send('permissions.of_user', `//workspaces/${enc(workspace)}/permissions/repositories/${enc(name)}?${query}`)
        if (res.status !== 200) return null
        const found = list(obj(res.json()).values).filter((v) => obj(v.user).uuid === writer.accountId)
        return found.some((v) => WRITES.has(String(v.permission)))
      })
    case 'bitbucket_server':
      // a relay answers for the account of the connection alone
      if (repository.isRelayed) return null
      return asked('permission', async () => {
        const client = env.review.connected.bitbucket(orgId, place)
        const [project = '', name = ''] = (await client.nameThere()).split('/')
        const query = new URLSearchParams({ filter: writer.login, limit: String(BUSY_USERS), 'permission.1': 'REPO_WRITE', 'permission.1.projectKey': project, 'permission.1.repositorySlug': name })
        const res = await client.send('users.with_permission', `//api/latest/users?${query}`)
        if (res.status !== 200) return null
        const { values, isLastPage } = obj(res.json())
        const found = list(values).some((v) => String(v.name).toLowerCase() === writer.login.toLowerCase() && String(v.id) === writer.accountId)
        return found ? true : isLastPage === false ? null : false
      })
    default:
      return null
  }
}

/** `needs`: only the writer's own access could say it, and it gives none now. */
export type MayWrite = 'yes' | 'no' | 'unknown' | { needs: NoAccess }

/** `person`: whose account of the host this is; null: nobody whom the organisation knows. */
export async function mayWrite(env: RightsEnv, orgId: string, repository: CommandRepository, host: Pick<ReviewHost, 'mayWrite'>, writer: HostWriter, person: { userId: string } | null): Promise<MayWrite> {
  const heard = await heardOf(env, orgId, repository, host, writer)
  if (heard !== null) return heard ? 'yes' : 'no'
  if (!person || repository.isRelayed) return 'unknown'
  const own = await asked('permission_own', () => env.mayPersonPush({ orgId, userId: person.userId }, repository))
  return own === null ? 'unknown' : typeof own === 'object' ? own : own ? 'yes' : 'no'
}

// ── the branch of the pull request ──────────────────────────────────────────

/** Why nothing is pushed to a branch: it is the main one, something protects it, or nobody says that we may. `gone`: there is no such branch. */
export type HeldBack = 'main' | 'protected' | 'not_allowed' | 'gone'

/** Rules that let a push of new commits through. Everything else may ask for a review, a check or a signature. */
const HARMLESS_RULES = new Set(['creation', 'deletion', 'non_fast_forward'])
const inPath = (branch: string): string => branch.split('/').map(enc).join('/')

export async function holdsBack(env: RightsEnv, orgId: string, repository: CommandRepository, branch: string): Promise<HeldBack | null> {
  if (branch === repository.defaultBranch) return 'main'
  const held = await ruleOf(env, orgId, repository, branch)
  if (held !== null) return held
  // GitLab said it with the branch, and GitHub gave a token for it
  if (repository.provider === 'github' || repository.provider === 'gitlab') return null
  return (await asked('push_right', () => env.mayConnectionPush(orgId, repository))) === true ? null : 'not_allowed'
}

/** What nobody says counts as protected. */
const free = (held: HeldBack | 'free' | null): HeldBack | null => (held === 'free' ? null : (held ?? 'protected'))

async function ruleOf(env: RightsEnv, orgId: string, repository: CommandRepository, branch: string): Promise<HeldBack | null> {
  const place = { installationId: repository.installationId, gitRepositoryId: repository.id }
  switch (productOf(repository)) {
    case 'github':
      return gitHubRule(env, orgId, repository, branch)
    case 'gitlab':
      return free(await asked('branch', async () => {
        // https://docs.gitlab.com/api/branches/#get-single-repository-branch
        const res = await env.review.connected.gitlab(orgId, place).send({ op: 'branches.get', path: `/repository/branches/${enc(branch)}` })
        if (res.status === 404) return 'gone' as const
        const said = res.status === 200 ? obj(res.json()) : {}
        return said.protected !== false ? ('protected' as const) : said.can_push === true ? ('free' as const) : ('not_allowed' as const)
      }))
    case 'azure_devops':
      return free(await asked('branch', async () => {
        const client = env.review.connected.azure(orgId, place)
        const there = obj((await client.send('repositories.get', '')).json())
        const project = text(obj(there.project).id)
        const id = text(there.id)
        if (!project || !id) return 'not_allowed' as const
        const refs = await client.send('refs.list', `/refs?filter=${enc(`heads/${branch}`)}`)
        if (refs.status === 200 && !list(obj(refs.json()).value).some((r) => r.name === `refs/heads/${branch}`)) return 'gone' as const
        // https://learn.microsoft.com/en-us/rest/api/azure/devops/git/policy-configurations/get
        const query = new URLSearchParams({ repositoryId: id, refName: `refs/heads/${branch}`, $top: '100' })
        const res = await client.send('policies.of_branch', `/${enc(project)}/_apis/git/policy/configurations?${query}`)
        const { value } = res.status === 200 ? obj(res.json()) : {}
        if (!Array.isArray(value)) return 'protected' as const
        return list(value).some((policy) => policy.isEnabled !== false && policy.isBlocking !== false && policy.isDeleted !== true) ? ('protected' as const) : ('free' as const)
      }))
    case 'bitbucket_cloud':
    case 'bitbucket_server':
      return free(await asked('branch', () => bitbucketRule(env, orgId, repository, branch, productOf(repository) === 'bitbucket_cloud')))
  }
}

async function gitHubRule(env: RightsEnv, orgId: string, repository: CommandRepository, branch: string): Promise<HeldBack | null> {
  const { client, tokens } = env.review.github
  if (!tokens) return 'not_allowed'
  const base = `/repos/${repository.fullName.split('/').map(enc).join('/')}`
  try {
    // the set that a workspace pushes with: an installation that gave no right to write refuses it
    const { token } = await tokens.installationToken({ orgId, installationId: repository.installationId, repositoryIds: [repository.id], permissionSet: 'runner', purpose: 'platform' })
    const read = async <T>(endpoint: string, path: string): Promise<T> => (await client.request<T>({ endpoint, path, auth: { kind: 'token', token }, query: { per_page: 100 } })).data
    const there = await read<{ protected?: unknown }>('commands.branch', `${base}/branches/${inPath(branch)}`).catch((err: unknown) => {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    })
    if (there === null) return 'gone'
    if (there.protected !== false) return 'protected'
    // https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch
    const rules = await read<unknown>('commands.branch_rules', `${base}/rules/branches/${inPath(branch)}`).catch((err: unknown) => {
      if (err instanceof GitHubNotFoundError) return []
      throw err
    })
    return Array.isArray(rules) && list(rules).every((rule) => HARMLESS_RULES.has(String(rule.type))) ? null : 'protected'
  } catch (err) {
    if (err instanceof GitHubTokenRefusedError || err instanceof GitHubAuthError || err instanceof GitHubInstallationUnavailableError) return 'not_allowed'
    throw err
  }
}

/** Bitbucket shows its rules to administrators alone. What it shows everybody is which branches its model calls main and release branches. */
async function bitbucketRule(env: RightsEnv, orgId: string, repository: CommandRepository, branch: string, isCloud: boolean): Promise<HeldBack | 'free'> {
  const client = env.review.connected.bitbucket(orgId, { installationId: repository.installationId, gitRepositoryId: repository.id })
  const [owner = '', name = ''] = (await client.nameThere()).split('/')
  const read = async (op: string, path: string): Promise<Obj | null> => {
    const res = await client.send(op, path)
    if (res.status === 404 || res.status === 204) return null
    return obj(client.ok(op, res).json())
  }
  const there = isCloud
    ? await read('branches.get', `/refs/branches/${inPath(branch)}?fields=name`)
    : list((await read('branches.list', `/branches?filterText=${enc(branch)}&limit=100`))?.values).find((b) => b.displayId === branch) ?? null
  if (there === null) return 'gone'
  const nameOf = (b: unknown): string | null => {
    const { name: called, displayId, branch: inner } = obj(b)
    return text(called) ?? text(displayId) ?? text(obj(inner).name)
  }
  // a relay passes no question about the model on, and the default branch was looked at before
  const model = await read('branching_model', isCloud ? '/effective-branching-model' : `//branch-utils/latest/projects/${enc(owner)}/repos/${enc(name)}/branchmodel`).catch((err: unknown) => {
    if (err instanceof HostRequestError && !err.retryable) return null
    throw err
  })
  const main = [nameOf(model?.development), nameOf(model?.production)]
  const release = list(isCloud ? model?.branch_types : model?.types).filter((t) => String(isCloud ? t.kind : t.id).toLowerCase() === 'release').flatMap((t) => text(t.prefix) ?? [])
  if (main.includes(branch) || release.some((prefix) => branch.startsWith(prefix))) return 'protected'
  if (isCloud) return 'free'
  // https://developer.atlassian.com/server/bitbucket/rest/v906/api-group-repository/: only an administrator reads them; the server holds everybody else to them itself
  const rules = await client.send('restrictions.list', `//branch-permissions/latest/projects/${enc(owner)}/repos/${enc(name)}/restrictions?matcherType=BRANCH&matcherId=${enc(`refs/heads/${branch}`)}&limit=1`).catch((err: unknown) => {
    if (err instanceof HostRequestError || err instanceof HostScopeError) return null
    throw err
  })
  return rules?.status === 200 && list(obj(rules.json()).values).length > 0 ? 'protected' : 'free'
}
