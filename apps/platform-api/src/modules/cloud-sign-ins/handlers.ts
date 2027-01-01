/**
 * The routes of the sign-in to a cloud account without a saved key (MCH-13; schemas: `@nexgile/platform-client` schemas/cloud-sign-ins.ts and
 * internal/cloud-sign-ins.ts; rules: service.ts and tokens.ts), behind `cloud.identity_tokens`.
 *
 * GET    /.well-known/openid-configuration                        identity.configuration   public; 404 while the switch is off for everybody
 * GET    /.well-known/jwks.json                                   identity.keys            public; 404 while the switch is off for everybody
 * GET    /api/v1/orgs/:orgId/cloud-sign-ins                       cloudSignIns.list        secret.org.read
 * POST   /api/v1/orgs/:orgId/cloud-sign-ins                       cloudSignIns.create      secret.org.manage
 * PUT    /api/v1/orgs/:orgId/cloud-sign-ins/:signInId             cloudSignIns.update      secret.org.manage
 * DELETE /api/v1/orgs/:orgId/cloud-sign-ins/:signInId             cloudSignIns.delete      secret.org.manage
 * POST   /api/v1/orgs/:orgId/cloud-sign-ins/:signInId/check       cloudSignIns.check       secret.org.manage
 * POST   /internal/v1/runner/identity-tokens                      runner.identityTokens    a runner's session token
 */
import { CLOUD_SIGN_IN_LIMITS, type ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { ruleActorOf } from '../rule-sets/handlers.ts'
import { anyKeyInUse, CUSTOMER_KEYS_FLAG } from '../customer-keys/switch.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { checkSignIn, isPublicIssuer } from './check.ts'
import { fixIdentityName, identityName } from './names.ts'
import { audienceSaid, createSignIn, record, removeSignIn, signInOf, type SignInsEnv, updateSignIn } from './service.ts'
import { listSignIns, nameOf } from './store.ts'
import { IDENTITY_FLAG, identityOn } from './switch.ts'
import { identityConfiguration, identityIssuer, tokensForRunner } from './tokens.ts'

type Routes = typeof ROUTES
type Ids = 'identity.configuration' | 'identity.keys' | 'cloudSignIns.list' | 'cloudSignIns.create' | 'cloudSignIns.update' | 'cloudSignIns.delete' | 'cloudSignIns.check' | 'runner.identityTokens'

/** A cloud keeps the two documents for a while of its own accord; a new key is in them three days before it signs (`IDENTITY_PUBLISH_AHEAD_MS`). */
const DOCUMENT_CACHE_CONTROL = 'public, max-age=3600'
const DOCUMENTS: RateLimitRule = { key: 'ip', limit: 600, windowSeconds: 60 }
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const CHECKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const OWN_AUDIT = { none: 'the handler writes cloud_sign_in.created, cloud_sign_in.changed, cloud_sign_in.deleted or cloud_sign_in.checked in the transaction of the change' }

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

export function cloudSignInHandlers(deps: AppDeps): Pick<{ [K in keyof Routes]: HandlerDef<Routes[K]> }, Ids> {
  const env: SignInsEnv = { audit: deps.auditSink, now: deps.now }
  const ownKeys = anyKeyInUse(deps)
  /** Nobody here uses it: the address says nothing. The caller is no organisation, so no switch of one can answer. */
  const document = async (ctx: RequestContext) => {
    // CTL-9: an organisation's own key is opened with a sign-in of the same kind; one that is in use has to work whatever the switches say
    if (!deps.flags.isOpenForAnybody(IDENTITY_FLAG) && !deps.flags.isOpenForAnybody(CUSTOMER_KEYS_FLAG) && !(await ownKeys())) throw new ApiError('not_found')
    ctx.responseHeaders.set('Cache-Control', DOCUMENT_CACHE_CONTROL)
  }
  return {
    'identity.configuration': {
      authz: { public: 'OpenID Connect Discovery: a customer\'s cloud reads where the public keys are' },
      rateLimit: DOCUMENTS,
      audit: null,
      async handle(ctx) {
        await document(ctx)
        return identityConfiguration(identityIssuer(deps.config))
      },
    },
    'identity.keys': {
      authz: { public: 'public keys, with which a customer\'s cloud checks a token' },
      rateLimit: DOCUMENTS,
      audit: null,
      async handle(ctx) {
        await document(ctx)
        // somebody who sets their cloud up before the first token was made finds the key already
        await deps.keys.identity.ready()
        return deps.keys.identity.jwks()
      },
    },
    'cloudSignIns.list': {
      authz: { action: 'secret.org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const issuer = identityIssuer(deps.config)
        return { issuer, isPublic: isPublicIssuer(issuer), organization: await identityName(tx), items: await listSignIns(tx, deps.now()), limit: CLOUD_SIGN_IN_LIMITS.signIns }
      },
    },
    'cloudSignIns.create': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { body, params }) {
        noStore(ctx)
        // from here on the name may stand in the rules of a cloud
        await fixIdentityName(deps.db, params.orgId)
        await deps.keys.identity.ready()
        return deps.db.withOrg(params.orgId, (tx) => createSignIn(env, tx, ruleActorOf(ctx), body), { name: 'cloud_sign_ins.create' })
      },
    },
    'cloudSignIns.update': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return updateSignIn(env, orgScope(ctx).tx, ruleActorOf(ctx), params.signInId, body)
      },
    },
    'cloudSignIns.delete': {
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, query }) {
        await removeSignIn(env, orgScope(ctx).tx, ruleActorOf(ctx), params.signInId, query.expectedVersion)
        return undefined
      },
    },
    'cloudSignIns.check': {
      // the cloud can take ten seconds to answer, and nothing in the database waits for it
      authz: { action: 'secret.org.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: CHECKS,
      audit: OWN_AUDIT,
      async handle(ctx, { params, body }) {
        noStore(ctx)
        const actor = ruleActorOf(ctx)
        const { orgId } = params
        const { signIn, name } = await deps.db.withOrg(orgId, async (tx) => ({ signIn: await signInOf(tx, params.signInId, deps.now()), name: await nameOf(tx, actor.userId) }), { name: 'cloud_sign_ins.check' })
        const fetchRules = deps.knowledgeConnections.fetchRules
        const checked = await checkSignIn({ db: deps.db, now: deps.now, config: deps.config, keys: deps.keys, fetchRules }, orgId, signIn, { repositoryId: body.repositoryId, person: { id: actor.userId, name } })
        await deps.db.withOrg(orgId, (tx) => record(env, tx, actor, 'cloud_sign_in.checked', signIn.id, { sign_in: signIn.name, cloud: signIn.settings.cloud, result: checked.result, subject: checked.claims.sub, audience: audienceSaid(checked.claims.aud) }), { name: 'cloud_sign_ins.checked' })
        return checked
      },
    },
    'runner.identityTokens': {
      authz: runnerRoute,
      // each thread asks at half of a token's life, at most every two and a half minutes
      rateLimit: { key: 'runner', limit: 3_600, windowSeconds: 3600 },
      audit: { none: 'the handler writes cloud_sign_in.used when a thread gets its first token of a sign-in, or one that says something else' },
      async handle(ctx, { body }) {
        noStore(ctx)
        const { orgId, homeWorkspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        // the switch is off: the runner takes its tokens away, as the heartbeat says to it
        if (!identityOn(orgId)) throw new ApiError('not_found')
        return tokensForRunner(deps, { orgId, homeWorkspaceId, runnerInstanceId }, body, ctx.requestId)
      },
    },
  }
}
