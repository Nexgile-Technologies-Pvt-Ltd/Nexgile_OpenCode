/** Docker in the workspaces of an organisation (MCH-5; schemas: `@nexgile/platform-client` schemas/containers.ts). Every member reads whether they have it, owners and admins say so. */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { isoDay, previousPeriod } from '../modules/usage/limits.ts'
import { placesOf, saveSettings, settingsOf, useOf } from './store.ts'

type Routes = typeof ROUTES
type ContainersRouteId = 'orgs.containers.get' | 'orgs.containers.set' | 'usage.containers'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const requestInfo = (ctx: RequestContext) => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') })
const changedMeanwhile = (currentVersion: number) => new ApiError('conflict', 'Somebody changed the settings in the meantime.', { details: { reason: 'version_conflict', currentVersion } })

export function containersHandlers(deps: AppDeps): { [Id in ContainersRouteId]: HandlerDef<Routes[Id]> } {
  const now = () => new Date(deps.now())
  return {
    'orgs.containers.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { ...(await settingsOf(tx)), places: await placesOf(tx, now()) }
      },
    },

    'orgs.containers.set': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'recorded as org.containers_changed when it changed' },
      async handle(ctx, { params: { orgId }, body }) {
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        const { userId } = ctx.principal
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const before = await settingsOf(tx)
        const places = await placesOf(tx, now())
        if (before.version !== body.version) throw changedMeanwhile(before.version)
        if (before.isOn === body.isOn && before.memoryMb === body.memoryMb && before.diskGb === body.diskGb) return { ...before, places }
        if (body.isOn && !before.isOn && places.works === 0 && places.cannot > 0) {
          throw new ApiError('conflict', `Docker cannot be turned on: ${places.reason}`, { details: { reason: 'containers_not_possible', why: places.reason } })
        }
        if (!(await saveSettings(tx, body, userId, now()))) throw changedMeanwhile((await settingsOf(tx)).version)
        await deps.auditSink.record(
          {
            action: 'org.containers_changed',
            orgId,
            actor: { type: 'user', id: userId },
            target: { type: 'organization', id: orgId },
            outcome: 'success',
            details: { is_on: body.isOn, memory_mb: body.memoryMb, disk_gb: body.diskGb, was_on: before.isOn, was_memory_mb: before.memoryMb, was_disk_gb: before.diskGb },
            ...requestInfo(ctx),
          },
          tx,
        )
        return { isOn: body.isOn, memoryMb: body.memoryMb, diskGb: body.diskGb, version: before.version + 1, places }
      },
    },

    'usage.containers': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { period } = await deps.usage.quotas.planOf(tx)
        const { start, end } = query.period === 'previous' ? previousPeriod(period) : period
        return { period: { start: isoDay(start), end: isoDay(new Date(end.getTime() - 1)) }, ...(await useOf(tx, isoDay(start), isoDay(end))) }
      },
    },
  }
}
