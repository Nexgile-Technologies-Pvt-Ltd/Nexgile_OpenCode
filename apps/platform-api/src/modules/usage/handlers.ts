/**
 * The usage routes (PLT-11 step 10): `usage.summary`, `usage.daily`, `usage.threads`, `usage.export` (owners and admins:
 * `usage.read`) and `plan.get` (every member: `org.read`, so people understand a refusal). Summary, threads and plan 60 a
 * minute per person, daily 30 a minute per person, export 10 an hour per organisation. They read `usage_daily` only, but
 * `usage.threads` (MCH-1): what each thread's machine did, up to now, is read from its instances.
 */
import { CSV_BEGIN, csvCell, csvLines } from '@nexgile/shared/audit/csv'
import type { OrgTx } from '@nexgile/db'
import { USAGE_THREADS_MAX, USAGE_WITHOUT_PRICE_MAX, type PlainResourceClassName, type ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { auditActor } from '../../audit/route-hook.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { slugForFile } from '../orgs/file-name.ts'
import { costMicroUsd } from '../runners/threads/machines.ts'
import { isoDay, previousPeriod, type LimitKey, type Period } from './limits.ts'
import { METER_NAMES, METERS, type Meter } from './meters.ts'
import { secondsBetweenSql } from './runner-seconds.ts'

type Routes = typeof ROUTES

const SUMMARY: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const DAILY: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Usage exports one organisation may start in an hour, shared by its people (read by the limits catalogue, OPS-13). */
export const EXPORTS_PER_ORG_HOUR = 10
const EXPORT_PAGE = 5000
const DAY = 86_400_000

/** The plan limit each meter counts toward, for the summary. */
export const METER_LIMITS: Partial<Record<Meter, LimitKey>> = {
  'runner.seconds': 'runner.seconds.monthly',
  'ai.cost_estimate_microusd': 'ai.cost_estimate_microusd.monthly',
  'specs.agent_jobs': 'specs.agent_jobs.daily',
  'storage.bytes': 'storage.bytes.max',
  members: 'members.max',
}

const GROUP_DIMENSION = {
  workspace: 'workspaceId',
  user: 'userId',
  resourceClass: 'resourceClass',
  model: 'model',
  connectionKind: 'connectionKind',
  class: 'class',
  project: 'projectId',
} as const

const lastDay = (p: Period) => isoDay(new Date(p.end.getTime() - DAY))

export function usageHandlers(deps: AppDeps): {
  'usage.summary': HandlerDef<Routes['usage.summary']>
  'usage.daily': HandlerDef<Routes['usage.daily']>
  'usage.threads': HandlerDef<Routes['usage.threads']>
  'usage.export': HandlerDef<Routes['usage.export']>
  'plan.get': HandlerDef<Routes['plan.get']>
} {
  const quotas = deps.usage.quotas

  const orgQuota = async (route: string, orgId: string, limit: number, windowSeconds: number) => {
    const result = await deps.rateLimitStore.hit(`${route}:${orgId}`, limit, windowSeconds)
    if (result.allowed) return
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  async function summary(tx: OrgTx, which: 'current' | 'previous') {
    const plan = await quotas.planOf(tx)
    const p = which === 'current' ? plan.period : previousPeriod(plan.period)
    const counters = METER_NAMES.filter((m) => METERS[m].kind === 'counter')
    const sums = await tx.named('usage.summary_counters')<{ meter: string; n: string }>`
      select meter, sum(quantity)::text as n from usage_daily
      where org_id = ${tx.orgId} and dimension_key = '' and day >= ${isoDay(p.start)}::date and day < ${isoDay(p.end)}::date
      group by meter`
    // A gauge's use is its latest day in the period, never a sum.
    const gauges = await tx.named('usage.summary_gauges')<{ meter: string; n: string }>`
      select distinct on (meter) meter, n from (
        select meter, day, sum(quantity)::text as n from usage_daily
        where org_id = ${tx.orgId} and dimension_key = '' and day >= ${isoDay(p.start)}::date and day < ${isoDay(p.end)}::date
          and meter = any(${`{${METER_NAMES.filter((m) => METERS[m].kind === 'gauge').join(',')}}`}::text[])
        group by meter, day) days
      order by meter, day desc`
    // What a model without a price did counts as 0 dollars (a meter stores no zeros), so the sum alone would say that it was free.
    const unpriced = await tx.named('usage.summary_without_price')<{ model: string }>`
      select distinct t.dimension_key as model from usage_daily t
      where t.org_id = ${tx.orgId} and t.meter in ('ai.tokens.input', 'ai.tokens.output') and t.dimension_key like 'model=%'
        and t.day >= ${isoDay(p.start)}::date and t.day < ${isoDay(p.end)}::date
        and not exists (select 1 from usage_daily c
          where c.org_id = t.org_id and c.meter = 'ai.cost_estimate_microusd' and c.dimension_key = t.dimension_key
            and c.day >= ${isoDay(p.start)}::date and c.day < ${isoDay(p.end)}::date)
      order by 1 limit ${USAGE_WITHOUT_PRICE_MAX}`
    const withoutPrice = unpriced.map((r) => r.model.slice('model='.length))
    const used = new Map<string, number>([...sums.filter((r) => counters.includes(r.meter as Meter)), ...gauges].map((r) => [r.meter, Number(r.n)]))
    const meters = []
    for (const meter of METER_NAMES) {
      const limitKey = METER_LIMITS[meter] ?? null
      const raw = limitKey ? plan.limits[limitKey] : null
      const limit = typeof raw === 'number' ? raw : null
      let shown = used.get(meter) ?? 0
      let percent: number | null = null
      if (which === 'current' && limitKey) {
        // As quotas.check counts it: a counter's open part included; a gauge now (its daily row can be a day old). The
        // runner time shown has its open part too: "0 min" beside "93%" of the limit helps nobody.
        const now = await quotas.used(tx, limitKey, plan)
        if (METERS[meter].kind === 'gauge' || meter === 'runner.seconds') shown = now
        if (limit !== null && limit > 0) percent = Math.floor((now * 100) / limit)
      }
      meters.push({ meter, unit: METERS[meter].unit, used: shown, limitKey, limit, percent, ...(meter === 'ai.cost_estimate_microusd' && withoutPrice.length > 0 ? { withoutPrice } : {}) })
    }
    return { period: { start: isoDay(p.start), end: lastDay(p) }, plan: { id: plan.planId, name: plan.planName }, meters }
  }

  async function threads(tx: OrgTx, which: 'current' | 'previous') {
    const plan = await quotas.planOf(tx)
    const p = which === 'current' ? plan.period : previousPeriod(plan.period)
    const rows = await tx.named('usage.threads')<{
      machineId: string
      workspaceId: string
      workspaceName: string
      userId: string | null
      displayName: string | null
      createdAt: Date
      resourceClass: PlainResourceClassName
      isGone: boolean
      seconds: number
    }>`
      select t.workspace_id as "machineId", t.parent_id as "workspaceId", left(w.name, 200) as "workspaceName", t.started_by as "userId", left(u.display_name, 200) as "displayName",
        t.created_at as "createdAt", m.resource_class as "resourceClass", t.gone_at is not null as "isGone", ran.seconds
      from thread_machines t
        join workspaces w on w.id = t.parent_id
        join workspaces m on m.id = t.workspace_id
        left join users u on u.id = t.started_by
        join lateral (
          select floor(sum(${secondsBetweenSql(tx, p.start, p.end, new Date(deps.now()))}))::float8 as seconds from runner_instances i
          where i.org_id = t.org_id and i.workspace_id = t.workspace_id and i.started_at < ${p.end} and (i.stopped_at is null or i.stopped_at > ${p.start})) ran on ran.seconds > 0
      where t.org_id = ${tx.orgId} and t.created_at < ${p.end} and (t.gone_at is null or t.gone_at > ${p.start})
      order by ran.seconds desc, t.workspace_id`
    const cost = (list: typeof rows) => costMicroUsd(list, deps.runners.config.hourPrices)
    return {
      period: { start: isoDay(p.start), end: lastDay(p) },
      items: rows.slice(0, USAGE_THREADS_MAX).map((r) => ({
        machineId: r.machineId,
        workspaceId: r.workspaceId,
        workspaceName: r.workspaceName,
        startedBy: r.userId ? { userId: r.userId, displayName: r.displayName } : null,
        createdAt: r.createdAt.toISOString(),
        resourceClass: r.resourceClass,
        seconds: r.seconds,
        costMicroUsd: cost([r]),
        isGone: r.isGone,
      })),
      more: Math.max(0, rows.length - USAGE_THREADS_MAX),
      total: { threads: rows.length, seconds: rows.reduce((sum, r) => sum + r.seconds, 0), costMicroUsd: cost(rows) },
    }
  }

  return {
    'usage.summary': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: SUMMARY,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return summary(tx, query.period ?? 'current')
      },
    },

    'usage.daily': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: DAILY,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const dimension = query.groupBy ? GROUP_DIMENSION[query.groupBy] : null
        const rows = dimension
          ? await tx.named('usage.daily_grouped')<{ dimension_key: string; day: string; quantity: string }>`
              select dimension_key, day::text as day, sum(quantity)::text as quantity from usage_daily
              where org_id = ${tx.orgId} and meter = ${query.meter} and day >= ${query.from}::date and day <= ${query.to}::date
                and dimension_key like ${`${dimension}=%`}
              group by dimension_key, day order by dimension_key, day`
          : await tx.named('usage.daily_total')<{ dimension_key: string; day: string; quantity: string }>`
              select dimension_key, day::text as day, sum(quantity)::text as quantity from usage_daily
              where org_id = ${tx.orgId} and meter = ${query.meter} and day >= ${query.from}::date and day <= ${query.to}::date and dimension_key = ''
              group by dimension_key, day order by day`
        const series = new Map<string, Array<{ day: string; quantity: number }>>()
        for (const r of rows) {
          const key = r.dimension_key === '' ? 'total' : r.dimension_key.slice(r.dimension_key.indexOf('=') + 1)
          series.set(key, [...(series.get(key) ?? []), { day: r.day, quantity: Number(r.quantity) }])
        }
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { series: [...series].map(([key, points]) => ({ key, points })) }
      },
    },

    'usage.threads': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: SUMMARY,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return threads(tx, query.period ?? 'current')
      },
    },

    'usage.export': {
      // A streamed answer: the decision has its own transaction; the export reads pages in short ones of its own.
      authz: { action: 'usage.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: SUMMARY,
      audit: { none: 'usage.exported is recorded when the export starts' },
      async handle(ctx, { params, query }) {
        await orgQuota('usage.export', params.orgId, EXPORTS_PER_ORG_HOUR, 3600)
        const a = auditActor(ctx.principal)
        await deps.auditSink.record({
          action: 'usage.exported',
          orgId: params.orgId,
          actor: { type: a.actorType, id: a.actorId },
          target: { type: 'organization', id: params.orgId },
          outcome: 'success',
          details: { from: query.from, to: query.to },
          requestId: ctx.requestId,
          ip: ctx.clientIp,
          userAgent: ctx.headers.get('user-agent'),
        })
        const { separator } = query
        const encoder = new TextEncoder()
        let after: { day: string; meter: string; key: string } | null = null
        let headerSent = false
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            if (!headerSent) {
              headerSent = true
              const columns = ['day', 'meter', 'dimension', 'quantity']
              controller.enqueue(encoder.encode(separator ? CSV_BEGIN + csvLines([columns], separator) : `${columns.join(',')}\n`))
              return
            }
            const cursor: { day: string; meter: string; key: string } | null = after
            const rows = await deps.db.withOrg(
              params.orgId,
              (tx) =>
                tx.named('usage.export_page')<{ day: string; meter: string; dimension_key: string; quantity: string }>`
                  select day::text as day, meter, dimension_key, sum(quantity)::text as quantity from usage_daily
                  where org_id = ${params.orgId} and day >= ${query.from}::date and day <= ${query.to}::date
                    ${/* the day by itself is what the index can begin at: else each page reads the whole time again */ cursor ? tx.fragment`and day >= ${cursor.day}::date and (day, meter, dimension_key) > (${cursor.day}::date, ${cursor.meter}, ${cursor.key})` : tx.fragment``}
                  group by day, meter, dimension_key
                  order by day, meter, dimension_key
                  limit ${EXPORT_PAGE}`,
              { name: 'usage.export' },
            )
            if (rows.length === 0) {
              controller.close()
              return
            }
            const last = rows[rows.length - 1]!
            after = { day: last.day, meter: last.meter, key: last.dimension_key }
            controller.enqueue(encoder.encode(
              separator
                ? csvLines(rows.map((r) => [r.day, r.meter, r.dimension_key, r.quantity]), separator)
                : rows.map((r) => `${csvCell(r.day)},${csvCell(r.meter)},${csvCell(r.dimension_key)},${r.quantity}\n`).join(''),
            ))
          },
        })
        const slug = await deps.db.withOrg(params.orgId, slugForFile, { name: 'usage.export_name' })
        ctx.responseHeaders.set('Content-Disposition', `attachment; filename="usage-${slug}-${query.from}-${query.to}.csv"`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body, contentType: 'text/csv' }
      },
    },

    'plan.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: SUMMARY,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const plan = await quotas.planOf(tx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { plan: { id: plan.planId, name: plan.planName }, limits: plan.limits as Record<string, number | string[] | null>, periodEnd: plan.period.end.toISOString() }
      },
    },
  }
}
