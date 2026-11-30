/**
 * Installation access tokens (PLT-05 step 5; GitHub Docs, "Generating an installation access token for a GitHub
 * App"): `POST /app/installations/{id}/access_tokens` with the App JWT, narrowed to some of the installation's
 * repositories (`repository_ids`, at most 500) and to a permission set of permission-sets.ts. GitHub's token lasts
 * one hour; this service keeps it in memory, keyed by (installation, sorted repository ids, permissions), until five
 * minutes before it expires. A token is never written to the database, a job payload or a log.
 *
 * Every refusal happens before GitHub is called: an unknown permission (such as `workflows`) or more than the App's
 * registration, the installation's grant or (purpose `runner`) the `runner` set; more than 500 repositories, an empty
 * list, or a repository that is not the installation's (another organisation's included); an installation that is
 * unknown to the organisation, suspended or removed (`GitHubInstallationUnavailableError`). The installation and the
 * repositories are read again on every call, cached token or not, so a suspension or a detach seen by another
 * instance stops the hand-out at once; `forgetInstallation` also drops this instance's tokens of it.
 *
 * Each hand-out writes the audit event `git.token.issued` (repository count, permission set, purpose, cached, and for
 * a runner its instance, which is also the actor) and counts `github_tokens_issued_total`.
 */
import type { Db } from '@nexgile/db'
import type { AuditEventInput, AuditSink } from '../../../audit/sink.ts'
import type { HttpMetrics } from '../../../observability/metrics.ts'
import type { AppJwtSigner } from './app-jwt.ts'
import type { GitHubClient } from './client.ts'
import { PERMISSION_SETS, permissionProblem, permissionsOf, RUNNER_PERMISSION_SETS, type PermissionMap, type PermissionSetName, type TokenPurpose } from './permission-sets.ts'
import { getInstallation, repositoriesByIds, type InstallationRow, type RepositoryRow } from './store.ts'

/** GitHub's limit on `repository_ids` of one token. */
export const MAX_TOKEN_REPOSITORIES = 500
/** A cached token is handed out until it has less than this left. */
export const TOKEN_RENEW_BEFORE_MS = 5 * 60_000
/** Most tokens one process keeps (expired ones go first, then the oldest). */
export const TOKEN_CACHE_MAX = 10_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface InstallationTokenRequest {
  orgId: string
  /** Our installation id; its GitHub id is read in the organisation's scope. */
  installationId: string
  /** Our repository ids, which must be the installation's; every repository of the installation when left out. */
  repositoryIds?: readonly string[]
  /** A named set (preferred), or `permissions`. */
  permissionSet?: PermissionSetName
  permissions?: PermissionMap
  /** Who the token is for (default `platform`): a `runner` token holds at most the `runner` set. */
  purpose?: TokenPurpose
  /** PLT-15: the runner instance a `runner` token is handed to (the audit row's actor and `runner_instance_id`). */
  runnerInstanceId?: string
  /** For the audit row. */
  requestId?: string | null
}

export interface InstallationToken {
  token: string
  /** ISO 8601, GitHub's `expires_at`. */
  expiresAt: string
  /** `owner/name` of the repositories the token is narrowed to; empty when it covers every repository of the installation. */
  repositories: string[]
  /** The permissions GitHub granted. */
  permissions: Record<string, string>
}

export interface GitHubTokenService {
  installationToken(req: InstallationTokenRequest): Promise<InstallationToken>
  /** Drops this process's cached tokens of an installation (detach, `installation.deleted`, `suspend`). */
  forgetInstallation(installationId: string): void
}

export type TokenRefusal =
  | 'permission_not_allowed'
  | 'no_repositories'
  | 'too_many_repositories'
  | 'repository_not_in_installation'
  | 'installation_not_found'

/** A token request refused before GitHub was called. Callers answer 404 for the two not-found reasons, else 400. */
export class GitHubTokenRefusedError extends Error {
  override readonly name = 'GitHubTokenRefusedError'
  constructor(
    readonly reason: TokenRefusal,
    message: string,
  ) {
    super(message)
  }
}

/** The installation is suspended on GitHub or removed: callers answer 409 `installation_suspended` / `installation_removed`. */
export class GitHubInstallationUnavailableError extends Error {
  override readonly name = 'GitHubInstallationUnavailableError'
  constructor(readonly reason: 'suspended' | 'removed') {
    super(reason === 'suspended' ? 'the installation is suspended on GitHub' : 'the installation was removed')
  }
}

/** What the service reads and writes besides GitHub (the database in production; memory in unit tests). */
export interface TokenStore {
  /** The organisation's installation and the asked-for repositories, read in one organisation transaction. */
  lookup(orgId: string, installationId: string, repositoryIds: readonly string[]): Promise<{ installation: InstallationRow | null; repositories: RepositoryRow[] }>
  audit(event: AuditEventInput<'git.token.issued'>): Promise<void>
}

