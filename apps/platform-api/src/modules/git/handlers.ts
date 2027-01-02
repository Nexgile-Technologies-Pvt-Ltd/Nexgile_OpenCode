/**
 * Git installations and repositories of an organisation, and GitHub's webhook (PLT-05 steps 4, 7 and 8).
 *
 * POST   /api/v1/orgs/:orgId/git/github/install                       git.install                  git.installation.manage
 * GET    /api/v1/git/github/callback                                  git.callback                 the person who started it
 *        (an install, or BRN-4's link of the person's own GitHub account: identity-link.ts)
 * GET    /api/v1/orgs/:orgId/git/installations                        git.installations.list       repo.list
 * DELETE /api/v1/orgs/:orgId/git/installations/:id                    git.installations.detach     git.installation.manage
 * POST   /api/v1/webhooks/github                                      webhooks.github              signed by GitHub (HMAC)
 * GET    /api/v1/orgs/:orgId/repositories                             repositories.list            repo.list
 * GET    /api/v1/orgs/:orgId/repositories/:repositoryId/branches      repositories.branches.list   repo.list
 * POST   /api/v1/orgs/:orgId/repositories/sync                        repositories.sync            git.installation.manage
 *
 * Without the App settings, the routes that need GitHub (install, callback, webhook, branches, sync) answer 503
 * `unavailable` with `details.reason: 'github_app_not_configured'`; the lists and the detach work from the database.
 * The module writes its own audit rows in the transaction of each change.
 */
