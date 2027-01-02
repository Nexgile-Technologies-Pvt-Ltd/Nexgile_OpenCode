/**
 * A made-up Azure DevOps Services with its Microsoft Entra sign-in (RPO-3.1, #970): the tests' and the local stack's
 * (`infra/dev/fake-azure-devops.ts`). It answers as `serveSources` (`source-server.ts`) sends requests to it, for three hosts:
 *
 * - `login.microsoftonline.com`: `POST /{tenant}/oauth2/v2.0/token` for an app with a client secret or a certificate, for
 *   Azure DevOps' scope only, with Entra's error bodies (`AADSTS90002`, `700016`, `7000215`, `7000222`, `700027`);
 * - `dev.azure.com/{organisation}`: `_apis/connectionData`, `_apis/projects`, `_apis/git/repositories` (all of them, or a
 *   project's; no pages, as at Azure DevOps), `_apis/git/repositories/{id}/refs` (`filter`, `$top`, `continuationToken`, `peelTags`;
 *   the header `x-ms-continuationtoken`), `_apis/security/permissionevaluationbatch`, and the inside of a repository
 *   (`fake-azure-git.ts`), which is a real Git repository from the first file that is written into it; work items and
 *   service hooks (`fake-azure-boards.ts`, JSY-4, #1093), and the builds of a project (`fake-azure-builds.ts`, PRQ-8);
 * - the repositories themselves at `dev.azure.com/{organisation}/{project}/_git/{repository}` (or `{organisation}/_git/{repository}`
 *   where both names are the same), over Git's smart HTTP: with `Basic`, any user name and an access token of the sign-in or a
 *   personal token as the password; a sign-in that is refused gets 401 with a challenge, a push without the permission 403;
 * - `vsaex.dev.azure.com/{organisation}`: the access level of a service principal or a person.
 *
 * Who asks: `Bearer` with a token of the sign-in above, or `Basic` with a personal access token. An unknown or ended one
 * gets what the option `signInPage` says: 401, or the sign-in page as Azure DevOps also answers (203, or 302 to it). An
 * identity that is no user of the organisation, or whose organisation belongs to another tenant, gets 401 with
 * `TF401444`. Repositories are seen by the members of their project; an identity with the access level Stakeholder sees
 * none, but the work items. A personal token is refused where its scopes do not reach. `throttle` adds `Retry-After` to answers with status 200, as Azure DevOps does when it holds a caller back;
 * refusals with 429 are ordered at the server (`fail`).
 *
 * People sign in at `GET /{tenant}/oauth2/v2.0/authorize` (PRQ-6, #2320, `fake-people-oauth.ts`): an application of `people` gets an
 * access as that person, for the delegated permissions of Azure DevOps that it asks for and has; Entra leaves an access as it is
 * when it is renewed. `Bearer` is taken for Git too. `_apis/git/policy/configurations` lists the policies of a branch.
 *
 * Shapes and numbers are of https://learn.microsoft.com/en-us/rest/api/azure/devops/ (7.1) and
 * https://learn.microsoft.com/en-us/azure/devops/integrate/, read on 2026-12-22. It was not compared with a real one:
 * the steps for that are in #1104.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { assertionHolds, type AppCertificate } from './certificate.ts'
import { createFakeAzureBuilds } from './fake-azure-builds.ts'
import { azureNewsAnswer, endOfRun, RepositoryNews } from './fake-repository-news.ts'
import { createFakeAzureBoards, type AzureMessage, type FakeAzureBoards } from './fake-azure-boards.ts'
import { writtenInPlace } from '../../../../infra/dev/exchanges.ts'
import { gitHttpBackend, isPushRequest } from '../../../../infra/dev/fake-github/git-http.ts'
import { answerGit, completePullRequest, look, makePullRequest, policyConfigurations, policyEvaluations, type AzurePullRequestSeed, type FakePolicy, type FakePullRequest, type GitCaller, type GitContext, type GitPermission } from './fake-azure-git.ts'
import { basicOf } from './fake-git-http.ts'
import { createFakePeopleOAuth, type FakePeopleOAuth } from './fake-people-oauth.ts'
import { FakeGitRepository, type FileContent } from './git-repository.ts'
import type { MadeUpJob } from './pipelines.ts'
import { countOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export const LOGIN_HOST = 'login.microsoftonline.com'
export const DEVOPS_HOST = 'dev.azure.com'
export const ENTITLEMENTS_HOST = 'vsaex.dev.azure.com'
/** Azure DevOps, by its address and by its id. */
const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'
const SCOPES = ['https://app.vssps.visualstudio.com/.default', `${RESOURCE}/.default`]
/** The delegated permissions that a request names, by their short names; `offline_access` is for the renewal. */
const delegated = (asked: string): string[] => asked.split(' ').filter((s) => s && s !== 'offline_access').map((s) => (s.startsWith(`${RESOURCE}/`) ? s.slice(RESOURCE.length + 1) : `another resource: ${s}`))
const GIT_NAMESPACE = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87'
/** The bits of the namespace "Git Repositories". */
const BITS: Readonly<Record<GitPermission, number>> = { GenericRead: 2, GenericContribute: 4, CreateBranch: 16, PullRequestContribute: 16_384 }

/** The kind of branch policy "Build", and how it stands for a build. */
const BUILD_POLICY = '0609b952-1397-4640-95ec-e00a01b2c241'
const BUILD_POLICY_STATUS = { failed: 'rejected', passed: 'approved', cancelled: 'rejected', skipped: 'approved', running: 'running', waiting: 'queued', manual: 'running' } as const

