/**
 * GitLab and generic connections (PLT-06 steps 1, 3 to 7), Azure DevOps organisations (RPO-3.1) and workspaces, projects
 * and repositories of Bitbucket (RPO-4): create, rotate, add and remove repositories, sync, branches.
 *
 * Everything that calls the host happens before the transaction that stores the result, so a refused token, a missing
 * scope or a host that may not be called stores nothing (400 `validation_failed` naming `baseUrl`, `token`,
 * `username` or `cloneUrls`, and a `git.connection.validation_failed` audit row with the reason code).
 *
 * A connection is a `git_installations` row (`external_id` = its own id, `account_login` the GitLab namespace or the
 * host, `account_type` `project`, `group` or `server`; Bitbucket's are in `bitbucket/place.ts`) with its
 * `git_token_credentials` row. Repositories:
 * - GitLab: the project of a project token, or the projects of a group token's group and subgroups (at most 2000,
 *   newest activity first; more answers the warning `project_limit_reached`), `external_id` `<project id>@<installation>`;
 * - generic: the clone URLs given, each proven readable with Git smart HTTP, `external_id` the SHA-256 of
 *   `<installation>\n<clone url>`, push per repository (`repositories.can_push`);
 * - Azure DevOps: every repository of the organisation that the service principal can read (at most 2000, by project and
 *   name), push per repository (`azure-devops/`);
 * - Bitbucket: the repositories of the workspace or the project, or the one repository (at most 2000, the last changed
 *   first; `bitbucket/`);
 * - a GitLab, a Bitbucket or a Git server behind a relay (RPO-9): what the relay's file lists, push per repository (`relay-connection.ts`).
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import type { AzureDevOpsSignIn, GitHostProblem, RelayGitHost } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import { SafeFetchError } from '../../http/safe-fetch.ts'
import { developmentRules, FAKE_SCANNER_HOSTS } from '../../knowledge/connections/development.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { AzureBusyError, PATIENCE_JOB_MS, type AzureShared } from './azure-devops/api.ts'
import { AZURE_HOSTS, azureApi, azureProblem, azureRepo, createAzureShared, requireAzure } from './azure-devops/connection.ts'
import { checkCredential, credentialOfInput, credentialOfStored, type AzureCredential, type StoredSignIn } from './azure-devops/entra.ts'
import { organisationOf } from './azure-devops/names.ts'
import { inspectOrganisation, listAzureBranches, readRepositories, type AzureOrganisationInfo } from './azure-devops/organisation.ts'
import { BitbucketBusyError, createBitbucketShared, gitUsernameOf, type BitbucketShared } from './bitbucket/api.ts'
import { BITBUCKET_REPOSITORIES_MAX, type BitbucketPlaceInfo } from './bitbucket/cloud.ts'
import { BITBUCKET_CLOUD_HOSTS, BITBUCKET_DEVELOPMENT_SERVER, bitbucketApi, bitbucketProblem, bitbucketRepo, inspectPlace, NOTHING_KNOWN, requireBitbucket, type BitbucketKnown } from './bitbucket/connection.ts'
import { bitbucketPlaceOf, placeOfConnection, storedPlace, type BitbucketPlace } from './bitbucket/place.ts'
import type { GitHubRepoInput, InstallationRow } from './github/store.ts'
import { getInstallation, removeMissingRepositories, removeRepositories, repositoriesByIds, upsertRepositories } from './github/store.ts'
import {
  ConnectionInputError,
  GITLAB_GIT_USERNAME,
  HostUnavailableError,
  hostProblem,
  listGitLabBranches,
  listGitLabProjects,
  validateGitLabToken,
  type FetchRules,
  type GitLabProject,
} from './gitlab.ts'
import type { GitRelayPort } from '../../relay/git.ts'
import { relayOfConnection } from '../../relay/store.ts'
import { readRelayedServer, relayedRepo, relayedToken, requireGitRelay, viaRelay, type RelayedServer } from './relay-connection.ts'
import { fetchAdvertisement, probeRepository, SmartHttpError, type RepositoryProbe } from './smart-http.ts'
import { credentialOf, encryptToken, insertCredential, replaceToken, setRelay, storePushRight, tokenOf, type CredentialRow } from './token-store.ts'
import { CLONE_URLS_MAX, normaliseBaseUrl, normaliseCloneUrl, repositoryNameOf, type NormalisedBase } from './url-normalise.ts'

export const TOKEN_PROVIDERS = ['gitlab', 'generic', 'azure_devops', 'bitbucket'] as const
export type TokenProvider = (typeof TOKEN_PROVIDERS)[number]
export const isTokenProvider = (provider: string): provider is TokenProvider => (TOKEN_PROVIDERS as readonly string[]).includes(provider)
/** The hosts that list a connection's repositories themselves; a generic server cannot. */
const listsItself = (provider: TokenProvider) => provider !== 'generic'
const HOST_LABELS: Readonly<Record<TokenProvider, string>> = { gitlab: 'GitLab', generic: 'Generic', azure_devops: 'Azure DevOps', bitbucket: 'Bitbucket' }
export type ConnectionWarning = 'project_limit_reached' | 'cannot_push' | 'clone_url_skipped'

export interface GitTokenDeps {
  db: Db
  config: PlatformConfig
  auditSink: AuditSink
  logger: Logger
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  now(): number
  /** RPO-3.1: the access tokens and the waits of Azure DevOps connections, shared by this process. */
  azure: AzureShared
  /** The kill switch `cloud.azure_devops`; on when left out. */
  azureEnabled?(orgId: string): boolean
  /** RPO-4: the waits that Bitbucket asked for, shared by this process. */
  bitbucket: BitbucketShared
  /** The kill switch `cloud.bitbucket`; on when left out. */
  bitbucketEnabled?(orgId: string): boolean
  /** RPO-9: the way to the Git servers inside customers' networks; none when left out. */
  relay?: GitRelayPort
  /** Tests: the resolver and fetch of the fake hosts (`PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` still applies). */
  fetchRules?: Pick<FetchRules, 'resolve' | 'fetch' | 'timeoutMs'>
  /** Each validation (`git_token_validations_total{provider,result}`). */
  onValidation?(provider: TokenProvider, result: 'valid' | 'invalid' | 'unreachable'): void
  /** PLT-12's notifier, for `git.token_expiring` and `git.token_invalid` (the daily validation). */
  notifier?: Notifier
  /** Each token handed to a runner (`git_credentials_issued_total{provider}`). */
  onIssued?(provider: TokenProvider): void
  /** Each GitLab webhook received or processed (`git_webhooks_total{provider,result}`). */
  onWebhook?(result: string, provider?: 'gitlab' | 'azure_devops' | 'bitbucket'): void
}

const validationCounters = new WeakMap<MetricsRegistry, { validations: Counter; issued: Counter; webhooks: Counter }>()