export function dbTokenStore(db: Db, auditSink: AuditSink): TokenStore {
  return {
    lookup: (orgId, installationId, repositoryIds) =>
      db.withOrg(
        orgId,
        async (tx) => {
          const installation = await getInstallation(tx, installationId)
          return { installation, repositories: installation ? await repositoriesByIds(tx, repositoryIds) : [] }
        },
        { name: 'git.token.lookup' },
      ),
    audit: (event) => db.withOrg(event.orgId as string, (tx) => auditSink.record(event, tx), { name: 'git.token.audit' }),
  }
}

interface AccessTokenAnswer {
  token: string
  expires_at: string
  permissions?: Record<string, string>
  repositories?: Array<{ id: number; full_name: string }>
}

interface CacheEntry {
  installationId: string
  value: InstallationToken
  /** Epoch ms of `expires_at`. */
  expiresAtMs: number
  storedAt: number
}

export interface TokenServiceOptions {
  client: GitHubClient
  signer: AppJwtSigner
  store: TokenStore
  metrics?: Pick<HttpMetrics, 'githubTokensIssued'>
  now?: () => number
}

/** The sorted `name:level` text of a permission map (part of the cache key). */
function permissionKey(p: Record<string, string>): string {
  return Object.keys(p)
    .sort()
    .map((k) => `${k}:${p[k]}`)
    .join(',')
}

export class InstallationTokenService implements GitHubTokenService {
  private readonly cache = new Map<string, CacheEntry>()
  /** Requests for the same key that are waiting on GitHub share one call. */
  private readonly inFlight = new Map<string, Promise<CacheEntry>>()
  /** Bumped by `forgetInstallation`, so a call that was in flight does not cache its token afterwards. */
  private readonly generation = new Map<string, number>()
  private readonly now: () => number

  constructor(private readonly options: TokenServiceOptions) {
    this.now = options.now ?? Date.now
  }

  /** How many tokens are cached (tests). */
  get cachedCount(): number {
    return this.cache.size
  }

  forgetInstallation(installationId: string): void {
    this.generation.set(installationId, (this.generation.get(installationId) ?? 0) + 1)
    for (const [key, entry] of this.cache) if (entry.installationId === installationId) this.cache.delete(key)
  }

