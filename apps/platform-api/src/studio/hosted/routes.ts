/**
 * The routes of the trial of an organisation (HST-1, `STUDIO_TRIAL_ROUTES`; docs/agents/trial-runtime.md), behind the switch `studio.gaps.hst`. Every member sees it; who may make
 * projects asks for one, wakes it and opens it; who asked for it, or an Owner or Admin, ends it. An installation without a place for trials answers as with the switch off.
 */
import { createJobQueue } from '@nexgile/db'
import type { STUDIO_TRIAL_ROUTES, StudioTrialLook } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { allowsInProject } from '../../authz/studio-project.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { isTrialOperator } from './operators.ts'
import { offerOf, sendToTrial, type SendRights } from './releases.ts'
import { askForTrial, endTrial, enterTrial, lookAtTrial, TRIALS_FLAG, type TrialRights, type TrialServiceEnv, wakeTrial } from './service.ts'

/** The page looks every second while a trial is being made. */
const LOOKS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const USE = { action: 'studio.project.create', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.trial.* audit row in the transaction of the change (none when nothing changed)' } as const

export function trialEnvOf(deps: Pick<AppDeps, 'auditSink' | 'config' | 'db' | 'now'>): TrialServiceEnv {
  const { trials } = deps.config
  if (!trials) throw new ApiError('feature_disabled', 'This installation runs no trials.', { details: { flag: TRIALS_FLAG } })
  return { config: trials, audit: deps.auditSink, queue: createJobQueue(deps.db), now: deps.now }
}

export function studioTrialHandlers(deps: AppDeps): Handlers<typeof STUDIO_TRIAL_ROUTES> {
  const rightsOf = (ctx: RequestContext): Omit<TrialRights, 'operate'> => {
    const { standing } = orgScope(ctx)
    return { use: memberAllows(standing, 'studio.project.create'), manage: memberAllows(standing, 'studio.runtime.manage') }
  }
  const look = async (ctx: RequestContext): Promise<StudioTrialLook> => {
    const env = trialEnvOf(deps)
    const operate = ctx.principal.kind === 'user' && (await isTrialOperator(orgScope(ctx).tx, env.config, ctx.principal.userId))
    return lookAtTrial(env, orgScope(ctx).tx, actorOf(ctx), { ...rightsOf(ctx), operate })
  }
  const sendRights = (ctx: RequestContext): SendRights => ({ edit: allowsInProject(standingIn(ctx), 'studio.package.edit'), use: rightsOf(ctx).use })
  return {
    'studio.trial.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: look },
    'studio.trial.create': {
      authz: USE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx) {
        await askForTrial(trialEnvOf(deps), orgScope(ctx).tx, actorOf(ctx))
        return look(ctx)
      },
    },
    'studio.trial.wake': {
      authz: USE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx) {
        await wakeTrial(trialEnvOf(deps), orgScope(ctx).tx, actorOf(ctx))
        return look(ctx)
      },
    },
    'studio.trial.end': {
      authz: USE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body }) {
        await endTrial(trialEnvOf(deps), orgScope(ctx).tx, actorOf(ctx), body.trialId, rightsOf(ctx))
        return look(ctx)
      },
    },
    'studio.trial.release': {
      authz: VIEW, rateLimit: LOOKS, audit: null,
      handle(ctx, { params }) {
        trialEnvOf(deps)
        return offerOf(orgScope(ctx).tx, sendRights(ctx), params.projectId, params.releaseId)
      },
    },
    'studio.trial.send': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await sendToTrial(trialEnvOf(deps), tx, actorOf(ctx), { ...rightsOf(ctx), operate: false }, params.projectId, params.releaseId)
        return offerOf(tx, sendRights(ctx), params.projectId, params.releaseId)
      },
    },
    'studio.trial.enter': {
      authz: { ...USE, transaction: 'authz-only' }, rateLimit: CHANGES, audit: { none: 'writes studio.trial.entered in the transaction in which it makes the code' },
      dynamicRedirect: { reason: "HST-1: the address of the organisation's own trial, made from the settings and its row" },
      async handle(ctx, { params, query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('Referrer-Policy', 'no-referrer')
        const { principal } = ctx
        if (principal.kind !== 'user') throw new ApiError('unauthenticated')
        const env = trialEnvOf(deps)
        const opened = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const [org] = await tx.named('studio.trials.slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
            return { slug: org!.slug, location: await enterTrial(env, tx, actorOf(ctx), principal.sessionId, query.to) }
          },
          { name: 'studio.trials.enter', userId: principal.userId },
        )
        // nothing to open: its page says why
        return opened.location ? { location: opened.location, allowOrigin: new URL(opened.location).origin } : { location: `${deps.config.publicOrigin}/o/${opened.slug}/studio/runtimes/trial` }
      },
    },
  }
}
