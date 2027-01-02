/** Not at night (docs/agents/night-rest.md): from when until when agents of an area may make a telephone ring, and which actions of its packages that is about. */
import { FREE_DAYS, isNamedIn, mayReach, USUAL_FREE } from '@nexgile/agent-runtime/night-rest'
import { nameOfPlace } from '@nexgile/agent-runtime/schedules'
import { listWaitsForMorning } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'

const Words = z.object({ en: z.string(), de: z.string() })
const ActionHere = z.object({
  package: z.string(),
  /** What the package is called. */
  packageTitle: z.string(),
  action: z.string(),
  title: z.string(),
  /** `phone`: it calls or sends a text message. `chat`: it writes to one person in a chat program. `maybe`: it has a field that says who gets it, and its value alone says whether that is a telephone. `email`: to a mailbox. Null: nothing in it says that it reaches anybody, and an administrator can say that it does (`counts`). */
  reaches: z.enum(['phone', 'chat', 'maybe', 'email']).nullable(),
  /** It goes out at any hour: the setting names it, or its whole package. */
  isAtAnyHour: z.boolean(),
})

export const nightRestRoutes = [
  route({
    id: 'night_rest.get',
    method: 'GET',
    path: '/api/v1/areas/:area/night-rest',
    who: { kind: 'any_role', people: true },
    feature: 'flows',
    summary: 'From when until when agents of the area may make a telephone ring, by the clock where the telephone is. What is ready at another hour waits until then. An administrator says it with the setting `nightRest`',
    answer: z.object({
      /** From and until, such as `08:00-20:00`. Null: nobody has said anything, and everything goes out as soon as it is ready. */
      hours: z.string().nullable(),
      /** The days on which nothing goes out. */
      freeDays: z.array(z.enum(FREE_DAYS)),
      /** The same counts for emails to people outside of the company. */
      emails: z.boolean(),
      /** What may go out at any hour: packages, and single actions as `package/action`. */
      always: z.array(z.string()),
      /** Actions that somebody has named because they reach a telephone without having its number. */
      counts: z.array(z.string()),
      /** So many telephones may ring at any hour. An administrator sees them in the setting. */
      numbers: z.int(),
      /** The time zone of the area. It counts where nobody can tell from the number in which country the telephone is. */
      timeZone: z.string(),
      /** Whose public holidays count then: the place that the working time of the area names. */
      holidays: Words.extend({ place: z.string() }).nullable(),
      /** What the packages of the area can do in other systems. */
      actions: z.array(ActionHere),
      /** What is ready now and waits, the next first. */
      waiting: z.object({ count: z.int(), next: Time.nullable() }),
    }),
    example: {
      answer: {
        hours: '08:00-20:00', freeDays: ['sun', 'holidays'], emails: false, always: ['sign-in-codes'], counts: [], numbers: 1, timeZone: 'Europe/Berlin', holidays: { place: 'de-be', en: 'Germany, Berlin', de: 'Deutschland, Berlin' },
        actions: [{ package: 'dunning', packageTitle: 'Reminders', action: 'send-text', title: 'Send a text message', reaches: 'phone', isAtAnyHour: false }], waiting: { count: 3, next: '2027-01-04T07:00:00.000Z' },
      },
    },
    async handle({ runtime, area }) {
      // another copy of the Runtime may have changed it a moment ago
      await runtime.areaSettings.look()
      const { hours = null, freeDays = [...USUAL_FREE], emails = false, always = [], counts = [], numbers = [] } = runtime.areaSettings.of(area, 'nightRest')
      const { holidays } = runtime.areaSettings.of(area, 'workingTime')
      const [packages, waits] = await Promise.all([runtime.releases.inUseOrNew(area), runtime.store.inArea(area, (tx) => listWaitsForMorning(tx), 'night_rest.waits')])
      const actions = packages.flatMap(actionsOf).map((one) => ({ ...one, isAtAnyHour: isNamedIn(always, one.package, one.action) }))
      return {
        hours, freeDays, emails, always, counts, numbers: numbers.length, timeZone: runtime.settings.areas.find(({ id }) => id === area)?.timeZone ?? 'UTC',
        holidays: holidays === undefined ? null : { place: holidays, ...nameOfPlace(holidays) },
        actions: [...new Map(actions.map((one) => [`${one.package}/${one.action}`, one])).values()],
        waiting: { count: waits.length, next: waits[0]?.until ?? null },
      }
    },
  }),
]

function actionsOf({ manifest, connections, actions }: AgentPackage): Array<Omit<z.output<typeof ActionHere>, 'isAtAnyHour'>> {
  return Object.entries(actions).map(([id, { title, connection, call, input }]) => ({
    package: manifest.name, packageTitle: manifest.title, action: id, title, reaches: mayReach({ id, title, connection, app: connections?.connections[connection]?.app, operation: call }, input),
  }))
}
