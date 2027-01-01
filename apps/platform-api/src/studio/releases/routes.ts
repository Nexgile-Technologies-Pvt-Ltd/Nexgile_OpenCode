/**
 * The routes of releases (STU-8, `STUDIO_RELEASE_ROUTES`; docs/agents/studio-releases.md). Every member sees them. Owners, Admins and Editors
 * ask for one. Owners, Admins and Studio approvers approve and sign, after they signed in again. Owners and Admins
 * take back.
 */
import { STUDIO_RELEASE_LIMITS as L, type STUDIO_RELEASE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireRecentAuth } from '../../modules/identity/recent-auth.ts'
import { viewerOf } from '../../company-map/viewer.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import { studioEnv } from '../env.ts'
import { judgesPrograms } from '../judges/on.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import type { ReleaseEnv } from './env.ts'
import { setKey, signingOf, updateSigning } from './keys.ts'
import { allow, approve, askFor, detailsOf, fileOfRelease, keepReport, pageOf, refuse, releasesOf, sign, signAgain, statementToSign, takeBack, withdraw, type ReleaseActor } from './service.ts'
import { runTests, stopTests } from './test-runs.ts'

/** Each of them checks the whole package. */
const PAGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'studio.release.approve', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.release.*, studio.test_report.* or studio.signing.* audit row in the transaction of the change (none when nothing changed)' } as const
const ORDER_ROWS = { none: 'writes its own studio.runtime.ordered or studio.runtime.order_stopped audit row in the transaction of the change (none when nothing changed)' } as const

const GZIP = 'application/gzip'

export const releaseEnvOf = (deps: AppDeps): ReleaseEnv => ({
  ...studioEnv(deps), notifier: deps.notifier, namesOwners: (orgId) => deps.flags.holds('studio.gaps.lib', { orgId }),
  signsAgain: (orgId) => deps.flags.isEnabled('studio.gaps.cnx', { orgId }), saysHowBad: (orgId) => deps.flags.holds('studio.gaps.qua', { orgId }),
  triesPrograms: (orgId) => judgesPrograms(deps.flags, { orgId }),
  asksKnownAnswers: (orgId) => deps.flags.holds('studio.gaps.dat', { orgId }),
  encryptForOrg: (tx, c, plaintext) => deps.keys.encryptForOrg(tx, c, plaintext), decryptForOrg: (tx, c, value) => deps.keys.decryptForOrg(tx, c, value),
})

export function studioReleaseHandlers(deps: AppDeps): Handlers<typeof STUDIO_RELEASE_ROUTES> {
  const env = releaseEnvOf(deps)
  const who = (ctx: RequestContext): ReleaseActor => ({ ...actorOf(ctx), ...standingIn(ctx) })
  /** A step that lets something out: the person at the keyboard has to be the one who signed in. */
  const lately = (ctx: RequestContext): void => requireRecentAuth(ctx, L.recentMinutes * 60)

  return {
    'studio.releases.page': { authz: VIEW, rateLimit: PAGES, audit: null, handle: (ctx, { params }) => pageOf(env, orgScope(ctx).tx, who(ctx), params.projectId) },
    'studio.releases.list': { authz: VIEW, rateLimit: PAGES, audit: null, handle: (ctx, { params, query }) => releasesOf(orgScope(ctx).tx, params.projectId, query.before ?? null, query.limit) },
    'studio.releases.ask': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => askFor(env, orgScope(ctx).tx, who(ctx), params.projectId, body) },
    'studio.releases.get': { authz: VIEW, rateLimit: PAGES, audit: null, handle: (ctx, { params }) => detailsOf(env, orgScope(ctx).tx, who(ctx), viewerOf(ctx), params.projectId, params.releaseId) },
    'studio.releases.signAgain': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        if (!env.signsAgain(params.orgId)) throw new ApiError('feature_disabled', 'A release cannot be signed again for now.', { details: { flag: 'studio.gaps.cnx' } })
        return signAgain(env, orgScope(ctx).tx, who(ctx), params.projectId, params.releaseId, body)
      },
    },
    'studio.releases.approve': {
      authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        lately(ctx)
        return approve(env, orgScope(ctx).tx, who(ctx), params.projectId, params.releaseId, body)
      },
    },
    'studio.releases.refuse': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => refuse(env, orgScope(ctx).tx, who(ctx), params.projectId, params.releaseId, body.words) },
    'studio.releases.withdraw': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => withdraw(env, orgScope(ctx).tx, who(ctx), params.projectId, params.releaseId) },
    'studio.releases.statement': { authz: MANAGE, rateLimit: PAGES, audit: null, handle: (ctx, { params }) => statementToSign(orgScope(ctx).tx, params.projectId, params.releaseId) },
    'studio.releases.sign': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        lately(ctx)
        return sign(env, orgScope(ctx).tx, who(ctx), params.projectId, params.releaseId, body)
      },
    },
    // without a new sign-in: whoever takes a release back is in a hurry
    'studio.releases.takeBack': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeBack(env, orgScope(ctx).tx, who(ctx), params.projectId, params.releaseId, body.words) },
    'studio.releases.file': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: PAGES, audit: null,
      async handle(ctx, { params }) {
        const { name, archive } = await deps.db.withOrg(params.orgId, (tx) => fileOfRelease(tx, params.projectId, params.releaseId), { name: 'studio.releases.file' })
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(name))
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body: new Response(archive as Uint8Array<ArrayBuffer>).body!, contentType: GZIP }
      },
    },
    'studio.releases.addReport': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => keepReport(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, { bytes: new Uint8Array(Buffer.from(body.content, 'base64')), source: 'file' }),
    },
    'studio.releases.runTests': { authz: EDIT, rateLimit: CHANGES, audit: ORDER_ROWS, handle: (ctx, { params, body }) => runTests(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.releases.stopTests': { authz: EDIT, rateLimit: CHANGES, audit: ORDER_ROWS, handle: (ctx, { params }) => stopTests(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.testRunId) },
    'studio.releases.allow': {
      authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        lately(ctx)
        return allow(env, orgScope(ctx).tx, who(ctx), params.projectId, params.reportId, body)
      },
    },
    'studio.signing.get': { authz: VIEW, rateLimit: PAGES, audit: null, handle: (ctx) => signingOf(orgScope(ctx).tx, memberAllows(orgScope(ctx).standing, 'studio.runtime.manage')) },
    'studio.signing.setKey': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { body }) {
        lately(ctx)
        return setKey(env, orgScope(ctx).tx, actorOf(ctx), body)
      },
    },
    'studio.signing.update': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => updateSigning(env, orgScope(ctx).tx, actorOf(ctx), body.reportDays) },
  }
}
