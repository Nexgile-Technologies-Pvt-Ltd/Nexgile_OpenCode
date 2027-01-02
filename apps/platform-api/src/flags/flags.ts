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
 * **The new parts of Studio** (`studio.gaps.<group>`; docs/agents/new-parts.md) have one step more, because an organisation turns them on and
 * off itself. `standingOf` says how a part stands before the organisation says anything: `on` (the steps above say on), `open` (`open` of the
 * rules names the organisation, the environment or everybody: it is there to be turned on), or `closed`. What the organisation chose
 * (`org_studio_parts`, `FlagRulesSource.choices`) counts only for what is not closed, and never opens anything: `on` until it turned the part
 * off, `open` once it turned it on. What an organisation began with when it was made (`FlagChoice.fromStart`; docs/agents/new-parts.md#on-from-the-start)
 * stands as `on` for it unless a rule closes it, and goes off by its own choice like any other. A rule that somebody made with a part, such as a lock, does not fall when they turn the part off: whoever
 * enforces one asks `holds`, not `isEnabled`.
 *
 * **Places** (SWI-2, `TRY_SWITCHES`): a connection such as the meetings has several systems behind it, and each was tried by itself. `places` of
 * the rules opens one of them, for organisations or for everybody. The flag is then on for whoever has one place open, and `isPlaceOn`
 * says which. Rules that turn the flag on by themselves (`allowOrgs`, `percent`) open all of its places, as before.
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
import { readSetting } from '../stored-setting.ts'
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
  /** A new part of Studio only: who may turn it on. It is not on by this alone. */
  open: z
    .strictObject({ everybody: z.literal(true).optional(), environments: z.array(z.enum(FLAG_ENVIRONMENTS)).min(1).max(4).optional(), orgs: z.array(RuleId).min(1).max(5000).optional() })
    .optional(),
  /**
   * The flag of a connection only (`TRY_SWITCHES`): which of its systems are open without the others, for whom and since when. `isTry`: only as
   * long as somebody tries it there (specs/connection-tries).
   */
  places: z
    .record(
      z.string().regex(/^[a-z][a-z_]{0,39}$/),
      z.strictObject({
        everybody: z.iso.datetime().optional(),
        orgs: z.record(RuleId, z.strictObject({ since: z.iso.datetime(), isTry: z.literal(true).optional() })).refine((orgs) => Object.keys(orgs).length <= 1000, 'at most 1,000 organisations').optional(),
      }),
    )
    .optional(),
})
export type FlagRules = z.infer<typeof FlagRulesSchema>

/**
 * Stored rules as this version reads them: without the fields of a later one (`leftOut` names them), and everything that it knows holds. Null when they cannot
 * be read at all, and the flag's default applies; what is switched off stays off also then.
 */
export function readFlagRules(stored: unknown): { rules: FlagRules | null; leftOut: string[] } {
  const { result, leftOut } = readSetting(FlagRulesSchema, stored)
  if (result.success) return { rules: result.data, leftOut }
  return { rules: (stored as { enabled?: unknown } | null)?.enabled === false ? { enabled: false } : null, leftOut: ['(rules)'] }
}
export type PlaceRule = NonNullable<FlagRules['places']>[string]
const isOpenFor = (rule: PlaceRule | undefined, orgId: string | null): boolean => rule !== undefined && (rule.everybody !== undefined || (orgId !== null && rule.orgs !== undefined && Object.hasOwn(rule.orgs, orgId)))

/** Who a flag is evaluated for. */
export interface FlagContext {
  orgId?: string | null
  userId?: string | null
}

/** The flag that every flag with `needsAi` hangs on. */
export const AI_FLAG = 'cloud.ai' satisfies FlagKey

const NOBODY: ReadonlySet<string> = new Set()
const NOTHING: FlagChoices = new Map()

/** How often each instance reads the stored rules again. */
export const FLAG_REFRESH_MS = 10_000

/** The organisation's bucket of `key`, 0 to 99: the SHA-256 of `key:orgId` read as a number, modulo 100. */
export function percentBucket(key: string, orgId: string): number {
  const digest = createHash('sha256').update(`${key}:${orgId}`).digest('hex')
  return Number(BigInt(`0x${digest}`) % 100n)
}

