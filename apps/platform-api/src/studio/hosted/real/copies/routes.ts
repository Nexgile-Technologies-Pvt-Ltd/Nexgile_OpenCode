/**
 * The routes of the copies, the restores, the versions and the exports of a hosted Runtime (RDY-7, `STUDIO_HOSTED_COPIES_ROUTES`; docs/agents/hosted-runtime.md#backups-and-restore), behind the switch of the Runtime itself. Everybody who
 * sees Studio sees them. An Owner alone asks for a restore, puts it in place, has an update now, and takes everything along. A second Owner or Admin says yes to a restore. Both with a sign-in of the last minutes.
 */
import { STUDIO_HOSTED_LIMITS as L, type STUDIO_HOSTED_COPIES_ROUTES, type StudioHostedCopies } from '@nexgile/platform-client'
import { orgScope } from '../../../../authz/authorize.ts'
import { memberAllows } from '../../../../authz/policy.ts'
import type { Handlers } from '../../../../http/bind-routes.ts'
import type { RequestContext } from '../../../../http/context.ts'
import type { AppDeps } from '../../../../http/deps.ts'
import { requireRecentAuth } from '../../../../modules/identity/recent-auth.ts'
import { actorOf } from '../../../projects/routes.ts'
import type { StudioActor } from '../../../projects/service.ts'
import { CHANGES, hostedEnvFor, LOOKS, MANAGE, ORDER, OWN_ROWS, VIEW } from '../routes.ts'
import { answerRestore, askForRestore, type CopiesEnv, dropRestore, historyOf, type Looks, lookAtCopies, makeExport, setWindow, takeExport, updateNow, useRestore } from './service.ts'

export function studioHostedCopiesHandlers(deps: AppDeps): Handlers<typeof STUDIO_HOSTED_COPIES_ROUTES> {
  const envFor = async (ctx: RequestContext): Promise<CopiesEnv> => ({ ...(await hostedEnvFor(deps, ctx)), notifier: deps.notifier })
  const looksOf = (ctx: RequestContext): Looks => {
    const { standing } = orgScope(ctx)
    return { userId: ctx.principal.kind === 'user' ? ctx.principal.userId : null, may: { order: memberAllows(standing, 'studio.hosted.order'), manage: memberAllows(standing, 'studio.runtime.manage') } }
  }
  const recent = (ctx: RequestContext) => requireRecentAuth(ctx, L.recentMinutes * 60)
  /** One change, and how it looks then. */
  const change = async (ctx: RequestContext, fn: (env: CopiesEnv, actor: StudioActor) => Promise<void>): Promise<StudioHostedCopies> => {
    const env = await envFor(ctx)
    await fn(env, actorOf(ctx))
    return lookAtCopies(env, orgScope(ctx).tx, looksOf(ctx))
  }
  const of = <A extends typeof ORDER | typeof MANAGE>(authz: A) => ({ authz, rateLimit: CHANGES, audit: OWN_ROWS }) as const
  return {
    'studio.hosted.copies': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: async (ctx) => lookAtCopies(await envFor(ctx), orgScope(ctx).tx, looksOf(ctx)) },
    'studio.hosted.copiesHistory': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: async (ctx, { query }) => historyOf(await envFor(ctx), orgScope(ctx).tx, looksOf(ctx), query) },
    'studio.hosted.askRestore': {
      ...of(ORDER),
      handle(ctx, { body }) {
        recent(ctx)
        return change(ctx, (env, actor) => askForRestore(env, orgScope(ctx).tx, actor, body))
      },
    },
    'studio.hosted.answerRestore': {
      ...of(MANAGE),
      handle(ctx, { params: { restoreId }, body: { yes } }) {
        if (yes) recent(ctx)
        return change(ctx, (env, actor) => answerRestore(env, orgScope(ctx).tx, actor, restoreId, yes))
      },
    },
    'studio.hosted.useRestore': {
      ...of(ORDER),
      handle(ctx, { params: { restoreId } }) {
        recent(ctx)
        return change(ctx, (env, actor) => useRestore(env, orgScope(ctx).tx, actor, restoreId))
      },
    },
    'studio.hosted.dropRestore': {
      ...of(ORDER),
      handle(ctx, { params: { restoreId } }) {
        recent(ctx)
        return change(ctx, (env, actor) => dropRestore(env, orgScope(ctx).tx, actor, restoreId))
      },
    },
    'studio.hosted.setWindow': { ...of(MANAGE), handle: (ctx, { body: { was, ...window } }) => change(ctx, (env, actor) => setWindow(env, orgScope(ctx).tx, actor, was, window)) },
    'studio.hosted.updateNow': {
      ...of(ORDER),
      handle(ctx, { params: { updateId } }) {
        recent(ctx)
        return change(ctx, (env, actor) => updateNow(env, orgScope(ctx).tx, actor, updateId))
      },
    },
    'studio.hosted.makeExport': {
      ...of(ORDER),
      handle(ctx, { body: { hostedId } }) {
        recent(ctx)
        return change(ctx, (env, actor) => makeExport(env, orgScope(ctx).tx, actor, hostedId))
      },
    },
    'studio.hosted.takeExport': {
      ...of(ORDER),
      async handle(ctx, { params: { exportId } }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        recent(ctx)
        return takeExport(await envFor(ctx), orgScope(ctx).tx, actorOf(ctx), exportId)
      },
    },
  }
}
