import type { RunScope } from '../contracts/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { type AreaTx, listRaisings } from '../store/index.ts'

/** The classes that the case has got since the last time. Each stands in the record of a run once, with what has said it. */
export async function tellClasses(tx: AreaTx, record: Pick<StoredRunRecord, 'appendIn'>, scope: RunScope): Promise<void> {
  for (const { mark, class: to, before, source, sourceId } of await listRaisings(tx, scope.caseId)) {
    await record.appendIn(tx, {
      scope, eventKey: `case.classed:${to}:${mark}`, actor: source === 'person' && sourceId !== null ? { kind: 'person', id: sourceId } : { kind: 'system' },
      event: { type: 'case.classed', v: 1, class: to, before, because: source, source: sourceId },
    })
  }
}
