/**
 * The routes of a hosted Runtime for real work (RDY-6, `STUDIO_HOSTED_ROUTES`; docs/agents/hosted-runtime.md), behind the switch `studio.gaps.hst`. Everybody who sees Studio sees it. An Owner alone does what costs
 * money, ends it or takes everything along, and with a sign-in of the last minutes. An Owner or Admin says how people come in and what it reaches. An installation without a region, or not for this organisation,
 * answers as with the switch off.
 */
import { createJobQueue } from '@nexgile/db'
import { STUDIO_HOSTED_LIMITS as L, type STUDIO_HOSTED_ROUTES, type StudioHostedLook } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import { roleAllows } from '../../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { requireRecentAuth } from '../../../modules/identity/recent-auth.ts'
import { actorOf } from '../../projects/routes.ts'
import type { StudioActor } from '../../projects/service.ts'
import { TRIALS_FLAG } from '../service.ts'
import { reachOf } from './index.ts'
import { ownKeysOf } from './keys.ts'
import {
  allowAddress, askToEnd, askToLeave, askToStay, disallowAddress, exportAddress, exportKeys, type HostedRights, type HostedServiceEnv, hostedSettings, type InOrg, lookAtHosted, lookAtHostedDomain, orderHosted, renewHostedKey,
  resizeHosted, setHostedDomain, setHostedKey, setHostedSettings, setHostedSignIn, useHostedDomain,
} from './service.ts'
import { isHostedFor } from './settings.ts'
import { findHosted } from './store.ts'

