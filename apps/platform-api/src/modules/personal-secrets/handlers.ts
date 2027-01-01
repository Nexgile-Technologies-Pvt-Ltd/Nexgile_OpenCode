/**
 * The routes of people's own secrets (CTL-8; schemas: `@nexgile/platform-client` schemas/personal-secrets.ts and internal/personal-secrets.ts), behind
 * `cloud.personal_secrets`.
 *
 * GET    /api/v1/orgs/:orgId/me/secrets               me.secrets.list           org.read, and only one's own
 * PUT    /api/v1/orgs/:orgId/me/secrets/:name         me.secrets.put            org.read, only one's own, and a right for work in workspaces (service.ts)
 * DELETE /api/v1/orgs/:orgId/me/secrets/:name         me.secrets.delete         org.read, and only one's own: also of somebody who may not work any more
 * GET    /api/v1/orgs/:orgId/personal-secrets         personalSecrets.list      secret.org.read
 * DELETE /api/v1/orgs/:orgId/personal-secrets/:id     personalSecrets.end       secret.org.manage
 * GET    /api/v1/orgs/:orgId/personal-secret-rules    personalSecrets.rules     secret.org.read
 * PUT    /api/v1/orgs/:orgId/personal-secret-rules    personalSecrets.setRules  secret.org.manage
 * POST   /internal/v1/runner/personal-secrets         runner.personalSecrets    a runner's session token
 */
import type { PERSONAL_SECRET_ROUTES, ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef, Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { ruleActorOf } from '../rule-sets/handlers.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { secretsForPerson } from './delivery.ts'
import { deleteMine, endOne, listOfAll, mySecrets, type PersonalSecretsEnv, putMine, setRules } from './service.ts'
import { rulesOf } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_AUDIT = { none: 'the handler writes personal_secret.created, personal_secret.changed, personal_secret.deleted or personal_secret.rules_changed in the transaction of the change' }
const MINE = { action: 'org.read', orgFrom: 'params.orgId' } as const
const SEES = { action: 'secret.org.read', orgFrom: 'params.orgId' } as const
const MANAGES = { action: 'secret.org.manage', orgFrom: 'params.orgId' } as const

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

export function personalSecretHandlers(deps: AppDeps): Handlers<typeof PERSONAL_SECRET_ROUTES> & { 'runner.personalSecrets': HandlerDef<(typeof ROUTES)['runner.personalSecrets']> } {
  const env: PersonalSecretsEnv = {
    audit: deps.auditSink,
    now: deps.now,
    encryptForOrg: (tx, c, plaintext) => deps.keys.encryptForOrg(tx, c, plaintext),
    decryptForOrg: (tx, c, value) => deps.keys.decryptForOrg(tx, c, value),
  }
  return {
    'me.secrets.list': {
      authz: MINE,
      rateLimit: READS,
      audit: null,
      handle(ctx) {
        noStore(ctx)
        return mySecrets(env, orgScope(ctx).tx, ruleActorOf(ctx).userId)
      },
    },
    'me.secrets.put': {
      authz: MINE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, body }) {
        noStore(ctx)
        return { secret: await putMine(env, orgScope(ctx).tx, ruleActorOf(ctx), params.name, body) }
      },
    },
    'me.secrets.delete': {
      authz: MINE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params }) {
        await deleteMine(env, orgScope(ctx).tx, ruleActorOf(ctx), params.name)
        return undefined
      },
    },
    'personalSecrets.list': {
      authz: SEES,
      rateLimit: READS,
      audit: null,
      handle(ctx, { query }) {
        noStore(ctx)
        return listOfAll(env, orgScope(ctx).tx, query)
      },
    },
    'personalSecrets.end': {
      authz: MANAGES,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params }) {
        await endOne(env, orgScope(ctx).tx, ruleActorOf(ctx), params.secretId)
        return undefined
      },
    },
    'personalSecrets.rules': { authz: SEES, rateLimit: READS, audit: null, handle: (ctx) => rulesOf(orgScope(ctx).tx) },
    'personalSecrets.setRules': { authz: MANAGES, rateLimit: WRITES, audit: OWN_AUDIT, handle: (ctx, { body }) => setRules(env, orgScope(ctx).tx, ruleActorOf(ctx), body) },
    'runner.personalSecrets': {
      authz: runnerRoute,
      // each turn and each terminal of a person asks once, and all of them again after a change
      rateLimit: { key: 'runner', limit: 3_600, windowSeconds: 3600 },
      audit: { none: 'the handler writes personal_secret.delivered when a runner gets other secrets of a person than before' },
      handle(ctx, { body }) {
        noStore(ctx)
        const { orgId, homeWorkspaceId, workspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        return deps.db.withOrg(orgId, (tx) => secretsForPerson(env, tx, { orgId, homeWorkspaceId, workspaceId, runnerInstanceId }, body.person, ctx.requestId), { name: 'personal_secrets.runner' })
      },
    },
  }
}
