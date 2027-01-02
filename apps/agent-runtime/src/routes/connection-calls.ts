/** The calls that a system takes in a day are there for the whole company: how many of them this Runtime makes, and how many it may make (docs/agents/connections.md#the-calls-of-a-day). */
import { dayShareOf } from '@nexgile/agent-runtime/connectors'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { getArea, listConnectionDays, listConnections, listConnectionUsesOfDay } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { notThere } from './connections.ts'

const DAYS = 14
const MOST_WORKFLOWS = 20

/** What the system says about the calls of everybody in the company. */
const Use = z.object({ used: z.int(), all: z.int(), at: Time })

export const connectionCallRoutes = [
  route({
    id: 'connections.calls',
    method: 'GET',
    path: '/api/v1/areas/:area/connections/:connection/calls',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    feature: ['connections', 'a2a', 'mcp'],
    summary: 'How many calls a connection made today and on the days before, by the clock of the area, which workflows made those of today, how many it may make in a day, and what the system said last about the calls of the whole company. It is counted for a system that is called over HTTP. A call that began in the last seconds can be missing.',
    params: z.object({ area: z.string(), connection: Id }),
    answer: z.object({
      /** On whose clock a day begins. */
      timeZone: z.string(),
      /** False: nobody counts the calls of a connection of this kind. */
      isCounted: z.boolean(),
      /** `per_day` of the settings. Null: there is no such limit. */
      perDay: z.int().nullable(),
      /** Of a hundred calls that the system has for the company in a day, so many stay for the other programs. Null: the system does not say how many are used. */
      keptForOthers: z.int().nullable(),
      /** What the system said last. Its day can begin at another time. Null: it has not said anything yet, or never does. */
      company: Use.nullable(),
      /** Today and the days before, the newest first. `company`: what the system said last on that day. */
      days: z.array(z.object({ day: z.iso.date(), calls: z.int(), company: Use.nullable() })),
      /** Who made the calls of today, whoever made most first. `package` and `workflow` null: no run did, such as for the documents of a knowledge base. */
      today: z.array(z.object({ package: z.string().nullable(), workflow: z.string().nullable(), title: z.string().nullable(), calls: z.int() })),
    }),
    async handle({ runtime, area, params: { connection } }) {
      const now = runtime.clock.now()
      const found = await runtime.store.inArea(area, async (tx) => {
        const row = (await listConnections(tx)).find(({ name }) => name === connection)
        if (!row) return null
        const timeZone = (await getArea(tx))?.timeZone ?? 'UTC'
        const today = dayOf(now, timeZone)
        return { row, timeZone, today, days: await listConnectionDays(tx, connection, dayAfter(today, 1 - DAYS)), uses: await listConnectionUsesOfDay(tx, { connection, day: today, limit: MOST_WORKFLOWS }) }
      }, 'connections.calls')
      if (!found) throw notThere()
      const { row, timeZone, today, days, uses } = found
      const share = dayShareOf(row)
      const known = new Map(days.map((one) => [one.day, one]))
      const titleOf = titlesIn(await packagesForTitles(runtime, area))
      return {
        timeZone, isCounted: share !== null, perDay: share?.perDay ?? null, keptForOthers: share?.keptForOthers ?? null,
        company: days.find(({ said }) => said !== null)?.said ?? null,
        days: share === null ? [] : Array.from({ length: DAYS }, (_, back) => dayAfter(today, -back)).map((day) => ({ day, calls: known.get(day)?.calls ?? 0, company: known.get(day)?.said ?? null })),
        today: uses.map(({ package: name, workflow, calls }) => ({ package: name, workflow, calls, title: name === null || workflow === null ? null : titleOf.workflow(name, workflow) })),
      }
    },
  }),
]