/** The connections' dependencies over the app's: the organisation data keys and `git_token_validations_total`. */
export function createGitTokenDeps(base: {
  db: Db
  config: PlatformConfig
  auditSink: AuditSink
  logger: Logger
  keys: { encryptForOrg: EncryptForOrg; decryptForOrg: DecryptForOrg }
  registry: MetricsRegistry
  notifier?: Notifier
  now(): number
  azureEnabled?(orgId: string): boolean
  bitbucketEnabled?(orgId: string): boolean
  relay?: GitRelayPort
}): GitTokenDeps {
  let counters = validationCounters.get(base.registry)
  if (!counters) {
    counters = {
      validations: base.registry.counter('git_token_validations_total', 'Validations of GitLab, generic, Azure DevOps and Bitbucket credentials, by provider and result (valid, invalid, unreachable).', ['provider', 'result']),
      issued: base.registry.counter('git_credentials_issued_total', 'Tokens of GitLab, generic, Azure DevOps and Bitbucket connections handed to runners (git-credentials), by provider.', ['provider']),
      webhooks: base.registry.counter(
        'git_webhooks_total',
        'Webhooks of GitLab, Azure DevOps and Bitbucket, by provider and result (accepted, duplicate, requeued, rejected, bad_request, dropped when received; done, ignored, failed, dead when processed).',
        ['provider', 'result'],
      ),
    }
    validationCounters.set(base.registry, counters)
  }
  const { validations, issued, webhooks } = counters
  const { azureDevOpsFakeUrl, bitbucketFakeUrl } = base.config.gitHosts
  const { connectionsFakeUrl } = base.config.knowledge
  // a developer's machine: Microsoft's and Atlassian's hosts answer from the made-up ones
  const fakes = [...(azureDevOpsFakeUrl ? [{ url: azureDevOpsFakeUrl, hosts: AZURE_HOSTS }] : []), ...(bitbucketFakeUrl ? [{ url: bitbucketFakeUrl, hosts: [...BITBUCKET_CLOUD_HOSTS, BITBUCKET_DEVELOPMENT_SERVER] }] : []),
    // SCN-3: the scanners
    ...(connectionsFakeUrl ? [{ url: connectionsFakeUrl, hosts: FAKE_SCANNER_HOSTS }] : [])]
  return {
    db: base.db,
    config: base.config,
    auditSink: base.auditSink,
    logger: base.logger,
    encryptForOrg: (tx, c, p) => base.keys.encryptForOrg(tx, c, p),
    decryptForOrg: (tx, c, v) => base.keys.decryptForOrg(tx, c, v),
    now: base.now,
    azure: createAzureShared(base.now),
    ...(fakes.length > 0 ? { fetchRules: developmentRules(fakes) } : {}),
    ...(base.azureEnabled ? { azureEnabled: base.azureEnabled } : {}),
    bitbucket: createBitbucketShared(),
    ...(base.bitbucketEnabled ? { bitbucketEnabled: base.bitbucketEnabled } : {}),
    onValidation: (provider, result) => validations.inc({ provider, result }),
    onIssued: (provider) => issued.inc({ provider }),
    onWebhook: (result, provider = 'gitlab') => webhooks.inc({ provider, result }),
    ...(base.notifier ? { notifier: base.notifier } : {}),
    ...(base.relay ? { relay: base.relay } : {}),
  }
}

/** Whether the kill switch of the connection's host is off: nothing is asked of it then. */
export const isTurnedOff = (deps: GitTokenDeps, orgId: string, provider: string): boolean =>
  (provider === 'azure_devops' && deps.azureEnabled?.(orgId) === false) || (provider === 'bitbucket' && deps.bitbucketEnabled?.(orgId) === false)

export interface Caller {
  orgId: string
  userId: string
  ip: string | null
  requestId: string
}

