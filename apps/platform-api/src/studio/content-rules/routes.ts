/**
 * The routes of the organisation's content rules (SAF-1, `STUDIO_CONTENT_RULES_ROUTES`; docs/agents/content-rules.md), behind the switch
 * `studio.gaps.saf`. Every member reads them; whoever only reads does not see the words of a list that is marked as secret. Owners and Admins
 * write. Owners, Admins and Studio approvers approve, after they signed in again, and never what they wrote themselves. The page to try the rules and the
 * examples that must stay right (SAF-2) are in try-routes.ts.
 */
import { STUDIO_CONTENT_RULES_LIMITS as L, type STUDIO_CONTENT_RULES_ROUTES, type STUDIO_RULE_TRY_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { requireRecentAuth } from '../../modules/identity/recent-auth.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import { releaseEnvOf } from '../releases/routes.ts'
import { rulesActor as who } from './env.ts'
import { askFor, discard, fileOf, goBack, pageOf, refuse, save, sign, statementOf, versionOf, versionsOf, withdraw } from './service.ts'
import { approveWithExamples, studioRuleTryHandlers } from './try-routes.ts'
import { sharedFinder, TextChecks } from './text-checks.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'studio.release.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.rules.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioContentRulesHandlers(deps: AppDeps): Handlers<typeof STUDIO_CONTENT_RULES_ROUTES & typeof STUDIO_RULE_TRY_ROUTES> {
  const env = releaseEnvOf(deps)
  const checks = new TextChecks(() => deps.meaningFinder ?? sharedFinder())
  /** What every agent of the company has to follow: the person at the keyboard has to be the one who signed in. */
  const lately = (ctx: RequestContext): void => requireRecentAuth(ctx, L.recentMinutes * 60)

  return {
    ...studioRuleTryHandlers(deps, env, checks),
    'studio.contentRules.page': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => pageOf(env, orgScope(ctx).tx, who(ctx)) },
    'studio.contentRules.versions': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => versionsOf(orgScope(ctx).tx, query.before ?? null, query.limit) },
    'studio.contentRules.version': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => versionOf(env, orgScope(ctx).tx, who(ctx), params.number) },
    'studio.contentRules.file': {
      authz: { ...MANAGE, transaction: 'authz-only' }, rateLimit: READS, audit: null,
      async handle(ctx, { params }) {
        const { name, bytes } = await deps.db.withOrg(params.orgId, (tx) => fileOf(env, tx, params.number), { name: 'studio.content_rules.file' })
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(name))
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body: new Response(bytes as Uint8Array<ArrayBuffer>).body!, contentType: 'application/json' }
      },
    },
    'studio.contentRules.save': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => save(env, orgScope(ctx).tx, who(ctx), body) },
    'studio.contentRules.goBack': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => goBack(env, orgScope(ctx).tx, who(ctx), body.to) },
    'studio.contentRules.discard': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => discard(env, orgScope(ctx).tx, who(ctx), body) },
    'studio.contentRules.ask': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => askFor(env, orgScope(ctx).tx, who(ctx), body) },
    'studio.contentRules.withdraw': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => withdraw(env, orgScope(ctx).tx, who(ctx), body) },
    'studio.contentRules.approve': {
      // all examples run between two short transactions
      authz: { ...APPROVE, transaction: 'authz-only' }, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        lately(ctx)
        return approveWithExamples({ ...env, db: deps.db, checks }, params.orgId, who(ctx), body, ctx.signal)
      },
    },
    'studio.contentRules.refuse': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => refuse(env, orgScope(ctx).tx, who(ctx), body) },
    'studio.contentRules.statement': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx) => statementOf(env, orgScope(ctx).tx) },
    'studio.contentRules.sign': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { body }) {
        lately(ctx)
        return sign(env, orgScope(ctx).tx, who(ctx), body)
      },
    },
  }
}
