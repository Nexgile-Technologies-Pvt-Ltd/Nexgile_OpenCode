/**
 * The routes of how often a hosted Runtime was there, and of who may look inside (RDY-8, `STUDIO_HOSTED_WATCH_ROUTES`), behind the same switch as the Runtime itself. Everybody who sees Studio sees the state and who
 * may look inside. An Owner or Admin says which address of the customer hears of a break. An Owner alone lets somebody of ours look inside, with a sign-in of the last minutes. Ending it takes none: that has to be quick.
 */
import { createJobQueue, type OrgTx } from '@nexgile/db'
import { STUDIO_HOSTED_LIMITS as L, type STUDIO_HOSTED_WATCH_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import { roleAllows } from '../../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { requireRecentAuth } from '../../../modules/identity/recent-auth.ts'
import { actorOf } from '../../projects/routes.ts'
import { HOSTED_STEP_JOB } from '../real/service.ts'
import { TRIALS_FLAG } from '../service.ts'
import { askHelp, endHelp, findSupporter, type HelpEnv, listDoors } from './help.ts'
import { hurryMessages } from './jobs.ts'
import { cursorOf, findWatched, listBreaks, lookAtWatch, measurementsOf, readCursor, setTold, tryTold, type WatchServiceEnv } from './service.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const ORDER = { action: 'studio.hosted.order', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.hosted.* audit row in the transaction of the change (none when nothing changed)' } as const

export function hostedWatchHandlers(deps: AppDeps): Handlers<typeof STUDIO_HOSTED_WATCH_ROUTES> {
  const queue = createJobQueue(deps.db)
  const envOf = (): WatchServiceEnv & HelpEnv => {
    const { hosted } = deps.config
    if (!hosted) throw new ApiError('feature_disabled', 'This installation runs no Runtimes for your organisation.', { details: { flag: TRIALS_FLAG } })
    return {
      config: hosted, audit: deps.auditSink, notifier: deps.notifier, now: deps.now, hurryMessages: hurryMessages(queue),
      hurryMachine: (tx, hostedId) => queue.enqueue({ kind: HOSTED_STEP_JOB, orgId: tx.orgId, payload: { hosted_id: hostedId } }, tx),
      encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
    }
  }
  const look = (ctx: RequestContext, env: WatchServiceEnv, tx: OrgTx = orgScope(ctx).tx) => lookAtWatch(env, tx, roleAllows(ctx.org!.role, 'studio.runtime.manage'))
  return {
    'studio.hosted.state': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx) => look(ctx, envOf()) },
    'studio.hosted.breaks': {
      authz: VIEW, rateLimit: LOOKS, audit: null,
      async handle(ctx, { query }) {
        const { config } = envOf()
        const { tx } = orgScope(ctx)
        return listBreaks(tx, config, tx.orgId, (await findWatched(tx)).id, query)
      },
    },
    'studio.hosted.measurements': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: CHANGES, audit: null,
      async handle(ctx, { params: { orgId, month } }) {
        const env = envOf()
        const { file, name } = await deps.db.withOrg(orgId, (tx) => measurementsOf(env, tx, month), { name: 'studio.hosted.measurements', userId: actorOf(ctx).userId })
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: file, contentType: 'text/csv; charset=utf-8', fileName: name }
      },
    },
    'studio.hosted.setTold': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const env = envOf()
        const secret = await setTold(env, orgScope(ctx).tx, actorOf(ctx), body)
        return { watch: await look(ctx, env), secret }
      },
    },
    'studio.hosted.tryTold': {
      authz: MANAGE, rateLimit: { key: 'user', limit: 5, windowSeconds: 60 }, audit: { none: 'changes nothing: one message goes to the address that is there' },
      async handle(ctx) {
        const env = envOf()
        await tryTold(env, orgScope(ctx).tx)
        return look(ctx, env)
      },
    },
    'studio.hosted.doors': {
      authz: VIEW, rateLimit: LOOKS, audit: null,
      async handle(ctx, { query }) {
        envOf()
        const { tx } = orgScope(ctx)
        await findWatched(tx)
        return listDoors(tx, readCursor(query.after), cursorOf)
      },
    },
    'studio.hosted.askHelp': {
      // whose address it is, is asked outside of the organisation
      authz: { ...ORDER, transaction: 'authz-only' }, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body }) {
        requireRecentAuth(ctx, L.recentMinutes * 60)
        const env = envOf()
        const actor = actorOf(ctx)
        const supporter = await findSupporter(deps.db, env.config, body.person)
        return deps.db.withOrg(orgId, async (tx) => {
          await askHelp(env, tx, actor, await findWatched(tx), supporter, body)
          return look(ctx, env, tx)
        }, { name: 'studio.hosted.ask_help', userId: actor.userId })
      },
    },
    'studio.hosted.endHelp': {
      authz: ORDER, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body: { doorId } }) {
        const env = envOf()
        await endHelp(env, orgScope(ctx).tx, actorOf(ctx), doorId)
        return look(ctx, env)
      },
    },
  }
}