export interface ConnectionResult {
  installationId: string
  repositoryIds: string[]
  warnings: ConnectionWarning[]
  /** A new token: how many repositories of the old one it cannot read, which left the list. */
  repositoriesRemoved?: number
  /** The host has more to say about these repositories than a request waits for: its sync goes on with it. */
  unfinished?: boolean
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex')

/** How the server of a connection is called: from here, or through the relay in its network (RPO-9). Without `at`: a new one, from here. */
export function rulesOf(deps: GitTokenDeps, at?: { orgId: string; credential: Pick<CredentialRow, 'baseUrl' | 'relay'> }): FetchRules {
  const relay = at?.credential.relay
  if (at && relay) return { ...(deps.fetchRules?.timeoutMs ? { timeoutMs: deps.fetchRules.timeoutMs } : {}), via: viaRelay(deps.relay, at.orgId, { baseUrl: at.credential.baseUrl, relay }) }
  return { ...deps.fetchRules, allowAddresses: deps.config.gitHosts.allowPrivateAddresses }
}

/** The word of `GIT_HOST_PROBLEMS` for why a GitLab or another Git server was refused; the log and the audit row have the finer one. */
const HOST_PROBLEMS: Readonly<Record<string, GitHostProblem>> = {
  base_url_invalid: 'address_invalid',
  address_blocked: 'address_blocked',
  dns_failed: 'address_unknown',
  redirect: 'redirect',
  not_gitlab: 'not_gitlab',
  token_refused: 'token_refused',
  token_inactive: 'token_refused',
  missing_scope: 'scope_missing',
  personal_token: 'personal_token',
  no_project: 'no_project',
  other_target: 'other_target',
  already_connected: 'already_connected',
  no_username: 'username_missing',
  clone_url_invalid: 'repository_invalid',
  clone_url_not_found: 'repository_unknown',
  not_smart_http: 'not_git',
  timeout: 'unreachable',
  network: 'unreachable',
  too_large: 'unreachable',
  http_429: 'too_many_requests',
}
const hostProblemOf = (reason: string): GitHostProblem | undefined => HOST_PROBLEMS[reason] ?? (reason.startsWith('http_') ? 'unreachable' : undefined)

/** 400 `validation_failed` with the input's path and message, and the problem as a word (`AZURE_DEVOPS_PROBLEMS`, `BITBUCKET_PROBLEMS`, `GIT_HOST_PROBLEMS`); of several repositories also the `url` of the refused one. */
export function inputRefused(err: ConnectionInputError, provider?: TokenProvider): ApiError {
  const reason = provider === 'azure_devops' || provider === 'bitbucket' ? err.reason : hostProblemOf(err.reason)
  return new ApiError('validation_failed', 'The connection could not be validated.', { details: [{ path: err.path, message: err.message, ...(reason ? { reason } : {}), ...(err.path === 'cloneUrls' && err.detail ? { url: err.detail } : {}) }] })
}

export function gitlabRepo(p: GitLabProject, installationId: string, base: NormalisedBase): GitHubRepoInput | null {
  // the clone and web URLs must be https on the connection's host (a misconfigured server is skipped, not trusted)
  const clone = normaliseCloneUrl(p.httpUrlToRepo, base)
  const web = normaliseCloneUrl(p.webUrl, base)
  if ('problem' in clone || 'problem' in web) return null
  return {
    externalId: `${p.id}@${installationId}`,
    fullName: p.pathWithNamespace.slice(0, 512),
    defaultBranch: p.defaultBranch,
    private: p.visibility !== 'public',
    archived: p.archived,
    htmlUrl: web.cloneUrl,
    cloneUrl: clone.cloneUrl,
    pushedAt: p.lastActivityAt,
  }
}

function genericRepo(cloneUrl: string, path: string, probe: RepositoryProbe, installationId: string, base: NormalisedBase): GitHubRepoInput & { canPush: boolean } {
  const name = repositoryNameOf(path)
  return {
    externalId: hash(`${installationId}\n${cloneUrl}`),
    fullName: name.slice(0, 512),
    defaultBranch: probe.defaultBranch,
    private: true,
    archived: false,
    htmlUrl: `https://${base.host}/${name}`,
    cloneUrl,
    pushedAt: null,
    canPush: probe.canPush,
  }
}

/** Probes each clone URL (in turn: one server, no fan-out); the first refusal names its URL. */
/** A wrong password is not tried at each of 50 repositories: a server may lock the account. */
const REFUSALS_MAX = 3

export async function probeAll(urls: readonly string[], base: NormalisedBase, credentials: { username: string; token: string }, rules: FetchRules, opts: { thoseThatAnswer?: boolean; signInWorks?: boolean } = {}): Promise<Array<{ cloneUrl: string; path: string; probe: RepositoryProbe }>> {
  if (urls.length === 0) throw new ConnectionInputError('cloneUrls', 'give at least one clone URL', 'no_clone_urls')
  if (urls.length > CLONE_URLS_MAX) throw new ConnectionInputError('cloneUrls', `at most ${CLONE_URLS_MAX} clone URLs at once`, 'too_many_clone_urls')
  const out: Array<{ cloneUrl: string; path: string; probe: RepositoryProbe }> = []
  const seen = new Set<string>()
  const refused: string[] = []
  for (const raw of urls) {
    if (out.length === 0 && refused.length >= REFUSALS_MAX) break
    const n = normaliseCloneUrl(raw, base)
    if ('problem' in n) throw new ConnectionInputError('cloneUrls', `${raw.slice(0, 200)} ${n.problem}`, 'clone_url_invalid', raw.slice(0, 200))
    if (seen.has(n.cloneUrl)) continue
    seen.add(n.cloneUrl)
    try {
      out.push({ ...n, probe: await probeRepository(n.cloneUrl, credentials, rules) })
    } catch (err) {
      if (err instanceof SmartHttpError) {
        // many servers answer so for a repository that this user may not see: the others say whether the sign-in is right
        if (err.reason === 'unauthorized') {
          refused.push(n.cloneUrl)
          continue
        }
        if (opts.thoseThatAnswer && err.reason === 'not_found') continue
        if (err.reason === 'not_found') throw new ConnectionInputError('cloneUrls', `no repository at ${n.cloneUrl}`, 'clone_url_not_found', n.cloneUrl)
        if (err.status !== undefined && (err.status >= 500 || err.status === 429)) throw new HostUnavailableError(`the server answered ${err.status}`, `http_${err.status}`)
        throw new ConnectionInputError('cloneUrls', `${n.cloneUrl} does not answer Git smart HTTP`, 'not_smart_http', n.cloneUrl)
      }
      return hostProblem(err)
    }
  }
  if (refused.length > 0 && out.length === 0 && !opts.signInWorks) throw new ConnectionInputError('token', `the server refused the credentials for ${refused[0]}`, 'token_refused')
  if (refused.length > 0 && !opts.thoseThatAnswer) throw new ConnectionInputError('cloneUrls', `no repository at ${refused[0]} for this user`, 'clone_url_not_found', refused[0])
  return out
}

const unavailable = (err: HostUnavailableError): string => (err.reason === 'http_429' ? 'host asks to slow down' : 'host answered with a server error')

/** What a validation of a connection's token found, without storing anything. */
interface Checked {
  base: NormalisedBase
  username: string
  scopes: string[]
  canPush: boolean
  tokenExpiresAt: Date | null
  kind: 'project' | 'group' | 'server' | 'organization' | BitbucketPlace['kind']
  namespace: string
  targetId: number | null
  validationPath: 'self' | 'fallback' | 'smart_http' | 'organization' | 'place' | 'relay'
  gitlabProjects?: { projects: GitLabProject[]; limitReached: boolean }
  generic?: Array<{ cloneUrl: string; path: string; probe: RepositoryProbe }>
  azure?: AzureOrganisationInfo
  bitbucket?: BitbucketPlaceInfo
  relayed?: RelayedServer
  /** What is stored of it: the text to encrypt, and how it signs in when that is not a token. */
  secretText: string
  signIn?: StoredSignIn
}

/** The ids that the connection's repositories have at their host. */
async function knownIds(tx: OrgTx, installationId: string): Promise<Set<string>> {
  const rows = await tx.named('git_tokens.known_ids')<{ external_id: string }>`select external_id from repositories where installation_id = ${installationId} and removed_at is null`
  return new Set(rows.map((r) => r.external_id.split('@')[0]!))
}

/** Those of a connection's repositories that a Specs project, a workspace or an environment has. */
async function idsInUse(tx: OrgTx, installationId: string): Promise<string[]> {
  const rows = await tx.named('git_tokens.ids_in_use')<{ external_id: string }>`
    select r.external_id from repositories r
    where r.org_id = ${tx.orgId} and r.installation_id = ${installationId} and r.removed_at is null
      and (
        exists (select 1 from spec_project_repositories c where c.org_id = r.org_id and c.git_repository_id = r.id)
        or exists (
          select 1 from workspace_repositories wr join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
          where wr.org_id = r.org_id and wr.repository_id = r.id and w.deleted_at is null
        )
        or exists (select 1 from environment_repositories er where er.org_id = r.org_id and er.repository_id = r.id)
      )`
  return rows.map((r) => r.external_id)
}

/** RPO-4: what is kept of a Bitbucket connection's repositories, for its next check. */
export async function knownAtBitbucket(tx: OrgTx, i: Pick<InstallationRow, 'id' | 'provider' | 'accountType'>): Promise<BitbucketKnown> {
  if (i.provider !== 'bitbucket') return NOTHING_KNOWN
  const rows = await tx.named('git_tokens.known_branches')<{ external_id: string; default_branch: string | null }>`
    select external_id, default_branch from repositories where installation_id = ${i.id} and removed_at is null`
  const known = rows.map((r) => ({ id: r.external_id.split('@')[0]!, branch: r.default_branch }))
  return { repositoryId: i.accountType === 'repository' ? (known[0]?.id ?? null) : null, branches: new Map(known.flatMap((r) => (r.branch === null ? [] : [[r.id, r.branch] as const]))) }
}

/** RPO-3.1: an Azure DevOps organisation with what signs in to it; the errors name what is missing. */
async function checkAzure(deps: GitTokenDeps, base: NormalisedBase, input: AzureDevOpsSignIn, keep?: ReadonlySet<string>): Promise<Checked> {
  const { credential, stored, secretText, expiresAt } = credentialOfInput(input)
  try {
    if (expiresAt && expiresAt.getTime() <= deps.now()) throw new ConnectionInputError('signIn.expiresAt', 'this day has passed', 'credential_expired')
    const ends = checkCredential(credential, deps.now()).expiresAt ?? expiresAt
    const api = azureApi(deps, rulesOf(deps), base.baseUrl, credential)
    const azure = await inspectOrganisation(api, credential, keep)
    deps.onValidation?.('azure_devops', 'valid')
    return { base, username: GITLAB_GIT_USERNAME, scopes: azure.scopes, canPush: azure.canPush, tokenExpiresAt: ends, kind: 'organization', namespace: api.organisation, targetId: null, validationPath: 'organization', azure, secretText, signIn: stored }
  } catch (err) {
    const problem = err instanceof ConnectionInputError ? { refused: true, error: err } : azureProblem(err)
    deps.onValidation?.('azure_devops', problem?.refused === false ? 'unreachable' : 'invalid')
    throw problem?.error ?? err
  }
}

/** RPO-4: a place of Bitbucket with a token for it, which ends on the day a person gave: Bitbucket tells no end. */
async function checkBitbucket(deps: GitTokenDeps, place: BitbucketPlace, token: string, ends: string | null | undefined, known: BitbucketKnown = NOTHING_KNOWN): Promise<Checked> {
  try {
    const expiresAt = ends ? new Date(ends) : null
    if (expiresAt && expiresAt.getTime() <= deps.now()) throw new ConnectionInputError('expiresAt', 'this day has passed', 'credential_expired')
    const bitbucket = await inspectPlace(bitbucketApi(deps, rulesOf(deps), place, token), place, known, deps.now(), 'request')
    deps.onValidation?.('bitbucket', 'valid')
    const { accountLogin, accountType } = storedPlace(place)
    return { base: place, username: gitUsernameOf(bitbucket.account), scopes: bitbucket.scopes, canPush: bitbucket.canPush, tokenExpiresAt: expiresAt, kind: accountType, namespace: accountLogin, targetId: null, validationPath: 'place', bitbucket, secretText: token }
  } catch (err) {
    const problem = err instanceof ConnectionInputError ? { refused: true, error: err } : bitbucketProblem(err)
    deps.onValidation?.('bitbucket', problem?.refused === false ? 'unreachable' : 'invalid')
    throw problem?.error ?? err
  }
}

async function check(deps: GitTokenDeps, provider: Exclude<TokenProvider, 'azure_devops' | 'bitbucket'>, base: NormalisedBase, token: string, username: string | undefined, cloneUrls: readonly string[] | undefined): Promise<Checked> {
  const rules = rulesOf(deps)
  try {
    if (provider === 'gitlab') {
      const info = await validateGitLabToken(base.baseUrl, token, rules)
      const list = await listGitLabProjects(base.baseUrl, token, { kind: info.kind, targetId: info.targetId }, rules)
      deps.onValidation?.(provider, 'valid')
      return { base, username: GITLAB_GIT_USERNAME, scopes: info.scopes, canPush: info.canPush, tokenExpiresAt: info.expiresAt, kind: info.kind, namespace: info.namespace, targetId: info.targetId, validationPath: info.path, gitlabProjects: list, secretText: token }
    }
    if (!username) throw new ConnectionInputError('username', 'a generic connection needs the user name of its token', 'no_username')
    const probes = await probeAll(cloneUrls ?? [], base, { username, token }, rules)
    deps.onValidation?.(provider, 'valid')
    const canPush = probes.every((p) => p.probe.canPush)
    return { base, username, scopes: canPush ? ['read_repository', 'write_repository'] : ['read_repository'], canPush, tokenExpiresAt: null, kind: 'server', namespace: base.host, targetId: null, validationPath: 'smart_http', generic: probes, secretText: token }
  } catch (err) {
    deps.onValidation?.(provider, err instanceof HostUnavailableError ? 'unreachable' : 'invalid')
    if (err instanceof HostUnavailableError) throw new ConnectionInputError('baseUrl', unavailable(err), err.reason)
    if (err instanceof SafeFetchError) return hostProblem(err)
    throw err
  }
}

async function auditRefusal(
  deps: GitTokenDeps,
  caller: Caller,
  provider: TokenProvider,
  host: string | null,
  reason: string,
  operation: 'create' | 'rotate' | 'add_repositories',
  installationId: string | null,
  range?: string,
): Promise<void> {
  deps.logger.info('Git connection not validated', { event: 'git_connection_validated', result: 'invalid', provider, host, reason, operation, ...(installationId ? { installation_id: installationId } : {}) })
  if (reason === 'address_blocked') deps.logger.warn('Git host refused by the address rules', { event: 'git_ssrf_refused', provider, host, range: range ?? 'unknown', org_id: caller.orgId })
  await deps.auditSink.record({
    action: 'git.connection.validation_failed',
    orgId: caller.orgId,
    actor: { type: 'user', id: caller.userId },
    ...(installationId ? { target: { type: 'git_installation', id: installationId } } : {}),
    outcome: 'failure',
    details: { provider, host: host ?? 'unknown', reason: reason.slice(0, 40), operation },
    ip: caller.ip,
    requestId: caller.requestId,
  })
}

export async function createConnection(
  deps: GitTokenDeps,
  caller: Caller,
  body: { baseUrl: string; label: string } & ({ provider: 'gitlab' | 'generic'; token: string; username?: string; cloneUrls?: readonly string[] } | { provider: 'azure_devops'; signIn: AzureDevOpsSignIn } | { provider: 'bitbucket'; token: string; expiresAt?: string | null | undefined }),
): Promise<ConnectionResult> {
  if (body.provider === 'azure_devops') requireAzure(deps, caller.orgId)
  if (body.provider === 'bitbucket') requireBitbucket(deps, caller.orgId)
  const named = body.provider === 'azure_devops' ? organisationOf(body.baseUrl) : null
  const place = body.provider === 'bitbucket' ? bitbucketPlaceOf(body.baseUrl) : null
  const base = place ?? (named === null ? normaliseBaseUrl(body.baseUrl) : 'problem' in named ? named : normaliseBaseUrl(named.baseUrl))
  if ('problem' in base) {
    const reason = place ? 'address_invalid' : named === null ? 'base_url_invalid' : 'organisation_invalid'
    await auditRefusal(deps, caller, body.provider, null, reason, 'create', null)
    throw inputRefused(new ConnectionInputError('baseUrl', `baseUrl ${base.problem}`, reason), body.provider)
  }
  const label = body.label.trim()
  if (!label) throw inputRefused(new ConnectionInputError('label', 'label must not be blank', 'label_blank'))
  if (body.provider === 'gitlab' && body.username !== undefined) throw inputRefused(new ConnectionInputError('username', 'GitLab connections take no user name', 'username_not_allowed'))
  let checked: Checked
  try {
    checked =
      body.provider === 'azure_devops' ? await checkAzure(deps, base, body.signIn)
      : body.provider === 'bitbucket' ? await checkBitbucket(deps, base as BitbucketPlace, body.token, body.expiresAt)
      : await check(deps, body.provider, base, body.token, body.username, body.cloneUrls)
  } catch (err) {
    if (err instanceof ConnectionInputError) {
      await auditRefusal(deps, caller, body.provider, base.host, err.reason, 'create', null, err.detail)
      throw inputRefused(err, body.provider)
    }
    throw err
  }
  return storeConnection(deps, caller, { provider: body.provider, base, label, checked, installationId: Bun.randomUUIDv7() })
}

/** RPO-9: how long a person waits for the relay to list the repositories of a server. */
const RELAY_LIST_MS = 60_000

/** RPO-9: a Git server that a relay of the organisation names. One server of a relay is connected once. */
export async function createRelayedConnection(deps: GitTokenDeps, caller: Caller, body: { connectionId: string; source: string; label: string }): Promise<ConnectionResult> {
  requireGitRelay(deps.relay, caller.orgId)
  const label = body.label.trim()
  if (!label) throw inputRefused(new ConnectionInputError('label', 'label must not be blank', 'label_blank'))
  const { host, checked } = await checkRelayed(deps, caller, body, 'create', null)
  const installationId = Bun.randomUUIDv7()
  return storeConnection(deps, caller, { provider: host.kind, base: checked.base, label, checked: { ...checked, secretText: relayedToken(installationId) }, installationId, relay: { connectionId: body.connectionId, source: host.ref } })
}

const alreadyConnected = () => new ApiError('conflict', 'This Git server is connected through this relay already.', { details: { reason: 'already_connected' } })

/**
 * Refuses what another connection of the organisation has: the project or group of a GitLab token, or a repository of
 * another Git server. The list of repositories would have each of them twice, and the way on is a new token there. The
 * forms for Azure DevOps and Bitbucket say it while the address is typed; here only the server can tell.
 */
async function requireNew(tx: OrgTx, provider: TokenProvider, base: NormalisedBase, checked: Pick<Checked, 'kind' | 'targetId' | 'generic'>, installationId: string): Promise<void> {
  // two that connect the same at once: the second waits here, and sees the first
  if (provider === 'gitlab' || provider === 'generic') await tx.named('git_tokens.lock')`select pg_advisory_xact_lock(hashtextextended(${`git_connections:${tx.orgId}`}, 0))`
  if (provider === 'gitlab' && checked.targetId !== null) {
    const rows = await tx.named('git_tokens.same_target')`
      select 1 from git_token_credentials c join git_installations i on i.id = c.installation_id
      where i.org_id = ${tx.orgId} and i.provider = 'gitlab' and i.removed_at is null and i.id <> ${installationId}
        and c.base_url = ${base.baseUrl} and i.account_type = ${checked.kind} and c.target_id = ${checked.targetId}`
    if (rows.length > 0) throw new ConnectionInputError('token', `the ${checked.kind} of this token is connected already`, 'already_connected')
  }
  if (provider === 'generic') {
    const [taken] = await tx.named('git_tokens.same_repository')<{ clone_url: string }>`
      select r.clone_url from repositories r join git_installations i on i.id = r.installation_id
      where i.org_id = ${tx.orgId} and i.provider = 'generic' and i.removed_at is null and i.id <> ${installationId} and r.removed_at is null
        and r.clone_url in (select jsonb_array_elements_text(${JSON.stringify((checked.generic ?? []).map((g) => g.cloneUrl))}::text::jsonb))
      order by r.clone_url limit 1`
    if (taken) throw new ConnectionInputError('cloneUrls', 'another connection has this repository already', 'already_connected', taken.clone_url)
  }
}

/** After the transaction that `requireNew` ended: its refusal as the form reads it, with an audit row. */
async function refusedAsKnown(deps: GitTokenDeps, caller: Caller, provider: TokenProvider, host: string, operation: 'create' | 'add_repositories', installationId: string | null, err: unknown): Promise<never> {
  if (!(err instanceof ConnectionInputError)) throw err
  await auditRefusal(deps, caller, provider, host, err.reason, operation, installationId)
  throw inputRefused(err, provider)
}

/** Whether another connection goes to this server through this relay. */
async function relayedElsewhere(tx: OrgTx, relay: { connectionId: string; source: string }, installationId: string | null): Promise<boolean> {
  const rows = await tx.named('git_tokens.relayed')`
    select 1 from git_token_credentials where org_id = ${tx.orgId} and relay_connection_id = ${relay.connectionId} and relay_source = ${relay.source} and installation_id is distinct from ${installationId}::uuid`
  return rows.length > 0
}

/** The server that the relay names, and its repositories, before anything is stored. */
async function checkRelayed(deps: GitTokenDeps, caller: Caller, input: { connectionId: string; source: string }, operation: 'create' | 'rotate', installationId: string | null, same?: { provider: string; baseUrl: string }): Promise<{ host: RelayGitHost; checked: Checked }> {
  const [relay, isTaken] = await deps.db.withOrg(caller.orgId, async (tx) => [await relayOfConnection(tx, input.connectionId), await relayedElsewhere(tx, input, installationId)] as const, { name: 'git_tokens.relay_read' })
  const host = relay?.gitHosts.find((h) => h.ref === input.source)
  if (isTaken) throw alreadyConnected()
  try {
    if (!relay) throw new ConnectionInputError('connectionId', 'there is no such relay', 'relay_unknown')
    if (!host) throw new ConnectionInputError('source', "the relay's file names no such Git server", 'source_not_listed')
    if (host.kind === 'bitbucket') requireBitbucket(deps, caller.orgId)
    const relayed = await readRelayedServer(deps.relay!, caller.orgId, input.connectionId, host, AbortSignal.timeout(RELAY_LIST_MS))
    if (same && (same.provider !== host.kind || same.baseUrl !== relayed.base.baseUrl)) throw new ConnectionInputError('source', "this is another server than the connection's", 'other_target')
    if (relayed.repositories.length === 0) throw new ConnectionInputError('source', "the server has none of the repositories that the relay's file lists", 'no_repository')
    deps.onValidation?.(host.kind, 'valid')
    const { base, username, scopes, canPush } = relayed
    return { host, checked: { base, username, scopes: [...scopes], canPush, tokenExpiresAt: null, kind: 'server', namespace: base.host, targetId: null, validationPath: 'relay', relayed, secretText: installationId === null ? '' : relayedToken(installationId) } }
  } catch (err) {
    if (!(err instanceof ConnectionInputError)) throw err
    if (host) deps.onValidation?.(host.kind, 'unreachable')
    await auditRefusal(deps, caller, host?.kind ?? 'generic', null, err.reason, operation, installationId)
    throw new ApiError('validation_failed', 'The connection could not be validated.', { details: [{ path: err.path, message: err.message, reason: err.reason }] })
  }
}

async function storeConnection(
  deps: GitTokenDeps,
  caller: Caller,
  { provider, base, label, checked, installationId, relay }: { provider: TokenProvider; base: NormalisedBase; label: string; checked: Checked; installationId: string; relay?: { connectionId: string; source: string } },
): Promise<ConnectionResult> {
  const at = new Date(deps.now())
  const warnings = new Set<ConnectionWarning>()
  if (!checked.canPush) warnings.add('cannot_push')
  const stored = deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      if (!relay) await requireNew(tx, provider, base, checked, installationId)
      // two that connect the same server at once: the second waits here, and sees the first
      if (relay && !(await relayOfConnection(tx, relay.connectionId, { lock: true }))) throw new ApiError('not_found')
      if (relay && (await relayedElsewhere(tx, relay, null))) throw alreadyConnected()
      await tx.named('git_tokens.installation_insert')`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${installationId}, ${tx.orgId}, ${provider}, ${installationId}, ${checked.namespace}, ${checked.kind}, ${'selected'}, ${'{}'}::jsonb, ${caller.userId}, ${at}, ${at})`
      await insertCredential(tx, {
        installationId,
        baseUrl: base.baseUrl,
        host: base.host,
        username: checked.username,
        label,
        tokenEncrypted: await encryptToken(tx, deps.encryptForOrg, installationId, checked.secretText),
        scopes: checked.scopes,
        canPush: checked.canPush,
        targetId: checked.targetId,
        tokenExpiresAt: checked.tokenExpiresAt,
        validatedAt: at,
        ...(checked.signIn ? { signIn: checked.signIn } : {}),
        ...(relay ? { relay } : {}),
      })
      const { ids } = await storeRepositories(tx, installationId, provider, checked, base, at, warnings)
      await deps.auditSink.record(
        {
          action: 'git.connection.created',
          orgId: tx.orgId,
          actor: { type: 'user', id: caller.userId },
          target: { type: 'git_installation', id: installationId },
          outcome: 'success',
          details: {
            provider,
            host: base.host,
            kind: checked.kind,
            scopes: checked.scopes,
            expires_at: checked.tokenExpiresAt ? checked.tokenExpiresAt.toISOString() : null,
            repositories: ids.length,
            validation_path: checked.validationPath,
            ...(checked.signIn ? { sign_in: checked.signIn.signIn } : {}),
          },
          ip: caller.ip,
          requestId: caller.requestId,
        },
        tx,
      )
      return ids
    },
    { name: 'git_tokens.create', userId: caller.userId },
  )
  const repositoryIds = await stored.catch((err) => refusedAsKnown(deps, caller, provider, base.host, 'create', null, err))
  deps.logger.info('Git connection validated', { event: 'git_connection_validated', result: 'valid', provider, host: base.host, installation_id: installationId, validation_path: checked.validationPath, repositories: repositoryIds.length })
  return { installationId, repositoryIds, warnings: [...warnings], unfinished: Boolean(checked.bitbucket?.branchesLeft) }
}

