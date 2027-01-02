/**
 * The routes of GitLab, generic, Azure DevOps and Bitbucket connections (PLT-06 step 7, RPO-3.1, RPO-4; schemas in `@nexgile/platform-client`'s
 * `git-connections.ts`), for owners and admins (`git.installation.manage`):
 *
 * POST   /api/v1/orgs/:orgId/git/connections                                              git.connections.create
 * GET    /api/v1/orgs/:orgId/git/relays                                                   git.relays.list
 * PUT    /api/v1/orgs/:orgId/git/connections/:installationId/token                        git.connections.rotate
 * POST   /api/v1/orgs/:orgId/git/connections/:installationId/repositories                 git.connections.repositories.add
 * DELETE /api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId   git.connections.repositories.remove
 * POST   /api/v1/orgs/:orgId/git/connections/:installationId/webhook                      git.connections.webhook
 * POST   /api/v1/webhooks/gitlab/:installationId                                          webhooks.gitlab (GitLab, signed)
 * POST   /api/v1/webhooks/azure-devops/:installationId                                    webhooks.azure_devops (Azure DevOps, with a password)
 * POST   /api/v1/webhooks/bitbucket/:installationId                                       webhooks.bitbucket (Bitbucket, signed)
 *
 * Create, rotate and add call the host, so they authorize in a transaction of their own and do the rest in
 * `connections.ts`, which validates before it stores anything. Create and rotate are counted per organisation (10 an
 * hour each) once authorized, refused tokens included, so the routes cannot be used to try tokens or probe hosts.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { actingPerson } from '../../http/acting.ts'
import { WithStatus, type HandlerDef, type RouteInput } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { packEncrypted } from '../../notifications/email-data.ts'
import { requireAzure } from './azure-devops/connection.ts'
import { AZURE_WEBHOOK_USER, AZURE_WEBHOOKS } from './azure-devops/webhooks.ts'
import { requireBitbucket } from './bitbucket/connection.ts'
import { BITBUCKET_WEBHOOKS } from './bitbucket/webhooks.ts'
import { addRepositories, connectionOf, createConnection, createRelayedConnection, removeRepository, rotateToken, type Caller, type ConnectionResult } from './connections.ts'
import { newSecretToken, parseSigningToken, secretTokenHash } from './gitlab-webhook-signature.ts'
import { GITLAB_WEBHOOKS_PER_CONNECTION_SECOND, receiveGitLabWebhook, type GitLabReceiveResult } from './gitlab-webhooks.ts'
import { getInstallation, repositoriesByIds } from './github/store.ts'
import { enqueueRepositoriesRemoved } from './github/sync.ts'
import { installationJson, repositoryContext, repositoryJson } from './handlers.ts'
import { receiveHostWebhook, type HostReceiveResult, type WebhookHost } from './host-webhooks.ts'
import { gitRelaysOf, requireGitRelay } from './relay-connection.ts'
import { enqueueTokenSync } from './token-jobs.ts'
import { credentialOf, setWebhookSecret, WEBHOOK_KEY_LABEL } from './token-store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the git module writes its own audit rows (git.connection.*) in the transaction of each change'

/** Creates and token rotations per organisation and hour (step 7), each counted after authorization. */
export const CONNECTION_CREATES_PER_ORG_HOUR = 10
export const TOKEN_ROTATIONS_PER_ORG_HOUR = 10
/** Additions of clone URLs per organisation and hour (each probes up to 50 repositories on the host). */
export const REPOSITORY_ADDS_PER_ORG_HOUR = 30
/** Webhook setups per organisation and hour (step 7). */
export const WEBHOOK_SETUPS_PER_ORG_HOUR = 10

const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

function callerOf(ctx: RequestContext, orgId: string): Caller {
  return { orgId, userId: actingPerson(ctx), ip: ctx.clientIp, requestId: ctx.requestId }
}

/** What a host gets for a delivery: 202, 200 for one that was here before, 401 or 400. */
function webhookAnswer(result: GitLabReceiveResult | HostReceiveResult) {
  if (result.kind === 'refused') throw new ApiError(result.status === 401 ? 'unauthenticated' : 'bad_request', result.message)
  return result.kind === 'stored' && result.outcome === 'duplicate' ? new WithStatus(200, {}) : {}
}