const guidOf = (text: string) => {
  const h = createHash('sha256').update(text).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const shaOf = (text: string) => createHash('sha1').update(text).digest('hex')

export interface FakeEntraApp {
  clientId: string
  /** The tenant's id or name; the first tenant without it. */
  tenant?: string
  name?: string
  secret?: string
  secretExpiresAt?: number
  certificate?: string
}

/** What the project's groups give: Readers read, Contributors also push. */
export type ProjectRole = 'reader' | 'contributor'
/** `express` is what the web page calls Basic. */
export type AccessLevel = 'express' | 'stakeholder' | 'advanced' | 'none'

export interface FakeAzureRepository {
  id: string
  name: string
  readonly project: string
  defaultBranch: string | null
  disabled: boolean
  /** Name → commit: made-up ones until something is written into the repository, then its own. */
  readonly branches: Record<string, string>
  /** Its tags (`git.tag` makes one). */
  readonly tags: ReturnType<FakeGitRepository['tags']>
  locked: Set<string>
  /** CTL-5: who may not read this one although their group may read the project. */
  denyRead: Set<string>
  /** Identities (client ids, e-mail addresses) that may not push although their group may. */
  denyPush: Set<string>
  /** The same for pull requests with their comments and statuses. */
  denyPullRequests: Set<string>
  /** Branches that take changes from pull requests only (a branch policy). */
  readonly guarded: Set<string>
  /** Its branch policies; how each stands is the test's to say. */
  readonly policies: FakePolicy[]
  readonly git: FakeGitRepository
  /** One commit with these files on a branch, which is made when it is not there (from the default branch); the commit. */
  write(branch: string, files: Record<string, FileContent>, options?: { message?: string; at?: Date; from?: string }): string
  readonly pullRequests: readonly FakePullRequest[]
  /** AUT-3: its builds that end, and what they deployed. */
  readonly news: RepositoryNews
  pullRequest(seed: AzurePullRequestSeed): FakePullRequest
  /**
   * PRQ-8: a build of a branch's head with these jobs; its number. `policy`: the branch whose build policy asks for it, so that a pull
   * request into it shows the build; without one the build is only in the list of builds.
   */
  build(branch: string, jobs: readonly MadeUpJob[], options?: { policy?: string; pipeline?: string }): number
  /** Presses the button of a pull request; false when it conflicts. */
  complete(id: number, options?: { squash?: boolean; message?: string; deleteSource?: boolean }): boolean
  abandon(id: number): void
}

export interface FakeAzureOrganisation {
  readonly name: string
  project(name: string, options?: { visibility?: 'private' | 'public' }): { readonly id: string; rename(name: string): void; remove(): void }
  repository(project: string, name: string, options?: Partial<Pick<FakeAzureRepository, 'defaultBranch' | 'disabled' | 'branches'>>): FakeAzureRepository
  /** The names of a project's repositories. */
  names(project: string): string[]
  removeRepository(project: string, name: string): void
  /** Who may make a repository in every project (`CreateRepository`): contributors alone may not. */
  readonly repositoryMakers: Set<string>
  /** `count` repositories `r-0001`, … in a project. */
  fill(project: string, count: number): void
  /** A service principal (by its client id) or a person (by e-mail address) as a user, with the projects it is in. */
  /** Its id. */
  user(identity: string, options?: { level?: AccessLevel; licensingSource?: string; projects?: Record<string, ProjectRole> }): string
  removeUser(identity: string): void
  /** PRQ-8: identities that may see no build and no test ("View builds"). */
  readonly noBuilds: Set<string>
  /** Its work items and service hooks. */
  readonly boards: FakeAzureBoards
  /** A person's own token. */
  token(value: string, options: { person: string; expiresAt?: number; scopes?: string[] }): void
  revoke(value: string): void
}

export interface FakeAzureDevOps extends SourceFake {
  /** The id of the tenant that `tenant()` answered first. */
  readonly tenantId: string
  readonly tenantName: string
  tenant(name: string): string
  app(app: FakeEntraApp): void
  removeApp(clientId: string): void
  /** An app with a made-up certificate. */
  certificateApp(clientId: string, certificate: AppCertificate): void
  organisation(name: string, options?: { tenant?: string }): FakeAzureOrganisation
  /** Who signs in, by their address, and the applications for that. A renewal can be refused as Entra does (`refuseRenewals`). */
  readonly people: FakePeopleOAuth
  person(email: string, name: string): void
  /** Entra's number of why nobody's access is renewed (50076: sign in again with a second factor); null: they are. */
  refuseRenewals(number: number | null): void
  /** What the service hooks of every organisation have to send, which is then gone. */
  messages(): AzureMessage[]
  /** Every access token given until now ends, as when Microsoft revokes them. */
  endTokens(): void
  /** Access tokens given since the start. */
  readonly tokensGiven: number
  /** The next `times` answers with status 200 carry these headers. */
  throttle(headers: { retryAfter?: number; remaining?: number; limit?: number; reset?: number }, times?: number): void
  /** What a refused sign-in gets (401). */
  signInPage(status: 401 | 203 | 302): void
  /** Whether identities may read their access level (true). */
  levelsVisible(visible: boolean): void
}

interface Membership {
  identity: string
  id: string
  level: AccessLevel
  licensingSource: string
  projects: Map<string, ProjectRole>
}
interface Project {
  id: string
  name: string
  visibility: 'private' | 'public'
}
interface Organisation {
  name: string
  tenant: string
  projects: Project[]
  repositories: Array<FakeAzureRepository & { projectId: string; context: GitContext }>
  users: Map<string, Membership>
  tokens: Map<string, { person: string; expiresAt?: number; scopes: string[]; revoked: boolean }>
  makers: Set<string>
  noBuilds: Set<string>
  builds: ReturnType<typeof createFakeAzureBuilds>
  boards: ReturnType<typeof createFakeAzureBoards>
}

/** What a personal token needs for this request, one of them: the scopes that the page of each call names. */
function scopesFor(request: SourceRequest, area: string | undefined, resource: string | undefined): RegExp {
  // a query and a list of ids are asked for with POST, and read
  const reads = request.method === 'GET' || /\/(?:permissionevaluationbatch|pullrequestquery|wiql|workitemsbatch)$/i.test(request.url.pathname)
  if (area === 'wit') return reads ? /^vso\.work(?:_write|_full)?$/ : /^vso\.work_(?:write|full)$/
  if (area === 'hooks') return /^vso\.(?:work|code|build)/
  if (area === 'projects') return /^vso\.(?:project|code|profile)/
  if (area === 'git' && resource === 'repositories' && request.method === 'POST' && /\/repositories$/i.test(request.url.pathname)) return /^vso\.code_(?:manage|full)$/
  if (area === 'build') return /^vso\.build/
  if (area === 'test') return /^vso\.test/
  if (area === 'git') return reads ? /^vso\.code/ : /^vso\.code_(?:write|manage|full)$/
  return /^vso\./
}

export function createFakeAzureDevOps(options: { now?: () => number; tenantName?: string } = {}): FakeAzureDevOps {
  // where the repositories with files are; gone with the process
  let root: string | null = null
  const folder = () => {
    if (!root) {
      const made = (root = mkdtempSync(join(tmpdir(), 'fake-azure-')))
      process.on('exit', () => rmSync(made, { recursive: true, force: true }))
    }
    return join(root, crypto.randomUUID())
  }
  let ids = 0
  const now = options.now ?? Date.now
  const tenantName = options.tenantName ?? 'fabrikam.onmicrosoft.com'
  const tenants = new Map<string, string>()
  const apps = new Map<string, FakeEntraApp & { tenantId: string }>()
  const organisations = new Map<string, Organisation>()
  const given = new Map<string, { clientId: string; tenantId: string; endsAt: number }>()
  const names = new Map<string, string>()
  const people = createFakePeopleOAuth({ now, lifetimeSeconds: 3_900, prefix: 'made-up.', renewingEnds: false, hasPkce: true, knows: (email) => names.has(email) })
  let noRenewal: number | null = null
  let tokensGiven = 0
  let page: 401 | 203 | 302 = 401
  let visible = true
  let hold: { headers: Record<string, string>; left: number } | null = null

  const makeTenant = (name: string) => {
    const id = guidOf(`tenant:${name.toLowerCase()}`)
    tenants.set(name.toLowerCase(), id)
    tenants.set(id, id)
    return id
  }
  const tenantId = makeTenant(tenantName)

  // ── the sign-in ──────────────────────────────────────────────────────────

  function tokenError(status: number, error: string, number: number, text: string): SourceAnswer {
    const at = new Date(now()).toISOString()
    const trace = guidOf(`trace:${at}`)
    return { status, body: { error, error_description: `AADSTS${number}: ${text} Trace ID: ${trace} Correlation ID: ${trace} Timestamp: ${at}`, error_codes: [number], timestamp: at, trace_id: trace, correlation_id: trace } }
  }

  /** A person's sign-in: the page, and the access for its code or its renewal. */
  function personSignIn(tenant: string, form: URLSearchParams): SourceAnswer {
    const id = (form.get('client_id') ?? '').toLowerCase()
    const app = people.apps.get(id)
    if (app && tenants.get((app.tenant ?? tenantName).toLowerCase()) !== tenant) return tokenError(400, 'unauthorized_client', 700016, `Application with identifier '${id}' was not found in the directory.`)
    if (app && delegated(form.get('scope') ?? '').some((scope) => !app.scopes.includes(scope))) return tokenError(400, 'invalid_grant', 65001, 'The user or administrator has not consented to use the application.')
    if (noRenewal !== null && form.get('grant_type') === 'refresh_token') return tokenError(400, 'invalid_grant', noRenewal, 'The user must sign in again.')
    const made = people.token(form, { id, secret: form.get('client_secret') ?? '' })
    if ('error' in made) {
      if (made.error === 'app') return tokenError(400, 'unauthorized_client', 700016, `Application with identifier '${id}' was not found in the directory.`)
      if (made.error === 'secret') return tokenError(401, 'invalid_client', 7000215, 'Invalid client secret provided.')
      if (made.error === 'redirect') return tokenError(400, 'invalid_request', 50011, 'The redirect URI specified in the request does not match.')
      return form.get('grant_type') === 'refresh_token' ? tokenError(400, 'invalid_grant', 700082, 'The refresh token has expired due to inactivity.') : tokenError(400, 'invalid_grant', 70008, 'The provided authorization code or refresh token has expired.')
    }
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { token_type: 'Bearer', scope: made.grant.scopes.map((s) => `${RESOURCE}/${s}`).join(' '), expires_in: 3_900, ext_expires_in: 3_900, access_token: made.access, refresh_token: made.refresh } }
  }

  function signIn(request: SourceRequest): SourceAnswer {
    const page = /^\/([^/]+)\/oauth2\/v2\.0\/authorize$/.exec(request.url.pathname)
    if (request.method === 'GET' && page) {
      const app = people.apps.get((request.url.searchParams.get('client_id') ?? '').toLowerCase())
      const tenant = tenants.get(decodeURIComponent(page[1]!).toLowerCase())
      if (!tenant || (app && tenants.get((app.tenant ?? tenantName).toLowerCase()) !== tenant)) return { status: 200, headers: { 'content-type': 'text/html' }, body: 'AADSTS90002 or AADSTS700016' }
      const end = people.authorize(request.url.searchParams, delegated)
      return 'location' in end ? { status: 302, headers: { location: end.location } } : { status: 200, headers: { 'content-type': 'text/html' }, body: `AADSTS50011: ${Bun.escapeHTML(end.error)}` }
    }
    if (request.method !== 'POST' || !/^\/[^/]+\/oauth2\/v2\.0\/token$/.test(request.url.pathname)) return { status: 404, body: '' }
    const asked = decodeURIComponent(request.url.pathname.split('/')[1]!).toLowerCase()
    const tenant = tenants.get(asked)
    const form = new URLSearchParams(Buffer.from(request.body).toString())
    if (!tenant) return tokenError(400, 'invalid_request', 90002, `Tenant '${asked}' not found. Check to make sure you have the correct tenant ID and are signing into the correct cloud.`)
    if (form.get('grant_type') === 'authorization_code' || form.get('grant_type') === 'refresh_token') return personSignIn(tenant, form)
    if (form.get('grant_type') !== 'client_credentials') return tokenError(400, 'unsupported_grant_type', 70003, 'The app requested an unsupported grant type.')
    const clientId = (form.get('client_id') ?? '').toLowerCase()
    const forPeople = people.apps.get(clientId)
    // an application for people signs in as itself too, although it may do nothing
    const app = apps.get(clientId) ?? (forPeople && { clientId, secret: forPeople.secret, tenantId: tenants.get((forPeople.tenant ?? tenantName).toLowerCase())! })
    if (!app || app.tenantId !== tenant) return tokenError(400, 'unauthorized_client', 700016, `Application with identifier '${form.get('client_id')}' was not found in the directory '${asked}'.`)
    if (!SCOPES.includes(form.get('scope') ?? '')) return tokenError(400, 'invalid_scope', 70011, "The provided value for the input parameter 'scope' is not valid.")
    if (form.has('client_assertion')) {
      if (form.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' || !app.certificate || !assertionHolds(app.certificate, app.clientId.toLowerCase(), form.get('client_assertion')!, now())) return tokenError(401, 'invalid_client', 700027, 'The certificate with identifier used to sign the client assertion is not registered on application.')
    } else {
      if (!app.secret || form.get('client_secret') !== app.secret) return tokenError(401, 'invalid_client', 7000215, 'Invalid client secret provided. Ensure the secret being sent in the request is the client secret value, not the client secret ID.')
      if (app.secretExpiresAt !== undefined && app.secretExpiresAt <= now()) return tokenError(401, 'invalid_client', 7000222, 'The provided client secret keys for app are expired.')
    }
    const value = `made-up.${Buffer.from(`${app.clientId}:${++tokensGiven}`).toString('base64url')}.${shaOf(`${app.clientId}:${tokensGiven}:${now()}`)}`
    given.set(value, { clientId: app.clientId.toLowerCase(), tenantId: tenant, endsAt: now() + 3_599_000 })
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { token_type: 'Bearer', expires_in: 3599, ext_expires_in: 3599, access_token: value } }
  }

  // ── Azure DevOps ─────────────────────────────────────────────────────────

  const failed = (status: number, message: string, typeKey: string): SourceAnswer => ({ status, body: { $id: '1', innerException: null, message, typeName: `Microsoft.TeamFoundation.${typeKey}, Microsoft.TeamFoundation`, typeKey, errorCode: 0, eventId: 3000 } })
  const listOf = (value: object[]): SourceAnswer => ({ status: 200, body: { count: value.length, value } })

  function refused(message = 'TF400813: The user is not authorized to access this resource.'): SourceAnswer {
    if (page === 302) return { status: 302, headers: { location: `https://spsprodweu1.vssps.visualstudio.com/_signin?realm=${DEVOPS_HOST}` }, body: '' }
    if (page === 203) return { status: 203, headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<!DOCTYPE html><html><head><title>Azure DevOps Services | Sign In</title></head><body></body></html>' }
    return { ...failed(401, message, 'UnauthorizedRequestException'), headers: { 'www-authenticate': `Bearer authorization_uri=https://${LOGIN_HOST}/${tenantId}` } }
  }

  /** The user of the organisation that asks, or the refusal. */
  function userOf(request: SourceRequest, org: Organisation, parts: string[]): (Membership & { scopes: readonly string[] | null }) | SourceAnswer {
    const at = parts.indexOf('_apis')
    const wanted = scopesFor(request, parts[at + 1], parts[at + 2])
    const header = request.headers.authorization ?? null
    const bearer = /^Bearer (.+)$/i.exec(header ?? '')?.[1]
    const grant = people.grantOf(bearer)
    if (grant) {
      const user = org.users.get(grant.login.toLowerCase())
      if (!grant.scopes.some((s) => wanted.test(s))) return refused()
      const tenant = people.apps.get(grant.clientId)?.tenant ?? tenantName
      return user && org.tenant === tenants.get(tenant.toLowerCase()) ? { ...user, scopes: grant.scopes } : failed(401, `TF401444: Please sign-in at least once as ${grant.login} in a web browser to enable access to the service.`, 'UnauthorizedRequestException')
    }
    if (bearer) {
      const token = given.get(bearer)
      if (!token || token.endsAt <= now()) return refused()
      const user = org.tenant === token.tenantId ? org.users.get(token.clientId) : undefined
      return user ? { ...user, scopes: null } : failed(401, `TF401444: Please sign-in at least once as ${token.clientId} in a web browser to enable access to the service.`, 'UnauthorizedRequestException')
    }
    const token = org.tokens.get(basicOf(header)?.token ?? '')
    if (!token || token.revoked || (token.expiresAt !== undefined && token.expiresAt <= now()) || !token.scopes.some((s) => wanted.test(s))) return refused()
    const user = org.users.get(token.person.toLowerCase())
    return user ? { ...user, scopes: token.scopes } : refused()
  }

  const roleIn = (user: Membership, project: Project): ProjectRole | null => (user.level === 'stakeholder' || user.level === 'none' ? null : (user.projects.get(project.id) ?? (project.visibility === 'public' ? 'reader' : null)))
  const may = (user: Membership, project: Project, repo: FakeAzureRepository, permission: GitPermission): boolean => {
    const role = repo.denyRead.has(user.identity) ? null : roleIn(user, project)
    if (permission === 'GenericRead' || role !== 'contributor') return permission === 'GenericRead' && role !== null
    return !(permission === 'PullRequestContribute' ? repo.denyPullRequests : repo.denyPush).has(user.identity)
  }

  function repositoryJson(org: Organisation, repo: Organisation['repositories'][number]) {
    const project = org.projects.find((p) => p.id === repo.projectId)!
    const at = `https://${DEVOPS_HOST}/${encodeURIComponent(org.name)}/${encodeURIComponent(project.name)}/_git/${encodeURIComponent(repo.name)}`
    return {
      id: repo.id,
      name: repo.name,
      url: `https://${DEVOPS_HOST}/${org.name}/${project.id}/_apis/git/repositories/${repo.id}`,
      project: { id: project.id, name: project.name, url: `https://${DEVOPS_HOST}/${org.name}/_apis/projects/${project.id}`, state: 'wellFormed', revision: 11, visibility: project.visibility, lastUpdateTime: '2026-11-02T09:15:00.000Z' },
      ...(repo.defaultBranch === null ? {} : { defaultBranch: `refs/heads/${repo.defaultBranch}` }),
      size: Object.keys(repo.branches).length * 1024,
      remoteUrl: at.replace('https://', `https://${encodeURIComponent(org.name)}@`),
      sshUrl: `git@ssh.dev.azure.com:v3/${org.name}/${encodeURIComponent(project.name)}/${encodeURIComponent(repo.name)}`,
      webUrl: at,
      isDisabled: repo.disabled,
      isInMaintenance: false,
    }
  }

  const sees = (user: Membership, org: Organisation, repo: Organisation['repositories'][number]) => !repo.denyRead.has(user.identity) && roleIn(user, org.projects.find((p) => p.id === repo.projectId)!) !== null
  const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

  function answer(request: SourceRequest, org: Organisation, user: Membership & { scopes: readonly string[] | null }, parts: string[]): SourceAnswer {
    const query = request.url.searchParams
    // `{project}/_apis/...` and `_apis/...` both exist; the project narrows
    const at = parts.indexOf('_apis')
    const project = at === 1 ? org.projects.find((p) => p.id === parts[0] || sameName(p.name, parts[0]!)) : undefined
    if (at === 1 && !project) return failed(404, `TF200016: The following project does not exist: ${parts[0]}. Verify that the name of the project is correct and that the project exists on the specified Azure DevOps Server.`, 'ProjectDoesNotExistWithNameException')
    const [area, resource, id, sub] = parts.slice(at + 1)
    if (at < 0 || at > 1) return { status: 404, headers: { 'content-type': 'text/html' }, body: '<html><body>The resource cannot be found.</body></html>' }
    if (area === 'connectionData' && !resource) return { status: 200, body: { authenticatedUser: { id: user.id, descriptor: `Microsoft.VisualStudio.Services.Claims.AadServicePrincipal;${org.tenant}\\${user.id}`, subjectDescriptor: `aadsp.${user.id}`, providerDisplayName: names.get(user.identity) ?? apps.get(user.identity)?.name ?? user.identity, isActive: true, properties: { Account: { $type: 'System.String', $value: user.identity } } }, authorizedUser: { id: user.id }, instanceId: guidOf(`instance:${org.name}`), deploymentId: guidOf('deployment'), deploymentType: 'hosted' } }
    if (area === 'projects') {
      const mine = org.projects.filter((p) => roleIn(user, p) !== null || user.projects.has(p.id)).map((p) => ({ id: p.id, name: p.name, url: `https://${DEVOPS_HOST}/${org.name}/_apis/projects/${p.id}`, state: 'wellFormed', revision: 11, visibility: p.visibility, lastUpdateTime: '2026-11-02T09:15:00.000Z' }))
      if (resource) {
        const found = mine.find((p) => p.id === resource.toLowerCase() || sameName(p.name, resource))
        return found ? { status: 200, body: found } : failed(404, `TF200016: The following project does not exist: ${resource}. Verify that the name of the project is correct and that the project exists on the specified Azure DevOps Server.`, 'ProjectDoesNotExistWithNameException')
      }
      const skip = countOf(query.get('$skip'), 0, 1_000_000, 0)
      return listOf(mine.slice(skip, skip + countOf(query.get('$top'), mine.length || 1, 1_000_000)))
    }
    if (area === 'wit' || area === 'hooks') {
      // a Stakeholder has work items also in a private project
      const may = (id: string) => (user.level === 'none' ? null : (user.projects.get(id) ?? (org.projects.find((p) => p.id === id)?.visibility === 'public' ? ('reader' as const) : null)))
      return org.boards.answer(request, { id: user.id, identity: user.identity, name: apps.get(user.identity)?.name ?? user.identity, scopes: user.scopes, may }, project, parts.slice(at + 1))
    }
    if (area === 'security' && resource === 'permissionevaluationbatch' && request.method === 'POST') {
      const body = JSON.parse(Buffer.from(request.body).toString()) as { evaluations: Array<{ securityNamespaceId: string; token: string; permissions: number }> }
      return {
        status: 200,
        body: {
          alwaysAllowAdministrators: false,
          evaluations: body.evaluations.map((e) => {
            const [, projectId, repositoryId] = e.token.split('/')
            const repo = org.repositories.find((r) => r.id === repositoryId && r.projectId === projectId)
            const where = org.projects.find((p) => p.id === projectId)
            const has = repo && where ? (Object.keys(BITS) as GitPermission[]).reduce((bits, permission) => bits | (may(user, where, repo, permission) ? BITS[permission] : 0), 0) : 0
            return { ...e, value: e.securityNamespaceId === GIT_NAMESPACE && (has & e.permissions) === e.permissions }
          }),
        },
      }
    }
    if (area === 'policy' && resource === 'evaluations' && project) {
      const [, projectId, number] = /^vstfs:\/\/\/CodeReview\/CodeReviewId\/([^/]+)\/(\d+)$/.exec(query.get('artifactId') ?? '') ?? []
      const repo = org.repositories.find((r) => r.projectId === projectId && r.context.pulls.some((p) => String(p.id) === number))
      const pr = repo?.context.pulls.find((p) => String(p.id) === number)
      return repo && pr && projectId === project.id ? policyEvaluations(repo.context, pr) : listOf([])
    }
    if (area === 'git' && resource === 'policy' && id === 'configurations' && project && request.method === 'GET') {
      const repo = org.repositories.find((r) => r.id === query.get('repositoryId') && r.projectId === project.id && sees(user, org, r))
      return repo ? policyConfigurations(repo.context, repo.id, query.get('refName') ?? '') : failed(404, 'TF401019: The Git repository does not exist.', 'GitRepositoryNotFoundException')
    }
    if (area === 'pipelines' && project && roleIn(user, project) !== null) {
      const found = newsIn(org, project, user, parts.slice(at + 1), query)
      return found ? listOf(found) : { status: 404, headers: { 'content-type': 'text/html' }, body: '<html><body>The resource cannot be found.</body></html>' }
    }
    if ((area === 'build' || area === 'test') && project) {
      if (roleIn(user, project) === null) return failed(404, `TF200016: The following project does not exist: ${project.name}. Verify that the name of the project is correct and that the project exists on the specified Azure DevOps Server.`, 'ProjectDoesNotExistWithNameException')
      if (org.noBuilds.has(user.identity)) return failed(403, `TF215106: Access denied. ${user.identity} needs View builds permissions for build pipeline checks in team project ${project.name} to perform the action.`, 'AccessDeniedException')
      const found = request.method === 'GET' ? newsIn(org, project, user, parts.slice(at + 1), query) : undefined
      return found?.length ? listOf(found.slice(0, countOf(query.get('$top'), 1000, 5000))) : org.builds.answer(request, project.id, parts.slice(at + 1))
    }
    if (area !== 'git' || resource !== 'repositories') return { status: 404, headers: { 'content-type': 'text/html' }, body: '<html><body>The resource cannot be found.</body></html>' }
    if (!id && request.method === 'POST') return makeRepository(org, user, JSON.parse(Buffer.from(request.body).toString()))
    const mine = org.repositories.filter((r) => (!project || r.projectId === project.id) && sees(user, org, r))
    if (!id) return listOf(mine.map((r) => repositoryJson(org, r)))
    const repo = mine.find((r) => r.id === id || (project !== undefined && sameName(r.name, id)))
    if (!repo) return failed(404, `TF401019: The Git repository with name or identifier ${id} does not exist or you do not have permissions for the operation you are attempting.`, 'GitRepositoryNotFoundException')
    if (!sub) return { status: 200, body: repositoryJson(org, repo) }
    if (repo.disabled) return failed(403, 'VS403403: The repository is disabled.', 'GitRepositoryDisabledException')
    if (sub === 'refs' && request.method === 'GET') {
      const filter = `refs/${query.get('filter') ?? ''}`
      const refJson = (name: string, objectId: string) => ({ name: `refs/${name}`, objectId, creator: { displayName: 'Olivia Owner', id: guidOf('olivia') }, url: `https://${DEVOPS_HOST}/${org.name}/_apis/git/repositories/${repo.id}/refs?filter=${encodeURIComponent(name)}` })
      // an annotated tag is an object of its own, whose commit is only told with `peelTags`
      const refs = [
        ...Object.entries(repo.branches).map(([name, sha]) => ({ ...refJson(`heads/${name}`, sha), ...(repo.locked.has(name) ? { isLocked: true, isLockedBy: { displayName: 'Olivia Owner' } } : {}) })),
        ...repo.tags.map((t) => ({ ...refJson(`tags/${t.name}`, t.object), ...(t.annotated && query.get('peelTags') === 'true' ? { peeledObjectId: t.commit } : {}) })),
      ]
        .filter((ref) => ref.name.startsWith(filter))
        .sort((a, b) => (a.name < b.name ? -1 : 1))
      const from = query.get('continuationToken')
      const start = from === null ? 0 : refs.findIndex((ref) => ref.name >= from)
      const size = countOf(query.get('$top'), 1000, 1000)
      const next = refs[start + size]
      return { ...listOf(start < 0 ? [] : refs.slice(start, start + size)), ...(next && start >= 0 ? { headers: { 'x-ms-continuationtoken': next.name } } : {}) }
    }
    const where = org.projects.find((p) => p.id === repo.projectId)!
    const who: GitCaller = { id: user.id, name: names.get(user.identity) ?? user.identity, ...(user.identity.includes('@') ? { email: user.identity } : {}), may: (permission) => may(user, where, repo, permission) }
    const answer = answerGit(repo.context, who, request, parts.slice(at + 4))
    if (sub === 'pushes' && answer.status === 201) begun(repo)
    return answer
  }

  /** The first branch of an empty repository becomes its default one. */
  /** AUT-3: builds since a time, and environments; undefined: another part answers. */
  const newsIn = (org: Organisation, project: Project, user: Membership, parts: string[], query: URLSearchParams) =>
    azureNewsAnswer(org.repositories.filter((r) => r.projectId === project.id && sees(user, org, r)), `https://${DEVOPS_HOST}/${org.name}/${project.id}`, parts, query)

  function begun(repo: FakeAzureRepository): void {
    const names = Object.keys(repo.branches)
    repo.defaultBranch ??= names.includes('main') ? 'main' : (names[0] ?? null)
  }

  function makeRepository(org: Organisation, user: Membership, wanted: { name: string; project?: { id: string } }): SourceAnswer {
    const project = org.projects.find((p) => p.id === wanted.project?.id && roleIn(user, p) !== null)
    if (!project) return failed(404, `TF200016: The following project does not exist: ${wanted.project?.id}. Verify that the name of the project is correct and that the project exists on the specified Azure DevOps Server.`, 'ProjectDoesNotExistWithNameException')
    if (!org.makers.has(user.identity)) return failed(403, `TF401027: You need the Git 'CreateRepository' permission to perform this action. Details: identity 'ServiceIdentity\\${user.identity}', scope 'repository'.`, 'GitNeedsPermissionException')
    if (org.repositories.some((r) => r.projectId === project.id && sameName(r.name, wanted.name))) return failed(409, `TF400948: A Git repository with the name ${wanted.name} already exists.`, 'GitRepositoryNameAlreadyExistsException')
    handleOf(org).repository(project.name, wanted.name, { defaultBranch: null })
    return { status: 201, body: repositoryJson(org, org.repositories.at(-1)!) }
  }

  /** Git's own requests; null when the path is none of them. */
  async function gitOver(request: SourceRequest, org: Organisation, parts: string[]): Promise<SourceAnswer | null> {
    const at = parts.findIndex((p) => p.toLowerCase() === '_git')
    if (at < 0 || at > 1) return null
    const name = parts[at + 1] ?? ''
    const rest = parts.slice(at + 2).join('/')
    if (!/^(?:info\/refs|git-upload-pack|git-receive-pack)$/.test(rest)) return null
    const challenge: SourceAnswer = { status: 401, headers: { 'www-authenticate': `Basic realm="https://${DEVOPS_HOST}/"`, 'content-type': 'text/plain' }, body: 'TF400813: Resource not available for anonymous access. Client authentication required.' }
    const password = basicOf(request.headers.authorization ?? null)?.token ?? /^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1]
    if (!password) return challenge
    const personal = people.grantOf(password)
    // the password is an access token of the sign-in, or a person's own token
    const entra = given.get(password)
    const user = userOf({ ...request, method: 'GET', headers: { authorization: entra || personal ? `Bearer ${password}` : request.headers.authorization! } }, org, [])
    if ('status' in user) return challenge
    const project = org.projects.find((p) => sameName(p.name, at === 0 ? name : parts[0]!))
    const repo = org.repositories.find((r) => r.projectId === project?.id && sameName(r.name, name))
    if (!project || !repo || !sees(user, org, repo)) return { status: 404, headers: { 'content-type': 'text/plain' }, body: `TF401019: The Git repository with name or identifier ${name} does not exist or you do not have permissions for the operation you are attempting.` }
    if (repo.disabled) return { status: 403, headers: { 'content-type': 'text/plain' }, body: 'VS403403: The repository is disabled.' }
    const push = isPushRequest(request.url.pathname, request.url.searchParams)
    if (push && (!may(user, project, repo, 'GenericContribute') || (!entra && !(personal ?? org.tokens.get(password))?.scopes.includes('vso.code_write')))) return { status: 403, headers: { 'content-type': 'text/plain' }, body: `TF401027: You need the Git 'GenericContribute' permission to perform this action. Details: identity '${user.identity}', scope 'repository'.` }
    if (repo.defaultBranch) repo.git.pointHeadAt(repo.defaultBranch)
    // Azure DevOps keeps the merge of an open pull request at `refs/pull/<id>/merge`, and nothing at its head
    for (const pr of repo.pullRequests) {
      const [ref, target, head] = [`refs/pull/${pr.id}/merge`, repo.git.head(pr.target), repo.git.head(pr.source)]
      const merge = pr.status === 'active' && target && head ? repo.git.merged(target, head, { message: `Merge pull request ${pr.id} from ${pr.source} into ${pr.target}` }) : null
      if (merge) repo.git.setRef(ref, merge, repo.git.commitOf(ref))
    }
    const { dir } = repo.git
    const answered = await gitHttpBackend(new Request(request.url.href, { method: request.method, headers: request.headers, ...(request.method === 'GET' ? {} : { body: request.body }) }), { gitRoot: dirname(dir), pathInfo: `/${basename(dir)}/${rest}`, remoteUser: user.identity })
    return { status: answered.status, headers: Object.fromEntries(answered.headers), body: new Uint8Array(await answered.arrayBuffer()) }
  }

  function level(org: Organisation, user: Membership, parts: string[]): SourceAnswer {
    const [, kind, id] = parts
    if (kind !== 'serviceprincipalentitlements' && kind !== 'userentitlements') return { status: 404, body: '' }
    if (!visible) return failed(403, 'VS403283: Access denied. You need the permission "View instance-level information".', 'AccessCheckException')
    const found = [...org.users.values()].find((u) => u.id === id)
    if (!found || (kind === 'serviceprincipalentitlements') === found.identity.includes('@')) return failed(404, `The entitlement ${id} was not found.`, 'MemberNotFoundException')
    return { status: 200, body: { id: found.id, accessLevel: { licensingSource: found.licensingSource, accountLicenseType: found.level, msdnLicenseType: 'none', licenseDisplayName: { express: 'Basic', stakeholder: 'Stakeholder', advanced: 'Basic + Test Plans', none: 'None' }[found.level], status: 'active', statusMessage: '', assignmentSource: 'unknown' }, lastAccessedDate: new Date(now()).toISOString(), projectEntitlements: [], extensions: [], groupAssignments: [] } }
  }

  // ── what a test makes ────────────────────────────────────────────────────

  function handleOf(org: Organisation): FakeAzureOrganisation {
    const projectOf = (name: string) => {
      const found = org.projects.find((p) => sameName(p.name, name))
      if (!found) throw new Error(`fake Azure DevOps: ${org.name} has no project ${name}`)
      return found
    }
    const handle: FakeAzureOrganisation = {
      name: org.name,
      project(name, o = {}) {
        let project = org.projects.find((p) => sameName(p.name, name))
        if (!project) org.projects.push((project = { id: guidOf(`project:${org.name}:${name}`), name, visibility: o.visibility ?? 'private' }))
        const made = project
        return {
          id: made.id,
          rename(to) {
            made.name = to
          },
          remove() {
            org.projects.splice(org.projects.indexOf(made), 1)
            org.repositories = org.repositories.filter((r) => r.projectId !== made.id)
          },
        }
      },
      repository(projectName, name, o = {}) {
        const project = projectOf(projectName)
        const known = org.repositories.find((r) => r.projectId === project.id && sameName(r.name, name))
        if (known) return known
        const defaultBranch = o.defaultBranch === undefined ? 'main' : o.defaultBranch
        const id = guidOf(`repository:${org.name}:${project.id}:${name}`)
        const madeUp = o.branches ?? (defaultBranch === null ? {} : { [defaultBranch]: shaOf(`${org.name}/${projectName}/${name}`) })
        let git: FakeGitRepository | null = null
        const context: GitContext = {
          get git() {
            return (git ??= new FakeGitRepository(folder()))
          },
          pulls: [], guarded: new Set<string>(), policies: [], url: `https://${DEVOPS_HOST}/${org.name}/${project.id}/_apis/git/repositories/${id}`, nextId: () => ++ids, now,
        }
        const pullOf = (number: number) => {
          const found = context.pulls.find((p) => p.id === number)
          if (!found) throw new Error(`fake Azure DevOps: no pull request ${number}`)
          return found
        }
        const repo: Organisation['repositories'][number] = {
          id, name, projectId: project.id, defaultBranch, disabled: o.disabled ?? false, context,
          get project() {
            return org.projects.find((p) => p.id === project.id)?.name ?? ''
          },
          get branches() {
            return git?.branches() ?? madeUp
          },
          get tags() {
            return git?.tags() ?? []
          },
          locked: new Set<string>(), denyRead: new Set<string>(), denyPush: new Set<string>(), denyPullRequests: new Set<string>(), guarded: context.guarded as Set<string>, policies: context.policies,
          get git() {
            return context.git
          },
          write(branch, files, w = {}) {
            const from = context.git.head(branch) ?? context.git.head(w.from ?? repo.defaultBranch ?? 'main')
            const sha = context.git.write(branch, files, { message: w.message, at: w.at ?? new Date(now()), parent: from })
            if (!sha) throw new Error(`fake Azure DevOps: ${branch} moved`)
            for (const pr of context.pulls) look(context, pr)
            return sha
          },
          pullRequests: context.pulls,
          news: new RepositoryNews(now, 40_000 + 1_000 * org.repositories.length),
          pullRequest: (seed) => makePullRequest(context, seed),
          build(branch, jobs, b = {}) {
            for (const pr of context.pulls) look(context, pr)
            const id = org.builds.run({ at: now(), projectId: project.id, repositoryId: repo.id, branch, commit: context.git.head(branch) ?? repo.branches[branch] ?? '', jobs, pipeline: b.pipeline })
            repo.news.run({ id, branch, sha: context.git.head(branch) ?? repo.branches[branch] ?? '', by: { id: guidOf('olivia'), login: 'olivia@example.test', name: 'Olivia Owner' }, result: endOfRun(jobs), ...(b.pipeline ? { name: b.pipeline } : {}) })
            if (b.policy !== undefined) {
              const name = b.pipeline ?? 'checks'
              const status = BUILD_POLICY_STATUS[org.builds.stateOf(id)]
              const known = context.policies.find((p) => p.type === BUILD_POLICY && p.branch === b.policy && p.settings?.displayName === name)
              if (known) Object.assign(known, { status, buildId: id })
              else context.policies.push({ branch: b.policy, type: BUILD_POLICY, status, buildId: id, settings: { displayName: name, buildDefinitionId: 7 } })
            }
            return id
          },
          complete: (number, c) => completePullRequest(context, pullOf(number), c),
          abandon(number) {
            Object.assign(pullOf(number), { status: 'abandoned', closedAt: now() })
          },
        }
        org.repositories.push(repo)
        return repo
      },
      names: (projectName) => org.repositories.filter((r) => r.projectId === projectOf(projectName).id).map(({ name }) => name),
      removeRepository(projectName, name) {
        const project = projectOf(projectName)
        org.repositories = org.repositories.filter((r) => !(r.projectId === project.id && sameName(r.name, name)))
      },
      fill(projectName, count) {
        for (let n = 1; n <= count; n++) handle.repository(projectName, `r-${String(n).padStart(4, '0')}`)
      },
      user(identity, o = {}) {
        const key = identity.toLowerCase()
        const user = org.users.get(key) ?? { identity: key, id: guidOf(`identity:${org.name}:${key}`), level: 'express' as AccessLevel, licensingSource: 'account', projects: new Map<string, ProjectRole>() }
        if (o.level) user.level = o.level
        if (o.licensingSource) user.licensingSource = o.licensingSource
        if (o.projects) user.projects = new Map(Object.entries(o.projects).map(([name, role]) => [handle.project(name).id, role]))
        org.users.set(key, user)
        return user.id
      },
      removeUser(identity) {
        org.users.delete(identity.toLowerCase())
      },
      token(value, o) {
        org.tokens.set(value, { person: o.person, scopes: o.scopes ?? ['vso.code_write'], revoked: false, ...(o.expiresAt === undefined ? {} : { expiresAt: o.expiresAt }) })
      },
      revoke(value) {
        const token = org.tokens.get(value)
        if (token) token.revoked = true
      },
      repositoryMakers: org.makers,
      noBuilds: org.noBuilds,
      boards: org.boards.boards,
    }
    return handle
  }

  const fake: FakeAzureDevOps = {
    tenantId,
    tenantName,
    tenant: makeTenant,
    app(app) {
      apps.set(app.clientId.toLowerCase(), { ...app, tenantId: tenants.get((app.tenant ?? tenantName).toLowerCase()) ?? makeTenant(app.tenant!) })
    },
    removeApp(clientId) {
      apps.delete(clientId.toLowerCase())
    },
    certificateApp(clientId, { certificate }) {
      fake.app({ clientId, certificate })
    },
    organisation(name, o = {}) {
      let org = organisations.get(name.toLowerCase())
      if (!org) {
        const projects: Project[] = []
        organisations.set(name.toLowerCase(), (org = { name, tenant: o.tenant ? (tenants.get(o.tenant.toLowerCase()) ?? makeTenant(o.tenant)) : tenantId, projects, repositories: [], users: new Map(), tokens: new Map(), makers: new Set(), noBuilds: new Set(), builds: createFakeAzureBuilds(failed), boards: createFakeAzureBoards({ organisation: name, projects: () => projects, now }) }))
      }
      return handleOf(org)
    },
    people,
    person: (email, name) => void names.set(email, name),
    refuseRenewals(number) {
      noRenewal = number
    },
    messages: () => [...organisations.values()].flatMap((org) => org.boards.boards.messages()),
    endTokens() {
      given.clear()
    },
    get tokensGiven() {
      return tokensGiven
    },
    throttle(headers, times = 1) {
      const entries = { 'retry-after': headers.retryAfter, 'x-ratelimit-remaining': headers.remaining, 'x-ratelimit-limit': headers.limit, 'x-ratelimit-reset': headers.reset }
      hold = { headers: Object.fromEntries(Object.entries(entries).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]))), left: times }
    },
    signInPage(status) {
      page = status
    },
    levelsVisible(is) {
      visible = is
    },
    answersFor: (host) => host === DEVOPS_HOST || host === ENTITLEMENTS_HOST || host === LOGIN_HOST,
    failure(status, request) {
      if (request.host === LOGIN_HOST) return tokenError(status, 'temporarily_unavailable', 90033, 'A transient error has occurred. Please try again.')
      if (status === 429) return failed(429, 'TF400733: The request has been canceled: Request was blocked due to exceeding usage of resource <Concurrency> in namespace <User>.', 'RequestBlockedException')
      return failed(status, `The request failed with ${status}.`, 'VssServiceException')
    },
    async handle(request) {
      if (request.host === LOGIN_HOST) return signIn(request)
      const parts = request.url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      const org = organisations.get((parts.shift() ?? '').toLowerCase())
      if (!org) return { status: 404, headers: { 'content-type': 'text/html' }, body: '<html><body>The resource cannot be found.</body></html>' }
      const git = request.host === ENTITLEMENTS_HOST ? null : await gitOver(request, org, parts)
      if (git) return git
      const user = userOf(request, org, parts)
      if ('status' in user) return user
      const result = request.host === ENTITLEMENTS_HOST ? level(org, user, parts) : answer(request, org, user, parts)
      if (result.status !== 200 || !hold || hold.left <= 0) return result
      hold.left--
      return { ...result, headers: { ...result.headers, ...hold.headers } }
    },
  }
  return writtenInPlace('azure-devops', fake)
}