/** What may be pushed to, where a connection has that for each repository. */
async function storePushRights(tx: OrgTx, installationId: string, provider: TokenProvider, repos: ReadonlyArray<{ externalId: string; canPush: boolean | null }>): Promise<void> {
  const rows = repos.map((r) => ({ external_id: r.externalId, can_push: r.canPush }))
  await tx.named('git_tokens.repository_pushes')`
    update repositories r set can_push = i.can_push
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as i(external_id text, can_push boolean)
    where r.installation_id = ${installationId} and r.provider = ${provider} and r.external_id = i.external_id and r.can_push is distinct from i.can_push`
}

/**
 * Repositories that this connection has, and one that was removed had: their rows come back with this connection, so what
 * uses them (projects of Specs, workspaces) goes on, as after a GitHub App was installed again. A host's id holds within one
 * address only; another Git server has none, and there it is the clone address. Of several removed ones the one in use counts.
 * The webhook of the removed connection reported its pushes, and this one has none yet, so the look (push-look.ts) takes them.
 */
async function bringBack(tx: OrgTx, installationId: string, provider: TokenProvider, base: NormalisedBase, repos: readonly GitHubRepoInput[]): Promise<void> {
  const rows = repos.map((r) => ({ external_id: r.externalId, clone_url: r.cloneUrl }))
  await tx.named('git_tokens.bring_back')`
    update repositories r set installation_id = ${installationId}, external_id = back.external_id, push_reported_at = null
    from (
      select distinct on (i.external_id) i.external_id, o.id
      from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as i(external_id text, clone_url text)
      join repositories o on o.org_id = ${tx.orgId} and o.provider = ${provider} and o.removed_at is not null
        and case when ${provider} = 'generic' then o.clone_url = i.clone_url
          else split_part(o.external_id, '@', 1) = split_part(i.external_id, '@', 1) and starts_with(lower(o.clone_url), lower(${`${base.baseUrl}/`})) end
      join git_installations g on g.org_id = o.org_id and g.id = o.installation_id and g.removed_at is not null
      where not exists (select 1 from repositories t where t.org_id = o.org_id and t.provider = o.provider and t.external_id = i.external_id)
      order by i.external_id, (
        exists (select 1 from spec_project_repositories c where c.org_id = o.org_id and c.git_repository_id = o.id)
        or exists (
          select 1 from workspace_repositories wr join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
          where wr.org_id = o.org_id and wr.repository_id = o.id and w.deleted_at is null
        )
        or exists (select 1 from environment_repositories er where er.org_id = o.org_id and er.repository_id = o.id)
      ) desc, o.removed_at desc, o.id desc
    ) back
    where r.org_id = ${tx.orgId} and r.id = back.id`
}

