/**
 * Usage and plans of an organisation (PLT-11 step 10), the routes WEB-18 calls:
 *
 * GET /api/v1/orgs/:orgId/usage/summary?period=current|previous   usage.summary  usage.read (owner, admin); token scope usage:read
 * GET /api/v1/orgs/:orgId/usage/daily?meter&from&to&groupBy       usage.daily    usage.read; at most 400 days
 * GET /api/v1/orgs/:orgId/usage/threads?period=current|previous   usage.threads  usage.read; the machines of threads (MCH-1)
 * GET /api/v1/orgs/:orgId/usage/export?from&to                    usage.export   usage.read; CSV (day,meter,dimension,quantity)
 * GET /api/v1/orgs/:orgId/plan                                    plan.get       org.read (every member)
 *
 * Every `from` and `to` is a date (YYYY-MM-DD, UTC). Quantities are whole numbers in the meter's unit.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ForSpreadsheet, Id, Timestamp } from './common.ts'
import { PLAIN_RESOURCE_CLASS_NAMES } from './workspaces.ts'

export const USAGE_METERS = [
  'runner.seconds',
  'ai.tokens.input',
  'ai.tokens.output',
  'ai.tokens.cache_read',
  'ai.tokens.cache_creation',
  'ai.cost_estimate_microusd',
  'specs.agent_jobs',
  'specs.agent_chat_turns',
  'studio.assistant_answers',
  'storage.bytes',
  'members',
] as const
export const UsageMeter = z.enum(USAGE_METERS)

export const USAGE_GROUP_BY = ['workspace', 'user', 'resourceClass', 'model', 'connectionKind', 'class', 'project'] as const

export const USAGE_RANGE_MAX_DAYS = 400
/** The most models without a price that a summary names. */
export const USAGE_WITHOUT_PRICE_MAX = 20
const Day = z.iso.date()

const OrgParams = z.strictObject({ orgId: Id })

/** `from` and `to` (inclusive), at most 400 days, `to` not before `from`. */
/**
 * `from` and `to` (UTC days, both included, at most 400) with the other fields of a query. One strict object with the
 * checks on it: in an intersection the checks of a side that fails its strict keys never run.
 */
function dayRange<S extends z.ZodRawShape>(shape: S) {
  return z
    .strictObject({ ...shape, from: Day, to: Day })
    .refine((r) => days(r) >= 1, { message: 'to must not be before from', path: ['to'] })
    .refine((r) => days(r) <= USAGE_RANGE_MAX_DAYS, { message: `at most ${USAGE_RANGE_MAX_DAYS} days`, path: ['to'] })
}
const days = (r: object): number => {
  const { from, to } = r as { from: string; to: string }
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1
}

export const UsageSummary = z.strictObject({
  period: z.strictObject({ start: Day, end: Day }),
  plan: z.strictObject({ id: z.string().max(40), name: z.string().max(200) }),
  meters: z.array(
    z.strictObject({
      meter: UsageMeter,
      unit: z.string().max(20),
      /** Counters: the period's recorded sum; gauges (storage.bytes, members): now in the current period, else the period's latest recorded day. */
      used: z.number().int().min(0),
      /** The plan limit that counts this meter, and its value (null: no limit). */
      limitKey: z.string().max(100).nullable(),
      limit: z.number().int().min(0).nullable(),
      /** Of the limit, as quotas.check counts it (current period only). */
      percent: z.number().int().min(0).nullable(),
      /** The AI cost only: models that were used in the period and counted as 0, because nobody entered a price for them. Absent without any, and from an older server. */
      withoutPrice: z.array(z.string().max(400)).max(USAGE_WITHOUT_PRICE_MAX).optional(),
    }),
  ),
})

export const UsageDaily = z.strictObject({
  series: z.array(
    z.strictObject({
      /** `total`, or the value of the `groupBy` dimension (a workspace id, a model name, …): up to 200 code points. */
      key: z.string().max(400),
      points: z.array(z.strictObject({ day: Day, quantity: z.number().int().min(0) })),
    }),
  ),
})

/** The most machines of threads that an answer names; `more` says how many there are beside them. */
export const USAGE_THREADS_MAX = 100

/** What the machines of threads did in the period (MCH-1), the one that ran longest first. What a thread is about is not in it: that is told in its workspace. */
export const UsageThreads = z.strictObject({
  period: z.strictObject({ start: Day, end: Day }),
  items: z
    .array(
      z.strictObject({
        machineId: Id,
        workspaceId: Id,
        workspaceName: z.string().max(200),
        startedBy: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).nullable(),
        createdAt: Timestamp,
        resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES),
        seconds: z.number().int().min(0),
        /** In millionths of a US dollar; null where the operator gave no price for machines. */
        costMicroUsd: z.number().int().min(0).nullable(),
        /** Its machine and its disk are deleted. */
        isGone: z.boolean(),
      }),
    )
    .max(USAGE_THREADS_MAX),
  more: z.number().int().min(0),
  /** Of all, those that are not named too. */
  total: z.strictObject({ threads: z.number().int().min(0), seconds: z.number().int().min(0), costMicroUsd: z.number().int().min(0).nullable() }),
})
export type UsageThreads = z.infer<typeof UsageThreads>

export const PlanView = z.strictObject({
  plan: z.strictObject({ id: z.string().max(40), name: z.string().max(200) }),
  /** The effective limits (plan, then the organisation's overrides); null: no limit. */
  limits: z.record(z.string().max(100), z.union([z.number().int().min(0), z.array(z.string().max(20)).max(10), z.null()])),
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
    query: dayRange({ meter: UsageMeter, groupBy: z.enum(USAGE_GROUP_BY).optional() }),
    response: UsageDaily,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['usage:read'],
  }),
  'usage.threads': defineRoute({
    id: 'usage.threads',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/usage/threads',
    params: OrgParams,
    query: z.strictObject({ period: z.enum(['current', 'previous']).optional() }),
    response: UsageThreads,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['usage:read'],
  }),
  'usage.export': defineRoute({
    id: 'usage.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/usage/export',
    params: OrgParams,
    query: dayRange({ separator: ForSpreadsheet }),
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
