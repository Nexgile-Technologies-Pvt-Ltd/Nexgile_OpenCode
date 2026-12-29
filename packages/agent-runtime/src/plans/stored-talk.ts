/** What people say to a plan, from the record of its run. `desk.ts` writes it down. */
import type { Clock, RunScope } from '../contracts/index.ts'
import { openRow, readCaseKey } from '../record/run-record.ts'
import type { RuntimeKeys } from '../record/index.ts'
import type { RecordInTx } from '../people/index.ts'
import { getPlanPlace, holdRunRecord, listPlanTalk, listRunEventsOf, type Store } from '../store/index.ts'
import type { PlanTalk, SaidByPerson } from './talk.ts'

export interface PlanTalkOptions {
  store: Store
  record: RecordInTx
  keys: RuntimeKeys
  clock: Clock
}

export class StoredPlanTalk implements PlanTalk {
  constructor(private readonly options: PlanTalkOptions) {}

  async heard(scope: RunScope, step: string, after: number): Promise<{ said: SaidByPerson[]; last: number }> {
    const { store, keys } = this.options
    const { last, rows, caseKey } = await store.inArea(scope.areaId, async (tx) => {
      const { numbers, last } = await listPlanTalk(tx, scope.runId, { step, after })
      return numbers.length === 0 ? { last, rows: [], caseKey: null } : { last, rows: await listRunEventsOf(tx, scope.runId, numbers), caseKey: await readCaseKey(keys, tx, scope) }
    }, 'plans.heard')
    const said: SaidByPerson[] = []
    for (const row of rows) {
      const { number, event } = await openRow(store, scope, row, caseKey)
      if (event.type === 'job.stopped') said.push({ number, kind: 'stopped', worker: event.step })
      // the personal data of the case was deleted meanwhile, and the words with it
      else if (event.type === 'plan.told' && event.words) said.push({ number, kind: 'told', words: event.words })
    }
    return { said, last }
  }

  async end(scope: RunScope, { agent, after, event }: Parameters<PlanTalk['end']>[1]): Promise<boolean> {
    return this.options.store.inArea(scope.areaId, async (tx) => {
      // whoever says something holds the run too: what comes now is either read here, or hears that it is over
      await holdRunRecord(tx, scope.runId)
      const { numbers } = await listPlanTalk(tx, scope.runId, { step: event.step, after })
      const isTold = (await listRunEventsOf(tx, scope.runId, numbers)).some(({ type }) => type === 'plan.told')
      if (isTold && !(await getPlanPlace(tx, scope.runId, event.step)).isEnded) return false
      await this.options.record.appendIn(tx, { scope, eventKey: `plan.ended:${event.step}`, actor: { kind: 'agent', id: agent }, event })
      return true
    }, 'plans.end')
  }
}