/** Upserts the checked repositories of a connection; a host that lists them itself also marks the ones no longer listed removed. */
async function storeRepositories(tx: OrgTx, installationId: string, provider: TokenProvider, checked: Checked, base: NormalisedBase, at: Date, warnings: Set<ConnectionWarning>, opts: { removeMissing?: boolean } = {}): Promise<{ ids: string[]; removed: number }> {
  const upsert = async (repos: readonly GitHubRepoInput[]) => {
    await bringBack(tx, installationId, provider, base, repos)
    return upsertRepositories(tx, installationId, provider, repos, at)
  }
  if (checked.relayed) {
    const { relayed } = checked
    if (relayed.limitReached) warnings.add('project_limit_reached')
    const repos = relayed.repositories.map((r) => relayedRepo(r, relayed, installationId))
    const { ids } = await upsert(repos)
    await storePushRights(tx, installationId, provider, repos)
    const removed = opts.removeMissing ? await removeMissingRepositories(tx, installationId, repos.map((r) => r.externalId), at) : []
    return { ids, removed: removed.length }
  }
  if (provider === 'gitlab') {
    const list = checked.gitlabProjects!
    if (list.limitReached) warnings.add('project_limit_reached')
    const repos: GitHubRepoInput[] = []
    for (const p of list.projects) {
      const r = gitlabRepo(p, installationId, base)
      if (r) repos.push(r)
      else warnings.add('clone_url_skipped')
    }
    const { ids } = await upsert(repos)
    // the list ends at the limit with the newest activity first, so one that is not in it may only be quiet: those in use stay
    const inUse = opts.removeMissing && list.limitReached ? await idsInUse(tx, installationId) : []
    const removed = opts.removeMissing ? await removeMissingRepositories(tx, installationId, [...repos.map((r) => r.externalId), ...inUse], at) : []
    return { ids, removed: removed.length }
  }
  if (provider === 'azure_devops') {
    const { repositories, limitReached } = checked.azure!
    if (limitReached) warnings.add('project_limit_reached')
    const organisation = base.baseUrl.split('/').at(-1)!
    const repos = repositories.map((r) => azureRepo(r, organisation, installationId))
    // the list shows the newest push first and then the newest id; Azure DevOps tells no push, so the first name gets the last id
    const { ids } = await upsert([...repos].reverse())
    await storePushRights(tx, installationId, 'azure_devops', repos)
    const removed = opts.removeMissing ? await removeMissingRepositories(tx, installationId, repos.map((r) => r.externalId), at) : []
    return { ids, removed: removed.length }
  }
  if (provider === 'bitbucket') {
    const { repositories, limitReached } = checked.bitbucket!
    if (limitReached) warnings.add('project_limit_reached')
    const listed = repositories.map((r) => bitbucketRepo(r, installationId))
    // the list ends at the limit, so one that is not in it may still be there: those that are kept stay, and new ones fill up
    const known = limitReached ? await knownIds(tx, installationId) : null
    let free = known ? BITBUCKET_REPOSITORIES_MAX - known.size : 0
    const repos = known ? listed.filter((r) => known.has(r.externalId.split('@')[0]!) || free-- > 0) : listed
    const { ids } = await upsert(repos)
    const removed = opts.removeMissing && !limitReached ? await removeMissingRepositories(tx, installationId, repos.map((r) => r.externalId), at) : []
    return { ids, removed: removed.length }
  }
  const repos = checked.generic!.map((g) => genericRepo(g.cloneUrl, g.path, g.probe, installationId, base))
  const { ids } = await upsert(repos)
  for (const r of repos) {
    await tx.named('git_tokens.repository_push')`update repositories set can_push = ${r.canPush} where installation_id = ${installationId} and provider = 'generic' and external_id = ${r.externalId}`
  }
  return { ids, removed: 0 }
}

