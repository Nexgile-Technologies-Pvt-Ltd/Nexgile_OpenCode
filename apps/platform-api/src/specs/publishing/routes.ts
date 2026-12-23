/**
 * SRC-17 (#920): the routes of publishing (`SPECS_PUBLISHING_ROUTES`). The places, with their credentials, are for Owners and
 * Admins of the organisation (`knowledge.connect`); a project's choice and a spec's publication for the project's Admins
 * (`specs.project.manage`); everybody who reads a spec sees where it is published.
 *
 * Adding a place, changing its credential and checking it call the document system, so these authorize in a transaction of
 * their own. How often an organisation may try a credential is counted, refused tries included.
 */
import type { SPECS_PUBLISHING_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { SpecsForbidden, specsCheckOf } from '../authz.ts'
import { actorOf, projectResource, READS, specResource, traceProject, WRITES } from '../http.ts'
import { RESTRICTED_FLAG } from '../restricted/switch.ts'
import { PUBLISHING_FLAG } from './job.ts'
import { askForPublication, projectOfSpec, projectPublishing, setProjectPublishing, specPublication, stopPublication, type Viewer } from './service.ts'
import { addTarget, changeTargetCredential, checkNow, removeTarget, targetsJson } from './targets.ts'

const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Each is a sign-in with what somebody typed, or a check of up to 500 spaces. */
export const PUBLISH_TARGET_TRIES_PER_ORG_HOUR = 60
const OWN_ROWS = 'specs/publishing writes its own audit rows (specs.publishing.*) in the transaction of each change'

export function publishingHandlers(deps: AppDeps): Handlers<typeof SPECS_PUBLISHING_ROUTES> {
  const targets = deps.knowledgeConnections
  const check = specsCheckOf(deps)
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  const isOn = (orgId: string) => deps.flags.isEnabled(PUBLISHING_FLAG, { orgId })
  const requireOn = (orgId: string) => {
    if (!isOn(orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: PUBLISHING_FLAG } })
  }
  const requireTry = async (orgId: string) => {
    const key = 'specs.publishing.tries'
    const hit = await deps.rateLimitStore.hit(`${key}:${orgId}`, PUBLISH_TARGET_TRIES_PER_ORG_HOUR, 3600)
    if (hit.allowed) return
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: key })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
  const viewer = async (tx: OrgTx, ctx: RequestContext, orgId: string, projectId: string): Promise<Viewer> => {
    const manage = await check(tx, actorOf(ctx), 'project.manage', { projectId }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof SpecsForbidden) return false
        throw err
      },
    )
    return { manage, enabled: isOn(orgId), now: deps.now() }
  }
  const project = async (ctx: RequestContext, orgId: string, projectId: string) => {
    const { tx } = orgScope(ctx)
    traceProject(ctx, projectId)
    return projectPublishing(tx, projectId, await viewer(tx, ctx, orgId, projectId))
  }
  const publication = async (ctx: RequestContext, orgId: string, specId: string, change?: (tx: OrgTx, spec: Awaited<ReturnType<typeof projectOfSpec>>) => Promise<void>) => {
    const { tx } = orgScope(ctx)
    const spec = await projectOfSpec(tx, specId)
    traceProject(ctx, spec.projectId)
    await change?.(tx, spec)
    return specPublication(tx, spec, await viewer(tx, ctx, orgId, spec.projectId))
  }
  const connect = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const calls = { ...connect, transaction: 'authz-only' } as const

  return {
    'specs.publishTargets.list': {
      authz: connect,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { targets: await targetsJson(orgScope(ctx).tx, deps.now()), enabled: isOn(params.orgId) }
      },
    },

    'specs.publishTargets.create': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        requireOn(params.orgId)
        await requireTry(params.orgId)
        const onLimit = (limit: string) => {
          deps.metrics.specsLimitReached.inc({ limit })
          ctx.log.info('Limit of places to publish to reached', { event: 'specs.limit_reached', limit })
        }
        return { target: await addTarget(targets, callerOf(ctx, params.orgId), body, onLimit) }
      },
    },

    'specs.publishTargets.check': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        requireOn(params.orgId)
        await requireTry(params.orgId)
        return { target: await checkNow(targets, callerOf(ctx, params.orgId), params.targetId) }
      },
    },

    'specs.publishTargets.setCredential': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        requireOn(params.orgId)
        await requireTry(params.orgId)
        return { target: await changeTargetCredential(targets, callerOf(ctx, params.orgId), params.targetId, body) }
      },
    },

    'specs.publishTargets.delete': {
      authz: connect,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await removeTarget(orgScope(ctx).tx, targets, callerOf(ctx, params.orgId), params.targetId)
        return undefined
      },
    },

    'specs.publishing.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => project(ctx, params.orgId, params.projectId),
    },

    'specs.publishing.set': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        // turning it off works also while the kill switch is off
        if (body.targetId !== null) requireOn(params.orgId)
        await setProjectPublishing(orgScope(ctx).tx, deps.auditSink, callerOf(ctx, params.orgId), params.projectId, body, new Date(deps.now()))
        return project(ctx, params.orgId, params.projectId)
      },
    },

    'specs.publication.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => publication(ctx, params.orgId, params.specId),
    },

    'specs.publication.publish': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        requireOn(params.orgId)
        return publication(ctx, params.orgId, params.specId, (tx, spec) => askForPublication(tx, deps.auditSink, callerOf(ctx, params.orgId), spec, body, new Date(deps.now()), deps.flags.isEnabled(RESTRICTED_FLAG, { orgId: params.orgId, userId: actorOf(ctx).userId })))
      },
    },

    'specs.publication.stop': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      handle: (ctx, { params }) => publication(ctx, params.orgId, params.specId, (tx, spec) => stopPublication(tx, deps.auditSink, callerOf(ctx, params.orgId), spec, new Date(deps.now()))),
    },
  }
}
