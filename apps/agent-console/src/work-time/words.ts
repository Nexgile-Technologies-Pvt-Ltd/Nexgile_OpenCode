/** When people of an area work, in words. */
import { type Weekday, WEEKDAYS, type WorkWeek } from '@nexgile/agent-spec/work-times'
import type { Texts } from '../i18n/index.ts'
import { dayName } from '../schedules/when.ts'

type Words = Pick<Texts, 't' | 'language'>

export const nameOfDay = ({ language }: Pick<Texts, 'language'>, day: Weekday): string => dayName(language, WEEKDAYS.indexOf(day) + 1)

/** `09:00 to 17:00`. A night shift says that it ends on the next day. */
export function hoursInWords({ t }: Pick<Texts, 't'>, hours: string): string {
  const [from = '', until = ''] = hours.split('-')
  if (from === '00:00' && until === '24:00') return t('workTime.hours.all')
  return t(until <= from ? 'workTime.hours.night' : 'workTime.hours', { from, until })
}

/** The days with the same hours stand in one line: `Monday to Thursday`. Free ones come last. */
export function linesOfWeek(texts: Words, week: WorkWeek): Array<{ days: string; hours: string }> {
  const rows: Array<{ days: Weekday[]; hours: string }> = []
  for (const day of WEEKDAYS) {
    const hours = week[day]
    if (hours === undefined) continue
    const last = rows.at(-1)
    if (last && last.hours === hours && WEEKDAYS.indexOf(last.days.at(-1)!) === WEEKDAYS.indexOf(day) - 1) last.days.push(day)
    else rows.push({ days: [day], hours })
  }
  const free = WEEKDAYS.filter((day) => week[day] === undefined)
  const name = (day: Weekday): string => nameOfDay(texts, day)
  const list = new Intl.ListFormat(texts.language, { type: 'conjunction' })
  const row = (days: Weekday[]): string => (days.length > 2 ? texts.t('workTime.days', { first: name(days[0]!), last: name(days.at(-1)!) }) : list.format(days.map(name)))
  return [...rows.map(({ days, hours }) => ({ days: row(days), hours: hoursInWords(texts, hours) })), ...(free.length > 0 ? [{ days: list.format(free.map(name)), hours: texts.t('workTime.free') }] : [])]
}
