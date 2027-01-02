/** PRV-2 (#2477): the routes of the page Quality (schemas/company-map-quality.ts, docs/cloud/company-map-quality.md). Only people come here: a known answer is a value of a source, and no token gets one. */
import type { MAP_QUALITY_ROUTES, MapQuestionAdd, MapQuestionChange } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import { actingPerson } from '../../http/acting.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../../modules/identity/store.ts'
import { decodeCursor, encodeCursor } from '../ask/handlers.ts'
import { SignedIn } from '../people.ts'
import { viewerOf } from '../viewer.ts'
import { qualityEnv, type QualityEnv } from './env.ts'
import { letCount } from './gate.ts'
import { countAgain } from './known.ts'
import { underLoad } from './load.ts'
import * as store from './store.ts'
import * as view from './view.ts'

/** A page looks every two seconds while a measurement goes on. */
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each of them asks a source of a customer twice. */
const COUNTS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each of them asks a model for every question. */
const MEASURES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }

const READ = { authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
const WRITE = { action: 'company_map.write', orgFrom: 'params.orgId' } as const
const own = (action: string) => ({ none: `writes ${action} in its own transaction` })

const auditOf = (ctx: RequestContext): view.Audit => ({ ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId })
const looking = (ctx: RequestContext) => view.lookingFor(orgScope(ctx).tx, { ...viewerOf(ctx), userId: actingPerson(ctx) })

export function qualityHandlers(deps: AppDeps, env: QualityEnv = qualityEnv(deps)): Handlers<typeof MAP_QUALITY_ROUTES> {
  return {
    'companyMap.quality.get': { ...READ, handle: async (ctx) => view.qualityView(env, orgScope(ctx).tx, await looking(ctx)) },
    // how many ask and how long the sources take tells of everybody, so it is for whoever sees the whole record
    'companyMap.quality.load': { ...READ, authz: { action: 'data.manage', orgFrom: 'params.orgId' }, handle: (ctx) => underLoad(orgScope(ctx).tx, new Date(env.now())) },
    'companyMap.quality.questions': {
      ...READ,
      async handle(ctx, { query }) {
        const after = decodeCursor(query.cursor)
        const { items, next } = await view.questionsView(orgScope(ctx).tx, await looking(ctx), { query: query.query, only: query.only, after, limit: query.limit })
        return { items, nextCursor: next && encodeCursor(next.addedAt, next.id) }
      },
    },
    'companyMap.quality.add': {
      authz: WRITE, rateLimit: WRITES, audit: own('company_map.question_added'),
      async handle(ctx, { body }) {
        const [{ tx }, who] = [orgScope(ctx), await looking(ctx)]
        await view.addQuestion(env, tx, who, body as MapQuestionAdd & { sources: string[] }, auditOf(ctx))
        return view.questionView(tx, who, body.id)
      },
    },
    'companyMap.quality.change': {
      authz: WRITE, rateLimit: WRITES, audit: own('company_map.question_changed'),
      async handle(ctx, { params, body }) {
        const [{ tx }, who] = [orgScope(ctx), await looking(ctx)]
        await view.changeQuestion(env, tx, who, params.questionId, body as MapQuestionChange & { sources: string[] }, auditOf(ctx))
        return view.questionView(tx, who, params.questionId)
      },
    },
    'companyMap.quality.remove': {
      authz: WRITE, rateLimit: WRITES, audit: own('company_map.question_removed'),
      async handle(ctx, { params }) {
        await view.removeQuestion(env, orgScope(ctx).tx, await looking(ctx), params.questionId, auditOf(ctx))
        return { removed: true as const }
      },
    },
    'companyMap.quality.now': {
      authz: { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: COUNTS, audit: { none: 'every question to a source is written there with what became of it (data.asked)' },
      async handle(ctx, { params: { orgId, questionId } }) {
        const viewer = { ...viewerOf(ctx), userId: actingPerson(ctx) }
        if (!env.isOn(orgId)) throw new ApiError('conflict', 'Databases are switched off for this organisation.', { details: { reason: 'off' } })
        const last = await deps.db.withOrg(orgId, async (tx) => {
          if (!memberAllows(viewer.standing, 'company_map.read')) return null
          return store.lastPlan(tx, questionId, (await view.lookingFor(tx, viewer)).open)
        }, { userId: viewer.userId, name: 'map_quality.now' })
        if (!last) throw view.notThere()
        const counted = await countAgain(env, { orgId, userId: viewer.userId, manages: memberAllows(viewer.standing, 'data.manage') }, last, ctx.signal)
        const connection = last.connectionId === null ? null : { id: last.connectionId, name: last.connection ?? '' }
        return 'card' in counted ? { result: 'card' as const, card: counted.card, connection, no: null } : { result: 'no' as const, card: null, connection, no: counted.no }
      },
    },
    'companyMap.quality.measure': {
      authz: WRITE, rateLimit: MEASURES, audit: own('company_map.measure_started'),
      async handle(ctx, { body }) { return view.startMeasure(env, orgScope(ctx).tx, await looking(ctx), { id: body.id, timeZone: body.timeZone ?? 'UTC' }, auditOf(ctx)) },
    },
    'companyMap.quality.stop': {
      authz: WRITE, rateLimit: WRITES, audit: { none: 'ends questions that nobody waits for: nothing that counts is changed, and the measurement says that somebody stopped it' },
      async handle(ctx, { params }) { return view.stopMeasure(env, orgScope(ctx).tx, await looking(ctx), params.measureId) },
    },
    'companyMap.quality.letCount': {
      authz: { action: 'company_map.approve', orgFrom: 'params.orgId' }, rateLimit: WRITES, audit: own('company_map.version_let_count'),
      async handle(ctx, { body }) {
        const [{ tx }, who] = [orgScope(ctx), await looking(ctx)]
        if ((await letCount(SignedIn.of(ctx), env, tx, who, body, auditOf(ctx))) === 'changed') throw new ApiError('conflict', 'Something else waits now than what you saw.', { details: { reason: 'changed' } })
        return view.qualityView(env, tx, who)
      },
    },
  }
}