/** A token connection of `tx`'s organisation (404 for GitHub installations and removed ones). */
export async function connectionOf(tx: OrgTx, installationId: string, opts: { lock?: boolean } = {}): Promise<{ installation: InstallationRow; credential: CredentialRow }> {
  const installation = await getInstallation(tx, installationId)
  if (!installation || installation.removedAt || !isTokenProvider(installation.provider)) throw new ApiError('not_found')
  const credential = await credentialOf(tx, installationId, opts)
  if (!credential) throw new ApiError('not_found')
  return { installation, credential }
}

/** A new token in place of the old one, validated first: a refused one answers 400 and the old token stays. */
export async function rotateToken(deps: GitTokenDeps, caller: Caller, installationId: string, body: { token?: string | undefined; username?: string | undefined; expiresAt?: string | null | undefined; signIn?: AzureDevOpsSignIn | undefined; relay?: { connectionId: string; source: string } | undefined }, opts: { onRemoved?(tx: OrgTx, removedAt: Date): Promise<void> } = {}): Promise<ConnectionResult> {
  const { installation, credential, cloneUrls, known, atBitbucket } = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const c = await connectionOf(tx, installationId)
      // only a generic connection's repositories are checked one by one
      const repos = c.installation.provider !== 'generic' ? [] : await tx.named('git_tokens.repository_urls')<{ clone_url: string }>`
        select clone_url from repositories where installation_id = ${installationId} and removed_at is null order by clone_url`
      return { ...c, cloneUrls: repos.map((r) => r.clone_url), known: c.installation.provider === 'azure_devops' ? await knownIds(tx, installationId) : undefined, atBitbucket: await knownAtBitbucket(tx, c.installation) }
    },
    { name: 'git_tokens.rotate_read' },
  )
  const provider = installation.provider as TokenProvider
  const base = { baseUrl: credential.baseUrl, host: credential.host }
  if ((credential.relay === null) !== (body.relay === undefined)) throw inputRefused(credential.relay ? new ConnectionInputError('relay', 'this connection goes through a relay, whose file has the credential', 'relay_missing') : new ConnectionInputError('relay', 'this connection has a credential of its own', 'not_relayed'))
  if (body.relay) requireGitRelay(deps.relay, caller.orgId)
  if (provider !== 'generic' && body.username !== undefined) throw inputRefused(new ConnectionInputError('username', `${HOST_LABELS[provider]} connections take no user name`, 'username_not_allowed'), provider)
  if (provider !== 'bitbucket' && body.expiresAt !== undefined) throw inputRefused(new ConnectionInputError('expiresAt', `is for Bitbucket: a ${HOST_LABELS[provider]} connection takes no day here`, 'expiry_not_allowed'), provider)
  if (provider === 'azure_devops') requireAzure(deps, caller.orgId)
  if (provider === 'bitbucket') requireBitbucket(deps, caller.orgId)
  let checked: Checked
  try {
    if (body.relay) checked = (await checkRelayed(deps, caller, body.relay, 'rotate', installationId, { provider, baseUrl: base.baseUrl })).checked
    else if (provider === 'azure_devops') {
      if (!body.signIn) throw new ConnectionInputError('signIn', 'an Azure DevOps connection needs signIn', 'sign_in_missing')
      checked = await checkAzure(deps, base, body.signIn, known)
    } else {
      if (body.token === undefined) throw new ConnectionInputError('token', 'this connection needs a token', 'token_missing')
      checked =
        provider === 'bitbucket' ? await checkBitbucket(deps, placeOfConnection({ ...base, ...installation }), body.token, body.expiresAt, atBitbucket)
        : await check(deps, provider, base, body.token, provider === 'generic' ? (body.username ?? credential.username) : undefined, cloneUrls)
    }
    if (provider === 'gitlab' && !checked.relayed && (checked.targetId !== credential.targetId || checked.kind !== installation.accountType)) {
      throw new ConnectionInputError('token', `the new token reaches another ${checked.kind} than this connection's`, 'other_target')
    }
  } catch (err) {
    if (err instanceof ConnectionInputError) {
      await auditRefusal(deps, caller, provider, credential.host, err.reason, 'rotate', installationId, err.detail)
      throw inputRefused(err, provider)
    }
    throw err
  }
  const at = new Date(deps.now())
  const warnings = new Set<ConnectionWarning>()
  if (!checked.canPush) warnings.add('cannot_push')
  const stored = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      await connectionOf(tx, installationId, { lock: true })
      if (body.relay) {
        if (!(await relayOfConnection(tx, body.relay.connectionId, { lock: true }))) throw new ApiError('not_found')
        if (await relayedElsewhere(tx, body.relay, installationId)) throw alreadyConnected()
        await setRelay(tx, installationId, body.relay)
      }
      await replaceToken(tx, installationId, { tokenEncrypted: await encryptToken(tx, deps.encryptForOrg, installationId, checked.secretText), username: checked.username, scopes: checked.scopes, canPush: checked.canPush, tokenExpiresAt: checked.tokenExpiresAt, validatedAt: at, ...(checked.signIn ? { signIn: checked.signIn } : {}) })
      const done = await storeRepositories(tx, installationId, provider, checked, base, at, warnings, { removeMissing: listsItself(provider) || checked.relayed !== undefined })
      // what a sync does with them: a workspace of one is stopped
      if (done.removed > 0) await opts.onRemoved?.(tx, at)
      await deps.auditSink.record(
        {
          action: 'git.connection.token_rotated',
          orgId: tx.orgId,
          actor: { type: 'user', id: caller.userId },
          target: { type: 'git_installation', id: installationId },
          outcome: 'success',
          details: { provider, host: credential.host, scopes: checked.scopes, expires_at: checked.tokenExpiresAt ? checked.tokenExpiresAt.toISOString() : null, ...(checked.signIn ? { sign_in: checked.signIn.signIn } : {}), ...(done.removed > 0 ? { repositories_removed: done.removed } : {}) },
          ip: caller.ip,
          requestId: caller.requestId,
        },
        tx,
      )
      return done
    },
    { name: 'git_tokens.rotate' },
  )
  return { installationId, repositoryIds: stored.ids, repositoriesRemoved: stored.removed, warnings: [...warnings], unfinished: Boolean(checked.bitbucket?.branchesLeft) }
}

