/** DRF-5 (#2450): the routes of "This is wrong" (schemas/company-map-wrong.ts, docs/cloud/company-map-wrong-answers.md). Only people come here: no token says that an answer is wrong, and none decides. */
import type { MAP_WRONG_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { actingPerson } from '../../http/acting.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../../modules/identity/store.ts'
import { decodeCursor, encodeCursor } from '../ask/handlers.ts'
import { SignedIn } from '../people.ts'
import type { Audit } from '../quality/view.ts'
import type { Decider } from '../service.ts'
import { viewerOf } from '../viewer.ts'
import { type WrongEnv, wrongEnv } from './env.ts'
import * as view from './view.ts'

/** A page looks every two seconds while the agent does. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each of them has the agent look, which asks a source and a model many times. */
const SAYS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const READ = { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
const own = (action: string) => ({ none: `writes ${action} in its own transaction` })
const auditOf = (ctx: RequestContext): Audit => ({ ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId })
const looking = (ctx: RequestContext) => view.lookingFor(orgScope(ctx).tx, { ...viewerOf(ctx), userId: actingPerson(ctx) })
const deciderOf = (ctx: RequestContext): Decider => {
  const person = SignedIn.of(ctx)
  return { person, viewer: { ...viewerOf(ctx), userId: person.userId }, audit: { type: 'user', id: person.userId }, meta: auditOf(ctx) as Decider['meta'] }
}
/** Nothing of it is there while databases are switched off: nobody could look. */
const isOn = (env: WrongEnv, ctx: RequestContext): void => {
  if (!env.isOn(orgScope(ctx).tx.orgId)) throw new ApiError('conflict', 'Databases are switched off for this organisation.', { details: { reason: 'off' } })
}

export function wrongHandlers(deps: AppDeps, env: WrongEnv = wrongEnv(deps)): Handlers<typeof MAP_WRONG_ROUTES> {
  return {
    'companyMap.wrong.say': {
      authz: { action: 'data.ask', orgFrom: 'params.orgId' }, rateLimit: SAYS, audit: own('company_map.wrong_said'),
      async handle(ctx, { body }) {
        isOn(env, ctx)
        if (!memberAllows(viewerOf(ctx).standing, 'company_map.read')) throw new ApiError('forbidden')
        return view.say(env, orgScope(ctx).tx, await looking(ctx), body, auditOf(ctx))
      },
    },
    'companyMap.wrong.list': {
      ...READ,
      async handle(ctx, { query }) {
        const { items, next } = await view.wrongsView(env, orgScope(ctx).tx, await looking(ctx), { only: query.only, after: decodeCursor(query.cursor), limit: query.limit })
        return { items, nextCursor: next && encodeCursor(next.createdAt, next.id) }
      },
    },
    'companyMap.wrong.said': {
      ...READ,
      async handle(ctx, { query }) {
        const { items, next } = await view.saidsView(orgScope(ctx).tx, await looking(ctx), { about: query.about, after: decodeCursor(query.cursor), limit: query.limit })
        return { items, nextCursor: next && encodeCursor(next.at, next.id) }
      },
    },
    'companyMap.wrong.takeBack': {
      authz: READ.authz, rateLimit: WRITES, audit: own('company_map.wrong_taken_back'),
      async handle(ctx, { params }) {
        await view.takeBack(env, orgScope(ctx).tx, await looking(ctx), params.saidId, auditOf(ctx))
        return { removed: true as const }
      },
    },
    'companyMap.wrong.get': { ...READ, handle: async (ctx, { params }) => view.wrongView(env, orgScope(ctx).tx, await looking(ctx), params.wrongId) },
    'companyMap.wrong.propose': {
      authz: { action: 'company_map.write', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: own('company_map.wrong_proposed'),
      handle: async (ctx, { params }) => view.propose(env, orgScope(ctx).tx, deciderOf(ctx), await looking(ctx), params.wrongId, auditOf(ctx)),
    },
    'companyMap.wrong.refuse': {
      authz: { action: 'company_map.approve', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: own('company_map.wrong_refused'),
      handle: async (ctx, { params }) => view.refuse(env, orgScope(ctx).tx, await looking(ctx), params.wrongId, auditOf(ctx)),
    },
    'companyMap.wrong.again': {
      authz: { action: 'company_map.write', orgFrom: 'params.orgId' }, rateLimit: SAYS, audit: { none: 'the agent looks once more: nothing that counts is changed, and every question to a source is in the record (data.asked)' },
      async handle(ctx, { params }) {
        isOn(env, ctx)
        return view.lookAgain(env, orgScope(ctx).tx, await looking(ctx), params.wrongId)
      },
    },
  }
}