/** `closed`: off, whatever the organisation says. `open`: on once it turned it on. `on`: on until it turned it off. */
export type FlagStanding = 'closed' | 'open' | 'on'

/** How a flag stands for `ctx` in environment `env`, before the organisation says anything (the order of the module comment). `isFromStart`: the organisation began with it. */
export function standingOf(def: Pick<FlagDefinition, 'key' | 'defaultOn'>, rules: FlagRules | undefined, env: FlagEnvironment, ctx: FlagContext = {}, isFromStart = false): FlagStanding {
  if (!rules) return def.defaultOn || isFromStart ? 'on' : 'closed'
  if (!rules.enabled) return 'closed'
  if (rules.environments && !rules.environments.includes(env)) return 'closed'
  const orgId = ctx.orgId ?? null
  const userId = ctx.userId ?? null
  if (orgId && rules.denyOrgs?.includes(orgId)) return 'closed'
  if (userId && rules.allowUsers?.includes(userId)) return 'on'
  if (orgId && rules.allowOrgs?.includes(orgId)) return 'on'
  if (rules.percent !== undefined) {
    if (rules.percent >= 100) return 'on'
    if (orgId && percentBucket(def.key, orgId) < rules.percent) return 'on'
  }
  if (def.defaultOn || isFromStart) return 'on'
  if (rules.places && Object.values(rules.places).some((rule) => isOpenFor(rule, orgId))) return 'on'
  const { open } = rules
  return orgId && open && (open.everybody || open.environments?.includes(env) || open.orgs?.includes(orgId)) ? 'open' : 'closed'
}

/** The value of one flag for `ctx` in environment `env`, where the organisation chose nothing. */
export const evaluate = (def: Pick<FlagDefinition, 'key' | 'defaultOn'>, rules: FlagRules | undefined, env: FlagEnvironment, ctx: FlagContext = {}): boolean => standingOf(def, rules, env, ctx) === 'on'

/** What is written down about a new part of Studio in an organisation. `isOn`: what it chose last, null while it chose nothing. `fromStart`: it began with the part. */
export interface FlagChoice {
  isOn: boolean | null
  fromStart: boolean
}
/** The key of the flag, then the organisation. */
export type FlagChoices = ReadonlyMap<string, ReadonlyMap<string, FlagChoice>>