const notGeneric = (provider: string) =>
  new ApiError('conflict', provider === 'gitlab' ? 'GitLab connections list their projects themselves.' : `${HOST_LABELS[provider as TokenProvider]} connections list their repositories themselves.`, { details: { reason: 'not_generic' } })

/** Generic: more repositories, each proven readable with the connection's token. */
const relayListsThem = () => new ApiError('conflict', "The relay's file lists the repositories of this connection.", { details: { reason: 'not_generic' } })

export async function addRepositories(deps: GitTokenDeps, caller: Caller, installationId: string, cloneUrls: readonly string[]): Promise<ConnectionResult> {
  const { installation, credential, token } = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const c = await connectionOf(tx, installationId)
      return { ...c, token: c.installation.provider === 'generic' ? await tokenOf(tx, deps.decryptForOrg, installationId) : null }
    },
    { name: 'git_tokens.add_read' },
  )
  if (installation.provider !== 'generic') throw notGeneric(installation.provider)
  if (credential.relay) throw relayListsThem()
  if (credential.state !== 'valid') throw new ApiError('conflict', 'The connection\'s token is not valid; rotate it first.', { details: { reason: 'credential_invalid' } })
  const base = { baseUrl: credential.baseUrl, host: credential.host }
  let probes: Checked['generic']
  try {
    probes = await probeAll(cloneUrls, base, { username: credential.username, token: token! }, rulesOf(deps), { signInWorks: true })
  } catch (err) {
    if (err instanceof ConnectionInputError || err instanceof HostUnavailableError) {
      const e = err instanceof HostUnavailableError ? new ConnectionInputError('baseUrl', unavailable(err), err.reason) : err
      await auditRefusal(deps, caller, 'generic', credential.host, e.reason, 'add_repositories', installationId, e.detail)
      throw inputRefused(e)
    }
    if (err instanceof SafeFetchError) {
      try {
        hostProblem(err)
      } catch (e) {
        if (e instanceof ConnectionInputError) {
          await auditRefusal(deps, caller, 'generic', credential.host, e.reason, 'add_repositories', installationId, e.detail)
          throw inputRefused(e)
        }
      }
    }
    throw err
  }
  const at = new Date(deps.now())
  const warnings = new Set<ConnectionWarning>()
  const added = deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      const checked = { generic: probes } as Checked
      await requireNew(tx, 'generic', base, checked, installationId)
      const before = new Set((await tx.named('git_tokens.live_ids')<{ id: string }>`select id from repositories where installation_id = ${installationId} and removed_at is null`).map((r) => r.id))
      // one that the connection has already is read again, and is no new one
      const repositoryIds = (await storeRepositories(tx, installationId, 'generic', checked, base, at, warnings)).ids.filter((id) => !before.has(id))
      await deps.auditSink.record(
        { action: 'git.connection.repositories_changed', orgId: tx.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'git_installation', id: installationId }, outcome: 'success', details: { added: repositoryIds.length, removed: 0 }, ip: caller.ip, requestId: caller.requestId },
        tx,
      )
      return repositoryIds
    },
    { name: 'git_tokens.add' },
  )
  const ids = await added.catch((err) => refusedAsKnown(deps, caller, 'generic', base.host, 'add_repositories', installationId, err))
  if (probes!.some((p) => !p.probe.canPush)) warnings.add('cannot_push')
  return { installationId, repositoryIds: ids, warnings: [...warnings] }
}

/** Generic: one repository less (marked removed; its workspaces lose it through PLT-05's hook). */
export async function removeRepository(tx: OrgTx, deps: GitTokenDeps, caller: Caller, installationId: string, repositoryId: string): Promise<string[]> {
  // held, so that of two people who take it away at the same moment only one does
  const { installation, credential } = await connectionOf(tx, installationId, { lock: true })
  if (installation.provider !== 'generic') throw notGeneric(installation.provider)
  if (credential.relay) throw relayListsThem()
  const [repo] = await repositoriesByIds(tx, [repositoryId])
  if (!repo || repo.installationId !== installationId || repo.removedAt) throw new ApiError('not_found')
  const removed = await removeRepositories(tx, installationId, [repo.externalId], new Date(deps.now()))
  await deps.auditSink.record(
    { action: 'git.connection.repositories_changed', orgId: tx.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'git_installation', id: installationId }, outcome: 'success', details: { added: 0, removed: removed.length }, ip: caller.ip, requestId: caller.requestId },
    tx,
  )
  return removed
}

/**
 * The 6-hourly (and on demand) sync of a connection: GitLab lists its projects again, Azure DevOps and Bitbucket their repositories,
 * generic re-reads each repository's default branch and push right. A host that is down leaves the list as it is (`synced_at` stays).
 * Returns the ids of repositories marked removed (for PLT-05's hook), or null when nothing could be synced. `unfinished`: how
 * many repositories of a Bitbucket server another sync has to ask about.
 */
