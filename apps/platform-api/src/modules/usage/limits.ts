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
import { RESOURCE_CLASS_NAMES } from '@nexgile/platform-client'
import { z } from 'zod'
import { readSetting } from '../../stored-setting.ts'
import { METER_NAMES, type Meter } from './meters.ts'

export const RESOURCE_CLASSES = RESOURCE_CLASS_NAMES
/** No list means every size, but one with a graphics card costs so much that a plan has to name it (MCH-10). */
export const planHasSize = (list: readonly string[] | null, size: string): boolean => (list === null ? size !== 'gpu' : list.includes(size))

const Count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable()

/** Every limit key, with the schema of its value. An unknown key is refused everywhere (plans files, overrides). */
export const LIMIT_SCHEMAS = {
  'members.max': Count,
  'guests.max': Count,
  'workspaces.max': Count,
  'runners.running.max': Count,
  'runner.seconds.monthly': Count,
  'runner.resource_classes': z.array(z.enum(RESOURCE_CLASSES)).min(1).max(RESOURCE_CLASSES.length).nullable(),
  'ai.cost_estimate_microusd.monthly': Count,
  'specs.agent_jobs.daily': Count,
  'storage.bytes.max': Count,
  'api_tokens.service.max': Count,
  'code_index.repositories.max': Count,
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

/**
 * `features.billing` (PLT-16): the provider's price of the plan (`priceRef`), the price the web app shows
 * (`displayPrice`, entered with the plan; it must match the provider's price) and the meters whose daily totals are
 * reported to the provider (`meteredMeters`). The one feature that is an object; every other feature is a boolean.
 */
export const BillingFeature = z.strictObject({
  priceRef: z.string().min(1).max(200).regex(/^[\x21-\x7e]+$/, 'printable characters without spaces'),
  displayPrice: z
    .strictObject({
      amountMinor: z.number().int().min(0).max(1_000_000_000_000),
      currency: z.string().regex(/^[A-Z]{3}$/, 'an ISO 4217 code such as USD'),
      interval: z.enum(['month', 'year']),
    })
    .optional(),
  meteredMeters: z
    .array(z.enum(METER_NAMES as [Meter, ...Meter[]]))
    .min(1)
    .max(METER_NAMES.length)
    .refine((m) => new Set(m).size === m.length, 'a meter is named twice')
    .optional(),
})
export type BillingFeature = z.infer<typeof BillingFeature>

/** A plan's features: booleans by name, and `billing` (PLT-16). */
export type PlanFeatures = Record<string, boolean | BillingFeature>

const FEATURE_NAME = /^[a-z][a-z0-9_.]{0,63}$/

export const PlanFeaturesSchema = z
  .object({ billing: BillingFeature.optional() })
  .catchall(z.boolean())
  .superRefine((features, ctx) => {
    for (const name of Object.keys(features)) {
      if (!FEATURE_NAME.test(name)) ctx.addIssue({ code: 'custom', path: [name], message: 'a feature name is 1 to 64 of a-z 0-9 _ . and starts with a letter' })
    }
  })

/** The plan's `features.billing`, or null when it has none (or a row that does not parse). */
export function billingFeatureOf(features: unknown): BillingFeature | null {
  const value = features && typeof features === 'object' ? (features as Record<string, unknown>).billing : undefined
  if (value === undefined) return null
  const own = structuredClone(value) as { meteredMeters?: unknown } | null
  // Meters of a later release are not counted here
  if (own && Array.isArray(own.meteredMeters)) {
    own.meteredMeters = own.meteredMeters.filter((m) => (METER_NAMES as readonly unknown[]).includes(m))
    if ((own.meteredMeters as unknown[]).length === 0) delete own.meteredMeters
  }
  const { result } = readSetting(BillingFeature, own)
  return result.success ? result.data : null
}

export const PlanFileEntry = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/, 'must be 1 to 40 of a-z 0-9 -'),
  name: z.string().min(1).max(200),
  limits: PlanLimitsSchema,
  features: PlanFeaturesSchema.default({}),
})
export type PlanFileEntry = Omit<z.infer<typeof PlanFileEntry>, 'features'> & { features: PlanFeatures }

/** A plans file: a JSON array of plans, ids unique, and no provider price on two plans. */
export const PlansFile = z.array(PlanFileEntry).min(1).max(200).superRefine((plans, ctx) => {
  const seen = new Set<string>()
  const prices = new Map<string, string>()
  for (const [i, p] of plans.entries()) {
    if (seen.has(p.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `plan id "${p.id}" appears twice` })
    seen.add(p.id)
    const price = p.features.billing?.priceRef
    if (price !== undefined) {
      const other = prices.get(price)
      if (other !== undefined) ctx.addIssue({ code: 'custom', path: [i, 'features', 'billing', 'priceRef'], message: `price "${price}" is also the price of plan "${other}"` })
      else prices.set(price, p.id)
    }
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
  'guests.max': null,
  'workspaces.max': null,
  'runners.running.max': null,
  'runner.seconds.monthly': null,
  'runner.resource_classes': null,
  'ai.cost_estimate_microusd.monthly': null,
  'specs.agent_jobs.daily': null,
  'storage.bytes.max': null,
  'api_tokens.service.max': null,
  'code_index.repositories.max': null,
  'quota.grace_percent': 10,
}

/**
 * The limits in a stored row, each read by itself: one that only a later release knows (a key, or a size of machine) is left out, and every other one still
 * holds. That release may have been taken back, and without its limits an organisation would have none at all.
 */
function limitsIn(stored: unknown): Partial<Limits> {
  const all = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  return Object.fromEntries(
    LIMIT_KEYS.flatMap((key) => {
      const value = Object.hasOwn(all, key) ? all[key] : undefined
      if (key === 'runner.resource_classes' && Array.isArray(value)) return [[key, RESOURCE_CLASSES.filter((size) => value.includes(size))]]
      const parsed = value === undefined ? null : LIMIT_SCHEMAS[key].safeParse(value)
      return parsed?.success ? [[key, parsed.data]] : []
    }),
  )
}

/** The effective limits: the plan's, the deployment's for `default`, then the organisation's overrides. */
export function effectiveLimits(planId: string, planLimits: unknown, overrides: unknown, defaults: DeploymentDefaults): Limits {
  const out: Limits = { ...EMPTY, ...limitsIn(planLimits) }
  if (planId === 'default') {
    out['members.max'] = defaults.membersMax
    out['workspaces.max'] = defaults.workspacesMax
    out['runners.running.max'] = defaults.runningMax
    out['storage.bytes.max'] = defaults.storageBytesMax
  }
  return { ...out, ...limitsIn(overrides) }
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
