/** Limits of a unit over all its Runtimes, in words (BLD-10, docs/agents/units.md#limits-over-several-runtimes). Without React. */
import type { TFunction } from 'i18next'
import {
  STUDIO_UNIT_LIMIT_LIMITS as L, STUDIO_UNIT_LIMIT_PER, STUDIO_UNIT_LIMIT_STATES, STUDIO_UNIT_LIMIT_WHAT, studioUnitLimitRolls, type StudioUnitLimit, type StudioUnitLimitNow, type StudioUnitLimitPer, type StudioUnitLimitWhat, type StudioUnitRef,
  type StudioUnitRuleLayer, type StudioUnitRules,
} from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, dateTimeFormat, formatDateTime, formatNumber } from '../../format'
import { amountOf, dollars } from './unit-words'

type Which = Pick<StudioUnitLimit, 'per' | 'what'>
/** One limit of the list: what somebody has written, and where it stands. */
export interface OneLimit {
  id: string
  of: StudioUnitRef | null
  layer: StudioUnitRuleLayer
  limit: StudioUnitLimit
  now: StudioUnitLimitNow | null
}

const DAY = 86_400_000
/** How long one of the times is about: for the order of a list, and for the end that a field begins with. */
const LENGTH: Record<StudioUnitLimitPer, number> = { hour: DAY / 24, any_60_minutes: DAY / 24, day: DAY, any_24_hours: DAY, week: 7 * DAY, any_7_days: 7 * DAY, month: 31 * DAY - DAY / 24 }

export const sameLimit = (one: Which) => (other: Which): boolean => one.per === other.per && one.what === other.what

/** What holds here, from the top down, each time from the shortest one to the longest. */
export function limitsOf({ here, limitsNow }: Pick<StudioUnitRules, 'here' | 'limitsNow'>): OneLimit[] {
  const places = [...new Set(here.limits.map(({ of }) => of?.id ?? null))]
  const at = ({ of, layer, limit }: OneLimit): number[] => [places.indexOf(of?.id ?? null), layer === 'given' ? 0 : 1, LENGTH[limit.per], STUDIO_UNIT_LIMIT_PER.indexOf(limit.per), STUDIO_UNIT_LIMIT_WHAT.indexOf(limit.what)]
  return here.limits
    .map(({ of, layer, limit }): OneLimit => ({
      id: `${of?.id ?? 'company'} ${layer} ${limit.per} ${limit.what}`, of, layer, limit,
      now: limitsNow.find((one) => (one.of?.id ?? null) === (of?.id ?? null) && one.layer === layer && sameLimit(limit)(one)) ?? null,
    }))
    .toSorted((a, b) => at(a).reduce((order, place, index) => order || place - at(b)[index]!, 0))
}

/** `20.5` as "20.50 USD", `500000` as "500,000 tokens". */
export function amountIn(t: TFunction, what: StudioUnitLimitWhat, amount: string): string {
  if (what === 'money') return t('studio.unit.rule.budget.amount', { amount: dollars(amount) })
  return t(`studio.unit.limits.amount.${what}`, { count: Number(amount), number: formatNumber(Number(amount)) })
}
/** "500,000 tokens in any 24 hours" */
export const limitIn = (t: TFunction, { per, what }: Which, amount: string): string => t(`studio.unit.limits.per.${per}`, { amount: amountIn(t, what, amount) })
/** Without what it is of: that stands beside it already. */
const bare = (what: StudioUnitLimitWhat, amount: string): string => (what === 'money' ? dollars(amount) : formatNumber(Number(amount)))

export const nameOf = (t: TFunction, of: StudioUnitRef | null): string => (of ? t('studio.unit.limits.for.unit', { name: written(of.name) }) : t('studio.unit.limits.for.company'))
/** For whoever hears one name of it, such as on a button: "Unit Europe, 500,000 tokens in any 24 hours". */
export const wholeName = (t: TFunction, { of, limit }: Pick<OneLimit, 'of' | 'limit'>): string => t('studio.unit.limits.whole', { name: nameOf(t, of), limit: limitIn(t, limit, limit.amount) })

export const isClosed = ({ limit }: Pick<OneLimit, 'limit'>): boolean => Number(limit.amount) === 0
/** A part of a hundred. What is used can be more than there is: then it is full. */
export const percentOf = (part: string | null, all: string): number => {
  const [one, whole] = [Number(part ?? 0), Number(all)]
  return one <= 0 ? 0 : whole <= 0 ? 100 : Math.min(100, (one / whole) * 100)
}
/** From where on a limit is nearly full. */
const NEAR = 80
export const levelOf = (part: string | null, all: string): 'free' | 'near' | 'full' => {
  const percent = percentOf(part, all)
  return percent >= 100 ? 'full' : percent >= NEAR ? 'near' : 'free'
}

/** `14:00` when that is today, else with the day. */
export function momentIn(at: string, now: number): string {
  const day = dateTimeFormat(activeLanguage(), { dateStyle: 'short' })
  return day.format(new Date(at)) === day.format(now) ? dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(new Date(at)) : formatDateTime(at)
}

