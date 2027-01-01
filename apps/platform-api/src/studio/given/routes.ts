/**
 * The routes of projects that organisations give to each other (LIB-4, `STUDIO_GIVEN_ROUTES`; docs/agents/given-projects.md), behind `studio.gaps.lib` and `studio.given_projects`. Every member sees what
 * others gave, and what the own organisation gives; an owner allows it; whoever approves in the own store sends a version and takes it back. An installation without anybody who checks answers as with the
 * switch off.
 */
import type { OrgTx } from '@nexgile/db'
import type { STUDIO_GIVEN_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { actorOf } from '../projects/routes.ts'
import type { Caller } from '../store/service.ts'
import { checksGiven } from './checkers.ts'
import { GIVEN_FLAG, givenEnv, givenIsOn } from './env.ts'
import { tellCheckers } from './notices.ts'
import { allowGiving, compareGiven, giving, listGiven, oneGiven, packageOfGiven, reportGiven, send, takeBack } from './service.ts'
import { makerOf, versionsShown } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Answers with all files of a package, or reads them. */
const PACKAGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const GIVE = { action: 'studio.store.give', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'studio.store.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.given.* or studio.giving.* audit row in the transaction of the change (none when nothing changed)' } as const

const makerShown = async (tx: OrgTx, givenId: string): Promise<string> => (await versionsShown(tx, givenId))[0]!.maker
const callerOf = (ctx: RequestContext): Caller => ({ ...actorOf(ctx), approves: memberAllows(orgScope(ctx).standing, 'studio.store.approve') })

export function studioGivenHandlers(deps: AppDeps): Handlers<typeof STUDIO_GIVEN_ROUTES> {
  const env = givenEnv(deps)
  /** The transaction and who asks, where somebody at Nexgile checks what is sent. The binder has looked at the switches. */
  const open = (ctx: RequestContext) => {
    const by = callerOf(ctx)
    if (!givenIsOn(deps, { orgId: orgScope(ctx).orgId, userId: by.userId })) throw new ApiError('feature_disabled', 'Nobody checks projects for other organisations here.', { details: { flag: GIVEN_FLAG } })
    return { tx: orgScope(ctx).tx, by }
  }
  const mine = async (ctx: RequestContext) => {
    const { tx, by } = open(ctx)
    return giving(tx, by, ctx.principal.kind === 'user' && (await checksGiven(tx, deps.config, by.userId)))
  }
  return {
    'studio.given.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => listGiven(open(ctx).tx, query) },
    'studio.given.get': {
      authz: VIEW, rateLimit: READS, audit: null,
      handle(ctx, { params }) {
        const { tx, by } = open(ctx)
        return oneGiven(tx, by, params.givenId)
      },
    },
    'studio.given.compare': {
      authz: VIEW, rateLimit: PACKAGES, audit: null,
      handle(ctx, { params, query }) {
        const { tx, by } = open(ctx)
        return compareGiven(tx, params.givenId, query)
      },
    },
    'studio.given.package': { authz: VIEW, rateLimit: PACKAGES, audit: null, handle: (ctx, { params }) => packageOfGiven(open(ctx).tx, params.givenId, params.number) },
    'studio.given.report': {
      authz: VIEW, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        const { tx, by } = open(ctx)
        const report = await reportGiven(env, tx, by, params.givenId, body)
        await tellCheckers(env, tx, deps.config.givenCheckers, { id: report.id, what: 'reported', name: report.title, maker: await makerShown(tx, params.givenId) })
        return report
      },
    },
    'studio.giving.get': { authz: VIEW, rateLimit: READS, audit: null, handle: mine },
    'studio.giving.allow': {
      authz: GIVE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body }) {
        const { tx, by } = open(ctx)
        await allowGiving(env, tx, by, body.allowed)
        return mine(ctx)
      },
    },
    'studio.giving.send': {
      authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body }) {
        const { tx, by } = open(ctx)
        const sent = await send(env, tx, by, body)
        await tellCheckers(env, tx, deps.config.givenCheckers, { id: `${sent.id}:${sent.open!.number}`, what: 'sent', name: sent.open!.title, maker: (await makerOf(tx)).name })
        return sent
      },
    },
    'studio.giving.takeBack': {
      authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        const { tx, by } = open(ctx)
        await takeBack(env, tx, by, params.givenId, body)
        return mine(ctx)
      },
    },
  }
}
