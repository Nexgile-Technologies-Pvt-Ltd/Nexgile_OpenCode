/**
 * Usage and plans of an organisation (PLT-11 step 10), the routes WEB-18 calls:
 *
 * GET /api/v1/orgs/:orgId/usage/summary?period=current|previous   usage.summary  usage.read (owner, admin); token scope usage:read
 * GET /api/v1/orgs/:orgId/usage/daily?meter&from&to&groupBy       usage.daily    usage.read; at most 400 days
 * GET /api/v1/orgs/:orgId/usage/export?from&to                    usage.export   usage.read; CSV (day,meter,dimension,quantity)
 * GET /api/v1/orgs/:orgId/plan                                    plan.get       org.read (every member)
 *
 * Every `from` and `to` is a date (YYYY-MM-DD, UTC). Quantities are whole numbers in the meter's unit.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

export const USAGE_METERS = [
  'runner.seconds',
  'ai.tokens.input',
  'ai.tokens.output',
  'ai.tokens.cache_read',
  'ai.tokens.cache_creation',
  'ai.cost_estimate_microusd',
  'specs.agent_jobs',
  'specs.agent_chat_turns',
  'storage.bytes',
  'members',
] as const
export const UsageMeter = z.enum(USAGE_METERS)

export const USAGE_GROUP_BY = ['workspace', 'user', 'resourceClass', 'model', 'connectionKind', 'class', 'project'] as const

export const USAGE_RANGE_MAX_DAYS = 400
const Day = z.iso.date()

const OrgParams = z.strictObject({ orgId: Id })

/** `from` and `to` (inclusive), at most 400 days, `to` not before `from`. */
const DayRange = z
  .strictObject({ from: Day, to: Day })
  .refine((r) => r.from <= r.to, { message: 'to must not be before from', path: ['to'] })
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 + 1 <= USAGE_RANGE_MAX_DAYS, { message: `at most ${USAGE_RANGE_MAX_DAYS} days`, path: ['to'] })

export const UsageSummary = z.strictObject({
  period: z.strictObject({ start: Day, end: Day }),
  plan: z.strictObject({ id: z.string().max(40), name: z.string().max(200) }),
  meters: z.array(
    z.strictObject({
      meter: UsageMeter,
      unit: z.string().max(20),
      /** Counters: the period's sum; gauges (storage.bytes, members): the latest day. */
      used: z.number().int().min(0),
      /** The plan limit that counts this meter, and its value (null: no limit). */
      limitKey: z.string().max(100).nullable(),
      limit: z.number().int().min(0).nullable(),
      /** Of the limit, as quotas.check counts it (current period only). */
      percent: z.number().int().min(0).nullable(),
    }),
  ),
})

export const UsageDaily = z.strictObject({
  series: z.array(
    z.strictObject({
      /** `total`, or the value of the `groupBy` dimension (a workspace id, a model name, …). */
      key: z.string().max(200),
      points: z.array(z.strictObject({ day: Day, quantity: z.number().int().min(0) })),
    }),
  ),
})

export const PlanView = z.strictObject({
  plan: z.strictObject({ id: z.string().max(40), name: z.string().max(200) }),
  /** The effective limits (plan, then the organisation's overrides); null: no limit. */
  limits: z.record(z.string().max(100), z.union([z.number().int().min(0), z.array(z.string().max(20)).max(3), z.null()])),
  /** When the monthly limits reset. */
  periodEnd: z.iso.datetime({ offset: false }),
})

export const USAGE_ROUTES = {
  'usage.summary': defineRoute({
    id: 'usage.summary',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/usage/summary',
    params: OrgParams,
    query: z.strictObject({ period: z.enum(['current', 'previous']).optional() }),
    response: UsageSummary,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['usage:read'],
  }),
  'usage.daily': defineRoute({
    id: 'usage.daily',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/usage/daily',
    params: OrgParams,
    query: z.intersection(DayRange, z.strictObject({ meter: UsageMeter, groupBy: z.enum(USAGE_GROUP_BY).optional(), from: Day, to: Day })),
    response: UsageDaily,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['usage:read'],
  }),
  'usage.export': defineRoute({
    id: 'usage.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/usage/export',
    params: OrgParams,
    query: DayRange,
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['usage:read'],
  }),
  'plan.get': defineRoute({
    id: 'plan.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/plan',
    params: OrgParams,
    response: PlanView,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['usage:read'],
  }),
} as const
