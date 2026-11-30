/**
 * Plans and their limits (PLT-11 step 7).
 *
 * A plan's `limits` holds a value per limit key; an organisation's `org_plans.overrides` go on top; `null` means no
 * limit. The `default` plan (the migration seeds it) takes four limits from the deployment's settings, as before this
 * issue: `members.max` (PLATFORM_DEFAULT_MAX_MEMBERS), `workspaces.max` (PLATFORM_DEFAULT_MAX_WORKSPACES),
 * `runners.running.max` (PLATFORM_DEFAULT_MAX_RUNNING) and `storage.bytes.max` (PLATFORM_DEFAULT_STORAGE_BYTES_MAX).
 *
 * Monthly limits count from the organisation's `period_anchor_day` (1 to 28, UTC); daily ones from 00:00 UTC.
 */
import { z } from 'zod'

export const RESOURCE_CLASSES = ['small', 'medium', 'large'] as const

const Count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable()

/** Every limit key, with the schema of its value. An unknown key is refused everywhere (plans files, overrides). */
export const LIMIT_SCHEMAS = {
  'members.max': Count,
  'workspaces.max': Count,
  'runners.running.max': Count,
  'runner.seconds.monthly': Count,
  'runner.resource_classes': z.array(z.enum(RESOURCE_CLASSES)).min(1).max(3).nullable(),
  'ai.cost_estimate_microusd.monthly': Count,
  'specs.agent_jobs.daily': Count,
  'storage.bytes.max': Count,
  'api_tokens.service.max': Count,
  'quota.grace_percent': z.number().int().min(0).max(100),
} as const

export type LimitKey = keyof typeof LIMIT_SCHEMAS
export const LIMIT_KEYS = Object.keys(LIMIT_SCHEMAS) as LimitKey[]

export function isLimitKey(key: unknown): key is LimitKey {
  return typeof key === 'string' && Object.hasOwn(LIMIT_SCHEMAS, key)
}

/** The limits that have a monthly or daily period, and the meter (with its filter) they count. */
export const PERIOD_LIMITS = {
  'runner.seconds.monthly': { meter: 'runner.seconds', dimension: '', period: 'month' },
  'ai.cost_estimate_microusd.monthly': { meter: 'ai.cost_estimate_microusd', dimension: 'connectionKind=platform', period: 'month' },
  'specs.agent_jobs.daily': { meter: 'specs.agent_jobs', dimension: '', period: 'day' },
} as const satisfies Partial<Record<LimitKey, { meter: string; dimension: string; period: 'month' | 'day' }>>

export type PeriodLimitKey = keyof typeof PERIOD_LIMITS
/** Monthly limits that warn at 80% and 100% and stop workspaces past the grace (step 9). */
export const MONTHLY_LIMITS = ['runner.seconds.monthly', 'ai.cost_estimate_microusd.monthly'] as const satisfies readonly PeriodLimitKey[]

export type LimitValue = number | readonly string[] | null
export type Limits = { [K in LimitKey]: K extends 'runner.resource_classes' ? readonly (typeof RESOURCE_CLASSES)[number][] | null : K extends 'quota.grace_percent' ? number : number | null }

export const PlanLimitsSchema = z.strictObject(Object.fromEntries(LIMIT_KEYS.map((k) => [k, LIMIT_SCHEMAS[k].optional()])) as { [K in LimitKey]: z.ZodOptional<(typeof LIMIT_SCHEMAS)[K]> })

export const PlanFileEntry = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/, 'must be 1 to 40 of a-z 0-9 -'),
  name: z.string().min(1).max(200),
  limits: PlanLimitsSchema,
  features: z.record(z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/), z.boolean()).default({}),
})
export type PlanFileEntry = z.infer<typeof PlanFileEntry>

