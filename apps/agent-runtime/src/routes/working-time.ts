/** When people of an area work: how the time of an answer runs there, where a package says that not every hour counts (docs/agents/approvals.md#only-while-people-work). */
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { holidayCalendars, holidayOn, nameOfPlace } from '@nexgile/agent-runtime/schedules'
import { saysWhen, USUAL_WEEK, WEEKDAYS } from '@nexgile/agent-runtime/work-time'
import { z } from 'zod'
import { Day } from '../http/fields.ts'
import { route } from '../http/routes.ts'

/** So many days ahead the page shows what is free, so that whoever chose a place sees that it is the right one. */
const AHEAD = 366
const DAY_MS = 86_400_000
const Words = z.object({ en: z.string(), de: z.string() })

export const workingTimeRoutes = [
  route({
    id: 'working_time.get',
    method: 'GET',
    path: '/api/v1/areas/:area/working-time',
    who: { kind: 'any_role', people: true },
    feature: 'flows',
    summary: 'When people of the area work: the hours of each day of the week, the public holidays, and the days on which the company is closed. It counts for an approval and a question whose package says that only working days or working hours count, and for what the Runtime asks by itself.',
    answer: z.object({
      /** The time zone of the area, by which days begin and end. */
      timeZone: z.string(),
      /** From and until for each day on which people work. A day that is not there is free. */
      week: z.partialRecord(z.enum(WEEKDAYS), z.string()),
      /** Nobody has said anything yet: the usual week stands here, and what the Runtime asks by itself counts every hour. */
      isUsual: z.boolean(),
      /** Whose public holidays are free, and what the place is called. */
      holidays: Words.extend({ place: z.string() }).nullable(),
      /** The days on which the company is closed. */
      closed: z.array(Day),
      /** The next public holidays of the place, within a year. */
      next: z.array(Words.extend({ day: Day })),
      /** The places whose public holidays are known here. */
      calendars: z.array(Words.extend({ id: z.string(), regions: z.array(Words.extend({ id: z.string() })) })),
    }),
    example: {
      answer: {
        timeZone: 'Europe/Berlin', week: { mon: '08:00-16:30', tue: '08:00-16:30', wed: '08:00-16:30', thu: '08:00-16:30', fri: '08:00-14:00' }, isUsual: false,
        holidays: { place: 'de-be', en: 'Germany, Berlin', de: 'Deutschland, Berlin' }, closed: ['2027-12-24'],
        next: [{ day: '2027-10-03', en: 'Day of German Unity', de: 'Tag der Deutschen Einheit' }],
        calendars: [{ id: 'de', en: 'Germany', de: 'Deutschland', regions: [{ id: 'de-be', en: 'Berlin', de: 'Berlin' }] }],
      },
    },
    async handle({ runtime, area }) {
      // another copy of the Runtime may have changed them a moment ago
      await runtime.areaSettings.look()
      const said = runtime.areaSettings.of(area, 'workingTime')
      const { week = USUAL_WEEK, holidays, closed = [] } = said
      const timeZone = runtime.settings.areas.find(({ id }) => id === area)?.timeZone ?? 'UTC'
      const today = Date.parse(`${dayOf(runtime.clock.now(), timeZone)}T00:00:00Z`)
      const days = holidays === undefined ? [] : Array.from({ length: AHEAD }, (_, n) => today + n * DAY_MS)
      return {
        timeZone, week, isUsual: !saysWhen(said), holidays: holidays === undefined ? null : { place: holidays, ...nameOfPlace(holidays) }, closed: [...closed].sort(), calendars: holidayCalendars(),
        next: days.flatMap((at) => {
          const name = holidayOn(holidays!, at)
          return name === null ? [] : [{ day: new Date(at).toISOString().slice(0, 10), ...name }]
        }),
      }
    },
  }),
]