export async function syncConnection(
  deps: GitTokenDeps,
  orgId: string,
  installationId: string,
  opts: { onRemoved?(tx: OrgTx, removedAt: Date): Promise<void>; /** The host refused what the connection signs in with. */ onRefused?(tx: OrgTx): Promise<unknown> } = {},
): Promise<{ removed: string[]; total: number; unfinished?: number } | null> {
  const read = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const installation = await getInstallation(tx, installationId)
      if (!installation || installation.removedAt) return null
      const credential = await credentialOf(tx, installationId)
      // a server that refused the relay's credential may take it again: only the relay can tell
      if (!credential || (credential.state !== 'valid' && !credential.relay)) return null
      const repos = await tx.named('git_tokens.repository_urls')<{ clone_url: string }>`select clone_url from repositories where installation_id = ${installationId} and removed_at is null order by clone_url`
      return { installation, credential, token: await tokenOf(tx, deps.decryptForOrg, installationId), cloneUrls: repos.map((r) => r.clone_url), known: installation.provider === 'azure_devops' ? await knownIds(tx, installationId) : undefined, atBitbucket: await knownAtBitbucket(tx, installation) }
    },
    { name: 'git_tokens.sync_read' },
  )
  if (!read || !read.token) return null
  const provider = read.installation.provider as TokenProvider
  if (isTurnedOff(deps, orgId, provider)) return null
  const base = { baseUrl: read.credential.baseUrl, host: read.credential.host }
  const rules = rulesOf(deps, { orgId, credential: read.credential })
  let checked: Checked
  try {
    if (read.credential.relay) {
      if (!deps.relay) return null
      const { kind, source, connectionId } = read.credential.relay
      checked = { base, relayed: await readRelayedServer(deps.relay, orgId, connectionId, { ref: source, kind, address: base.baseUrl }, AbortSignal.timeout(RELAY_LIST_MS)) } as Checked
    } else if (provider === 'gitlab') {
      const list = await listGitLabProjects(base.baseUrl, read.token, { kind: read.installation.accountType as 'project' | 'group', targetId: read.credential.targetId! }, rules)
      checked = { base, username: read.credential.username, scopes: read.credential.scopes, canPush: read.credential.canPush, tokenExpiresAt: read.credential.tokenExpiresAt, kind: 'project', namespace: '', targetId: read.credential.targetId, validationPath: 'self', gitlabProjects: list, secretText: '' }
    } else if (provider === 'azure_devops') {
      const azure = await readRepositories(azureApi(deps, rules, base.baseUrl, credentialOfStored(read.credential, read.token), PATIENCE_JOB_MS), read.known)
      checked = { base, azure } as Checked
    } else if (provider === 'bitbucket') {
      const place = placeOfConnection({ ...base, ...read.installation })
      checked = { base, bitbucket: await inspectPlace(bitbucketApi(deps, rules, base, read.token, 'job'), place, read.atBitbucket, deps.now(), 'job') } as Checked
    } else {
      if (read.cloneUrls.length === 0) return { removed: [], total: 0 }
      // one that was deleted or closed keeps nothing of the others from being read again
      checked = { generic: await probeAll(read.cloneUrls, base, { username: read.credential.username, token: read.token }, rules, { thoseThatAnswer: true }) } as Checked
    }
  } catch (err) {
    const { onRefused } = opts
    if (onRefused && isRefusal(err)) await deps.db.withOrg(orgId, (tx) => onRefused(tx), { name: 'git_tokens.sync_refused' })
    deps.logger.warn('Git connection not synced', { event: 'git_connection_sync_failed', installation_id: installationId, provider, reason: err instanceof ConnectionInputError || err instanceof HostUnavailableError ? err.reason : err instanceof SafeFetchError ? err.reason : ((azureProblem(err) ?? bitbucketProblem(err))?.error.reason ?? 'error') })
    return null
  }
  const at = new Date(deps.now())
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const before = new Set((await tx.named('git_tokens.live_ids')<{ id: string }>`select id from repositories where installation_id = ${installationId} and removed_at is null`).map((r) => r.id))
      const { ids } = await storeRepositories(tx, installationId, provider, checked, base, at, new Set(), { removeMissing: listsItself(provider) || checked.relayed !== undefined })
      // somebody gave it the right to push, or took it, since the last check
      const canPush = pushRightRead(checked)
      if (canPush !== undefined && canPush !== read.credential.canPush) await storePushRight(tx, installationId, canPush, read.credential.rotatedAt)
      const after = new Set((await tx.named('git_tokens.live_ids')<{ id: string }>`select id from repositories where installation_id = ${installationId} and removed_at is null`).map((r) => r.id))
      const removed = [...before].filter((id) => !after.has(id))
      // in the same transaction, with the time the rows were marked removed at (PLT-05's job finds them by it)
      if (removed.length > 0) await opts.onRemoved?.(tx, at)
      return { removed, total: ids.length, ...(checked.bitbucket?.branchesLeft ? { unfinished: checked.bitbucket.branchesLeft } : {}) }
    },
    { name: 'git_tokens.sync' },
  )
}

/** Whether a list of the repositories says that the connection may push; undefined where only a check of the token tells. */
const pushRightRead = ({ azure, bitbucket, relayed, generic }: Partial<Checked>): boolean | undefined =>
  azure?.canPush ?? bitbucket?.canPush ?? relayed?.canPush ?? generic?.every((g) => g.probe.canPush)

/** The host said no to the credential, and did not only fail to answer. */
const isRefusal = (err: unknown): boolean =>
  (err instanceof ConnectionInputError && (err.path === 'token' || err.reason === 'credential_refused')) || (azureProblem(err) ?? bitbucketProblem(err))?.refused === true

/** Branches of a repository of a token connection (the route caches them 60 s); the host is called outside the transaction. */
export async function tokenBranches(deps: GitTokenDeps, orgId: string, repo: { installationId: string; provider: string; externalId: string; cloneUrl: string }): Promise<Array<{ name: string; sha: string; protected: boolean }>> {
  if (repo.provider === 'azure_devops') requireAzure(deps, orgId)
  if (repo.provider === 'bitbucket') requireBitbucket(deps, orgId)
  const { credential, token } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const credential = await credentialOf(tx, repo.installationId)
      if (!credential) throw new ApiError('not_found')
      if (credential.state !== 'valid') throw new ApiError('conflict', 'The connection\'s token is not valid.', { details: { reason: 'credential_invalid' } })
      return { credential, token: await tokenOf(tx, deps.decryptForOrg, repo.installationId) }
    },
    { name: 'git_tokens.branches_read' },
  )
  const rules = rulesOf(deps, { orgId, credential })
  try {
    if (repo.provider === 'gitlab') return await listGitLabBranches(credential.baseUrl, token!, Number(repo.externalId.split('@')[0]), rules)
    if (repo.provider === 'azure_devops') return await listAzureBranches(azureApi(deps, rules, credential.baseUrl, credentialOfStored(credential, token!)), repo.externalId.split('@')[0]!)
    // Git answers this with one call, of which Bitbucket allows many more than of its REST API
    if (repo.provider === 'bitbucket') await bitbucketApi(deps, rules, credential, token!).ready(true)
    const ad = await fetchAdvertisement(repo.cloneUrl, 'git-upload-pack', { username: credential.username, token: token! }, rules)
    return ad.branches.map((b) => ({ name: b.name.slice(0, 255), sha: b.sha.slice(0, 64), protected: false }))
  } catch (err) {
    if (err instanceof ConnectionInputError && err.path === 'token') throw new ApiError('conflict', 'The host refused the connection\'s token.', { details: { reason: 'credential_invalid' } })
    if ((err instanceof SmartHttpError && err.reason === 'unauthorized') || azureProblem(err)?.refused) throw new ApiError('conflict', 'The host refused the connection\'s token.', { details: { reason: 'credential_invalid' } })
    // deleted at its host since the list was read; trying again does not help
    if (err instanceof SmartHttpError && err.reason === 'not_found') throw new ApiError('not_found')
    if (err instanceof AzureBusyError || err instanceof BitbucketBusyError) {
      const seconds = Math.max(1, Math.ceil((err.resetAt - deps.now()) / 1000))
      throw new ApiError('unavailable', err.message, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds, reason: 'git_host_unavailable' } })
    }
    // behind a relay it is the relay that says what is wrong, such as since when it was not heard of
    const said = credential.relay && (err instanceof SafeFetchError || err instanceof ConnectionInputError) ? err.message : 'The Git host could not be reached.'
    throw new ApiError('unavailable', said, { headers: { 'Retry-After': '30' }, details: { retryAfterSeconds: 30, reason: 'git_host_unavailable' } })
  }
}
