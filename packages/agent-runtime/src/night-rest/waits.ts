/** Runs that wait for the morning, and how one of them goes out before: an administrator has changed the rule, or somebody who looks after the runs says that this one cannot wait. */
import { type DurableEngine, letOutKey, morningSignal, UnknownRun } from '../contracts/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { getRun, getRunEvent, holdRelease, holdRun, listWaitsForMorning, type Store } from '../store/index.ts'

export interface LetOut {
  areaId: string
  runId: string
  requestKey: string
  person: string
  /** As it may be kept. */
  reason: string
}

export class MorningWaits {
  constructor(private readonly parts: { store: Store; engine: Pick<DurableEngine, 'signal'>; record: Pick<StoredRunRecord, 'appendIn'> }) {}

  /** Each of them asks the gateway once more, and waits again where the new rule says the same. Returns how many there were. */
  async askAgain(areaId: string): Promise<number> {
    const waits = await this.parts.store.inArea(areaId, (tx) => listWaitsForMorning(tx), 'night_rest.waits')
    for (const { runId, requestKey } of waits) await this.ask(runId, requestKey)
    return waits.length
  }

  /**
   * This one goes out now. Everything else is looked at as always: the limits, the stops, the data behind it. Who it was and why stands in the record
   * first, so it holds also when the program ends right after it. False: it does not wait, or not any more.
   */
  async letOut({ areaId, runId, requestKey, person, reason }: LetOut): Promise<boolean> {
    const { store, record } = this.parts
    const isLetOut = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run || !(await holdRun(tx, runId)) || !(await listWaitsForMorning(tx, runId)).some((one) => one.requestKey === requestKey)) return false
      // two people at the same moment: the first one stands there
      if ((await getRunEvent(tx, runId, letOutKey(requestKey))) !== null) return true
      const { digest } = (await holdRelease(tx, run.releaseId))!
      const event = { type: 'action.let_out', v: 1, requestKey, person, reason } as const
      await record.appendIn(tx, { scope: { areaId, runId, caseId: run.caseId, releaseDigest: digest }, eventKey: letOutKey(requestKey), actor: { kind: 'person', id: person }, event })
      return true
    }, 'night_rest.let_out')
    if (isLetOut) await this.ask(runId, requestKey)
    return isLetOut
  }

  private async ask(runId: string, requestKey: string): Promise<void> {
    const name = morningSignal(requestKey)
    try {
      await this.parts.engine.signal({ runId, name, signalId: `${name}:${Bun.randomUUIDv7()}`, value: null })
    } catch (error) {
      // it has ended in between
      if (!(error instanceof UnknownRun)) throw error
    }
  }
}