/** A plans file: a JSON array of plans, ids unique. */
export const PlansFile = z.array(PlanFileEntry).min(1).max(200).superRefine((plans, ctx) => {
  const seen = new Set<string>()
  for (const [i, p] of plans.entries()) {
    if (seen.has(p.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `plan id "${p.id}" appears twice` })
    seen.add(p.id)
  }
})

/** What the deployment's settings give the `default` plan. */
export interface DeploymentDefaults {
  membersMax: number
  workspacesMax: number
  runningMax: number
  storageBytesMax: number
}

const EMPTY: Limits = {
  'members.max': null,
  'workspaces.max': null,
  'runners.running.max': null,
  'runner.seconds.monthly': null,
  'runner.resource_classes': null,
  'ai.cost_estimate_microusd.monthly': null,
  'specs.agent_jobs.daily': null,
  'storage.bytes.max': null,
  'api_tokens.service.max': null,
  'quota.grace_percent': 10,
}

/** The effective limits: the plan's, the deployment's for `default`, then the organisation's overrides. */
export function effectiveLimits(planId: string, planLimits: unknown, overrides: unknown, defaults: DeploymentDefaults): Limits {
  const plan = PlanLimitsSchema.partial().safeParse(planLimits ?? {})
  const over = PlanLimitsSchema.partial().safeParse(overrides ?? {})
  const out: Limits = { ...EMPTY, ...(plan.success ? stripUndefined(plan.data) : {}) } as Limits
  if (planId === 'default') {
    out['members.max'] = defaults.membersMax
    out['workspaces.max'] = defaults.workspacesMax
    out['runners.running.max'] = defaults.runningMax
    out['storage.bytes.max'] = defaults.storageBytesMax
  }
  return { ...out, ...(over.success ? stripUndefined(over.data) : {}) } as Limits
}

function stripUndefined<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

/** Parse one `--override key=value` (the value is JSON: `5`, `null`, `["small"]`). */
export function parseOverride(text: string): { key: LimitKey; value: LimitValue } | { problem: string } {
  const eq = text.indexOf('=')
  if (eq <= 0) return { problem: `--override needs key=value (got "${text.slice(0, 60)}")` }
  const key = text.slice(0, eq)
  if (!isLimitKey(key)) return { problem: `unknown limit key "${key.slice(0, 60)}"` }
  let value: unknown
  try {
    value = JSON.parse(text.slice(eq + 1))
  } catch {
    return { problem: `the value of ${key} is not JSON (a number, null or a list such as ["small"])` }
  }
  const parsed = LIMIT_SCHEMAS[key].safeParse(value)
  if (!parsed.success) return { problem: `the value of ${key} is not valid: ${parsed.error.issues[0]?.message ?? 'invalid'}` }
  return { key, value: parsed.data as LimitValue }
}

export interface Period {
  /** First day, inclusive (UTC midnight). */
  start: Date
  /** First day of the next period (UTC midnight): when the limit resets. */
  end: Date
}

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d))

/** The monthly period that contains `at`, starting on day `anchor` (1 to 28) of a month, UTC. */
export function monthlyPeriod(at: Date, anchor: number): Period {
  if (!Number.isInteger(anchor) || anchor < 1 || anchor > 28) throw new RangeError('period anchor must be a day from 1 to 28')
  const y = at.getUTCFullYear()
  const m = at.getUTCMonth()
  const start = at.getUTCDate() >= anchor ? utc(y, m, anchor) : utc(y, m - 1, anchor)
  return { start, end: utc(start.getUTCFullYear(), start.getUTCMonth() + 1, anchor) }
}

/** The period before `p` (same anchor). */
export function previousPeriod(p: Period): Period {
  return { start: utc(p.start.getUTCFullYear(), p.start.getUTCMonth() - 1, p.start.getUTCDate()), end: p.start }
}

/** The UTC day that contains `at`. */
export function dailyPeriod(at: Date): Period {
  const start = utc(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
  return { start, end: utc(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + 1) }
}

export const isoDay = (d: Date): string => d.toISOString().slice(0, 10)