export function gitConnectionHandlers(deps: AppDeps): {
  'git.connections.create': HandlerDef<Routes['git.connections.create']>
  'git.relays.list': HandlerDef<Routes['git.relays.list']>
  'git.connections.rotate': HandlerDef<Routes['git.connections.rotate']>
  'git.connections.repositories.add': HandlerDef<Routes['git.connections.repositories.add']>
  'git.connections.repositories.remove': HandlerDef<Routes['git.connections.repositories.remove']>
  'git.connections.webhook': HandlerDef<Routes['git.connections.webhook']>
  'webhooks.gitlab': HandlerDef<Routes['webhooks.gitlab']>
  'webhooks.azure_devops': HandlerDef<Routes['webhooks.azure_devops']>
  'webhooks.bitbucket': HandlerDef<Routes['webhooks.bitbucket']>
} {
  const quota = async (route: string, orgId: string, limit: number) => {
    const hit = await deps.rateLimitStore.hit(`${route}:${orgId}`, limit, 3600)
    if (hit.allowed) return
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  /** The connection, the repositories of the result and the warnings, as the routes answer them. */
  const answer = (orgId: string, result: ConnectionResult) =>
    deps.db.withOrg(
      orgId,
      async (tx) => {
        if (result.unfinished) await enqueueTokenSync(deps.git.queue, tx, result.installationId, `connected:${deps.now()}`)
        const installation = await getInstallation(tx, result.installationId)
        const credential = await credentialOf(tx, result.installationId)
        if (!installation || !credential) throw new ApiError('not_found')
        const context = await repositoryContext(tx, deps.git.github.webUrl, deps.now())
        const repositories = (await repositoriesByIds(tx, result.repositoryIds)).filter((r) => !r.removedAt).sort((a, b) => (a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0))
        return { installation: installationJson(installation, credential, deps.now()), repositories: repositories.map((r) => repositoryJson(r, context)), warnings: result.warnings, ...(result.repositoriesRemoved ? { repositoriesRemoved: result.repositoriesRemoved } : {}) }
      },
      { name: 'git_tokens.answer' },
    )

  /** One `git.webhook.rejected` row per connection and minute, however many refusals. */
  const mayAuditRejection = async (id: string) => (await deps.rateLimitStore.hit(`git.webhook.rejected:${id}:${Math.floor(deps.now() / 60_000)}`, 1, 60)).allowed

  const hostWebhook = (host: WebhookHost) => ({
    authz: async () => 'allow' as const,
    rateLimit: { key: 'global', limit: 300, windowSeconds: 1, eachAddress: 30 } as const,
    audit: { none: `the ${host.job} job publishes what it accepts; refusals are audited git.webhook.rejected by the handler` },
    async handle(ctx: RequestContext, { params, bodyStream }: Pick<RouteInput<Routes['webhooks.azure_devops']>, 'params' | 'bodyStream'>) {
      return webhookAnswer(
        await receiveHostWebhook(host, {
          deps: deps.gitTokens,
          queue: deps.git.queue,
          installationId: params.installationId,
          headers: ctx.headers,
          // the route's limit cuts the stream off with 413, before anything is stored
          body: async () => new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()),
          log: ctx.log,
          overLimit: async (id) => !(await deps.rateLimitStore.hit(`webhooks.${host.provider}:${id}`, host.perConnectionSecond, 1)).allowed,
          mayAuditRejection,
        }),
      )
    },
  })

  return {
    'git.connections.create': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = callerOf(ctx, params.orgId)
        await quota('git.connections.create', params.orgId, CONNECTION_CREATES_PER_ORG_HOUR)
        const result = body.provider === 'relay' ? await createRelayedConnection(deps.gitTokens, caller, body) : await createConnection(deps.gitTokens, caller, body.provider === 'azure_devops' || body.provider === 'bitbucket' ? body : {
          provider: body.provider,
          baseUrl: body.baseUrl,
          token: body.token,
          label: body.label,
          ...(body.username !== undefined ? { username: body.username } : {}),
          ...(body.cloneUrls ? { cloneUrls: body.cloneUrls } : {}),
        })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer(params.orgId, result)
      },
    },

    'git.relays.list': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: null,
      async handle(ctx, { params }) {
        requireGitRelay(deps.gitTokens.relay, params.orgId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: await gitRelaysOf(orgScope(ctx).tx, deps.now()) }
      },
    },

    'git.connections.rotate': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = callerOf(ctx, params.orgId)
        await quota('git.connections.rotate', params.orgId, TOKEN_ROTATIONS_PER_ORG_HOUR)
        const result = await rotateToken(deps.gitTokens, caller, params.installationId, body, {
          onRemoved: (tx, removedAt) => enqueueRepositoriesRemoved(deps.git, tx, params.installationId, removedAt, 'sync', caller.userId),
        })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer(params.orgId, result)
      },
    },

    'git.connections.repositories.add': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const caller = callerOf(ctx, params.orgId)
        await quota('git.connections.repositories.add', params.orgId, REPOSITORY_ADDS_PER_ORG_HOUR)
        const result = await addRepositories(deps.gitTokens, caller, params.installationId, body.cloneUrls)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer(params.orgId, result)
      },
    },

    'git.connections.repositories.remove': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const caller = callerOf(ctx, params.orgId)
        const at = new Date(deps.now())
        const removed = await removeRepository(tx, { ...deps.gitTokens, now: () => at.getTime() }, caller, params.installationId, params.repositoryId)
        // PLT-05's hook takes the repository out of the workspaces that use it
        if (removed.length > 0) await enqueueRepositoriesRemoved(deps.git, tx, params.installationId, at, 'removed_from_installation', caller.userId)
        return undefined
      },
    },

    'git.connections.webhook': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const caller = callerOf(ctx, params.orgId)
        await quota('git.connections.webhook', params.orgId, WEBHOOK_SETUPS_PER_ORG_HOUR)
        const { installation, credential } = await connectionOf(tx, params.installationId, { lock: true })
        const { provider } = installation
        if (credential.relay) throw new ApiError('conflict', 'The relay in the network of this server takes its webhooks.', { details: { reason: 'relayed' } })
        if (provider !== 'gitlab' && provider !== 'azure_devops' && provider !== 'bitbucket') throw new ApiError('conflict', 'Webhooks are for connections to GitLab, Azure DevOps and Bitbucket.', { details: { reason: 'not_gitlab' } })
        if (provider === 'azure_devops') requireAzure(deps.gitTokens, params.orgId)
        if (provider === 'bitbucket') requireBitbucket(deps.gitTokens, params.orgId)
        const keepKey = async (key: Uint8Array) => {
          const encrypted = packEncrypted(await deps.gitTokens.encryptForOrg(tx, { label: WEBHOOK_KEY_LABEL, id: installation.id }, key))
          key.fill(0)
          await setWebhookSecret(tx, installation.id, { signingKeyEncrypted: encrypted })
        }
        let secretToken: string | undefined
        if (body.signingToken !== undefined) {
          if (provider !== 'gitlab') throw new ApiError('validation_failed', undefined, { details: [{ path: 'signingToken', message: `is for GitLab: ${provider === 'bitbucket' ? 'Bitbucket takes a secret that is made here' : 'Azure DevOps signs nothing'}` }] })
          const key = parseSigningToken(body.signingToken)
          if (!key) throw new ApiError('validation_failed', undefined, { details: [{ path: 'signingToken', message: 'is not a GitLab signing token (whsec_ and the base64 of 16 to 128 bytes)' }] })
          await keepKey(key)
        } else {
          secretToken = newSecretToken()
          // Bitbucket sends a signature that is made with it, so the secret itself is needed to check one
          if (provider === 'bitbucket') await keepKey(new TextEncoder().encode(secretToken))
          else await setWebhookSecret(tx, installation.id, { secretHash: secretTokenHash(secretToken) })
        }
        await deps.auditSink.record(
          {
            action: 'git.connection.webhook_enabled',
            orgId: tx.orgId,
            actor: { type: 'user', id: caller.userId },
            target: { type: 'git_installation', id: installation.id },
            outcome: 'success',
            details: { provider, host: credential.host, method: secretToken === undefined || provider === 'bitbucket' ? 'signing_token' : 'secret_token', replaced: credential.webhook },
            ip: caller.ip,
            requestId: caller.requestId,
          },
          tx,
        )
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const url = `${deps.config.publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/${provider.replace('_', '-')}/${installation.id}`
        return { url, ...(secretToken !== undefined ? { secretToken } : {}), ...(provider === 'azure_devops' ? { username: AZURE_WEBHOOK_USER } : {}) }
      },
    },

    'webhooks.gitlab': {
      // Anyone may call it: the handler checks the signing token's signature or the secret token before reading the body.
      authz: async () => 'allow',
      rateLimit: { key: 'global', limit: 300, windowSeconds: 1, eachAddress: 30 },
      audit: { none: 'the gitlab.webhook job publishes what it accepts; refusals are audited git.webhook.rejected by the handler' },
      async handle(ctx, { params, bodyStream }) {
        // the route's limit cuts the stream off with 413 past 1 MiB, before anything is stored
        const rawBody = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        const result = await receiveGitLabWebhook({
          deps: deps.gitTokens,
          queue: deps.git.queue,
          installationId: params.installationId,
          rawBody,
          headers: ctx.headers,
          log: ctx.log,
          overLimit: async (id) => !(await deps.rateLimitStore.hit(`webhooks.gitlab:${id}`, GITLAB_WEBHOOKS_PER_CONNECTION_SECOND, 1)).allowed,
          mayAuditRejection,
        })
        return webhookAnswer(result)
      },
    },

    // Anyone may call it: the handler checks the password before it reads the body.
    'webhooks.azure_devops': hostWebhook(AZURE_WEBHOOKS),
    // Anyone may call it: the handler checks the signature of the body before it reads what it says.
    'webhooks.bitbucket': hostWebhook(BITBUCKET_WEBHOOKS),
  }
}
