import type { Json, RunScope } from '../contracts/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'

/**
 * What agents were told in the work of this run when an action was refused for this reason: an agent hears of a mistake once, and what it asks for again all the
 * same, a person reads. Each entry is what the record keeps of it. The same request comes again after a restart, and hears the same again, so it does not count.
 */
export async function heardBefore({ store, keys }: { store: Store; keys: RuntimeKeys }, { scope, requestKey }: { scope: RunScope; requestKey: string }, code: string): Promise<Array<Json | undefined>> {
  const { areaId, runId } = scope
  const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.refused'])).events }), 'gateway.heard')
  const all: Array<Json | undefined> = []
  for (const row of events) {
    const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
    if (event.type === 'action.refused' && event.problem.code === code && !(row.runId === runId && event.requestKey === requestKey)) all.push(event.problem.details)
  }
  return all
}
