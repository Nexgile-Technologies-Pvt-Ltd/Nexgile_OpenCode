/** The run that asks, as the pages of the inbox name it. */
import { listRuns, namesOfIds, type AreaTx, type PersonInArea, ROLES, type RunSummary } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, RunNames, runNames, Time } from '../http/fields.ts'

export const RunOf = z.object({
  id: Id,
  ...RunNames,
  package: z.string(),
  workflow: z.string(),
  isTest: z.boolean(),
  createdAt: Time,
  startedBy: z.object({ kind: z.enum(['person', 'api', 'schedule', 'event', 'workflow']), id: z.string(), name: z.string().nullable() }),
  /** `runs.get` answers the person who asks. Whoever has only a role that a package names is asked about runs that they do not see. */
  mayOpen: z.boolean(),
})

/** `person`: who asks. Null: somebody who sees all runs of the area. */
export async function runOf(tx: AreaTx, run: RunSummary, person: Pick<PersonInArea, 'id' | 'roles'> | null): Promise<z.input<typeof RunOf>> {
  const { id, package: pack, workflow, isTest, createdAt, startedBy } = run
  const { kind } = startedBy
  const names = kind === 'person' ? (await namesOfIds(tx, { people: [startedBy.id] })).people : kind === 'api' ? (await namesOfIds(tx, { keys: [startedBy.id] })).keys : {}
  const mayOpen = person === null || ROLES.some((role) => person.roles.includes(role)) || (await listRuns(tx, { ids: [id], forPerson: person.id, limit: 1 })).length > 0
  return { id, ...runNames(run), package: pack, workflow, isTest, createdAt, startedBy: { ...startedBy, name: names[startedBy.id] ?? null }, mayOpen }
}