  async installationToken(req: InstallationTokenRequest): Promise<InstallationToken> {
    const purpose: TokenPurpose = req.purpose ?? 'platform'
    // 1. The permissions, checked against the App's registration and the purpose (no database, no GitHub).
    if (req.permissionSet && req.permissions) throw new GitHubTokenRefusedError('permission_not_allowed', 'give a permission set or permissions, not both')
    if (req.permissionSet && !Object.prototype.hasOwnProperty.call(PERMISSION_SETS, req.permissionSet)) throw new GitHubTokenRefusedError('permission_not_allowed', `unknown permission set ${String(req.permissionSet)}`)
    if (purpose === 'runner' && req.permissionSet && !RUNNER_PERMISSION_SETS.includes(req.permissionSet)) {
      throw new GitHubTokenRefusedError('permission_not_allowed', `the ${req.permissionSet} set cannot be handed to a runner`)
    }
    const permissions: Record<string, string> = req.permissionSet ? permissionsOf(req.permissionSet) : { ...(req.permissions ?? {}) }
    const setName = req.permissionSet ?? 'custom'
    const early = permissionProblem(permissions, { purpose })
    if (early) throw new GitHubTokenRefusedError('permission_not_allowed', early)

    // 2. The repositories asked for.
    let repositoryIds: string[] | null = null
    if (req.repositoryIds !== undefined) {
      repositoryIds = [...new Set(req.repositoryIds.map((id) => id.toLowerCase()))].sort()
      if (repositoryIds.length === 0) throw new GitHubTokenRefusedError('no_repositories', 'asks for an empty repository list (leave it out for every repository)')
      if (repositoryIds.length > MAX_TOKEN_REPOSITORIES) {
        throw new GitHubTokenRefusedError('too_many_repositories', `asks for ${repositoryIds.length} repositories; one token holds at most ${MAX_TOKEN_REPOSITORIES}`)
      }
      if (repositoryIds.some((id) => !UUID.test(id))) throw new GitHubTokenRefusedError('repository_not_in_installation', 'a repository id is not an id')
    }
    if (!UUID.test(req.installationId)) throw new GitHubTokenRefusedError('installation_not_found', 'the installation is not one of the organisation')

    // 3. The installation and repositories in the organisation's scope (another organisation's are invisible).
    const { installation, repositories } = await this.options.store.lookup(req.orgId, req.installationId, repositoryIds ?? [])
    if (!installation) throw new GitHubTokenRefusedError('installation_not_found', 'the installation is not one of the organisation')
    if (installation.removedAt) throw new GitHubInstallationUnavailableError('removed')
    if (installation.suspendedAt) throw new GitHubInstallationUnavailableError('suspended')
    const granted = permissionProblem(permissions, { granted: installation.permissions, purpose })
    if (granted) throw new GitHubTokenRefusedError('permission_not_allowed', granted)
    let externalIds: string[] = []
    if (repositoryIds) {
      const byId = new Map(repositories.map((r) => [r.id, r]))
      for (const id of repositoryIds) {
        const r = byId.get(id)
        if (!r || r.installationId !== installation.id || r.removedAt) {
          throw new GitHubTokenRefusedError('repository_not_in_installation', 'a repository is not one of the installation (or it was removed)')
        }
      }
      externalIds = repositoryIds.map((id) => byId.get(id)!.externalId).sort()
    }

    // 4. The cache, then GitHub.
    const key = `${installation.id}\n${externalIds.join(',')}\n${permissionKey(permissions)}`
    const now = this.now()
    let entry = this.cache.get(key)
    let cached = true
    if (!entry || entry.expiresAtMs - now <= TOKEN_RENEW_BEFORE_MS) {
      if (entry) this.cache.delete(key)
      cached = false
      let pending = this.inFlight.get(key)
      if (!pending) {
        pending = this.fetchToken(installation, externalIds, permissions, key).finally(() => this.inFlight.delete(key))
        this.inFlight.set(key, pending)
      }
      entry = await pending
    }
    this.options.metrics?.githubTokensIssued.inc({ permission_set: setName, cached: String(cached) })
    await this.options.store.audit({
      action: 'git.token.issued',
      orgId: req.orgId,
      actor: req.runnerInstanceId ? { type: 'runner', id: req.runnerInstanceId } : { type: 'system', id: null },
      target: { type: 'git_installation', id: installation.id },
      outcome: 'success',
      details: {
        provider: 'github',
        external_id: installation.externalId,
        repositories: externalIds.length,
        permission_set: setName,
        purpose,
        cached,
        ...(req.runnerInstanceId ? { runner_instance_id: req.runnerInstanceId } : {}),
      },
      requestId: req.requestId ?? null,
    })
    return { ...entry.value, repositories: [...entry.value.repositories], permissions: { ...entry.value.permissions } }
  }

  private async fetchToken(installation: InstallationRow, externalIds: string[], permissions: Record<string, string>, key: string): Promise<CacheEntry> {
    const generation = this.generation.get(installation.id) ?? 0
    const jwt = await this.options.signer.jwt()
    const res = await this.options.client.request<AccessTokenAnswer>({
      endpoint: 'app.installation.access_tokens',
      method: 'POST',
      path: `/app/installations/${encodeURIComponent(installation.externalId)}/access_tokens`,
      auth: { kind: 'jwt', jwt },
      json: { ...(externalIds.length > 0 ? { repository_ids: externalIds.map(Number) } : {}), permissions },
      rateLimitKey: 'app',
    })
    const body = res.data
    const expiresAtMs = Date.parse(body?.expires_at ?? '')
    if (!body || typeof body.token !== 'string' || body.token.length === 0 || !Number.isFinite(expiresAtMs)) {
      throw new Error('GitHub answered the token request without a token or expiry')
    }
    const entry: CacheEntry = {
      installationId: installation.id,
      value: {
        token: body.token,
        expiresAt: new Date(expiresAtMs).toISOString(),
        repositories: externalIds.length > 0 ? (body.repositories ?? []).map((r) => r.full_name).sort() : [],
        permissions: { ...(body.permissions ?? permissions) },
      },
      expiresAtMs,
      storedAt: this.now(),
    }
    // Not cached when the installation was forgotten while GitHub answered, nor when it is already near expiry.
    if ((this.generation.get(installation.id) ?? 0) === generation && expiresAtMs - this.now() > TOKEN_RENEW_BEFORE_MS) this.store(key, entry)
    return entry
  }

  private store(key: string, entry: CacheEntry): void {
    if (this.cache.size >= TOKEN_CACHE_MAX) {
      const now = this.now()
      for (const [k, e] of this.cache) if (e.expiresAtMs - now <= TOKEN_RENEW_BEFORE_MS) this.cache.delete(k)
      // Map order is insertion order: the first entries are the oldest.
      for (const k of this.cache.keys()) {
        if (this.cache.size < TOKEN_CACHE_MAX) break
        this.cache.delete(k)
      }
    }
    this.cache.set(key, entry)
  }
}
