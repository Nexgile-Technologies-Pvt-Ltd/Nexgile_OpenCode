/**
 * The routes for bringing one branch of a project into another one (BLD-9, `STUDIO_PROMOTION_ROUTES`; docs/agents/bring-into.md), behind the switch
 * `studio.gaps.lib`. Whoever sees the project sees what went where. Whoever may change it brings something, or asks for it, and whoever may release it
 * says yes to what waits for a protected branch.
 */
import type { STUDIO_PROMOTION_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { peopleReviewsEnv } from '../../pull-requests/review/env.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { releaseEnvOf } from '../releases/routes.ts'
import { PromotionsAtHost, type AtHostEnv } from './at-host.ts'
import {
  answerPromotion, bringBackPromotion, bringInto, comparePromotion, detailsOfPromotion, filesOfPromotion, lookAtPromotion, promotionsOf, renewWaiting, withdrawPromotion, type PromotionActor, type PromotionEnv,
} from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one reads both branches. */
const LOOKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each asks the Git host. */
const AT_HOST: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const MERGES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'studio.release.approve', orgFrom: 'params.orgId' } as const
const NO_CHANGE = { none: 'writes nothing: it is a POST because it takes the decisions of a person about many places' } as const
const OWN_ROWS = { none: 'writes its own studio.promotion.* audit row in the transaction of the change (none when nothing changed)' } as const

const by = (ctx: RequestContext): PromotionActor => ({ ...actorOf(ctx), ...standingIn(ctx) })

export function studioPromotionHandlers(deps: AppDeps, own: Partial<AtHostEnv> = {}): Handlers<typeof STUDIO_PROMOTION_ROUTES> {
  const env: PromotionEnv = releaseEnvOf(deps)
  const atHost = new PromotionsAtHost({ ...peopleReviewsEnv(deps), ...env, places: deps.packagePlaces, ...own })
  return {
    'studio.promotions.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => promotionsOf(orgScope(ctx).tx, params.projectId, query) },
    'studio.promotions.look': { authz: VIEW, rateLimit: LOOKS, audit: NO_CHANGE, handle: (ctx, { params, body }) => lookAtPromotion(env, orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.promotions.compare': { authz: VIEW, rateLimit: LOOKS, audit: NO_CHANGE, handle: (ctx, { params, body }) => comparePromotion(orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.promotions.files': { authz: VIEW, rateLimit: LOOKS, audit: NO_CHANGE, handle: (ctx, { params, body }) => filesOfPromotion(orgScope(ctx).tx, params.projectId, body) },
    'studio.promotions.bring': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => bringInto(env, orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.promotions.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => detailsOfPromotion(env, orgScope(ctx).tx, by(ctx), params.projectId, params.promotionId) },
    'studio.promotions.answer': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => answerPromotion(env, orgScope(ctx).tx, by(ctx), params.projectId, params.promotionId, body) },
    'studio.promotions.renew': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => renewWaiting(env, orgScope(ctx).tx, by(ctx), params.projectId, params.promotionId, body) },
    'studio.promotions.withdraw': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => withdrawPromotion(env, orgScope(ctx).tx, by(ctx), params.projectId, params.promotionId) },
    'studio.promotions.undo': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => bringBackPromotion(env, orgScope(ctx).tx, by(ctx), params.projectId, params.promotionId, body) },
    'studio.promotions.request': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: AT_HOST, audit: null,
      handle: (ctx, { params }) => atHost.read(params.orgId, actorOf(ctx).userId, params.projectId, params.promotionId),
    },
    'studio.promotions.merge': {
      authz: { ...EDIT, transaction: 'authz-only' }, rateLimit: MERGES, audit: { none: 'the handler writes studio.promotion.merged once the Git host has taken it' },
      handle: (ctx, { params, body }) => atHost.merge(params.orgId, by(ctx), params.projectId, params.promotionId, body),
    },
  }
}