/** The page looks every second while something is under way. */
const LOOKS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const ORDER = { action: 'studio.hosted.order', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.hosted.* audit row in the transaction of the change (none when nothing changed)' } as const

const off = () => new ApiError('feature_disabled', 'This installation runs no Runtimes for your organisation.', { details: { flag: TRIALS_FLAG } })

export function hostedServiceEnv(deps: Pick<AppDeps, 'auditSink' | 'config' | 'db' | 'keys' | 'now'>): HostedServiceEnv {
  const { hosted } = deps.config
  if (!hosted) throw off()
  return {
    config: hosted, reach: reachOf(hosted, deps.now), studioAddress: deps.config.publicOrigin, audit: deps.auditSink, queue: createJobQueue(deps.db), now: deps.now, ownKeys: ownKeysOf(hosted.ownKeys),
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
}

export function studioHostedHandlers(deps: AppDeps): Handlers<typeof STUDIO_HOSTED_ROUTES> {
  const isOffered = async ({ config }: Pick<HostedServiceEnv, 'config'>, ctx: RequestContext): Promise<boolean> => {
    const { tx } = orgScope(ctx)
    const [org] = await tx.named('studio.hosted.slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
    return isHostedFor(config, org!.slug)
  }
  /** Those of an organisation that has one go on with it, also when no new ones are made for it. */
  const envFor = async (ctx: RequestContext): Promise<HostedServiceEnv> => {
    const env = hostedServiceEnv(deps)
    if (!(await isOffered(env, ctx)) && (await findHosted(orgScope(ctx).tx)) === null) throw off()
    return env
  }
  const look = async (ctx: RequestContext, given?: HostedServiceEnv): Promise<StudioHostedLook> => {
    const { role, tx } = orgScope(ctx)
    const may: HostedRights = { order: roleAllows(role, 'studio.hosted.order'), manage: roleAllows(role, 'studio.runtime.manage') }
    const env = given ?? (await envFor(ctx))
    return lookAtHosted(env, tx, may, await isOffered(env, ctx))
  }
  /** One change, and how it looks then. */
  const change = async (ctx: RequestContext, fn: (env: HostedServiceEnv, actor: StudioActor) => Promise<void>): Promise<StudioHostedLook> => {
    const env = await envFor(ctx)
    await fn(env, actorOf(ctx))
    return look(ctx, env)
  }
  /** For the routes that ask somebody else in between, and so have more than one transaction. */
  const inOrgOf = ({ principal }: RequestContext, orgId: string): InOrg => {
    if (principal.kind !== 'user') throw new ApiError('unauthenticated')
    return (name, fn) => deps.db.withOrg(orgId, fn, { name: `studio.hosted.${name}`, userId: principal.userId })
  }
  const recent = (ctx: RequestContext) => requireRecentAuth(ctx, L.recentMinutes * 60)
  const of = <A extends typeof ORDER | typeof MANAGE>(authz: A) => ({ authz, rateLimit: CHANGES, audit: OWN_ROWS }) as const
  return {
    'studio.hosted.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx) => look(ctx) },
    'studio.hosted.order': {
      ...of(ORDER),
      async handle(ctx, { body }) {
        recent(ctx)
        const env = await envFor(ctx)
        if (!(await isOffered(env, ctx))) throw off()
        await orderHosted(env, orgScope(ctx).tx, actorOf(ctx), body)
        return look(ctx, env)
      },
    },
    'studio.hosted.resize': {
      ...of(ORDER),
      handle(ctx, { body: { was, size } }) {
        recent(ctx)
        return change(ctx, (env, actor) => resizeHosted(env, orgScope(ctx).tx, actor, was, size))
      },
    },
    'studio.hosted.setKey': {
      ...of(ORDER),
      handle(ctx, { body: { was, key } }) {
        recent(ctx)
        return change(ctx, (env, actor) => setHostedKey(env, orgScope(ctx).tx, actor, was, key))
      },
    },
    'studio.hosted.renewKey': {
      ...of(ORDER),
      handle(ctx, { body: { was } }) {
        recent(ctx)
        return change(ctx, (env, actor) => renewHostedKey(env, orgScope(ctx).tx, actor, was))
      },
    },
    'studio.hosted.setSignIn': { ...of(MANAGE), handle: (ctx, { body }) => change(ctx, (env, actor) => setHostedSignIn(env, orgScope(ctx).tx, actor, body)) },
    'studio.hosted.allow': { ...of(MANAGE), handle: (ctx, { body: { address, note } }) => change(ctx, (env, actor) => allowAddress(env, orgScope(ctx).tx, actor, address, note)) },
    'studio.hosted.disallow': { ...of(MANAGE), handle: (ctx, { body: { address } }) => change(ctx, (env, actor) => disallowAddress(env, orgScope(ctx).tx, actor, address)) },
    'studio.hosted.setDomain': { ...of(MANAGE), handle: (ctx, { body: { was, domain } }) => change(ctx, (env, actor) => setHostedDomain(env, orgScope(ctx).tx, actor, was, domain)) },
    'studio.hosted.lookAtDomain': { ...of(MANAGE), audit: { none: 'changes nothing that is wanted: the name is looked at now, and not in a while' }, handle: (ctx) => change(ctx, (env) => lookAtHostedDomain(env, orgScope(ctx).tx)) },
    'studio.hosted.useDomain': { ...of(MANAGE), handle: (ctx, { body: { was, use } }) => change(ctx, (env, actor) => useHostedDomain(env, orgScope(ctx).tx, actor, was, use)) },
    'studio.hosted.settings': {
      authz: MANAGE, rateLimit: LOOKS, audit: null,
      async handle(ctx) {
        await envFor(ctx)
        return hostedSettings(orgScope(ctx).tx)
      },
    },
    'studio.hosted.setSettings': {
      authz: { ...MANAGE, transaction: 'authz-only' }, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        return setHostedSettings(hostedServiceEnv(deps), inOrgOf(ctx, params.orgId), actorOf(ctx), body)
      },
    },
    'studio.hosted.leave': {
      ...of(ORDER),
      handle(ctx, { body: { was } }) {
        recent(ctx)
        return change(ctx, (env, actor) => askToLeave(env, orgScope(ctx).tx, actor, was))
      },
    },
    'studio.hosted.stay': {
      ...of(ORDER),
      handle(ctx, { body: { was } }) {
        recent(ctx)
        return change(ctx, (env, actor) => askToStay(env, orgScope(ctx).tx, actor, was))
      },
    },
    'studio.hosted.end': {
      ...of(ORDER),
      handle(ctx, { body: { hostedId } }) {
        recent(ctx)
        return change(ctx, (env, actor) => askToEnd(env, orgScope(ctx).tx, actor, hostedId))
      },
    },
    'studio.hosted.export': {
      authz: { ...ORDER, transaction: 'authz-only' }, rateLimit: CHANGES, audit: { none: 'writes studio.hosted.export_taken in the transaction in which it reads where the file is' },
      dynamicRedirect: { reason: "RDY-6: the file of the organisation's own export, at an address of its bucket that works for a few minutes" },
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('Referrer-Policy', 'no-referrer')
        recent(ctx)
        const location = await inOrgOf(ctx, params.orgId)('export', (tx) => exportAddress(hostedServiceEnv(deps), tx, actorOf(ctx)))
        return { location, allowOrigin: new URL(location).origin }
      },
    },
    'studio.hosted.exportKeys': {
      ...of(ORDER),
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        recent(ctx)
        return exportKeys(await envFor(ctx), orgScope(ctx).tx, actorOf(ctx))
      },
    },
  }
}
