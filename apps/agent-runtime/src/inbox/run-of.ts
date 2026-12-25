/** The run that asks, as the pages of the inbox name it. */
import { namesOfIds, type AreaTx, type RunSummary } from '@nexgile/agent-runtime/store'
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
})

export async function runOf(tx: AreaTx, run: RunSummary): Promise<z.input<typeof RunOf>> {
  const { id, package: pack, workflow, isTest, createdAt, startedBy } = run
  const { kind } = startedBy
  const names = kind === 'person' ? (await namesOfIds(tx, { people: [startedBy.id] })).people : kind === 'api' ? (await namesOfIds(tx, { keys: [startedBy.id] })).keys : {}
  return { id, ...runNames(run), package: pack, workflow, isTest, createdAt, startedBy: { ...startedBy, name: names[startedBy.id] ?? null } }
}
