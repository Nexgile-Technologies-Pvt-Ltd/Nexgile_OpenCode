/**
 * Feature flag rules and their evaluation (OPS-16 step 2).
 *
 * `evaluate(definition, rules, context)` decides, in this order:
 * 1. no stored rules: the definition's `defaultOn`;
 * 2. `enabled: false`: off (the master switch wins over everything);
 * 3. `environments` set and the service's NEXGILE_ENV not listed: off;
 * 4. the organisation in `denyOrgs`: off;
 * 5. the person in `allowUsers`, or the organisation in `allowOrgs`: on;
 * 6. `percent` set: on when the organisation's bucket (`sha256(key + ':' + orgId)` read as a number, modulo 100) is
 *    below it, so an organisation never flips between requests; `percent: 100` is on for everyone, with or without
 *    an organisation (how a flag that defaults off is turned on everywhere);
 * 7. otherwise `defaultOn`.
 *
 * A flag whose definition says `needsAi` is on only while `cloud.ai` is on too, and `cloud.ai` is off for an organisation that said
 * that it uses no AI (`FlagRulesSource.withoutAi`), whatever its rules say.
 *
 * `FlagService` keeps the stored rules of every flag in memory and reads them again every 10 s (and at once when an
 * operator's change is announced on the `feature_flags` channel), so a change applies everywhere within 30 s even
 * with one missed read. When the store cannot be read, the last rules it read stay in use, so a kill switch that is
 * off stays off; before any read has succeeded (a start with no reachable store), the definitions' `defaultOn` apply,
 * and kill switches default on, so a database blip never switches the product off. `isEnabled` never waits on the
 * database.
 */
import { createHash } from 'node:crypto'
import type { FlagKey } from '@nexgile/platform-client'
import { z } from 'zod'
import type { Logger } from '../observability/logger.ts'
import type { Counter } from '../observability/metrics.ts'
import { FLAGS, REGISTERED_KEYS, flagDefinition, type FlagDefinition } from './registry.ts'

export const FLAG_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const
export type FlagEnvironment = (typeof FLAG_ENVIRONMENTS)[number]

/** Organisation and account ids in a rule. */
const RuleId = z.uuid()

/** The stored rules of one flag (`feature_flags.rules`). */
export const FlagRulesSchema = z.strictObject({
  /** The master switch: false wins over everything. */
  enabled: z.boolean(),
  environments: z.array(z.enum(FLAG_ENVIRONMENTS)).max(4).optional(),
  denyOrgs: z.array(RuleId).max(1000).optional(),
  allowOrgs: z.array(RuleId).max(1000).optional(),
  allowUsers: z.array(RuleId).max(1000).optional(),
  /** 0 to 100, by organisation. */
  percent: z.number().int().min(0).max(100).optional(),
})
export type FlagRules = z.infer<typeof FlagRulesSchema>

/** Who a flag is evaluated for. */
export interface FlagContext {
  orgId?: string | null
  userId?: string | null
}

/** The flag that every flag with `needsAi` hangs on. */
export const AI_FLAG = 'cloud.ai' satisfies FlagKey

const NOBODY: ReadonlySet<string> = new Set()

/** How often each instance reads the stored rules again. */
export const FLAG_REFRESH_MS = 10_000

/** The organisation's bucket of `key`, 0 to 99: the SHA-256 of `key:orgId` read as a number, modulo 100. */
export function percentBucket(key: string, orgId: string): number {
  const digest = createHash('sha256').update(`${key}:${orgId}`).digest('hex')
  return Number(BigInt(`0x${digest}`) % 100n)
}

/** The value of one flag for `ctx` in environment `env` (the order of the module comment). */
export function evaluate(def: Pick<FlagDefinition, 'key' | 'defaultOn'>, rules: FlagRules | undefined, env: FlagEnvironment, ctx: FlagContext = {}): boolean {
  if (!rules) return def.defaultOn
  if (!rules.enabled) return false
  if (rules.environments && !rules.environments.includes(env)) return false
  const orgId = ctx.orgId ?? null
  const userId = ctx.userId ?? null
  if (orgId && rules.denyOrgs?.includes(orgId)) return false
  if (userId && rules.allowUsers?.includes(userId)) return true
  if (orgId && rules.allowOrgs?.includes(orgId)) return true
  if (rules.percent !== undefined) {
    if (rules.percent >= 100) return true
    if (orgId && percentBucket(def.key, orgId) < rules.percent) return true
  }
  return def.defaultOn
}

