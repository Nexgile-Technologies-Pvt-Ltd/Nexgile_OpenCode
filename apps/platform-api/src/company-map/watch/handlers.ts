/**
 * The routes of the changes of the sources (`COMPANY_MAP_CHANGE_ROUTES`, docs/cloud/company-map-changes.md). Everybody sees the changes of the sources that they may ask; who may approve says what
 * they mean, signed in and never with a token; who may write has a source read again, or asks the agent for the new name of what is gone. A source that is not for somebody is one that is not there.
 */
import type { COMPANY_MAP_CHANGE_ROUTES } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { mayGoOn } from '../../cowork/code-questions/may-go-on.ts'
import { askerOf } from '../access.ts'
import { wikiModels } from '../../wiki/model.ts'
import { MAP_ASK_SOURCE } from '../ask/answer.ts'
import { deciderOf } from '../routes.ts'
import { record } from '../service.ts'
import { sourceByKey } from '../sources/store.ts'
import { viewerOf } from '../viewer.ts'
import { answerChanges } from './answers.ts'
import { type WatchEnv, watchEnv } from './env.ts'
import { readAgain } from './jobs.ts'
import { keysOfSource, wayToLookAt } from './look.ts'
import { askRepair } from './repair.ts'
import { lockWatch, readLook, wantCountsOf } from './store.ts'
import { mayAnswer, mayLook, seenChanges } from './view.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const ANSWERS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one goes to a database of the organisation. */
const LOOKS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
/** Each one is a question to a model, which costs money. */
const REPAIRS: RateLimitRule = { key: 'user', limit: 6, windowSeconds: 60 }
const OWN_ROWS = { none: 'writes its own company_map.* rows in the transaction of the change (none when nothing changed)' } as const

export function mapChangeHandlers(deps: AppDeps, env: WatchEnv = watchEnv(deps)): Handlers<typeof COMPANY_MAP_CHANGE_ROUTES> {
  const models = wikiModels(deps, { work: 'other', source: MAP_ASK_SOURCE, fakeModel: 'nexgile-fake-repair' })
  return {
    'companyMap.sourceChanges': {
      authz: { action: 'company_map.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const viewer = viewerOf(ctx)
        const { sources } = await seenChanges(env, orgScope(ctx).tx, viewer, query.source)
        return { items: sources.map(({ view }) => view), may: { answer: mayAnswer(viewer), look: mayLook(viewer) } }
      },
    },
    'companyMap.answerChanges': {
      authz: { action: 'company_map.approve', orgFrom: 'params.orgId' }, rateLimit: ANSWERS, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => answerChanges(env, orgScope(ctx).tx, deciderOf(ctx), params.source, body),
    },
    'companyMap.lookAgain': {
      authz: { action: 'company_map.write', orgFrom: 'params.orgId' }, rateLimit: LOOKS, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const act = deciderOf(ctx)
        const asker = askerOf(act.viewer)
        const source = asker.manages || memberAllows(act.viewer.standing, 'data.ask') ? await sourceByKey(tx, params.source, asker) : null
        if (!source) throw new ApiError('not_found')
        await lockWatch(tx)
        const way = await wayToLookAt(env, tx, source.id, await readLook(tx, source.id))
        const isOrdered = way !== null && (await readAgain(env, tx, way))
        if (isOrdered) await wantCountsOf(tx, keysOfSource(source), new Date(env.now()))
        if (isOrdered) await record(env, tx, act, 'company_map.source_looked_at', { source: source.key })
        return { isOrdered }
      },
    },
    'companyMap.askRepair': {
      // it waits for a model, and holds no transaction while it does
      authz: { action: 'company_map.write', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: REPAIRS, audit: OWN_ROWS,
      handle: (ctx, { params }) => askRepair(env, models, deciderOf(ctx), { orgId: params.orgId, source: params.source, signal: ctx.signal, mayGoOn: () => mayGoOn(deps, ctx.principal, params.orgId, 'company_map.write') }),
    },
  }
}