import { REPOSITORY_SYNC_MIN_SECONDS, type ROUTES } from '@nexgile/platform-client'
import { showRepositoriesOf } from '@nexgile/db'
import { isServiceToken, memberIdOf, orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { actingPerson } from '../../http/acting.ts'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { placeOfConnection, tokensPageOf } from './bitbucket/place.ts'
import { GitHubNotFoundError, GitHubRateLimitError, isGitHubUnavailable } from './github/client.ts'
import { completeLink, isLinkCallback } from './github/identity-link.ts'
import { completeInstall, startInstall } from './github/install.ts'
import { linkEndLocation } from './person/places.ts'
import { PersonGit } from './person/service.ts'
import { metaOf } from './person/sign-in-handlers.ts'
import { leaveServers } from './person/sign-ins.ts'
import { claimSyncRequest, getInstallation, getRepository, listInstallations, listRepositories, removeInstallation, type InstallationRow, type RepositoryRow } from './github/store.ts'
import { tokenBranches } from './connections.ts'
import { relayedProblem, type RelayedCredential } from './relay-connection.ts'
import { enqueueTokenSync } from './token-jobs.ts'
import { connectionsAtLimit, credentialOf, credentialsOf, deleteCredential, type CredentialRow } from './token-store.ts'
import type { GitProvider } from '@nexgile/platform-client'
import { enqueueRepositoriesRemoved, enqueueSync } from './github/sync.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from './github/tokens.ts'
import { receiveWebhook, WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE } from './github/webhooks.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the git module writes its own audit rows in the same transaction as the change'

/** Install starts per organisation and hour (step 9), counted after authorization. */
export const INSTALLS_PER_ORG_HOUR = 10
/** Branch lists are read from GitHub at most once a minute per repository. */
export const BRANCH_CACHE_MS = 60_000
/** Most branches one list reads from GitHub (50 pages of 100). */
export const MAX_BRANCH_PAGES = 50
/** What `retryAfterSeconds` says when GitHub gave no time. */
const DEFAULT_RETRY_AFTER_SECONDS = 30

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const iso = (d: Date) => d.toISOString()

/** A token connection, as owners and admins see it (never the token). */
const relayState = (relay: RelayedCredential, now: number) => ({ name: relay.name, lastSeenAt: relay.lastSeenAt ? iso(relay.lastSeenAt) : null, problem: relayedProblem(relay, now) })

export function connectionJson(c: CredentialRow, now: number, isFull = false) {
  return {
    baseUrl: c.baseUrl,
    host: c.host,
    label: c.label,
    scopes: c.scopes,
    canPush: c.canPush,
    signIn: c.signIn,
    tenant: c.tenant,
    clientId: c.clientId,
    credentialState: c.state,
    tokenExpiresAt: c.tokenExpiresAt ? iso(c.tokenExpiresAt) : null,
    validatedAt: iso(c.validatedAt),
    rotatedAt: c.rotatedAt ? iso(c.rotatedAt) : null,
    lastError: c.lastError,
    webhook: c.webhook,
    ...(isFull ? { limitReached: true as const } : {}),
    ...(c.relay ? { relay: { ...relayState(c.relay, now), connectionId: c.relay.connectionId, source: c.relay.source, webhooks: c.relay.webhooks } } : {}),
  }
}

export function installationJson(i: InstallationRow, c: CredentialRow | null = null, now: number = Date.now(), isFull = false) {
  return {
    id: i.id,
    connection: c ? connectionJson(c, now, isFull) : null,
    provider: i.provider as GitProvider,
    accountLogin: i.accountLogin,
    accountType: i.accountType,
    repositorySelection: i.repositorySelection,
    suspended: i.suspendedAt !== null,
    createdAt: iso(i.createdAt),
  }
}

/** What a repository's row does not say: its host, push right and credential state (PLT-06). */
export interface RepositoryContext {
  githubHost: string
  installations: Map<string, InstallationRow>
  credentials: Map<string, CredentialRow>
  now: number
}

export async function repositoryContext(tx: Parameters<typeof listInstallations>[0], githubWebUrl: string, now: number = Date.now()): Promise<RepositoryContext> {
  const installations = new Map((await listInstallations(tx)).map((i) => [i.id, i]))
  const tokenIds = [...installations.values()].filter((i) => i.provider !== 'github').map((i) => i.id)
  return { githubHost: new URL(githubWebUrl).host, installations, credentials: await credentialsOf(tx, tokenIds), now }
}

export function repositoryJson(r: RepositoryRow, c: RepositoryContext) {
  const inst = c.installations.get(r.installationId)
  const cred = c.credentials.get(r.installationId)
  return {
    id: r.id,
    installationId: r.installationId,
    host: cred?.host ?? c.githubHost,
    canPush: r.canPush ?? cred?.canPush ?? inst?.permissions.contents === 'write',
    credentialState: cred ? cred.state : inst?.suspendedAt ? ('suspended' as const) : ('valid' as const),
    provider: r.provider as GitProvider,
    fullName: r.fullName,
    defaultBranch: r.defaultBranch,
    private: r.private,
    archived: r.archived,
    htmlUrl: r.htmlUrl,
    cloneUrl: r.cloneUrl,
    pushedAt: r.pushedAt ? iso(r.pushedAt) : null,
    syncedAt: iso(r.syncedAt),
    ...(cred?.relay ? { relay: relayState(cred.relay, c.now) } : {}),
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })

/** `<pushed_at ms | n>.<id>`, base64url. */
export function encodeRepositoryCursor(r: RepositoryRow): string {
  return Buffer.from(`${r.pushedAt ? r.pushedAt.getTime() : 'n'}.${r.id}`, 'utf8').toString('base64url')
}

export function decodeRepositoryCursor(cursor: string | undefined): { pushedAt: string | null; id: string } | undefined {
  if (cursor === undefined) return undefined
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^(n|\d{1,16})\.([0-9a-f-]{36})$/i.exec(text)
  if (!m || !UUID.test(m[2]!)) throw badCursor()
  return { pushedAt: m[1] === 'n' ? null : new Date(Number(m[1])).toISOString(), id: m[2]!.toLowerCase() }
}

function decodeBranchCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined
  const text = /^[A-Za-z0-9_-]{1,400}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  if (!text || text.length > 255) throw badCursor()
  return text
}

/**
 * 503 `unavailable` with `retryAfterSeconds` for GitHub errors that mean "not now"; 409 for a suspended or removed
 * installation; 404 or 400 for a refused token request; the error otherwise. PLT-15's `git-credentials` uses it too.
 */
export function githubUnavailable(err: unknown, now: number): never {
  if (isGitHubUnavailable(err)) {
    const retryAfter = err instanceof GitHubRateLimitError ? err.retryAfterSeconds(now) : DEFAULT_RETRY_AFTER_SECONDS
    throw new ApiError('unavailable', 'GitHub is not answering. Try again later.', { headers: { 'Retry-After': String(retryAfter) }, details: { reason: 'github_unavailable', retryAfterSeconds: retryAfter } })
  }
  if (err instanceof GitHubInstallationUnavailableError) {
    throw new ApiError('conflict', err.message, { details: { reason: err.reason === 'suspended' ? 'installation_suspended' : 'installation_removed' } })
  }
  if (err instanceof GitHubTokenRefusedError) {
    if (err.reason === 'installation_not_found' || err.reason === 'repository_not_in_installation') throw new ApiError('not_found')
    throw new ApiError('bad_request', err.message)
  }
  throw err
}