/** What stands below the bar. */
export function usedSaid(t: TFunction, { now, limit }: OneLimit, at: number): { text: string; level: 'free' | 'near' | 'full' } {
  if (!now) return { text: t('studio.unit.limits.used.none'), level: 'free' }
  const used = bare(now.what, now.used)
  const level = levelOf(now.used, now.amount)
  if (level !== 'full') return { text: now.isUsedPartly ? t('studio.unit.limits.used.partly', { used }) : used, level }
  if (limit.atEnd === 'warn') return { text: t('studio.unit.limits.used.over', { used }), level }
  return { text: now.until === null ? t('studio.unit.limits.used.fullRolls', { used }) : t('studio.unit.limits.used.full', { used, when: momentIn(now.until, at) }), level }
}

type Runtime = StudioUnitLimitNow['runtimes'][number]
/** What somebody should look at first: whoever works without the limit, then whoever is not heard. */
const FIRST = ['unheard', 'away', 'leaves', 'told', 'goes'] as const satisfies typeof STUDIO_UNIT_LIMIT_STATES[number][]
export const inOrder = (runtimes: readonly Runtime[]): Runtime[] => runtimes.toSorted((a, b) => FIRST.indexOf(a.state) - FIRST.indexOf(b.state) || Number(b.used ?? 0) - Number(a.used ?? 0) || a.name.localeCompare(b.name))
/** How many Runtimes work without the limit. */
export const withoutIt = ({ now }: Pick<OneLimit, 'now'>): number => (now ? now.runtimes.filter(({ state }) => state === 'unheard').length + now.others.unheard : 0)
/** All that belong to it, also those that the person does not see. */
export const runtimesOf = ({ now }: Pick<OneLimit, 'now'>): number => (now ? now.runtimes.length + now.others.count : 0)

export interface Draft {
  what: StudioUnitLimitWhat
  per: StudioUnitLimitPer
  amount: string
  atEnd: StudioUnitLimit['atEnd']
  says: string
  timeZone: string
}
export const draftOf = (limit: StudioUnitLimit | null, timeZone: string): Draft => ({
  what: limit?.what ?? 'money', per: limit?.per ?? 'day', amount: limit ? (limit.what === 'money' ? dollars(limit.amount) : formatNumber(Number(limit.amount))) : '', atEnd: limit?.atEnd ?? 'wait', says: limit?.says ?? '', timeZone: limit?.timeZone ?? timeZone,
})

/** What somebody typed, as the service takes it: "500,000" is 500000. Null: it is no amount of that. */
export function typedAmount(what: StudioUnitLimitWhat, typed: string): string | null {
  if (what === 'money') return amountOf(typed)
  const [whole, separator] = [typed.normalize('NFKC').replace(/[\s'’]/g, ''), formatNumber(10_000).replace(/\p{Nd}/gu, '')]
  // a sign between groups of three is not one before cents
  const plain = separator !== '' && /^\d{1,3}(?:\D\d{3})+$/.test(whole) ? whole.replaceAll(separator, '') : whole
  return /^\d{1,12}$/.test(plain) && Number(plain) <= L[what] ? plain.replace(/^0+(?=\d)/, '') : null
}
export const closes = ({ what, amount }: Pick<Draft, 'what' | 'amount'>): boolean => Number(typedAmount(what, amount) ?? 1) === 0

/** The limit that somebody means, or what is not right with it. `others`: those of the same set, without the one that is changed. */
export function limitOf(draft: Draft, others: readonly StudioUnitLimit[], before: StudioUnitLimit | null): { limit: StudioUnitLimit } | { wrong: { amount?: string; per?: string; says?: string } } {
  const { what, per } = draft
  const amount = typedAmount(what, draft.amount)
  const says = draft.says.trim()
  const isShut = closes(draft)
  const wrong = {
    ...(amount === null && { amount: draft.amount.trim() === '' ? 'studio.unit.limits.wrong.missing' : what === 'money' ? 'studio.unit.rule.budget.wrong' : 'studio.unit.limits.wrong.whole' }),
    ...(others.some(sameLimit(draft)) && { per: 'studio.unit.limits.wrong.taken' }),
    ...(isShut && says === '' && { says: 'studio.unit.limits.wrong.closed' }),
  }
  if (amount === null || Object.keys(wrong).length > 0) return { wrong }
  const atEnd = isShut ? 'refuse' : draft.atEnd
  return {
    limit: {
      per, what, amount, atEnd, timeZone: studioUnitLimitRolls(per) ? null : draft.timeZone, ...(says !== '' && atEnd !== 'warn' && { says }),
      // what was given for a time stays, as long as it is the same kind of amount
      ...(before?.more && !isShut && sameLimit(draft)(before) && { more: before.more }),
    },
  }
}

/** As a field for a day and a time takes it, by the clock of the browser. */
export function wallOf(at: number): string {
  const day = new Date(at)
  return new Date(at - day.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
/** When what is given for once is over, if nobody says more: at the end of the time that runs, or as long as it rolls. */
export const endFor = ({ limit, now }: Pick<OneLimit, 'limit' | 'now'>, at: number): string => wallOf(now?.until ? Date.parse(now.until) : at + LENGTH[limit.per])
export function endFault(typed: string, now: number): 'past' | 'far' | null {
  const at = new Date(typed).getTime()
  return !(at > now) ? 'past' : at > now + L.moreDays * DAY ? 'far' : null
}
