/** What a person has said about a run that ended in the middle: nothing is left to do here (`run.settled`). */
import { getRunEvent, namesOfIds, SETTLED } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'

export const Settled = z.object({
  at: Time,
  person: z.object({ id: z.string(), name: z.string().nullable() }),
  /** Null: the personal data of the case is deleted. */
  reason: z.string().nullable(),
})

/** Null: nobody has said so. */
export async function settledOf({ store, record }: Pick<Runtime, 'store' | 'record'>, areaId: string, runId: string): Promise<z.input<typeof Settled> | null> {
  const row = await store.inArea(areaId, (tx) => getRunEvent(tx, runId, SETTLED), 'runs.settled')
  if (!row) return null
  const [kept] = await record.read({ areaId, runId, after: row.number - 1, limit: 1 })
  if (kept?.event.type !== 'run.settled') return null
  const { person, reason } = kept.event
  const { people } = await store.inArea(areaId, (tx) => namesOfIds(tx, { people: [person] }), 'runs.settled')
  return { at: row.at, person: { id: person, name: people[person] ?? null }, reason: kept.personalDataDeleted ? null : reason }
}
