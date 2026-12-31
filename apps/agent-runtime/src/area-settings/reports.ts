/**
 * The reports of the use that go out by themselves as settings `reports.<name>` (SEE-4, #2197). A page changes them as freely as the settings file: a report
 * holds what whoever gets it may see on that day, and nothing else. An address is called with a named secret of the area.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { deleteTrouble, listTroubles } from '@nexgile/agent-runtime/store'
import { MOST_PLANNED, PLANNED_ID, type PlannedReport, type PlannedReports, plannedSchema, REPORT_NOT_SENT, tellsOfPeople, whyNot, writePlanned } from '@nexgile/agent-runtime/usage'
import { closedPlace, problemsOfPlanned } from '../alert-problems.ts'
import { readValue, type Settings } from '../settings.ts'
import type { AroundConnections } from './connections.ts'

const WHY_NOT: Readonly<Record<string, string>> = {
  not_here: 'has no role in this area, so they may not see its use',
  may_not_see: 'may not see this report',
  no_address: 'has no address',
}

export function reportsKind({ areas, development, network }: Pick<Settings, 'areas' | 'development' | 'network'>, peopleFor?: AroundConnections['peopleFor']): KeyedKind<PlannedReport> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const NONE: PlannedReports = {}
  return keyedKind<PlannedReport>({
    key: PLANNED_ID,
    isThere: (id) => byId.get(id)?.features.includes('usage') ?? false,
    console: { how: 'free' },
    second: 'never',
    forRuns: 'at_once',
    ofFile: (id) => byId.get(id)?.reports ?? NONE,
    read(_id, value) {
      const reading = readValue<PlannedReport>(plannedSchema, value)
      if (!reading.ok) return reading
      const problems = problemsOfPlanned(reading.value, { plain: development !== null })
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: (planned) => writePlanned(planned) as Json,
    needs: (_id, would) => (Object.keys(would).length > MOST_PLANNED ? [{ path: [], message: `would be more than ${MOST_PLANNED} reports in this area` }] : []),
    // said at once when somebody writes it down. Before each call the address is looked at again, and on each day on which one goes out, who may see it
    async look(id, { what, to, on }) {
      if (to.by === 'webhook') {
        const problem = await closedPlace(to.address, { network, development })
        return problem === null ? [] : [{ path: ['to', 'address'], message: problem }]
      }
      if (!on || !peopleFor) return []
      const { roles = [], people = [] } = to
      const found = await peopleFor(id, { roles, people })
      const wrong = people.flatMap((address, index): SettingProblem[] => {
        const why = whyNot(found.find(({ email }) => email?.toLowerCase() === address.toLowerCase()) ?? null, what)
        return why === null ? [] : [{ path: ['to', 'people', index], message: tellsOfPeople(what) && why === 'may_not_see' ? 'may not see what each person has used: only administrators and auditors may' : WHY_NOT[why]! }]
      })
      return wrong.length > 0 || found.some((person) => whyNot(person, what) === null) ? wrong : [{ path: ['to', 'roles'], message: 'reach nobody: no person with one of these roles has an address' }]
    },
    // what the page Problems says of it holds no longer
    async apply(tx, { key: report }) {
      for (const { code, about } of await listTroubles(tx, { withNoted: true, limit: 200 })) if (code === REPORT_NOT_SENT && about.report === report) await deleteTrouble(tx, { code, about })
    },
  })
}