/** Where the stored rules come from (the database in the service, a map in tests). */
export interface FlagRulesSource {
  /** The organisations that use no AI (Settings > AI). Read together with the rules; without it there are none. */
  withoutAi?(): Promise<ReadonlySet<string>>
  /** Every stored row: key → rules as stored (checked here; a row that fails the schema is left out and logged). */
  load(): Promise<ReadonlyMap<string, unknown>>
  /** Calls `onChange` when an operator's change is announced; returns a function that stops listening. */
  listen?(onChange: () => void): Promise<() => Promise<void>>
}

export interface FlagServiceOptions {
  env: FlagEnvironment
  source: FlagRulesSource
  logger: Logger
  /** `flags_evaluations_total{key,result}`. */
  evaluations?: Counter
  /** `flags_refresh_failures_total`. */
  refreshFailures?: Counter
  /** `flags_kill_switch_changes_total{flag}`: counted when a read finds a kill switch's rules changed. */
  killSwitchChanges?: Counter
  now?: () => number
  refreshMs?: number
  definitions?: readonly FlagDefinition[]
}

export interface FlagSnapshotState {
  /** When the stored rules were last read (epoch ms), or null before the first read. */
  loadedAt: number | null
  /** The last read failed. */
  failing: boolean
}

export class FlagService {
  readonly env: FlagEnvironment
  private rules = new Map<string, FlagRules>()
  private withoutAi: ReadonlySet<string> = new Set()
  private loadedAt: number | null = null
  private failing = false
  private refreshing: Promise<boolean> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private unlisten: (() => Promise<void>) | null = null
  private readonly now: () => number
  private readonly refreshMs: number
  private readonly definitions: ReadonlyMap<string, FlagDefinition>

  constructor(private readonly o: FlagServiceOptions) {
    this.env = o.env
    this.now = o.now ?? Date.now
    this.refreshMs = o.refreshMs ?? FLAG_REFRESH_MS
    this.definitions = new Map((o.definitions ?? FLAGS).map((d) => [d.key, d as FlagDefinition]))
    // Every kill switch's series exists from the start at 0, so the first change is an increase the alert sees.
    for (const def of this.definitions.values()) if (def.killSwitch) o.killSwitchChanges?.inc({ flag: def.key }, 0)
  }

  get state(): FlagSnapshotState {
    return { loadedAt: this.loadedAt, failing: this.failing }
  }

  /** The stored rules of `key` as this instance last read them (undefined: none stored). */
  storedRules(key: string): FlagRules | undefined {
    return this.rules.get(key)
  }

  /**
   * Whether `key` is on for `ctx`. An unknown key throws (a typo must not silently read as on). Reads the stored
   * rules again in the background when they are older than 10 s.
   */
  isEnabled(key: FlagKey, ctx: FlagContext = {}): boolean {
    const def = this.definitions.get(key) ?? flagDefinition(key)
    if (!def) throw new Error(`Unknown feature flag: ${key}`)
    this.refreshIfStale()
    const on = (key !== AI_FLAG && !def.needsAi) || this.usesAi(ctx) ? evaluate(def, this.rules.get(key), this.env, ctx) : false
    this.o.evaluations?.inc({ key, result: on ? 'on' : 'off' })
    return on
  }

  /** Whether an agent may work and a model be asked for `ctx`: its organisation did not say that it uses none, and `cloud.ai` is on. */
  private usesAi(ctx: FlagContext): boolean {
    if (ctx.orgId && this.withoutAi.has(ctx.orgId)) return false
    const def = this.definitions.get(AI_FLAG)
    return !def || evaluate(def, this.rules.get(AI_FLAG), this.env, ctx)
  }

  /** The first of `keys` that is off for `ctx`, or null when all are on. */
  firstDisabled(keys: readonly FlagKey[], ctx: FlagContext = {}): FlagKey | null {
    for (const key of keys) if (!this.isEnabled(key, ctx)) return key
    return null
  }

  /** Every flag evaluated for `ctx`, in `FLAG_KEYS` order (the `flags.org` and `flags.me` answers). */
  flagsFor(ctx: FlagContext = {}): Record<FlagKey, boolean> {
    const out = {} as Record<FlagKey, boolean>
    for (const key of REGISTERED_KEYS) if (this.definitions.has(key)) out[key] = this.isEnabled(key, ctx)
    return out
  }

