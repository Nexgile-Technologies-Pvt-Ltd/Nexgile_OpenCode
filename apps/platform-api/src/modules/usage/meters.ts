/**
 * The meters of the control plane (PLT-11 step 1). Every quantity is a whole number in the meter's unit.
 *
 * - A counter adds up (seconds, tokens, jobs): a period's use is the sum of its days.
 * - A gauge is measured once a day (bytes stored, members): a period's use is its latest day, never a sum.
 *
 * `rollups` are the dimensions `usage_daily` keeps a row for (`resourceClass=small`, `workspaceId=<id>`), besides the
 * total (dimension key ''). `cap` is the most one event may carry: a larger value is refused as absurd (a bug in a
 * producer must not stop an organisation's work).
 */
export type MeterKind = 'counter' | 'gauge'

export interface MeterSpec {
  unit: 'seconds' | 'tokens' | 'microusd' | 'jobs' | 'turns' | 'bytes' | 'people'
  kind: MeterKind
  rollups: readonly string[]
  cap: number
  /** Who records it. */
  source: string
}

const AI_ROLLUPS = ['model', 'connectionKind', 'workspaceId', 'userId'] as const

/**
 * The most tokens of one kind in one event. An event is a whole turn, not a request: a long turn sends a hundred of them,
 * and each reads the conversation from the cache again, which is 15 million tokens for one of 150,000. As generous as the
 * cost's cap below.
 */
const AI_TOKENS_PER_TURN = 1_000_000_000

export const METERS = {
  'runner.seconds': { unit: 'seconds', kind: 'counter', rollups: ['resourceClass', 'workspaceId', 'threadMachineId'], cap: 3600, source: 'usage.runner_seconds (hourly)' },
  'ai.tokens.input': { unit: 'tokens', kind: 'counter', rollups: AI_ROLLUPS, cap: AI_TOKENS_PER_TURN, source: "PLT-15's usage.ai_tokens runner events" },
  'ai.tokens.output': { unit: 'tokens', kind: 'counter', rollups: AI_ROLLUPS, cap: AI_TOKENS_PER_TURN, source: "PLT-15's usage.ai_tokens runner events" },
  'ai.tokens.cache_read': { unit: 'tokens', kind: 'counter', rollups: AI_ROLLUPS, cap: AI_TOKENS_PER_TURN, source: "PLT-15's usage.ai_tokens runner events" },
  'ai.tokens.cache_creation': { unit: 'tokens', kind: 'counter', rollups: AI_ROLLUPS, cap: AI_TOKENS_PER_TURN, source: "PLT-15's usage.ai_tokens runner events" },
  // 1,000 US dollars for one turn at most
  'ai.cost_estimate_microusd': { unit: 'microusd', kind: 'counter', rollups: AI_ROLLUPS, cap: 1_000_000_000, source: "the same events' costUsd" },
  'specs.agent_jobs': { unit: 'jobs', kind: 'counter', rollups: ['projectId', 'userId'], cap: 1000, source: 'SAG-01' },
  'specs.agent_chat_turns': { unit: 'turns', kind: 'counter', rollups: ['projectId', 'userId'], cap: 1000, source: 'SAG-09' },
  'studio.assistant_answers': { unit: 'turns', kind: 'counter', rollups: ['projectId', 'userId'], cap: 1000, source: 'STU-3' },
  // 1 PB
  'storage.bytes': { unit: 'bytes', kind: 'gauge', rollups: ['class'], cap: 1_000_000_000_000_000, source: "PLT-17's daily storage.usage" },
  members: { unit: 'people', kind: 'gauge', rollups: [], cap: 1_000_000, source: 'usage.members (daily)' },
} as const satisfies Record<string, MeterSpec>

export type Meter = keyof typeof METERS
export const METER_NAMES = Object.keys(METERS) as Meter[]

export function isMeter(name: unknown): name is Meter {
  return typeof name === 'string' && Object.hasOwn(METERS, name)
}

export function meterSpec(meter: Meter): MeterSpec {
  return METERS[meter]
}

export type Dimensions = Record<string, string>

/** The longest dimension value kept in a key, in code points (the column allows 300 characters with the name). */
export const DIMENSION_VALUE_MAX = 200

/**
 * A dimension value as it is stored in a key: well-formed UTF-16, every run of control or line-separator characters
 * one space, trimmed, at most 200 code points; null when nothing is left. Commas, quotes, `=`, RTL text and emoji stay
 * (the key splits at its first `=`, after the name; the CSV export quotes and neutralises cells with `csvCell`).
 */
export function dimensionValue(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const clean = v.toWellFormed().replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim()
  if (clean === '') return null
  const points = Array.from(clean)
  return points.length > DIMENSION_VALUE_MAX ? points.slice(0, DIMENSION_VALUE_MAX).join('').trimEnd() : clean
}

/**
 * The `usage_daily` keys of one event: '' (the total), then `<name>=<value>` for every rollup dimension the event has,
 * in the meter's order (values through `dimensionValue`; an empty one is left out of the rollups, never the total).
 */
export function rollupKeys(meter: Meter, dimensions: Dimensions): string[] {
  const keys = ['']
  for (const name of METERS[meter].rollups) {
    const v = dimensionValue(dimensions[name])
    if (v !== null) keys.push(`${name}=${v}`)
  }
  return keys
}

export type QuantityProblem = 'not_an_integer' | 'negative' | 'over_cap'

/** Why a quantity cannot be recorded for `meter`, or null. */
export function quantityProblem(meter: Meter, quantity: unknown): QuantityProblem | null {
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity)) return 'not_an_integer'
  if (quantity < 0) return 'negative'
  if (quantity > METERS[meter].cap) return 'over_cap'
  return null
}
