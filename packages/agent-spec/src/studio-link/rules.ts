/**
 * What the units of an organisation say about the agents that run in a Runtime (ORG-3, docs/agents/units.md): Studio tells it to the Runtimes
 * whose settings take `rules`, and the Runtime holds it beside its own settings. Nothing in it makes anything looser there: a model, a ready
 * connection or a text that the Runtime's settings refuse stays refused.
 *
 * Studio has put the lines of the units together already. A Runtime belongs to a place, and so does each package: of the two the deeper one
 * counts, and the message names the packages for which more holds than for the Runtime itself.
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'
import { known } from './known.ts'

export const STUDIO_LINK_RULE_LIMITS = {
  /** Places whose rules are sent to one Runtime, each once, and budgets: more than an organisation has units. */
  sets: 2_000,
  budgets: 2_000,
  /** The same for limits. The Runtime asks each of them before each call of a model, so Studio lets a place have only a few. */
  limits: 2_000,
  /** Packages of one set or budget. */
  packages: 10_000,
  models: 200,
  connections: 5_000,
  content: 2_000,
} as const
const L = STUDIO_LINK_RULE_LIMITS

const Package = z.string().max(100).regex(ID_PATTERN)
const App = z.string().max(100).regex(/^[a-z0-9][a-z0-9-]*$/)
const Word = z.string().max(40).regex(/^[a-z][a-z_]*$/)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/)
/** The name of the unit that says it. Null: the whole organisation. */
const Unit = z.string().min(1).max(200).nullable()

export const StudioLinkRuleSet = z.object({
  unit: Unit,
  /** The packages for which this holds, in place of the set without packages. Null: for every package that no other set names. */
  packages: z.array(Package).min(1).max(L.packages).nullable(),
  /** The names of the models that agents may use. Null: every one. */
  models: z.array(z.string().min(1).max(200)).max(L.models).nullable(),
  /** Ready connections by their ids in the catalogue. `only` null: all but those of `not`. */
  connections: z.object({ only: z.array(App).max(L.connections).nullable(), not: z.array(App).max(L.connections) }),
  /** The content checks do at least this. A word that the Runtime does not know it cannot hold, and says so. */
  content: z.array(z.object({ kind: Word, place: Word, rule: Word })).max(L.content),
})
export type StudioLinkRuleSet = z.infer<typeof StudioLinkRuleSet>

export const StudioLinkBudget = z.object({
  /** The same as long as the unit is there: the unit's id, or `company`. */
  id: z.string().regex(/^(?:company|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/),
  unit: Unit,
  /** `2026-12`: the month that `elsewhereUsd` is about. */
  month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),
  /** For each month of the calendar, in US dollars. */
  monthUsd: Usd,
  /** What the unit has used in this month in other Runtimes, as far as they have told. */
  elsewhereUsd: Usd,
  /** The packages whose runs count for it here. Null: every run of the Runtime. */
  packages: z.array(Package).max(L.packages).nullable(),
})
export type StudioLinkBudget = z.infer<typeof StudioLinkBudget>

// ── limits over several Runtimes (BLD-10) ────────────────────────────────────

export const STUDIO_LINK_LIMIT_PER = ['hour', 'day', 'week', 'month', 'any_60_minutes', 'any_24_hours', 'any_7_days'] as const
export type StudioLinkLimitPer = (typeof STUDIO_LINK_LIMIT_PER)[number]
export const STUDIO_LINK_LIMIT_WHAT = ['money', 'tokens', 'runs'] as const
export type StudioLinkLimitWhat = (typeof STUDIO_LINK_LIMIT_WHAT)[number]
export const STUDIO_LINK_LIMIT_END = ['warn', 'slow', 'wait', 'refuse'] as const
export type StudioLinkLimitEnd = (typeof STUDIO_LINK_LIMIT_END)[number]

/** Runs, tokens, or millionths of a US dollar: always whole, so that shares added together are exactly the limit. */
const Whole = z.int().min(0)
/** The same as long as somebody has it written so: the unit or `company`, `given` or `own`, how long and what, such as `company-own-any-60-minutes-tokens`. */
const LimitId = z.string().regex(/^(?:company|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-(?:given|own)-(?:hour|day|week|month|any-60-minutes|any-24-hours|any-7-days)-(?:money|tokens|runs)$/)
export const studioLimitId = (unit: string | null, layer: 'given' | 'own', per: StudioLinkLimitPer, what: StudioLinkLimitWhat): string => `${unit ?? 'company'}-${layer}-${per.replaceAll('_', '-')}-${what}`

/** A limit of a unit, or of the whole organisation, over all its Runtimes. Each of them goes by its share (`StudioLinkShare`), and needs nobody for it. */
export const StudioLinkLimit = z.object({
  id: LimitId,
  unit: Unit,
  per: z.enum(STUDIO_LINK_LIMIT_PER),
  what: z.enum(STUDIO_LINK_LIMIT_WHAT),
  /** With what was given on top for now. */
  amount: Whole,
  /** What is a part of `amount` until a moment. */
  more: z.object({ amount: Whole, until: z.iso.datetime() }).optional(),
  atEnd: z.enum(STUDIO_LINK_LIMIT_END),
  /** What whoever wrote it wants people to read when it holds them back. */
  says: z.string().max(200).optional(),
  /** Whose hours and days are meant, so that they are the same ones in each Runtime. Null: the time rolls. */
  timeZone: z.string().min(1).max(100).nullable(),
  /** The packages whose runs count for it here. Null: every run of the Runtime. */
  packages: z.array(Package).max(L.packages).nullable(),
})
export type StudioLinkLimit = z.infer<typeof StudioLinkLimit>

/** What a Runtime may use of a limit by itself. It keeps to that until it hears another number, however long Studio is away. */
export const StudioLinkShare = z.object({
  id: LimitId,
  /** Goes up each time the share is another one. The Runtime says it back once all of its programs go by it. */
  number: z.int().min(1),
  share: Whole,
  /** The largest share that it could have now, with what others do not use. */
  most: Whole,
  /** What others have used in the time that runs, as far as they have told. */
  elsewhere: Whole,
  /** Among how many Runtimes the limit is divided. */
  runtimes: z.int().min(1),
})
export type StudioLinkShare = z.infer<typeof StudioLinkShare>

/** Where a limit stands in a Runtime. */
export const StudioLinkLimitNow = z.object({
  id: LimitId,
  /** Of the share that it goes by. 0: it has heard of none. */
  number: z.int().min(0),
  share: Whole,
  /** In the time that runs, with the most that the calls on their way can use. */
  used: Whole,
  /** The same, with what is set aside for the runs at work and what whoever waits needs next. */
  wants: Whole,
  /** When that time is over and `used` begins at nothing. Null: it rolls. */
  until: z.iso.datetime().nullable(),
})
export type StudioLinkLimitNow = z.infer<typeof StudioLinkLimitNow>

/** All of it, as it is now. `digest`: of the rest, as Studio made it. The Runtime says it back and hears nothing until it is another one. */
export const StudioLinkRules = z.object({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  sets: z.array(StudioLinkRuleSet).max(L.sets),
  budgets: z.array(StudioLinkBudget).max(L.budgets),
  /** Not there: there are none, or Studio is from before them. */
  limits: known(StudioLinkLimit, L.limits).optional(),
})
export type StudioLinkRules = z.infer<typeof StudioLinkRules>