  /** The keys that are off for an organisation (PLT-15's heartbeat `disabledFeatures`), sorted. */
  disabledKeys(orgId: string): FlagKey[] {
    return REGISTERED_KEYS.filter((key) => this.definitions.has(key) && !this.isEnabled(key, { orgId })).sort()
  }

  private refreshIfStale(): void {
    if (this.refreshing) return
    if (this.loadedAt !== null && this.now() - this.loadedAt < this.refreshMs) return
    // A failing store is tried again once per period, not on every evaluation.
    if (this.failing && this.lastAttempt !== null && this.now() - this.lastAttempt < this.refreshMs) return
    void this.refresh()
  }

  private lastAttempt: number | null = null

  /**
   * Read the stored rules now. True when the read succeeded. A failed read keeps the rules in use and logs
   * `flags_refresh_failed` once per run of failures.
   */
  refresh(): Promise<boolean> {
    if (this.refreshing) return this.refreshing
    this.lastAttempt = this.now()
    const run = (async () => {
      try {
        const [rows, withoutAi] = await Promise.all([this.o.source.load(), this.o.source.withoutAi?.() ?? NOBODY])
        const next = new Map<string, FlagRules>()
        for (const [key, raw] of rows) {
          if (!this.definitions.has(key)) continue
          const parsed = FlagRulesSchema.safeParse(raw)
          if (!parsed.success) {
            this.o.logger.error('A stored feature flag has rules that do not parse; its default applies', { event: 'flags_rules_invalid', flag: key })
            continue
          }
          next.set(key, parsed.data)
        }
        this.noteKillSwitchChanges(next)
        this.rules = next
        this.withoutAi = withoutAi
        this.loadedAt = this.now()
        if (this.failing) this.o.logger.info('Feature flags are read again', { event: 'flags_refresh_recovered' })
        this.failing = false
        return true
      } catch (err) {
        this.o.refreshFailures?.inc()
        if (!this.failing) {
          this.o.logger.warn('Feature flags could not be read; the last values stay in use', {
            event: 'flags_refresh_failed',
            had_values: this.loadedAt !== null,
            error_message: err instanceof Error ? err.message.slice(0, 300) : 'error',
          })
        }
        this.failing = true
        return false
      } finally {
        this.refreshing = null
      }
    })()
    this.refreshing = run
    return run
  }

  /** What was announced is read, also when a read that began before it still runs: that one may not have seen it. */
  private async reread(): Promise<void> {
    if (this.refreshing) await this.refreshing
    await this.refresh()
  }

  private noteKillSwitchChanges(next: ReadonlyMap<string, FlagRules>): void {
    if (this.loadedAt === null) return
    for (const def of this.definitions.values()) {
      if (!def.killSwitch) continue
      if (JSON.stringify(this.rules.get(def.key) ?? null) === JSON.stringify(next.get(def.key) ?? null)) continue
      this.o.killSwitchChanges?.inc({ flag: def.key })
      this.o.logger.warn('A kill switch changed', { event: 'flags_kill_switch_seen', flag: def.key, rules: next.get(def.key) ?? null })
    }
  }

  /** Read the rules now, then every 10 s, and at once on an announced change. */
  async start(): Promise<void> {
    await this.refresh()
    if (!this.timer) {
      this.timer = setInterval(() => void this.refresh(), this.refreshMs)
      ;(this.timer as { unref?: () => void }).unref?.()
    }
    if (this.o.source.listen && !this.unlisten) {
      try {
        this.unlisten = await this.o.source.listen(() => void this.reread())
      } catch (err) {
        this.o.logger.warn('Feature flag changes cannot be listened for; they apply at the next read', {
          event: 'flags_listen_failed',
          error_message: err instanceof Error ? err.message.slice(0, 300) : 'error',
        })
      }
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const unlisten = this.unlisten
    this.unlisten = null
    await unlisten?.().catch(() => undefined)
    await this.refreshing?.catch(() => undefined)
  }
}

/** A source over a fixed map (tests, and a service without a database). */
export function staticFlagSource(rows: ReadonlyMap<string, unknown> = new Map()): FlagRulesSource & { rows: Map<string, unknown> } {
  const map = new Map(rows)
  return { rows: map, load: async () => new Map(map) }
}
