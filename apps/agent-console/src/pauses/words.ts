/** Planned pauses in words, and what somebody writes to plan one. */
import type { Answer, CallInput } from '../api/client.ts'
import type { Language, TextKey, Texts } from '../i18n/index.ts'
import { dayName, WEEK } from '../schedules/days.ts'
import { momentIn, momentOfWall } from '../ui/time.ts'

export type PlannedPause = Answer<'planned_pauses.list'>['plans'][number]
type Body = CallInput<'planned_pauses.add'>['body']
export type PlanTimes = Pick<Body, 'once' | 'eachWeek'>

export const WEEKS = ['first', 'second', 'third', 'fourth', 'last'] as const
type Week = (typeof WEEKS)[number]

export interface PlanDraft {
  how: 'once' | 'eachWeek'
  /** `2027-01-10T20:00`, on the clock of the area. */
  from: string
  to: string
  days: readonly number[]
  clockFrom: string
  clockTo: string
  week: 'each' | Week
}
/** A Sunday night is when most systems are worked on. */
export const NEW_PLAN: PlanDraft = { how: 'eachWeek', from: '', to: '', days: [7], clockFrom: '02:00', clockTo: '06:00', week: 'each' }

const DAY_MS = 86_400_000
/** As the Runtime takes them (`packages/agent-runtime/src/stops/plans.ts`). */
const LONGEST_DAYS = 31
const FURTHEST_DAYS = 366

/** What goes to the Runtime, or what is wrong and at which field. */
export function readPlan(draft: PlanDraft, now: number, timeZone: string): PlanTimes | { wrong: TextKey; field: 'from' | 'to' | 'days' | 'clockFrom' | 'clockTo' } {
  if (draft.how === 'eachWeek') {
    if (draft.days.length === 0) return { wrong: 'pauses.wrong.days', field: 'days' }
    if (draft.clockFrom === '') return { wrong: 'pauses.wrong.clock', field: 'clockFrom' }
    if (draft.clockTo === '') return { wrong: 'pauses.wrong.clock', field: 'clockTo' }
    return { eachWeek: { days: [...draft.days], from: draft.clockFrom, to: draft.clockTo, weeks: draft.week === 'each' ? null : [draft.week] } }
  }
  const [from, to] = [momentOfWall(draft.from, timeZone), momentOfWall(draft.to, timeZone)]
  if (from === null) return { wrong: 'pauses.wrong.time', field: 'from' }
  if (to === null) return { wrong: 'pauses.wrong.time', field: 'to' }
  if (to <= from) return { wrong: 'pauses.wrong.order', field: 'to' }
  if (to <= now) return { wrong: 'pauses.wrong.over', field: 'to' }
  if (to - from > LONGEST_DAYS * DAY_MS) return { wrong: 'pauses.wrong.long', field: 'to' }
  if (from - now > FURTHEST_DAYS * DAY_MS) return { wrong: 'pauses.wrong.far', field: 'from' }
  return { once: { from: new Date(from).toISOString(), to: new Date(to).toISOString() } }
}

const listIn = (language: Language, words: readonly string[]): string => new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE').format(words)

/** `10 January 2027 at 20:00`, on the clock of the area. */
export const at = (language: Language, moment: string, timeZone: string): string => momentIn(language, Date.parse(moment), timeZone)

/** When it holds: `Each Sunday from 02:00 to 06:00`. */
export function timesOf({ t, language }: Pick<Texts, 't' | 'language'>, { once, eachWeek, timeZone }: Pick<PlannedPause, 'once' | 'eachWeek' | 'timeZone'>): string {
  if (once) return t('pauses.line.once', { from: at(language, once.from, timeZone), to: at(language, once.to, timeZone) })
  const { days, from, to, weeks } = eachWeek!
  const isNextDay = to <= from
  const on = days.length === WEEK.length ? t('pauses.line.allDays') : listIn(language, days.map((day) => dayName(language, day)))
  const until = isNextDay ? t('pauses.line.nextDay', { time: to }) : to
  return weeks === null ? t('pauses.line.week', { days: on, from, to: until }) : t('pauses.line.month', { weeks: listIn(language, weeks.map((week) => t(`pauses.ofMonth.${week}`))), days: on, from, to: until })
}

/** The same plan, when only the answer got lost. */
export const isSamePlan = (plan: PlannedPause, of: { covers: string; id: string | null }, times: PlanTimes): boolean =>
  plan.covers === of.covers && plan.id === of.id && JSON.stringify([plan.once, plan.eachWeek]) === JSON.stringify([times.once ?? null, times.eachWeek ? { ...times.eachWeek, weeks: times.eachWeek.weeks ?? null } : null])