function actorOf(ctx: RequestContext) {
  return { userId: actingPerson(ctx), requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

/** Where an owner of the GitHub account uninstalls the App (detaching here does not uninstall it). */
export function uninstallUrl(webUrl: string, i: InstallationRow): string {
  return i.accountType === 'user'
    ? `${webUrl}/settings/installations/${encodeURIComponent(i.externalId)}`
    : `${webUrl}/organizations/${encodeURIComponent(i.accountLogin)}/settings/installations/${encodeURIComponent(i.externalId)}`
}

/** Where the token of a connection is revoked on its host (detaching here does not revoke it). */
export function tokenSettingsUrl(i: InstallationRow, c: CredentialRow): string {
  // behind a relay the credential is in the relay's file
  if (c.relay) return c.baseUrl
  // Azure DevOps: a person's own tokens, or the organisation's users, where the service principal is one
  if (i.provider === 'azure_devops') return c.signIn === 'token' ? `${c.baseUrl}/_usersSettings/tokens` : `${c.baseUrl}/_settings/users`
  if (i.provider === 'bitbucket') return tokensPageOf(placeOfConnection({ baseUrl: c.baseUrl, host: c.host, ...i }))
  if (i.provider !== 'gitlab') return c.baseUrl
  const ns = i.accountLogin.split('/').map(encodeURIComponent).join('/')
  return i.accountType === 'group' ? `${c.baseUrl}/groups/${ns}/-/settings/access_tokens` : `${c.baseUrl}/${ns}/-/settings/access_tokens`
}

export function gitHandlers(deps: AppDeps): {
  'git.install': HandlerDef<Routes['git.install']>
  'git.callback': HandlerDef<Routes['git.callback']>
  'git.installations.list': HandlerDef<Routes['git.installations.list']>
  'git.installations.detach': HandlerDef<Routes['git.installations.detach']>
  'webhooks.github': HandlerDef<Routes['webhooks.github']>
  'repositories.list': HandlerDef<Routes['repositories.list']>
  'repositories.branches.list': HandlerDef<Routes['repositories.branches.list']>
  'repositories.sync': HandlerDef<Routes['repositories.sync']>
} {
  const git = deps.git

  const rateLimited = (route: string, resetAt: number) => {
    const retryAfter = Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    return new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  return {
    'git.install': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 20, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { query }) {
        git.requireApp()
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        if (query.existing || query.teamAccount) {
          const [space] = await tx.named('git.install.space')<{ personal: boolean; owner: boolean }>`
            select personal, created_by = ${actor.userId} as owner from organizations where id = ${tx.orgId} and deleted_at is null`
          if (!space || (query.teamAccount ? space.personal : !space.personal || !space.owner)) throw new ApiError('forbidden')
        }
        const quota = await deps.rateLimitStore.hit(`git.install:${tx.orgId}`, INSTALLS_PER_ORG_HOUR, 3600)
        if (!quota.allowed) throw rateLimited('git.install', quota.resetAt)
        const url = await startInstall(git, tx, actor, query)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { url }
      },
    },

    'git.callback': {
      // The binder checks the session; the handler checks that the person started this install (their attempt).
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 20, windowSeconds: 600 },
      audit: null,
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        // PRQ-6: a state with an organisation in it is an account linked for commits in the person's name
        if (ctx.principal.kind === 'user' && PersonGit.isState(query.state)) {
          const end = await deps.personGit.finish(ctx.principal.userId, query, metaOf(ctx))
          if ('error' in end) ctx.log.warn('Git account link refused', { event: 'git.person_link_refused', provider: 'github', result: end.error, reason: end.reason })
          return { location: linkEndLocation(end) }
        }
        // BRN-4: a state of one of this person's GitHub account links is a link, anything else an install
        const linking = ctx.principal.kind === 'user' && (await isLinkCallback(git, ctx.principal.userId, query.state))
        const location = linking ? await completeLink(git, ctx, query) : await completeInstall(git, deps.authorizer, ctx, query)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { location }
      },
    },

    'git.installations.list': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const items = await listInstallations(tx)
        const creds = await credentialsOf(tx, items.filter((i) => i.provider !== 'github').map((i) => i.id))
        const full = await connectionsAtLimit(tx, [...creds.keys()])
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: items.map((i) => installationJson(i, creds.get(i.id) ?? null, deps.now(), full.has(i.id))) }
      },
    },

    'git.installations.detach': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const result = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const inst = await getInstallation(tx, params.id)
            if (!inst || inst.removedAt) throw new ApiError('not_found')
            if (body.confirm !== inst.accountLogin) {
              throw new ApiError('confirm_mismatch', inst.provider === 'github' ? 'Type the GitHub account name of the installation to confirm.' : 'Type the namespace or host of the connection to confirm.')
            }
            // PLT-06: a token connection's credential goes with it
            const credential = inst.provider === 'github' ? null : await credentialOf(tx, inst.id)
            const removed = await removeInstallation(tx, inst.id, new Date(deps.now()))
            // somebody else detached it at the same moment: one of the two did it
            if (!removed?.first) throw new ApiError('not_found')
            if (credential) await deleteCredential(tx, inst.id)
            // PRQ-6: with the last connection to a server, what people allowed there
            const people = await leaveServers(deps, tx, { type: 'user', id: actor.userId }, metaOf(ctx))
            if (removed.repositoryIds.length > 0) await enqueueRepositoriesRemoved(git, tx, inst.id, removed.removedAt, 'detached', actor.userId)
            await deps.auditSink.record(
              {
                action: 'git.installation.detached',
                orgId: tx.orgId,
                actor: { type: 'user', id: actor.userId },
                target: { type: 'git_installation', id: inst.id },
                outcome: 'success',
                details: { provider: inst.provider as GitProvider, external_id: inst.externalId, repositories_removed: removed.repositoryIds.length },
                requestId: actor.requestId,
                ip: actor.ip,
                userAgent: actor.userAgent,
              },
              tx,
            )
            return { inst, credential, people, repositoriesRemoved: removed.repositoryIds.length }
          },
          { userId: actor.userId, name: 'git.installation.detach' },
        )
        deps.personGit.giveAllBack(result.people)
        if (result.inst.provider === 'github') git.tokens?.forgetInstallation(result.inst.id)
        const url = result.credential ? tokenSettingsUrl(result.inst, result.credential) : uninstallUrl(git.github.webUrl, result.inst)
        return { uninstallUrl: url, repositoriesRemoved: result.repositoriesRemoved }
      },
    },

    'webhooks.github': {
      // Anyone may call it: the handler verifies GitHub's HMAC signature over the raw body before reading it.
      authz: async () => 'allow',
      rateLimit: { key: 'global', limit: 300, windowSeconds: 1, eachAddress: 30 },
      audit: { none: 'the github.webhook job audits what it changes' },
      async handle(ctx, { rawBody }) {
        // OPS-13: one installation's deliveries a minute, counted once the signature is good
        const overLimit = async (installation: string) =>
          !(await deps.rateLimitStore.hit(`webhooks.github:${installation}`, WEBHOOK_DELIVERIES_PER_INSTALLATION_MINUTE, 60)).allowed
        const result = await receiveWebhook(git, rawBody ?? new Uint8Array(), ctx.headers, ctx.log, overLimit)
        if (result.kind === 'refused') {
          if (result.outcome === 'signature_invalid') throw new ApiError('unauthenticated', result.message)
          throw new ApiError('bad_request', result.message)
        }
        return result.outcome === 'duplicate' ? new WithStatus(200, {}) : {}
      },
    },

    'repositories.list': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const after = decodeRepositoryCursor(query.cursor)
        // the pages that set something for a repository name every one, to whoever connects them
        const isWhole = query.whole === 'true' && memberAllows(ctx.org!.standing, 'git.installation.manage')
        const readable = isWhole ? null : await deps.rights.limitIn(tx, isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal))
        const list = () => listRepositories(tx, { limit: query.limit, readable, ...(query.query ? { query: query.query } : {}), ...(query.installationId ? { installationId: query.installationId } : {}), ...(after ? { after } : {}) })
        const rows = isWhole ? await showRepositoriesOf(tx, null, list) : await list()
        const page = rows.slice(0, query.limit)
        const more = rows.length > query.limit
        const c = await repositoryContext(tx, git.github.webUrl, deps.now())
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: page.map((r) => repositoryJson(r, c)), nextCursor: more && page.length > 0 ? encodeRepositoryCursor(page[page.length - 1]!) : null }
      },
    },

    'repositories.branches.list': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const repo = await deps.db.withOrg(params.orgId, (tx) => getRepository(tx, params.repositoryId), { name: 'git.branches.repository' })
        // an import is seen through its project only (DBR-1.2, RPO-17)
        if (!repo || repo.removedAt || repo.provider === 'import') throw new ApiError('not_found')
        const now = deps.now()
        let entry = git.branchCache.get(repo.id)
        if (repo.provider !== 'github' && (!entry || now - entry.at >= BRANCH_CACHE_MS)) {
          // PLT-06: GitLab's branches API, or the generic server's info/refs
          const branches = (await tokenBranches(deps.gitTokens, params.orgId, repo)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
          entry = { at: now, branches }
          git.branchCache.set(repo.id, entry)
          if (git.branchCache.size > 5000) git.branchCache.delete(git.branchCache.keys().next().value!)
        }
        if (!entry || now - entry.at >= BRANCH_CACHE_MS) {
          const { tokens } = git.requireApp()
          try {
            const token = await tokens.installationToken({ orgId: params.orgId, installationId: repo.installationId, repositoryIds: [repo.id], permissionSet: 'repository_read', purpose: 'platform', requestId: ctx.requestId })
            const [owner, name] = repo.fullName.split('/')
            const raw = await git.client.paginate<Array<{ name?: unknown; commit?: { sha?: unknown }; protected?: unknown }>, { name?: unknown; commit?: { sha?: unknown }; protected?: unknown }>(
              { endpoint: 'repos.branches', path: `/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(name!)}/branches`, query: { per_page: 100 }, auth: { kind: 'token', token: token.token }, rateLimitKey: repo.installationId },
              (page) => (Array.isArray(page) ? page : []),
              MAX_BRANCH_PAGES,
            )
            const branches = raw
              .filter((b) => typeof b.name === 'string' && b.name.length > 0 && b.name.length <= 255)
              .map((b) => ({ name: b.name as string, sha: typeof b.commit?.sha === 'string' ? b.commit.sha.slice(0, 64) : '', protected: b.protected === true }))
              .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
            entry = { at: now, branches }
            git.branchCache.set(repo.id, entry)
            if (git.branchCache.size > 5000) git.branchCache.delete(git.branchCache.keys().next().value!)
          } catch (err) {
            if (err instanceof GitHubNotFoundError) throw new ApiError('not_found')
            githubUnavailable(err, now)
          }
        }
        const prefix = query.query?.toLowerCase()
        const after = decodeBranchCursor(query.cursor)
        const matching = entry.branches.filter((b) => (!prefix || b.name.toLowerCase().startsWith(prefix)) && (after === undefined || b.name > after))
        const page = matching.slice(0, query.limit)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: page, nextCursor: matching.length > query.limit && page.length > 0 ? Buffer.from(page[page.length - 1]!.name, 'utf8').toString('base64url') : null }
      },
    },

    'repositories.sync': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'the sync job audits git.repositories.synced' },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        const all = await listInstallations(tx)
        const targets = body.installationId ? all.filter((i) => i.id === body.installationId) : all
        if (body.installationId && targets.length === 0) throw new ApiError('not_found')
        // GitHub's sync needs the App (and so does an organisation with nothing to sync, as before PLT-06)
        if (targets.length === 0 || targets.some((i) => i.provider === 'github')) git.requireApp()
        const usable = targets.filter((i) => !i.suspendedAt)
        if (body.installationId && usable.length === 0) throw new ApiError('conflict', 'The installation is suspended on GitHub.', { details: { reason: 'installation_suspended' } })
        const queued: string[] = []
        let soonest = Number.POSITIVE_INFINITY
        const at = new Date(deps.now())
        for (const inst of usable) {
          const slot = await claimSyncRequest(tx, inst.id, at, REPOSITORY_SYNC_MIN_SECONDS)
          if (!slot.claimed) {
            soonest = Math.min(soonest, slot.retryAt.getTime())
            continue
          }
          // PLT-06: token connections have their own sync job
          if (inst.provider === 'github') await enqueueSync(git, tx.orgId, inst.id, 'api', `${at.getTime()}:${ctx.requestId}`, tx)
          else await enqueueTokenSync(git.queue, tx, inst.id, `api:${at.getTime()}:${ctx.requestId}`)
          queued.push(inst.id)
        }
        if (queued.length === 0 && Number.isFinite(soonest)) throw rateLimited('repositories.sync', soonest)
        return { installations: queued }
      },
    },
  }
}
