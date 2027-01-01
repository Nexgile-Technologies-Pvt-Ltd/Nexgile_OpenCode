/**
 * Limits of a unit, or of the whole organisation, over all its Runtimes (BLD-10, docs/agents/units.md#limits-over-several-runtimes): money, tokens or
 * runs, for an hour, a day, a week, a month, or for a time that rolls. Studio divides each one into shares. A Runtime goes by its share alone, so the limit
 * holds also while it does not reach Studio.
 *
 * They are a part of what holds in a unit (studio-unit-rules.ts), are written with it, and each one of a line holds by itself.
 */
import { z } from 'zod'
import { Id, noUnseenSigns, Timestamp } from './common.ts'
import { StudioUnitRef } from './studio-projects.ts'

export const STUDIO_UNIT_LIMIT_LIMITS = {
  /** Limits that one set of rules has. */
  limits: 20,
  /** Characters of what whoever is held back reads. */
  says: 200,
  /** The largest amounts. */
  money: 9_999_999,
  tokens: 999_999_999_999,
  runs: 1_000_000_000,
  /** What is given for a time is over after so many days. */
  moreDays: 31,
  /** Runtimes of a limit that a page names. */
  runtimes: 100,
} as const
const L = STUDIO_UNIT_LIMIT_LIMITS

/** `any_…`: it rolls. Nothing begins anew, and what was used leaves it when it is as old as the time is long. */
export const STUDIO_UNIT_LIMIT_PER = ['hour', 'day', 'week', 'month', 'any_60_minutes', 'any_24_hours', 'any_7_days'] as const
export type StudioUnitLimitPer = (typeof STUDIO_UNIT_LIMIT_PER)[number]
export const STUDIO_UNIT_LIMIT_WHAT = ['money', 'tokens', 'runs'] as const
export type StudioUnitLimitWhat = (typeof STUDIO_UNIT_LIMIT_WHAT)[number]
/** `slow`: what comes goes one at a time in each Runtime. `wait`: it waits until there is room. `refuse`: it is refused with a sentence. `warn`: nothing is held back. */
export const STUDIO_UNIT_LIMIT_END = ['slow', 'wait', 'refuse', 'warn'] as const
export type StudioUnitLimitEnd = (typeof STUDIO_UNIT_LIMIT_END)[number]
export const studioUnitLimitRolls = (per: StudioUnitLimitPer): boolean => per.startsWith('any_')

/** US dollars such as `20` or `20.50`, or a whole number of tokens or runs. */
const Amount = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/, 'must be an amount such as 4000 or 4000.50')
const isAmountOf = (what: StudioUnitLimitWhat, amount: string): boolean => (what === 'money' || !amount.includes('.')) && Number(amount) <= (what === 'money' ? L.money + 0.99 : L[what])
const isTimeZone = (name: string): boolean => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }) !== null
  } catch {
    return false
  }
}

export const StudioUnitLimit = z
  .strictObject({
    per: z.enum(STUDIO_UNIT_LIMIT_PER),
    what: z.enum(STUDIO_UNIT_LIMIT_WHAT),
    /** In all Runtimes together. `0` closes: nothing begins, and people read `says`. */
    amount: Amount,
    atEnd: z.enum(STUDIO_UNIT_LIMIT_END),
    /** What whoever is held back reads. */
    says: z.string().trim().min(1).max(L.says).refine((text) => !/\p{Cc}/u.test(text) && noUnseenSigns(text), 'has signs in it that nobody can see').optional(),
    /** Whose hours, days, weeks and months are meant, such as `Europe/Berlin`. They are the same ones in every Runtime. Null: the time rolls. */
    timeZone: z.string().min(1).max(100).refine(isTimeZone, 'is not a time zone such as Europe/Berlin').nullable(),
    /** What is there on top until then. The reason stands with the set of rules. */
    more: z.strictObject({ amount: Amount, until: Timestamp }).optional(),
  })
  .superRefine((limit, ctx) => {
    const problem = (path: string, message: string) => void ctx.addIssue({ code: 'custom', message, path: path.split('.') })
    if (!isAmountOf(limit.what, limit.amount)) problem('amount', `is not an amount of ${limit.what}`)
    if (limit.more && (!isAmountOf(limit.what, limit.more.amount) || Number(limit.more.amount) === 0)) problem('more.amount', `is not an amount of ${limit.what} above zero`)
    if (studioUnitLimitRolls(limit.per) !== (limit.timeZone === null)) problem('timeZone', limit.timeZone === null ? 'is missing' : 'belongs only to an hour, a day, a week or a month')
    if (Number(limit.amount) > 0) return
    if (limit.atEnd !== 'refuse') problem('atEnd', 'must be "refuse" when the amount is zero, because time does not open it')
    if (limit.says === undefined) problem('says', 'is missing: with an amount of zero, say why nothing begins')
    if (limit.more) problem('more', 'does not go with an amount of zero')
  })
export type StudioUnitLimit = z.infer<typeof StudioUnitLimit>

const key = ({ per, what }: Pick<StudioUnitLimit, 'per' | 'what'>): string => `${per} ${what}`
export const StudioUnitLimits = z.array(StudioUnitLimit).max(L.limits).refine((list) => new Set(list.map(key)).size === list.length, 'has two limits of the same length for the same thing')

/** One that holds in a place, with the place that says so: null for the whole organisation. */
export const StudioUnitLimitOf = z.strictObject({ of: StudioUnitRef.nullable(), layer: z.enum(['given', 'own']), limit: StudioUnitLimit })
export type StudioUnitLimitOf = z.infer<typeof StudioUnitLimitOf>

/** How a Runtime goes by its share. `told`: it has not said yet that it goes by the newest number. `away`: Studio does not hear it, and it goes on with what it has. `leaves`: it does not belong here any more, and what it holds is kept back until its time is over. `unheard`: it has not heard of the limit yet, or is too old for it, so it works without it. */
export const STUDIO_UNIT_LIMIT_STATES = ['goes', 'told', 'away', 'leaves', 'unheard'] as const
export type StudioUnitLimitState = (typeof STUDIO_UNIT_LIMIT_STATES)[number]

export const StudioUnitLimitNow = z.strictObject({
  of: StudioUnitRef.nullable(),
  layer: z.enum(['given', 'own']),
  per: z.enum(STUDIO_UNIT_LIMIT_PER),
  what: z.enum(STUDIO_UNIT_LIMIT_WHAT),
  /** With what is there on top now. */
  amount: z.string(),
  /** In the time that runs, as far as the Runtimes have told. */
  used: z.string(),
  /** Some of them keep back what their models cost or how much runs (all-runtimes.md), so there is more than that. */
  isUsedPartly: z.literal(true).optional(),
  /** When a new hour, day, week or month begins. Null: it rolls. */
  until: Timestamp.nullable(),
  /** Those that this person sees. `share`: what it may use by itself. */
  runtimes: z.array(z.strictObject({ id: Id, name: z.string(), share: z.string(), /** Null: it keeps this back, or has told nothing. */ used: z.string().nullable(), state: z.enum(STUDIO_UNIT_LIMIT_STATES), toldAt: Timestamp.nullable() })).max(L.runtimes),
  /** All the others together, of which the person hears no name. */
  others: z.strictObject({ count: z.number().int().min(0), share: z.string(), used: z.string(), /** How many of them work without it, because they have not heard of it. */ unheard: z.number().int().min(0) }),
})
export type StudioUnitLimitNow = z.infer<typeof StudioUnitLimitNow>