/** Where the stored rules come from (the database in the service, a map in tests). */
export interface FlagRulesSource {
  /** The organisations that use no AI (Settings > AI). Read together with the rules; without it there are none. */
  withoutAi?(): Promise<ReadonlySet<string>>
  /** What organisations turned on and off themselves, and what they began with. Read together with the rules; without it there is neither. */
  choices?(): Promise<FlagChoices>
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
  private withoutAi: ReadonlySet<string> = NOBODY
  private choices: FlagChoices = NOTHING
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
    const standing = (key !== AI_FLAG && !def.needsAi) || this.usesAi(ctx) ? standingOf(def, this.rules.get(key), this.env, ctx, this.isFromStart(key, ctx.orgId)) : 'closed'
    const on = standing !== 'closed' && (this.choiceOf(key, ctx.orgId) ?? standing === 'on')
    this.o.evaluations?.inc({ key, result: on ? 'on' : 'off' })
    return on
  }

  /**
   * Whether one system of a connection is open for `ctx` (`FlagRules.places`): the flag is on, and it is on for all of its systems or for this one.
   */
  isPlaceOn(key: FlagKey, place: string, ctx: FlagContext = {}): boolean {
    if (!this.isEnabled(key, ctx)) return false
    const rules = this.rules.get(key)
    if (!rules?.places || isOpenFor(rules.places[place], ctx.orgId ?? null)) return true
    return this.isWholeOn(key, ctx)
  }

  /** Whether the flag of a connection is on for all of its systems at once: by `allowOrgs` or `percent`, not by one of its `places`. */
  isWholeOn(key: FlagKey, ctx: FlagContext = {}): boolean {
    const rules = this.rules.get(key)
    return evaluate(this.definitions.get(key) ?? { key, defaultOn: false }, rules && { ...rules, places: undefined }, this.env, ctx)
  }

  /**
   * Whether `key` can be on for anybody here: what the service says to everybody, before it knows who asks, names a feature only then (the
   * scopes of the discovery documents, DOR-3). For whom it is on is `isEnabled`'s to say.
   */
  isOpenForAnybody(key: FlagKey): boolean {
    const def = this.definitions.get(key) ?? flagDefinition(key)
    if (!def) throw new Error(`Unknown feature flag: ${key}`)
    this.refreshIfStale()
    const rules = this.rules.get(key)
    if (def.needsAi && key !== AI_FLAG && !this.isOpenForAnybody(AI_FLAG)) return false
    const isChosen = [...(this.choices.get(key)?.values() ?? [])].some((choice) => choice.isOn === true || choice.fromStart)
    if (!rules) return def.defaultOn || isChosen
    if (!rules.enabled || (rules.environments && !rules.environments.includes(this.env))) return false
    return def.defaultOn || isChosen || (rules.percent ?? 0) > 0 || (rules.allowOrgs ?? []).length > 0 || (rules.allowUsers ?? []).length > 0 || Object.keys(rules.places ?? {}).length > 0
  }

  /** What the organisation said about this flag itself. Undefined: nothing, or it is none that an organisation turns. */
  private choiceOf(key: FlagKey, orgId: string | null | undefined): boolean | undefined {
    return (orgId ? this.choices.get(key)?.get(orgId)?.isOn : undefined) ?? undefined
  }

  /** Whether the organisation began with this part when it was made. */
  isFromStart(key: FlagKey, orgId: string | null | undefined): boolean {
    return orgId ? (this.choices.get(key)?.get(orgId)?.fromStart ?? false) : false
  }

  /** How `key` stands for the organisation, before what it said itself: whether it can turn it on. */
  standing(key: FlagKey, orgId: string): FlagStanding {
    const def = this.definitions.get(key)
    if (!def) throw new Error(`Unknown feature flag: ${key}`)
    this.refreshIfStale()
    return standingOf(def, this.rules.get(key), this.env, { orgId }, this.isFromStart(key, orgId))
  }

  /**
   * Whether a rule that somebody made with this part holds, such as a lock or an approval by a second person: while the part is on, and also
   * once the organisation turned it off itself. Otherwise one person could turn a part off, do what its rule forbids, and turn it on again.
   */
  holds(key: FlagKey, ctx: { orgId: string; userId?: string | null }): boolean {
    return this.isEnabled(key, ctx) || (this.choiceOf(key, ctx.orgId) === false && this.standing(key, ctx.orgId) !== 'closed')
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
    void this.read()
  }

  private lastAttempt: number | null = null

  /**
   * Read the stored rules now. True when the read succeeded. A failed read keeps the rules in use and logs
   * `flags_refresh_failed` once per run of failures. What was just written is read, also when a read that began before it
   * still runs: that one may not have seen it.
   */
  async refresh(): Promise<boolean> {
    if (this.refreshing) await this.refreshing
    return this.read()
  }

  /** The read of now, or the one that is on its way. */
  private read(): Promise<boolean> {
    if (this.refreshing) return this.refreshing
    this.lastAttempt = this.now()
    const run = (async () => {
      try {
        const [rows, withoutAi, choices] = await Promise.all([this.o.source.load(), this.o.source.withoutAi?.() ?? NOBODY, this.o.source.choices?.() ?? NOTHING])
        const next = new Map<string, FlagRules>()
        for (const [key, raw] of rows) {
          if (!this.definitions.has(key)) continue
          const { rules, leftOut } = readFlagRules(raw)
          if (leftOut.length > 0) {
            this.o.logger.error(`A stored feature flag has rules that do not parse; ${rules ? 'the others apply' : 'its default applies'}`, { event: 'flags_rules_invalid', flag: key, fields: leftOut.slice(0, 10) })
          }
          if (rules) next.set(key, rules)
        }
        this.noteKillSwitchChanges(next)
        this.rules = next
        this.withoutAi = withoutAi
        this.choices = choices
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

  /** `refresh`, by the name that says what matters to whoever just wrote or heard of a change. */
  reread(): Promise<boolean> {
    return this.refresh()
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
      this.timer = setInterval(() => void this.read(), this.refreshMs)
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
