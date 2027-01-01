/** When people of an area work, as somebody writes it in the fields, and what is wrong with it. The rules are those of the Runtime (`packages/agent-runtime/src/work-time`). */
import { USUAL_WEEK, type Weekday, WEEKDAYS, type WorkWeek } from '@nexgile/agent-spec/work-times'
import type { TextKey } from '../i18n/index.ts'

export interface DayDraft {
  isOn: boolean
  /** As the field of the browser has it: `09:00`, or nothing. */
  from: string
  /** `00:00` is the end of the day, and before `from` it is on the next one. */
  until: string
}
export interface WorkTimeDraft {
  /** Nobody has said anything as long as this is off. */
  isSaid: boolean
  week: Readonly<Record<Weekday, DayDraft>>
  isHolidays: boolean
  /** `de-be`: whose public holidays are free. */
  place: string
  isDays: boolean
  /** Days on which the company is closed. */
  days: readonly string[]
}
/** What the setting `workingTime` holds. */
interface Written {
  week?: WorkWeek
  holidays?: string
  closed?: readonly string[]
}
export type WorkTimeField = Weekday | 'week' | 'leaveOut' | 'days'

const MIDNIGHT = '00:00'
const timesOf = (hours: string): Omit<DayDraft, 'isOn'> => {
  const [from = '', until = ''] = hours.split('-')
  return { from, until: until === '24:00' ? MIDNIGHT : until }
}
const hoursOfDay = ({ from, until }: DayDraft): string => `${from}-${until === MIDNIGHT ? '24:00' : until}`

/** What the setting says. A day that is free has the hours of the first one on which people work, for whoever turns it on. */
export function draftOf(value: unknown): WorkTimeDraft {
  const { week = USUAL_WEEK, holidays, closed = [] } = (value ?? {}) as Written
  const others = timesOf(WEEKDAYS.map((day) => week[day]).find((hours) => hours !== undefined) ?? '09:00-17:00')
  return {
    isSaid: Object.keys(value ?? {}).length > 0,
    week: Object.fromEntries(WEEKDAYS.map((day) => [day, { isOn: week[day] !== undefined, ...(week[day] === undefined ? others : timesOf(week[day])) }])) as Record<Weekday, DayDraft>,
    isHolidays: holidays !== undefined, place: holidays ?? '', isDays: closed.length > 0, days: [...closed].sort(),
  }
}

export const weekOf = ({ week }: Pick<WorkTimeDraft, 'week'>): WorkWeek => Object.fromEntries(WEEKDAYS.filter((day) => week[day].isOn).map((day) => [day, hoursOfDay(week[day])]))

/** How the setting is written. The week stands there also when it is the usual one: then somebody has said it. */
export const valueOfDraft = (draft: WorkTimeDraft): Written =>
  draft.isSaid ? { week: weekOf(draft), ...(draft.isHolidays && { holidays: draft.place }), ...(draft.isDays && draft.days.length > 0 && { closed: draft.days }) } : {}

/** A switch that is on and has nothing beside it yet is another draft already. */
export const isSameDraft = (a: WorkTimeDraft, b: WorkTimeDraft): boolean => {
  const seen = ({ isHolidays, isDays, ...draft }: WorkTimeDraft): string => JSON.stringify(draft.isSaid ? [weekOf(draft), isHolidays && draft.place, isDays && draft.days] : null)
  return seen(a) === seen(b)
}

/** What is wrong, by the field in which it stands. */
export function problemsOfDraft({ isSaid, week, isHolidays, place, isDays, days }: WorkTimeDraft): ReadonlyMap<WorkTimeField, TextKey> {
  const problems = new Map<WorkTimeField, TextKey>()
  if (!isSaid) return problems
  for (const day of WEEKDAYS) {
    const { isOn, from, until } = week[day]
    if (!isOn) continue
    if (from === '' || until === '') problems.set(day, 'workTime.hours.missing')
    else if (from === until && from !== MIDNIGHT) problems.set(day, 'workTime.hours.same')
  }
  if (WEEKDAYS.every((day) => !week[day].isOn)) problems.set('week', 'workTime.week.none')
  if (isHolidays && place === '') problems.set('leaveOut', 'schedules.form.place.missing')
  if (isDays && days.length === 0) problems.set('days', 'schedules.form.ownDays.missing')
  return problems
}
